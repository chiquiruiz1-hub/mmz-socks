import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotateCw, Eye, Sparkles, AlertCircle, RefreshCw, ZoomIn, X, Move, RotateCcw } from 'lucide-react';
import { ExtendedSockConfig, LogoPosition } from '../../utils/pricing';
import { DEFAULT_HEEL_TOE_COLOR } from '../../data/yarnPalette';
import { buildKnitPixelGrid, KnitPixelGrid, MAX_MACHINE_INKS } from '../../utils/knitPixelEngine';
import {
  refineSockCuffLegSeam,
  refineSockFootToeHeelSeams,
  applyUnifiedSockBodyUvs,
  SOCK_SEAM_PARAMS,
} from '../../utils/sockMeshSeams';
import {
  renderGridToKnitCanvas,
  renderKnitMacroRegion,
  renderCuffRibbingOverlay,
} from '../../utils/knitTextureRenderer';
import {
  computeCottonSheenParams,
  createCuffRibPbrMaps,
  createFootprintContactShadowTexture,
  createJerseyKnitPbrMaps,
  createStudioSoftboxEnvironment,
  createTerryRizoPbrMaps,
  getViewerQualityProfile,
  ViewerQualityProfile,
} from '../../utils/knitPbrTextures';

interface SockViewer3DProps {
  config: ExtendedSockConfig;
  onSnapshotReady?: (dataUrl: string) => void;
  captureSnapshotRef?: React.MutableRefObject<(() => string | null) | null>;
  onUseSampleLogo?: () => void;
  onGridReady?: (grid: KnitPixelGrid) => void;
  resetViewSignal?: number;
  cameraFocusSignal?: { preset: 'frente' | 'lado' | 'talon'; seq: number } | null;
  onUpdateLogoTransform?: (patch: { yPos?: number; rotation?: number; scale?: number }) => void;
  onChangeLogoPosition?: (pos: LogoPosition) => void;
  moveLogoOpen?: boolean;
  onMoveLogoOpenChange?: (open: boolean) => void;
}

// Target center point of the sock & podium assembly (entero y ~24% más grande con margen libre arriba y abajo en 360-430px y escritorio)
const TARGET = new THREE.Vector3(0, 0.59, 0);
const CAMERA_DISTANCE = 3.02;
const CAMERA_FOV = 23;
const ELEVATION_ANGLE = 0.23; // ~13.2° sobre la horizontal (polar ~76.8°, dentro de 60°-100°)

// View presets (azimuth around target in radians)
// Frente en 3/4 (~13° desde el centro del logo) para que el logo se lea entero ("CHURRERÍA PEPE") y la puntera/talón tengan proporción natural
const PRESETS = {
  frente: 2.42,
  lado: 1.05,
  talon: -0.35,
} as const;

type PresetKey = keyof typeof PRESETS;

/**
 * Light studio gradient backdrop texture (contraste limpio para blanco, negro y colores vivos, preservado en capturas PDF/PNG)
 */
function createStudioBackgroundTexture(): THREE.CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Fondo neutro de estudio fotográfico: suficientemente suave para realzar el blanco puro y claro para perfilar el negro
  const vGrad = ctx.createLinearGradient(0, 0, 0, 512);
  vGrad.addColorStop(0.0, '#C7D3DF');
  vGrad.addColorStop(0.52, '#D5DFE9');
  vGrad.addColorStop(1.0, '#B2C0CE');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Halo suave de foco de estudio detrás del calcetín
  const rGrad = ctx.createRadialGradient(256, 224, 24, 256, 232, 265);
  rGrad.addColorStop(0.0, 'rgba(241, 246, 251, 0.68)');
  rGrad.addColorStop(0.58, 'rgba(226, 235, 244, 0.24)');
  rGrad.addColorStop(1.0, 'rgba(178, 192, 206, 0.0)');
  ctx.fillStyle = rGrad;
  ctx.fillRect(0, 0, 512, 512);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Ajusta el color visual de talón/puntera para que el negro absoluto (#040404)
 * tenga un mínimo reflectante de algodón real (~#15181E) y muestre punto bajo luz de estudio,
 * sin alterar nunca la configuración ni el archivo BMP.
 */
function getRealisticDisplayColor(hex: string): THREE.Color {
  const col = new THREE.Color(hex || '#FFFFFF');
  const luma = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
  if (luma < 0.014) {
    col.lerp(new THREE.Color(0x181c22), 0.72);
  }
  return col;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Corrige la muesca/mordisco que trae la malla original del puño (calcetin-mmz.glb)
 * en el borde superior (y > 0.935, visible sobre todo en vista Lado por el lado izquierdo).
 * Mide el contorno radial sano en 360° justo debajo (y en [0.915, 0.942]) y reconstruye
 * suavemente el borde elástico superior sin agujeros ni escalones, recalculando normales.
 * Talón, puntera, pie y caña quedan 100 % intactos.
 */
function repairCuffTopRim(geometry: THREE.BufferGeometry): void {
  const posAttr = geometry.attributes.position;
  if (!posAttr) return;

  let cx = 0;
  let cz = 0;
  let cn = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    if (y >= 0.91 && y <= 0.94) {
      cx += posAttr.getX(i);
      cz += posAttr.getZ(i);
      cn++;
    }
  }
  if (cn < 10) return;
  cx /= cn;
  cz /= cn;

  const bins = 36;
  const refR = new Float32Array(bins);
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    if (y < 0.915 || y > 0.942) continue;
    const dx = posAttr.getX(i) - cx;
    const dz = posAttr.getZ(i) - cz;
    const r = Math.hypot(dx, dz);
    const b = ((Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * bins) % bins) + bins) % bins;
    if (r > refR[b]) refR[b] = r;
  }
  for (let pass = 0; pass < 3; pass++) {
    const tmp = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      tmp[b] = 0.25 * refR[(b - 1 + bins) % bins] + 0.5 * refR[b] + 0.25 * refR[(b + 1) % bins];
    }
    refR.set(tmp);
  }

  const yStart = 0.935;
  const yEnd = 1.001;
  const slices = 13;
  const sliceStep = (yEnd - yStart) / slices;
  const sliceR: Float32Array[] = Array.from({ length: slices }, () => new Float32Array(bins));

  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    if (y <= yStart) continue;
    const s = Math.max(0, Math.min(slices - 1, Math.floor((y - yStart) / sliceStep)));
    const dx = posAttr.getX(i) - cx;
    const dz = posAttr.getZ(i) - cz;
    const r = Math.hypot(dx, dz);
    const b = ((Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * bins) % bins) + bins) % bins;
    if (r > sliceR[s][b]) sliceR[s][b] = r;
  }

  for (let s = 0; s < slices; s++) {
    for (let b = 0; b < bins; b++) {
      if (sliceR[s][b] === 0) {
        sliceR[s][b] = s > 0 ? sliceR[s - 1][b] : refR[b];
      }
    }
    const tmp = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      tmp[b] = 0.2 * sliceR[s][(b - 1 + bins) % bins] + 0.6 * sliceR[s][b] + 0.2 * sliceR[s][(b + 1) % bins];
    }
    sliceR[s].set(tmp);
  }

  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    if (y <= yStart) continue;

    const dx = posAttr.getX(i) - cx;
    const dz = posAttr.getZ(i) - cz;
    const r = Math.hypot(dx, dz);
    if (r < 1e-4) continue;

    const angF = ((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * bins;
    const b0 = ((Math.floor(angF) % bins) + bins) % bins;
    const b1 = (b0 + 1) % bins;
    const bf = angF - Math.floor(angF);

    const rRef = refR[b0] * (1 - bf) + refR[b1] * bf;
    const tY = Math.max(0, Math.min(1, (y - yStart) / (1.0 - yStart)));
    const sf = tY * (slices - 1);
    const s0 = Math.floor(sf);
    const s1 = Math.min(slices - 1, s0 + 1);
    const sFrac = sf - s0;

    const rAct0 = sliceR[s0][b0] * (1 - bf) + sliceR[s0][b1] * bf;
    const rAct1 = sliceR[s1][b0] * (1 - bf) + sliceR[s1][b1] * bf;
    const rAct = Math.max(0.05, rAct0 * (1 - sFrac) + rAct1 * sFrac);

    const bevel = 1.0 - 0.03 * smoothstep(0.75, 1.0, tY);
    const rTarget = rRef * bevel;
    const blend = smoothstep(0.0, 0.20, tY);
    const scale = 1.0 + (rTarget / rAct - 1.0) * blend;

    posAttr.setX(i, cx + dx * scale);
    posAttr.setZ(i, cz + dz * scale);
  }

  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
}

// ---------------------------------------------------------------------------
// Lupa integrada DENTRO del visor 3D: lente circular que sigue al dedo o al
// ratón sobre el calcetín, sin abrir ventana a pantalla completa ni recortar.
// ---------------------------------------------------------------------------
interface InlineKnitLupaProps {
  grid: KnitPixelGrid | null;
  config: ExtendedSockConfig;
  initialAnchor: { x: number; y: number };
  onClose: () => void;
}

const InlineKnitLupa: React.FC<InlineKnitLupaProps> = ({
  grid,
  config,
  initialAnchor,
  onClose,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  // Caché del tejido completo en alta resolución (6 px/puntada) para que arrastrar la lupa a x2/x4 sea instantáneo (<1 ms)
  const knitCacheRef = useRef<{ grid: KnitPixelGrid | null; canvas: HTMLCanvasElement | null }>({
    grid: null,
    canvas: null,
  });
  const [zoom, setZoom] = useState<2 | 4 | 6 | 8>(2);
  // Punto de anclaje real del logo sobre el calcetín 3D en coordenadas normalizadas del visor
  const [anchor] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(0.2, Math.min(0.8, initialAnchor.x)),
    y: Math.max(0.24, Math.min(0.72, initialAnchor.y)),
  }));
  // Posición actual del centro de la lente (empieza exactamente centrada sobre el logo)
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(0.2, Math.min(0.8, initialAnchor.x)),
    y: Math.max(0.24, Math.min(0.72, initialAnchor.y)),
  }));
  const [side, setSide] = useState<'front' | 'back'>('front');

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
  const lensSize = isMobile ? 156 : 186;

  const drawLens = useCallback(() => {
    const lens = lensRef.current;
    if (!grid || !lens) return;

    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
    const backing = Math.round(lensSize * dpr);
    if (lens.width !== backing || lens.height !== backing) {
      lens.width = backing;
      lens.height = backing;
    }
    const ctx = lens.getContext('2d');
    if (!ctx) return;

    const rotOffset = (config.logo.rotation || 0) / 360;
    const baseU = side === 'front' ? 0 : 0.5;
    const u = (((baseU + rotOffset) % 1) + 1) % 1;
    const baseCol = u * grid.width;
    const baseRow = grid.logoRect
      ? grid.logoRect.rowCenter
      : Math.round((grid.safeZone.minRow + grid.safeZone.maxRow) / 2);

    // En x2 mostramos el dibujo ENTERO centrado con margen (sin recortar por los lados).
    // Al subir a x4, x6, x8 ampliamos progresivamente sobre el punto bajo la lente.
    const fullLogoCols = grid.logoRect ? Math.max(52, Math.round(grid.logoRect.cols * 1.32)) : 64;
    const visibleCols = Math.max(10, fullLogoCols / (zoom / 2));

    // Desplazamiento exacto desde el centro real del logo (anchor) hacia la posición actual de la lente
    const panCols = grid.logoRect ? grid.logoRect.cols * 1.2 : grid.width * 0.36;
    const panRows = grid.logoRect ? grid.logoRect.rows * 1.45 : grid.height * 0.45;
    const focusCol = baseCol + (pos.x - anchor.x) * panCols;
    const focusRow = baseRow + (pos.y - anchor.y) * panRows;

    // Para x2 y x4 (muchas puntadas visibles), recortamos desde la textura V-stitch cacheada (<1 ms, 0 bloqueos).
    // Para x6 y x8 (pocas puntadas visibles), renderizamos macro vectorial con torsión de fibras (<10 ms).
    if (zoom <= 4) {
      if (knitCacheRef.current.grid !== grid || !knitCacheRef.current.canvas) {
        const cache = document.createElement('canvas');
        renderGridToKnitCanvas(grid, cache, false);
        knitCacheRef.current = { grid, canvas: cache };
      }
      const src = knitCacheRef.current.canvas;
      if (src) {
        const scaleX = src.width / grid.width;
        const scaleY = src.height / grid.height;
        const visibleRows = visibleCols * 0.92;
        const sw = visibleCols * scaleX;
        const sh = visibleRows * scaleY;
        const sxRaw = (focusCol - visibleCols / 2) * scaleX;
        const sy = Math.max(0, Math.min(src.height - sh, (focusRow - visibleRows / 2) * scaleY));

        // Wrap cilíndrico horizontal (la caña es un tubo continuo)
        const sx = ((sxRaw % src.width) + src.width) % src.width;
        ctx.clearRect(0, 0, backing, backing);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        if (sx + sw <= src.width) {
          ctx.drawImage(src, sx, sy, sw, sh, 0, 0, backing, backing);
        } else {
          const firstW = src.width - sx;
          const secondW = sw - firstW;
          const firstDestW = (firstW / sw) * backing;
          ctx.drawImage(src, sx, sy, firstW, sh, 0, 0, firstDestW, backing);
          ctx.drawImage(src, 0, sy, secondW, sh, firstDestW, 0, backing - firstDestW, backing);
        }
        return;
      }
    }

    renderKnitMacroRegion(grid, ctx, backing, backing, focusCol, focusRow, visibleCols, false);
  }, [grid, config.logo.rotation, side, zoom, pos, anchor, lensSize, isMobile]);

  // Throttle por requestAnimationFrame para 0 bloqueos al arrastrar la lupa
  useEffect(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawLens();
    });
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [drawLens]);

  const handlePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;

    const rawX = e.clientX - r.left;
    // En táctil, desplazamos la lente hacia arriba (~radio de la lente) para que el dedo no la tape
    const touchLiftPx = e.pointerType === 'touch' ? Math.round(lensSize * 0.58) : 0;
    const rawY = e.clientY - r.top - touchLiftPx;

    const half = lensSize / 2;
    const minX = half + 10;
    const maxX = Math.max(minX, r.width - half - 10);
    const minY = half + 60;
    const maxY = Math.max(minY, r.height - half - 42);

    const clampedX = Math.max(minX, Math.min(maxX, rawX));
    const clampedY = Math.max(minY, Math.min(maxY, rawY));

    setPos({
      x: clampedX / r.width,
      y: clampedY / r.height,
    });
  };

  const backAvailable = (config.logoPosition || (config.logo.repeatBack ? 'both' : 'front')) !== 'front';

  return (
    <div
      ref={overlayRef}
      data-testid="lupa-inline-overlay"
      className="absolute inset-0 z-30 select-none touch-none cursor-crosshair"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        handlePointer(e);
      }}
      onPointerMove={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (e.pointerType === 'mouse' || e.buttons > 0) {
          handlePointer(e);
        }
      }}
    >
      {/* Barra superior pegada al visor: aumentos x2/x4/x6/x8 + Cerrar */}
      <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-auto">
        <div className="flex items-center gap-1 bg-petrol-dark/90 backdrop-blur-md p-1 rounded-2xl border border-white/20 shadow-lg">
          {([2, 4, 6, 8] as const).map((z) => (
            <button
              key={z}
              type="button"
              data-testid={`lupa-zoom-${z}`}
              onClick={() => setZoom(z)}
              className={`px-3 min-h-[40px] rounded-xl text-xs font-extrabold transition-all ${
                zoom === z
                  ? 'bg-yarn-mustard text-petrol-dark shadow-xs'
                  : 'text-white/90 hover:bg-white/10'
              }`}
            >
              x{z}
            </button>
          ))}
          {backAvailable && (
            <button
              type="button"
              onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
              className="px-2.5 min-h-[40px] rounded-xl text-[11px] font-bold text-white/90 hover:bg-white/10"
            >
              {side === 'front' ? 'Detrás' : 'Delante'}
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="btn-close-lupa"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-2xl bg-petrol-dark/90 hover:bg-petrol text-white text-xs font-bold border border-white/25 shadow-lg transition-colors"
          aria-label="Cerrar lupa"
        >
          <X className="w-4 h-4 text-yarn-mustard" />
          <span>Cerrar</span>
        </button>
      </div>

      {/* Lente circular dentro del visor 3D (siempre dentro de los límites del visor) */}
      <canvas
        ref={lensRef}
        data-testid="lupa-lens-canvas"
        className="absolute rounded-full border-[3px] border-yarn-mustard shadow-[0_14px_36px_rgba(15,35,50,0.45)] pointer-events-none"
        style={{
          width: lensSize,
          height: lensSize,
          left: `clamp(10px, calc(${pos.x * 100}% - ${lensSize / 2}px), calc(100% - ${lensSize + 10}px))`,
          top: `clamp(60px, calc(${pos.y * 100}% - ${lensSize / 2}px), calc(100% - ${lensSize + 42}px))`,
        }}
      />

      {/* Indicación corta en la base del visor */}
      <div className="absolute bottom-3 left-3 right-3 flex justify-center pointer-events-none">
        <span className="px-3 py-1 rounded-full bg-petrol-dark/85 backdrop-blur-md border border-white/15 text-[11px] text-white font-medium shadow-md">
          Mueve el dedo o el ratón sobre el calcetín para ver el tejido de cerca
        </span>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Modo interactivo DENTRO del visor 3D para mover, escalar (pinch / +/- / rueda)
// y alternar Delante/Detrás directamente sobre el calcetín con el dedo o ratón.
// ---------------------------------------------------------------------------
interface InlineLogoMoveOverlayProps {
  config: ExtendedSockConfig;
  onUpdateLogoTransform?: (patch: { yPos?: number; rotation?: number; scale?: number }) => void;
  onChangeLogoPosition?: (pos: LogoPosition) => void;
  onClose: () => void;
}

const InlineLogoMoveOverlay: React.FC<InlineLogoMoveOverlayProps> = ({
  config,
  onUpdateLogoTransform,
  onChangeLogoPosition,
  onClose,
}) => {
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startYPos: number;
    startRot: number;
  } | null>(null);
  const pinchRef = useRef<{
    startDist: number;
    startScale: number;
  } | null>(null);

  const clampYPos = (v: number) => Math.max(0.05, Math.min(0.95, Math.round(v * 100) / 100));
  const clampRot = (v: number) => Math.max(-90, Math.min(90, Math.round(v)));
  const clampScale = (v: number) => Math.max(0.4, Math.min(1.5, Math.round(v * 20) / 20));

  const getPinchDistance = (pts: { x: number; y: number }[]) => {
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startYPos: config.logo.yPos ?? 0.45,
        startRot: config.logo.rotation ?? 0,
      };
      pinchRef.current = null;
    } else if (pts.length >= 2) {
      dragRef.current = null;
      pinchRef.current = {
        startDist: Math.max(10, getPinchDistance(pts)),
        startScale: config.logo.scale ?? 1.15,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = Array.from(pointersRef.current.values());

    if (pts.length >= 2 && pinchRef.current) {
      const dist = getPinchDistance(pts);
      const ratio = dist / pinchRef.current.startDist;
      onUpdateLogoTransform?.({
        scale: clampScale(pinchRef.current.startScale * ratio),
      });
      return;
    }

    if (pts.length === 1 && dragRef.current) {
      const rect = e.currentTarget.getBoundingClientRect();
      const w = Math.max(160, rect.width);
      const h = Math.max(160, rect.height);
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;

      onUpdateLogoTransform?.({
        rotation: clampRot(dragRef.current.startRot + (dx / w) * 180),
        yPos: clampYPos(dragRef.current.startYPos + (dy / h) * 1.15),
      });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      pinchRef.current = null;
      dragRef.current = {
        startX: pts[0].x,
        startY: pts[0].y,
        startYPos: config.logo.yPos ?? 0.45,
        startRot: config.logo.rotation ?? 0,
      };
    } else if (pts.length === 0) {
      dragRef.current = null;
      pinchRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    onUpdateLogoTransform?.({
      scale: clampScale((config.logo.scale ?? 1.15) + delta),
    });
  };

  const logoPos = config.logoPosition || (config.logo.repeatBack ? 'both' : 'front');

  return (
    <div
      data-testid="logo-move-overlay"
      className="absolute inset-0 z-30 select-none touch-none cursor-grab active:cursor-grabbing bg-petrol-dark/10"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      onWheel={handleWheel}
    >
      {/* Barra superior del modo mover logo */}
      <div className="absolute top-2.5 sm:top-3 left-2.5 sm:left-3 right-2.5 sm:right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-auto">
        <div className="flex flex-wrap items-center gap-1 bg-petrol-dark/90 backdrop-blur-md p-1 rounded-2xl border border-white/20 shadow-lg">
          <button
            type="button"
            data-testid="move-overlay-scale-minus"
            onClick={() =>
              onUpdateLogoTransform?.({ scale: clampScale((config.logo.scale ?? 1.15) - 0.1) })
            }
            className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl text-sm font-extrabold text-white hover:bg-white/15"
            aria-label="Hacer logo más pequeño"
          >
            −
          </button>
          <span className="px-1.5 text-[11px] font-bold text-yarn-mustard">
            {Math.round((config.logo.scale ?? 1.15) * 100)}%
          </span>
          <button
            type="button"
            data-testid="move-overlay-scale-plus"
            onClick={() =>
              onUpdateLogoTransform?.({ scale: clampScale((config.logo.scale ?? 1.15) + 0.1) })
            }
            className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl text-sm font-extrabold text-white hover:bg-white/15"
            aria-label="Hacer logo más grande"
          >
            +
          </button>

          {onChangeLogoPosition && (
            <button
              type="button"
              data-testid="move-overlay-pos-toggle"
              onClick={() =>
                onChangeLogoPosition(
                  logoPos === 'front' ? 'back' : logoPos === 'back' ? 'both' : 'front'
                )
              }
              className="min-h-[40px] px-2.5 rounded-xl text-[11px] font-bold text-white/95 hover:bg-white/15 border-l border-white/15"
            >
              {logoPos === 'front' ? 'Delante' : logoPos === 'back' ? 'Detrás' : 'Ambos'}
            </button>
          )}

          <button
            type="button"
            data-testid="move-overlay-center"
            onClick={() => onUpdateLogoTransform?.({ yPos: 0.45, rotation: 0, scale: 1.15 })}
            className="min-h-[40px] px-2.5 rounded-xl text-[11px] font-bold text-white/90 hover:bg-white/15 inline-flex items-center gap-1 border-l border-white/15"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Centrar</span>
          </button>
        </div>

        <button
          type="button"
          data-testid="btn-close-move-logo"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-2xl bg-yarn-mustard hover:bg-white text-petrol-dark text-xs font-extrabold border border-white/25 shadow-lg transition-colors"
        >
          <span>Listo</span>
        </button>
      </div>

      {/* Indicación corta en la base del visor */}
      <div className="absolute bottom-3 left-3 right-3 flex justify-center pointer-events-none">
        <span className="px-3 py-1.5 rounded-full bg-petrol-dark/90 backdrop-blur-md border border-white/15 text-[11px] text-white font-medium shadow-md text-center">
          Arrastra para mover el logo · Pellizca o usa +/- para el tamaño
        </span>
      </div>
    </div>
  );
};

export const SockViewer3D: React.FC<SockViewer3DProps> = ({
  config,
  onSnapshotReady,
  captureSnapshotRef,
  onUseSampleLogo: _onUseSampleLogo,
  onGridReady,
  resetViewSignal,
  cameraFocusSignal,
  onUpdateLogoTransform,
  onChangeLogoPosition,
  moveLogoOpen,
  onMoveLogoOpenChange,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);

  const materialsRef = useRef<{
    cuff: THREE.MeshPhysicalMaterial;
    leg: THREE.MeshPhysicalMaterial;
    heel: THREE.MeshPhysicalMaterial;
    toe: THREE.MeshPhysicalMaterial;
  } | null>(null);

  const normalMapLegRef = useRef<THREE.CanvasTexture | null>(null);
  const roughMapLegRef = useRef<THREE.CanvasTexture | null>(null);
  const cuffRibNormalRef = useRef<THREE.CanvasTexture | null>(null);
  const cuffRibRoughRef = useRef<THREE.CanvasTexture | null>(null);
  const qualityProfileRef = useRef<ViewerQualityProfile | null>(null);
  const seamColorUniformRef = useRef<{ value: THREE.Color } | null>(null);

  const cuffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cuffTextureRef = useRef<THREE.CanvasTexture | null>(null);
  const legCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const legTextureRef = useRef<THREE.CanvasTexture | null>(null);

  const logoImageRef = useRef<HTMLImageElement | null>(null);
  const fullDesignImageRef = useRef<HTMLImageElement | null>(null);
  const [logoVersion, setLogoVersion] = useState(0);
  const [fullDesignVersion, setFullDesignVersion] = useState(0);
  const [currentGrid, setCurrentGrid] = useState<KnitPixelGrid | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [activePreset, setActivePreset] = useState<PresetKey | null>('frente');
  const [lupaOpen, setLupaOpen] = useState(false);
  const [internalMoveLogoOpen, setInternalMoveLogoOpen] = useState(false);
  const [lupaAnchor, setLupaAnchor] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.44 });
  const legBoundsRef = useRef<THREE.Box3 | null>(null);

  const isMoveLogoOpen = moveLogoOpen !== undefined ? moveLogoOpen : internalMoveLogoOpen;
  const setMoveLogoOpen = useCallback(
    (next: boolean) => {
      if (moveLogoOpen === undefined) {
        setInternalMoveLogoOpen(next);
      }
      onMoveLogoOpenChange?.(next);
    },
    [moveLogoOpen, onMoveLogoOpenChange]
  );

  // Refs estables para evitar recalcular texturas al girar la cámara o al cambiar callbacks del padre
  const configRef = useRef(config);
  configRef.current = config;
  const onSnapshotReadyRef = useRef(onSnapshotReady);
  onSnapshotReadyRef.current = onSnapshotReady;
  const onGridReadyRef = useRef(onGridReady);
  onGridReadyRef.current = onGridReady;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const isVisibleRef = useRef(true);
  const requestRenderRef = useRef<() => void>(() => {});
  const lastRenderedKeyRef = useRef<string>('');
  const hasInitialTextureRef = useRef(false);

  // Clave visual estable: ignora cantidad y material (no afectan a la textura 3D)
  const designKey = useMemo(
    () =>
      JSON.stringify({
        cuffColor: config.cuffColor,
        legColor: config.legColor,
        footColor: config.footColor,
        heelToeColor: config.heelToeColor,
        needleCount: config.needleCount ?? 168,
        sockSize: config.sockSize ?? '41-45',
        maxColors: config.maxColors ?? MAX_MACHINE_INKS,
        cleanEdges: config.cleanEdges ?? true,
        logoColorOverrides: config.logoColorOverrides,
        fullDesign: config.fullDesign,
        pattern: config.pattern,
        logo: config.logo,
        logoBg: config.logoBg,
        logoPosition: config.logoPosition,
        knittedText: config.knittedText,
      }),
    [
      config.cuffColor,
      config.legColor,
      config.footColor,
      config.heelToeColor,
      config.needleCount,
      config.sockSize,
      config.maxColors,
      config.cleanEdges,
      config.logoColorOverrides,
      config.fullDesign,
      config.pattern,
      config.logo,
      config.logoBg,
      config.logoPosition,
      config.knittedText,
    ]
  );

  const introAnimRef = useRef<{
    active: boolean;
    startTime: number;
    duration: number;
    startAngle: number;
    finalAngle: number;
  } | null>(null);

  const presetAnimRef = useRef<{
    active: boolean;
    startTime: number;
    duration: number;
    startTheta: number;
    targetTheta: number;
    startPhi: number;
    targetPhi: number;
    startDistance: number;
    targetDistance: number;
  } | null>(null);

  // Redraw all zone textures ONLY when designKey or logoVersion actually changes
  const updateZoneTextures = useCallback((forceKey?: string) => {
    const cuffCanvas = cuffCanvasRef.current;
    const cuffTex = cuffTextureRef.current;
    const legCanvas = legCanvasRef.current;
    const legTex = legTextureRef.current;
    const mats = materialsRef.current;

    if (!cuffCanvas || !cuffTex || !legCanvas || !legTex) return;

    if (forceKey && lastRenderedKeyRef.current === forceKey) {
      return;
    }

    const cfg = configRef.current;
    const cuffCtx = cuffCanvas.getContext('2d');
    if (!cuffCtx) return;

    // 0. Actualizar color y sheen real de algodón de puño, cuerpo, talón y puntera
    const htColor = cfg.heelToeColor || DEFAULT_HEEL_TOE_COLOR;
    const htDisplay = getRealisticDisplayColor(htColor);
    if (mats) {
      mats.heel.color.copy(htDisplay);
      mats.toe.color.copy(htDisplay);

      const applySheen = (mat: THREE.MeshPhysicalMaterial, hex: string) => {
        const sp = computeCottonSheenParams(hex);
        mat.sheen = sp.sheen;
        mat.sheenRoughness = sp.sheenRoughness;
        mat.sheenColor.copy(sp.sheenColor);
      };
      applySheen(mats.cuff, cfg.cuffColor);
      applySheen(mats.leg, cfg.legColor);
      applySheen(mats.heel, htColor);
      applySheen(mats.toe, htColor);

      if (seamColorUniformRef.current) {
        seamColorUniformRef.current.value.copy(htDisplay);
      }
    }

    const needles = cfg.needleCount === 200 ? 200 : 168;
    const cuffW = cuffCanvas.width;
    const cuffH = cuffCanvas.height;

    // =========================================================================
    // 1. CUFF CANVAS (Puño SIEMPRE en color liso con acanalado canalé 2x2 real)
    // =========================================================================
    cuffCtx.fillStyle = cfg.cuffColor;
    cuffCtx.fillRect(0, 0, cuffW, cuffH);
    renderCuffRibbingOverlay(cuffCtx, cuffW, cuffH, needles, cfg.cuffColor);

    const cuffRibRepeatX = needles / 32;
    if (cuffRibNormalRef.current) {
      cuffRibNormalRef.current.repeat.set(cuffRibRepeatX, 2.2);
      cuffRibNormalRef.current.needsUpdate = true;
    }
    if (cuffRibRoughRef.current) {
      cuffRibRoughRef.current.repeat.set(cuffRibRepeatX, 2.2);
      cuffRibRoughRef.current.needsUpdate = true;
    }
    cuffTex.needsUpdate = true;

    // =========================================================================
    // 2. REJILLA ÚNICA DEL CALCETÍN ENTERO (pierna + pie hasta la puntera)
    // =========================================================================
    const grid = buildKnitPixelGrid(cfg, logoImageRef.current, fullDesignImageRef.current);
    setCurrentGrid(grid);
    if (onGridReadyRef.current) {
      onGridReadyRef.current(grid);
    }

    const cellPx =
      qualityProfileRef.current?.legCellPx ??
      (typeof window !== 'undefined' && window.innerWidth < 768 ? 4 : 6);

    const syncZoneTexture = (
      canvas: HTMLCanvasElement,
      prevW: number,
      prevH: number,
      texRef: React.MutableRefObject<THREE.CanvasTexture | null>,
      mat?: THREE.MeshPhysicalMaterial
    ) => {
      const curTex = texRef.current;
      if (!curTex) return;
      if (canvas.width !== prevW || canvas.height !== prevH) {
        const nextTex = new THREE.CanvasTexture(canvas);
        nextTex.flipY = false;
        nextTex.wrapS = THREE.RepeatWrapping;
        nextTex.wrapT = THREE.ClampToEdgeWrapping;
        nextTex.colorSpace = THREE.SRGBColorSpace;
        nextTex.generateMipmaps = true;
        nextTex.minFilter = THREE.LinearMipmapLinearFilter;
        nextTex.magFilter = THREE.LinearFilter;
        nextTex.anisotropy = curTex.anisotropy;
        nextTex.needsUpdate = true;
        curTex.dispose();
        texRef.current = nextTex;
        if (mat) {
          mat.map = nextTex;
          mat.needsUpdate = true;
        }
      } else {
        curTex.needsUpdate = true;
      }
    };

    // Cuerpo completo continuo (pierna + pie hasta la puntera) en una sola textura unificada
    const prevLegW = legCanvas.width;
    const prevLegH = legCanvas.height;
    renderGridToKnitCanvas(
      grid,
      legCanvas,
      cellPx <= 4,
      cellPx,
      grid.hasFullDesign ? undefined : cfg.legColor
    );
    syncZoneTexture(legCanvas, prevLegW, prevLegH, legTextureRef, mats?.leg);

    const legNormRx = grid.width / 10;
    const legNormRy = grid.height / 10;
    if (normalMapLegRef.current) {
      normalMapLegRef.current.repeat.set(legNormRx, legNormRy);
      normalMapLegRef.current.needsUpdate = true;
    }
    if (roughMapLegRef.current) {
      roughMapLegRef.current.repeat.set(legNormRx, legNormRy);
      roughMapLegRef.current.needsUpdate = true;
    }

    if (forceKey) {
      lastRenderedKeyRef.current = forceKey;
    }
    hasInitialTextureRef.current = true;
    requestRenderRef.current();
  }, []);

  // Expose live snapshot capture helper for PDF, Preview, and Quote actions
  useEffect(() => {
    if (!captureSnapshotRef) return;
    captureSnapshotRef.current = () => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!renderer || !scene || !camera) return null;

      if (introAnimRef.current?.active && controls) {
        introAnimRef.current.active = false;
        const rHoriz = CAMERA_DISTANCE * Math.cos(ELEVATION_ANGLE);
        const rVert = CAMERA_DISTANCE * Math.sin(ELEVATION_ANGLE);
        camera.position.set(
          TARGET.x + rHoriz * Math.sin(PRESETS.frente),
          TARGET.y + rVert,
          TARGET.z + rHoriz * Math.cos(PRESETS.frente)
        );
        controls.target.copy(TARGET);
        controls.update();
      }

      renderer.render(scene, camera);
      try {
        return renderer.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    };
    return () => {
      if (captureSnapshotRef) {
        captureSnapshotRef.current = null;
      }
    };
  }, [captureSnapshotRef]);

  // Preload logo image (100% local in browser)
  useEffect(() => {
    let cancelled = false;
    if (config.logo.url) {
      const img = new Image();
      if (!config.logo.url.startsWith('data:') && !config.logo.url.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (cancelled) return;
        logoImageRef.current = img;
        setLogoVersion((v) => v + 1);
      };
      img.onerror = () => {
        if (cancelled) return;
        logoImageRef.current = null;
        setLogoVersion((v) => v + 1);
      };
      img.src = config.logo.url;
    } else {
      logoImageRef.current = null;
      setLogoVersion((v) => v + 1);
    }
    return () => {
      cancelled = true;
    };
  }, [config.logo.url]);

  // Preload full-sock design image (100% local in browser)
  const fullDesignUrl = config.fullDesign?.url || null;
  useEffect(() => {
    let cancelled = false;
    if (fullDesignUrl) {
      const img = new Image();
      if (!fullDesignUrl.startsWith('data:') && !fullDesignUrl.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (cancelled) return;
        fullDesignImageRef.current = img;
        setFullDesignVersion((v) => v + 1);
      };
      img.onerror = () => {
        if (cancelled) return;
        fullDesignImageRef.current = null;
        setFullDesignVersion((v) => v + 1);
      };
      img.src = fullDesignUrl;
    } else {
      fullDesignImageRef.current = null;
      setFullDesignVersion((v) => v + 1);
    }
    return () => {
      cancelled = true;
    };
  }, [fullDesignUrl]);

  // Redibujar texturas SOLO cuando cambia el diseño o las imágenes, con debounce suave
  useEffect(() => {
    const effectiveKey = `${designKey}|v=${logoVersion}|fd=${fullDesignVersion}`;
    if (!hasInitialTextureRef.current) {
      updateZoneTextures(effectiveKey);
      return;
    }
    const delayMs = isMoveLogoOpen ? 40 : 150;
    const timer = window.setTimeout(() => {
      updateZoneTextures(effectiveKey);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [designKey, logoVersion, fullDesignVersion, isMoveLogoOpen, updateZoneTextures]);

  // Desactivar giro de cámara mientras se mueve el logo o la lupa
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.enabled = !isMoveLogoOpen && !lupaOpen;
    }
  }, [isMoveLogoOpen, lupaOpen]);

  // Cerrar el modo mover logo si se quita el logo o pasa a all-over
  useEffect(() => {
    if ((!config.logo.url || config.logo.allOver) && isMoveLogoOpen) {
      setMoveLogoOpen(false);
    }
  }, [config.logo.url, config.logo.allOver, isMoveLogoOpen, setMoveLogoOpen]);

  // Update autoRotate on controls & wake on-demand renderer
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
      controlsRef.current.autoRotateSpeed = 2.0;
    }
    if (autoRotate) {
      requestRenderRef.current();
    }
  }, [autoRotate]);

  // Initialize Three.js scene and load GLTF model
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let isDisposed = false;
    let animationFrameId: number;

    // 1. Scene con fondo degradado claro de estudio (contraste nítido con calcetín blanco, negro y de color)
    const scene = new THREE.Scene();
    const studioBgTex = createStudioBackgroundTexture();
    if (studioBgTex) {
      scene.background = studioBgTex;
    }
    sceneRef.current = scene;

    // 2. Camera
    const aspect = container.clientWidth / (container.clientHeight || 1);
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.1, 50);
    cameraRef.current = camera;

    const rHoriz = CAMERA_DISTANCE * Math.cos(ELEVATION_ANGLE);
    const rVert = CAMERA_DISTANCE * Math.sin(ELEVATION_ANGLE);
    const initialAzimuth = PRESETS.frente;

    camera.position.set(
      TARGET.x + rHoriz * Math.sin(initialAzimuth),
      TARGET.y + rVert,
      TARGET.z + rHoriz * Math.cos(initialAzimuth)
    );
    camera.lookAt(TARGET);

    // 3. Renderer con calidad adaptativa y tono neutro Khronos PBR (fidelidad de color + blanco limpio + negro con detalle)
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    rendererRef.current = renderer;

    const quality = getViewerQualityProfile(renderer, window.innerWidth);
    qualityProfileRef.current = quality;

    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
    renderer.shadowMap.enabled = quality.enableRealShadow;
    if (quality.enableRealShadow) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0xcfdbe6, 1);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const maxAnisotropy = quality.maxAnisotropy;
    const normalAnisotropy = quality.normalAnisotropy;

    // Entorno fotográfico de estudio (softboxes PMREM procedurales, 0 KB de archivos externos)
    const studioEnvTex = createStudioSoftboxEnvironment(renderer);
    scene.environment = studioEnvTex;

    // 4. OrbitControls: vertical bloqueado entre ~60° y ~100°, giro horizontal libre, zoom acotado, sin paneo
    const controls = new OrbitControls(camera, renderer.domElement);
    controlsRef.current = controls;
    controls.target.copy(TARGET);
    controls.enableZoom = true;
    controls.minDistance = 1.95;
    controls.maxDistance = 4.2;
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minPolarAngle = Math.PI * (60 / 180);
    controls.maxPolarAngle = Math.PI * (100 / 180);

    // 5. Iluminación de estudio calibrada (esculpe el punto en blanco puro y conserva volumen en negros)
    const hemiLight = new THREE.HemisphereLight(0xfefeff, 0xcad5e0, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffdf9, 1.56);
    keyLight.position.set(-2.7, 3.3, 2.3);
    if (quality.enableRealShadow) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 512;
      keyLight.shadow.mapSize.height = 512;
      keyLight.shadow.camera.near = 1.5;
      keyLight.shadow.camera.far = 9.0;
      keyLight.shadow.camera.left = -0.9;
      keyLight.shadow.camera.right = 0.9;
      keyLight.shadow.camera.top = 1.3;
      keyLight.shadow.camera.bottom = -0.5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.radius = 4;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4fb, 0.56);
    fillLight.position.set(2.6, 1.7, 2.1);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.92);
    rimLight.position.set(1.4, 2.5, -2.8);
    scene.add(rimLight);

    // 6. Peana cilíndrica mate de estudio (con recepción de sombra suave en escritorio)
    const podiumGeo = new THREE.CylinderGeometry(0.40, 0.42, 0.075, 64);
    const podiumMat = new THREE.MeshStandardMaterial({
      color: 0xd5dfe8,
      roughness: 0.68,
      metalness: 0.02,
      envMapIntensity: 0.5,
    });
    const podium = new THREE.Mesh(podiumGeo, podiumMat);
    podium.position.set(0, -0.0375, 0);
    podium.receiveShadow = quality.enableRealShadow;
    scene.add(podium);

    // Sombra de contacto adaptada a la pisada del calcetín sobre la peana
    const contactShadowTex = createFootprintContactShadowTexture();
    const contactShadowGeo = new THREE.PlaneGeometry(0.68, 0.68);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: quality.enableRealShadow ? 0.78 : 0.95,
    });
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(-0.06, 0.0015, 0.03);
    scene.add(contactShadow);

    // 7. Mapas PBR textiles procedurales (Normal + Roughness):
    //    - Punto jersey para caña, pie, talón y puntera
    //    - Canalé 2x2 profundo para el puño
    //    - Rizo esponjoso para la planta del pie
    const jerseyPbr = createJerseyKnitPbrMaps(quality.pbrTileSize, normalAnisotropy);
    const cuffRibPbr = createCuffRibPbrMaps(quality.pbrTileSize, normalAnisotropy);
    const terryRizoPbr = createTerryRizoPbrMaps(Math.min(256, quality.pbrTileSize), normalAnisotropy);

    const cloneRepeatTex = (src: THREE.CanvasTexture | null, rx: number, ry: number) => {
      if (!src) return null;
      const cloned = src.clone();
      cloned.repeat.set(rx, ry);
      cloned.anisotropy = normalAnisotropy;
      cloned.needsUpdate = true;
      return cloned;
    };

    const normalMapLeg = cloneRepeatTex(jerseyPbr.normalMap, 16.8, 39);
    const roughMapLeg = cloneRepeatTex(jerseyPbr.roughnessMap, 16.8, 39);
    normalMapLegRef.current = normalMapLeg;
    roughMapLegRef.current = roughMapLeg;

    const normalMapHeel = cloneRepeatTex(jerseyPbr.normalMap, 10, 18);
    const roughMapHeel = cloneRepeatTex(jerseyPbr.roughnessMap, 10, 18);
    const normalMapToe = cloneRepeatTex(jerseyPbr.normalMap, 11, 15);
    const roughMapToe = cloneRepeatTex(jerseyPbr.roughnessMap, 11, 15);

    const normalMapCuffRib = cloneRepeatTex(cuffRibPbr.normalMap, 5.25, 2.2);
    const roughMapCuffRib = cloneRepeatTex(cuffRibPbr.roughnessMap, 5.25, 2.2);
    cuffRibNormalRef.current = normalMapCuffRib;
    cuffRibRoughRef.current = roughMapCuffRib;

    // 8. Texturas de color de zona con filtrado suave y anisotropía
    const makeZoneTexture = (
      canvasRef: React.MutableRefObject<HTMLCanvasElement | null>,
      texRef: React.MutableRefObject<THREE.CanvasTexture | null>,
      initialColor: string,
      width = quality.zoneTexSize,
      height = quality.zoneTexSize
    ) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = initialColor;
        ctx.fillRect(0, 0, width, height);
      }
      canvasRef.current = canvas;

      const tex = new THREE.CanvasTexture(canvas);
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = maxAnisotropy;
      texRef.current = tex;
      return tex;
    };

    const cuffTexture = makeZoneTexture(
      cuffCanvasRef,
      cuffTextureRef,
      config.cuffColor,
      quality.zoneTexSize,
      quality.zoneTexSize
    );
    const legTexture = makeZoneTexture(
      legCanvasRef,
      legTextureRef,
      config.legColor,
      168 * quality.legCellPx,
      454 * quality.legCellPx
    );

    // 9. Materiales físicos de algodón tejido (MeshPhysicalMaterial con sheen, relieve PBR y rugosidad real)
    const initCuffSheen = computeCottonSheenParams(config.cuffColor);
    const cuffMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: cuffTexture,
      roughness: 0.96,
      roughnessMap: roughMapCuffRib,
      metalness: 0,
      envMapIntensity: 0.34,
      sheen: initCuffSheen.sheen,
      sheenRoughness: initCuffSheen.sheenRoughness,
      sheenColor: initCuffSheen.sheenColor,
      normalMap: normalMapCuffRib,
      normalScale: new THREE.Vector2(1.5, 0.75),
    });

    const initLegSheen = computeCottonSheenParams(config.legColor);
    const legMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: legTexture,
      roughness: 0.96,
      roughnessMap: roughMapLeg,
      metalness: 0,
      envMapIntensity: 0.32,
      sheen: initLegSheen.sheen,
      sheenRoughness: initLegSheen.sheenRoughness,
      sheenColor: initLegSheen.sheenColor,
      normalMap: normalMapLeg,
      normalScale: new THREE.Vector2(1.65, 1.65),
    });

    const initHtHex = config.heelToeColor || DEFAULT_HEEL_TOE_COLOR;
    const initHtColor = getRealisticDisplayColor(initHtHex);
    const initHtSheen = computeCottonSheenParams(initHtHex);

    const seamColorUniform = { value: initHtColor.clone() };
    seamColorUniformRef.current = seamColorUniform;
    const heelCenterVec = new THREE.Vector3(...SOCK_SEAM_PARAMS.heelCenter);
    const toeNormalVec = new THREE.Vector3(...SOCK_SEAM_PARAMS.toePlaneN);

    const enableSoleRizo = Boolean(
      quality.enableSoleRizoShader &&
        terryRizoPbr.normalMap &&
        terryRizoPbr.roughnessMap &&
        terryRizoPbr.aoMap
    );

    // Costura tejida sutil exactamente sobre los cortes limpios de talón/puntera + rizo esponjoso en planta del pie
    const applyBodySeamAndRizoShader = (
      mat: THREE.MeshPhysicalMaterial,
      role: 'body' | 'heel' | 'toe'
    ) => {
      if (role === 'body' && enableSoleRizo) {
        mat.defines = { ...(mat.defines || {}), USE_SOLE_RIZO: '' };
      }
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uHeelCenter = { value: heelCenterVec };
        shader.uniforms.uHeelRadius = { value: SOCK_SEAM_PARAMS.heelRadius };
        shader.uniforms.uToeN = { value: toeNormalVec };
        shader.uniforms.uToeD = { value: SOCK_SEAM_PARAMS.toePlaneD };
        shader.uniforms.uHeelToeColor = seamColorUniform;
        if (role === 'body' && enableSoleRizo) {
          shader.uniforms.uTerryNormalMap = { value: terryRizoPbr.normalMap };
          shader.uniforms.uTerryRoughnessMap = { value: terryRizoPbr.roughnessMap };
          shader.uniforms.uTerryAoMap = { value: terryRizoPbr.aoMap };
        }

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
attribute float aSoleWeight;
varying float vSoleWeight;
varying vec3 vSockLocalPos;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
vSoleWeight = aSoleWeight;
vSockLocalPos = position;`
          );

        const seamDistExpr =
          role === 'heel'
            ? 'abs( length( vSockLocalPos - uHeelCenter ) - uHeelRadius )'
            : role === 'toe'
              ? 'abs( dot( vSockLocalPos, uToeN ) + uToeD )'
              : 'min( abs( length( vSockLocalPos - uHeelCenter ) - uHeelRadius ), abs( dot( vSockLocalPos, uToeN ) + uToeD ) )';

        const seamMaskGuard = role === 'body' ? 'step( vSockLocalPos.y, 0.54 )' : '1.0';
        const grooveColorExpr =
          role === 'body'
            ? `float mmzColorDiff = length( uHeelToeColor - diffuseColor.rgb );
float mmzGrooveAmp = mix( 0.018, 0.060, clamp( mmzColorDiff * 1.35, 0.0, 1.0 ) );`
            : `float mmzGrooveAmp = 0.042;`;

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform vec3 uHeelCenter;
uniform float uHeelRadius;
uniform vec3 uToeN;
uniform float uToeD;
uniform vec3 uHeelToeColor;
varying float vSoleWeight;
varying vec3 vSockLocalPos;
#ifdef USE_SOLE_RIZO
  uniform sampler2D uTerryNormalMap;
  uniform sampler2D uTerryRoughnessMap;
  uniform sampler2D uTerryAoMap;
#endif`
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
#if defined( USE_SOLE_RIZO ) && defined( USE_NORMALMAP_TANGENTSPACE )
  float mmzSoleMask = clamp( vSoleWeight, 0.0, 1.0 );
  float mmzSoleAo = texture2D( uTerryAoMap, vNormalMapUv * 0.62 ).r;
  vec3 mmzRizoShade = mix( vec3(0.76, 0.79, 0.83), vec3(1.02, 1.02, 1.02), mmzSoleAo );
  diffuseColor.rgb *= mix( vec3(1.0), mmzRizoShade, mmzSoleMask );
#endif
float mmzSeamDist = ${seamDistExpr};
float mmzSeamGroove = exp( -( mmzSeamDist * mmzSeamDist ) / ( 0.0020 * 0.0020 ) ) * ${seamMaskGuard};
${grooveColorExpr}
diffuseColor.rgb *= ( 1.0 - mmzGrooveAmp * mmzSeamGroove );`
          )
          .replace(
            'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
            `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
#ifdef USE_SOLE_RIZO
  float soleW = clamp( vSoleWeight, 0.0, 1.0 );
  vec3 rizoN = texture2D( uTerryNormalMap, vNormalMapUv * 0.62 ).xyz * 2.0 - 1.0;
  rizoN.xy *= 2.35;
  mapN = normalize( mix( mapN, rizoN, soleW * 0.94 ) );
#endif`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
#if defined( USE_SOLE_RIZO ) && defined( USE_ROUGHNESSMAP )
  float soleRough = texture2D( uTerryRoughnessMap, vRoughnessMapUv * 0.62 ).g;
  roughnessFactor = mix( roughnessFactor, max( roughnessFactor, soleRough * 0.99 ), clamp( vSoleWeight, 0.0, 1.0 ) * 0.92 );
#endif`
          );
      };
      mat.customProgramCacheKey = () =>
        `mmz-fullsock-seam-${role}-${role === 'body' && enableSoleRizo ? 'rizo' : 'base'}-v2`;
    };

    const heelMat = new THREE.MeshPhysicalMaterial({
      color: initHtColor.clone(),
      roughness: 0.96,
      roughnessMap: roughMapHeel,
      metalness: 0,
      envMapIntensity: 0.35,
      sheen: initHtSheen.sheen,
      sheenRoughness: initHtSheen.sheenRoughness,
      sheenColor: initHtSheen.sheenColor.clone(),
      normalMap: normalMapHeel,
      normalScale: new THREE.Vector2(1.55, 1.55),
    });

    const toeMat = new THREE.MeshPhysicalMaterial({
      color: initHtColor.clone(),
      roughness: 0.96,
      roughnessMap: roughMapToe,
      metalness: 0,
      envMapIntensity: 0.35,
      sheen: initHtSheen.sheen,
      sheenRoughness: initHtSheen.sheenRoughness,
      sheenColor: initHtSheen.sheenColor.clone(),
      normalMap: normalMapToe,
      normalScale: new THREE.Vector2(1.55, 1.55),
    });

    applyBodySeamAndRizoShader(legMat, 'body');
    applyBodySeamAndRizoShader(heelMat, 'heel');
    applyBodySeamAndRizoShader(toeMat, 'toe');

    materialsRef.current = {
      cuff: cuffMat,
      leg: legMat,
      heel: heelMat,
      toe: toeMat,
    };

    // 10. Cargar modelo 3D (/calcetin-mmz.glb)
    const loader = new GLTFLoader();
    loader.load(
      '/calcetin-mmz.glb',
      (gltf) => {
        if (isDisposed) return;

        gltf.scene.position.set(-0.16, 0, 0.03);

        // Recortar de forma limpia y estanca las uniones puño-pierna, pie-puntera y pie-talón y unificar UVs de pierna + pie
        let cuffMeshRef: THREE.Mesh | null = null;
        let legMeshRef: THREE.Mesh | null = null;
        let footMeshRef: THREE.Mesh | null = null;
        let toeMeshRef: THREE.Mesh | null = null;
        let heelMeshRef: THREE.Mesh | null = null;
        gltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            const matName =
              (Array.isArray(m.material) ? m.material[0]?.name : m.material?.name) || '';
            if (matName === 'cuff') cuffMeshRef = m;
            else if (matName === 'leg') legMeshRef = m;
            else if (matName === 'foot') footMeshRef = m;
            else if (matName === 'toe') toeMeshRef = m;
            else if (matName === 'heel') heelMeshRef = m;
          }
        });
        if (cuffMeshRef && legMeshRef) {
          refineSockCuffLegSeam(cuffMeshRef, legMeshRef);
          repairCuffTopRim((cuffMeshRef as THREE.Mesh).geometry);
        }
        if (footMeshRef && toeMeshRef && heelMeshRef) {
          refineSockFootToeHeelSeams(footMeshRef, toeMeshRef, heelMeshRef);
        }
        if (legMeshRef && footMeshRef) {
          applyUnifiedSockBodyUvs(legMeshRef, footMeshRef, heelMeshRef);
        }

        const computeSoleWeightsAttr = (geo: THREE.BufferGeometry, zeroOnly: boolean) => {
          const pAttr = geo.attributes.position;
          const nAttr = geo.attributes.normal;
          if (!pAttr) return;
          const weights = new Float32Array(pAttr.count);
          if (!zeroOnly) {
            for (let i = 0; i < pAttr.count; i++) {
              const y = pAttr.getY(i);
              const ny = nAttr ? nAttr.getY(i) : 0;
              const nyTerm = smoothstep(0.18, -0.32, ny);
              const yTerm = smoothstep(0.32, 0.14, y);
              weights[i] = nyTerm * yTerm;
            }
          }
          geo.setAttribute('aSoleWeight', new THREE.BufferAttribute(weights, 1));
        };

        gltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;

            const name =
              (Array.isArray(mesh.material)
                ? mesh.material[0]?.name
                : mesh.material?.name) || '';

            const posAttr = mesh.geometry.attributes.position;
            const uvAttr = mesh.geometry.attributes.uv;

            if (quality.enableRealShadow) {
              mesh.castShadow = true;
            }

            if (posAttr && uvAttr && name === 'cuff') {
              let minY = Infinity;
              let maxY = -Infinity;
              for (let i = 0; i < posAttr.count; i++) {
                const y = posAttr.getY(i);
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
              const spanY = Math.max(0.001, maxY - minY);
              for (let i = 0; i < uvAttr.count; i++) {
                const y = posAttr.getY(i);
                const u = Math.max(0.0, Math.min(1.0, uvAttr.getX(i)));
                const vNorm = Math.max(0.002, Math.min(0.998, (maxY - y) / spanY));
                uvAttr.setXY(i, u, vNorm);
              }
              uvAttr.needsUpdate = true;
            }

            if (name === 'cuff') {
              mesh.material = cuffMat;
            } else if (name === 'leg') {
              computeSoleWeightsAttr(mesh.geometry, true);
              mesh.material = legMat;
            } else if (name === 'foot') {
              computeSoleWeightsAttr(mesh.geometry, false);
              mesh.material = legMat;
            } else if (name === 'heel') {
              computeSoleWeightsAttr(mesh.geometry, true);
              mesh.material = heelMat;
            } else if (name === 'toe') {
              computeSoleWeightsAttr(mesh.geometry, true);
              mesh.material = toeMat;
            }
          }
        });

        scene.add(gltf.scene);
        gltf.scene.updateMatrixWorld(true);
        // Guardar la caja envolvente real de la caña para centrar la lupa exactamente sobre el logo
        if (legMeshRef) {
          legBoundsRef.current = new THREE.Box3().setFromObject(legMeshRef);
        }
        setIsLoading(false);
        setLoadError(null);

        updateZoneTextures();

        const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!prefersReduced) {
          introAnimRef.current = {
            active: true,
            startTime: performance.now(),
            duration: 2400,
            startAngle: PRESETS.frente - Math.PI * 2,
            finalAngle: PRESETS.frente,
          };
        }

        if (onSnapshotReadyRef.current) {
          setTimeout(() => {
            if (isDisposed) return;
            renderer.render(scene, camera);
            try {
              const url = renderer.domElement.toDataURL('image/png');
              onSnapshotReadyRef.current?.(url);
            } catch {
              // ignore snapshot error
            }
          }, 500);
        }

        requestRenderRef.current();
      },
      undefined,
      (error) => {
        if (isDisposed) return;
        console.error('Error loading sock 3D model:', error);
        setIsLoading(false);
        setLoadError('No se pudo cargar el modelo 3D del calcetín.');
      }
    );

    // Renderizado bajo demanda: máximo 1 RAF pendiente a la vez (sin fork bomb con OrbitControls 'change')
    let rafActive = false;
    let isTicking = false;
    let needsFrame = true;
    const prevCamPos = new THREE.Vector3().copy(camera.position);

    const tick = (currentTime: number) => {
      rafActive = false;
      if (isDisposed || !isVisibleRef.current) return;

      isTicking = true;
      let keepLooping = false;

      if (introAnimRef.current?.active) {
        const anim = introAnimRef.current;
        const elapsed = currentTime - anim.startTime;
        const progress = Math.min(elapsed / anim.duration, 1.0);
        const ease = 1.0 - Math.pow(1.0 - progress, 3);
        const currentAngle = anim.startAngle + (anim.finalAngle - anim.startAngle) * ease;

        camera.position.set(
          TARGET.x + rHoriz * Math.sin(currentAngle),
          TARGET.y + rVert,
          TARGET.z + rHoriz * Math.cos(currentAngle)
        );
        controls.target.copy(TARGET);
        controls.update();

        if (progress >= 1.0) {
          anim.active = false;
        } else {
          keepLooping = true;
        }
      } else if (presetAnimRef.current?.active) {
        const anim = presetAnimRef.current;
        const elapsed = currentTime - anim.startTime;
        const progress = Math.min(elapsed / anim.duration, 1.0);
        const ease = 1.0 - Math.pow(1.0 - progress, 3);

        const currentTheta = anim.startTheta + (anim.targetTheta - anim.startTheta) * ease;
        const currentPhi = anim.startPhi + (anim.targetPhi - anim.startPhi) * ease;
        const currentDist = anim.startDistance + (anim.targetDistance - anim.startDistance) * ease;

        const curRHoriz = currentDist * Math.cos(currentPhi);
        const curRVert = currentDist * Math.sin(currentPhi);

        camera.position.set(
          TARGET.x + curRHoriz * Math.sin(currentTheta),
          TARGET.y + curRVert,
          TARGET.z + curRHoriz * Math.cos(currentTheta)
        );
        controls.target.copy(TARGET);
        controls.update();

        if (progress >= 1.0) {
          anim.active = false;
        } else {
          keepLooping = true;
        }
      } else {
        controls.update();
      }

      isTicking = false;

      const camDeltaSq = prevCamPos.distanceToSquared(camera.position);
      if (camDeltaSq > 1e-7) {
        prevCamPos.copy(camera.position);
        keepLooping = true;
      }

      if (autoRotateRef.current) {
        keepLooping = true;
      }

      if (needsFrame || keepLooping) {
        needsFrame = false;
        renderer.render(scene, camera);
      }

      if (keepLooping && !rafActive && isVisibleRef.current && !isDisposed) {
        rafActive = true;
        animationFrameId = requestAnimationFrame(tick);
      }
    };

    const requestRender = () => {
      needsFrame = true;
      if (!isTicking && !rafActive && isVisibleRef.current && !isDisposed) {
        rafActive = true;
        animationFrameId = requestAnimationFrame(tick);
      }
    };
    requestRenderRef.current = requestRender;

    const handleUserInteraction = () => {
      if (introAnimRef.current?.active) introAnimRef.current.active = false;
      if (presetAnimRef.current?.active) presetAnimRef.current.active = false;
      requestRender();
    };
    container.addEventListener('pointerdown', handleUserInteraction, { passive: true });
    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', requestRender);

    let isInViewport = true;
    const syncVisibility = () => {
      const active = isInViewport && document.visibilityState !== 'hidden';
      isVisibleRef.current = active;
      if (active) {
        requestRender();
      } else if (rafActive) {
        cancelAnimationFrame(animationFrameId);
        rafActive = false;
      }
    };

    const visibilityObserver = new IntersectionObserver(
      ([entry]) => {
        isInViewport = entry.isIntersecting;
        syncVisibility();
      },
      { rootMargin: '150px' }
    );
    visibilityObserver.observe(container);
    document.addEventListener('visibilitychange', syncVisibility);

    requestRender();

    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      const width = container.clientWidth;
      const height = container.clientHeight || 1;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      requestRender();
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    return () => {
      isDisposed = true;
      cancelAnimationFrame(animationFrameId);
      container.removeEventListener('pointerdown', handleUserInteraction);
      controls.removeEventListener('change', requestRender);
      controls.removeEventListener('start', requestRender);
      document.removeEventListener('visibilitychange', syncVisibility);
      visibilityObserver.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      podiumGeo.dispose();
      podiumMat.dispose();
      studioBgTex?.dispose();
      studioEnvTex?.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex?.dispose();
      jerseyPbr.dispose();
      cuffRibPbr.dispose();
      terryRizoPbr.dispose();
      normalMapLeg?.dispose();
      roughMapLeg?.dispose();
      normalMapHeel?.dispose();
      roughMapHeel?.dispose();
      normalMapToe?.dispose();
      roughMapToe?.dispose();
      normalMapCuffRib?.dispose();
      roughMapCuffRib?.dispose();
      cuffTexture.dispose();
      legTextureRef.current?.dispose();
      cuffMat.dispose();
      legMat.dispose();
      heelMat.dispose();
      toeMat.dispose();
      if (renderer.domElement && container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setCameraPreset = (preset: PresetKey) => {
    if (!controlsRef.current || !cameraRef.current) return;
    const camera = cameraRef.current;

    if (introAnimRef.current?.active) introAnimRef.current.active = false;

    setActivePreset(preset);
    setAutoRotate(false);

    const dx = camera.position.x - TARGET.x;
    const dy = camera.position.y - TARGET.y;
    const dz = camera.position.z - TARGET.z;
    const currentDist = Math.max(0.5, Math.sqrt(dx * dx + dy * dy + dz * dz));

    const currentTheta = Math.atan2(dx, dz);
    const currentPhi = Math.asin(Math.max(-0.99, Math.min(0.99, dy / currentDist)));

    const targetThetaValue = PRESETS[preset];
    const targetPhi = ELEVATION_ANGLE;

    let deltaTheta = targetThetaValue - currentTheta;
    while (deltaTheta > Math.PI) deltaTheta -= 2 * Math.PI;
    while (deltaTheta < -Math.PI) deltaTheta += 2 * Math.PI;

    presetAnimRef.current = {
      active: true,
      startTime: performance.now(),
      duration: 550,
      startTheta: currentTheta,
      targetTheta: currentTheta + deltaTheta,
      startPhi: currentPhi,
      targetPhi,
      startDistance: currentDist,
      targetDistance: CAMERA_DISTANCE,
    };
    requestRenderRef.current();
  };

  // Proyecta el centro real del logo (o el centro de la caña si no hay logo) a coordenadas [0..1] del visor
  const computeLogoScreenAnchor = useCallback((): { x: number; y: number } => {
    const camera = cameraRef.current;
    const legBox = legBoundsRef.current;
    if (!camera || !legBox) return { x: 0.5, y: 0.44 };

    const center = new THREE.Vector3();
    legBox.getCenter(center);

    // Calcular altura del logo dentro de la pierna usando logoRect (v=0 arriba, v=1 abajo de la pierna)
    let vLogo = 0.5;
    if (currentGrid?.logoRect) {
      vLogo = currentGrid.logoRect.rowCenter / Math.max(1, currentGrid.legRows);
    } else if (currentGrid) {
      vLogo =
        ((currentGrid.safeZone.minRow + currentGrid.safeZone.maxRow) * 0.5) /
        Math.max(1, currentGrid.legRows);
    }
    const worldY = legBox.max.y - vLogo * (legBox.max.y - legBox.min.y);

    // Usar la cámara en la vista frontal final para que coincida exactamente al abrir la lupa
    const rH = CAMERA_DISTANCE * Math.cos(ELEVATION_ANGLE);
    const rV = CAMERA_DISTANCE * Math.sin(ELEVATION_ANGLE);
    const camClone = camera.clone();
    camClone.position.set(
      TARGET.x + rH * Math.sin(PRESETS.frente),
      TARGET.y + rV,
      TARGET.z + rH * Math.cos(PRESETS.frente)
    );
    camClone.lookAt(TARGET);
    camClone.updateMatrixWorld(true);

    const worldPt = new THREE.Vector3(center.x, worldY, center.z);
    worldPt.project(camClone);

    return {
      x: Math.max(0.22, Math.min(0.78, (worldPt.x + 1) * 0.5)),
      y: Math.max(0.26, Math.min(0.68, (1 - worldPt.y) * 0.5)),
    };
  }, [currentGrid]);

  // Al cambiar de paso (o pulsar Atrás/Siguiente), el calcetín vuelve solo a la vista de frente
  const setCameraPresetRef = useRef(setCameraPreset);
  setCameraPresetRef.current = setCameraPreset;
  const setMoveLogoOpenRef = useRef(setMoveLogoOpen);
  setMoveLogoOpenRef.current = setMoveLogoOpen;
  useEffect(() => {
    if (resetViewSignal && resetViewSignal > 0) {
      setLupaOpen(false);
      setMoveLogoOpenRef.current(false);
      setCameraPresetRef.current('frente');
    }
  }, [resetViewSignal]);

  useEffect(() => {
    if (cameraFocusSignal && cameraFocusSignal.seq > 0) {
      setLupaOpen(false);
      setCameraPresetRef.current(cameraFocusSignal.preset);
    }
  }, [cameraFocusSignal]);

  const canMoveLogo = Boolean(config.logo.url && !config.logo.allOver && onUpdateLogoTransform);

  return (
    <div
      data-testid="sock-viewer-card"
      className="relative w-full rounded-3xl overflow-hidden bg-gradient-to-b from-[#D2DCE6] via-[#DCE5EE] to-[#B9C6D3] border border-slate-300/80 shadow-float select-none flex flex-col"
    >
      <div className="relative w-full h-[350px] sm:h-[450px] md:h-[500px]">
        {/* Top-left Overlay: View Presets (sin tapar botones de acción en móvil) */}
        {!lupaOpen && !isMoveLogoOpen && (
          <div className="absolute top-2.5 sm:top-4 left-2.5 sm:left-4 z-20 pointer-events-auto">
            <div className="flex items-center gap-0.5 sm:gap-1 bg-petrol-dark/80 backdrop-blur-md p-1 rounded-2xl shadow-md border border-white/20">
              {(['frente', 'lado', 'talon'] as PresetKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  data-testid={`btn-preset-${key}`}
                  onClick={() => setCameraPreset(key)}
                  className={`px-2 sm:px-3 min-h-[36px] text-[11px] sm:text-xs font-bold rounded-xl transition-all capitalize whitespace-nowrap ${
                    activePreset === key && !autoRotate
                      ? 'bg-yarn-mustard text-petrol-dark shadow-xs'
                      : 'text-white/90 hover:bg-white/10'
                  }`}
                >
                  {key === 'talon' ? 'Talón' : key}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Center 3D WebGL Canvas */}
        <div
          ref={mountRef}
          className="w-full h-full cursor-grab active:cursor-grabbing relative"
          aria-label="Visor 3D interactivo del calcetín sobre peana"
        >
          {isLoading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#DCE5EE]/85 backdrop-blur-xs z-10">
              <div className="flex items-center gap-2 text-petrol-dark font-semibold text-sm">
                <Sparkles className="w-5 h-5 text-turquoise animate-pulse" />
                <span>Cargando calcetín 3D...</span>
              </div>
            </div>
          )}

          {loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#DCE5EE]/95 backdrop-blur-sm z-30 p-6 text-center">
              <div className="w-12 h-12 rounded-full bg-red-500/15 text-red-600 flex items-center justify-center mb-3">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h4 className="text-base font-bold text-petrol-dark mb-1">Error al cargar el visor 3D</h4>
              <p className="text-xs text-slate-600 mb-4 max-w-xs">{loadError}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-petrol text-white text-xs font-semibold rounded-xl hover:bg-petrol-dark transition-colors shadow-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reintentar</span>
              </button>
            </div>
          )}
        </div>

        {lupaOpen && (
          <InlineKnitLupa
            grid={currentGrid}
            config={config}
            initialAnchor={lupaAnchor}
            onClose={() => setLupaOpen(false)}
          />
        )}

        {isMoveLogoOpen && canMoveLogo && !lupaOpen && (
          <InlineLogoMoveOverlay
            config={config}
            onUpdateLogoTransform={onUpdateLogoTransform}
            onChangeLogoPosition={onChangeLogoPosition}
            onClose={() => setMoveLogoOpen(false)}
          />
        )}

        {/* Bottom Overlay inside canvas: Reset Front View Button & Drag hint */}
        {!lupaOpen && !isMoveLogoOpen && (
          <div className="absolute bottom-3 sm:bottom-4 left-3 sm:left-4 right-3 sm:right-4 z-20 flex items-center justify-between gap-2 pointer-events-none">
            <button
              type="button"
              data-testid="btn-reset-front"
              onClick={() => setCameraPreset('frente')}
              className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-2xl bg-petrol-dark/80 hover:bg-petrol-dark/95 backdrop-blur-md text-white text-xs font-bold shadow-md border border-white/20 pointer-events-auto transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-yarn-mustard flex-shrink-0" />
              <span>Volver a verlo de frente</span>
            </button>

            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-petrol-dark/75 backdrop-blur-md text-white text-[11px] font-medium border border-white/15 shadow-sm">
              <Eye className="w-3.5 h-3.5 text-yarn-mustard" />
              <span>Arrastra para girar</span>
            </div>
          </div>
        )}
      </div>

      {/* Action Buttons (Mover, Lupa, Girar): debajo del calcetín en móvil (<640px) y arriba-derecha en escritorio */}
      {!lupaOpen && !isMoveLogoOpen && (
        <div
          data-testid="viewer-actions-bar"
          className="relative z-20 flex items-center justify-center gap-2 px-3 py-2 bg-petrol-dark/95 border-t border-white/15 sm:border-0 sm:bg-transparent sm:p-0 sm:absolute sm:top-4 sm:right-4 pointer-events-auto"
        >
          {canMoveLogo && (
            <button
              type="button"
              data-testid="btn-move-logo"
              onClick={() => {
                const pos = config.logoPosition || (config.logo.repeatBack ? 'both' : 'front');
                setCameraPreset(pos === 'back' ? 'talon' : 'frente');
                setLupaOpen(false);
                setMoveLogoOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[40px] text-xs font-bold rounded-2xl backdrop-blur-md transition-all shadow-md border bg-petrol-dark/85 text-white border-white/20 hover:bg-petrol-dark whitespace-nowrap"
              aria-label="Mover y ajustar el tamaño del logo sobre el calcetín"
            >
              <Move className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-yarn-mustard flex-shrink-0" />
              <span className="hidden sm:inline">Mover logo</span>
              <span className="sm:hidden">Mover</span>
            </button>
          )}

          <button
            type="button"
            data-testid="btn-open-lupa"
            onClick={() => {
              setCameraPreset('frente');
              setMoveLogoOpen(false);
              setLupaAnchor(computeLogoScreenAnchor());
              setLupaOpen(true);
            }}
            className="flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[40px] text-xs font-bold rounded-2xl backdrop-blur-md transition-all shadow-md border bg-petrol-dark/80 text-white border-white/20 hover:bg-petrol-dark/95 whitespace-nowrap"
            aria-label="Abrir la lupa para ver el tejido de cerca"
          >
            <ZoomIn className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-yarn-mustard flex-shrink-0" />
            <span>Lupa</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (introAnimRef.current?.active) introAnimRef.current.active = false;
              if (presetAnimRef.current?.active) presetAnimRef.current.active = false;
              setAutoRotate(!autoRotate);
              if (!autoRotate) setActivePreset(null);
            }}
            className={`flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-bold rounded-2xl backdrop-blur-md transition-all shadow-md border whitespace-nowrap ${
              autoRotate
                ? 'bg-turquoise text-white border-turquoise shadow-glow'
                : 'bg-petrol-dark/80 text-white/95 border-white/20 hover:bg-petrol-dark/95'
            }`}
            aria-label={autoRotate ? 'Pausar giro continuo' : 'Activar giro continuo'}
          >
            <RotateCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${autoRotate ? 'animate-spin' : ''}`} />
            <span>Girar</span>
          </button>
        </div>
      )}
    </div>
  );
};
