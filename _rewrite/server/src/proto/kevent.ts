/**
 * KEvent + KSerBuffer (doc 03 §2–§3).
 */
import { deflateSync, inflateSync } from 'node:zlib';
import { Reader, Writer, DecodeError, encode, decode, type Desc } from './codec';
import { EVENT_PAYLOAD } from './gen/events';

export const PI_GS_PROXY = 0x101; // server -> client
export const PI_GS_USER = 0x202;  // client -> server

export interface KEvent {
  performer: number;
  uids: bigint[];
  trace: [bigint, bigint];
  id: number;
  /** uncompressed payload bytes (KSerializer of the payload struct) */
  payload: Uint8Array;
}

export function writeKEvent(ev: KEvent, compress = false): Uint8Array {
  const w = new Writer();
  w.u32(ev.performer);
  const uids = [...ev.uids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  w.u32(uids.length);
  for (const u of uids) w.i64(u);
  w.i64(ev.trace[0]); w.i64(ev.trace[1]);
  w.u16(ev.id);
  writeSerBuffer(w, ev.payload, compress);
  return w.finish();
}

export function writeSerBuffer(w: Writer, data: Uint8Array, compress: boolean): void {
  if (compress && data.length > 0) {
    const z = deflateSync(data, { level: 1 });
    w.u32(4 + z.length + 0);
    w.bool(true);
    const sz = new Uint8Array(4);
    new DataView(sz.buffer).setUint32(0, data.length, true); // LE original size (doc 03 §2)
    w.bytes(sz); w.bytes(z);
    return;
  }
  w.u32(data.length);
  if (data.length) { w.bool(false); w.bytes(data); }
}

/**
 * NOTE on KSerBuffer length: `len` counts the data bytes only; the `compressed` byte follows `len`
 * and is not included in it (SerBuffer.cpp: Put(dwSize); if(dwSize){Put(bCompress); WriteBytes}).
 */
export function readSerBuffer(r: Reader): Uint8Array {
  const len = r.u32();
  if (len === 0) return new Uint8Array(0);
  const compressed = r.bool();
  const data = r.bytes(len);
  if (!compressed) return data;
  if (data.length < 4) throw new DecodeError('compressed buffer too short');
  const orig = new DataView(data.buffer, data.byteOffset, 4).getUint32(0, true);
  const out = new Uint8Array(inflateSync(data.subarray(4)));
  if (out.length !== orig) throw new DecodeError(`uncompressed size ${out.length} != ${orig}`);
  return out;
}

export function readKEvent(b: Uint8Array): KEvent {
  const r = new Reader(b);
  const performer = r.u32();
  const n = r.u32();
  if (n > 2000) throw new DecodeError('too many UIDs');
  const uids: bigint[] = [];
  for (let i = 0; i < n; i++) uids.push(r.i64());
  const trace: [bigint, bigint] = [r.i64(), r.i64()];
  const id = r.u16();
  const payload = readSerBuffer(r);
  return { performer, uids, trace, id, payload };
}

/** Payload descriptor for an event id; 0 = empty, null = unknown. */
export function payloadDesc(id: number): Desc | 0 | null {
  const d = EVENT_PAYLOAD[id];
  return d === undefined ? null : d;
}

export function encodePayload(id: number, value: unknown): Uint8Array {
  const d = payloadDesc(id);
  if (d === 0 || d === null) {
    if (value !== undefined) throw new Error(`event ${id} has no payload descriptor`);
    return new Uint8Array(0);
  }
  const w = new Writer(); encode(w, d, value); return w.finish();
}

export function decodePayload(id: number, payload: Uint8Array): unknown {
  const d = payloadDesc(id);
  if (d === 0 || d === null) return undefined;
  return decode(new Reader(payload), d);
}
