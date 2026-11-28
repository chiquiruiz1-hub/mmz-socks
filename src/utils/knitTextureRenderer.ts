import * as THREE from 'three';
import { KnitPixelGrid } from './knitPixelEngine';

/**
 * Calcula la distancia de un punto (px, py) a un segmento (x1, y1)-(x2, y2)
 * y el parámetro t en [0, 1] a lo largo del segmento.
 */
function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { dist: number; t: number } {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy || 1e-6;
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  const dx = px - (x1 + t * vx);
  const dy = py - (y1 + t * vy);
  return { dist: Math.sqrt(dx * dx + dy * dy), t };
}

/**
 * Hash determinista rápido en [0, 1) por aguja (c, r) para ligera variación
 * orgánica de brillo y tono entre puntadas, como en hilo textil real.
 */
function stitchHash(c: number, r: number): number {
  let n = (c * 374761393 + r * 668265263) ^ 0x5bf03635;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Evalúa el sombreado de una puntada de punto tejido en forma de V (\/)
 * en coordenadas normalizadas u, v ∈ [0, 1].
 * Calibrado para mantener media luminosa fiel (~0.97) de modo que el blanco
 * se vea blanco real y el negro conserve textura de punto visible.
 */
function sampleVStitchShading(u: number, v: number): { mult: number; spec: number; inYarn: number } {
  const left = distToSegment(u, v, 0.16, 0.04, 0.45, 0.96);
  const right = distToSegment(u, v, 0.84, 0.04, 0.55, 0.96);

  const tubeR = 0.255;
  const best = left.dist < right.dist ? left : right;
  const isLeft = left.dist < right.dist;

  if (best.dist < tubeR) {
    const normR = best.dist / tubeR;
    const crown = Math.sqrt(Math.max(0, 1 - normR * normR));

    // Ligera sombra donde la puntada entra bajo la superior/inferior
    const verticalArch = 0.91 + 0.13 * Math.sin(best.t * Math.PI);

    // Micro-torsión de las fibras del hilo a lo largo de la pata
    const twistPhase = (isLeft ? u * 10 - v * 14 : -u * 10 - v * 14) * Math.PI;
    const twist = 0.975 + 0.025 * Math.sin(twistPhase);

    // Luz principal suave desde arriba-izquierda
    const sideLight = isLeft ? 1.025 : 0.975;

    const mult = (0.88 + 0.19 * crown) * verticalArch * twist * sideLight;
    const spec = Math.pow(crown, 2.6) * (isLeft ? 12 : 6) * verticalArch;
    return { mult, spec, inYarn: 1 };
  }

  // Valle suave entre patas de la V (profundidad real sin agrisar el blanco)
  const gapDist = Math.min(1, (best.dist - tubeR) / 0.19);
  const mult = 0.86 - 0.10 * gapDist;
  return { mult, spec: 0, inYarn: 0 };
}

/**
 * Empaqueta RGBA en un entero Uint32 (little-endian ABGR para ImageData).
 */
function packRGBA(r: number, g: number, b: number, a = 255): number {
  const cr = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  const cg = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  const cb = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  return ((a & 0xff) << 24) | (cb << 16) | (cg << 8) | cr;
}

const stitchMaskCache = new Map<
  string,
  { multMask: Float32Array; specMask: Float32Array; meanMult: number }
>();

function getVStitchMasks(cellW: number, cellH: number): {
  multMask: Float32Array;
  specMask: Float32Array;
  meanMult: number;
} {
  const key = `${cellW}x${cellH}`;
  const cached = stitchMaskCache.get(key);
  if (cached) return cached;

  const multMask = new Float32Array(cellW * cellH);
  const specMask = new Float32Array(cellW * cellH);
  let sum = 0;

  for (let py = 0; py < cellH; py++) {
    const v = (py + 0.5) / cellH;
    for (let px = 0; px < cellW; px++) {
      const u = (px + 0.5) / cellW;
      const { mult, spec } = sampleVStitchShading(u, v);
      const k = py * cellW + px;
      multMask[k] = mult;
      specMask[k] = spec;
      sum += mult;
    }
  }

  const meanMult = sum / Math.max(1, cellW * cellH);
  const entry = { multMask, specMask, meanMult };
  stitchMaskCache.set(key, entry);
  return entry;
}

/**
 * Renderiza toda la cuadrícula KnitPixelGrid en un canvas de alta resolución
 * dibujando cada píxel como una puntada en V real con relieve suave,
 * fidelidad cromática (el blanco se mantiene blanco y el negro muestra punto)
 * y mezcla orgánica en los bordes entre colores de logo/rayas y fondo.
 */
export function renderGridToKnitCanvas(
  grid: KnitPixelGrid,
  targetCanvas: HTMLCanvasElement,
  compact = false,
  customCellPx?: number,
  baseColorOverrideHex?: string
): void {
  const cellW = customCellPx ?? (compact ? 4 : 6);
  const cellH = cellW;
  const outW = grid.width * cellW;
  const outH = grid.height * cellH;

  if (targetCanvas.width !== outW || targetCanvas.height !== outH) {
    targetCanvas.width = outW;
    targetCanvas.height = outH;
  }

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  const { multMask, specMask, meanMult } = getVStitchMasks(cellW, cellH);

  // Pre-hornear 3 variantes sutiles orgánicas (evita patrón de tablero A/B)
  const paletteLen = Math.max(1, grid.palette.length);
  const variants: Uint32Array[][] = new Array(paletteLen);

  let overrideRgb: [number, number, number] | null = null;
  if (baseColorOverrideHex) {
    const clean = baseColorOverrideHex.replace('#', '').trim();
    if (clean.length === 6) {
      overrideRgb = [
        parseInt(clean.substring(0, 2), 16) || 0,
        parseInt(clean.substring(2, 4), 16) || 0,
        parseInt(clean.substring(4, 6), 16) || 0,
      ];
    }
  }

  for (let ci = 0; ci < paletteLen; ci++) {
    const entry = grid.palette[ci];
    // Para el hilo de fondo de la caña (índice 0), respetar visualmente el color base de algodón
    // elegido por el cliente para continuidad 100 % uniforme con puño y pie (sin afectar al BMP).
    const pr = ci === 0 && overrideRgb ? overrideRgb[0] : entry.r;
    const pg = ci === 0 && overrideRgb ? overrideRgb[1] : entry.g;
    const pb = ci === 0 && overrideRgb ? overrideRgb[2] : entry.b;
    const luma = 0.299 * pr + 0.587 * pg + 0.114 * pb;

    // Mantener media de luminosidad muy fiel al hex original (evita que el blanco salga grisáceo)
    const normGain = luma > 215 ? 1.0 / Math.max(0.91, meanMult) : 1.0 / Math.max(0.93, meanMult);
    // Contraste del sombreado de punto: perceptible incluso en blanco puro (valles limpio-fríos, picos 255)
    const contrast = luma > 215 ? 1.02 : luma < 55 ? 1.25 : 1.02;
    // Realce sutil de corona en oscuros para que el negro muestre punto real
    const darkLift = luma < 45 ? 1.05 : luma < 90 ? 0.52 : luma > 215 ? 0.34 : 0.36;

    // Variación orgánica limpia entre puntadas (sin alternancia regular que cree muaré)
    const varFactors = [1.0, 0.978, 1.018];
    const vTiles: Uint32Array[] = [];

    for (let vi = 0; vi < varFactors.length; vi++) {
      const tile = new Uint32Array(cellW * cellH);
      const vf = varFactors[vi];

      for (let k = 0; k < cellW * cellH; k++) {
        const dev = (multMask[k] - meanMult) * contrast;
        const m = (meanMult + dev) * normGain * vf;
        const sp = specMask[k] * darkLift;

        // En negros muy puros elevar suavemente el relieve de la hebra sin perder negro
        const floorLift = luma < 32 ? Math.max(0, (multMask[k] - 0.78) * 32) : 0;

        // En blanco puro, dar un matiz frío limpio (+2 azul) a las micro-sombras para que nunca se vea sucio/amarillento
        const coolShadowB = luma > 215 && dev < 0 ? Math.min(4, -dev * 24) : 0;

        tile[k] = packRGBA(
          pr * m + sp + floorLift,
          pg * m + sp + floorLift,
          pb * m + sp + floorLift + coolShadowB
        );
      }
      vTiles.push(tile);
    }

    variants[ci] = vTiles;
  }

  const imgData = ctx.createImageData(outW, outH);
  const dst32 = new Uint32Array(imgData.data.buffer);
  const indices = grid.indices;
  const gW = grid.width;
  const gH = grid.height;

  for (let r = 0; r < gH; r++) {
    const rowBaseY = r * cellH;
    const gridRowOffset = r * gW;

    for (let c = 0; c < gW; c++) {
      const rawIdx = indices[gridRowOffset + c];
      const ci = rawIdx < paletteLen ? rawIdx : 0;

      // Selección pseudo-aleatoria orgánica (sin damero regular que genere muaré)
      const h = stitchHash(c, r);
      const vIdx = h < 0.34 ? 0 : h < 0.67 ? 1 : 2;
      const tile = variants[ci][vIdx];
      const dstX = c * cellW;

      for (let py = 0; py < cellH; py++) {
        const srcOff = py * cellW;
        const dstOff = (rowBaseY + py) * outW + dstX;
        dst32.set(tile.subarray(srcOff, srcOff + cellW), dstOff);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Sutil sombreado de columnas de punto (wales) de baja frecuencia para que el tejido se note
  // a distancia normal incluso sobre blanco puro, sin crear cuadros ni efecto muaré.
  if (cellW <= 6) {
    const bgEntry = grid.palette[0];
    const bgR = overrideRgb ? overrideRgb[0] : bgEntry?.r ?? 255;
    const bgG = overrideRgb ? overrideRgb[1] : bgEntry?.g ?? 255;
    const bgB = overrideRgb ? overrideRgb[2] : bgEntry?.b ?? 255;
    const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

    const waleCols = 42; // ~21 columnas suaves en la cara visible (~5 px/columna en pantalla: cero muaré)
    const waleW = outW / waleCols;
    const shadowA = bgLuma > 210 ? 0.042 : bgLuma < 55 ? 0.055 : 0.038;
    const hiA = bgLuma > 210 ? 0.035 : bgLuma < 55 ? 0.055 : 0.032;

    for (let i = 0; i < waleCols; i++) {
      const x = i * waleW;
      const grad = ctx.createLinearGradient(x, 0, x + waleW, 0);
      grad.addColorStop(0.0, `rgba(18, 32, 48, ${shadowA})`);
      grad.addColorStop(0.35, `rgba(255, 255, 255, ${hiA})`);
      grad.addColorStop(0.65, `rgba(255, 255, 255, ${hiA * 0.6})`);
      grad.addColorStop(1.0, `rgba(18, 32, 48, ${shadowA})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, waleW + 0.5, outH);
    }
  }
}

/**
 * Renderiza una región de la cuadrícula a resolución macro (para la Lupa
 * integrada sobre el visor 3D) dibujando cada aguja como una puntada en V
 * de hilo redondeado con volumen, variación orgánica, pelusilla sutil y mezcla
 * suave en los bordes entre colores vecinos (sin cuadraditos ni efecto muaré).
 *
 * NOTA: Solo afecta al aspecto visual; el BMP de máquina sigue siendo 1 px = 1 aguja exacto.
 */
export function renderKnitMacroRegion(
  grid: KnitPixelGrid,
  ctx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  centerCol: number,
  centerRow: number,
  visibleCols: number,
  showNeedleGrid: boolean
): void {
  const pxPerCol = outW / visibleCols;
  const pxPerRow = pxPerCol * 0.84; // proporción real ancho/alto de una puntada
  const visibleRows = outH / pxPerRow;

  const startCol = centerCol - visibleCols / 2;
  const startRow = centerRow - visibleRows / 2;

  const firstCol = Math.floor(startCol) - 1;
  const lastCol = Math.ceil(startCol + visibleCols) + 1;
  const firstRow = Math.floor(startRow) - 1;
  const lastRow = Math.ceil(startRow + visibleRows) + 1;

  ctx.fillStyle = '#0D171F';
  ctx.fillRect(0, 0, outW, outH);

  const gW = grid.width;
  const gH = grid.height;
  const palette = grid.palette;
  const pLen = palette.length;

  const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

  const getIdx = (col: number, row: number): number => {
    const r = row < 0 ? 0 : row >= gH ? gH - 1 : row;
    const c = ((col % gW) + gW) % gW;
    const v = grid.indices[r * gW + c];
    return v < pLen ? v : 0;
  };

  // Primera pasada: fondo suave de tejido (valle entre puntadas) con luminosidad calibrada
  // para que el algodón blanco siga viéndose blanco limpio y sin rejilla gris oscura.
  for (let r = firstRow; r <= lastRow; r++) {
    if (r < 0 || r >= gH) continue;
    const y = (r - startRow) * pxPerRow;
    for (let c = firstCol; c <= lastCol; c++) {
      const idx = getIdx(c, r);
      const p = palette[idx];
      const leftP = palette[getIdx(c - 1, r)];
      const rightP = palette[getIdx(c + 1, r)];
      const upP = palette[getIdx(c, r - 1)];
      const downP = palette[getIdx(c, r + 1)];

      const luma = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
      const valleyShade = luma > 210 ? 0.84 : luma < 50 ? 0.72 : 0.74;

      const vr = (p.r * 0.56 + (leftP.r + rightP.r + upP.r + downP.r) * 0.11) * valleyShade;
      const vg = (p.g * 0.56 + (leftP.g + rightP.g + upP.g + downP.g) * 0.11) * valleyShade;
      const vb = (p.b * 0.56 + (leftP.b + rightP.b + upP.b + downP.b) * 0.11) * valleyShade;

      const x = (c - startCol) * pxPerCol;
      ctx.fillStyle = `rgb(${clampByte(vr)},${clampByte(vg)},${clampByte(vb)})`;
      ctx.fillRect(x - 0.8, y - 0.8, pxPerCol + 1.6, pxPerRow + 1.6);
    }
  }

  // Segunda pasada: puntadas en V redondeadas con volumen, torsión y pelusilla sutil
  const lineW = Math.max(1.5, pxPerCol * 0.40);
  const fuzzW = lineW * 1.42;
  const hiLineW = Math.max(0.75, lineW * 0.28);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let r = firstRow; r <= lastRow; r++) {
    if (r < 0 || r >= gH) continue;
    const y = (r - startRow) * pxPerRow;

    for (let c = firstCol; c <= lastCol; c++) {
      const idx = getIdx(c, r);
      const p = palette[idx];
      const leftIdx = getIdx(c - 1, r);
      const rightIdx = getIdx(c + 1, r);
      const x = (c - startCol) * pxPerCol;

      // Ligera variación orgánica de brillo/tono por puntada (±2.5%)
      const h = stitchHash(((c % gW) + gW) % gW, r);
      const jitter = 0.975 + h * 0.05;
      const warm = (h - 0.5) * 4;
      const luma = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
      const boost = luma < 45 ? 34 : luma > 210 ? 14 : 18;

      // Mezcla sutil en los bordes con el color vecino (hilo entrelazado)
      const leftNeighbor = palette[leftIdx];
      const rightNeighbor = palette[rightIdx];
      const leftBlend = leftIdx !== idx ? 0.18 : 0;
      const rightBlend = rightIdx !== idx ? 0.18 : 0;

      const lr = (p.r * (1 - leftBlend) + leftNeighbor.r * leftBlend) * jitter + warm;
      const lg = (p.g * (1 - leftBlend) + leftNeighbor.g * leftBlend) * jitter;
      const lb = (p.b * (1 - leftBlend) + leftNeighbor.b * leftBlend) * jitter - warm * 0.4;

      const rr = (p.r * (1 - rightBlend) + rightNeighbor.r * rightBlend) * jitter * 0.94 + warm;
      const rg = (p.g * (1 - rightBlend) + rightNeighbor.g * rightBlend) * jitter * 0.94;
      const rb = (p.b * (1 - rightBlend) + rightNeighbor.b * rightBlend) * jitter * 0.94 - warm * 0.4;

      const lx1 = x + pxPerCol * 0.17;
      const ly1 = y + pxPerRow * 0.04;
      const lx2 = x + pxPerCol * 0.45;
      const ly2 = y + pxPerRow * 1.03;

      const rx1 = x + pxPerCol * 0.83;
      const ry1 = y + pxPerRow * 0.04;
      const rx2 = x + pxPerCol * 0.55;
      const ry2 = y + pxPerRow * 1.03;

      // 1) Pelusilla suave del contorno del hilo
      if (pxPerCol >= 5) {
        ctx.strokeStyle = `rgba(${clampByte(p.r)},${clampByte(p.g)},${clampByte(p.b)},0.22)`;
        ctx.lineWidth = fuzzW;
        ctx.beginPath();
        ctx.moveTo(lx1, ly1);
        ctx.quadraticCurveTo(x + pxPerCol * 0.22, y + pxPerRow * 0.56, lx2, ly2);
        ctx.moveTo(rx1, ry1);
        ctx.quadraticCurveTo(x + pxPerCol * 0.78, y + pxPerRow * 0.56, rx2, ry2);
        ctx.stroke();
      }

      // 2) Sombra suave de oclusión bajo cada pata de la V (suavizada en blanco)
      ctx.strokeStyle = `rgba(12, 20, 30, ${luma > 210 ? 0.13 : luma < 50 ? 0.48 : 0.24})`;
      ctx.lineWidth = lineW * 1.12;
      ctx.beginPath();
      ctx.moveTo(lx1, ly1 + pxPerRow * 0.07);
      ctx.quadraticCurveTo(x + pxPerCol * 0.24, y + pxPerRow * 0.60, lx2, ly2 + pxPerRow * 0.05);
      ctx.moveTo(rx1, ry1 + pxPerRow * 0.07);
      ctx.quadraticCurveTo(x + pxPerCol * 0.76, y + pxPerRow * 0.60, rx2, ry2 + pxPerRow * 0.05);
      ctx.stroke();

      // 3) Pata izquierda del hilo redondeado
      ctx.strokeStyle = `rgb(${clampByte(lr + boost * 0.38)},${clampByte(lg + boost * 0.38)},${clampByte(lb + boost * 0.38)})`;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.quadraticCurveTo(x + pxPerCol * 0.23, y + pxPerRow * 0.56, lx2, ly2);
      ctx.stroke();

      // 4) Pata derecha del hilo redondeado
      ctx.strokeStyle = `rgb(${clampByte(rr + boost * 0.20)},${clampByte(rg + boost * 0.20)},${clampByte(rb + boost * 0.20)})`;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      ctx.moveTo(rx1, ry1);
      ctx.quadraticCurveTo(x + pxPerCol * 0.77, y + pxPerRow * 0.56, rx2, ry2);
      ctx.stroke();

      // 5) Realce especular suave de la fibra
      if (pxPerCol >= 6) {
        ctx.strokeStyle = `rgba(${clampByte(p.r + 74)},${clampByte(p.g + 74)},${clampByte(p.b + 74)},${luma > 220 ? 0.46 : luma < 50 ? 0.42 : 0.32})`;
        ctx.lineWidth = hiLineW;
        ctx.beginPath();
        ctx.moveTo(lx1 + pxPerCol * 0.04, ly1 + pxPerRow * 0.12);
        ctx.quadraticCurveTo(x + pxPerCol * 0.26, y + pxPerRow * 0.52, lx2 - pxPerCol * 0.03, ly2 - pxPerRow * 0.18);
        ctx.moveTo(rx1 - pxPerCol * 0.04, ry1 + pxPerRow * 0.12);
        ctx.quadraticCurveTo(x + pxPerCol * 0.74, y + pxPerRow * 0.52, rx2 + pxPerCol * 0.03, ry2 - pxPerRow * 0.18);
        ctx.stroke();
      }

      // Micro-torsión de fibras del hilo a gran aumento (x6..x8)
      if (pxPerCol >= 16) {
        ctx.strokeStyle = `rgba(10, 18, 28, ${luma > 200 ? 0.09 : 0.17})`;
        ctx.lineWidth = Math.max(0.75, pxPerCol * 0.042);
        ctx.beginPath();
        for (let t = 0.26; t <= 0.78; t += 0.24) {
          const mxL = lx1 + (lx2 - lx1) * t;
          const myL = ly1 + (ly2 - ly1) * t;
          ctx.moveTo(mxL - pxPerCol * 0.07, myL - pxPerRow * 0.04);
          ctx.lineTo(mxL + pxPerCol * 0.07, myL + pxPerRow * 0.05);

          const mxR = rx1 + (rx2 - rx1) * t;
          const myR = ry1 + (ry2 - ry1) * t;
          ctx.moveTo(mxR - pxPerCol * 0.07, myR + pxPerRow * 0.05);
          ctx.lineTo(mxR + pxPerCol * 0.07, myR - pxPerRow * 0.04);
        }
        ctx.stroke();
      }
    }
  }

  if (showNeedleGrid && pxPerCol >= 5) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = firstCol; c <= lastCol; c++) {
      const gx = Math.round((c - startCol) * pxPerCol) + 0.5;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, outH);
    }
    for (let r = firstRow; r <= lastRow; r++) {
      const gy = Math.round((r - startRow) * pxPerRow) + 0.5;
      ctx.moveTo(0, gy);
      ctx.lineTo(outW, gy);
    }
    ctx.stroke();
  }
}

/**
 * Pinta un acanalado (canalé 2x2) realista y profundo en el puño,
 * integrando visualmente las rayas tejidas sobre las crestas del canalé
 * y calibrado para no agrisar el blanco ni apagar el negro.
 */
export function renderCuffRibbingOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  needles: number,
  baseHex = '#FFFFFF'
): void {
  const clean = (baseHex || '#FFFFFF').replace('#', '').trim();
  const r = parseInt(clean.substring(0, 2), 16) || 0;
  const g = parseInt(clean.substring(2, 4), 16) || 0;
  const b = parseInt(clean.substring(4, 6), 16) || 0;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;

  const ribCount = Math.round(needles / 4);
  const ribW = width / ribCount;

  // En blanco reducimos la opacidad de sombra para que siga siendo blanco limpio;
  // en colores oscuros aumentamos el brillo de cresta para que el canalé destaque.
  const shadowAlpha = luma > 210 ? 0.11 : luma < 50 ? 0.24 : 0.17;
  const hiAlpha = luma > 210 ? 0.12 : luma < 50 ? 0.16 : 0.12;

  for (let i = 0; i < ribCount; i++) {
    const x = i * ribW;
    const grad = ctx.createLinearGradient(x, 0, x + ribW, 0);
    grad.addColorStop(0.0, `rgba(10, 18, 28, ${shadowAlpha})`);
    grad.addColorStop(0.24, `rgba(255, 255, 255, ${hiAlpha * 0.7})`);
    grad.addColorStop(0.50, `rgba(255, 255, 255, ${hiAlpha})`);
    grad.addColorStop(0.76, `rgba(10, 18, 28, ${shadowAlpha * 0.35})`);
    grad.addColorStop(0.94, `rgba(10, 18, 28, ${shadowAlpha * 1.05})`);
    grad.addColorStop(1.0, `rgba(10, 18, 28, ${shadowAlpha})`);

    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, ribW + 0.6, height);
  }

  // Micro-textura de puntadas horizontales suaves (escala segura sin efecto muaré)
  const courseStep = Math.max(6, Math.round(height / 84));
  ctx.fillStyle = luma < 50 ? 'rgba(255, 255, 255, 0.03)' : 'rgba(10, 18, 28, 0.025)';
  for (let y = 0; y < height; y += courseStep) {
    ctx.fillRect(0, y, width, Math.max(1.5, courseStep * 0.28));
  }

  // Remate superior suave del elástico del puño (sin oscurecer el borde superior)
  const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.06);
  topGrad.addColorStop(0, `rgba(18, 30, 44, ${luma > 210 ? 0.05 : 0.09})`);
  topGrad.addColorStop(0.55, `rgba(255, 255, 255, ${luma < 50 ? 0.05 : 0.03})`);
  topGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, width, height * 0.06);
}

/**
 * Superpone una textura de punto jersey perceptible sobre el canvas del pie (empeine + planta),
 * manteniendo el blanco limpio y la misma lectura textil que la caña sin cuadros ni muaré.
 */
export function renderFootKnitOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  baseHex = '#FFFFFF'
): void {
  const clean = (baseHex || '#FFFFFF').replace('#', '').trim();
  const r = parseInt(clean.substring(0, 2), 16) || 0;
  const g = parseInt(clean.substring(2, 4), 16) || 0;
  const b = parseInt(clean.substring(4, 6), 16) || 0;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;

  // Tile 24x24 de punto jersey orgánico con columnas suaves (sobrevive al mipmapping en blanco)
  const tile = document.createElement('canvas');
  tile.width = 24;
  tile.height = 24;
  const tctx = tile.getContext('2d');
  if (!tctx) return;

  const darkA = luma > 210 ? 0.052 : luma < 50 ? 0.085 : 0.065;
  const lightA = luma < 50 ? 0.095 : luma > 210 ? 0.04 : 0.05;

  // Sombreado vertical suave de columna de punto (wale)
  for (let col = 0; col < 2; col++) {
    const ox = col * 12;
    const wg = tctx.createLinearGradient(ox, 0, ox + 12, 0);
    wg.addColorStop(0.0, `rgba(18, 32, 48, ${darkA * 0.65})`);
    wg.addColorStop(0.42, `rgba(255, 255, 255, ${lightA})`);
    wg.addColorStop(1.0, `rgba(18, 32, 48, ${darkA * 0.65})`);
    tctx.fillStyle = wg;
    tctx.fillRect(ox, 0, 12, 24);
  }

  // Puntadas en V redondeadas sobre las columnas
  tctx.lineCap = 'round';
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const ox = col * 12;
      const oy = row * 12;

      tctx.strokeStyle = `rgba(18, 32, 48, ${darkA})`;
      tctx.lineWidth = 2.0;
      tctx.beginPath();
      tctx.moveTo(ox + 2.2, oy + 1.6);
      tctx.lineTo(ox + 5.6, oy + 10.6);
      tctx.moveTo(ox + 9.8, oy + 1.6);
      tctx.lineTo(ox + 6.4, oy + 10.6);
      tctx.stroke();

      tctx.strokeStyle = `rgba(255, 255, 255, ${lightA})`;
      tctx.lineWidth = 1.4;
      tctx.beginPath();
      tctx.moveTo(ox + 2.6, oy + 1.2);
      tctx.lineTo(ox + 5.4, oy + 9.6);
      tctx.stroke();
    }
  }

  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Normal map procedural de puntadas en V (mantenido por compatibilidad).
 */
export function createKnitStitchNormalTexture(anisotropy = 8): THREE.CanvasTexture | null {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  const cols = 8;
  const rows = 8;
  const cellW = size / cols;
  const cellH = size / rows;

  const heightField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y % cellH) / cellH;
    for (let x = 0; x < size; x++) {
      const u = (x % cellW) / cellW;
      const { mult } = sampleVStitchShading(u, v);
      heightField[y * size + x] = mult;
    }
  }

  const strength = 2.8;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Normal map dedicado para el acanalado (canalé) vertical del puño (mantenido por compatibilidad).
 */
export function createCuffRibNormalTexture(anisotropy = 8): THREE.CanvasTexture | null {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ribPhase = (x / size) * Math.PI * 2 * 8;
      const dx = Math.cos(ribPhase) * 1.1;
      const dy = 0;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
