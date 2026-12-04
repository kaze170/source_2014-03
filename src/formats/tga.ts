// Full Truevision TGA decoder (types 1, 2, 3, 9, 10, 11; 8/16/24/32-bit; bottom-up & top-down origins).

export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8Array; // RGBA8, top-left origin
  hasAlpha: boolean;
}

export function decodeTga(buf: Uint8Array): DecodedImage {
  if (buf.byteLength < 18) throw new Error("TGA buffer too small");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const idLen = buf[0];
  const colorMapType = buf[1];
  const imageType = buf[2];
  const cmFirst = dv.getUint16(3, true);
  const cmLen = dv.getUint16(5, true);
  const cmBits = buf[7];
  const width = dv.getUint16(12, true);
  const height = dv.getUint16(14, true);
  const bpp = buf[16];
  const desc = buf[17];
  const topOrigin = (desc & 0x20) !== 0;
  const rightOrigin = (desc & 0x10) !== 0;

  if (width <= 0 || height <= 0) throw new Error(`Invalid TGA dimensions ${width}x${height}`);

  let pos = 18 + idLen;
  let palette: Uint8Array | null = null;
  if (colorMapType === 1 && cmLen > 0) {
    const entryBytes = Math.ceil(cmBits / 8);
    palette = new Uint8Array((cmFirst + cmLen) * 4);
    for (let i = 0; i < cmLen; i++) {
      const pi = (cmFirst + i) * 4;
      if (entryBytes === 4) {
        palette[pi + 2] = buf[pos];
        palette[pi + 1] = buf[pos + 1];
        palette[pi + 0] = buf[pos + 2];
        palette[pi + 3] = buf[pos + 3];
      } else if (entryBytes === 3) {
        palette[pi + 2] = buf[pos];
        palette[pi + 1] = buf[pos + 1];
        palette[pi + 0] = buf[pos + 2];
        palette[pi + 3] = 255;
      } else if (entryBytes === 2) {
        const v = buf[pos] | (buf[pos + 1] << 8);
        palette[pi + 0] = ((v >> 10) & 31) * 255 / 31;
        palette[pi + 1] = ((v >> 5) & 31) * 255 / 31;
        palette[pi + 2] = (v & 31) * 255 / 31;
        palette[pi + 3] = v & 0x8000 ? 255 : 255;
      }
      pos += entryBytes;
    }
  }

  const pixelCount = width * height;
  const raw = new Uint8Array(pixelCount * 4);
  const bytesPerPixel = Math.ceil(bpp / 8);
  const isRle = imageType >= 9 && imageType <= 11;

  const readPixelInto = (dstOff: number) => {
    if ((imageType === 1 || imageType === 9) && palette) {
      const idx = bytesPerPixel === 2 ? (buf[pos] | (buf[pos + 1] << 8)) : buf[pos];
      pos += bytesPerPixel;
      const pi = idx * 4;
      raw[dstOff] = palette[pi];
      raw[dstOff + 1] = palette[pi + 1];
      raw[dstOff + 2] = palette[pi + 2];
      raw[dstOff + 3] = palette[pi + 3];
    } else if (imageType === 3 || imageType === 11) {
      const g = buf[pos++];
      const a = bytesPerPixel === 2 ? buf[pos++] : 255;
      raw[dstOff] = g;
      raw[dstOff + 1] = g;
      raw[dstOff + 2] = g;
      raw[dstOff + 3] = a;
    } else if (bytesPerPixel === 4) {
      raw[dstOff + 2] = buf[pos];
      raw[dstOff + 1] = buf[pos + 1];
      raw[dstOff + 0] = buf[pos + 2];
      raw[dstOff + 3] = buf[pos + 3];
      pos += 4;
    } else if (bytesPerPixel === 3) {
      raw[dstOff + 2] = buf[pos];
      raw[dstOff + 1] = buf[pos + 1];
      raw[dstOff + 0] = buf[pos + 2];
      raw[dstOff + 3] = 255;
      pos += 3;
    } else if (bytesPerPixel === 2) {
      const v = buf[pos] | (buf[pos + 1] << 8);
      pos += 2;
      raw[dstOff + 0] = Math.round(((v >> 10) & 31) * (255 / 31));
      raw[dstOff + 1] = Math.round(((v >> 5) & 31) * (255 / 31));
      raw[dstOff + 2] = Math.round((v & 31) * (255 / 31));
      const alphaBits = desc & 0x0f;
      raw[dstOff + 3] = alphaBits > 0 ? (v & 0x8000 ? 255 : 0) : 255;
    } else {
      const g = buf[pos++];
      raw[dstOff] = g; raw[dstOff + 1] = g; raw[dstOff + 2] = g; raw[dstOff + 3] = 255;
    }
  };

  if (!isRle) {
    for (let i = 0; i < pixelCount; i++) readPixelInto(i * 4);
  } else {
    let i = 0;
    while (i < pixelCount && pos < buf.length) {
      const hdr = buf[pos++];
      const count = (hdr & 0x7f) + 1;
      if (hdr & 0x80) {
        readPixelInto(i * 4);
        const r = raw[i * 4], g = raw[i * 4 + 1], b = raw[i * 4 + 2], a = raw[i * 4 + 3];
        i++;
        for (let k = 1; k < count && i < pixelCount; k++, i++) {
          const o = i * 4;
          raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
        }
      } else {
        for (let k = 0; k < count && i < pixelCount; k++, i++) {
          readPixelInto(i * 4);
        }
      }
    }
  }

  // Normalize to top-left origin
  let out = raw;
  if (!topOrigin || rightOrigin) {
    out = new Uint8Array(pixelCount * 4);
    for (let y = 0; y < height; y++) {
      const sy = topOrigin ? y : height - 1 - y;
      for (let x = 0; x < width; x++) {
        const sx = rightOrigin ? width - 1 - x : x;
        const si = (sy * width + sx) * 4;
        const di = (y * width + x) * 4;
        out[di] = raw[si];
        out[di + 1] = raw[si + 1];
        out[di + 2] = raw[si + 2];
        out[di + 3] = raw[si + 3];
      }
    }
  }

  let hasAlpha = false;
  if (bytesPerPixel === 4 || (bytesPerPixel === 2 && (desc & 0x0f) > 0)) {
    // Note: some 32-bit TGAs in DirectX assets store all-zero alpha channel when meant to be opaque!
    let anyNonZeroAlpha = false;
    let anySemi = false;
    for (let i = 3; i < out.length; i += 4) {
      const a = out[i];
      if (a > 0) anyNonZeroAlpha = true;
      if (a < 250) anySemi = true;
    }
    if (!anyNonZeroAlpha) {
      for (let i = 3; i < out.length; i += 4) out[i] = 255;
      hasAlpha = false;
    } else {
      hasAlpha = anySemi;
    }
  }

  return { width, height, data: out, hasAlpha };
}
