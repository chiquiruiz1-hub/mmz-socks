/**
 * Decodificador BMP exacto 1:1 en el navegador.
 * Soporta 32 bits (corrigiendo XRGB con alfa=0 en todo el archivo), 24 bits,
 * 8 bits indexado, 4 bits y 1 bit, tanto bottom-up como top-down.
 */

function countTrailingZeros(mask: number): number {
  if (mask === 0) return 0;
  let n = 0;
  let m = mask >>> 0;
  while ((m & 1) === 0) {
    m >>>= 1;
    n++;
  }
  return n;
}

function extractChannel(val: number, mask: number): number {
  if (!mask) return 0;
  const shift = countTrailingZeros(mask);
  const maxVal = (mask >>> shift) & 0xffffffff;
  if (maxVal === 0) return 0;
  const raw = (val & mask) >>> shift;
  return maxVal === 255 ? raw : Math.round((raw / maxVal) * 255);
}

export function decodeBmpToImageData(buffer: ArrayBuffer): ImageData | null {
  if (buffer.byteLength < 26) return null;
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // Firma 'BM'
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;

  const pixelOffset = view.getUint32(10, true);
  const dibSize = view.getUint32(14, true);
  if (14 + dibSize > buffer.byteLength) return null;

  let width = 0;
  let rawHeight = 0;
  let bpp = 0;
  let compression = 0;
  let clrUsed = 0;
  let paletteEntrySize = 4;

  if (dibSize === 12) {
    // BITMAPCOREHEADER
    width = view.getUint16(18, true);
    rawHeight = view.getUint16(20, true);
    bpp = view.getUint16(24, true);
    paletteEntrySize = 3;
  } else if (dibSize >= 40) {
    width = view.getInt32(18, true);
    rawHeight = view.getInt32(22, true);
    bpp = view.getUint16(28, true);
    compression = view.getUint32(30, true);
    clrUsed = view.getUint32(46, true);
  } else {
    return null;
  }

  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  if (width <= 0 || height <= 0 || width > 10000 || height > 10000) return null;

  // Solo sin compresión (BI_RGB = 0) o BI_BITFIELDS = 3
  if (compression !== 0 && compression !== 3) return null;
  if (![1, 4, 8, 16, 24, 32].includes(bpp)) return null;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
  if (pixelOffset + rowStride * height > buffer.byteLength) {
    // Algunas herramientas omiten el padding de la última fila; comprobar mínimo necesario
    const minLastRowBytes = Math.ceil((bpp * width) / 8);
    if (pixelOffset + rowStride * (height - 1) + minLastRowBytes > buffer.byteLength) {
      return null;
    }
  }

  // Leer paleta para <= 8 bits
  let palette: Uint8Array | null = null;
  if (bpp <= 8) {
    const maxColors = 1 << bpp;
    const count = clrUsed > 0 && clrUsed <= maxColors ? clrUsed : maxColors;
    const paletteStart = 14 + dibSize;
    palette = new Uint8Array(maxColors * 4);
    for (let i = 0; i < count; i++) {
      const pOff = paletteStart + i * paletteEntrySize;
      if (pOff + paletteEntrySize > buffer.byteLength) break;
      palette[i * 4] = bytes[pOff + 2]; // R
      palette[i * 4 + 1] = bytes[pOff + 1]; // G
      palette[i * 4 + 2] = bytes[pOff]; // B
      palette[i * 4 + 3] = 255;
    }
  }

  // Máscaras para BI_BITFIELDS (16/32 bpp)
  let rMask = 0x00ff0000;
  let gMask = 0x0000ff00;
  let bMask = 0x000000ff;
  let aMask = 0xff000000;
  if (compression === 3 && dibSize >= 40) {
    const maskOffset = dibSize >= 52 ? 54 : 14 + dibSize;
    if (maskOffset + 12 <= buffer.byteLength) {
      rMask = view.getUint32(maskOffset, true);
      gMask = view.getUint32(maskOffset + 4, true);
      bMask = view.getUint32(maskOffset + 8, true);
      aMask =
        maskOffset + 16 <= pixelOffset && maskOffset + 16 <= buffer.byteLength
          ? view.getUint32(maskOffset + 12, true)
          : 0;
    }
  } else if (bpp === 16) {
    // 5-5-5 por defecto en BI_RGB 16bpp
    rMask = 0x7c00;
    gMask = 0x03e0;
    bMask = 0x001f;
    aMask = 0;
  }

  let hasNonZeroAlpha = false;

  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    const srcBase = pixelOffset + srcRow * rowStride;
    const dstBase = y * width * 4;

    if (bpp === 32) {
      for (let x = 0; x < width; x++) {
        const off = srcBase + x * 4;
        const dOff = dstBase + x * 4;
        if (compression === 3) {
          const val = view.getUint32(off, true);
          rgba[dOff] = extractChannel(val, rMask);
          rgba[dOff + 1] = extractChannel(val, gMask);
          rgba[dOff + 2] = extractChannel(val, bMask);
          const a = aMask ? extractChannel(val, aMask) : 0;
          rgba[dOff + 3] = a;
          if (a !== 0) hasNonZeroAlpha = true;
        } else {
          rgba[dOff] = bytes[off + 2];
          rgba[dOff + 1] = bytes[off + 1];
          rgba[dOff + 2] = bytes[off];
          const a = bytes[off + 3];
          rgba[dOff + 3] = a;
          if (a !== 0) hasNonZeroAlpha = true;
        }
      }
    } else if (bpp === 24) {
      for (let x = 0; x < width; x++) {
        const off = srcBase + x * 3;
        const dOff = dstBase + x * 4;
        rgba[dOff] = bytes[off + 2];
        rgba[dOff + 1] = bytes[off + 1];
        rgba[dOff + 2] = bytes[off];
        rgba[dOff + 3] = 255;
      }
    } else if (bpp === 16) {
      for (let x = 0; x < width; x++) {
        const val = view.getUint16(srcBase + x * 2, true);
        const dOff = dstBase + x * 4;
        rgba[dOff] = extractChannel(val, rMask);
        rgba[dOff + 1] = extractChannel(val, gMask);
        rgba[dOff + 2] = extractChannel(val, bMask);
        rgba[dOff + 3] = 255;
      }
    } else if (bpp === 8 && palette) {
      for (let x = 0; x < width; x++) {
        const idx = bytes[srcBase + x];
        const pOff = idx * 4;
        const dOff = dstBase + x * 4;
        rgba[dOff] = palette[pOff];
        rgba[dOff + 1] = palette[pOff + 1];
        rgba[dOff + 2] = palette[pOff + 2];
        rgba[dOff + 3] = 255;
      }
    } else if (bpp === 4 && palette) {
      for (let x = 0; x < width; x++) {
        const b = bytes[srcBase + (x >> 1)];
        const idx = (x & 1) === 0 ? (b >> 4) & 0x0f : b & 0x0f;
        const pOff = idx * 4;
        const dOff = dstBase + x * 4;
        rgba[dOff] = palette[pOff];
        rgba[dOff + 1] = palette[pOff + 1];
        rgba[dOff + 2] = palette[pOff + 2];
        rgba[dOff + 3] = 255;
      }
    } else if (bpp === 1 && palette) {
      for (let x = 0; x < width; x++) {
        const b = bytes[srcBase + (x >> 3)];
        const idx = (b >> (7 - (x & 7))) & 1;
        const pOff = idx * 4;
        const dOff = dstBase + x * 4;
        rgba[dOff] = palette[pOff];
        rgba[dOff + 1] = palette[pOff + 1];
        rgba[dOff + 2] = palette[pOff + 2];
        rgba[dOff + 3] = 255;
      }
    }
  }

  // En BMPs 32-bit XRGB de Windows/Photoshop todos los alfa vienen a 0: hacerlos opacos
  if (bpp === 32 && !hasNonZeroAlpha) {
    for (let i = 3; i < rgba.length; i += 4) {
      rgba[i] = 255;
    }
  }

  if (typeof ImageData !== 'undefined') {
    return new ImageData(rgba, width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  return imgData;
}

export function imageDataToPngDataUrl(imgData: ImageData): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = imgData.width;
  canvas.height = imgData.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.putImageData(imgData, 0, 0);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
