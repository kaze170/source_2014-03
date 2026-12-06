import { describe, expect, test } from 'bun:test';
import { decodeBytes, encodeToBytes, make, Reader, Writer } from '../src/proto/codec';
import { readKEvent, writeKEvent, readSerBuffer, writeSerBuffer, encodePayload } from '../src/proto/kevent';
import { EV } from '../src/proto/gen/events';
import { STRUCTS } from '../src/proto/gen/schema';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('KSerializer primitives (doc 03 §1)', () => {
  test('big-endian numbers, LE wstring chars, u32 lengths', () => {
    const w = new Writer();
    w.i16(-2); w.i32(0x01020304); w.i64(-1n); w.f32(1); w.wstr('A가'); w.str('ab');
    expect(hex(w.finish())).toBe('fffe' + '01020304' + 'ffffffffffffffff' + '3f800000' + '00000004' + '4100' + '00ac' + '00000002' + '6162');
  });
  test('bool reads true only for 1', () => {
    expect(new Reader(Uint8Array.from([1])).bool()).toBe(true);
    expect(new Reader(Uint8Array.from([2])).bool()).toBe(false);
  });
  test('map sorted by key, set sorted, fixed arrays without count', () => {
    const b = encodeToBytes(['m', 'i32', 'bool'], new Map([[5, true], [-1, false], [3, true]]));
    expect(hex(b)).toBe('00000003' + 'ffffffff00' + '0000000301' + '0000000501');
    expect(hex(encodeToBytes(['s', 'i32'], [3, 1]))).toBe('00000002' + '00000001' + '00000003');
    const sk = STRUCTS.KUnitSkillData!;
    expect(sk[0]).toEqual(['m_aEquippedSkill', ['a', 'KSkillData', 4]]);
  });
  test('odd wstring length rejected, count bounded', () => {
    expect(() => decodeBytes('wstr', Uint8Array.from([0, 0, 0, 3, 1, 2, 3]))).toThrow();
    expect(() => decodeBytes(['v', 'i32'], Uint8Array.from([0xff, 0xff, 0xff, 0xff]))).toThrow();
  });
});

describe('generated structs', () => {
  test('KECH_VERIFY_ACCOUNT_REQ order (09 §2.1)', () => {
    expect(STRUCTS.KECH_VERIFY_ACCOUNT_REQ!.map(f => f[0])).toEqual(['m_bLogin', 'm_wstrID', 'm_wstrPassword', 'm_iChannelingCode', 'm_strMachineID', 'm_bIDVerified']);
    const b = encodePayload(EV.ECH_VERIFY_ACCOUNT_REQ, make('KECH_VERIFY_ACCOUNT_REQ', { m_bLogin: true, m_wstrID: 'ab', m_wstrPassword: 'c' }));
    expect(hex(b)).toBe('01' + '00000004' + '61006200' + '00000002' + '6300' + '00000000' + '00000000' + '00');
  });
  test('KUnitInfo round trip with defaults', () => {
    const u = make('KUnitInfo', { m_nUnitUID: 123n, m_wstrNickName: '測試', m_kStat: { m_iBaseHP: 5 } });
    const back = decodeBytes<any>('KUnitInfo', encodeToBytes('KUnitInfo', u));
    expect(back.m_nUnitUID).toBe(123n);
    expect(back.m_wstrNickName).toBe('測試');
    expect(back.m_kStat.m_iBaseHP).toBe(5);
    expect(back.m_UnitSkillData.m_aEquippedSkill.length).toBe(4);
  });
});

describe('KEvent / KSerBuffer (doc 03 §2–§3)', () => {
  test('minimal KEvent is 30 bytes', () => {
    expect(writeKEvent({ performer: 0, uids: [], trace: [-1n, -1n], id: 0, payload: new Uint8Array(0) }).length).toBe(30);
  });
  test('client event layout', () => {
    const b = writeKEvent({ performer: 0x202, uids: [0n], trace: [-1n, -1n], id: EV.EGS_CONNECT_REQ, payload: Uint8Array.from([9]) });
    expect(hex(b)).toBe('00000202' + '00000001' + '0000000000000000' + 'ff'.repeat(16) + '001a' + '00000001' + '00' + '09');
    const ev = readKEvent(b);
    expect(ev.id).toBe(26); expect(ev.uids).toEqual([0n]); expect(hex(ev.payload)).toBe('09');
  });
  test('compressed buffer: LE original size + zlib', () => {
    const data = new Uint8Array(500).fill(7);
    const w = new Writer(); writeSerBuffer(w, data, true);
    const b = w.finish();
    expect(b[4]).toBe(1);
    expect(new DataView(b.buffer).getUint32(5, true)).toBe(500);
    expect(hex(b.subarray(9, 11))).toBe('7801');
    expect(hex(readSerBuffer(new Reader(b)))).toBe(hex(data));
  });
});
