// Pure-TypeScript RFC 1951 Deflate / RFC 1950 Zlib / DirectX MSZIP ('xof 0303bzip') decompressor.
// Writing directly into a single contiguous output Uint8Array lets MSZIP 'CK' blocks
// naturally back-reference the 32 KB sliding window from prior 'CK' blocks with zero copies.

const FIXED_LIT_LENS = new Uint8Array(288);
for (let i = 0; i <= 143; i++) FIXED_LIT_LENS[i] = 8;
for (let i = 144; i <= 255; i++) FIXED_LIT_LENS[i] = 9;
for (let i = 256; i <= 279; i++) FIXED_LIT_LENS[i] = 7;
for (let i = 280; i <= 287; i++) FIXED_LIT_LENS[i] = 8;

const FIXED_DIST_LENS = new Uint8Array(32).fill(5);

const CL_ORDER = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);

const LEN_BASE = new Uint16Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
]);
const LEN_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
]);
const DIST_BASE = new Uint16Array([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
]);
const DIST_EXTRA = new Uint8Array([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
]);

interface HuffTable {
  // Fast lookup table indexed by low maxBits bits: entry = (sym << 4) | bitLen
  table: Int32Array;
  maxBits: number;
}

function buildHuffTable(lengths: Uint8Array, numSyms: number): HuffTable {
  let maxBits = 0;
  const blCount = new Int32Array(16);
  for (let i = 0; i < numSyms; i++) {
    const l = lengths[i];
    if (l > 0) {
      blCount[l]++;
      if (l > maxBits) maxBits = l;
    }
  }
  if (maxBits === 0) {
    return { table: new Int32Array(2), maxBits: 1 };
  }
  const nextCode = new Int32Array(16);
  let code = 0;
  for (let bits = 1; bits <= 15; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  const size = 1 << maxBits;
  const table = new Int32Array(size);
  for (let sym = 0; sym < numSyms; sym++) {
    const len = lengths[sym];
    if (len === 0) continue;
    const c = nextCode[len]++;
    // Reverse bits of c (length len)
    let rev = 0;
    for (let b = 0; b < len; b++) {
      rev = (rev << 1) | ((c >> b) & 1);
    }
    const entry = (sym << 4) | len;
    const step = 1 << len;
    for (let idx = rev; idx < size; idx += step) {
      table[idx] = entry;
    }
  }
  return { table, maxBits };
}

const FIXED_LIT_TABLE = buildHuffTable(FIXED_LIT_LENS, 288);
const FIXED_DIST_TABLE = buildHuffTable(FIXED_DIST_LENS, 32);

// Inflates a single raw RFC 1951 stream `src` into `out` starting at `outOffset`
// (back-references may reach earlier bytes in `out`, e.g. >= dictFloor).
export function inflateRawInto(
  src: Uint8Array,
  out: Uint8Array,
  outOffset = 0,
  dictFloor = 0,
): { out: Uint8Array; endOffset: number } {
  let pos = 0;
  let bitBuf = 0;
  let bitCnt = 0;
  let wp = outOffset;

  const ensureCapacity = (need: number) => {
    if (wp + need <= out.length) return;
    let nextLen = Math.max(out.length * 2, wp + need + 4096);
    const grown = new Uint8Array(nextLen);
    grown.set(out.subarray(0, wp));
    out = grown;
  };

  const readBits = (n: number): number => {
    while (bitCnt < n) {
      bitBuf |= (pos < src.length ? src[pos++] : 0) << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return v;
  };

  const decodeSym = (ht: HuffTable): number => {
    while (bitCnt < ht.maxBits) {
      bitBuf |= (pos < src.length ? src[pos++] : 0) << bitCnt;
      bitCnt += 8;
    }
    const entry = ht.table[bitBuf & ((1 << ht.maxBits) - 1)];
    const len = entry & 15;
    if (len === 0) throw new Error("Invalid Huffman code in deflate stream");
    bitBuf >>>= len;
    bitCnt -= len;
    return entry >>> 4;
  };

  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      // Stored block: align to byte boundary
      bitBuf = 0;
      bitCnt = 0;
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4; // skip len + nlen
      ensureCapacity(len);
      out.set(src.subarray(pos, pos + len), wp);
      wp += len;
      pos += len;
    } else if (btype === 1 || btype === 2) {
      let litTable = FIXED_LIT_TABLE;
      let distTable = FIXED_DIST_TABLE;
      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3);
        const clTable = buildHuffTable(clLens, 19);
        const total = hlit + hdist;
        const lens = new Uint8Array(total);
        let i = 0;
        while (i < total) {
          const sym = decodeSym(clTable);
          if (sym < 16) {
            lens[i++] = sym;
          } else if (sym === 16) {
            const rep = readBits(2) + 3;
            const prev = i > 0 ? lens[i - 1] : 0;
            for (let k = 0; k < rep; k++) lens[i++] = prev;
          } else if (sym === 17) {
            const rep = readBits(3) + 3;
            for (let k = 0; k < rep; k++) lens[i++] = 0;
          } else {
            const rep = readBits(7) + 11;
            for (let k = 0; k < rep; k++) lens[i++] = 0;
          }
        }
        litTable = buildHuffTable(lens.subarray(0, hlit), hlit);
        distTable = buildHuffTable(lens.subarray(hlit, total), hdist);
      }

      while (true) {
        const sym = decodeSym(litTable);
        if (sym < 256) {
          if (wp >= out.length) ensureCapacity(1);
          out[wp++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          const length = LEN_BASE[li] + (LEN_EXTRA[li] ? readBits(LEN_EXTRA[li]) : 0);
          const ds = decodeSym(distTable);
          const dist = DIST_BASE[ds] + (DIST_EXTRA[ds] ? readBits(DIST_EXTRA[ds]) : 0);
          ensureCapacity(length);
          let srcIdx = wp - dist;
          if (srcIdx < dictFloor) {
            // Zero-fill any out-of-window prefix (defensive)
            while (srcIdx < dictFloor && length > 0) {
              out[wp++] = 0;
              srcIdx++;
            }
          }
          for (let k = 0; k < length; k++) {
            out[wp++] = out[srcIdx + k];
          }
        }
      }
    } else {
      throw new Error(`Invalid deflate block type ${btype}`);
    }
  }

  return { out, endOffset: wp };
}

export function inflateZlib(src: Uint8Array, expectedSize?: number): Uint8Array {
  if (src.length < 2) throw new Error("Zlib buffer too short");
  const cmf = src[0];
  const flg = src[1];
  if ((cmf & 0x0f) !== 8) throw new Error(`Unsupported zlib compression method ${cmf & 0x0f}`);
  const fdict = (flg >> 5) & 1;
  const headerLen = fdict ? 6 : 2;
  const out = new Uint8Array(expectedSize && expectedSize > 0 ? expectedSize : Math.max(256, src.length * 3));
  const res = inflateRawInto(src.subarray(headerLen, src.length - 4), out, 0, 0);
  return res.endOffset === res.out.length ? res.out : res.out.subarray(0, res.endOffset);
}

// Decompresses DirectX X-file MSZIP ('xof 0303bzip0032' or 'xof 0303tzip0032') into 'xof 0303bin 0032' / 'xof 0303txt 0032'.
export function decompressXofIfNeeded(data: Uint8Array): Uint8Array {
  if (data.length < 20) return data;
  // Check 'xof '
  if (data[0] !== 0x78 || data[1] !== 0x6f || data[2] !== 0x66 || data[3] !== 0x20) return data;
  const fmt0 = data[8], fmt1 = data[9], fmt2 = data[10], fmt3 = data[11];
  const isBzip = fmt0 === 0x62 && fmt1 === 0x7a && fmt2 === 0x69 && fmt3 === 0x70; // 'bzip'
  const isTzip = fmt0 === 0x74 && fmt1 === 0x7a && fmt2 === 0x69 && fmt3 === 0x70; // 'tzip'
  if (!isBzip && !isTzip) return data;

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const totalSize = dv.getUint32(16, true);
  let out: Uint8Array = new Uint8Array(Math.max(totalSize, 64));
  out.set(data.subarray(0, 16), 0);
  if (isBzip) {
    out[8] = 0x62; out[9] = 0x69; out[10] = 0x6e; out[11] = 0x20; // 'bin '
  } else {
    out[8] = 0x74; out[9] = 0x78; out[10] = 0x74; out[11] = 0x20; // 'txt '
  }

  let pos = 20;
  let wp = 16;
  while (pos + 6 <= data.length) {
    const _uncompLen = dv.getUint16(pos, true);
    const compLen = dv.getUint16(pos + 2, true);
    if (data[pos + 4] !== 0x43 || data[pos + 5] !== 0x4b) { // 'CK'
      throw new Error(`Expected MSZIP 'CK' signature at offset ${pos}`);
    }
    const block = data.subarray(pos + 6, pos + 4 + compLen);
    const res = inflateRawInto(block, out, wp, 16);
    out = res.out;
    wp = res.endOffset;
    pos += 4 + compLen;
  }
  return wp === out.length ? out : out.subarray(0, wp);
}
