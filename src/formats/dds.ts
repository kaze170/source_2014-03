// DirectDraw Surface (.dds) decoder supporting DXT1, DXT3, DXT5 (BC1–BC3) and uncompressed RGB/RGBA/L8/A8L8/16-bit formats.

import { decodeTga, type DecodedImage } from "./tga.ts";
export type { DecodedImage };

function unpackRgb565(c: number): [number, number, number] {
  const r = ((c >> 11) & 0x1f) * 255 / 31;
  const g = ((c >> 5) & 0x3f) * 255 / 63;
  const b = (c & 0x1f) * 255 / 31;
  return [Math.round(r), Math.round(g), Math.round(b)];
}

export function decodeDds(buf: Uint8Array): DecodedImage {
  if (buf.byteLength < 128) throw new Error("DDS buffer too small");
  if (buf[0] !== 0x44 || buf[1] !== 0x44 || buf[2] !== 0x53 || buf[3] !== 0x20) {
    throw new Error("Invalid DDS magic");
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const height = dv.getUint32(12, true);
  const width = dv.getUint32(16, true);
  const pfFlags = dv.getUint32(80, true);
  const fourCC = String.fromCharCode(buf[84], buf[85], buf[86], buf[87]);
  const rgbBitCount = dv.getUint32(88, true);
  const rMask = dv.getUint32(92, true);
  const gMask = dv.getUint32(96, true);
  const bMask = dv.getUint32(100, true);
  const aMask = dv.getUint32(104, true);

  let pos = 128;
  if ((pfFlags & 0x4) !== 0 && fourCC === "DX10") pos += 20;

  const out = new Uint8Array(width * height * 4);
  let hasAlpha = false;

  if ((pfFlags & 0x4) !== 0 && (fourCC === "DXT1" || fourCC === "DXT3" || fourCC === "DXT5")) {
    const bxCount = Math.max(1, Math.ceil(width / 4));
    const byCount = Math.max(1, Math.ceil(height / 4));
    const colors = [
      [0, 0, 0, 255],
      [0, 0, 0, 255],
      [0, 0, 0, 255],
      [0, 0, 0, 255],
    ];
    const alphas = new Uint8Array(8);

    for (let by = 0; by < byCount; by++) {
      for (let bx = 0; bx < bxCount; bx++) {
        let alphaBlockPos = pos;
        if (fourCC === "DXT3" || fourCC === "DXT5") pos += 8;

        const c0 = dv.getUint16(pos, true);
        const c1 = dv.getUint16(pos + 2, true);
        const bits = dv.getUint32(pos + 4, true);
        pos += 8;

        const [r0, g0, b0] = unpackRgb565(c0);
        const [r1, g1, b1] = unpackRgb565(c1);
        colors[0][0] = r0; colors[0][1] = g0; colors[0][2] = b0; colors[0][3] = 255;
        colors[1][0] = r1; colors[1][1] = g1; colors[1][2] = b1; colors[1][3] = 255;

        if (fourCC !== "DXT1" || c0 > c1) {
          colors[2][0] = Math.round((2 * r0 + r1) / 3);
          colors[2][1] = Math.round((2 * g0 + g1) / 3);
          colors[2][2] = Math.round((2 * b0 + b1) / 3);
          colors[2][3] = 255;
          colors[3][0] = Math.round((r0 + 2 * r1) / 3);
          colors[3][1] = Math.round((g0 + 2 * g1) / 3);
          colors[3][2] = Math.round((b0 + 2 * b1) / 3);
          colors[3][3] = 255;
        } else {
          colors[2][0] = (r0 + r1) >> 1;
          colors[2][1] = (g0 + g1) >> 1;
          colors[2][2] = (b0 + b1) >> 1;
          colors[2][3] = 255;
          colors[3][0] = 0; colors[3][1] = 0; colors[3][2] = 0; colors[3][3] = 0;
        }

        if (fourCC === "DXT5") {
          const a0 = buf[alphaBlockPos];
          const a1 = buf[alphaBlockPos + 1];
          alphas[0] = a0; alphas[1] = a1;
          if (a0 > a1) {
            for (let i = 1; i <= 6; i++) alphas[i + 1] = Math.round(((7 - i) * a0 + i * a1) / 7);
          } else {
            for (let i = 1; i <= 4; i++) alphas[i + 1] = Math.round(((5 - i) * a0 + i * a1) / 5);
            alphas[6] = 0;
            alphas[7] = 255;
          }
        }

        for (let py = 0; py < 4; py++) {
          const y = by * 4 + py;
          if (y >= height) continue;
          for (let px = 0; px < 4; px++) {
            const x = bx * 4 + px;
            if (x >= width) continue;
            const pIdx = py * 4 + px;
            const ci = (bits >>> (pIdx * 2)) & 3;
            let a = colors[ci][3];
            if (fourCC === "DXT3") {
              const ab = buf[alphaBlockPos + (pIdx >> 1)];
              const nib = (pIdx & 1) ? (ab >> 4) : (ab & 0x0f);
              a = nib * 17;
            } else if (fourCC === "DXT5") {
              const bitOffset = pIdx * 3;
              const byteIdx = alphaBlockPos + 2 + (bitOffset >> 3);
              const shift = bitOffset & 7;
              let aIdx = (buf[byteIdx] >>> shift) & 7;
              if (shift > 5) aIdx |= (buf[byteIdx + 1] << (8 - shift)) & 7;
              a = alphas[aIdx];
            }
            if (a < 250) hasAlpha = true;
            const di = (y * width + x) * 4;
            out[di] = colors[ci][0];
            out[di + 1] = colors[ci][1];
            out[di + 2] = colors[ci][2];
            out[di + 3] = a;
          }
        }
      }
    }
  } else {
    // Uncompressed DDS (32/24/16/8-bit)
    const bpp = Math.max(1, Math.ceil((rgbBitCount || 32) / 8));
    const shiftAndScale = (val: number, mask: number): number => {
      if (mask === 0) return 255;
      let s = 0;
      let m = mask >>> 0;
      while ((m & 1) === 0 && s < 32) { m >>>= 1; s++; }
      const v = (val >>> s) & m;
      return Math.round((v * 255) / m);
    };
    const hasAlphaChannel = (pfFlags & 0x1) !== 0 && aMask !== 0;
    const isLuminance = (pfFlags & 0x20000) !== 0;

    for (let i = 0; i < width * height && pos + bpp <= buf.length; i++) {
      let val = 0;
      for (let b = 0; b < bpp; b++) val |= buf[pos + b] << (b * 8);
      pos += bpp;
      const di = i * 4;
      if (isLuminance) {
        const l = shiftAndScale(val >>> 0, rMask || 0xff);
        const a = hasAlphaChannel ? shiftAndScale(val >>> 0, aMask) : 255;
        out[di] = l; out[di + 1] = l; out[di + 2] = l; out[di + 3] = a;
        if (a < 250) hasAlpha = true;
      } else {
        const r = shiftAndScale(val >>> 0, rMask || 0x00ff0000);
        const g = shiftAndScale(val >>> 0, gMask || 0x0000ff00);
        const b = shiftAndScale(val >>> 0, bMask || 0x000000ff);
        const a = hasAlphaChannel ? shiftAndScale(val >>> 0, aMask) : 255;
        out[di] = r; out[di + 1] = g; out[di + 2] = b; out[di + 3] = a;
        if (a < 250) hasAlpha = true;
      }
    }
  }

  return { width, height, data: out, hasAlpha };
}

export function decodeTextureByName(name: string, bytes: Uint8Array): DecodedImage {
  const lower = name.toLowerCase();
  if (bytes.length >= 4 && bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20) {
    return decodeDds(bytes);
  }
  if (lower.endsWith(".dds")) return decodeDds(bytes);
  return decodeTga(bytes);
}
