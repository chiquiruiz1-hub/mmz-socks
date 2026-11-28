import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotateCw, Eye, Sparkles, AlertCircle, RefreshCw, ZoomIn, X } from 'lucide-react';
import { ExtendedSockConfig } from '../../utils/pricing';
import { DEFAULT_HEEL_TOE_COLOR } from '../../data/yarnPalette';
import { buildKnitPixelGrid, KnitPixelGrid } from '../../utils/knitPixelEngine';
import {
  renderGridToKnitCanvas,
  renderKnitMacroRegion,
  renderCuffRibbingOverlay,
  renderFootKnitOverlay,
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
 * Draw a pixelated Jacquard circle on a 2D context (for foot zone)
 */
function drawPixelatedCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  pixelSize = 6
) {
  ctx.fillStyle = color;
  const rSq = radius * radius;
  const startX = Math.floor((cx - radius) / pixelSize) * pixelSize;
  const endX = Math.ceil((cx + radius) / pixelSize) * pixelSize;
  const startY = Math.floor((cy - radius) / pixelSize) * pixelSize;
  const endY = Math.ceil((cy + radius) / pixelSize) * pixelSize;

  for (let y = startY; y <= endY; y += pixelSize) {
    for (let x = startX; x <= endX; x += pixelSize) {
      const dx = x + pixelSize / 2 - cx;
      const dy = y + pixelSize / 2 - cy;
      if (dx * dx + dy * dy <= rSq) {
        ctx.fillRect(x, y, pixelSize, pixelSize);
      }
    }
  }
}

/**
 * Draw horizontal Jacquard stripes knitted into the cuff with stitch-interlocked soft edges
 * (evita efecto pegatina y evita dientes de sierra / muaré en pantallas HiDPI).
 */
function drawJacquardStripes(
  ctx: CanvasRenderingContext2D,
  count: number,
  thickness: 'thin' | 'medium' | 'thick',
  stripeColor: string,
  vStart = 0.10,
  vEnd = 0.90,
  canvasW = 1024,
  canvasH = 1024,
  needles = 168
) {
  const safeCount = Math.max(2, Math.min(6, count));
  const span = vEnd - vStart;
  const step = span / safeCount;
  const ratio = thickness === 'thin' ? 0.28 : thickness === 'medium' ? 0.46 : 0.64;
  const bandH = step * ratio;
  const stitchW = canvasW / needles;

  for (let i = 0; i < safeCount; i++) {
    const centerV = vStart + step * (i + 0.5);
    const yTop = Math.round((centerV - bandH / 2) * canvasH);
    const hPx = Math.max(6, Math.round(bandH * canvasH));

    ctx.fillStyle = stripeColor;
    ctx.fillRect(0, yTop, canvasW, hPx);

    // Entrelazado suave por columna de aguja en borde superior/inferior (aspecto tejido, no pegatina)
    ctx.save();
    ctx.globalAlpha = 0.46;
    const interlockH = Math.max(1.5, canvasH / 420);
    for (let col = 0; col < needles; col++) {
      const sx = col * stitchW;
      const offset = (col & 1) === 0 ? 0 : interlockH * 0.55;
      ctx.fillRect(sx, yTop - interlockH + offset, stitchW * 0.72, interlockH);
      ctx.fillRect(sx, yTop + hPx - offset, stitchW * 0.72, interlockH);
    }
    ctx.restore();
  }
}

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
    // Algodón negro real refleja ~3-4 % de luz (evita silueta negra plana sin relieve)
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

  // 1) Centro horizontal del puño en la banda sana [0.91, 0.94]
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

  // 2) Perfil radial exterior de referencia en 36 sectores angulares (360°), suavizado circularmente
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

  // 3) Perfil radial real por altura en la franja superior y > 0.935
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
    // Suavizado angular ligero de la banda para evitar picos
    const tmp = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      tmp[b] = 0.2 * sliceR[s][(b - 1 + bins) % bins] + 0.6 * sliceR[s][b] + 0.2 * sliceR[s][(b + 1) % bins];
    }
    sliceR[s].set(tmp);
  }

  // 4) Reconstruir radialmente el contorno superior (360°) manteniendo cerrada y lisa la tapa superior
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

    // Remate elástico natural con bisel suave de ~3 % en el borde superior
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

interface SmoothSeamContour {
  center: THREE.Vector3;
  n: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  coeffs: number[];
  maxR: number;
}

function solveSmallLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let maxR = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[maxR][i])) maxR = r;
    }
    [M[i], M[maxR]] = [M[maxR], M[i]];
    const piv = M[i][i];
    if (Math.abs(piv) < 1e-12) continue;
    for (let j = i; j <= n; j++) M[i][j] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i];
      for (let j = i; j <= n; j++) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((row) => row[n]);
}

function computeSymEigen3x3(
  xx: number,
  xy: number,
  xz: number,
  yy: number,
  yz: number,
  zz: number
): Array<{ val: number; vec: THREE.Vector3 }> {
  const A = [
    [xx, xy, xz],
    [xy, yy, yz],
    [xz, yz, zz],
  ];
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let iter = 0; iter < 40; iter++) {
    let p = 0;
    let q = 1;
    let mx = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > mx) {
      p = 0;
      q = 2;
      mx = Math.abs(A[0][2]);
    }
    if (Math.abs(A[1][2]) > mx) {
      p = 1;
      q = 2;
      mx = Math.abs(A[1][2]);
    }
    if (mx < 1e-12) break;
    const phi = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;
    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = A[r][p];
        const arq = A[r][q];
        A[r][p] = A[p][r] = c * arp - s * arq;
        A[r][q] = A[q][r] = s * arp + c * arq;
      }
      const vrp = V[r][p];
      const vrq = V[r][q];
      V[r][p] = c * vrp - s * vrq;
      V[r][q] = s * vrp + c * vrq;
    }
  }
  return [0, 1, 2]
    .map((k) => ({
      val: A[k][k],
      vec: new THREE.Vector3(V[0][k], V[1][k], V[2][k]).normalize(),
    }))
    .sort((a, b) => a.val - b.val);
}

/**
 * Ajusta una curva suave (plano exacto o armónicos de Fourier de orden 3) al contorno compartido
 * entre el pie y el talón/puntera del GLB sin mover ningún vértice ni cambiar forma o medidas.
 * Así el shader dibuja una unión tejida limpia por píxel en lugar de los triángulos dentados de la malla.
 */
function fitSmoothSeamContour(
  partPos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  footVertKeys: Set<string>,
  order: 0 | 3
): SmoothSeamContour | null {
  const key3 = (x: number, y: number, z: number) =>
    `${Math.round(x * 2000)}_${Math.round(y * 2000)}_${Math.round(z * 2000)}`;

  const seen = new Set<string>();
  const pts: Array<[number, number, number]> = [];
  let cx = 0;
  let cy = 0;
  let cz = 0;

  for (let i = 0; i < partPos.count; i++) {
    const x = partPos.getX(i);
    const y = partPos.getY(i);
    const z = partPos.getZ(i);
    cx += x;
    cy += y;
    cz += z;
    const k = key3(x, y, z);
    if (footVertKeys.has(k) && !seen.has(k)) {
      seen.add(k);
      pts.push([x, y, z]);
    }
  }
  if (pts.length < 12 || partPos.count === 0) return null;

  cx /= partPos.count;
  cy /= partPos.count;
  cz /= partPos.count;

  let bx = 0;
  let by = 0;
  let bz = 0;
  for (const p of pts) {
    bx += p[0];
    by += p[1];
    bz += p[2];
  }
  bx /= pts.length;
  by /= pts.length;
  bz /= pts.length;

  let xx = 0;
  let xy = 0;
  let xz = 0;
  let yy = 0;
  let yz = 0;
  let zz = 0;
  for (const p of pts) {
    const dx = p[0] - bx;
    const dy = p[1] - by;
    const dz = p[2] - bz;
    xx += dx * dx;
    xy += dx * dy;
    xz += dx * dz;
    yy += dy * dy;
    yz += dy * dz;
    zz += dz * dz;
  }

  const eigs = computeSymEigen3x3(xx, xy, xz, yy, yz, zz);
  const n = eigs[0].vec.clone();
  if ((cx - bx) * n.x + (cy - by) * n.y + (cz - bz) * n.z < 0) {
    n.negate();
  }
  const u = eigs[2].vec.clone();
  const v = eigs[1].vec.clone();

  const K = 1 + 2 * order;
  const coeffs = new Array<number>(K).fill(0);

  if (order > 0) {
    const ATA = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const ATb = new Array<number>(K).fill(0);
    for (const p of pts) {
      const dx = p[0] - bx;
      const dy = p[1] - by;
      const dz = p[2] - bz;
      const pu = dx * u.x + dy * u.y + dz * u.z;
      const pv = dx * v.x + dy * v.y + dz * v.z;
      const pn = dx * n.x + dy * n.y + dz * n.z;
      const ang = Math.atan2(pv, pu);
      const phi = [
        1,
        Math.cos(ang),
        Math.sin(ang),
        Math.cos(2 * ang),
        Math.sin(2 * ang),
        Math.cos(3 * ang),
        Math.sin(3 * ang),
      ];
      for (let i = 0; i < K; i++) {
        ATb[i] += phi[i] * pn;
        for (let j = 0; j < K; j++) {
          ATA[i][j] += phi[i] * phi[j];
        }
      }
    }
    const solved = solveSmallLinearSystem(ATA, ATb);
    for (let i = 0; i < K; i++) coeffs[i] = solved[i];
  }

  let maxPartR = 0;
  for (let i = 0; i < partPos.count; i++) {
    const r = Math.hypot(partPos.getX(i) - bx, partPos.getY(i) - by, partPos.getZ(i) - bz);
    if (r > maxPartR) maxPartR = r;
  }

  return {
    center: new THREE.Vector3(bx, by, bz),
    n,
    u,
    v,
    coeffs,
    maxR: maxPartR + 0.055,
  };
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

    // En x2 usamos la textura V-stitch cacheada en alta resolución (8 px/puntada) con downscale
    // progresivo anti-muaré (<2 ms, sin cuadraditos ni rejilla).
    // En x4, x6 y x8 renderizamos macro vectorial puro de lazadas en V con torsión de fibras.
    if (zoom === 2) {
      if (knitCacheRef.current.grid !== grid || !knitCacheRef.current.canvas) {
        const cache = document.createElement('canvas');
        renderGridToKnitCanvas(grid, cache, false, 8, config.legColor);
        knitCacheRef.current = { grid, canvas: cache };
      }
      const src = knitCacheRef.current.canvas;
      if (src) {
        const scaleX = src.width / grid.width;
        const scaleY = src.height / grid.height;
        const visibleRows = visibleCols * 0.88;
        const sw = visibleCols * scaleX;
        const sh = visibleRows * scaleY;
        const sxRaw = (focusCol - visibleCols / 2) * scaleX;
        const sy = Math.max(0, Math.min(src.height - sh, (focusRow - visibleRows / 2) * scaleY));

        // Wrap cilíndrico horizontal (la caña es un tubo continuo)
        const sx = ((sxRaw % src.width) + src.width) % src.width;

        // Paso intermedio cuando reducimos más de 1.5x para eliminar cualquier efecto muaré
        const drawRegion = (targetCtx: CanvasRenderingContext2D, destW: number, destH: number) => {
          targetCtx.clearRect(0, 0, destW, destH);
          targetCtx.imageSmoothingEnabled = true;
          targetCtx.imageSmoothingQuality = 'high';
          if (sx + sw <= src.width) {
            targetCtx.drawImage(src, sx, sy, sw, sh, 0, 0, destW, destH);
          } else {
            const firstW = src.width - sx;
            const secondW = sw - firstW;
            const firstDestW = (firstW / sw) * destW;
            targetCtx.drawImage(src, sx, sy, firstW, sh, 0, 0, firstDestW, destH);
            targetCtx.drawImage(src, 0, sy, secondW, sh, firstDestW, 0, destW - firstDestW, destH);
          }
        };

        if (sw > backing * 1.45) {
          const midSize = Math.round(backing * 1.45);
          const midCanvas = document.createElement('canvas');
          midCanvas.width = midSize;
          midCanvas.height = midSize;
          const midCtx = midCanvas.getContext('2d');
          if (midCtx) {
            drawRegion(midCtx, midSize, midSize);
            ctx.clearRect(0, 0, backing, backing);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(midCanvas, 0, 0, midSize, midSize, 0, 0, backing, backing);
          } else {
            drawRegion(ctx, backing, backing);
          }
        } else {
          drawRegion(ctx, backing, backing);
        }

        // Borde óptico sutil de lente de aumento
        const rimGrad = ctx.createRadialGradient(
          backing * 0.5,
          backing * 0.5,
          backing * 0.42,
          backing * 0.5,
          backing * 0.5,
          backing * 0.5
        );
        rimGrad.addColorStop(0, 'rgba(0,0,0,0)');
        rimGrad.addColorStop(1, 'rgba(15, 28, 42, 0.16)');
        ctx.fillStyle = rimGrad;
        ctx.fillRect(0, 0, backing, backing);
        return;
      }
    }

    renderKnitMacroRegion(grid, ctx, backing, backing, focusCol, focusRow, visibleCols, false);
    const rimGrad = ctx.createRadialGradient(
      backing * 0.5,
      backing * 0.5,
      backing * 0.43,
      backing * 0.5,
      backing * 0.5,
      backing * 0.5
    );
    rimGrad.addColorStop(0, 'rgba(0,0,0,0)');
    rimGrad.addColorStop(1, 'rgba(15, 28, 42, 0.14)');
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, backing, backing);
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

export const SockViewer3D: React.FC<SockViewer3DProps> = ({
  config,
  onSnapshotReady,
  captureSnapshotRef,
  onUseSampleLogo: _onUseSampleLogo,
  onGridReady,
  resetViewSignal,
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
    foot: THREE.MeshPhysicalMaterial;
    toe: THREE.MeshPhysicalMaterial;
  } | null>(null);

  const seamUniformsRef = useRef<{
    uSeamEnabled: { value: number };
    uHeelCenter: { value: THREE.Vector3 };
    uHeelN: { value: THREE.Vector3 };
    uHeelU: { value: THREE.Vector3 };
    uHeelV: { value: THREE.Vector3 };
    uHeelH0: { value: THREE.Vector4 };
    uHeelH1: { value: THREE.Vector4 };
    uToeCenter: { value: THREE.Vector3 };
    uToeN: { value: THREE.Vector3 };
    uToeU: { value: THREE.Vector3 };
    uToeV: { value: THREE.Vector3 };
    uToeMaxR: { value: number };
    uFootUvBounds: { value: THREE.Vector4 };
    uFootMap: { value: THREE.Texture | null };
    uHeelToeColor: { value: THREE.Color };
    uHeelToeSheenColor: { value: THREE.Color };
    uHeelToeSheenRoughness: { value: number };
    uFootSheenColor: { value: THREE.Color };
    uFootSheenRoughness: { value: number };
  } | null>(null);

  const qualityProfileRef = useRef<ViewerQualityProfile | null>(null);
  const normalMapLegRef = useRef<THREE.CanvasTexture | null>(null);
  const roughMapLegRef = useRef<THREE.CanvasTexture | null>(null);
  const cuffRibNormalRef = useRef<THREE.CanvasTexture | null>(null);
  const cuffRibRoughRef = useRef<THREE.CanvasTexture | null>(null);

  const cuffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cuffTextureRef = useRef<THREE.CanvasTexture | null>(null);
  const legCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const legTextureRef = useRef<THREE.CanvasTexture | null>(null);
  const footCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const footTextureRef = useRef<THREE.CanvasTexture | null>(null);

  const logoImageRef = useRef<HTMLImageElement | null>(null);
  const [logoVersion, setLogoVersion] = useState(0);
  const [currentGrid, setCurrentGrid] = useState<KnitPixelGrid | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [activePreset, setActivePreset] = useState<PresetKey | null>('frente');
  const [lupaOpen, setLupaOpen] = useState(false);
  const [lupaAnchor, setLupaAnchor] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.44 });
  const legBoundsRef = useRef<THREE.Box3 | null>(null);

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
        maxColors: config.maxColors ?? 6,
        cleanEdges: config.cleanEdges ?? true,
        logoColorOverrides: config.logoColorOverrides,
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
      config.maxColors,
      config.cleanEdges,
      config.logoColorOverrides,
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
    const footCanvas = footCanvasRef.current;
    const footTex = footTextureRef.current;
    const mats = materialsRef.current;

    if (!cuffCanvas || !cuffTex || !legCanvas || !legTex || !footCanvas || !footTex) return;

    if (forceKey && lastRenderedKeyRef.current === forceKey) {
      return;
    }

    const cfg = configRef.current;
    const cuffCtx = cuffCanvas.getContext('2d');
    const footCtx = footCanvas.getContext('2d');
    if (!cuffCtx || !footCtx) return;

    // 0. Actualizar color y sheen textil de todas las zonas (TALÓN Y PUNTERA solo color; geometría 100% fija)
    if (mats) {
      const htColor = cfg.heelToeColor || DEFAULT_HEEL_TOE_COLOR;
      const htDisplay = getRealisticDisplayColor(htColor);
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
      applySheen(mats.foot, cfg.footColor);
      applySheen(mats.heel, htColor);
      applySheen(mats.toe, htColor);

      const seamU = seamUniformsRef.current;
      if (seamU) {
        seamU.uHeelToeColor.value.copy(htDisplay);
        const htSp = computeCottonSheenParams(htColor);
        seamU.uHeelToeSheenColor.value.copy(htSp.sheenColor).multiplyScalar(htSp.sheen);
        seamU.uHeelToeSheenRoughness.value = htSp.sheenRoughness;
        const footSp = computeCottonSheenParams(cfg.footColor);
        seamU.uFootSheenColor.value.copy(footSp.sheenColor).multiplyScalar(footSp.sheen);
        seamU.uFootSheenRoughness.value = footSp.sheenRoughness;
      }
    }

    const pattern = cfg.pattern || {
      type: 'none',
      color: '#1F4D63',
      stripesZone: 'cuff',
      stripesThickness: 'medium',
      stripesCount: 3,
      dotsSize: 'medium',
      dotsDensity: 'medium',
    };

    const resolvePatternColor = (zoneBg: string, patColor: string): string => {
      if (zoneBg.trim().toLowerCase() !== patColor.trim().toLowerCase()) {
        return patColor;
      }
      if (cfg.legColor.trim().toLowerCase() !== zoneBg.trim().toLowerCase()) {
        return cfg.legColor;
      }
      return zoneBg.trim().toLowerCase() === '#ffffff' ? '#1F4D63' : '#FFFFFF';
    };

    const needles = cfg.needleCount === 200 ? 200 : 168;
    const cuffW = cuffCanvas.width;
    const cuffH = cuffCanvas.height;
    const footW = footCanvas.width;
    const footH = footCanvas.height;

    // =========================================================================
    // 1. CUFF CANVAS (Puño con acanalado canalé 2x2 real y rayas tejidas)
    // =========================================================================
    const hasCuffStripes =
      pattern.type === 'stripes' &&
      (pattern.stripesZone === 'cuff' || pattern.stripesZone === 'all');

    const sameCuffAndStripeColor =
      hasCuffStripes &&
      cfg.cuffColor.trim().toLowerCase() === pattern.color.trim().toLowerCase() &&
      cfg.legColor.trim().toLowerCase() !== cfg.cuffColor.trim().toLowerCase();

    if (sameCuffAndStripeColor) {
      cuffCtx.fillStyle = cfg.legColor;
      cuffCtx.fillRect(0, 0, cuffW, cuffH);
      cuffCtx.fillStyle = cfg.cuffColor;
      cuffCtx.fillRect(0, 0, cuffW, Math.round(cuffH * 0.16));
      drawJacquardStripes(
        cuffCtx,
        pattern.stripesCount,
        pattern.stripesThickness,
        pattern.color,
        0.22,
        0.92,
        cuffW,
        cuffH,
        needles
      );
    } else {
      cuffCtx.fillStyle = cfg.cuffColor;
      cuffCtx.fillRect(0, 0, cuffW, cuffH);
      if (hasCuffStripes) {
        const effColor = resolvePatternColor(cfg.cuffColor, pattern.color);
        drawJacquardStripes(
          cuffCtx,
          pattern.stripesCount,
          pattern.stripesThickness,
          effColor,
          0.14,
          0.88,
          cuffW,
          cuffH,
          needles
        );
      }
    }

    // Acanalado visible calibrado según luminosidad del puño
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
    // 2. LEG CANVAS — ÚNICA FUENTE DE VERDAD: KnitPixelGrid (168 o 200 agujas)
    // =========================================================================
    const grid = buildKnitPixelGrid(cfg, logoImageRef.current);
    setCurrentGrid(grid);
    if (onGridReadyRef.current) {
      onGridReadyRef.current(grid);
    }

    // Pintar la cuadrícula como textura de punto tejido (calidad adaptada al equipo y fondo exacto de algodón)
    const cellPx =
      qualityProfileRef.current?.legCellPx ??
      (typeof window !== 'undefined' && window.innerWidth < 768 ? 4 : 6);
    renderGridToKnitCanvas(grid, legCanvas, cellPx <= 4, cellPx, cfg.legColor);

    // Alinear el normal map y roughness map de puntadas en V con el número de agujas (escala nítida sin aliasing)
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

    legTex.needsUpdate = true;

    // =========================================================================
    // 3. FOOT CANVAS (Base + Lunares/Cuadros tejidos + trama de punto real)
    // =========================================================================
    const footDisplayCol = getRealisticDisplayColor(cfg.footColor);
    footCtx.fillStyle = `#${footDisplayCol.getHexString()}`;
    footCtx.fillRect(0, 0, footW, footH);

    const footPatColor = resolvePatternColor(cfg.footColor, pattern.color);
    const scaleFoot = footW / 1024;

    if (pattern.type === 'dots') {
      const cols =
        pattern.dotsDensity === 'few' ? 4 : pattern.dotsDensity === 'medium' ? 6 : 8;
      const rows =
        pattern.dotsDensity === 'few' ? 4 : pattern.dotsDensity === 'medium' ? 5 : 7;
      const radiusPx =
        (pattern.dotsSize === 'small' ? 16 : pattern.dotsSize === 'medium' ? 24 : 32) * scaleFoot;
      const pxStep = Math.max(3, Math.round(6 * scaleFoot));

      for (let r = 0; r < rows; r++) {
        const v = 0.14 + ((r + 0.5) / rows) * 0.74;
        for (let c = 0; c < cols; c++) {
          const u = 0.08 + ((c + 0.3 + (r % 2) * 0.4) / cols) * 0.84;
          drawPixelatedCircle(footCtx, u * footW, v * footH, radiusPx, footPatColor, pxStep);
        }
      }
    } else if (pattern.type === 'checks') {
      const cols = 16;
      const rows = 18;
      const cellW = footW / cols;
      const cellH = footH / rows;
      footCtx.fillStyle = footPatColor;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 !== 0) continue;
          footCtx.fillRect(
            Math.round(c * cellW),
            Math.round(r * cellH),
            Math.round(cellW * 0.78),
            Math.round(cellH * 0.78)
          );
        }
      }
    }

    // Trama de punto jersey real sobre todo el pie (coherente con la caña)
    renderFootKnitOverlay(footCtx, footW, footH, cfg.footColor);

    footTex.needsUpdate = true;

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
      img.crossOrigin = 'anonymous';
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

  // Redibujar texturas SOLO cuando cambia el diseño o el logo, con debounce de 150 ms
  useEffect(() => {
    const effectiveKey = `${designKey}|v=${logoVersion}`;
    if (!hasInitialTextureRef.current) {
      updateZoneTextures(effectiveKey);
      return;
    }
    const timer = window.setTimeout(() => {
      updateZoneTextures(effectiveKey);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [designKey, logoVersion, updateZoneTextures]);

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

    // 3. Renderer con calidad adaptativa (fluido en móvil y equipos poco potentes, máxima nitidez en escritorio)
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
    // Khronos PBR Neutral: fidelidad exacta de color (blanco puro sin agrisar, colores vivos fieles y negro con detalle)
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

    // 5. Iluminación de estudio con luz principal algo más rasante (esculpe el punto incluso en blanco puro
    //    sin sobreexponer ni aplastar los micro-relieves del tejido; mantiene negro con volumen y detalle)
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

    // Sombra de contacto suave adaptada a la pisada del calcetín sobre la peana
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

    const normalMapLeg = cloneRepeatTex(jerseyPbr.normalMap, 16.8, 21);
    const roughMapLeg = cloneRepeatTex(jerseyPbr.roughnessMap, 16.8, 21);
    normalMapLegRef.current = normalMapLeg;
    roughMapLegRef.current = roughMapLeg;

    const normalMapFoot = cloneRepeatTex(jerseyPbr.normalMap, 14, 19);
    const roughMapFoot = cloneRepeatTex(jerseyPbr.roughnessMap, 14, 19);

    // Escala proporcionada a los UV reales de talón (1.36 x 0.30) y puntera (1.17 x 0.50) para puntadas visibles a escala real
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
      210 * quality.legCellPx
    );
    const footTexture = makeZoneTexture(
      footCanvasRef,
      footTextureRef,
      config.footColor,
      quality.zoneTexSize,
      quality.zoneTexSize
    );

    // 9. Materiales físicos de algodón tejido (MeshPhysicalMaterial con sheen, relieve y rugosidad real)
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
    const initFootSheen = computeCottonSheenParams(config.footColor);

    const seamUniforms = {
      uSeamEnabled: { value: 0.0 },
      uHeelCenter: { value: new THREE.Vector3() },
      uHeelN: { value: new THREE.Vector3(1, 0, 0) },
      uHeelU: { value: new THREE.Vector3(0, 1, 0) },
      uHeelV: { value: new THREE.Vector3(0, 0, 1) },
      uHeelH0: { value: new THREE.Vector4() },
      uHeelH1: { value: new THREE.Vector4(0, 0, 0, 0.22) },
      uToeCenter: { value: new THREE.Vector3() },
      uToeN: { value: new THREE.Vector3(-1, 0, 0) },
      uToeU: { value: new THREE.Vector3(0, 1, 0) },
      uToeV: { value: new THREE.Vector3(0, 0, 1) },
      uToeMaxR: { value: 0.35 },
      uFootUvBounds: { value: new THREE.Vector4(0, 1, 0, 1) },
      uFootMap: { value: footTexture as THREE.Texture | null },
      uHeelToeColor: { value: initHtColor.clone() },
      uHeelToeSheenColor: { value: initHtSheen.sheenColor.clone().multiplyScalar(initHtSheen.sheen) },
      uHeelToeSheenRoughness: { value: initHtSheen.sheenRoughness },
      uFootSheenColor: { value: initFootSheen.sheenColor.clone().multiplyScalar(initFootSheen.sheen) },
      uFootSheenRoughness: { value: initFootSheen.sheenRoughness },
    };
    seamUniformsRef.current = seamUniforms;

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

    const footMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: footTexture,
      roughness: 0.96,
      roughnessMap: roughMapFoot,
      metalness: 0,
      envMapIntensity: 0.35,
      sheen: initFootSheen.sheen,
      sheenRoughness: initFootSheen.sheenRoughness,
      sheenColor: initFootSheen.sheenColor,
      normalMap: normalMapFoot,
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

    // Unión tejida suave por píxel en el borde de talón y puntera (elimina el dentado de triángulos
    // del escaneado original sin cambiar forma ni medidas) + rizo acolchado en la planta del pie.
    const enableSoleRizo = Boolean(
      quality.enableSoleRizoShader &&
        terryRizoPbr.normalMap &&
        terryRizoPbr.roughnessMap &&
        terryRizoPbr.aoMap
    );

    const applySeamAndRizoShader = (
      mat: THREE.MeshPhysicalMaterial,
      role: 'foot' | 'heel' | 'toe'
    ) => {
      if (enableSoleRizo) {
        mat.defines = { ...(mat.defines || {}), USE_SOLE_RIZO: '' };
      }
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, seamUniforms);
        if (enableSoleRizo) {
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

        const roleEvalBody =
          role === 'heel'
            ? `if ( uSeamEnabled < 0.5 ) return vec2( 1.0, 0.0 );
  return mmzEvalHeelSeam( p );`
            : role === 'toe'
              ? `if ( uSeamEnabled < 0.5 ) return vec2( 1.0, 0.0 );
  return mmzEvalToeSeam( p );`
              : `if ( uSeamEnabled < 0.5 ) return vec2( 0.0, 0.0 );
  vec2 hS = mmzEvalHeelSeam( p );
  vec2 tS = mmzEvalToeSeam( p );
  return vec2( max( hS.x, tS.x ), max( hS.y, tS.y ) );`;

        const mapFragPatch =
          role === 'foot'
            ? `#include <map_fragment>
vec2 mmzSeam = mmzComputeSeam( vSockLocalPos );
float mmzSeamMask = mmzSeam.x;
float mmzSeamGroove = mmzSeam.y;
vec3 mmzFootCol = diffuseColor.rgb;
#if defined( USE_SOLE_RIZO ) && defined( USE_NORMALMAP_TANGENTSPACE )
  float mmzSoleMask = clamp( vSoleWeight, 0.0, 1.0 ) * ( 1.0 - mmzSeamMask );
  float mmzSoleAo = texture2D( uTerryAoMap, vNormalMapUv * 0.62 ).r;
  vec3 mmzRizoShade = mix( vec3(0.76, 0.79, 0.83), vec3(1.02, 1.02, 1.02), mmzSoleAo );
  mmzFootCol *= mix( vec3(1.0), mmzRizoShade, mmzSoleMask );
#endif
float mmzColorDiff = length( uHeelToeColor - mmzFootCol );
float mmzGrooveAmp = mix( 0.018, 0.065, clamp( mmzColorDiff * 1.35, 0.0, 1.0 ) );
diffuseColor.rgb = mix( mmzFootCol, uHeelToeColor, mmzSeamMask ) * ( 1.0 - mmzGrooveAmp * mmzSeamGroove );`
            : `#include <map_fragment>
vec2 mmzSeam = mmzComputeSeam( vSockLocalPos );
float mmzSeamMask = mmzSeam.x;
float mmzSeamGroove = mmzSeam.y;
vec3 mmzHtCol = diffuseColor.rgb;
vec2 mmzFootUv = mmzComputeFootUv( vSockLocalPos );
vec3 mmzFootCol = texture2D( uFootMap, mmzFootUv ).rgb;
#if defined( USE_SOLE_RIZO ) && defined( USE_NORMALMAP_TANGENTSPACE )
  float mmzSoleMask = clamp( vSoleWeight, 0.0, 1.0 ) * ( 1.0 - mmzSeamMask );
  float mmzSoleAo = texture2D( uTerryAoMap, mmzFootUv * vec2(14.0, 19.0) * 0.62 ).r;
  vec3 mmzRizoShade = mix( vec3(0.76, 0.79, 0.83), vec3(1.02, 1.02, 1.02), mmzSoleAo );
  mmzFootCol *= mix( vec3(1.0), mmzRizoShade, mmzSoleMask );
#endif
float mmzColorDiff = length( mmzHtCol - mmzFootCol );
float mmzGrooveAmp = mix( 0.018, 0.065, clamp( mmzColorDiff * 1.35, 0.0, 1.0 ) );
diffuseColor.rgb = mix( mmzFootCol, mmzHtCol, mmzSeamMask ) * ( 1.0 - mmzGrooveAmp * mmzSeamGroove );`;

        const rizoUvExpr =
          role === 'foot'
            ? 'vNormalMapUv * 0.62'
            : 'mmzComputeFootUv( vSockLocalPos ) * vec2(14.0, 19.0) * 0.62';
        const rizoRoughUvExpr =
          role === 'foot'
            ? 'vRoughnessMapUv * 0.62'
            : 'mmzComputeFootUv( vSockLocalPos ) * vec2(14.0, 19.0) * 0.62';
        const sheenBlendPatch =
          role === 'foot'
            ? `#include <lights_physical_fragment>
#ifdef USE_SHEEN
  material.sheenColor = mix( material.sheenColor, uHeelToeSheenColor, mmzSeamMask );
  material.sheenRoughness = mix( material.sheenRoughness, uHeelToeSheenRoughness, mmzSeamMask );
#endif`
            : `#include <lights_physical_fragment>
#ifdef USE_SHEEN
  material.sheenColor = mix( uFootSheenColor, material.sheenColor, mmzSeamMask );
  material.sheenRoughness = mix( uFootSheenRoughness, material.sheenRoughness, mmzSeamMask );
#endif`;

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform float uSeamEnabled;
uniform vec3 uHeelCenter;
uniform vec3 uHeelN;
uniform vec3 uHeelU;
uniform vec3 uHeelV;
uniform vec4 uHeelH0;
uniform vec4 uHeelH1;
uniform vec3 uToeCenter;
uniform vec3 uToeN;
uniform vec3 uToeU;
uniform vec3 uToeV;
uniform float uToeMaxR;
uniform vec4 uFootUvBounds;
uniform sampler2D uFootMap;
uniform vec3 uHeelToeColor;
uniform vec3 uHeelToeSheenColor;
uniform float uHeelToeSheenRoughness;
uniform vec3 uFootSheenColor;
uniform float uFootSheenRoughness;
#ifdef USE_SOLE_RIZO
uniform sampler2D uTerryNormalMap;
uniform sampler2D uTerryRoughnessMap;
uniform sampler2D uTerryAoMap;
#endif
varying float vSoleWeight;
varying vec3 vSockLocalPos;

vec2 mmzComputeFootUv( vec3 p ) {
  float u3d = 0.48 * p.x - 0.74 * p.y - 0.47 * p.z;
  float v3d = -0.68 * p.x - 0.66 * p.y + 0.32 * p.z;
  float uN = clamp( ( u3d - uFootUvBounds.x ) / uFootUvBounds.y, 0.002, 0.998 );
  float vN = clamp( ( v3d - uFootUvBounds.z ) / uFootUvBounds.w, 0.002, 0.998 );
  return vec2( uN, vN );
}

vec2 mmzEvalHeelSeam( vec3 p ) {
  vec3 dp = p - uHeelCenter;
  float distR = length( dp );
  float pu = dot( dp, uHeelU );
  float pv = dot( dp, uHeelV );
  float pn = dot( dp, uHeelN );
  float rad2d = length( vec2( pu, pv ) );
  float ang = atan( pv, pu + 1e-6 );
  float c1 = cos( ang );
  float s1 = sin( ang );
  float c2 = cos( 2.0 * ang );
  float s2 = sin( 2.0 * ang );
  float c3 = cos( 3.0 * ang );
  float s3 = sin( 3.0 * ang );
  float off = uHeelH0.x + uHeelH0.y * c1 + uHeelH0.z * s1 + uHeelH0.w * c2
            + uHeelH1.x * s2 + uHeelH1.y * c3 + uHeelH1.z * s3;
  float dRaw = pn - off;
  float aa = max( 0.0016, fwidth( dRaw ) * 1.15 );
  float nearSeam = smoothstep( 0.024, 0.006, abs( dRaw ) ) * smoothstep( 0.02, 0.05, rad2d );
  float stitchRipple = ( sin( ang * 108.0 ) * 0.00042 + sin( ang * 216.0 + 1.1 ) * 0.00014 ) * nearSeam;
  float dWoven = dRaw + stitchRipple;
  float radialGuard = smoothstep( uHeelH1.w, uHeelH1.w - 0.035, distR );
  float mask = smoothstep( -aa, aa, dWoven ) * radialGuard;
  float groove = exp( -( dWoven * dWoven ) / ( 0.0019 * 0.0019 ) ) * radialGuard;
  return vec2( mask, groove );
}

vec2 mmzEvalToeSeam( vec3 p ) {
  vec3 dp = p - uToeCenter;
  float distR = length( dp );
  float pu = dot( dp, uToeU );
  float pv = dot( dp, uToeV );
  float pn = dot( dp, uToeN );
  float rad2d = length( vec2( pu, pv ) );
  float ang = atan( pv, pu + 1e-6 );
  float aa = max( 0.0016, fwidth( pn ) * 1.15 );
  float nearSeam = smoothstep( 0.024, 0.006, abs( pn ) ) * smoothstep( 0.02, 0.05, rad2d );
  float stitchRipple = ( sin( ang * 114.0 ) * 0.00040 + sin( ang * 228.0 + 0.7 ) * 0.00013 ) * nearSeam;
  float dWoven = pn + stitchRipple;
  float radialGuard = smoothstep( uToeMaxR, uToeMaxR - 0.035, distR );
  float mask = smoothstep( -aa, aa, dWoven ) * radialGuard;
  float groove = exp( -( dWoven * dWoven ) / ( 0.0019 * 0.0019 ) ) * radialGuard;
  return vec2( mask, groove );
}

vec2 mmzComputeSeam( vec3 p ) {
  ${roleEvalBody}
}`
          )
          .replace('#include <map_fragment>', mapFragPatch)
          .replace(
            'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
            `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
#ifdef USE_SOLE_RIZO
  float soleW = clamp( vSoleWeight, 0.0, 1.0 ) * ( 1.0 - mmzSeamMask );
  vec3 rizoN = texture2D( uTerryNormalMap, ${rizoUvExpr} ).xyz * 2.0 - 1.0;
  rizoN.xy *= 2.35;
  mapN = normalize( mix( mapN, rizoN, soleW * 0.94 ) );
#endif`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
#if defined( USE_SOLE_RIZO ) && defined( USE_ROUGHNESSMAP )
  float soleRough = texture2D( uTerryRoughnessMap, ${rizoRoughUvExpr} ).g;
  roughnessFactor = mix( roughnessFactor, max( roughnessFactor, soleRough * 0.99 ), clamp( vSoleWeight, 0.0, 1.0 ) * ( 1.0 - mmzSeamMask ) * 0.92 );
#endif`
          )
          .replace('#include <lights_physical_fragment>', sheenBlendPatch);
      };
      mat.customProgramCacheKey = () =>
        `mmz-sock-seam-${role}-${enableSoleRizo ? 'rizo' : 'base'}-v1`;
    };

    applySeamAndRizoShader(footMat, 'foot');
    applySeamAndRizoShader(heelMat, 'heel');
    applySeamAndRizoShader(toeMat, 'toe');

    materialsRef.current = {
      cuff: cuffMat,
      leg: legMat,
      heel: heelMat,
      foot: footMat,
      toe: toeMat,
    };

    // 10. Cargar modelo 3D (/calcetin-mmz.glb) manteniendo talón y puntera 100% fijos
    const loader = new GLTFLoader();
    loader.load(
      '/calcetin-mmz.glb',
      (gltf) => {
        if (isDisposed) return;

        gltf.scene.position.set(-0.16, 0, 0.03);

        const seamGeos: {
          foot: THREE.BufferGeometry | null;
          heel: THREE.BufferGeometry | null;
          toe: THREE.BufferGeometry | null;
        } = { foot: null, heel: null, toe: null };

        const computeSoleWeightsAttr = (geo: THREE.BufferGeometry) => {
          const pAttr = geo.attributes.position;
          const nAttr = geo.attributes.normal;
          if (!pAttr) return;
          const weights = new Float32Array(pAttr.count);
          for (let i = 0; i < pAttr.count; i++) {
            const y = pAttr.getY(i);
            const ny = nAttr ? nAttr.getY(i) : 0;
            const nyTerm = smoothstep(0.18, -0.32, ny);
            const yTerm = smoothstep(0.32, 0.14, y);
            weights[i] = nyTerm * yTerm;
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

            // Corregir el pellizco/mordisco del borde superior del puño (lado -X de la malla original)
            if (name === 'cuff') {
              repairCuffTopRim(mesh.geometry);
            }

            if (posAttr && uvAttr && (name === 'cuff' || name === 'leg')) {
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
                // Conservar u sin recortar a 1.0 para que el cierre cilíndrico (RepeatWrapping) no genere costura vertical
                const u = uvAttr.getX(i);
                const vNorm = Math.max(0.002, Math.min(0.998, (maxY - y) / spanY));
                uvAttr.setXY(i, u, vNorm);
              }
              uvAttr.needsUpdate = true;
            } else if (posAttr && uvAttr && name === 'foot') {
              computeSoleWeightsAttr(mesh.geometry);
              seamGeos.foot = mesh.geometry;
            } else if (name === 'heel' || name === 'toe') {
              computeSoleWeightsAttr(mesh.geometry);
              if (name === 'heel') seamGeos.heel = mesh.geometry;
              if (name === 'toe') seamGeos.toe = mesh.geometry;
            }

            if (name === 'cuff') {
              mesh.material = cuffMat;
            } else if (name === 'leg') {
              mesh.material = legMat;
            } else if (name === 'heel') {
              mesh.material = heelMat;
            } else if (name === 'foot') {
              mesh.material = footMat;
            } else if (name === 'toe') {
              mesh.material = toeMat;
            }
          }
        });

        // Proyección UV unificada del pie (cubre pie + zona adelantada tras acortar la puntera ~1/3)
        // y contornos suaves de unión tejida para talón (intacto) y puntera (solo zona de los dedos)
        if (seamGeos.foot && seamGeos.heel && seamGeos.toe) {
          const footPos = seamGeos.foot.attributes.position;
          const footUv = seamGeos.foot.attributes.uv;
          const heelPos = seamGeos.heel.attributes.position;
          const toePos = seamGeos.toe.attributes.position;

          if (footPos && footUv && toePos) {
            let minU3d = Infinity;
            let maxU3d = -Infinity;
            let minV3d = Infinity;
            let maxV3d = -Infinity;
            const expandBounds = (pAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
              for (let i = 0; i < pAttr.count; i++) {
                const x = pAttr.getX(i);
                const y = pAttr.getY(i);
                const z = pAttr.getZ(i);
                const u3d = 0.48 * x - 0.74 * y - 0.47 * z;
                const v3d = -0.68 * x - 0.66 * y + 0.32 * z;
                if (u3d < minU3d) minU3d = u3d;
                if (u3d > maxU3d) maxU3d = u3d;
                if (v3d < minV3d) minV3d = v3d;
                if (v3d > maxV3d) maxV3d = v3d;
              }
            };
            expandBounds(footPos);
            expandBounds(toePos);
            const spanU3d = Math.max(0.001, maxU3d - minU3d);
            const spanV3d = Math.max(0.001, maxV3d - minV3d);
            seamUniforms.uFootUvBounds.value.set(minU3d, spanU3d, minV3d, spanV3d);
            for (let i = 0; i < footUv.count; i++) {
              const x = footPos.getX(i);
              const y = footPos.getY(i);
              const z = footPos.getZ(i);
              const u3d = 0.48 * x - 0.74 * y - 0.47 * z;
              const v3d = -0.68 * x - 0.66 * y + 0.32 * z;
              const uNorm = Math.max(0.002, Math.min(0.998, (u3d - minU3d) / spanU3d));
              const vNorm = Math.max(0.002, Math.min(0.998, (v3d - minV3d) / spanV3d));
              footUv.setXY(i, uNorm, vNorm);
            }
            footUv.needsUpdate = true;
          }

          if (footPos && heelPos && toePos) {
            const footKeys = new Set<string>();
            for (let i = 0; i < footPos.count; i++) {
              footKeys.add(
                `${Math.round(footPos.getX(i) * 2000)}_${Math.round(footPos.getY(i) * 2000)}_${Math.round(footPos.getZ(i) * 2000)}`
              );
            }
            const heelContour = fitSmoothSeamContour(heelPos, footKeys, 3);
            const toeContour = fitSmoothSeamContour(toePos, footKeys, 0);
            if (heelContour && toeContour) {
              seamUniforms.uHeelCenter.value.copy(heelContour.center);
              seamUniforms.uHeelN.value.copy(heelContour.n);
              seamUniforms.uHeelU.value.copy(heelContour.u);
              seamUniforms.uHeelV.value.copy(heelContour.v);
              seamUniforms.uHeelH0.value.set(
                heelContour.coeffs[0] ?? 0,
                heelContour.coeffs[1] ?? 0,
                heelContour.coeffs[2] ?? 0,
                heelContour.coeffs[3] ?? 0
              );
              seamUniforms.uHeelH1.value.set(
                heelContour.coeffs[4] ?? 0,
                heelContour.coeffs[5] ?? 0,
                heelContour.coeffs[6] ?? 0,
                heelContour.maxR
              );

              // Reducir la puntera ~1/3 (~34%) hacia delante para cubrir solo la zona de los dedos,
              // manteniendo una unión limpia y recta alrededor del pie sin alterar la forma 3D del calcetín.
              let maxToePn = 0;
              for (let i = 0; i < toePos.count; i++) {
                const pn =
                  (toePos.getX(i) - toeContour.center.x) * toeContour.n.x +
                  (toePos.getY(i) - toeContour.center.y) * toeContour.n.y +
                  (toePos.getZ(i) - toeContour.center.z) * toeContour.n.z;
                if (pn > maxToePn) maxToePn = pn;
              }
              const toeShift = maxToePn * 0.34;
              let sx = 0;
              let sy = 0;
              let sz = 0;
              let sCount = 0;
              for (let i = 0; i < toePos.count; i++) {
                const x = toePos.getX(i);
                const y = toePos.getY(i);
                const z = toePos.getZ(i);
                const pn =
                  (x - toeContour.center.x) * toeContour.n.x +
                  (y - toeContour.center.y) * toeContour.n.y +
                  (z - toeContour.center.z) * toeContour.n.z;
                if (Math.abs(pn - toeShift) < 0.015) {
                  sx += x;
                  sy += y;
                  sz += z;
                  sCount++;
                }
              }
              const shiftedCenter = toeContour.center
                .clone()
                .addScaledVector(toeContour.n, toeShift);
              if (sCount >= 10) {
                const sliceAvg = new THREE.Vector3(sx / sCount, sy / sCount, sz / sCount);
                // Proyectar el centroide exactamente sobre el plano desplazado toeShift
                const deltaN = sliceAvg.clone().sub(shiftedCenter).dot(toeContour.n);
                shiftedCenter.copy(sliceAvg).addScaledVector(toeContour.n, -deltaN);
              }
              let shiftedMaxR = 0;
              for (let i = 0; i < toePos.count; i++) {
                const x = toePos.getX(i);
                const y = toePos.getY(i);
                const z = toePos.getZ(i);
                const pn =
                  (x - shiftedCenter.x) * toeContour.n.x +
                  (y - shiftedCenter.y) * toeContour.n.y +
                  (z - shiftedCenter.z) * toeContour.n.z;
                if (pn >= -0.025) {
                  const r = Math.hypot(
                    x - shiftedCenter.x,
                    y - shiftedCenter.y,
                    z - shiftedCenter.z
                  );
                  if (r > shiftedMaxR) shiftedMaxR = r;
                }
              }

              seamUniforms.uToeCenter.value.copy(shiftedCenter);
              seamUniforms.uToeN.value.copy(toeContour.n);
              seamUniforms.uToeU.value.copy(toeContour.u);
              seamUniforms.uToeV.value.copy(toeContour.v);
              seamUniforms.uToeMaxR.value = shiftedMaxR + 0.055;
              seamUniforms.uSeamEnabled.value = 1.0;
            }
          }
        }

        scene.add(gltf.scene);
        gltf.scene.updateMatrixWorld(true);
        // Guardar la caja envolvente real de la caña para centrar la lupa exactamente sobre el logo
        gltf.scene.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            if (m.material === legMat) {
              legBoundsRef.current = new THREE.Box3().setFromObject(m);
            }
          }
        });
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
      studioEnvTex.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex?.dispose();
      jerseyPbr.dispose();
      cuffRibPbr.dispose();
      terryRizoPbr.dispose();
      normalMapLeg?.dispose();
      roughMapLeg?.dispose();
      normalMapFoot?.dispose();
      roughMapFoot?.dispose();
      normalMapHeel?.dispose();
      roughMapHeel?.dispose();
      normalMapToe?.dispose();
      roughMapToe?.dispose();
      normalMapCuffRib?.dispose();
      roughMapCuffRib?.dispose();
      cuffTexture.dispose();
      legTexture.dispose();
      footTexture.dispose();
      cuffMat.dispose();
      legMat.dispose();
      heelMat.dispose();
      footMat.dispose();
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

    // Calcular altura del logo dentro de la caña usando logoRect (v=0 arriba, v=1 abajo)
    let vLogo = 0.5;
    if (currentGrid?.logoRect) {
      vLogo = currentGrid.logoRect.rowCenter / Math.max(1, currentGrid.height);
    } else if (currentGrid) {
      vLogo = ((currentGrid.safeZone.minRow + currentGrid.safeZone.maxRow) * 0.5) / Math.max(1, currentGrid.height);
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
  useEffect(() => {
    if (resetViewSignal && resetViewSignal > 0) {
      setLupaOpen(false);
      setCameraPresetRef.current('frente');
    }
  }, [resetViewSignal]);

  return (
    <div
      data-testid="sock-viewer-card"
      className="relative w-full h-[380px] sm:h-[450px] md:h-[500px] rounded-3xl overflow-hidden bg-gradient-to-b from-[#D2DCE6] via-[#DCE5EE] to-[#B9C6D3] border border-slate-300/80 shadow-float select-none flex flex-col justify-between"
    >
      {/* Top Overlay: View Presets, Lupa & Auto Rotate (se oculta cuando la lupa integrada está activa) */}
      {!lupaOpen && (
        <div className="absolute top-2.5 sm:top-4 left-2.5 sm:left-4 right-2.5 sm:right-4 z-20 flex items-center justify-between pointer-events-none gap-1.5 sm:gap-2">
          {/* Camera Preset Buttons */}
          <div className="flex items-center gap-0.5 sm:gap-1 bg-petrol-dark/80 backdrop-blur-md p-1 rounded-2xl shadow-md border border-white/20 pointer-events-auto">
            {(['frente', 'lado', 'talon'] as PresetKey[]).map((key) => (
              <button
                key={key}
                type="button"
                data-testid={`btn-preset-${key}`}
                onClick={() => setCameraPreset(key)}
                className={`px-2.5 sm:px-3 min-h-[38px] sm:min-h-[36px] text-[11px] sm:text-xs font-bold rounded-xl transition-all capitalize ${
                  activePreset === key && !autoRotate
                    ? 'bg-yarn-mustard text-petrol-dark shadow-xs'
                    : 'text-white/90 hover:bg-white/10'
                }`}
              >
                {key === 'talon' ? 'Talón' : key}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
            <button
              type="button"
              data-testid="btn-open-lupa"
              onClick={() => {
                setCameraPreset('frente');
                setLupaAnchor(computeLogoScreenAnchor());
                setLupaOpen(true);
              }}
              className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 min-h-[40px] sm:min-h-[40px] text-[11px] sm:text-xs font-bold rounded-2xl backdrop-blur-md transition-all shadow-md border bg-petrol-dark/80 text-white border-white/20 hover:bg-petrol-dark/95"
              aria-label="Abrir la lupa para ver el tejido de cerca"
            >
              <ZoomIn className="w-4 h-4 text-yarn-mustard" />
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
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 min-h-[40px] sm:min-h-[40px] text-xs font-bold rounded-2xl backdrop-blur-md transition-all shadow-md border ${
                autoRotate
                  ? 'bg-turquoise text-white border-turquoise shadow-glow'
                  : 'bg-petrol-dark/80 text-white/95 border-white/20 hover:bg-petrol-dark/95'
              }`}
              aria-label={autoRotate ? 'Pausar giro continuo' : 'Activar giro continuo'}
            >
              <RotateCw className={`w-4 h-4 ${autoRotate ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Girar</span>
            </button>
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

      {/* Bottom Overlay: Reset Front View Button & Drag hint */}
      {!lupaOpen && (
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
  );
};
