/**
 * Unit tests for the in-process Center room (src/game/room.ts, doc 11) and the UDP relay (src/net/relay.ts, doc 10 §4.3,
 * 99 U2 / U10), with fake links, a fake clock and a fixed RNG.
 */
import { describe, expect, test } from 'bun:test';
import { DungeonRoom, RoomManager, RS, RT, LOADING_TIME_OUT_MS, emptyRoomUserInfo, makeRoomUid, roomTypeOfUid, type RoomLink, type RoomNpcDieNot, type UpdateDungeonUnitInfo } from '../src/game/room';
import { Relay, SP, RELAY_MTU_MAX, RELAY_PEER_TIMEOUT_MS, XPT_UDP_PACKET_PACK } from '../src/net/relay';
import { GameData, defaultGameDataDir } from '../src/data/gamedata';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KRoomInfo, KEGS_NPC_UNIT_DIE_REQ } from '../src/proto/gen/types';

const gd = GameData.load(defaultGameDataDir());
/** rand() = 0, roulette = 0 (the first lottery case) */
const RNG0 = { rand: () => 0, roulette: () => 0 };

describe('DungeonManager data (doc 11 §1)', () => {
  test('39600 stage 0 with rng 0: NPCs 5078 / 5079 at start positions 4 / 7', () => {
    const r = gd.dungeon.getNPCData(39600, 0, 1, RNG0)!;
    expect(r).not.toBeNull();
    expect([...r.npcData.keys()]).toEqual([0]);
    expect(r.npcData.get(0)!.map(n => [n.m_NPCID, n.m_nStartPos])).toEqual([[5078, 4], [5079, 7]]);
    expect(gd.dungeon.getNPCData(39600, 1, 1)).toBeNull();
    expect(gd.dungeon.dungeons.has(39608)).toBe(false);
  });
});

function fakeLink() {
  const sent: { id: number; body: any }[] = [];
  const calls: string[] = [];
  const npcDie: RoomNpcDieNot[] = [];
  const updates: UpdateDungeonUnitInfo[] = [];
  const link: RoomLink = {
    send: (id, body) => { sent.push({ id, body }); },
    gameStartNot: not => { calls.push('gameStart'); sent.push({ id: EV.EGS_STATE_CHANGE_GAME_START_NOT, body: not }); },
    playStartNot: not => { calls.push('playStart'); sent.push({ id: EV.EGS_PLAY_START_NOT, body: not }); },
    updateBuffInfo: () => { calls.push('buff'); },
    hackNot: t => { calls.push(`hack${t}`); },
    loadingTimeOut: () => { calls.push('timeout'); },
    partyOpenDungeonRoomNot: not => { calls.push('partyOpen'); sent.push({ id: EV.EGS_PARTY_GAME_START_NOT, body: not }); },
    npcDieNot: n => { calls.push('npcDie'); sent.push({ id: EV.EGS_NPC_UNIT_DIE_NOT, body: n.not }); npcDie.push(n); },
    getItemNot: not => { sent.push({ id: EV.EGS_GET_ITEM_NOT, body: not }); },
    insertItem: id => { calls.push(`insert${id}`); },
    resultData: not => { sent.push({ id: EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT, body: not }); },
    updateDungeonUnitInfo: info => { updates.push(info); },
    resultAllUnitSuccess: not => { sent.push({ id: EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT, body: not }); },
    returnedToField: () => { calls.push('rtf'); },
    clearTempInventory: () => { calls.push('clearTemp'); },
  };
  const last = (id: number) => [...sent].reverse().find(s => s.id === id)?.body;
  return { link, sent, calls, last, npcDie, updates };
}

function setup(authLevel = 0) {
  let now = 1_000_000;
  const mgr = new RoomManager({ dungeons: gd.dungeon, limitsLevel: 70, relayIP: '1.2.3.4', relayPort: 9500, cnIP: '5.6.7.8', rng: RNG0, now: () => now }, 3);
  const room = mgr.createDungeonRoom();
  const info = (uid: bigint, lv = 1, auth = authLevel) => ({ ...emptyRoomUserInfo(), m_nUnitUID: uid, m_ucLevel: lv, m_cAuthLevel: auth, m_wstrNickName: `u${uid}` });
  const ri = make<KRoomInfo>('KRoomInfo', { m_RoomType: RT.DUNGEON, m_iDungeonID: 39600, m_fPlayTime: 19999, m_cGetItemType: 0 });
  return { mgr, room, info, ri, advance: (ms: number) => { now += ms; } };
}

describe('DungeonRoom (doc 11 §3)', () => {
  test('room UID layout', () => {
    const uid = makeRoomUid(5, RT.DUNGEON, 3);
    expect(roomTypeOfUid(uid)).toBe(RT.DUNGEON);
    expect(Number((uid >> 48n) & 0xffn)).toBe(3);
    expect(Number(uid & 0xffffffffffn)).toBe(5);
  });

  test('open: SetRoomInfo, DGIT fix, host, CN IP for GMs only', () => {
    const { room, info, ri } = setup();
    const a = fakeLink();
    expect(room.open(ri, info(10n), a.link)).toEqual({ iOK: 0, cnIP: '' });
    expect(room.state).toBe(RS.WAIT);
    expect(room.getItemType).toBe(1); // DGIT_NONE → DGIT_RANDOM
    expect(room.roomInfo().m_JoinSlot).toBe(1);
    expect(room.slotInfo()[0]!.m_bHost).toBe(true);
    expect(room.open(ri, info(11n), a.link).iOK).toBe(ERR.ERR_ROOM_09); // not S_INIT any more
    const g = setup(2);
    expect(g.room.open(g.ri, g.info(10n), fakeLink().link).cnIP).toBe('5.6.7.8');
    const bad = setup();
    expect(bad.room.open({ ...bad.ri, m_iDungeonID: 39608 }, bad.info(10n), fakeLink().link).iOK).toBe(ERR.ERR_ROOM_30);
  });

  test('two players: non-host start → 08; loading waits for everyone; average level; checker NPC level = limitsLevel', () => {
    const { room, info, ri } = setup();
    const a = fakeLink(), b = fakeLink();
    room.open(ri, info(10n, 1), a.link);
    // a second member (party dungeons; not reachable from the tutorial REQ, but the room supports it)
    (room as any).enterRoom(info(11n, 12), b.link);
    room.slots[1]!.ready = true;
    room.gameStart(11n);
    expect(b.last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_08);
    room.gameStart(10n);
    expect(a.last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(0);
    expect(a.calls).toEqual(['gameStart', 'buff']);
    expect(b.calls).toEqual(['gameStart', 'buff']);
    expect(room.highestLevelAtStart).toBe(12);
    expect(room.averageLevelAtStart).toBe(12); // level 1 is more than 5 below the highest → not counted
    room.gameLoading(10n, 100);
    expect(a.calls).not.toContain('playStart');
    room.gameLoading(11n, 100);
    expect(a.calls).toContain('playStart');
    expect(a.sent.filter(s => s.id === EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT)).toHaveLength(1);
    expect(room.state).toBe(RS.PLAY);
    room.stageLoad(10n, 0);
    const not = a.last(EV.EGS_DUNGEON_STAGE_LOAD_NOT);
    const list = not.m_mapNPCData.get(0).m_NPCList;
    expect(list.map((n: any) => n.m_NPCID)).toEqual([5078, 5079, 638]); // rng 0 → checker 638
    expect(list[2].m_Level).toBe(70);
    expect(list[2].m_nStartPos).toBe(gd.dungeon.getStartPosByRandom(39600, 0, 0, RNG0) === -1 ? list[0].m_nStartPos : gd.dungeon.getStartPosByRandom(39600, 0, 0, RNG0));
    expect(not.m_iNumMember).toBe(2);
    // stage start only after both reported
    room.stageLoadComplete(10n);
    expect(a.sent.some(s => s.id === EV.EGS_DUNGEON_STAGE_START_NOT)).toBe(false);
    // the other one leaves → CheckLoadingSuccess starts the stage; host stays, LEAVE_ROOM_NOT to the rest
    const ack = room.leave(11n, 0);
    expect(ack.m_iOK).toBe(0);
    expect(ack.m_bNotLeaveParty).toBe(false);
    expect(a.last(EV.EGS_LEAVE_ROOM_NOT).m_iUnitUID).toBe(11n);
    expect(a.sent.filter(s => s.id === EV.EGS_DUNGEON_STAGE_START_NOT)).toHaveLength(1);
  });

  test('host leaves → the next member becomes host; last leaves → S_CLOSE; leave in S_CLOSE → ERR_ROOM_09', () => {
    const { mgr, room, info, ri } = setup();
    const a = fakeLink(), b = fakeLink();
    room.open(ri, info(10n), a.link);
    (room as any).enterRoom(info(11n), b.link);
    expect(room.leave(10n, ERR.NOT_LEAVE_ROOM_REASON_22).m_iReason).toBe(ERR.NOT_LEAVE_ROOM_REASON_22);
    expect(room.slots[1]!.host).toBe(true);
    expect(room.leave(99n, 0).m_iOK).toBe(ERR.ERR_SLOT_04);
    const last = room.leave(11n, ERR.NOT_LEAVE_ROOM_REASON_01);
    expect(last.m_iOK).toBe(0);
    expect(last.m_iReason).toBe(0); // only 22 / 27 / 34 are kept
    expect(last.m_bNotLeaveParty).toBe(true); // S_WAIT
    expect(room.state).toBe(RS.CLOSE);
    expect(room.leave(11n, 0).m_iOK).toBe(ERR.ERR_ROOM_09);
    mgr.tick();
    expect(mgr.get(room.uid)).toBeUndefined();
  });

  test('loading time-out: 60 s in S_LOAD → loadingTimeOut once, room closed; GMs (auth ≥ 1) never time out', () => {
    const s = setup();
    const a = fakeLink();
    s.room.open(s.ri, s.info(10n), a.link);
    s.room.gameStart(10n);
    s.advance(LOADING_TIME_OUT_MS - 1);
    s.mgr.tick();
    expect(a.calls).not.toContain('timeout');
    s.advance(1);
    s.mgr.tick();
    s.mgr.tick();
    expect(a.calls.filter(c => c === 'timeout')).toHaveLength(1);
    expect(s.room.state).toBe(RS.CLOSE);
    const g = setup(1);
    const b = fakeLink();
    g.room.open(g.ri, g.info(10n), b.link);
    g.room.gameStart(10n);
    g.advance(LOADING_TIME_OUT_MS * 2);
    g.mgr.tick();
    expect(b.calls).not.toContain('timeout');
  });

  test('remaining play time: NOT every 5 s, PLAY_TIME_OUT once', () => {
    const s = setup();
    const a = fakeLink();
    s.room.open({ ...s.ri, m_fPlayTime: 12 }, s.info(10n), a.link);
    s.room.gameStart(10n);
    s.room.gameLoading(10n, 100);
    s.advance(4000); s.mgr.tick();
    expect(a.sent.some(x => x.id === EV.EGS_REMAINING_PLAY_TIME_NOT)).toBe(false);
    s.advance(1000); s.mgr.tick();
    expect(a.last(EV.EGS_REMAINING_PLAY_TIME_NOT)).toBeCloseTo(7, 5);
    s.advance(5000); s.mgr.tick();
    expect(a.last(EV.EGS_REMAINING_PLAY_TIME_NOT)).toBeCloseTo(2, 5);
    s.advance(5000); s.mgr.tick(); s.advance(5000); s.mgr.tick();
    expect(a.sent.filter(x => x.id === EV.EGS_PLAY_TIME_OUT_NOT)).toHaveLength(1);
  });

  test('NPC die / create rules', () => {
    const s = setup();
    const a = fakeLink();
    s.room.open(s.ri, s.info(10n), a.link);
    const die = (uid: number) => s.room.npcUnitDie(10n, make<KEGS_NPC_UNIT_DIE_REQ>('KEGS_NPC_UNIT_DIE_REQ', { m_nDieNPCUID: uid }));
    die(1);
    expect(a.last(EV.EGS_NPC_UNIT_DIE_ACK).m_iOK).toBe(ERR.ERR_ROOM_09); // not S_PLAY
    s.room.gameStart(10n); s.room.gameLoading(10n, 100); s.room.stageLoad(10n, 0);
    die(1);
    expect(a.last(EV.EGS_NPC_UNIT_DIE_ACK).m_iOK).toBe(0);
    expect(s.room.deadNpc.has(1)).toBe(true);
    die(1);
    expect(a.last(EV.EGS_NPC_UNIT_DIE_ACK).m_iOK).toBe(ERR.ERR_ROOM_21);
    s.room.state = RS.RESULT;
    s.room.npcUnitCreate(10n, []);
    expect(a.last(EV.EGS_NPC_UNIT_CREATE_ACK).m_iOK).toBe(0);
    expect(a.sent.some(x => x.id === EV.EGS_NPC_UNIT_CREATE_NOT)).toBe(false); // RESULT: ACK only
  });
});

// ---------------------------------------------------------------------------------------------------

describe('Relay (doc 10 §4.3, 99 U2 / U10)', () => {
  const room: Record<string, number> = { '1': 1, '2': 1, '3': 2 };
  const ips: Record<string, string> = { '1': '10.0.0.1', '2': '10.0.0.2', '3': '10.0.0.3' };
  function mk() {
    let now = 0;
    const out: { buf: Buffer; port: number; ip: string }[] = [];
    const relay = new Relay({
      canBind: (uid, ip) => ips[String(uid)] === ip,
      sameRoom: (a, b) => room[String(a)] !== undefined && room[String(a)] === room[String(b)],
    }, (buf, port, ip) => out.push({ buf, port, ip }), () => now);
    const from = (uid: bigint, port = 5000) => ({ address: ips[String(uid)] ?? '9.9.9.9', port });
    const connect = (uid: bigint, stamp = 0) => {
      const b = Buffer.alloc(17); b[0] = SP.CONNECT_RELAY_REQ; b.writeBigInt64LE(uid, 1); b.writeUInt32LE(stamp, 9); b.writeUInt32LE(42, 13);
      return relay.handle(b, from(uid));
    };
    const relayPkt = (uid: bigint, to: bigint[], inner: Buffer) => {
      const b = Buffer.alloc(10 + 8 * to.length); b[0] = SP.RELAY; b.writeBigInt64LE(uid, 1); b[9] = to.length;
      to.forEach((u, i) => b.writeBigInt64LE(u, 10 + 8 * i));
      return Buffer.concat([b, inner]);
    };
    return { relay, out, from, connect, relayPkt, advance: (ms: number) => { now += ms; } };
  }

  test('CONNECT_RELAY: bound only when the policy allows; ACK echoes uid / stamp 0 / timestamp', () => {
    const r = mk();
    expect(r.connect(1n)).toBe(true);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]!.buf[0]).toBe(SP.CONNECT_RELAY_ACK);
    expect(r.out[0]!.buf.readBigInt64LE(1)).toBe(1n);
    expect(r.out[0]!.buf.readUInt32LE(9)).toBe(0);
    expect(r.out[0]!.buf.readUInt32LE(13)).toBe(42);
    expect(r.out[0]!.ip).toBe('10.0.0.1');
    // wrong source IP → dropped
    const b = Buffer.alloc(17); b[0] = SP.CONNECT_RELAY_REQ; b.writeBigInt64LE(2n, 1);
    r.relay.handle(b, { address: '10.0.0.1', port: 5000 });
    expect(r.out).toHaveLength(1);
    expect(r.relay.peers.has(2n)).toBe(false);
    // XPT ids are not relay packets
    expect(r.relay.handle(Buffer.from([17, 0]), r.from(1n))).toBe(false);
    expect(r.relay.handle(Buffer.from([SP.END]), r.from(1n))).toBe(false);
  });

  test('RELAY: same room only, exact source address, MTU 508, U10 prefix', () => {
    const r = mk();
    r.connect(1n); r.connect(2n); r.connect(3n);
    r.out.length = 0;
    const inner = Buffer.from([30, 1, 2, 3]);
    r.relay.handle(r.relayPkt(1n, [2n, 3n], inner), r.from(1n));
    expect(r.out.map(o => o.ip)).toEqual(['10.0.0.2']); // 3 is in another room
    expect(r.out[0]!.buf).toEqual(inner);
    r.out.length = 0;
    // other source port → dropped
    r.relay.handle(r.relayPkt(1n, [2n], inner), r.from(1n, 5001));
    expect(r.out).toHaveLength(0);
    // 508 bytes pass, 509 are dropped
    r.relay.handle(r.relayPkt(1n, [2n], Buffer.alloc(RELAY_MTU_MAX, 30)), r.from(1n));
    expect(r.out).toHaveLength(1);
    r.relay.handle(r.relayPkt(1n, [2n], Buffer.alloc(RELAY_MTU_MAX + 1, 30)), r.from(1n));
    expect(r.out).toHaveLength(1);
    // U10: XPT_UDP_PACKET_PACK must start with the sender's UID
    const pack = (uid: bigint) => { const b = Buffer.alloc(12); b[0] = XPT_UDP_PACKET_PACK; b.writeBigInt64LE(uid, 1); return b; };
    r.relay.handle(r.relayPkt(1n, [2n], pack(2n)), r.from(1n));
    expect(r.out).toHaveLength(1);
    r.relay.handle(r.relayPkt(1n, [2n], pack(1n)), r.from(1n));
    expect(r.out).toHaveLength(2);
    r.relay.handle(r.relayPkt(1n, [2n], Buffer.from([XPT_UDP_PACKET_PACK, 1, 0])), r.from(1n)); // too short
    expect(r.out).toHaveLength(2);
  });

  test('SET_UID_LIST + PRECONFIG; a new stamp on reconnect clears the list; unbind; idle timeout', () => {
    const r = mk();
    r.connect(1n); r.connect(2n);
    r.out.length = 0;
    const set = Buffer.alloc(18 + 8); set[0] = SP.RELAY_SET_UID_LIST_REQ; set.writeBigInt64LE(1n, 1); set.writeUInt32LE(7, 9); set.writeUInt32LE(5, 13); set[17] = 1; set.writeBigInt64LE(2n, 18);
    r.relay.handle(set, r.from(1n));
    expect(r.out[0]!.buf[0]).toBe(SP.RELAY_SET_UID_LIST_ACK);
    expect(r.out[0]!.buf.readUInt32LE(9)).toBe(7);
    r.out.length = 0;
    const pre = Buffer.concat([Buffer.from([SP.RELAY_PRECONFIG]), Buffer.alloc(8), Buffer.from([30, 9])]); pre.writeBigInt64LE(1n, 1);
    r.relay.handle(pre, r.from(1n));
    expect(r.out.map(o => o.ip)).toEqual(['10.0.0.2']);
    // reconnect with the same stamp keeps the list, a different stamp clears it
    r.connect(1n, 7);
    r.out.length = 0;
    r.relay.handle(pre, r.from(1n));
    expect(r.out).toHaveLength(1);
    r.connect(1n, 8);
    r.out.length = 0;
    r.relay.handle(pre, r.from(1n));
    expect(r.out).toHaveLength(0);
    r.relay.unbind(2n);
    expect(r.relay.peers.has(2n)).toBe(false);
    r.advance(RELAY_PEER_TIMEOUT_MS + 1);
    r.relay.sweep();
    expect(r.relay.peers.size).toBe(0);
  });
});
