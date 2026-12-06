/**
 * U8 tutorial dungeon end to end (doc 11): CREATE_TUTORIAL_ROOM → GAME_START → loading → stage / sub stage → NPCs →
 * leave → village; error paths; disconnect; the UDP relay rules of 99 U2 / U10 on the real NCUDP socket.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, enterTutorial, leaveRoom, tutorialRoomInfo, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KEGS_NPC_UNIT_DIE_REQ } from '../src/proto/gen/types';
import { makeMachineID } from '../src/util/strfilter';
import { RS, RT, roomTypeOfUid } from '../src/game/room';
import { NUI_DUNGEON_CHECKER1 } from '../src/data/dungeon';
import { SP } from '../src/net/relay';

const MID = makeMachineID(Uint8Array.from([1, 3, 5, 7, 9, 11, 13, 1, 3, 5, 7, 9, 11, 13]));
const HOST = '127.0.0.1';
const TUTORIAL = 39600;
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(() => srv?.cleanup());

/** login, create a unit, select it and load the inventory — what a new character does before the tutorial request */
async function freshUnit(id: string, nick: string, unitClass = 1) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, unitClass);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  r.gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: uid });
  const n1 = (await r.gs.wait(EV.EGS_SELECT_UNIT_1_NOT)).body;
  expect((await r.gs.wait(EV.EGS_SELECT_UNIT_ACK)).body.m_iOK).toBe(0);
  r.gs.send(EV.EGS_GET_MY_INVENTORY_REQ);
  await r.gs.wait(EV.EGS_GET_MY_INVENTORY_ACK);
  return { gs: r.gs, uid, unitInfo: n1.m_kUnitInfo, userUid: r.userUid };
}

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const dieReq = (npcUid: number, over: Partial<KEGS_NPC_UNIT_DIE_REQ> = {}) => make<KEGS_NPC_UNIT_DIE_REQ>('KEGS_NPC_UNIT_DIE_REQ', { m_nDieNPCUID: npcUid, ...over });
const nextOf = async (gs: TestConn, id: number) => (await gs.wait(id)).body;

describe('tutorial room (doc 11 §3)', () => {
  test('full flow: packets, order, room info, NPCs, leave, village', async () => {
    const f = await freshUnit('tut_full', 'Tutor01');
    const t = await enterTutorial(f.gs, TUTORIAL);

    // §3.1 EGS_CREATE_TUTORIAL_ROOM_ACK
    const ri = t.create.m_RoomInfo;
    expect(ri.m_RoomType).toBe(RT.DUNGEON);
    expect(roomTypeOfUid(ri.m_RoomUID)).toBe(RT.DUNGEON);
    expect(Number((ri.m_RoomUID >> 48n) & 0xffn)).toBe(1); // serverUID
    expect(ri.m_RoomState).toBe(RS.WAIT);
    expect(ri.m_RoomName).toBe('tutorial');
    expect(ri.m_wstrPassword).toBe('a*h97lk2');
    expect(ri.m_MaxSlot).toBe(4);
    expect(ri.m_JoinSlot).toBe(1);
    expect(ri.m_wstrUDPRelayIP).toBe('127.0.0.1');
    expect(ri.m_usUDPRelayPort).toBe(srv.udpPort);
    expect(ri.m_fPlayTime).toBe(19999);
    expect(ri.m_iDungeonID).toBe(TUTORIAL);
    expect(ri.m_cGetItemType).toBe(1);
    expect(ri.m_PVPGameType).toBe(0);
    expect(ri.m_iPVPChannelClass).toBe(-1);
    expect(t.create.m_vecSlot).toHaveLength(4);
    const s0 = t.create.m_vecSlot[0];
    expect(s0.m_bHost).toBe(true);
    expect(s0.m_bReady).toBe(true);
    expect(s0.m_SlotState).toBe(3); // SS_WAIT
    expect(s0.m_kRoomUserInfo.m_nUnitUID).toBe(f.uid);
    expect(s0.m_kRoomUserInfo.m_wstrNickName).toBe('Tutor01');
    expect(s0.m_kRoomUserInfo.m_ucLevel).toBe(1);
    expect(s0.m_kRoomUserInfo.m_kGameStat).toEqual(f.unitInfo.m_kStat);
    expect(s0.m_kRoomUserInfo.m_iPcBangType).toBe(-1);
    expect(t.create.m_vecSlot[1].m_SlotState).toBe(1); // SS_EMPTY
    expect(t.create.m_wstrCNIP).toBe(''); // only GMs get the Center IP

    // §3.2 GAME_START: ACK, NOT with the spirit, then the buff NOT (928)
    expect(t.startNot.m_cRoomState).toBe(RS.LOAD);
    expect(t.startNot.m_iSpirit).toBe(f.unitInfo.m_iSpirit);
    expect(t.startNot.m_vecSlot[0].m_SlotState).toBe(4); // SS_LOADING
    expect(t.buff.m_iUnitUID).toBe(f.uid);
    expect(t.buff.m_vecActivateBuffList).toEqual([]);
    expect(t.buff.m_kGameStat).toEqual(f.unitInfo.m_kStat);
    // §3.3 loading → ALL_UNIT_OK → HENIR_REWARD_COUNT → PLAY_START
    expect(t.loadingNot).toEqual({ m_iUnitUID: f.uid, m_iLoadingProgress: 100 });
    expect(t.playStart.m_RoomState).toBe(RS.PLAY);
    expect(t.playStart.m_iDungeonID).toBe(TUTORIAL);
    expect(t.playStart.m_vecSlot[0].m_SlotState).toBe(5); // SS_PLAY
    const o = t.order;
    const idx = (id: number, from = 0) => o.indexOf(id, from);
    expect(idx(EV.EGS_CREATE_TUTORIAL_ROOM_ACK)).toBe(0);
    expect(idx(EV.EGS_STATE_CHANGE_GAME_START_ACK)).toBeLessThan(idx(EV.EGS_STATE_CHANGE_GAME_START_NOT));
    expect(idx(EV.EGS_STATE_CHANGE_GAME_START_NOT)).toBeLessThan(idx(EV.EGS_UPDATE_BUFF_INFO_IN_ROOM_NOT));
    expect(idx(EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT)).toBeLessThan(idx(EV.EGS_HENIR_REWARD_COUNT_NOT));
    expect(idx(EV.EGS_HENIR_REWARD_COUNT_NOT)).toBeLessThan(idx(EV.EGS_PLAY_START_NOT));
    expect(idx(EV.EGS_DUNGEON_STAGE_LOAD_ACK)).toBeLessThan(idx(EV.EGS_DUNGEON_STAGE_LOAD_NOT));
    expect(idx(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_NOT)).toBeLessThan(idx(EV.EGS_DUNGEON_STAGE_START_NOT));
    expect(o.filter(id => id === EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT)).toHaveLength(1);

    // §3.4 stage 0: NPCs of sub stage 0 plus the checker NPC, UIDs 1..n
    expect(t.stageLoad.m_iStageID).toBe(0);
    expect(t.stageLoad.m_iNumMember).toBe(1);
    const list = (t.stageLoad.m_mapNPCData as Map<number, any>).get(0).m_NPCList as any[];
    expect(list.length).toBeGreaterThan(1);
    expect(list.map(n => n.m_UID)).toEqual(list.map((_, i) => i + 1));
    const chk = list[list.length - 1];
    expect(chk.m_NPCID).toBeGreaterThanOrEqual(NUI_DUNGEON_CHECKER1);
    expect(chk.m_NPCID).toBeLessThan(NUI_DUNGEON_CHECKER1 + 5);
    expect(chk.m_KeyCode).toBe(-1);
    expect(chk.m_bActive).toBe(false);
    expect(chk.m_bNoDrop).toBe(true);
    expect(t.stageStart.m_iStageID).toBe(0);
    expect(t.subStart.m_iSubStageID).toBe(0);
    // non-GM: a second SUB_STAGE_OPEN without a sub-stage clear → ERR_ROOM_51
    f.gs.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, { m_iSubStageID: 0 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_OPEN_ACK)).m_iOK).toBe(ERR.ERR_ROOM_51);
    // GO_NEXT (1 player): ACK + GO_NEXT_ALL_NOT
    f.gs.send(EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ, { m_iBeforeStageID: 0, m_iNextStageID: 1 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ACK)).m_iOK).toBe(0);
    expect(await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ALL_NOT)).toEqual({ m_iBeforeStageID: 0, m_iNextStageID: 1 });

    // §3.6 NPC die: OK + NOT; the same NPC again → ERR_ROOM_21; −1 → ignored
    const victim = list[0];
    f.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(victim.m_UID, { m_cAttUnitType: 0, m_uiAttUnit: f.uid }));
    expect((await nextOf(f.gs, EV.EGS_NPC_UNIT_DIE_ACK)).m_iOK).toBe(0);
    const die = await nextOf(f.gs, EV.EGS_NPC_UNIT_DIE_NOT);
    expect(die.m_nDieNPCUID).toBe(victim.m_UID);
    expect(die.m_iNPCID).toBe(victim.m_NPCID);
    expect(die.m_uiAttUnit).toBe(f.uid);
    f.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(victim.m_UID));
    expect((await nextOf(f.gs, EV.EGS_NPC_UNIT_DIE_ACK)).m_iOK).toBe(ERR.ERR_ROOM_21);
    f.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(-1));
    f.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(9999));
    expect((await nextOf(f.gs, EV.EGS_NPC_UNIT_DIE_ACK)).m_iOK).toBe(ERR.ERR_ROOM_21); // only the 9999 answer

    // §3.6 NPC create: the next UID
    f.gs.send(EV.EGS_NPC_UNIT_CREATE_REQ, { m_vecNPCUnitReq: [{ ...list[0], m_UID: 0, m_bNoDrop: false }] });
    expect((await nextOf(f.gs, EV.EGS_NPC_UNIT_CREATE_ACK)).m_iOK).toBe(0);
    const created = await nextOf(f.gs, EV.EGS_NPC_UNIT_CREATE_NOT);
    expect(created.m_vecNPCUnitAck).toHaveLength(1);
    expect(created.m_vecNPCUnitAck[0].m_kNPCUnitReq.m_UID).toBe(list.length + 1);
    // the tutorial has no NPC_DROP_TIMES → no drop
    expect(created.m_vecNPCUnitAck[0].m_kNPCUnitReq.m_bNoDrop).toBe(true);

    // §3.5 the tutorial has no CLEAR_CONDITION → ERR_ROOM_51 with only m_iOK; then a second stage load → ERR_ROOM_51
    f.gs.send(EV.EGS_DUNGEON_SUB_STAGE_CLEAR_REQ, { m_iClearConditionIndex: 0 });
    expect(await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_CLEAR_ACK)).toEqual({ m_iOK: ERR.ERR_ROOM_51, m_iClearType: 0, m_iStageIndex: 0, m_iSubStageIndex: 0 });
    f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_ROOM_51);
    // GAME_LOADING in PLAY → ACK only
    const mark = f.gs.log.length;
    f.gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
    expect((await nextOf(f.gs, EV.EGS_GAME_LOADING_ACK)).m_iOK).toBe(0);
    await Bun.sleep(50);
    expect(f.gs.log.slice(mark).some(r => r.id === EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT || r.id === EV.EGS_PLAY_START_NOT)).toBe(false);

    // §3.8 leave: OK, reason 0, room closed, state FIELD_MAP → the village can be entered
    const roomUid = ri.m_RoomUID as bigint;
    expect(srv.gs.rooms.roomOfUnit(f.uid)?.uid).toBe(roomUid);
    const lv = await leaveRoom(f.gs);
    expect(lv.m_iOK).toBe(0);
    expect(lv.m_iReason).toBe(0);
    expect(lv.m_bNotLeaveParty).toBe(false); // left in S_PLAY
    expect(srv.gs.rooms.get(roomUid)?.state ?? RS.CLOSE).toBe(RS.CLOSE);
    expect(srv.gs.rooms.roomOfUnit(f.uid)).toBeUndefined();
    expect(gsUser(f.uid).roomUid).toBe(0n);
    // a second leave: S_FIELD_MAP → ERR_WRONG_STATE_00
    expect((await leaveRoom(f.gs)).m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    f.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: 20000, m_bUseWarpItem: false }); // VMI_RUBEN
    expect((await nextOf(f.gs, EV.EGS_STATE_CHANGE_FIELD_ACK)).m_iOK).toBe(0);
    srv.gs.rooms.tick();
    expect(srv.gs.rooms.get(roomUid)).toBeUndefined();
    f.gs.close();
  });

  test('CREATE_TUTORIAL_ROOM errors (doc 11 §3.1)', async () => {
    const f = await freshUnit('tut_err', 'Tutor02');
    const create = async (info: ReturnType<typeof tutorialRoomInfo>) => {
      f.gs.send(EV.EGS_CREATE_TUTORIAL_ROOM_REQ, { m_RoomInfo: info });
      return nextOf(f.gs, EV.EGS_CREATE_TUTORIAL_ROOM_ACK);
    };
    // not a single-play dungeon
    const a = await create(tutorialRoomInfo(30010));
    expect(a.m_iOK).toBe(ERR.ERR_ROOM_30);
    expect(a.m_RoomInfo.m_RoomType).toBe(-1); // KRoomInfo::Initialize
    expect(a.m_vecSlot).toEqual([]);
    // tutorial id without dungeon data (39608)
    expect((await create(tutorialRoomInfo(39608))).m_iOK).toBe(ERR.ERR_ROOM_30);
    // PvP room type
    expect((await create(tutorialRoomInfo(TUTORIAL, { m_RoomType: 0 }))).m_iOK).toBe(ERR.ERR_ROOM_00);
    expect(srv.gs.rooms.roomOfUnit(f.uid)).toBeUndefined();
    // room REQs outside S_ROOM → ERR_WRONG_STATE_00
    f.gs.send(EV.EGS_STATE_CHANGE_GAME_START_REQ, { m_sWorldID: 0, m_iDungeonID: TUTORIAL });
    expect((await nextOf(f.gs, EV.EGS_STATE_CHANGE_GAME_START_ACK)).m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    // now a valid room: a second CREATE in S_ROOM → ERR_WRONG_STATE_00
    expect((await create(tutorialRoomInfo(TUTORIAL))).m_iOK).toBe(0);
    expect((await create(tutorialRoomInfo(TUTORIAL))).m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    // STAGE_LOAD before GAME_START (S_WAIT) → ERR_ROOM_09; GAME_LOADING in S_WAIT → ERR_ROOM_09
    f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_ROOM_09);
    f.gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 50, m_iUnitLevel: 0 });
    expect((await nextOf(f.gs, EV.EGS_GAME_LOADING_ACK)).m_iOK).toBe(ERR.ERR_ROOM_09);
    // leave in S_WAIT → m_bNotLeaveParty
    const lv = await leaveRoom(f.gs, ERR.NOT_LEAVE_ROOM_REASON_34);
    expect(lv.m_iOK).toBe(0);
    expect(lv.m_iReason).toBe(0); // 34 → NET_OK on the GS
    expect(lv.m_bNotLeaveParty).toBe(true);
    f.gs.close();
  });

  test('GM: Center IP, any stage, repeated stage load → ERR_ROOM_22 and no hack report (GMs are skipped)', async () => {
    const r0 = await loginToCharacterList(HOST, srv.channelPort, 'tut_gm', 'pw', MID);
    r0.gs.close();
    srv.accounts.db.run('UPDATE MUser SET auth_level = 2 WHERE user_id = ?', ['tut_gm']);
    const f = await freshUnit('tut_gm', 'TutorGM');
    f.gs.send(EV.EGS_CREATE_TUTORIAL_ROOM_REQ, { m_RoomInfo: tutorialRoomInfo(TUTORIAL) });
    const c = await nextOf(f.gs, EV.EGS_CREATE_TUTORIAL_ROOM_ACK);
    expect(c.m_iOK).toBe(0);
    expect(c.m_wstrCNIP).toBe('127.0.0.1');
    expect(c.m_vecSlot[0].m_kRoomUserInfo.m_cAuthLevel).toBe(2);
    await leaveRoom(f.gs);
    const t = await enterTutorial(f.gs, TUTORIAL);
    expect(t.stageLoad.m_iStageID).toBe(0);
    // CheckAuthLevel: the requested stage is used as is → stage 0 again counts as a repeat
    const mark = f.gs.log.length;
    for (let i = 2; i <= 6; i++) {
      f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
      expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_ROOM_22);
    }
    // a stage that does not exist → ERR_ROOM_22 (GetNPCData fails)
    f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 7, m_sPartyFever: 0 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_ROOM_22);
    // GM: any sub stage id is accepted
    f.gs.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, { m_iSubStageID: 3 });
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_OPEN_ACK)).m_iOK).toBe(0);
    expect((await nextOf(f.gs, EV.EGS_DUNGEON_SUB_STAGE_OPEN_NOT)).m_iSubStageID).toBe(3);
    await Bun.sleep(50);
    expect(f.gs.log.slice(mark).some(r => r.id === EV.EGS_SERVER_CHECK_HACK_USER_REQ)).toBe(false);
    f.gs.close();
  });

  test('stage repeat counter: 5th load of the same stage → ERR_ROOM_22 + HCT_DUNGEON_STAGE_LOADING report, no kick', async () => {
    const f = await freshUnit('tut_rep', 'Tutor03');
    await enterTutorial(f.gs, TUTORIAL);
    // the client is not a GM: every further load becomes "next stage" → ERR_ROOM_51; drive the counter on the room
    const room = srv.gs.rooms.roomOfUnit(f.uid)!;
    room.nextStage = { clearType: 1, stage: 0, sub: 0, rate: 100, speech: 0 };
    for (let i = 2; i <= 5; i++) {
      room.nextStage = { clearType: 1, stage: 0, sub: 0, rate: 100, speech: 0 };
      f.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
      expect((await nextOf(f.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(ERR.ERR_ROOM_22);
    }
    expect(room.stageLoadingCheck.get(0)).toBe(5);
    expect((await nextOf(f.gs, EV.EGS_SERVER_CHECK_HACK_USER_REQ)).m_cHackingCheckType).toBe(7);
    expect(f.gs.closed).toBe(false);
    f.gs.close();
  });

  test('disconnect in the room closes it (reason 23); deselect leaves silently', async () => {
    const f = await freshUnit('tut_dc', 'Tutor04');
    const t = await enterTutorial(f.gs, TUTORIAL);
    const roomUid = t.create.m_RoomInfo.m_RoomUID as bigint;
    f.gs.close();
    const end = Date.now() + 2000;
    while (srv.gs.rooms.get(roomUid)?.state !== RS.CLOSE && srv.gs.rooms.get(roomUid) && Date.now() < end) await Bun.sleep(10);
    expect(srv.gs.rooms.get(roomUid)?.state ?? RS.CLOSE).toBe(RS.CLOSE);

    const g = await freshUnit('tut_ds', 'Tutor05');
    const t2 = await enterTutorial(g.gs, TUTORIAL);
    const mark = g.gs.log.length;
    g.gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ); // back to server select from S_ROOM
    expect((await nextOf(g.gs, EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK)).m_iOK).toBe(0);
    await Bun.sleep(50);
    expect(g.gs.log.slice(mark).some(r => r.id === EV.EGS_LEAVE_ROOM_ACK)).toBe(false);
    expect(srv.gs.rooms.get(t2.create.m_RoomInfo.m_RoomUID)?.state ?? RS.CLOSE).toBe(RS.CLOSE);
    expect(gsUser(g.uid)?.roomUid ?? 0n).toBe(0n);
    g.gs.close();

    // STATE_CHANGE_FIELD from S_ROOM: ACK OK, room left without EGS_LEAVE_ROOM_ACK, state FIELD_MAP
    const h = await freshUnit('tut_cf', 'Tutor06');
    const t3 = await enterTutorial(h.gs, TUTORIAL);
    const m3 = h.gs.log.length;
    h.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: 20000, m_bUseWarpItem: false });
    expect((await nextOf(h.gs, EV.EGS_STATE_CHANGE_FIELD_ACK)).m_iOK).toBe(0);
    await Bun.sleep(50);
    expect(h.gs.log.slice(m3).some(r => r.id === EV.EGS_LEAVE_ROOM_ACK)).toBe(false);
    expect(srv.gs.rooms.get(t3.create.m_RoomInfo.m_RoomUID)?.state ?? RS.CLOSE).toBe(RS.CLOSE);
    expect(gsUser(h.uid).roomUid).toBe(0n);
    expect(gsUser(h.uid).state).toBe(7); // GS.FIELD_MAP
    h.gs.close();
  });
});

// ---------------------------------------------------------------------------------------------------
// UDP relay on the NCUDP socket (doc 10 §4.3, 99 U2 / U10)

function udpClient(): Promise<{ s: UdpSocket; port: number; recv: Buffer[]; next: (pred: (b: Buffer) => boolean, ms?: number) => Promise<Buffer | undefined> }> {
  return new Promise(res => {
    const s = createSocket('udp4');
    const recv: Buffer[] = [];
    s.on('message', m => recv.push(m));
    s.bind(0, HOST, () => res({
      s, port: s.address().port, recv,
      async next(pred, ms = 500) {
        const end = Date.now() + ms;
        while (Date.now() < end) { const i = recv.findIndex(pred); if (i >= 0) return recv.splice(i, 1)[0]; await Bun.sleep(5); }
        return undefined;
      },
    }));
  });
}
const connectRelayReq = (uid: bigint, stamp = 0, ts = 1234) => {
  const b = Buffer.alloc(17); b[0] = SP.CONNECT_RELAY_REQ; b.writeBigInt64LE(uid, 1); b.writeUInt32LE(stamp, 9); b.writeUInt32LE(ts, 13); return b;
};
const relayPacket = (from: bigint, to: bigint[], inner: Buffer) => {
  const b = Buffer.alloc(10 + 8 * to.length); b[0] = SP.RELAY; b.writeBigInt64LE(from, 1); b[9] = to.length;
  to.forEach((u, i) => b.writeBigInt64LE(u, 10 + 8 * i));
  return Buffer.concat([b, inner]);
};

describe('UDP relay (99 U2 / U10)', () => {
  test('CONNECT_RELAY only for a unit in a room; forwarding only inside the room', async () => {
    const a = await freshUnit('rl_a', 'RelayA');
    const b = await freshUnit('rl_b', 'RelayB');
    const ca = await udpClient(), cb = await udpClient();
    const send = (c: typeof ca, buf: Buffer) => c.s.send(buf, srv.udpPort, HOST);
    // not in a room → dropped (no ACK)
    send(ca, connectRelayReq(a.uid));
    expect(await ca.next(m => m[0] === SP.CONNECT_RELAY_ACK, 200)).toBeUndefined();
    await enterTutorial(a.gs, TUTORIAL);
    await enterTutorial(b.gs, TUTORIAL);
    send(ca, connectRelayReq(a.uid, 0, 77));
    const ack = await ca.next(m => m[0] === SP.CONNECT_RELAY_ACK);
    expect(ack).toBeDefined();
    expect(ack!.readBigInt64LE(1)).toBe(a.uid);
    expect(ack!.readUInt32LE(13)).toBe(77);
    send(cb, connectRelayReq(b.uid));
    expect(await cb.next(m => m[0] === SP.CONNECT_RELAY_ACK)).toBeDefined();
    // a unit UID that is not online → dropped
    send(cb, connectRelayReq(987654321n));
    expect(await cb.next(m => m[0] === SP.CONNECT_RELAY_ACK, 200)).toBeUndefined();
    // A and B are in different rooms: nothing is forwarded
    const relay = srv.gs.relay!;
    const before = relay.stats.forwarded;
    send(ca, relayPacket(a.uid, [b.uid], Buffer.from([30, 1, 2, 3])));
    expect(await cb.next(() => true, 200)).toBeUndefined();
    expect(relay.stats.forwarded).toBe(before);
    // spoofed sender address (B's socket claims A's UID) → dropped
    const dropped = relay.stats.dropped;
    send(cb, relayPacket(a.uid, [b.uid], Buffer.from([30, 1])));
    await Bun.sleep(100);
    expect(relay.stats.dropped).toBe(dropped + 1);
    // leaving the room unbinds
    await leaveRoom(a.gs);
    expect(relay.peers.has(a.uid)).toBe(false);
    ca.s.close(); cb.s.close(); a.gs.close(); b.gs.close();
  });
});
