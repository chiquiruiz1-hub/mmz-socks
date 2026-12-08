import { ExtendedSockConfig } from './pricing';
import { FullDesignMode, NeedleCount, SockSize } from '../types/sock';
import {
  findNearestTecnoYarnColor,
  findNearestTecnoYarnByHex,
} from '../data/yarnPalette';

export const MAX_MACHINE_INKS = 10;
export const MAX_INKS_PER_ROW = 6;
export const MIN_USER_INKS = 2;

export const SOCK_SIZE_ROWS: Record<SockSize, number> = {
  '36-40': 389,
  '41-45': 454,
};

// Márgenes de seguridad en la pierna para no invadir puño (arriba) ni talón/pie (abajo)
export const LEG_TOP_SAFE_MARGIN_RATIO = 0.10;
export const LEG_BOTTOM_SAFE_MARGIN_RATIO = 0.14;

export interface KnitPaletteEntry {
  index: number;
  code: string; // Código oficial TecnoYarn (p. ej. "E33")
  r: number;
  g: number;
  b: number;
  hex: string; // Hex exacto de la carta TecnoYarn (usado en el BMP 8 bits)
  name: string; // Nombre TecnoYarn (p. ej. "Rosso")
  pixelCount: number;
}

export interface SmallDetailWarning {
  hasWarning: boolean;
  needles: NeedleCount;
  affectedZones: string[];
  thinPixelRatio: number;
  tinyComponentCount: number;
}

export interface LogoColorPart {
  sourceCode: string; // Código TecnoYarn original detectado en esa parte del logo
  currentCode: string; // Código TecnoYarn actual (tras cambio de color del cliente)
  name: string;
  hex: string;
}

export interface RowColorLimitInfo {
  maxPerRow: number; // 6 (MAX_INKS_PER_ROW)
  maxInksInAnyRow: number; // Máximo de tintas distintas en una misma vuelta
  exceededRows: number[]; // Filas (1-based) que superan las 6 tintas (solo en BMP completo sin modificar)
  adjustedRowCount: number; // Nº de vueltas ajustadas automáticamente (en diseños del diseñador)
  preservedOriginalPixels: boolean; // True si es un diseño completo cargado de ancho exacto sin modificar píxeles
}

export interface KnitPixelGrid {
  width: NeedleCount; // 168 o 200 agujas (1 píxel = 1 aguja)
  height: number; // filas totales (pierna + pie, p. ej. 389, 454, o altura del BMP)
  legRows: number; // filas de la pierna (0 .. legRows - 1)
  footRows: number; // filas del pie hasta la puntera (legRows .. height - 1)
  sockSize: SockSize;
  hasFullDesign: boolean;
  fullDesignMode: FullDesignMode;
  indices: Uint8Array; // longitud = width * height, índices de paleta
  palette: KnitPaletteEntry[]; // longitud 1..10 en diseñador (o hasta 256 en BMP completo sin modificar)
  totalInks: number; // tintas realmente usadas (1..10 en diseñador)
  maxAllowedInks: number; // límite seleccionado por el usuario (2..10)
  safeZone: {
    minRow: number;
    maxRow: number;
  };
  logoRect: {
    colCenter: number;
    rowCenter: number;
    cols: number;
    rows: number;
  } | null;
  hasLogo: boolean;
  smallDetailWarning: SmallDetailWarning;
  logoParts: LogoColorPart[]; // Partes de color editables del logo
  colorsReducedByLimit: boolean; // True si el diseño o logo superaba el límite total de tintas
  rowColorLimit: RowColorLimitInfo;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#FFFFFF').replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  return [
    parseInt(clean.substring(0, 2), 16) || 0,
    parseInt(clean.substring(2, 4), 16) || 0,
    parseInt(clean.substring(4, 6), 16) || 0,
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/** Distancia perceptual ponderada en RGB (rápida y fiel al ojo humano). */
function colorDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (
    (2 + rMean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rMean) / 256) * db * db
  );
}

/**
 * Extrae los píxeles exactos 1:1 sin reescalado ni suavizado (ideal para BMPs de 168 px).
 */
function extractExactImageData(img: HTMLImageElement): ImageData | null {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * Redimensionado progresivo por pasos (mitad a mitad) para mantener texto y
 * bordes nítidos al reducir logos de alta resolución a 168/200 agujas.
 */
function progressiveResize(
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): ImageData | null {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH || targetW <= 0 || targetH <= 0) return null;

  if (srcW === targetW && srcH === targetH) {
    return extractExactImageData(img);
  }

  let curCanvas = document.createElement('canvas');
  let curW = srcW;
  let curH = srcH;

  // Limitar paso inicial si la imagen fuente es enorme
  const maxStart = Math.max(targetW * 4, targetH * 4, 512);
  if (curW > maxStart || curH > maxStart) {
    const ratio = Math.min(maxStart / curW, maxStart / curH);
    curW = Math.max(targetW, Math.round(curW * ratio));
    curH = Math.max(targetH, Math.round(curH * ratio));
  }

  curCanvas.width = curW;
  curCanvas.height = curH;
  const initCtx = curCanvas.getContext('2d', { willReadFrequently: true });
  if (!initCtx) return null;
  initCtx.imageSmoothingEnabled = true;
  initCtx.imageSmoothingQuality = 'high';
  initCtx.drawImage(img, 0, 0, curW, curH);

  while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
    const nextW = Math.max(targetW, Math.round(curW * 0.5));
    const nextH = Math.max(targetH, Math.round(curH * 0.5));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextW;
    nextCanvas.height = nextH;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    nextCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
    curCanvas = nextCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return null;
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, targetW, targetH);
  return outCtx.getImageData(0, 0, targetW, targetH);
}

interface ColorBucket {
  r: number;
  g: number;
  b: number;
  count: number;
}

/**
 * Cuantización K-Means++ en espacio RGB perceptual sobre cubetas de 5 bits.
 * Si la imagen ya tiene <= `maxK` colores exactos, los devuelve sin alterar.
 * Devuelve como máximo `maxK` colores representativos, preservando acentos.
 */
function quantizeLogoColors(
  imgData: ImageData,
  maxK: number,
  alphaThreshold: number,
  minClusterRatio = 0.008,
  minSeparationSq = 3600
): [number, number, number][] {
  if (maxK <= 0) return [];
  const data = imgData.data;

  // Comprobar primero si ya tiene <= maxK colores RGB exactos (p. ej. diseños pixelados limpios)
  const exactMap = new Map<number, { r: number; g: number; b: number; count: number }>();
  let exceededExact = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < alphaThreshold) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const rgbKey = (r << 16) | (g << 8) | b;
    const ex = exactMap.get(rgbKey);
    if (ex) {
      ex.count++;
    } else {
      if (exactMap.size >= maxK) {
        exceededExact = true;
        break;
      }
      exactMap.set(rgbKey, { r, g, b, count: 1 });
    }
  }
  if (!exceededExact && exactMap.size > 0) {
    return Array.from(exactMap.values())
      .sort((a, b) => b.count - a.count)
      .map((c) => [c.r, c.g, c.b]);
  }

  const bucketMap = new Map<number, { rSum: number; gSum: number; bSum: number; count: number }>();

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < alphaThreshold) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = bucketMap.get(key);
    if (existing) {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.count++;
    } else {
      bucketMap.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    }
  }

  const buckets: ColorBucket[] = [];
  for (const b of bucketMap.values()) {
    buckets.push({
      r: b.rSum / b.count,
      g: b.gSum / b.count,
      b: b.bSum / b.count,
      count: b.count,
    });
  }

  if (buckets.length === 0) return [];
  if (buckets.length <= maxK) {
    return buckets
      .sort((a, b) => b.count - a.count)
      .map((b) => [Math.round(b.r), Math.round(b.g), Math.round(b.b)]);
  }

  // Inicialización determinista K-Means++ (primer centroide = color más frecuente)
  buckets.sort((a, b) => b.count - a.count);
  const totalOpaque = buckets.reduce((acc, b) => acc + b.count, 0);
  // Ignorar micro-cubetas de anti-aliasing al elegir nuevos centroides
  const minClusterCount = Math.max(3, Math.floor(totalOpaque * minClusterRatio));

  const centroids: [number, number, number][] = [
    [buckets[0].r, buckets[0].g, buckets[0].b],
  ];

  while (centroids.length < maxK) {
    let bestBucket: ColorBucket | null = null;
    let bestScore = -1;

    for (const bucket of buckets) {
      if (bucket.count < minClusterCount) continue;
      let minD = Infinity;
      for (const c of centroids) {
        const d = colorDistSq(bucket.r, bucket.g, bucket.b, c[0], c[1], c[2]);
        if (d < minD) minD = d;
      }
      // Exigir separación perceptual real para no crear tintas fantasma por anti-aliasing
      if (minD < minSeparationSq) continue;
      const score = minD * Math.pow(bucket.count, 0.45);
      if (score > bestScore) {
        bestScore = score;
        bestBucket = bucket;
      }
    }

    if (!bestBucket) break;
    centroids.push([bestBucket.r, bestBucket.g, bestBucket.b]);
  }

  // 12 iteraciones de K-Means ponderado
  const k = centroids.length;
  const assignments = new Int32Array(buckets.length);

  for (let iter = 0; iter < 12; iter++) {
    let changed = false;
    for (let bi = 0; bi < buckets.length; bi++) {
      const b = buckets[bi];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let ci = 0; ci < k; ci++) {
        const d = colorDistSq(b.r, b.g, b.b, centroids[ci][0], centroids[ci][1], centroids[ci][2]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = ci;
        }
      }
      if (assignments[bi] !== bestIdx) {
        assignments[bi] = bestIdx;
        changed = true;
      }
    }

    const rSums = new Float64Array(k);
    const gSums = new Float64Array(k);
    const bSums = new Float64Array(k);
    const counts = new Float64Array(k);

    for (let bi = 0; bi < buckets.length; bi++) {
      const ci = assignments[bi];
      const b = buckets[bi];
      rSums[ci] += b.r * b.count;
      gSums[ci] += b.g * b.count;
      bSums[ci] += b.b * b.count;
      counts[ci] += b.count;
    }

    for (let ci = 0; ci < k; ci++) {
      if (counts[ci] > 0) {
        centroids[ci][0] = rSums[ci] / counts[ci];
        centroids[ci][1] = gSums[ci] / counts[ci];
        centroids[ci][2] = bSums[ci] / counts[ci];
      }
    }

    if (!changed) break;
  }

  return centroids.map((c) => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])]);
}

/**
 * Limpieza de píxeles sueltos y bordes sucios (despeckle + eliminación de halos).
 * Preserva trazos finos de texto (líneas de 1px conectadas) mientras elimina
 * píxeles aislados y bordes de anti-aliasing.
 */
function cleanIndexedLogoGrid(
  grid: Int16Array,
  cols: number,
  rows: number,
  aggressive: boolean
): Int16Array {
  let current = new Int16Array(grid);
  const passes = aggressive ? 2 : 1;

  for (let p = 0; p < passes; p++) {
    const next = new Int16Array(current);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const val = current[idx];
        if (val < 0) continue;

        let same8 = 0;
        let opaque4 = 0;
        const neighborCounts = new Map<number, number>();

        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = c + dc;
            if (nc < 0 || nc >= cols) continue;
            const nv = current[nr * cols + nc];
            if (nv >= 0) {
              if (dr === 0 || dc === 0) opaque4++;
              if (nv === val) same8++;
              neighborCounts.set(nv, (neighborCounts.get(nv) || 0) + 1);
            }
          }
        }

        // 1) Eliminar motas completamente aisladas (0 vecinos ortogonales opacos)
        if (opaque4 === 0 && same8 === 0) {
          next[idx] = -1;
          continue;
        }

        if (aggressive) {
          // 2) Eliminar píxel de borde sucio (1 solo vecino opaco y distinto color)
          if (same8 === 0) {
            let bestColor = -1;
            let bestCount = 0;
            for (const [colIdx, cnt] of neighborCounts.entries()) {
              if (cnt > bestCount) {
                bestCount = cnt;
                bestColor = colIdx;
              }
            }
            if (bestCount >= 3 && bestColor >= 0) {
              next[idx] = bestColor;
            } else if (opaque4 <= 1) {
              next[idx] = -1;
            }
          } else if (same8 === 1) {
            // 3) Si está rodeado por otro color dominante (>=5 vecinos), absorberlo
            let bestColor = -1;
            let bestCount = 0;
            for (const [colIdx, cnt] of neighborCounts.entries()) {
              if (colIdx !== val && cnt > bestCount) {
                bestCount = cnt;
                bestColor = colIdx;
              }
            }
            if (bestCount >= 5 && bestColor >= 0) {
              next[idx] = bestColor;
            }
          }
        }
      }
    }

    current = next;
  }

  return current;
}

/**
 * Analiza la cuadrícula pixelada del logo para detectar letras demasiado bajas
 * (< 7 agujas) o trazos de 1 píxel que se rompen/quedan sueltos al tejer.
 * Devuelve las zonas afectadas (superior, central, inferior) sin bloquear nada.
 */
function analyzeSmallLogoDetails(
  resized: ImageData,
  rawGrid: Int16Array,
  cleanedGrid: Int16Array,
  cols: number,
  rows: number,
  needles: NeedleCount
): SmallDetailWarning {
  const empty: SmallDetailWarning = {
    hasWarning: false,
    needles,
    affectedZones: [],
    thinPixelRatio: 0,
    tinyComponentCount: 0,
  };
  if (cols <= 0 || rows <= 0) return empty;

  const zoneNameForRow = (r: number): 'parte superior' | 'parte central' | 'parte inferior' => {
    const frac = (r + 0.5) / rows;
    if (frac < 0.34) return 'parte superior';
    if (frac > 0.66) return 'parte inferior';
    return 'parte central';
  };

  const zoneReasons = new Map<string, Set<string>>();
  const addZoneReason = (zone: string, reason: string) => {
    let s = zoneReasons.get(zone);
    if (!s) {
      s = new Set<string>();
      zoneReasons.set(zone, s);
    }
    s.add(reason);
  };

  // 0) Detectar contenido que existía en el logo (alpha >= 28) pero se perdió o rompió al bajar a agujas
  const srcPx = resized.data;
  const zoneSourcePx = new Map<string, number>();
  const zoneSurvivedPx = new Map<string, number>();
  const rowSourceCounts = new Uint16Array(rows);
  const rowOpaqueCounts = new Uint16Array(rows);
  let totalOpaque = 0;
  let totalRawOpaque = 0;

  for (let r = 0; r < rows; r++) {
    const z = zoneNameForRow(r);
    let cnt = 0;
    let srcCnt = 0;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const alpha = srcPx[idx * 4 + 3];
      if (alpha >= 28) {
        srcCnt++;
        zoneSourcePx.set(z, (zoneSourcePx.get(z) || 0) + 1);
      }
      if (rawGrid[idx] >= 0) totalRawOpaque++;
      if (cleanedGrid[idx] >= 0) {
        cnt++;
        totalOpaque++;
        zoneSurvivedPx.set(z, (zoneSurvivedPx.get(z) || 0) + 1);
      }
    }
    rowSourceCounts[r] = srcCnt;
    rowOpaqueCounts[r] = cnt;
  }

  // Comprobar franjas de texto/detalle que se perdieron al convertir a agujas
  let srcBandStart = -1;
  for (let r = 0; r <= rows; r++) {
    const active = r < rows && rowSourceCounts[r] >= 3;
    if (active && srcBandStart < 0) {
      srcBandStart = r;
    } else if (!active && srcBandStart >= 0) {
      const srcBandEnd = r - 1;
      const bandH = srcBandEnd - srcBandStart + 1;
      let bandSrcPx = 0;
      let bandSurvPx = 0;
      for (let br = srcBandStart; br <= srcBandEnd; br++) {
        bandSrcPx += rowSourceCounts[br];
        bandSurvPx += rowOpaqueCounts[br];
      }
      if (bandSrcPx >= 12) {
        const lossRatio = (bandSrcPx - bandSurvPx) / bandSrcPx;
        if (bandH <= 6 && lossRatio >= 0.35) {
          const z = zoneNameForRow((srcBandStart + srcBandEnd) / 2);
          addZoneReason(z, 'texto o detalle muy pequeño');
        } else if (lossRatio >= 0.65) {
          const z = zoneNameForRow((srcBandStart + srcBandEnd) / 2);
          addZoneReason(z, 'detalles que se pierden al tejer');
        }
      }
      srcBandStart = -1;
    }
  }

  for (const [z, srcCount] of zoneSourcePx.entries()) {
    const survCount = zoneSurvivedPx.get(z) || 0;
    if (srcCount >= 20 && survCount / srcCount < 0.35) {
      addZoneReason(z, 'letras o trazos demasiado finos');
    }
  }

  if (totalOpaque === 0) {
    return {
      hasWarning: zoneReasons.size > 0,
      needles,
      affectedZones: Array.from(zoneReasons.entries()).map(
        ([z, rs]) => `${z} (${Array.from(rs).join(', ')})`
      ),
      thinPixelRatio: 1,
      tinyComponentCount: 0,
    };
  }

  let bandStart = -1;
  for (let r = 0; r <= rows; r++) {
    const active = r < rows && rowOpaqueCounts[r] >= 2;
    if (active && bandStart < 0) {
      bandStart = r;
    } else if (!active && bandStart >= 0) {
      const bandEnd = r - 1;
      const bandH = bandEnd - bandStart + 1;
      // Contar píxeles de esta franja para ignorar motas residuales
      let bandPx = 0;
      for (let br = bandStart; br <= bandEnd; br++) bandPx += rowOpaqueCounts[br];
      if (bandH <= 6 && bandPx >= 6) {
        const z = zoneNameForRow((bandStart + bandEnd) / 2);
        addZoneReason(z, 'letras o líneas muy bajas');
      }
      bandStart = -1;
    }
  }

  // 2) Contar trazos finos (píxeles con <= 1 vecino ortogonal del mismo color) y componentes rotos (<= 4 px)
  const visited = new Uint8Array(cols * rows);
  const queue = new Int32Array(cols * rows);
  const tinyZoneCounts = new Map<string, number>();
  const thinZoneCounts = new Map<string, number>();
  let thinPixels = 0;
  let tinyComponentCount = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const val = cleanedGrid[idx];
      if (val < 0) continue;

      let same4 = 0;
      if (r > 0 && cleanedGrid[(r - 1) * cols + c] === val) same4++;
      if (r + 1 < rows && cleanedGrid[(r + 1) * cols + c] === val) same4++;
      if (c > 0 && cleanedGrid[r * cols + (c - 1)] === val) same4++;
      if (c + 1 < cols && cleanedGrid[r * cols + (c + 1)] === val) same4++;

      if (same4 <= 1) {
        thinPixels++;
        const z = zoneNameForRow(r);
        thinZoneCounts.set(z, (thinZoneCounts.get(z) || 0) + 1);
      }

      if (!visited[idx]) {
        let head = 0;
        let tail = 0;
        queue[tail++] = idx;
        visited[idx] = 1;
        let area = 0;
        let rowSum = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cr = Math.floor(cur / cols);
          const cc = cur % cols;
          area++;
          rowSum += cr;

          const neighbors = [
            cr > 0 ? cur - cols : -1,
            cr + 1 < rows ? cur + cols : -1,
            cc > 0 ? cur - 1 : -1,
            cc + 1 < cols ? cur + 1 : -1,
          ];
          for (const nIdx of neighbors) {
            if (nIdx >= 0 && !visited[nIdx] && cleanedGrid[nIdx] === val) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }

        if (area <= 4) {
          tinyComponentCount++;
          const z = zoneNameForRow(rowSum / area);
          tinyZoneCounts.set(z, (tinyZoneCounts.get(z) || 0) + 1);
        }
      }
    }
  }

  const thinPixelRatio = thinPixels / totalOpaque;
  const droppedRatio = totalRawOpaque > 0 ? (totalRawOpaque - totalOpaque) / totalRawOpaque : 0;

  if (tinyComponentCount >= 6) {
    for (const [z, cnt] of tinyZoneCounts.entries()) {
      if (cnt >= 3) {
        addZoneReason(z, 'trazos sueltos muy finos');
      }
    }
  }

  if (thinPixelRatio >= 0.34 || (droppedRatio >= 0.14 && totalRawOpaque - totalOpaque >= 14)) {
    let topZone = 'parte central';
    let topCnt = -1;
    for (const [z, cnt] of thinZoneCounts.entries()) {
      if (cnt > topCnt) {
        topCnt = cnt;
        topZone = z;
      }
    }
    addZoneReason(topZone, 'trazos demasiado finos');
  }

  const orderedZones: ('parte superior' | 'parte central' | 'parte inferior')[] = [
    'parte superior',
    'parte central',
    'parte inferior',
  ];
  const affectedZones: string[] = [];
  for (const z of orderedZones) {
    const reasons = zoneReasons.get(z);
    if (reasons && reasons.size > 0) {
      affectedZones.push(`${z} (${Array.from(reasons).join(', ')})`);
    }
  }

  return {
    hasWarning: affectedZones.length > 0,
    needles,
    affectedZones,
    thinPixelRatio: Number(thinPixelRatio.toFixed(2)),
    tinyComponentCount,
  };
}

/**
 * Ajusta automáticamente cada vuelta (fila) que supere `maxPerRow` tintas:
 * conserva los `maxPerRow` colores más usados en esa vuelta y sustituye los
 * menos usados por el color permitido más parecido de esa misma vuelta.
 */
export function enforceMaxInksPerRow(
  indices: Uint8Array,
  width: number,
  height: number,
  paletteRgb: [number, number, number][],
  maxPerRow = MAX_INKS_PER_ROW
): { adjustedRowCount: number; maxInksInAnyRow: number } {
  if (width <= 0 || height <= 0 || maxPerRow <= 0) {
    return { adjustedRowCount: 0, maxInksInAnyRow: 0 };
  }

  const rowCounts = new Int32Array(Math.max(256, paletteRgb.length));
  let adjustedRowCount = 0;
  let maxInksInAnyRow = 0;

  for (let r = 0; r < height; r++) {
    const rowStart = r * width;
    const present: number[] = [];

    for (let c = 0; c < width; c++) {
      const idx = indices[rowStart + c];
      if (rowCounts[idx] === 0) {
        present.push(idx);
      }
      rowCounts[idx]++;
    }

    if (present.length <= maxPerRow) {
      if (present.length > maxInksInAnyRow) {
        maxInksInAnyRow = present.length;
      }
      for (let i = 0; i < present.length; i++) {
        rowCounts[present[i]] = 0;
      }
      continue;
    }

    // Ordenar colores presentes en la vuelta por frecuencia descendente
    present.sort((a, b) => rowCounts[b] - rowCounts[a] || a - b);

    const allowed = present.slice(0, maxPerRow);
    const excess = present.slice(maxPerRow);
    const remapRow = new Map<number, number>();

    for (const exIdx of excess) {
      const exRgb = paletteRgb[exIdx];
      let bestAllowed = allowed[0];
      if (exRgb) {
        let bestDist = Infinity;
        for (const alIdx of allowed) {
          const alRgb = paletteRgb[alIdx];
          if (!alRgb) continue;
          const d = colorDistSq(exRgb[0], exRgb[1], exRgb[2], alRgb[0], alRgb[1], alRgb[2]);
          if (d < bestDist) {
            bestDist = d;
            bestAllowed = alIdx;
          }
        }
      }
      remapRow.set(exIdx, bestAllowed);
    }

    for (let c = 0; c < width; c++) {
      const idx = indices[rowStart + c];
      const replacement = remapRow.get(idx);
      if (replacement !== undefined) {
        indices[rowStart + c] = replacement;
      }
    }

    for (let i = 0; i < present.length; i++) {
      rowCounts[present[i]] = 0;
    }

    adjustedRowCount++;
    if (maxPerRow > maxInksInAnyRow) {
      maxInksInAnyRow = maxPerRow;
    }
  }

  return { adjustedRowCount, maxInksInAnyRow };
}

/**
 * Analiza cuántas tintas distintas tiene cada vuelta (fila) sin modificar ni un píxel.
 * Devuelve las filas 1-based que superan `maxPerRow` y el máximo encontrado.
 */
export function analyzeInksPerRow(
  indices: Uint8Array,
  width: number,
  height: number,
  maxPerRow = MAX_INKS_PER_ROW
): { exceededRows: number[]; maxInksInAnyRow: number } {
  if (width <= 0 || height <= 0) {
    return { exceededRows: [], maxInksInAnyRow: 0 };
  }

  const seenStamp = new Int32Array(256);
  const exceededRows: number[] = [];
  let maxInksInAnyRow = 0;

  for (let r = 0; r < height; r++) {
    const stamp = r + 1;
    const rowStart = r * width;
    let distinct = 0;

    for (let c = 0; c < width; c++) {
      const idx = indices[rowStart + c];
      if (seenStamp[idx] !== stamp) {
        seenStamp[idx] = stamp;
        distinct++;
      }
    }

    if (distinct > maxInksInAnyRow) {
      maxInksInAnyRow = distinct;
    }
    if (distinct > maxPerRow) {
      exceededRows.push(r + 1);
    }
  }

  return { exceededRows, maxInksInAnyRow };
}

/**
 * Formatea una lista de números de fila en rangos legibles (p. ej. "10–12, 20, 45–46").
 */
export function formatRowRanges(rows: number[], maxSegments = 20): string {
  if (!rows || rows.length === 0) return '';
  const sorted = Array.from(new Set(rows)).sort((a, b) => a - b);
  const segments: string[] = [];

  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      segments.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = cur;
      prev = cur;
    }
  }
  segments.push(start === prev ? `${start}` : `${start}–${prev}`);

  if (segments.length > maxSegments) {
    return `${segments.slice(0, maxSegments).join(', ')} y ${segments.length - maxSegments} tramos más`;
  }
  return segments.join(', ');
}

/**
 * Construye la cuadrícula real de píxeles de TODO el calcetín (pierna + pie hasta puntera).
 * Puño, talón y puntera son siempre color liso fuera de esta cuadrícula.
 * Única fuente de verdad para:
 *  - Textura 3D de punto tejido (pierna + pie)
 *  - Lupa de alta nitidez
 *  - Archivo BMP de 8 bits para la máquina (1 píxel = 1 aguja)
 *  - Contador de tintas (hasta 10 colores en total, máximo 6 por vuelta)
 */
export function buildKnitPixelGrid(
  config: ExtendedSockConfig,
  logoImg: HTMLImageElement | null,
  fullDesignImg: HTMLImageElement | null = null
): KnitPixelGrid {
  const width: NeedleCount = config.needleCount === 200 ? 200 : 168;
  const sockSize: SockSize = config.sockSize === '36-40' ? '36-40' : '41-45';
  const maxAllowedInks = Math.max(
    MIN_USER_INKS,
    Math.min(MAX_MACHINE_INKS, Math.round(config.maxColors ?? MAX_MACHINE_INKS))
  );
  const cleanEdges = config.cleanEdges ?? true;

  // Resolver diseño completo de calcetín entero (incluye compatibilidad con legado logo.allOver)
  const rawFullDesign = config.fullDesign;
  let fullDesignMode: FullDesignMode = rawFullDesign?.mode || 'none';
  let activeFullDesignImg: HTMLImageElement | null =
    rawFullDesign && rawFullDesign.mode !== 'none' && rawFullDesign.url ? fullDesignImg : null;

  if (
    fullDesignMode === 'none' &&
    config.logo.allOver &&
    config.logo.url &&
    logoImg &&
    logoImg.complete &&
    logoImg.naturalWidth > 0
  ) {
    fullDesignMode = 'repeat';
    activeFullDesignImg = logoImg;
  }

  const hasFullDesign = Boolean(
    fullDesignMode !== 'none' &&
      activeFullDesignImg &&
      activeFullDesignImg.complete &&
      activeFullDesignImg.naturalWidth > 0
  );

  const isExactFactoryFullDesign = Boolean(
    hasFullDesign &&
      fullDesignMode === 'full' &&
      activeFullDesignImg &&
      activeFullDesignImg.naturalWidth === width &&
      activeFullDesignImg.naturalHeight >= 240
  );

  // Altura total (pierna + pie): exacta al BMP si tiene ancho 168/200 y modo 'full', o según talla (389 / 454)
  let height: number;
  if (isExactFactoryFullDesign && activeFullDesignImg) {
    height = activeFullDesignImg.naturalHeight;
  } else {
    const baseRows168 = SOCK_SIZE_ROWS[sockSize];
    height = width === 200 ? Math.round(baseRows168 * (200 / 168)) : baseRows168;
  }

  const legRows = Math.round(height * 0.5);
  const footRows = height - legRows;

  // Zona segura dentro de la PIERNA para el logo o nombre opcional (sin invadir puño ni talón/pie)
  const safeMinRow = Math.ceil(legRows * LEG_TOP_SAFE_MARGIN_RATIO);
  const safeMaxRow = Math.floor(legRows * (1 - LEG_BOTTOM_SAFE_MARGIN_RATIO));

  const indices = new Uint8Array(width * height); // inicializado a 0

  interface PaletteSlot {
    code: string;
    name: string;
    hex: string;
    r: number;
    g: number;
    b: number;
  }

  const baseYarn = findNearestTecnoYarnByHex(config.legColor || '#FFFFFF');
  const paletteEntries: PaletteSlot[] = [
    {
      code: baseYarn.code,
      name: baseYarn.name,
      hex: baseYarn.hex,
      r: baseYarn.r,
      g: baseYarn.g,
      b: baseYarn.b,
    },
  ];
  const paletteRgb: [number, number, number][] = [[baseYarn.r, baseYarn.g, baseYarn.b]];
  let hasInitializedFromFullDesign = false;

  const findOrAddColor = (
    rgb: [number, number, number],
    mergeThresholdSq = 900,
    preserveExactRgb = false
  ): number => {
    const snapped = findNearestTecnoYarnColor(rgb[0], rgb[1], rgb[2]);
    const targetR = preserveExactRgb ? Math.round(rgb[0]) : snapped.r;
    const targetG = preserveExactRgb ? Math.round(rgb[1]) : snapped.g;
    const targetB = preserveExactRgb ? Math.round(rgb[2]) : snapped.b;
    const targetHex = preserveExactRgb ? rgbToHex(targetR, targetG, targetB) : snapped.hex;

    if (!preserveExactRgb) {
      const exactIdx = paletteEntries.findIndex((entry) => entry.code === snapped.code);
      if (exactIdx >= 0) {
        return exactIdx;
      }
    } else {
      const exactHexIdx = paletteEntries.findIndex((entry) => entry.hex === targetHex);
      if (exactHexIdx >= 0) {
        return exactHexIdx;
      }
    }

    let nearestIdx = 0;
    let nearestDist = Infinity;
    for (let i = 0; i < paletteRgb.length; i++) {
      const d = colorDistSq(
        targetR,
        targetG,
        targetB,
        paletteRgb[i][0],
        paletteRgb[i][1],
        paletteRgb[i][2]
      );
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = i;
      }
    }
    if (nearestDist <= mergeThresholdSq) {
      return nearestIdx;
    }
    if (paletteEntries.length < maxAllowedInks) {
      paletteEntries.push({
        code: snapped.code,
        name: snapped.name,
        hex: targetHex,
        r: targetR,
        g: targetG,
        b: targetB,
      });
      paletteRgb.push([targetR, targetG, targetB]);
      return paletteEntries.length - 1;
    }
    return nearestIdx;
  };

  const resetPaletteFromDesignColors = (colors: [number, number, number][]) => {
    if (colors.length === 0) return;
    paletteEntries.length = 0;
    paletteRgb.length = 0;
    for (let i = 0; i < colors.length && paletteEntries.length < maxAllowedInks; i++) {
      const [cr, cg, cb] = colors[i];
      const r = Math.max(0, Math.min(255, Math.round(cr)));
      const g = Math.max(0, Math.min(255, Math.round(cg)));
      const b = Math.max(0, Math.min(255, Math.round(cb)));
      const snapped = findNearestTecnoYarnColor(r, g, b);
      paletteEntries.push({
        code: snapped.code,
        name: snapped.name,
        hex: rgbToHex(r, g, b),
        r,
        g,
        b,
      });
      paletteRgb.push([r, g, b]);
    }
    hasInitializedFromFullDesign = true;
  };

  const resolvePatternColor = (zoneBg: string, patColor: string): string => {
    if (zoneBg.trim().toLowerCase() !== patColor.trim().toLowerCase()) {
      return patColor;
    }
    return zoneBg.trim().toLowerCase() === '#ffffff' ? '#1F4D63' : '#FFFFFF';
  };

  const wrapCol = (c: number) => ((c % width) + width) % width;

  const setPixel = (col: number, row: number, colorIdx: number) => {
    if (row < 0 || row >= height) return;
    indices[row * width + wrapCol(col)] = colorIdx;
  };

  const pattern = config.pattern || {
    type: 'none',
    color: '#1F4D63',
    stripesZone: 'all',
    stripesThickness: 'medium',
    stripesCount: 3,
    dotsSize: 'medium',
    dotsDensity: 'medium',
  };
  const logoBg = config.logoBg || { type: 'none', color: '#FFFFFF' };
  const logoPos = config.logoPosition || (config.logo.repeatBack ? 'both' : 'front');
  const knittedText = config.knittedText || { text: '', color: '#1E232A' };
  const cleanText = knittedText.text ? knittedText.text.trim().slice(0, 14).toUpperCase() : '';

  // El logo opcional puede ponerse encima del diseño entero (salvo en modo legado logo.allOver)
  const hasLogo = Boolean(
    !config.logo.allOver &&
      config.logo.url &&
      logoImg &&
      logoImg.complete &&
      logoImg.naturalWidth > 0
  );
  const hasText = cleanText.length > 0;
  const rotOffset = (config.logo.rotation || 0) / 360;

  const activeCentersU: number[] = [];
  if (logoPos === 'front' || logoPos === 'both') {
    activeCentersU.push(((0.0 + rotOffset) % 1 + 1) % 1);
  }
  if (logoPos === 'back' || logoPos === 'both') {
    activeCentersU.push(((0.5 + rotOffset) % 1 + 1) % 1);
  }

  // Calcular caja del logo opcional dentro de la zona segura de la PIERNA
  const scale = Math.max(0.4, Math.min(1.5, config.logo.scale ?? 1.15));
  const safeHeight = safeMaxRow - safeMinRow;
  const maxWidthRatio = logoPos === 'both' ? 0.46 : 0.60;
  const maxLogoW = Math.min(Math.round(width * maxWidthRatio), Math.round(width * 0.38 * scale));
  const maxLogoH = Math.min(safeHeight - 4, Math.round(legRows * 0.44 * scale));

  let logoCols = 0;
  let logoRows = 0;
  let logoRowCenter = Math.round(safeMinRow + safeHeight * 0.45);

  if (hasLogo && logoImg) {
    const aspect = (logoImg.naturalWidth || 1) / (logoImg.naturalHeight || 1);
    if (aspect >= 1) {
      logoCols = Math.max(12, maxLogoW);
      logoRows = Math.max(10, Math.round(logoCols / aspect));
      if (logoRows > maxLogoH) {
        logoRows = maxLogoH;
        logoCols = Math.max(12, Math.round(logoRows * aspect));
      }
    } else {
      logoRows = Math.max(12, maxLogoH);
      logoCols = Math.max(10, Math.round(logoRows * aspect));
      if (logoCols > maxLogoW) {
        logoCols = maxLogoW;
        logoRows = Math.max(12, Math.round(logoCols / aspect));
      }
    }

    const patchExtraRows = logoBg.type !== 'none' ? Math.ceil(logoRows * 0.16) : 0;
    const halfH = Math.ceil(logoRows / 2) + patchExtraRows;
    const rawYPos = Math.max(0, Math.min(1, config.logo.yPos ?? 0.45));
    const minCenter = safeMinRow + halfH;
    const maxCenter = safeMaxRow - halfH;
    if (minCenter >= maxCenter) {
      logoRowCenter = Math.round((safeMinRow + safeMaxRow) / 2);
    } else {
      logoRowCenter = Math.round(minCenter + rawYPos * (maxCenter - minCenter));
    }
  }

  // Posición del texto tejido (dentro de la zona segura de la pierna)
  const textGridH = 14;
  const textRowCenter = hasLogo
    ? Math.min(safeMaxRow - Math.ceil(textGridH / 2) - 2, logoRowCenter + Math.ceil(logoRows / 2) + 12)
    : Math.round((safeMinRow + safeMaxRow) * 0.48);

  // Cajas de exclusión para lunares / cuadros pequeños cuando no hay diseño completo
  const isInsideExclusion = (col: number, row: number, padCols: number, padRows: number): boolean => {
    for (const uc of activeCentersU) {
      const centerCol = uc * width;
      const distCol = Math.min(
        Math.abs(col - centerCol),
        width - Math.abs(col - centerCol)
      );
      if (hasLogo) {
        const hw = logoCols * 0.56 + (logoBg.type !== 'none' ? 5 : 0) + padCols;
        const hh = logoRows * 0.56 + (logoBg.type !== 'none' ? 5 : 0) + padRows;
        if (distCol <= hw && Math.abs(row - logoRowCenter) <= hh) return true;
      }
      if (hasText) {
        const hw = Math.max(20, cleanText.length * 4) + padCols;
        const hh = textGridH * 0.65 + padRows;
        if (distCol <= hw && Math.abs(row - textRowCenter) <= hh) return true;
      }
    }
    return false;
  };

  let colorsReducedByLimit = false;
  let preservedOriginalPixels = false;

  // =========================================================================
  // 1) FONDO DEL CALCETÍN ENTERO (pierna + pie hasta la puntera)
  // =========================================================================
  if (hasFullDesign && activeFullDesignImg) {
    if (fullDesignMode === 'full') {
      // MODO COMPLETO 1:1 (BMP de calcetín entero de pierna + pie)
      const imgData =
        activeFullDesignImg.naturalWidth === width && activeFullDesignImg.naturalHeight === height
          ? extractExactImageData(activeFullDesignImg)
          : progressiveResize(activeFullDesignImg, width, height);

      if (imgData) {
        // Comprobar si tiene transparencia significativa
        const px = imgData.data;
        let transparentCount = 0;
        for (let i = 3; i < px.length; i += 4) {
          if (px[i] < 128) transparentCount++;
        }
        const hasTransparency = transparentCount > width * height * 0.02;

        let handledExactFactory = false;
        if (isExactFactoryFullDesign && !hasTransparency) {
          const totalPx = width * height;
          const exactColorMap = new Map<number, { r: number; g: number; b: number; count: number }>();
          let tooManyUniqueColors = false;
          for (let i = 0; i < totalPx; i++) {
            const r = px[i * 4];
            const g = px[i * 4 + 1];
            const b = px[i * 4 + 2];
            const key = (r << 16) | (g << 8) | b;
            const existing = exactColorMap.get(key);
            if (existing) {
              existing.count++;
            } else {
              if (exactColorMap.size >= 256) {
                tooManyUniqueColors = true;
                break;
              }
              exactColorMap.set(key, { r, g, b, count: 1 });
            }
          }

          if (!tooManyUniqueColors && exactColorMap.size > 0) {
            const sortedColors = Array.from(exactColorMap.entries()).sort(
              (a, b) => b[1].count - a[1].count
            );
            paletteEntries.length = 0;
            paletteRgb.length = 0;
            const keyToIndex = new Map<number, number>();

            for (let idx = 0; idx < sortedColors.length; idx++) {
              const [key, col] = sortedColors[idx];
              const snapped = findNearestTecnoYarnColor(col.r, col.g, col.b);
              paletteEntries.push({
                code: snapped.code,
                name: snapped.name,
                hex: rgbToHex(col.r, col.g, col.b),
                r: col.r,
                g: col.g,
                b: col.b,
              });
              paletteRgb.push([col.r, col.g, col.b]);
              keyToIndex.set(key, idx);
            }

            for (let i = 0; i < totalPx; i++) {
              const key = (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2];
              indices[i] = keyToIndex.get(key) ?? 0;
            }

            hasInitializedFromFullDesign = true;
            preservedOriginalPixels = true;
            handledExactFactory = true;
          }
        }

        if (!handledExactFactory) {
          const probeColors = quantizeLogoColors(
            imgData,
            maxAllowedInks + 2,
            128,
            0.0015,
            2200
          );
          const maxDesignSlots = hasTransparency ? Math.max(1, maxAllowedInks - 1) : maxAllowedInks;
          if (probeColors.length > maxDesignSlots) {
            colorsReducedByLimit = true;
          }

          const quantized = quantizeLogoColors(
            imgData,
            maxDesignSlots,
            128,
            0.0015,
            2200
          );

          let mappedIndices: number[];
          if (!hasTransparency && quantized.length > 0) {
            resetPaletteFromDesignColors(quantized);
            mappedIndices = quantized.map((_, idx) => idx);
          } else {
            mappedIndices = quantized.map((rgb) => findOrAddColor(rgb, 250, true));
          }

          const totalPx = width * height;
          for (let i = 0; i < totalPx; i++) {
            const a = px[i * 4 + 3];
            if (hasTransparency && a < 128) {
              indices[i] = 0;
              continue;
            }
            const r = px[i * 4];
            const g = px[i * 4 + 1];
            const b = px[i * 4 + 2];
            let bestIdx = mappedIndices[0] ?? 0;
            let bestDist = Infinity;
            for (let ci = 0; ci < quantized.length; ci++) {
              const d = colorDistSq(r, g, b, quantized[ci][0], quantized[ci][1], quantized[ci][2]);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = mappedIndices[ci];
              }
            }
            indices[i] = bestIdx;
          }
        }
      }
    } else {
      // MODO MOTIVO REPETIDO SIN ESTIRAR NI DEFORMAR (pierna + pie)
      const density = config.fullDesign?.repeatDensity || 'medium';
      const repeatsX = density === 'small' ? 5 : density === 'large' ? 3 : 4;
      const tileCols = Math.max(16, Math.round(width / repeatsX));
      const srcAspect =
        (activeFullDesignImg.naturalWidth || 1) / (activeFullDesignImg.naturalHeight || 1);

      // Proporción real puntada-ancho / puntada-alto en el 3D para NO estirar ni achatar el motivo
      const colToRowAspect = (0.69 / width) / (0.42 / Math.max(1, legRows));

      // Comprobar primero a escala de tile si tiene transparencia para añadir margen limpio
      const probeData = progressiveResize(
        activeFullDesignImg,
        tileCols,
        Math.max(12, Math.round((tileCols / srcAspect) * colToRowAspect))
      );

      let hasTransparency = false;
      if (probeData) {
        let transCount = 0;
        for (let i = 3; i < probeData.data.length; i += 4) {
          if (probeData.data[i] < 128) transCount++;
        }
        hasTransparency = transCount > (probeData.width * probeData.height) * 0.05;
      }

      const padCols = hasTransparency ? Math.max(2, Math.round(tileCols * 0.14)) : 0;
      const drawCols = Math.max(10, tileCols - padCols * 2);
      const drawRows = Math.max(10, Math.round((drawCols / srcAspect) * colToRowAspect));
      const padRows = hasTransparency ? Math.max(2, Math.round(padCols * colToRowAspect)) : 0;
      const tileRows = drawRows + padRows * 2;

      const resizedTile = progressiveResize(activeFullDesignImg, drawCols, drawRows);
      if (resizedTile) {
        const probeColors = quantizeLogoColors(
          resizedTile,
          maxAllowedInks + 2,
          128,
          0.002,
          2200
        );
        const maxTileSlots = hasTransparency ? Math.max(1, maxAllowedInks - 1) : maxAllowedInks;
        if (probeColors.length > maxTileSlots) {
          colorsReducedByLimit = true;
        }
        const quantized = quantizeLogoColors(
          resizedTile,
          maxTileSlots,
          128,
          0.002,
          2200
        );

        let mappedIndices: number[];
        if (!hasTransparency && quantized.length > 0) {
          resetPaletteFromDesignColors(quantized);
          mappedIndices = quantized.map((_, idx) => idx);
        } else {
          mappedIndices = quantized.map((rgb) => findOrAddColor(rgb, 350, true));
        }

        const tileGrid = new Uint8Array(tileCols * tileRows);
        tileGrid.fill(0);
        const px = resizedTile.data;
        for (let dr = 0; dr < drawRows; dr++) {
          for (let dc = 0; dc < drawCols; dc++) {
            const si = dr * drawCols + dc;
            if (hasTransparency && px[si * 4 + 3] < 128) continue;
            const r = px[si * 4];
            const g = px[si * 4 + 1];
            const b = px[si * 4 + 2];
            let bestIdx = mappedIndices[0] ?? 0;
            let bestDist = Infinity;
            for (let ci = 0; ci < quantized.length; ci++) {
              const d = colorDistSq(r, g, b, quantized[ci][0], quantized[ci][1], quantized[ci][2]);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = mappedIndices[ci];
              }
            }
            tileGrid[(dr + padRows) * tileCols + (dc + padCols)] = bestIdx;
          }
        }

        const staggered = config.fullDesign?.staggered ?? hasTransparency;
        const halfShift = Math.round(tileCols / 2);

        for (let r = 0; r < height; r++) {
          const tileBand = Math.floor(r / tileRows);
          const tr = r % tileRows;
          const colShift = staggered && tileBand % 2 === 1 ? halfShift : 0;
          for (let c = 0; c < width; c++) {
            const tc = (c + colShift) % tileCols;
            indices[r * width + c] = tileGrid[tr * tileCols + tc];
          }
        }
      }
    }
  } else {
    // SIN IMAGEN COMPLETA: color base (pierna + pie opcional) + motivo opcional (rayas, lunares, cuadros)
    if (
      config.customFoot &&
      config.footColor &&
      config.footColor.trim().toLowerCase() !== (config.legColor || '#FFFFFF').trim().toLowerCase()
    ) {
      const footIdx = findOrAddColor(hexToRgb(config.footColor), 200);
      for (let r = legRows; r < height; r++) {
        for (let c = 0; c < width; c++) {
          indices[r * width + c] = footIdx;
        }
      }
    }

    if (pattern.type !== 'none') {
      const legPatHex = resolvePatternColor(config.legColor, pattern.color);
      const patColorIdx = findOrAddColor(hexToRgb(legPatHex), 400);
      const colToRowAspect = (0.69 / width) / (0.42 / Math.max(1, legRows));

      if (pattern.type === 'stripes') {
        // Rayas en parte alta de la pierna ('cuff' = justo debajo del puño), toda la pierna o pierna y pie (NUNCA en el puño)
        const zone = pattern.stripesZone || 'cuff';
        const vStart = zone === 'cuff' ? 5 : 4;
        const vEnd =
          zone === 'cuff'
            ? Math.max(24, Math.round(legRows * 0.23))
            : zone === 'leg'
            ? legRows - 4
            : height - 4;
        const baseCount = Math.max(2, Math.min(6, pattern.stripesCount || 3));
        const count = zone === 'all' ? baseCount * 2 : baseCount;
        const step = (vEnd - vStart) / count;
        const ratio =
          pattern.stripesThickness === 'thin'
            ? 0.28
            : pattern.stripesThickness === 'medium'
            ? 0.45
            : 0.62;
        const bandH = Math.max(2, Math.round(step * ratio));

        for (let i = 0; i < count; i++) {
          const centerR = vStart + step * (i + 0.5);
          const r0 = Math.max(vStart, Math.round(centerR - bandH / 2));
          const r1 = Math.min(vEnd, r0 + bandH);
          for (let r = r0; r < r1; r++) {
            for (let c = 0; c < width; c++) {
              setPixel(c, r, patColorIdx);
            }
          }
        }
      } else if (pattern.type === 'dots') {
        const colsCount =
          pattern.dotsDensity === 'few' ? 8 : pattern.dotsDensity === 'medium' ? 12 : 16;
        const rowsCount =
          pattern.dotsDensity === 'few' ? 10 : pattern.dotsDensity === 'medium' ? 14 : 20;
        const radiusCol =
          pattern.dotsSize === 'small' ? 2.6 : pattern.dotsSize === 'medium' ? 4.0 : 5.5;
        const radiusRow = radiusCol * colToRowAspect;

        for (let r = 0; r < rowsCount; r++) {
          const centerRow = 6 + ((r + 0.5) / rowsCount) * (height - 12);
          const shift = (r % 2) * (0.5 / colsCount);
          for (let c = 0; c < colsCount; c++) {
            const centerCol = ((((c / colsCount + shift) % 1) + 1) % 1) * width;
            if (isInsideExclusion(centerCol, centerRow, radiusCol + 3, radiusRow + 3)) continue;
            const rStart = Math.max(2, Math.floor(centerRow - radiusRow));
            const rEnd = Math.min(height - 3, Math.ceil(centerRow + radiusRow));
            const cStart = Math.floor(centerCol - radiusCol);
            const cEnd = Math.ceil(centerCol + radiusCol);
            for (let py = rStart; py <= rEnd; py++) {
              for (let px = cStart; px <= cEnd; px++) {
                const dx = (px - centerCol) / radiusCol;
                const dy = (py - centerRow) / radiusRow;
                if (dx * dx + dy * dy <= 1) {
                  setPixel(px, py, patColorIdx);
                }
              }
            }
          }
        }
      } else if (pattern.type === 'checks') {
        const cellW = Math.max(5, Math.round(width / 28));
        const cellH = Math.max(8, Math.round(cellW * colToRowAspect));
        const numC = Math.ceil(width / cellW);
        const numR = Math.ceil(height / cellH);
        for (let gr = 0; gr < numR; gr++) {
          for (let gc = 0; gc < numC; gc++) {
            if ((gr + gc) % 2 !== 0) continue;
            const centerC = (gc + 0.5) * cellW;
            const centerR = (gr + 0.5) * cellH;
            if (centerR < 2 || centerR > height - 3) continue;
            if (isInsideExclusion(centerC, centerR, 3, 4)) continue;
            const r0 = Math.max(2, gr * cellH);
            const r1 = Math.min(height - 3, gr * cellH + Math.max(4, Math.round(cellH * 0.78)));
            const c0 = gc * cellW;
            const c1 = gc * cellW + Math.max(3, Math.round(cellW * 0.78));
            for (let py = r0; py < r1; py++) {
              for (let px = c0; px < c1; px++) {
                setPixel(px, py, patColorIdx);
              }
            }
          }
        }
      }
    }
  }

  // 2) Reservar color del parche del logo y texto si están activos (siempre <= maxAllowedInks <= 10)
  let logoBgIdx = -1;
  if (hasLogo && logoBg.type !== 'none') {
    logoBgIdx = findOrAddColor(hexToRgb(logoBg.color), 400);
  }
  let textColorIdx = -1;
  if (hasText) {
    textColorIdx = findOrAddColor(hexToRgb(knittedText.color), 400);
  }

  // 3) Procesar logo opcional del cliente ENCIMA del diseño (cuantización <= maxAllowedInks)
  let logoRect: KnitPixelGrid['logoRect'] = null;
  const logoParts: LogoColorPart[] = [];
  let smallDetailWarning: SmallDetailWarning = {
    hasWarning: false,
    needles: width,
    affectedZones: [],
    thinPixelRatio: 0,
    tinyComponentCount: 0,
  };

  if (hasLogo && logoImg && logoCols > 0 && logoRows > 0) {
    const resized = progressiveResize(logoImg, logoCols, logoRows);
    if (resized) {
      const alphaThreshold = cleanEdges ? 165 : 115;
      const availableSlots = Math.max(1, maxAllowedInks - paletteRgb.length);
      const probeColors = quantizeLogoColors(resized, maxAllowedInks + 2, alphaThreshold);
      if (!hasInitializedFromFullDesign && probeColors.length > availableSlots + 1) {
        colorsReducedByLimit = true;
      }
      const maxLogoSlots = hasInitializedFromFullDesign
        ? Math.min(maxAllowedInks, Math.max(1, availableSlots + 1))
        : Math.min(maxAllowedInks, availableSlots + 1);
      const quantizedColors = quantizeLogoColors(resized, maxLogoSlots, alphaThreshold);
      const overrides = config.logoColorOverrides || {};

      const centroidToPaletteIdx: number[] = [];
      const seenSourceCodes = new Set<string>();

      for (const rgb of quantizedColors) {
        const origTy = findNearestTecnoYarnColor(rgb[0], rgb[1], rgb[2]);
        const overrideHex = overrides[origTy.code];
        const finalTy = overrideHex ? findNearestTecnoYarnByHex(overrideHex) : origTy;
        const pIdx = findOrAddColor([finalTy.r, finalTy.g, finalTy.b], 650);
        centroidToPaletteIdx.push(pIdx);

        if (!seenSourceCodes.has(origTy.code)) {
          seenSourceCodes.add(origTy.code);
          const activeEntry = paletteEntries[pIdx] || finalTy;
          logoParts.push({
            sourceCode: origTy.code,
            currentCode: activeEntry.code,
            name: activeEntry.name,
            hex: activeEntry.hex,
          });
        }
      }

      const rawLogoGrid = new Int16Array(logoCols * logoRows);
      const px = resized.data;

      for (let i = 0; i < logoCols * logoRows; i++) {
        const a = px[i * 4 + 3];
        if (a < alphaThreshold) {
          rawLogoGrid[i] = -1;
          continue;
        }
        const r = px[i * 4];
        const g = px[i * 4 + 1];
        const b = px[i * 4 + 2];

        let bestPaletteIdx = centroidToPaletteIdx[0] ?? 0;
        let bestDist = Infinity;
        for (let j = 0; j < quantizedColors.length; j++) {
          const qc = quantizedColors[j];
          const d = colorDistSq(r, g, b, qc[0], qc[1], qc[2]);
          if (d < bestDist) {
            bestDist = d;
            bestPaletteIdx = centroidToPaletteIdx[j];
          }
        }
        rawLogoGrid[i] = bestPaletteIdx;
      }

      const cleanedLogoGrid = cleanIndexedLogoGrid(rawLogoGrid, logoCols, logoRows, cleanEdges);

      smallDetailWarning = analyzeSmallLogoDetails(
        resized,
        rawLogoGrid,
        cleanedLogoGrid,
        logoCols,
        logoRows,
        width
      );

      const rowStart = Math.max(safeMinRow, Math.round(logoRowCenter - logoRows / 2));

      for (const uc of activeCentersU) {
        const centerCol = Math.round(uc * width);

        if (logoBgIdx >= 0) {
          if (logoBg.type === 'circle') {
            const rad = Math.max(logoCols, logoRows) * 0.62;
            const radSq = rad * rad;
            const r0 = Math.max(safeMinRow, Math.floor(logoRowCenter - rad));
            const r1 = Math.min(safeMaxRow, Math.ceil(logoRowCenter + rad));
            for (let py = r0; py <= r1; py++) {
              for (let pxCol = Math.floor(centerCol - rad); pxCol <= Math.ceil(centerCol + rad); pxCol++) {
                const dx = pxCol - centerCol;
                const dy = py - logoRowCenter;
                if (dx * dx + dy * dy <= radSq) {
                  setPixel(pxCol, py, logoBgIdx);
                }
              }
            }
          } else if (logoBg.type === 'roundedRect') {
            const hw = Math.round(logoCols * 0.62);
            const hh = Math.round(logoRows * 0.64);
            const corner = Math.min(5, Math.floor(Math.min(hw, hh) * 0.35));
            const r0 = Math.max(safeMinRow, logoRowCenter - hh);
            const r1 = Math.min(safeMaxRow, logoRowCenter + hh);
            for (let py = r0; py <= r1; py++) {
              for (let pxCol = centerCol - hw; pxCol <= centerCol + hw; pxCol++) {
                const ax = Math.abs(pxCol - centerCol);
                const ay = Math.abs(py - logoRowCenter);
                if (ax <= hw - corner || ay <= hh - corner) {
                  setPixel(pxCol, py, logoBgIdx);
                } else {
                  const dx = ax - (hw - corner);
                  const dy = ay - (hh - corner);
                  if (dx * dx + dy * dy <= corner * corner) {
                    setPixel(pxCol, py, logoBgIdx);
                  }
                }
              }
            }
          }
        }

        const colStart = Math.round(centerCol - logoCols / 2);
        for (let lr = 0; lr < logoRows; lr++) {
          const targetRow = rowStart + lr;
          if (targetRow < safeMinRow || targetRow > safeMaxRow) continue;
          for (let lc = 0; lc < logoCols; lc++) {
            const val = cleanedLogoGrid[lr * logoCols + lc];
            if (val >= 0) {
              setPixel(colStart + lc, targetRow, val);
            }
          }
        }
      }

      logoRect = {
        colCenter: Math.round((activeCentersU[0] ?? 0) * width),
        rowCenter: logoRowCenter,
        cols: logoCols,
        rows: logoRows,
      };
    }
  }

  // 4) Estampar texto tejido opcional encima (dentro de la pierna)
  if (hasText && textColorIdx >= 0) {
    const charW = 6;
    const textW = Math.min(Math.round(width * 0.44), Math.max(24, cleanText.length * charW + 4));
    const textH = textGridH;
    const off = document.createElement('canvas');
    off.width = textW;
    off.height = textH;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (octx) {
      octx.clearRect(0, 0, textW, textH);
      octx.fillStyle = '#FFFFFF';
      octx.font = '900 10px "Courier New", monospace, sans-serif';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(cleanText, textW / 2, textH / 2 + 0.5, textW - 2);
      const tData = octx.getImageData(0, 0, textW, textH).data;
      const centers = activeCentersU.length > 0 ? activeCentersU : [0.0];
      const rStart = Math.round(textRowCenter - textH / 2);

      for (const uc of centers) {
        const cStart = Math.round(uc * width - textW / 2);
        for (let tr = 0; tr < textH; tr++) {
          const targetRow = rStart + tr;
          if (targetRow < safeMinRow || targetRow > safeMaxRow) continue;
          for (let tc = 0; tc < textW; tc++) {
            if (tData[(tr * textW + tc) * 4 + 3] > 95) {
              setPixel(cStart + tc, targetRow, textColorIdx);
            }
          }
        }
      }
    }
  }

  // 4.5) Límite por vuelta (máx. 6 colores por vuelta)
  // - Diseños creados en el diseñador: ajustar automáticamente los colores menos usados de la vuelta.
  // - Diseños completos de ancho exacto (BMP fábrica): NO modificar ni un píxel; solo analizar y avisar.
  let exceededRows: number[] = [];
  let maxInksInAnyRow = 1;
  let adjustedRowCount = 0;

  if (preservedOriginalPixels) {
    const analysis = analyzeInksPerRow(indices, width, height, MAX_INKS_PER_ROW);
    exceededRows = analysis.exceededRows;
    maxInksInAnyRow = analysis.maxInksInAnyRow;
  } else {
    const enforced = enforceMaxInksPerRow(indices, width, height, paletteRgb, MAX_INKS_PER_ROW);
    adjustedRowCount = enforced.adjustedRowCount;
    maxInksInAnyRow = enforced.maxInksInAnyRow;
  }

  // 5) Compactar paleta y contar píxeles reales por tinta (máx. 10 en diseñador; hasta 256 en BMP intacto)
  const maxCompactEntries = preservedOriginalPixels ? 256 : MAX_MACHINE_INKS;
  const counts = new Uint32Array(paletteRgb.length);
  for (let i = 0; i < indices.length; i++) {
    counts[indices[i]]++;
  }

  const remap = new Int32Array(paletteRgb.length).fill(-1);
  const compactPalette: KnitPaletteEntry[] = [];

  for (let i = 0; i < paletteEntries.length; i++) {
    if (counts[i] === 0 && i !== 0) continue;
    if (compactPalette.length >= maxCompactEntries) break;
    const newIdx = compactPalette.length;
    remap[i] = newIdx;
    const ty = paletteEntries[i];
    compactPalette.push({
      index: newIdx,
      code: ty.code,
      r: ty.r,
      g: ty.g,
      b: ty.b,
      hex: ty.hex,
      name: ty.name,
      pixelCount: counts[i],
    });
  }

  for (let i = 0; i < indices.length; i++) {
    const mapped = remap[indices[i]];
    indices[i] = mapped >= 0 ? mapped : 0;
  }

  const activePaletteCount = Math.max(1, compactPalette.filter((p) => p.pixelCount > 0).length);
  const totalInks = preservedOriginalPixels
    ? activePaletteCount
    : Math.min(MAX_MACHINE_INKS, activePaletteCount);

  return {
    width,
    height,
    legRows,
    footRows,
    sockSize,
    hasFullDesign,
    fullDesignMode,
    indices,
    palette: compactPalette,
    totalInks,
    maxAllowedInks,
    safeZone: {
      minRow: safeMinRow,
      maxRow: safeMaxRow,
    },
    logoRect,
    hasLogo,
    smallDetailWarning,
    logoParts,
    colorsReducedByLimit,
    rowColorLimit: {
      maxPerRow: MAX_INKS_PER_ROW,
      maxInksInAnyRow,
      exceededRows,
      adjustedRowCount,
      preservedOriginalPixels,
    },
  };
}
