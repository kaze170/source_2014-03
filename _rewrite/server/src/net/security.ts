/**
 * KncSecurity: Security Association + KSecureBuffer seal/open (doc 02 §2–§5).
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { desCbcDecrypt, desCbcEncrypt } from './des';
import type { Reader, Writer } from '../proto/codec';

export interface SA {
  authKey: Uint8Array;   // 8 bytes
  cryptoKey: Uint8Array; // 8 bytes
  seq: number;           // next sequence number to send (u32), starts at 1
  lastSeq: number;       // last accepted sequence number (u32), starts at 0
  replayMask: number;    // u32, unused by the server (doc 02 §4)
  isDefault: boolean;    // SPI 0
}

export const SPI0_KEYS = {
  // SecurityAssociation.cpp L38-39 literals, first 8 bytes. doc 02 §3.
  cp949: { auth: [0xc0, 0xd3, 0xbd, 0xc3, 0xb7, 0xce, 0xb8, 0xb8], crypto: [0xc7, 0xd8, 0xc4, 0xbf, 0xb5, 0xe9, 0xc0, 0xfd] },
  utf8: { auth: [0xec, 0x9e, 0x84, 0xec, 0x8b, 0x9c, 0xeb, 0xa1], crypto: [0xed, 0x95, 0xb4, 0xec, 0xbb, 0xa4, 0xeb, 0x93] },
} as const;
export type Spi0KeyKind = keyof typeof SPI0_KEYS;

export function defaultSA(kind: Spi0KeyKind): SA {
  const k = SPI0_KEYS[kind];
  return { authKey: Uint8Array.from(k.auth), cryptoKey: Uint8Array.from(k.crypto), seq: 1, lastSeq: 0, replayMask: 0, isDefault: true };
}

/** KSADatabase::CreateNewSA — key bytes 1..255 (doc 02 §5 step 2). */
export function newSA(): SA {
  const key = () => Uint8Array.from({ length: 8 }, () => randomInt(1, 256));
  return { authKey: key(), cryptoKey: key(), seq: 1, lastSeq: 0, replayMask: 0, isDefault: false };
}

/** SA wire form (KSerializer): KByteStream auth, KByteStream crypto, u32 seq, u32 lastSeq, u32 mask. */
export function writeSA(w: Writer, sa: SA): void {
  w.u32(sa.authKey.length); w.bytes(sa.authKey);
  w.u32(sa.cryptoKey.length); w.bytes(sa.cryptoKey);
  w.u32(sa.seq); w.u32(sa.lastSeq); w.u32(sa.replayMask);
}
export function readSA(r: Reader): SA {
  const auth = r.bytes(r.u32());
  const crypto = r.bytes(r.u32());
  return { authKey: auth, cryptoKey: crypto, seq: r.u32(), lastSeq: r.u32(), replayMask: r.u32(), isDefault: false };
}

export const IV_LEN = 8, ICV_LEN = 10, HEADER_LEN = 2 + 4 + IV_LEN;
export const MAX_FRAME = 32768;

function hmac10(key: Uint8Array, data: Uint8Array): Uint8Array {
  return new Uint8Array(createHmac('md5', key).update(data).digest().subarray(0, ICV_LEN));
}

export type SeqMode = 'server' | 'client';

/**
 * Build a full frame: u16 LE totalLen + KSecureBuffer.
 * Server: seq increments only for SPI != 0. Client: always increments (doc 02 §4).
 */
export function seal(sa: SA, spi: number, payload: Uint8Array, mode: SeqMode = 'server'): Uint8Array {
  const padLen = 8 - ((payload.length + 1) % 8);
  const plain = new Uint8Array(payload.length + padLen + 1);
  plain.set(payload);
  for (let i = 1; i <= padLen; i++) plain[payload.length + i - 1] = i;
  plain[plain.length - 1] = padLen;
  const iv = new Uint8Array(IV_LEN).fill(0x41 + randomInt(0, 40));
  const crypt = desCbcEncrypt(sa.cryptoKey, iv, plain);
  const total = 2 + HEADER_LEN + crypt.length + ICV_LEN;
  if (total > MAX_FRAME) throw new Error(`frame too large: ${total}`);
  const frame = new Uint8Array(total);
  const dv = new DataView(frame.buffer);
  dv.setUint16(0, total, true);
  dv.setUint16(2, spi, true);
  dv.setUint32(4, sa.seq >>> 0, true);
  frame.set(iv, 8);
  frame.set(crypt, 2 + HEADER_LEN);
  frame.set(hmac10(sa.authKey, frame.subarray(2, 2 + HEADER_LEN + crypt.length)), 2 + HEADER_LEN + crypt.length);
  if (mode === 'client' || spi !== 0) sa.seq = ((sa.seq + 1) >>> 0) || 1;
  return frame;
}

/**
 * Open a KSecureBuffer (frame without the u16 length). The SPI field on the wire is ignored (doc 02 §2/§5).
 * Returns null on any failure (caller counts failures).
 */
export function open(sa: SA, sec: Uint8Array, checkSeq: boolean): Uint8Array | null {
  if (sec.length < HEADER_LEN + 8 + ICV_LEN) return null;
  const body = sec.subarray(0, sec.length - ICV_LEN);
  const cryptLen = body.length - HEADER_LEN;
  if (cryptLen <= 0 || cryptLen % 8) return null;
  const icv = hmac10(sa.authKey, body);
  if (!timingSafeEqual(icv, sec.subarray(sec.length - ICV_LEN))) return null;
  const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
  const seq = dv.getUint32(2, true);
  if (checkSeq && !sa.isDefault) {
    if (seq === 0 || !(seq > sa.lastSeq || sa.lastSeq === 0xffffffff)) return null;
  }
  const plain = desCbcDecrypt(sa.cryptoKey, sec.subarray(6, 14), sec.subarray(HEADER_LEN, body.length));
  const padLen = plain[plain.length - 1]!;
  if (padLen < 1 || padLen > 8 || padLen + 1 > plain.length) return null;
  for (let i = 1; i <= padLen; i++) if (plain[plain.length - 1 - padLen + i - 1] !== i) return null;
  if (checkSeq && !sa.isDefault) sa.lastSeq = seq;
  return plain.subarray(0, plain.length - padLen - 1);
}
