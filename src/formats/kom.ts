// KOG GC TEAM MASSFILE V.0.3. (.kom) Reader, Writer, XORCRCDecrypt, and VirtualFileSystem.
// Empirically verified against Els_HK_2014-03-13 KOM archives & KTDXLIB/KGCMassFileManager.cpp.

import { inflateZlib } from "./inflate.ts";

export interface KomMemberEntry {
  name: string;
  size: number;
  compressedSize: number;
  offset: number;
  algorithm: number;
  checksum: string;
  fileTime: string;
}

// ---- Exact CRC-32 + XORCRCDecrypt from KTDXLIB/CRC_32.h & KTDXCommonFunc.h ----

function reflectBits(ref: number, ch: number): number {
  let value = 0;
  for (let i = 1; i <= ch; i++) {
    if (ref & 1) value = (value | (1 << (ch - i))) >>> 0;
    ref >>>= 1;
  }
  return value >>> 0;
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  const poly = 0x04c11db7;
  for (let i = 0; i <= 0xff; i++) {
    let t = (reflectBits(i, 8) << 24) >>> 0;
    for (let j = 0; j < 8; j++) {
      t = (((t << 1) >>> 0) ^ ((t & 0x80000000) !== 0 ? poly : 0)) >>> 0;
    }
    tbl[i] = reflectBits(t, 32);
  }
  return tbl;
})();

const XOR_KEYS_RAW = [0xcc3d4ffb, 0x593cdeaf, 0xcf4235de, 0xde34bd78, 0x52b34a75];
const XOR_KEY49 = 0x38d2dfa4;

const XOR_KEY1 = (() => {
  const buf = new Uint8Array(20);
  const dv = new DataView(buf.buffer);
  for (let i = 0; i < 5; i++) {
    dv.setUint32(i * 4, (XOR_KEYS_RAW[i] ^ XOR_KEY49) >>> 0, true);
  }
  return buf;
})();

export function xorCrcDecrypt(encrypted: Uint8Array, filename: string): Uint8Array {
  const n = encrypted.length;
  const out = new Uint8Array(encrypted);
  if (n === 0 || !filename) return out;

  const lower = filename.toLowerCase();
  const prefix: number[] = [];
  const flen = Math.min(260, lower.length);
  for (let i = 0; i < flen; i++) {
    const u = lower.charCodeAt(i);
    prefix.push(u & 0xff);
    if ((u >>> 8) !== 0) prefix.push((u >>> 8) & 0xff);
  }
  let fsz = n >>> 0;
  for (let i = 0; i < 4 && fsz !== 0; i++) {
    prefix.push(fsz & 0xff);
    fsz >>>= 8;
  }

  let crc = 0xffffffff;
  let xi = 0;
  for (let i = 0; i < prefix.length; i++) {
    crc = ((crc >>> 8) ^ CRC_TABLE[(crc & 0xff) ^ prefix[i] ^ XOR_KEY1[xi]]) >>> 0;
    xi = (xi + 1) % 20;
  }

  const bi = prefix.length % 20;
  const xorKey = new Uint8Array(20);
  xorKey.set(XOR_KEY1.subarray(bi), 0);
  xorKey.set(XOR_KEY1.subarray(0, bi), 20 - bi);

  xi = 0;
  for (let i = 0; i < n; i++) {
    const comp = (crc & 0xff) ^ xorKey[xi];
    const stored = out[i] ^ 0xff ^ comp;
    const ulEnc = CRC_TABLE[stored];
    out[i] = (ulEnc & 0xff) ^ comp;
    crc = ((crc >>> 8) ^ ((ulEnc & 0xffffff00) | stored)) >>> 0;
    xi = (xi + 1) % 20;
  }
  return out;
}

// ---- KOM v0.3 Archive Reader ----

export class KomArchive {
  readonly buffer: Uint8Array;
  readonly entries: KomMemberEntry[] = [];
  private byLowerName = new Map<string, KomMemberEntry>();

  constructor(buffer: Uint8Array) {
    this.buffer = buffer;
    if (buffer.byteLength < 72) throw new Error("Invalid KOM archive: smaller than 72-byte v0.3 header");
    const magic = new TextDecoder("ascii").decode(buffer.subarray(0, 27));
    if (!magic.startsWith("KOG GC TEAM MASSFILE V.0.3.")) {
      throw new Error(`Unsupported KOM magic: ${magic}`);
    }
    const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const _totalFiles = dv.getUint32(52, true);
    const _compressed = dv.getUint32(56, true);
    const headerSize = dv.getUint32(68, true);
    const dataStart = 72 + headerSize;
    let xmlBytes = buffer.subarray(72, dataStart);
    let xmlEnd = xmlBytes.length;
    while (xmlEnd > 0 && xmlBytes[xmlEnd - 1] === 0) xmlEnd--;
    const xmlStr = new TextDecoder("utf-8").decode(xmlBytes.subarray(0, xmlEnd));

    // Fast attribute regex parser for <File Name="..." Size="..." CompressedSize="..." .../>
    const fileTagRe = /<File\s+([^>]+?)\/>/g;
    const attrRe = /(\w+)="([^"]*)"/g;
    let runningOffset = dataStart;
    let m: RegExpExecArray | null;
    while ((m = fileTagRe.exec(xmlStr)) !== null) {
      const attrs: Record<string, string> = {};
      let am: RegExpExecArray | null;
      attrRe.lastIndex = 0;
      while ((am = attrRe.exec(m[1])) !== null) {
        attrs[am[1]] = am[2];
      }
      const size = Number(attrs.Size ?? "0");
      const compressedSize = Number(attrs.CompressedSize ?? "0");
      const entry: KomMemberEntry = {
        name: attrs.Name ?? "",
        size,
        compressedSize,
        offset: runningOffset,
        algorithm: Number(attrs.Algorithm ?? "0"),
        checksum: attrs.Checksum ?? "00000000",
        fileTime: attrs.FileTime ?? "00000000",
      };
      runningOffset += compressedSize;
      this.entries.push(entry);
      this.byLowerName.set(entry.name.toLowerCase(), entry);
    }
  }

  has(name: string): boolean {
    return this.byLowerName.has(name.toLowerCase());
  }

  getEntry(name: string): KomMemberEntry | undefined {
    return this.byLowerName.get(name.toLowerCase());
  }

  extractRawCompressed(name: string): Uint8Array | undefined {
    const e = this.getEntry(name);
    if (!e) return undefined;
    return this.buffer.subarray(e.offset, e.offset + e.compressedSize);
  }

  extract(name: string): Uint8Array | undefined {
    const e = this.getEntry(name);
    if (!e) return undefined;
    let slice = this.buffer.subarray(e.offset, e.offset + e.compressedSize);
    if (e.algorithm === 2) {
      slice = xorCrcDecrypt(slice, e.name);
    }
    if (e.compressedSize === e.size && (slice.length < 2 || (slice[0] & 0x0f) !== 8)) {
      return new Uint8Array(slice);
    }
    return inflateZlib(slice, e.size);
  }
}

// ---- KOM v0.3 Writer (used by tools/extract.ts to pack genuine KOM v0.3 archives) ----

export interface RawKomPackItem {
  name: string;
  size: number;
  compressedData: Uint8Array;
  algorithm?: number;
  checksum?: string;
  fileTime?: string;
}

function adler32(data: Uint8Array): number {
  let a = 1, b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

export function packKomV3(items: RawKomPackItem[]): Uint8Array {
  let xml = `<?xml version="1.0"?><Files>`;
  let totalDataBytes = 0;
  for (const it of items) {
    const csz = it.compressedData.byteLength;
    const alg = it.algorithm ?? 0;
    const chk = it.checksum ?? "00000000";
    const ft = it.fileTime ?? "53210000";
    xml += `<File Name="${it.name}" Size="${it.size}" CompressedSize="${csz}" Checksum="${chk}" FileTime="${ft}" Algorithm="${alg}" />`;
    totalDataBytes += csz;
  }
  xml += `</Files>`;
  const xmlBytes = new TextEncoder().encode(xml);
  const headerSize = xmlBytes.byteLength;

  const out = new Uint8Array(72 + headerSize + totalDataBytes);
  const magic = new TextEncoder().encode("KOG GC TEAM MASSFILE V.0.3.");
  out.set(magic, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(52, items.length, true); // iTotalFileNo
  dv.setUint32(56, 1, true);            // bCompressed = 1
  dv.setUint32(60, 0x53210000, true);   // filetime
  dv.setUint32(64, adler32(xmlBytes), true); // adler32 of XML header
  dv.setUint32(68, headerSize, true);   // headersize
  out.set(xmlBytes, 72);

  let wp = 72 + headerSize;
  for (const it of items) {
    out.set(it.compressedData, wp);
    wp += it.compressedData.byteLength;
  }
  return out;
}

// ---- VirtualFileSystem across multiple mounted KOMs ----

export class VirtualFileSystem {
  private archives: KomArchive[] = [];
  private index = new Map<string, KomArchive>();
  private decodedCache = new Map<string, Uint8Array>();

  mount(kom: KomArchive) {
    this.archives.push(kom);
    for (const e of kom.entries) {
      this.index.set(e.name.toLowerCase(), kom);
    }
  }

  async mountUrl(url: string, onProgress?: (loaded: number, total: number) => void): Promise<KomArchive> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch KOM ${url}: HTTP ${resp.status}`);
    const total = Number(resp.headers.get("content-length") ?? "0");
    if (!resp.body || !onProgress || total === 0) {
      const ab = await resp.arrayBuffer();
      const kom = new KomArchive(new Uint8Array(ab));
      this.mount(kom);
      return kom;
    }
    const reader = resp.body.getReader();
    const out = new Uint8Array(total);
    let received = 0;
    let chunks: Uint8Array[] | null = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        if (!chunks && received + value.byteLength <= out.byteLength) {
          out.set(value, received);
        } else {
          if (!chunks) chunks = [out.subarray(0, received)];
          chunks.push(value);
        }
        received += value.byteLength;
        onProgress(received, total);
      }
    }
    let finalBuf = out;
    if (chunks) {
      finalBuf = new Uint8Array(received);
      let wp = 0;
      for (const c of chunks) { finalBuf.set(c, wp); wp += c.byteLength; }
    } else if (received < out.byteLength) {
      finalBuf = out.subarray(0, received);
    }
    const kom = new KomArchive(finalBuf);
    this.mount(kom);
    return kom;
  }

  has(name: string): boolean {
    return this.index.has(name.toLowerCase());
  }

  listFiles(): string[] {
    const out: string[] = [];
    for (const k of this.archives) for (const e of k.entries) out.push(e.name);
    return out;
  }

  read(name: string, cache = false): Uint8Array | undefined {
    const key = name.toLowerCase();
    const hit = this.decodedCache.get(key);
    if (hit) return hit;
    const kom = this.index.get(key);
    if (!kom) return undefined;
    const data = kom.extract(key);
    if (data && cache) this.decodedCache.set(key, data);
    return data;
  }
}
