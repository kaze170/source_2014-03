/**
 * Headless client that speaks the x2.exe wire protocol (client side of doc 02/03):
 * waits for E_ACCEPT_CONNECTION_NOT (SPI-0 default SA), then sends with the received SA,
 * incrementing seq on every send (client rule, doc 02 §4) and filling in its own random SPI (doc 02 §5 step 4).
 * Used by tests and tools/testclient.ts.
 */
import { connect, type Socket } from 'node:net';
import { createSocket } from 'node:dgram';
import { randomInt } from 'node:crypto';
import { Reader, make } from '../proto/codec';
import type { KRoomInfo, KEGS_LEAVE_ROOM_REQ } from '../proto/gen/types';
import { readKEvent, writeKEvent, encodePayload, decodePayload, PI_GS_USER } from '../proto/kevent';
import { EV, EVENT_NAME } from '../proto/gen/events';
import { defaultSA, open, readSA, seal, type SA, type Spi0KeyKind } from '../net/security';
import { XPT_PORT_CHECK_REQ, XPT_PORT_CHECK_ACK, bytesToIp } from '../net/udp';

export interface Received { id: number; name: string; body: any; raw: Uint8Array }

export class TestConn {
  private sock!: Socket;
  private sa: SA | null = null;
  private spi = randomInt(1, 65536); // the client's own SPI, never what the server assigned
  private buf = Buffer.alloc(0);
  private queue: Received[] = [];
  private waiters: { pred: (r: Received) => boolean; res: (r: Received) => void; rej: (e: Error) => void; t: ReturnType<typeof setTimeout> }[] = [];
  closed = false;
  readonly log: Received[] = [];

  constructor(readonly spi0: Spi0KeyKind = 'cp949') {}

  async connect(host: string, port: number): Promise<void> {
    await new Promise<void>((res, rej) => {
      this.sock = connect({ host, port }, () => res());
      this.sock.once('error', rej);
    });
    this.sock.on('data', (d: Buffer) => this.onData(d));
    this.sock.on('close', () => { this.closed = true; for (const w of this.waiters.splice(0)) { clearTimeout(w.t); w.rej(new Error('connection closed')); } });
    this.sock.on('error', () => {});
    // KSession::Connect waits up to 5000 ms for the SA (doc 02 §5 step 5)
    const deadline = Date.now() + 5000;
    while (!this.sa) {
      if (Date.now() > deadline || this.closed) throw new Error('no E_ACCEPT_CONNECTION_NOT');
      await Bun.sleep(5);
    }
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 2) {
      const len = this.buf.readUInt16LE(0);
      if (this.buf.length < len) return;
      const sec = new Uint8Array(this.buf.subarray(2, len));
      this.buf = this.buf.subarray(len);
      if (!this.sa) {
        const p = open(defaultSA(this.spi0), sec, false);
        if (!p) throw new Error('cannot open E_ACCEPT_CONNECTION_NOT with the SPI-0 key');
        const ev = readKEvent(p);
        if (ev.id !== EV.E_ACCEPT_CONNECTION_NOT) throw new Error(`first event is ${ev.id}`);
        const r = new Reader(ev.payload);
        r.u16(); // server-assigned SPI: ignored (the client overwrites it with its own, doc 02 §5)
        this.sa = readSA(r);
        continue;
      }
      const p = open(this.sa, sec, true);
      if (!p) throw new Error('server frame failed authentication');
      const ev = readKEvent(p);
      const rec: Received = { id: ev.id, name: EVENT_NAME[ev.id] ?? String(ev.id), body: decodePayload(ev.id, ev.payload), raw: ev.payload };
      this.log.push(rec);
      const wi = this.waiters.findIndex(w => w.pred(rec));
      if (wi >= 0) { const [w] = this.waiters.splice(wi, 1); clearTimeout(w!.t); w!.res(rec); }
      else this.queue.push(rec);
    }
  }

  send(id: number, value?: unknown) {
    if (!this.sa) throw new Error('not connected');
    const ev = writeKEvent({ performer: PI_GS_USER, uids: [0n], trace: [-1n, -1n], id, payload: encodePayload(id, value) });
    this.sock.write(seal(this.sa, this.spi, ev, 'client'));
  }

  /** raw frame (for negative tests) */
  sendRaw(b: Uint8Array) { this.sock.write(b); }

  wait(id: number, timeoutMs = 3000): Promise<Received> {
    const qi = this.queue.findIndex(r => r.id === id);
    if (qi >= 0) return Promise.resolve(this.queue.splice(qi, 1)[0]!);
    if (this.closed) return Promise.reject(new Error(`closed while waiting for ${EVENT_NAME[id]}`));
    return new Promise((res, rej) => {
      const t = setTimeout(() => {
        const i = this.waiters.findIndex(w => w.t === t);
        if (i >= 0) this.waiters.splice(i, 1);
        rej(new Error(`timeout waiting for ${EVENT_NAME[id] ?? id}`));
      }, timeoutMs);
      this.waiters.push({ pred: r => r.id === id, res, rej, t });
    });
  }

  async waitClosed(timeoutMs = 3000) {
    const end = Date.now() + timeoutMs;
    while (!this.closed) { if (Date.now() > end) throw new Error('not closed'); await Bun.sleep(10); }
  }

  /** what CX2StateLoading does: drop the socket without ECH_DISCONNECT_REQ (doc 09 §3) */
  close() { this.sock.destroy(); this.closed = true; }
}

/** XPT_PORT_CHECK over UDP (doc 09 §5.4) */
export async function udpPortCheck(host: string, port: number, userUid: bigint): Promise<{ ip: string; port: number }> {
  const s = createSocket('udp4');
  await new Promise<void>(r => s.bind(0, '0.0.0.0', () => r()));
  const req = Buffer.alloc(15);
  req[0] = XPT_PORT_CHECK_REQ;
  req.writeBigInt64LE(userUid, 1);
  Buffer.from([127, 0, 0, 1]).copy(req, 9);
  req.writeUInt16LE(s.address().port, 13);
  try {
    return await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('port check timeout')), 2000);
      s.on('message', m => {
        if (m[0] !== XPT_PORT_CHECK_ACK || m.length < 9) return;
        clearTimeout(t);
        res({ ip: bytesToIp(m.subarray(1, 5)), port: m.readInt32LE(5) });
      });
      s.send(req, port, host);
    });
  } finally { s.close(); }
}

export interface LoginResult {
  userUid: bigint; otp: string; channelList: any; verifyAck: any; characterList: any; myUnits: any; gs: TestConn;
}

/**
 * Full login sequence from x2.exe start to the character list (doc 09 §2–§6).
 */
export async function loginToCharacterList(host: string, channelPort: number, id: string, pw: string, machineId: string, spi0: Spi0KeyKind = 'cp949', version = 'V4.0313.7'): Promise<LoginResult> {
  // Channel #1 — XS_LOGIN
  const c1 = new TestConn(spi0); await c1.connect(host, channelPort);
  c1.send(EV.ECH_VERIFY_ACCOUNT_REQ, { m_bLogin: true, m_wstrID: id, m_wstrPassword: pw, m_iChannelingCode: 0, m_strMachineID: '', m_bIDVerified: false });
  const a1 = (await c1.wait(EV.ECH_VERIFY_ACCOUNT_ACK)).body;
  if (a1.m_iOK !== 0) throw Object.assign(new Error(`channel #1 verify failed ${a1.m_iOK}`), { ack: a1 });
  c1.close();
  // Channel #2 — XS_LOADING
  const c2 = new TestConn(spi0); await c2.connect(host, channelPort);
  c2.send(EV.ECH_VERIFY_ACCOUNT_REQ, { m_bLogin: true, m_wstrID: a1.m_wstrUserID, m_wstrPassword: a1.m_wstrPassport, m_strMachineID: machineId, m_bIDVerified: true });
  const a2 = (await c2.wait(EV.ECH_VERIFY_ACCOUNT_ACK)).body;
  if (a2.m_iOK !== 0) throw new Error(`channel #2 verify failed ${a2.m_iOK}`);
  c2.close();
  // Channel #3 — XS_SERVER_SELECT
  const c3 = new TestConn(spi0); await c3.connect(host, channelPort);
  c3.send(EV.ECH_VERIFY_ACCOUNT_REQ, { m_bLogin: false, m_wstrID: a2.m_wstrUserID, m_wstrPassword: a2.m_wstrPassport, m_strMachineID: machineId, m_bIDVerified: true });
  const a3 = (await c3.wait(EV.ECH_VERIFY_ACCOUNT_ACK)).body;
  if (a3.m_iOK !== 0) throw new Error(`channel #3 verify failed ${a3.m_iOK}`);
  c3.send(EV.ECH_GET_SERVERGROUP_LIST_REQ);
  c3.send(EV.ECH_GET_CHANNEL_LIST_REQ);
  await c3.wait(EV.ECH_GET_SERVERGROUP_LIST_ACK);
  await c3.wait(EV.ECH_GET_SERVERGROUP_LIST_NOT);
  await c3.wait(EV.ECH_GET_CHANNEL_LIST_ACK);
  const chList = (await c3.wait(EV.ECH_GET_CHANNEL_LIST_NOT)).body;
  // pick the channel with the most free slots (X2StateServerSelect L5200)
  let best: any = null;
  for (const ch of (chList.m_mapChannelList as Map<number, any>).values()) {
    if (!best || best.m_iMaxUser - best.m_iCurrentUser < ch.m_iMaxUser - ch.m_iCurrentUser) best = ch;
  }
  const gs = new TestConn(spi0); await gs.connect(best.m_wstrIP, best.m_usMasterPort);
  gs.send(EV.EGS_CONNECT_REQ, { m_wstrVersion: version });
  c3.send(EV.ECH_DISCONNECT_REQ);
  await c3.wait(EV.ECH_DISCONNECT_ACK);
  c3.close();
  const conAck = (await gs.wait(EV.EGS_CONNECT_ACK)).body;
  if (conAck.m_iOK !== 0) throw Object.assign(new Error(`EGS_CONNECT failed ${conAck.m_iOK}`), { ack: conAck });
  // GS verify
  gs.send(EV.EGS_VERIFY_ACCOUNT_REQ, { m_wstrUserID: a3.m_wstrUserID, m_wstrPasswd: a3.m_wstrPassport, m_wstrHWID: '', m_strMachineID: machineId });
  const va = (await gs.wait(EV.EGS_VERIFY_ACCOUNT_ACK)).body;
  if (va.m_iOK !== 0) throw Object.assign(new Error(`EGS_VERIFY_ACCOUNT failed ${va.m_iOK}`), { ack: va });
  gs.send(EV.EGS_CHECK_MACHINE_ID_REQ, { m_strMachineID: machineId });
  gs.send(EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ);
  await gs.wait(EV.EGS_CHECK_MACHINE_ID_ACK);
  await gs.wait(EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_ACK);
  await gs.wait(EV.ENX_USER_LOGIN_NOT);
  const userUid = va.m_kAccountInfo.m_nUserUID as bigint;
  if (conAck.m_UDPPort) await udpPortCheck(best.m_wstrIP, conAck.m_UDPPort, userUid);
  gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ);
  await gs.wait(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK);
  gs.send(EV.EGS_CURRENT_TIME_REQ);
  await gs.wait(EV.EGS_CURRENT_TIME_ACK);
  gs.send(EV.EGS_SELECT_SERVER_SET_REQ, { m_ServerSetID: 0x7ffe1234 }); // uninitialised on the real client
  const ss = (await gs.wait(EV.EGS_SELECT_SERVER_SET_ACK)).body;
  if (ss.m_iOK !== 0) throw new Error(`EGS_SELECT_SERVER_SET failed ${ss.m_iOK}`);
  gs.send(EV.EGS_CHARACTER_LIST_REQ);
  const cl = (await gs.wait(EV.EGS_CHARACTER_LIST_ACK)).body;
  await gs.wait(EV.EGS_SECOND_SECURITY_INFO_NOT);
  const mu = (await gs.wait(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK)).body;
  return { userUid, otp: va.m_kAccountInfo.m_wstrOTP, channelList: chList, verifyAck: va, characterList: cl, myUnits: mu, gs };
}

/**
 * TCP relay client (doc 09 §13.6, KTRUser on the client): u16 LE length (including itself) + KEvent,
 * no encryption; "03 00 00" is the heartbeat.
 */
export class TRConn {
  private sock!: Socket;
  private buf = Buffer.alloc(0);
  private queue: Received[] = [];
  private waiters: { id: number; res: (r: Received) => void; t: ReturnType<typeof setTimeout> }[] = [];
  closed = false;
  readonly log: Received[] = [];

  async connect(host: string, port: number): Promise<void> {
    this.sock = connect(port, host);
    await new Promise<void>((res, rej) => { this.sock.once('connect', () => res()); this.sock.once('error', rej); });
    this.sock.on('data', (d: Buffer) => this.onData(d));
    this.sock.on('close', () => { this.closed = true; });
    this.sock.on('error', () => {});
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 2) {
      const len = this.buf.readUInt16LE(0);
      if (this.buf.length < len) return;
      const ev = readKEvent(new Uint8Array(this.buf.subarray(2, len)));
      this.buf = this.buf.subarray(len);
      const rec: Received = { id: ev.id, name: EVENT_NAME[ev.id] ?? String(ev.id), body: decodePayload(ev.id, ev.payload), raw: ev.payload };
      this.log.push(rec);
      const wi = this.waiters.findIndex(w => w.id === rec.id);
      if (wi >= 0) { const w = this.waiters.splice(wi, 1)[0]!; clearTimeout(w.t); w.res(rec); }
      else this.queue.push(rec);
    }
  }

  private frame(ev: Uint8Array) {
    const out = Buffer.allocUnsafe(2 + ev.length);
    out.writeUInt16LE(2 + ev.length, 0);
    out.set(ev, 2);
    this.sock.write(out);
  }
  send(id: number, value?: unknown) { this.frame(writeKEvent({ performer: PI_GS_USER, uids: [], trace: [-1n, -1n], id, payload: encodePayload(id, value) })); }
  regUid(unitUid: bigint) { this.send(EV.ETR_REG_UID, unitUid); }
  heartbeat() { this.sock.write(Buffer.from([3, 0, 0])); }
  sendRaw(b: Uint8Array) { this.sock.write(b); }

  wait(id: number, timeoutMs = 3000): Promise<Received> {
    const qi = this.queue.findIndex(r => r.id === id);
    if (qi >= 0) return Promise.resolve(this.queue.splice(qi, 1)[0]!);
    return new Promise((res, rej) => {
      const t = setTimeout(() => {
        const i = this.waiters.findIndex(w => w.t === t);
        if (i >= 0) this.waiters.splice(i, 1);
        rej(new Error(`TR: timeout waiting for ${EVENT_NAME[id] ?? id}`));
      }, timeoutMs);
      this.waiters.push({ id, res, t });
    });
  }
  /** pending (not yet awaited) events with this id */
  pending(id: number) { return this.queue.filter(r => r.id === id); }

  async waitClosed(timeoutMs = 3000) {
    const end = Date.now() + timeoutMs;
    while (!this.closed) { if (Date.now() > end) throw new Error('TR: not closed'); await Bun.sleep(10); }
  }
  close() { this.sock.destroy(); this.closed = true; }
}

/** what the client does after the character list: create a unit (09 §12.2) */
export async function createUnit(gs: TestConn, nick: string, unitClass: number, serverGroup = 0) {
  gs.send(EV.EGS_CREATE_NEW_UNIT_REQ, { m_wstrNickName: nick, m_iClass: unitClass, m_iServerGroup: serverGroup });
  return (await gs.wait(EV.EGS_CREATE_UNIT_ACK)).body;
}

/**
 * Select a unit and enter its village (09 §7): SELECT_UNIT (+ mission NOTs, 1..5_NOT), inventory, STATE_CHANGE_FIELD,
 * TR registration, FIELD_LOADING_COMPLETE.
 */
export async function selectAndEnterVillage(gs: TestConn, host: string, trPort: number, unitUid: bigint, pos = { x: 0, y: 0, z: 0 }) {
  gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: unitUid });
  const world = (await gs.wait(EV.EGS_WORLD_MISSION_UPDATE_NOT)).body;
  const global = (await gs.wait(EV.EGS_GLOBAL_MISSION_UPDATE_NOT)).body;
  const n1 = (await gs.wait(EV.EGS_SELECT_UNIT_1_NOT)).body;
  const n2 = (await gs.wait(EV.EGS_SELECT_UNIT_2_NOT)).body;
  const n3 = (await gs.wait(EV.EGS_SELECT_UNIT_3_NOT)).body;
  const n4 = (await gs.wait(EV.EGS_SELECT_UNIT_4_NOT)).body;
  const n5 = (await gs.wait(EV.EGS_SELECT_UNIT_5_NOT)).body;
  const ack = (await gs.wait(EV.EGS_SELECT_UNIT_ACK)).body;
  if (ack.m_iOK !== 0) throw Object.assign(new Error(`EGS_SELECT_UNIT failed ${ack.m_iOK}`), { ack });
  const mark = gs.log.length;
  gs.send(EV.EGS_GET_MY_INVENTORY_REQ);
  const invAck = (await gs.wait(EV.EGS_GET_MY_INVENTORY_ACK)).body;
  const invLog = gs.log.slice(mark);
  const inv = invLog.filter(r => r.id === EV.EGS_SELECT_UNIT_INVENTORY_INFO_NOT).map(r => r.body);
  for (let i = 0; i < inv.length; i++) await gs.wait(EV.EGS_SELECT_UNIT_INVENTORY_INFO_NOT); // drain the queue
  // the NOTs come before the ACK (GSUserGameCommon L747)
  const invOrder = invLog.map(r => r.id);
  const mapId = n1.m_kUnitInfo.m_kLastPos.m_iMapID as number;
  gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: mapId, m_bUseWarpItem: false });
  const sc = (await gs.wait(EV.EGS_STATE_CHANGE_FIELD_ACK)).body;
  if (sc.m_iOK !== 0) throw Object.assign(new Error(`EGS_STATE_CHANGE_FIELD failed ${sc.m_iOK}`), { ack: sc });
  const tr = new TRConn(); await tr.connect(host, trPort);
  tr.regUid(unitUid);
  await Bun.sleep(50); // the client connects the relay while loading
  gs.send(EV.EGS_FIELD_LOADING_COMPLETE_REQ, { m_vPos: pos, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
  const lc = (await gs.wait(EV.EGS_FIELD_LOADING_COMPLETE_ACK)).body;
  return { world, global, n1, n2, n3, n4, n5, ack, inv, invAck, invOrder, stateChange: sc, loadingComplete: lc, tr, mapId };
}

/**
 * The client's tutorial room request (doc 11 §3.1, X2StateServerSelect / 09 §13.7): RT_DUNGEON, "tutorial" / "a*h97lk2",
 * play time 19999, difficulty 0.
 */
export function tutorialRoomInfo(dungeonId: number, over: Record<string, unknown> = {}) {
  return make<KRoomInfo>('KRoomInfo', {
    m_RoomType: 1, m_RoomName: 'tutorial', m_bPublic: false, m_wstrPassword: 'a*h97lk2', m_PVPGameType: -1, m_iPVPChannelClass: -1,
    m_fPlayTime: 19999, m_WorldID: 0, m_DifficultyLevel: 0, m_iDungeonID: dungeonId, m_cGetItemType: 1, m_cDungeonMode: 0, ...over,
  });
}

/**
 * What a fresh unit does in the tutorial (doc 11 §2): CREATE_TUTORIAL_ROOM → GAME_START → GAME_LOADING 100 → STAGE_LOAD 0
 * → STAGE_LOAD_COMPLETE → SUB_STAGE_OPEN 0 → SUB_STAGE_LOAD_COMPLETE 0. Returns every received body; throws on a failed ACK.
 */
export async function enterTutorial(gs: TestConn, dungeonId: number) {
  const ok = (name: string, b: any) => { if (b.m_iOK !== 0) throw Object.assign(new Error(`${name} failed ${b.m_iOK}`), { ack: b }); return b; };
  const mark = gs.log.length;
  gs.send(EV.EGS_CREATE_TUTORIAL_ROOM_REQ, { m_RoomInfo: tutorialRoomInfo(dungeonId) });
  const create = ok('EGS_CREATE_TUTORIAL_ROOM', (await gs.wait(EV.EGS_CREATE_TUTORIAL_ROOM_ACK)).body);
  gs.send(EV.EGS_STATE_CHANGE_GAME_START_REQ, { m_sWorldID: 0, m_iDungeonID: dungeonId });
  const startAck = ok('EGS_STATE_CHANGE_GAME_START', (await gs.wait(EV.EGS_STATE_CHANGE_GAME_START_ACK)).body);
  const startNot = (await gs.wait(EV.EGS_STATE_CHANGE_GAME_START_NOT)).body;
  const buff = (await gs.wait(EV.EGS_UPDATE_BUFF_INFO_IN_ROOM_NOT)).body;
  gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
  ok('EGS_GAME_LOADING', (await gs.wait(EV.EGS_GAME_LOADING_ACK)).body);
  const loadingNot = (await gs.wait(EV.EGS_GAME_LOADING_NOT)).body;
  await gs.wait(EV.EGS_UPDATE_BUFF_INFO_IN_ROOM_NOT); // SendUpdateBuffInfo at 100 %
  await gs.wait(EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT);
  const henir = (await gs.wait(EV.EGS_HENIR_REWARD_COUNT_NOT)).body;
  const playStart = (await gs.wait(EV.EGS_PLAY_START_NOT)).body;
  gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
  ok('EGS_DUNGEON_STAGE_LOAD', (await gs.wait(EV.EGS_DUNGEON_STAGE_LOAD_ACK)).body);
  const stageLoad = (await gs.wait(EV.EGS_DUNGEON_STAGE_LOAD_NOT)).body;
  gs.send(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ);
  ok('EGS_DUNGEON_STAGE_LOAD_COMPLETE', (await gs.wait(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_ACK)).body);
  await gs.wait(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_NOT);
  const stageStart = (await gs.wait(EV.EGS_DUNGEON_STAGE_START_NOT)).body;
  gs.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, { m_iSubStageID: 0 });
  ok('EGS_DUNGEON_SUB_STAGE_OPEN', (await gs.wait(EV.EGS_DUNGEON_SUB_STAGE_OPEN_ACK)).body);
  await gs.wait(EV.EGS_DUNGEON_SUB_STAGE_OPEN_NOT);
  gs.send(EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ, { m_iSubStageID: 0 });
  ok('EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE', (await gs.wait(EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_ACK)).body);
  const subStart = (await gs.wait(EV.EGS_DUNGEON_SUB_STAGE_START_NOT)).body;
  return { create, startAck, startNot, buff, loadingNot, henir, playStart, stageLoad, stageStart, subStart, order: gs.log.slice(mark).map(r => r.id) };
}

/** the client's EGS_LEAVE_ROOM_REQ (doc 11 §3.8) */
export async function leaveRoom(gs: TestConn, reason = 0) {
  gs.send(EV.EGS_LEAVE_ROOM_REQ, make<KEGS_LEAVE_ROOM_REQ>('KEGS_LEAVE_ROOM_REQ', { m_iReason: reason }));
  return (await gs.wait(EV.EGS_LEAVE_ROOM_ACK)).body;
}
