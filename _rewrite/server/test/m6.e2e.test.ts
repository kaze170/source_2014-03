/**
 * Milestone 6 end to end (doc 18): two clients — the PvP lobby (channels, room list), create / join / quick join,
 * ready, start, loading, kills, the 3 s end, the result (FREE channel: no rewards), result → WAIT, leave, ban, back to
 * the village; and a rated channel (the room list ID forced to 7, E1) for UpdatePvpResult, the GUnitPVP row and
 * EGS_UPDATE_UNIT_INFO_NOT. The GS rand() is fixed to 0 (U13).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KDungeonPlayResultInfo } from '../src/proto/gen/types';
import { makeMachineID } from '../src/util/strfilter';
import { RS, RT, defaultRoomInfo, roomTypeOfUid } from '../src/game/room';
import { PGT, PCC, PTN } from '../src/game/pvproom';
import { PVPRANK } from '../src/game/pvp';

const MID = makeMachineID(Uint8Array.from([4, 6, 8, 10, 12, 14, 16, 4, 6, 8, 10, 12, 14, 16]));
const HOST = '127.0.0.1';
const RNG0 = { rand: () => 0, roulette: () => 0 };
const GS_FIELD_MAP = 7, GS_ROOM = 8;
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); (srv.gs as any).rng = RNG0; });
afterAll(() => srv?.cleanup());

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const body = async (gs: TestConn, id: number, ms = 5000) => (await gs.wait(id, ms)).body;

async function villageUnit(id: string, nick: string, level = 10) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, 1);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, uid);
  gsUser(uid).unit.level = level; // PvP needs level 3 (PE_PVP_LIMIT_LEVEL)
  return { gs: r.gs, uid, v, nick };
}
type VU = Awaited<ReturnType<typeof villageUnit>>;

const pvpRoom = (o: Record<string, unknown> = {}) => ({
  m_bObserver: false,
  m_RoomInfo: { ...defaultRoomInfo(), m_RoomType: RT.PVP, m_PVPGameType: PGT.TEAM_DEATH, m_WinKillNum: 4, m_fPlayTime: 200, m_RoomName: 'pvp', m_bPublic: true, ...o },
});

async function openLobby(x: VU) {
  x.gs.send(EV.EGS_OPEN_PVP_ROOM_LIST_REQ);
  return body(x.gs, EV.EGS_OPEN_PVP_ROOM_LIST_ACK);
}

async function playToEnd(a: VU, b: VU) {
  b.gs.send(EV.EGS_CHANGE_READY_REQ, { m_bReady: true });
  expect((await body(b.gs, EV.EGS_CHANGE_READY_ACK)).m_iOK).toBe(0);
  a.gs.send(EV.EGS_STATE_CHANGE_GAME_START_REQ, { m_sWorldID: 5, m_iDungeonID: 0 });
  expect((await body(a.gs, EV.EGS_STATE_CHANGE_GAME_START_ACK)).m_iOK).toBe(0);
  for (const x of [a, b]) expect(await body(x.gs, EV.EGS_STATE_CHANGE_GAME_START_NOT)).toMatchObject({ m_cRoomState: RS.LOAD, m_iGameType: PGT.TEAM_DEATH, m_sWorldID: 5, m_iSpirit: gsUser(x.uid).unit.spirit });
  for (const x of [a, b]) x.gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
  for (const x of [a, b]) expect((await body(x.gs, EV.EGS_PLAY_START_NOT)).m_RoomState).toBe(RS.PLAY);
  // b kills a four times (winning kill number 4)
  for (let i = 0; i < 4; i++) {
    a.gs.send(EV.EGS_USER_UNIT_DIE_REQ, { m_KillerNPCUID: -1, m_KillerUserUnitUID: b.uid, m_MaxDamageKillerUserUnitUID: b.uid, m_ucDieReason: 0 });
    expect((await body(a.gs, EV.EGS_USER_UNIT_DIE_ACK)).m_iOK).toBe(0);
    expect((await body(b.gs, EV.EGS_USER_UNIT_DIE_NOT)).m_KilledUserUnitUID).toBe(a.uid);
  }
  expect(await body(a.gs, EV.EGS_CURRENT_TEAM_KILL_SCORE_NOT)).toEqual({ m_RedTeamKill: 0, m_BlueTeamKill: 1 });
  // the end 3 s after the last kill
  for (const x of [a, b]) expect(await body(x.gs, EV.EGS_END_GAME_NOT, 6000)).toMatchObject({ m_cRoomState: RS.PLAY, m_iWinTeam: -1 });
  const ra = await body(a.gs, EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
  await body(b.gs, EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
  const ua = await body(a.gs, EV.EGS_UPDATE_UNIT_INFO_NOT);
  const ub = await body(b.gs, EV.EGS_UPDATE_UNIT_INFO_NOT);
  return { ra, ua, ub };
}

async function resultToWait(a: VU, b: VU) {
  a.gs.send(EV.EGS_STATE_CHANGE_RESULT_REQ, { m_Dummy: 0 });
  expect((await body(a.gs, EV.EGS_STATE_CHANGE_RESULT_ACK)).m_iOK).toBe(0);
  for (const x of [a, b]) await body(x.gs, EV.EGS_STATE_CHANGE_RESULT_NOT);
  for (const x of [a, b]) x.gs.send(EV.EGS_RESULT_SUCCESS_REQ, {});
  for (const x of [a, b]) expect((await body(x.gs, EV.EGS_RESULT_SUCCESS_ACK)).m_iOK).toBe(0);
  for (const x of [a, b]) expect((await body(x.gs, EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT)).m_RoomInfo.m_RoomState).toBe(RS.WAIT);
}

describe('PvP (doc 18)', () => {
  test('lobby → create / join → play → result (FREE: no rewards) → WAIT → leave / quick join / ban → village', async () => {
    const low = await villageUnit('m6_low', 'Pvl01', 2);
    expect((await openLobby(low)).m_iOK).toBe(ERR.ERR_ROOM_LIST_03);

    const a = await villageUnit('m6_a', 'Pva01');
    const b = await villageUnit('m6_b', 'Pvb01');
    const la = await openLobby(a);
    expect(la).toEqual({ m_iOK: 0, m_iConnectChannelID: 3, m_vecChannel: [
      { m_iMinRating: 0, m_iMaxRating: 3300, m_iChannelID: 5, m_cPVPChannelClass: PCC.PLAY },
      { m_iMinRating: 0, m_iMaxRating: 3300, m_iChannelID: 3, m_cPVPChannelClass: PCC.FREE },
    ] });
    expect(gsUser(a.uid).roomListId).toBe(3);
    expect(gsUser(a.uid).fieldUid).toBe(0n); // out of the field, still S_FIELD_MAP
    expect(gsUser(a.uid).state).toBe(GS_FIELD_MAP);
    a.gs.send(EV.EGS_CHANGE_PVP_ROOM_LIST_REQ, 7);
    expect((await body(a.gs, EV.EGS_CHANGE_PVP_ROOM_LIST_ACK)).m_iOK).toBe(ERR.ERR_CHANNEL_04);
    a.gs.send(EV.EGS_ROOM_LIST_REQ, { m_nViewPage: 1, m_cPVPGameType: -1 });
    expect(await body(a.gs, EV.EGS_ROOM_LIST_ACK)).toMatchObject({ m_iOK: 0, m_nTotalPage: 1, m_nViewPage: 1, m_vRoomInfo: [] });

    // create: a bad winning kill number first
    a.gs.send(EV.EGS_CREATE_ROOM_REQ, pvpRoom({ m_WinKillNum: 5 }));
    expect((await body(a.gs, EV.EGS_CREATE_ROOM_ACK)).m_iOK).toBe(ERR.ERR_ROOM_47);
    a.gs.send(EV.EGS_CREATE_ROOM_REQ, pvpRoom());
    const ca = await body(a.gs, EV.EGS_CREATE_ROOM_ACK);
    expect(ca).toMatchObject({ m_iOK: 0, m_wstrCNIP: '' });
    expect(ca.m_RoomInfo).toMatchObject({ m_RoomType: RT.PVP, m_uiRoomListID: 3, m_RoomState: RS.WAIT, m_PVPGameType: PGT.TEAM_DEATH, m_iPVPChannelClass: -1, m_JoinSlot: 1 });
    expect(ca.m_vecSlot[0]).toMatchObject({ m_bHost: true, m_TeamNum: PTN.RED });
    const roomUid = ca.m_RoomInfo.m_RoomUID as bigint;
    expect(roomTypeOfUid(roomUid)).toBe(RT.PVP);
    expect(gsUser(a.uid).state).toBe(GS_ROOM);

    // b: the lobby lists the room (with the channel class); join
    await openLobby(b);
    b.gs.send(EV.EGS_ROOM_LIST_REQ, { m_nViewPage: 1, m_cPVPGameType: -1 });
    const list = await body(b.gs, EV.EGS_ROOM_LIST_ACK);
    expect(list.m_vRoomInfo.map((r: any) => [r.m_RoomUID, r.m_iPVPChannelClass])).toEqual([[roomUid, PCC.FREE]]);
    b.gs.send(EV.EGS_JOIN_ROOM_REQ, { m_iRoomUID: roomUid + 1n, m_wstrPassword: '', m_bIsObserver: false, m_bInvitation: false });
    expect((await body(b.gs, EV.EGS_JOIN_ROOM_ACK)).m_iOK).toBe(ERR.ERR_ROOM_16);
    b.gs.send(EV.EGS_JOIN_ROOM_REQ, { m_iRoomUID: roomUid, m_wstrPassword: '', m_bIsObserver: false, m_bInvitation: false });
    const jb = await body(b.gs, EV.EGS_JOIN_ROOM_ACK);
    expect(jb.m_iOK).toBe(0);
    expect(jb.m_RoomInfo.m_JoinSlot).toBe(2);
    for (const x of [a, b]) expect((await body(x.gs, EV.EGS_JOIN_ROOM_NOT)).m_JoinSlot).toMatchObject({ m_Index: 4, m_TeamNum: PTN.BLUE });

    const { ra, ua, ub } = await playToEnd(a, b);
    expect(ra).toMatchObject({ m_cWinTeam: PTN.BLUE, m_bIsDrawn: false, m_iGameType: PGT.TEAM_DEATH });
    expect(ra.m_vecPVPUnitInfo.map((x: any) => [x.m_UnitUID, x.m_nRanking, x.m_bWin, x.m_iRating, x.m_iRPoint, x.m_iAPoint, x.m_nEXP]))
      .toEqual([[b.uid, 1, true, 0, 0, 0, 0], [a.uid, 2, false, 0, 0, 0, 0]]);
    expect(ua.m_kUnitInfo).toMatchObject({ m_iWin: 0, m_iLose: 0, m_iRating: 1000 }); // FREE: nothing changes
    expect(ub.m_kUnitInfo.m_iWin).toBe(0);
    await resultToWait(a, b);

    // b leaves → back to the lobby (S_FIELD_MAP, list 3); quick join finds the waiting room
    b.gs.send(EV.EGS_LEAVE_ROOM_REQ, { m_iReason: ERR.NOT_LEAVE_ROOM_REASON_00 });
    expect((await body(b.gs, EV.EGS_LEAVE_ROOM_ACK)).m_iOK).toBe(0);
    expect((await body(a.gs, EV.EGS_LEAVE_ROOM_NOT)).m_iUnitUID).toBe(b.uid);
    expect(gsUser(b.uid)).toMatchObject({ state: GS_FIELD_MAP, roomListId: 3, roomUid: 0n });
    b.gs.send(EV.EGS_QUICK_JOIN_REQ, { m_iOption: PGT.SURVIVAL, m_bIsItemMode: true });
    expect((await body(b.gs, EV.EGS_QUICK_JOIN_ACK)).m_iOK).toBe(ERR.ERR_ROOM_07);
    b.gs.send(EV.EGS_QUICK_JOIN_REQ, { m_iOption: PGT.TEAM_DEATH, m_bIsItemMode: false });
    const qj = await body(b.gs, EV.EGS_QUICK_JOIN_ACK);
    expect(qj).toMatchObject({ m_iOK: 0 });
    expect(qj.m_RoomInfo.m_RoomUID).toBe(roomUid);
    await body(a.gs, EV.EGS_JOIN_ROOM_NOT);

    // the host bans b
    b.gs.send(EV.EGS_BAN_USER_REQ, { m_iUnitUID: a.uid });
    expect((await body(b.gs, EV.EGS_BAN_USER_ACK)).m_iOK).toBe(ERR.ERR_ROOM_08);
    a.gs.send(EV.EGS_BAN_USER_REQ, { m_iUnitUID: b.uid });
    expect((await body(a.gs, EV.EGS_BAN_USER_ACK)).m_iOK).toBe(0);
    await b.gs.wait(EV.EGS_BAN_USER_NOT);
    expect(gsUser(b.uid)).toMatchObject({ state: GS_FIELD_MAP, roomUid: 0n });

    // a goes back to the village: the room is left (and dropped), the lobby too
    a.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: a.v.mapId, m_bUseWarpItem: false });
    expect((await body(a.gs, EV.EGS_STATE_CHANGE_FIELD_ACK)).m_iOK).toBe(0);
    expect(gsUser(a.uid)).toMatchObject({ roomUid: 0n, roomListId: 0 });
    srv.gs.pvp.tick();
    expect(srv.gs.pvp.get(roomUid)).toBeUndefined();
    // room ops outside a PvP room
    a.gs.send(EV.EGS_CHANGE_READY_REQ, { m_bReady: true });
    expect((await body(a.gs, EV.EGS_CHANGE_READY_ACK)).m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
  }, 30000);

  test('a rated channel (room list 7 forced): UpdatePvpResult → GUnitPVP + EGS_UPDATE_UNIT_INFO_NOT; leaving with a penalty', async () => {
    const a = await villageUnit('m6_ra', 'Pvr01');
    const b = await villageUnit('m6_rb', 'Pvr02');
    for (const x of [a, b]) await openLobby(x);
    for (const x of [a, b]) gsUser(x.uid).roomListId = 7; // E1 (not reachable through CHANGE_PVP_ROOM_LIST: M6-2)
    a.gs.send(EV.EGS_CREATE_ROOM_REQ, pvpRoom());
    const ca = await body(a.gs, EV.EGS_CREATE_ROOM_ACK);
    expect(ca.m_iOK).toBe(0);
    b.gs.send(EV.EGS_JOIN_ROOM_REQ, { m_iRoomUID: ca.m_RoomInfo.m_RoomUID, m_wstrPassword: '', m_bIsObserver: false, m_bInvitation: false });
    expect((await body(b.gs, EV.EGS_JOIN_ROOM_ACK)).m_iOK).toBe(0);
    const before = srv.gs.game.P_GUnitPVP_Season2_GET(Number(a.uid))!;
    const expA = gsUser(a.uid).unit.exp, expB = gsUser(b.uid).unit.exp;
    const { ra, ua, ub } = await playToEnd(a, b);
    const rb = ra.m_vecPVPUnitInfo.find((x: any) => x.m_UnitUID === b.uid);
    const rA = ra.m_vecPVPUnitInfo.find((x: any) => x.m_UnitUID === a.uid);
    const lv10 = srv.gs.gd.pvpExp.get(10)!;
    // equal ratings (E 0.5), arrange teams: winner +K·0.5, loser −K·0.5·0.5
    const k = before.kfactor;
    expect(rb).toMatchObject({ m_bWin: true, m_iRating: Math.trunc(k * 0.5), m_iRPoint: 6 + 8, m_iAPoint: Math.floor(2 * (Math.floor(before.rating * 0.01) + 10) + 0.5), m_nEXP: Math.trunc(lv10 * 1.6) });
    expect(rA).toMatchObject({ m_bWin: false, m_iRating: Math.trunc(-k * 0.5 * 0.5), m_iRPoint: -10, m_nEXP: Math.trunc(lv10 * 0.2) });
    expect(ub.m_kUnitInfo).toMatchObject({ m_iWin: 1, m_iLose: 0, m_iRating: before.rating + rb.m_iRating, m_iRPoint: before.rpoint + rb.m_iRPoint, m_iAPoint: before.apoint + rb.m_iAPoint, m_iEXP: expB + rb.m_nEXP });
    expect(ua.m_kUnitInfo).toMatchObject({ m_iWin: 0, m_iLose: 1, m_iRating: before.rating + rA.m_iRating, m_iRPoint: Math.max(0, before.rpoint - 10), m_iEXP: expA + rA.m_nEXP });
    const dbB = srv.gs.game.P_GUnitPVP_Season2_GET(Number(b.uid))!;
    expect(dbB).toMatchObject({ rating: before.rating + rb.m_iRating, win: 1, lose: 0, rpoint: before.rpoint + rb.m_iRPoint, apoint: before.apoint + rb.m_iAPoint });
    expect(dbB.max_rating).toBe(Math.max(before.max_rating, dbB.rating));
    expect(srv.gs.game.P_GUnitPVP_Season2_GET(Number(a.uid))).toMatchObject({ rating: before.rating + rA.m_iRating, lose: 1 });
    expect(gsUser(b.uid).unit.saved.exp).toBe(expB + rb.m_nEXP); // WriteUnitInfoToDB
    // the room has the new KRoomUserInfo (ERM_SET_UNIT_INFO_NOT)
    expect(srv.gs.pvp.get(ca.m_RoomInfo.m_RoomUID)!.user(b.uid)!.info.m_iRating).toBe(before.rating + rb.m_iRating);
    expect(gsUser(b.uid).unit.rank).toBe(PVPRANK.ARRANGE); // official matches < 10
    await resultToWait(a, b);

    // play again, a leaves the running game (reason 01) → RP −60 (clamped at 0), AP −5 · AP(rating, win), lose
    b.gs.send(EV.EGS_CHANGE_READY_REQ, { m_bReady: true });
    await body(b.gs, EV.EGS_CHANGE_READY_ACK);
    a.gs.send(EV.EGS_STATE_CHANGE_GAME_START_REQ, { m_sWorldID: 5, m_iDungeonID: 0 });
    expect((await body(a.gs, EV.EGS_STATE_CHANGE_GAME_START_ACK)).m_iOK).toBe(0);
    for (const x of [a, b]) x.gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
    for (const x of [a, b]) await body(x.gs, EV.EGS_PLAY_START_NOT);
    const apBefore = gsUser(a.uid).unit.apoint;
    a.gs.send(EV.EGS_LEAVE_ROOM_REQ, { m_iReason: ERR.NOT_LEAVE_ROOM_REASON_01, m_kResultInfo: make<KDungeonPlayResultInfo>('KDungeonPlayResultInfo', {}) });
    expect((await body(a.gs, EV.EGS_LEAVE_ROOM_ACK)).m_iOK).toBe(0);
    const lu = (await a.gs.wait(EV.EGS_UPDATE_UNIT_INFO_NOT)).body;
    const penalty = 5 * Math.floor(2 * (Math.floor(lu.m_kUnitInfo.m_iRating * 0.01) + 10) + 0.5);
    expect(lu.m_kUnitInfo).toMatchObject({ m_iLose: 2, m_iRPoint: 0, m_iAPoint: Math.max(0, apBefore - penalty) });
    expect(srv.gs.game.P_GUnitPVP_Season2_GET(Number(a.uid))).toMatchObject({ lose: 2, rpoint: 0 });
    // b alone → the game ends for b (no END after 3 s needed)
    expect((await body(b.gs, EV.EGS_END_GAME_PVP_RESULT_DATA_NOT)).m_vecPVPUnitInfo.length).toBe(1);
  }, 30000);
});
