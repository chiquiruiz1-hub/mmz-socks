import { decodeBmpToImageData, imageDataToPngDataUrl } from './bmpImport';
import { SockSize } from '../types/sock';

const MAX_LOGO_FILE_BYTES = 50 * 1024 * 1024;
const MAX_NORMALIZED_DIMENSION = 1000;

const UNSUPPORTED_MSG =
  'Este tipo de archivo no sirve aquí. Sube una imagen en formato PNG, JPG, BMP, WebP o SVG.';
const CORRUPT_IMAGE_MSG =
  'No se ha podido leer esta imagen. Puede estar dañada o no ser una imagen válida. Prueba guardándola como PNG o JPG.';
const DECODE_ERROR_MSG =
  'No se ha podido abrir esta imagen. Puede estar dañada o tener un formato incompatible. Prueba guardándola como PNG o JPG.';

const ACCEPTED_MIME_TYPES = new Set([
  'image/png',
  'image/x-png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/bmp',
  'image/x-ms-bmp',
  'image/x-windows-bmp',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

const ACCEPTED_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'bmp',
  'webp',
  'gif',
  'svg',
]);

const CLEARLY_UNSUPPORTED_EXTENSIONS = new Set([
  'pdf',
  'ai',
  'eps',
  'psd',
  'heic',
  'heif',
  'tif',
  'tiff',
  'doc',
  'docx',
  'txt',
  'zip',
]);

export type LogoUploadResult =
  | { ok: true; dataUrl: string; fileName: string; width: number; height: number }
  | { ok: false; error: string };

export type FullDesignUploadResult =
  | {
      ok: true;
      dataUrl: string;
      fileName: string;
      width: number;
      height: number;
      isExactNeedleWidth: boolean;
      recommendedMode: 'full' | 'repeat';
      recommendedSize: SockSize;
    }
  | { ok: false; error: string };

type DetectedFormat = 'png' | 'jpeg' | 'bmp' | 'gif' | 'webp' | 'svg' | 'unknown';

export function sanitizeSvgMarkup(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function getFileExtension(name: string): string {
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx < 0 || dotIdx === name.length - 1) return '';
  return name.slice(dotIdx + 1).trim().toLowerCase();
}

function detectMagicFormat(bytes: Uint8Array): DetectedFormat {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'jpeg';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }

  try {
    const headText = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes)
      .trimStart()
      .toLowerCase();
    if (
      headText.startsWith('<svg') ||
      (headText.startsWith('<?xml') && headText.includes('<svg')) ||
      headText.includes('<svg')
    ) {
      return 'svg';
    }
  } catch {
    // Ignore decode failure
  }

  return 'unknown';
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if ((img.naturalWidth || 0) > 0 && (img.naturalHeight || 0) > 0) {
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function ensureSvgDimensions(svgMarkup: string): string {
  const svgTagMatch = svgMarkup.match(/<svg\b([^>]*)>/i);
  if (!svgTagMatch) return svgMarkup;

  const attrs = svgTagMatch[1];
  const hasWidth = /\bwidth\s*=\s*["'][^"']+["']/i.test(attrs);
  const hasHeight = /\bheight\s*=\s*["'][^"']+["']/i.test(attrs);
  if (hasWidth && hasHeight) return svgMarkup;

  const viewBoxMatch = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  if (!viewBoxMatch) return svgMarkup;

  const parts = viewBoxMatch[1]
    .trim()
    .split(/[\s,]+/)
    .map((n) => parseFloat(n));
  if (parts.length !== 4 || !(parts[2] > 0) || !(parts[3] > 0)) return svgMarkup;

  const vbW = parts[2];
  const vbH = parts[3];
  const scale = 600 / Math.max(vbW, vbH);
  const targetW = Math.max(1, Math.round(vbW * scale));
  const targetH = Math.max(1, Math.round(vbH * scale));

  const extraAttrs = `${hasWidth ? '' : ` width="${targetW}"`}${
    hasHeight ? '' : ` height="${targetH}"`
  }`;
  return svgMarkup.replace(/<svg\b([^>]*)>/i, `<svg$1${extraAttrs}>`);
}

function downscaleLoadedImage(
  img: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxDim = MAX_NORMALIZED_DIMENSION
): { dataUrl: string; width: number; height: number } | null {
  if (!srcW || !srcH) return null;

  const ratio = Math.min(1, maxDim / srcW, maxDim / srcH);
  const targetW = Math.max(1, Math.round(srcW * ratio));
  const targetH = Math.max(1, Math.round(srcH * ratio));

  let curCanvas: HTMLCanvasElement | null = null;
  let curW = srcW;
  let curH = srcH;

  if (srcW > targetW * 2 || srcH > targetH * 2) {
    // Paso inicial acotado para imágenes enormes de escritorio
    const maxStart = Math.max(targetW * 4, targetH * 4, 2000);
    if (curW > maxStart || curH > maxStart) {
      const startRatio = Math.min(maxStart / curW, maxStart / curH);
      curW = Math.max(targetW, Math.round(curW * startRatio));
      curH = Math.max(targetH, Math.round(curH * startRatio));
    }

    const firstCanvas = document.createElement('canvas');
    firstCanvas.width = curW;
    firstCanvas.height = curH;
    const firstCtx = firstCanvas.getContext('2d');
    if (!firstCtx) return null;
    firstCtx.imageSmoothingEnabled = true;
    firstCtx.imageSmoothingQuality = 'high';
    firstCtx.drawImage(img, 0, 0, curW, curH);
    curCanvas = firstCanvas;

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
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  outCtx.imageSmoothingEnabled = targetW !== srcW || targetH !== srcH;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.clearRect(0, 0, targetW, targetH);

  if (curCanvas) {
    outCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, targetW, targetH);
  } else {
    outCtx.drawImage(img, 0, 0, targetW, targetH);
  }

  try {
    return {
      dataUrl: outCanvas.toDataURL('image/png'),
      width: targetW,
      height: targetH,
    };
  } catch {
    return null;
  }
}

export async function processUploadedLogoFile(file: File): Promise<LogoUploadResult> {
  if (!file || file.size === 0) {
    return { ok: false, error: 'El archivo está vacío. Elige otra imagen.' };
  }

  if (file.size > MAX_LOGO_FILE_BYTES) {
    return {
      ok: false,
      error: 'La imagen pesa demasiado (máximo 50 MB). Prueba con un archivo más ligero.',
    };
  }

  const ext = getFileExtension(file.name);
  if (CLEARLY_UNSUPPORTED_EXTENSIONS.has(ext)) {
    return { ok: false, error: UNSUPPORTED_MSG };
  }

  const mime = (file.type || '').trim().toLowerCase();
  const headerSlice = await file.slice(0, 64).arrayBuffer();
  const magic = detectMagicFormat(new Uint8Array(headerSlice));

  const hasAcceptedMime = ACCEPTED_MIME_TYPES.has(mime);
  const hasAcceptedExt = ACCEPTED_EXTENSIONS.has(ext);

  if (!hasAcceptedMime && !hasAcceptedExt && magic === 'unknown') {
    return { ok: false, error: UNSUPPORTED_MSG };
  }

  if (magic === 'unknown') {
    return { ok: false, error: CORRUPT_IMAGE_MSG };
  }

  const isSvg = magic === 'svg' || mime === 'image/svg+xml' || ext === 'svg';

  if (isSvg) {
    try {
      const rawText = await file.text();
      if (!/<svg\b/i.test(rawText)) {
        return { ok: false, error: CORRUPT_IMAGE_MSG };
      }
      const cleanSvg = ensureSvgDimensions(sanitizeSvgMarkup(rawText));
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
      const loaded = await loadImage(svgDataUrl);
      if (!loaded) {
        return { ok: false, error: CORRUPT_IMAGE_MSG };
      }
      return {
        ok: true,
        dataUrl: svgDataUrl,
        fileName: file.name,
        width: loaded.naturalWidth || 600,
        height: loaded.naturalHeight || 600,
      };
    } catch {
      return { ok: false, error: CORRUPT_IMAGE_MSG };
    }
  }

  // Para BMP, usar decodificador propio exacto 1:1 (soporta 8/24/32-bit y XRGB con alpha=0)
  if (magic === 'bmp') {
    try {
      const buf = await file.arrayBuffer();
      const decoded = decodeBmpToImageData(buf);
      if (decoded) {
        if (decoded.width <= MAX_NORMALIZED_DIMENSION && decoded.height <= MAX_NORMALIZED_DIMENSION) {
          const exactUrl = imageDataToPngDataUrl(decoded);
          if (exactUrl) {
            return {
              ok: true,
              dataUrl: exactUrl,
              fileName: file.name,
              width: decoded.width,
              height: decoded.height,
            };
          }
        } else {
          const srcCanvas = document.createElement('canvas');
          srcCanvas.width = decoded.width;
          srcCanvas.height = decoded.height;
          const sctx = srcCanvas.getContext('2d');
          if (sctx) {
            sctx.putImageData(decoded, 0, 0);
            const scaled = downscaleLoadedImage(
              srcCanvas,
              decoded.width,
              decoded.height,
              MAX_NORMALIZED_DIMENSION
            );
            if (scaled) {
              return {
                ok: true,
                dataUrl: scaled.dataUrl,
                fileName: file.name,
                width: scaled.width,
                height: scaled.height,
              };
            }
          }
        }
      }
    } catch {
      // Fallback a decodificador nativo si fallara
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const loaded = await loadImage(objectUrl);
    if (!loaded) {
      return { ok: false, error: DECODE_ERROR_MSG };
    }
    const normalized = downscaleLoadedImage(
      loaded,
      loaded.naturalWidth || loaded.width,
      loaded.naturalHeight || loaded.height,
      MAX_NORMALIZED_DIMENSION
    );
    if (!normalized) {
      return { ok: false, error: DECODE_ERROR_MSG };
    }
    return {
      ok: true,
      dataUrl: normalized.dataUrl,
      fileName: file.name,
      width: normalized.width,
      height: normalized.height,
    };
  } catch {
    return { ok: false, error: DECODE_ERROR_MSG };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function processFullDesignFile(file: File): Promise<FullDesignUploadResult> {
  const res = await processUploadedLogoFile(file);
  if (!res.ok) return res;

  const isExactNeedleWidth = res.width === 168 || res.width === 200;
  const recommendedMode: 'full' | 'repeat' =
    (isExactNeedleWidth && res.height >= 240) || res.height / Math.max(1, res.width) >= 1.8
      ? 'full'
      : 'repeat';
  const recommendedSize: SockSize = res.height <= 420 ? '36-40' : '41-45';

  return {
    ...res,
    isExactNeedleWidth,
    recommendedMode,
    recommendedSize,
  };
}
