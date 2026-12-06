import { describe, expect, test } from 'bun:test';
import { desCbcNative, desCbcPure } from '../src/net/des';
import { defaultSA, newSA, open, seal, readSA, writeSA, SPI0_KEYS } from '../src/net/security';
import { Reader, Writer } from '../src/proto/codec';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('DES', () => {
  test('FIPS 46 vector', () => {
    expect(hex(desCbcPure(Buffer.from('133457799BBCDFF1', 'hex'), new Uint8Array(8), Buffer.from('0123456789ABCDEF', 'hex'), false))).toBe('85e813540f0ab405');
  });
  test('pure == native, round trip', () => {
    for (let i = 0; i < 20; i++) {
      const k = crypto.getRandomValues(new Uint8Array(8)), iv = crypto.getRandomValues(new Uint8Array(8)), d = crypto.getRandomValues(new Uint8Array(8 * (1 + i)));
      const c = desCbcPure(k, iv, d, false);
      expect(hex(c)).toBe(hex(desCbcNative(k, iv, d, false)));
      expect(hex(desCbcPure(k, iv, c, true))).toBe(hex(d));
    }
  });
});

describe('KSecureBuffer', () => {
  test('SPI-0 keys match doc 02 §3', () => {
    expect(hex(Uint8Array.from(SPI0_KEYS.cp949.auth))).toBe('c0d3bdc3b7ceb8b8');
    expect(hex(Uint8Array.from(SPI0_KEYS.utf8.crypto))).toBe('ed95b4ecbba4eb93');
    // cp949 bytes of the literals in SecurityAssociation.cpp
    expect(hex(new TextEncoder().encode('임시로만드는키').subarray(0, 8))).toBe(hex(Uint8Array.from(SPI0_KEYS.utf8.auth)));
  });
  test('seal/open round trip, padding 1..8, frame layout', () => {
    const sa = newSA();
    for (let n = 0; n < 20; n++) {
      const p = crypto.getRandomValues(new Uint8Array(n));
      const f = seal(sa, 1234, p);
      const dv = new DataView(f.buffer);
      expect(dv.getUint16(0, true)).toBe(f.length);
      expect(dv.getUint16(2, true)).toBe(1234);
      expect(f[8]).toBeGreaterThanOrEqual(0x41); expect(f[8]).toBeLessThanOrEqual(0x68);
      expect(new Set(f.subarray(8, 16)).size).toBe(1);
      expect((f.length - 2 - 14 - 10) % 8).toBe(0);
      const rx = { ...sa, lastSeq: 0 };
      expect(hex(open(rx, f.subarray(2), true)!)).toBe(hex(p));
    }
  });
  test('server seq: SPI 0 does not increment, SPI != 0 does; client always increments', () => {
    const d = defaultSA('cp949');
    seal(d, 0, new Uint8Array(3)); seal(d, 0, new Uint8Array(3));
    expect(d.seq).toBe(1);
    const sa = newSA();
    seal(sa, 7, new Uint8Array(3)); expect(sa.seq).toBe(2);
    const c = defaultSA('cp949'); seal(c, 0, new Uint8Array(1), 'client'); expect(c.seq).toBe(2);
  });
  test('ICV / sequence / wrong key rejected', () => {
    const tx = newSA();
    const f1 = seal(tx, 1, new Uint8Array([1, 2, 3]));
    const f2 = seal(tx, 1, new Uint8Array([4, 5, 6]));
    const rx = { ...tx, seq: 1, lastSeq: 0 };
    expect(open(rx, f2.subarray(2), true)).not.toBeNull();
    expect(open(rx, f1.subarray(2), true)).toBeNull();       // older seq
    expect(open(rx, f2.subarray(2), true)).toBeNull();       // replay
    const bad = f2.slice(); bad[20]! ^= 1;
    expect(open({ ...tx, lastSeq: 0 }, bad.subarray(2), true)).toBeNull();
    expect(open({ ...newSA(), lastSeq: 0 }, f2.subarray(2), true)).toBeNull();
    // receiver ignores the SPI field
    const spiChanged = f2.slice(); spiChanged[2] = 0x55; // also changes ICV input -> must recompute: build via seal with other spi
    const f3 = seal({ ...tx }, 999, new Uint8Array([9]));
    expect(open({ ...tx, lastSeq: 0 }, f3.subarray(2), true)).not.toBeNull();
  });
  test('SA wire form', () => {
    const sa = newSA(); sa.seq = 5; sa.lastSeq = 3;
    const w = new Writer(); writeSA(w, sa);
    const b = w.finish();
    expect(b.length).toBe(4 + 8 + 4 + 8 + 12);
    expect(hex(b.subarray(0, 4))).toBe('00000008');
    const r = readSA(new Reader(b));
    expect(hex(r.authKey)).toBe(hex(sa.authKey)); expect(r.seq).toBe(5); expect(r.lastSeq).toBe(3);
  });
});
