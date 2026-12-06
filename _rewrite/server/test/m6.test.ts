/**
 * Milestone 6 unit tests (doc 18): the PvpMatchResultTable formulas, KUserPvpManager::UpdatePvpResult, the PvP room
 * list helpers and the in-process KPvPRoom (src/game/pvproom.ts) with fake links and a fake clock.
 */
import { describe, expect, test } from 'bun:test';
import {
  MT, PVPRANK, expectOfVictory, kFactorIncrement, ratingIncrement, rPointResult, aPointResult, expResult, aPointPenalty, RPOINT_PENALTY,
  updatePvpResult, type PvpState,
} from '../src/game/pvp';
import {
  PvpRoom, PvpRoomManager, PGT, PCC, PTN, isValidWinKillNum, isValidPvpPlayTime, rebirthTime, openPvpRoomList, changePvpRoomList,
  roomInfoPage, waitingRoom, PVP_DUNGEON_ID, type PvpLink, type UpdatePvpUnitInfo,
} from '../src/game/pvproom';
import { RS, RUS, SS, RT, emptyRoomUserInfo, defaultRoomInfo, roomTypeOfUid } from '../src/game/room';
import { GameData, defaultGameDataDir } from '../src/data/gamedata';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KRoomInfo, KRoomUserInfo, KEGS_USER_UNIT_DIE_REQ } from '../src/proto/gen/types';

const gd = GameData.load(defaultGameDataDir());

// ---- helpers -------------------------------------------------------------------------------------

interface Fake { out: { id: number; body: any }[]; upd: UpdatePvpUnitInfo[]; link: PvpLink; last(id: number): any; all(id: number): any[]; clear(): void }
function fake(): Fake {
  const out: { id: number; body: any }[] = [];
  const upd: UpdatePvpUnitInfo[] = [];
  return {
    out, upd,
    link: {
      send: (id, body) => out.push({ id, body }),
      gameStartNot: n => out.push({ id: EV.EGS_STATE_CHANGE_GAME_START_NOT, body: n }),
      playStartNot: n => out.push({ id: EV.EGS_PLAY_START_NOT, body: n }),
      loadingTimeOut: () => out.push({ id: EV.EGS_GAME_LOADING_TIME_OUT_NOT, body: undefined }),
      banned: () => out.push({ id: EV.EGS_BAN_USER_NOT, body: undefined }),
      updatePvpUnitInfo: i => upd.push(i),
    },
    last(id) { return [...out].reverse().find(x => x.id === id)?.body; },
    all(id) { return out.filter(x => x.id === id).map(x => x.body); },
    clear() { out.length = 0; upd.length = 0; },
  };
}

function userInfo(uid: bigint, o: Partial<KRoomUserInfo> = {}): KRoomUserInfo {
  const e = emptyRoomUserInfo();
  return { ...e, m_nUnitUID: uid, m_ucLevel: 10, m_iRating: 1000, m_fKFactor: 200, m_iOfficialMatchCnt: 0, m_kGameStat: { ...e.m_kGameStat, m_iBaseHP: 1000 }, ...o };
}

function roomReq(o: Partial<KRoomInfo> = {}): KRoomInfo {
  return { ...defaultRoomInfo(), m_RoomType: RT.PVP, m_uiRoomListID: 7, m_iPVPChannelClass: PCC.E1, m_PVPGameType: PGT.TEAM_DEATH, m_WinKillNum: 4, m_fPlayTime: 200, m_RoomName: 'room', m_bPublic: true, ...o };
}

function clock(start = 1_000_000) { const c = { t: start, now: () => c.t, add(ms: number) { c.t += ms; } }; return c; }

const A = 101n, B = 102n, C = 103n, D = 104n;
const die = (killer: bigint, md = killer) => make<KEGS_USER_UNIT_DIE_REQ>('KEGS_USER_UNIT_DIE_REQ', { m_KillerNPCUID: -1, m_KillerUserUnitUID: killer, m_MaxDamageKillerUserUnitUID: md });

/** a room with a (host, RED slot 0) and b (BLUE slot 4); c and d optional */
function setup(o: Partial<KRoomInfo> = {}, users: bigint[] = [A, B], infos: Record<string, Partial<KRoomUserInfo>> = {}) {
  const c = clock();
  const room = new PvpRoom(1n, { relayIP: '1.2.3.4', relayPort: 9000, cnIP: '5.6.7.8', limitsLevel: 80, pvpExpByLevel: lv => lv * 10, now: c.now }, 1);
  const f: Record<string, Fake> = {};
  users.forEach((u, i) => {
    f[String(u)] = fake();
    const info = userInfo(u, infos[String(u)]);
    if (i === 0) expect(room.open(roomReq(o), info, f[String(u)]!.link).iOK).toBe(ERR.NET_OK);
    else expect(room.join(info, f[String(u)]!.link, '', false)).toBe(ERR.NET_OK);
  });
  return { room, c, f: (u: bigint) => f[String(u)]! };
}

/** everybody (or `who`) ready, start, load to 100 → PLAY */
function toPlay(s: ReturnType<typeof setup>, who: bigint[] = [A, B], worldId = 5) {
  for (const u of who) if (u !== A) s.room.changeReady(u, true);
  s.room.gameStart(A, worldId);
  expect(s.f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.NET_OK);
  for (const u of who) s.room.gameLoading(u, 100);
  expect(s.room.state).toBe(RS.PLAY);
}

// ---- formulas ------------------------------------------------------------------------------------

describe('PvpMatchResultTable formulas (doc 18 §5)', () => {
  test('expect of victory / K-factor / rating', () => {
    expect(expectOfVictory(1000, 1000)).toBe(0.5);
    expect(expectOfVictory(1400, 1000)).toBeCloseTo(1 / (1 + Math.pow(10, -1)), 10);
    expect(kFactorIncrement(0, false, true, 1000, 200, false)).toBe(0); // arrange, first match → kf
    expect(kFactorIncrement(5, true, false, 1000, 200, false)).toBe(-40); // (winBefore == win) false → kf · 0.8
    expect(kFactorIncrement(5, true, true, 1000, 200, false)).toBe(0);
    expect(kFactorIncrement(5, true, false, 1000, 200, true)).toBe(48 - 200); // redistribution → the rating table
    expect(kFactorIncrement(30, false, true, 1000, 100, false)).toBe(32 - 100);
    expect(kFactorIncrement(15, false, true, 2400, 100, false)).toBe(12 - 100);
    expect(kFactorIncrement(15, false, true, 1900, 100, false)).toBe(24 - 100);
    expect(kFactorIncrement(15, false, true, 1400, 100, false)).toBe(36 - 100);
    expect(kFactorIncrement(15, false, true, 0, 100, false)).toBe(60 - 100);
    expect(kFactorIncrement(15, false, true, -1, 100, false)).toBe(32 - 100);
    expect(kFactorIncrement(5, true, false, 1000, 0.3, false)).toBe(Math.fround(0.3 * 0.8 - 0.3)); // float
    expect(ratingIncrement(1000, 1000, true, 200, false)).toBe(100);
    expect(ratingIncrement(1000, 1000, false, 200, false)).toBe(-100);
    expect(ratingIncrement(1000, 1000, false, 200, true)).toBe(-50); // arrange teams, lost → × 0.5
    expect(ratingIncrement(1000, 1400, true, 33, false)).toBe(Math.trunc(33 * (1 - expectOfVictory(1000, 1400))));
  });
  test('RP / AP / EXP / penalties', () => {
    expect(rPointResult(1000, 1000, true, 2, 1, 1)).toBe(6 + 2);
    expect(rPointResult(1000, 1000, false, 0, 0, 10)).toBe(-6 - 4);
    expect(rPointResult(1000, 1000, true, 20, 0, 0)).toBe(6 + 12);
    expect(rPointResult(1000, 1000, true, 2, 1, 1, MT.TEAM_DEATH_3_ON_3)).toBe(8 + 2);
    expect(aPointResult(1000, true, 3, 0)).toBe(40); // "else": no kill bonus
    expect(aPointResult(1000, false, 3, 0)).toBe(10);
    expect(aPointResult(1000, true, 3, 0, MT.TEAM_DEATH_3_ON_3)).toBe(220);
    expect(aPointResult(1050, true, 20, 0, MT.TEAM_DEATH_1_ON_1)).toBe((4 + 3) * 20);
    expect(expResult(74, true, 1, 1)).toBe(103); // 74 · 1.4 = 103.6
    expect(expResult(74, false, 0, 0)).toBe(14);
    expect(expResult(100, true, 5, 5, MT.TEAM_DEATH_2_ON_2)).toBe(320);
    expect(RPOINT_PENALTY).toBe(-60);
    expect(aPointPenalty(1000)).toBe(-200);
    expect(aPointPenalty(0)).toBe(-100);
  });
  test('validity / rebirth time', () => {
    expect(isValidWinKillNum(PGT.TEAM, 0)).toBe(true);
    expect(isValidWinKillNum(PGT.TEAM_DEATH, 12)).toBe(true);
    expect(isValidWinKillNum(PGT.TEAM_DEATH, 30)).toBe(false);
    expect(isValidWinKillNum(PGT.SURVIVAL, 9)).toBe(true);
    expect(isValidWinKillNum(PGT.SURVIVAL, 4)).toBe(false);
    expect(isValidPvpPlayTime(PGT.TEAM, 300)).toBe(true);
    expect(isValidPvpPlayTime(PGT.TEAM, 500)).toBe(false);
    expect(isValidPvpPlayTime(PGT.SURVIVAL, 1100)).toBe(true);
    expect(rebirthTime(0, 0, false)).toBe(15);
    expect(rebirthTime(0, 1, false)).toBe(12);
    expect(rebirthTime(10, 0, false)).toBe(30);
    expect(rebirthTime(0, 10, false)).toBe(0);
    expect(rebirthTime(0, 3, true)).toBe(2);
    expect(rebirthTime(0, 4, true)).toBe(0); // 3 ≤ 4 → 0
  });
  test('PvpMatchResultTable EXP data (TW L490–569)', () => {
    expect(gd.pvpExp.size).toBe(80);
    expect(gd.pvpExp.get(1)).toBe(0);
    expect(gd.pvpExp.get(2)).toBe(74);
    expect(gd.pvpExp.get(80)).toBe(35525);
    expect(gd.pvpExp.get(81)).toBeUndefined();
  });
});

describe('KUserPvpManager::UpdatePvpResult (doc 18 §5.4)', () => {
  const base = (o: Partial<PvpState> = {}): PvpState => ({ officialMatch: 0, rating: 1000, maxRating: 1000, rpoint: 50, apoint: 100, winBeforeMatch: false, rankForServer: PVPRANK.B, kFactor: 200, win: 0, lose: 0, ...o });
  const d = (o: Partial<UpdatePvpUnitInfo> = {}): UpdatePvpUnitInfo => ({ exp: 0, rating: 0, rpoint: 0, apoint: 0, kFactorIncrement: 0, win: 0, lose: 0, officialMatch: false, outRoom: false, memberCount: 2, playTime: 60, ...o });
  test('no rank change: RP added and clamped, AP / K-factor clamped, win / lose', () => {
    const s = base();
    updatePvpResult(s, d({ rating: 10, rpoint: 7, apoint: -500, kFactorIncrement: 400, win: 1 }));
    expect(s).toMatchObject({ rating: 1010, maxRating: 1010, rpoint: 57, apoint: 0, kFactor: 500, win: 1, lose: 0, rankForServer: PVPRANK.B });
    updatePvpResult(s, d({ rating: -20, rpoint: -100, kFactorIncrement: -600, lose: 1 }));
    expect(s).toMatchObject({ rating: 990, maxRating: 1010, rpoint: 0, kFactor: 0, lose: 1 });
  });
  test('TW PvpMatchData.lua maxima: RP ≤ 200000, AP ≤ 100000', () => {
    const s = base({ rpoint: 199_990, apoint: 99_995 });
    updatePvpResult(s, d({ rpoint: 50, apoint: 40 }));
    expect(s).toMatchObject({ rpoint: 200_000, apoint: 100_000 });
  });
  test('rank up → RP 0 (the delta is dropped); rank down → the RP of the new rank', () => {
    const s = base();
    updatePvpResult(s, d({ rating: 400, rpoint: 9 }));
    expect(s).toMatchObject({ rating: 1400, rankForServer: PVPRANK.A, rpoint: 0 });
    const t = base({ rating: 1300, rankForServer: PVPRANK.A, rpoint: 10 });
    updatePvpResult(t, d({ rating: -100, rpoint: 5 }));
    expect(t).toMatchObject({ rating: 1200, rankForServer: PVPRANK.B, rpoint: 156 });
  });
  test('rating limits [0, PE_END]; win / lose > 1 rejected; official match count', () => {
    const s = base({ rating: 3290, rankForServer: PVPRANK.SSS });
    updatePvpResult(s, d({ rating: 50 }));
    expect(s.rating).toBe(3300);
    expect(s.maxRating).toBe(3300);
    const t = base({ rating: 10, rankForServer: PVPRANK.E });
    updatePvpResult(t, d({ rating: -50, win: 2 }));
    expect(t).toMatchObject({ rating: 0, win: 0 });
    const o = base();
    updatePvpResult(o, d({ win: 1, officialMatch: true }));
    expect(o).toMatchObject({ officialMatch: 1, winBeforeMatch: true });
    updatePvpResult(o, d({ lose: 1, officialMatch: true, outRoom: true }));
    expect(o).toMatchObject({ officialMatch: 1, winBeforeMatch: false });
  });
});

// ---- room list ---------------------------------------------------------------------------------

describe('PvP channels / room list (doc 18 §2)', () => {
  test('OpenPVPRoomList / ChangePVPRoomList', () => {
    expect(openPvpRoomList(2, 0).iOK).toBe(ERR.ERR_ROOM_LIST_03);
    const r = openPvpRoomList(3, 0);
    expect(r.iOK).toBe(ERR.NET_OK);
    expect(r.connectChannelId).toBe(3);
    expect(r.channels).toEqual([
      { m_iChannelID: 5, m_cPVPChannelClass: PCC.PLAY, m_iMinRating: 0, m_iMaxRating: 3300 },
      { m_iChannelID: 3, m_cPVPChannelClass: PCC.FREE, m_iMinRating: 0, m_iMaxRating: 3300 },
    ]);
    expect(openPvpRoomList(1, 2).iOK).toBe(ERR.NET_OK); // GM
    expect(changePvpRoomList(3, 5)).toBe(ERR.NET_OK);
    expect(changePvpRoomList(3, 7)).toBe(ERR.ERR_CHANNEL_04); // RECRUIT channel
    expect(changePvpRoomList(3, 99)).toBe(ERR.ERR_CHANNEL_04);
    expect(changePvpRoomList(0, 5)).toBe(ERR.ERR_CHANNEL_02);
    expect(changePvpRoomList(3, 4)).toBe(ERR.ERR_CHANNEL_09); // no tournament event
    expect(changePvpRoomList(3, 4, true)).toBe(ERR.NET_OK);
  });
  test('GetRoomInfoPage pages (12 per page) and the list order / filter', () => {
    const mgr = new PvpRoomManager({ relayIP: '', relayPort: 0, cnIP: '', limitsLevel: 80 }, 1);
    const make = (n: number, type: number = PGT.TEAM) => {
      for (let i = 0; i < n; i++) mgr.create().open(roomReq({ m_uiRoomListID: 3, m_iPVPChannelClass: PCC.FREE, m_PVPGameType: type, m_WinKillNum: type === PGT.TEAM ? 0 : 4, m_RoomName: `r${i}` }), userInfo(BigInt(1000 + mgr.rooms.size)), fake().link);
    };
    const page = (view: number, type = -1) => roomInfoPage(mgr.listed(3, type), { m_nViewPage: view, m_cPVPGameType: type });
    expect(page(1)).toMatchObject({ m_iOK: 0, m_nTotalPage: 1, m_nViewPage: 1, m_vRoomInfo: [] });
    make(5);
    expect(page(1).m_nTotalPage).toBe(1); // 5 / 12 = 0 → 1
    expect(page(1).m_vRoomInfo.map(r => r.m_RoomName)).toEqual(['r4', 'r3', 'r2', 'r1', 'r0']); // newest first
    expect(page(1).m_vRoomInfo[0]!.m_iPVPChannelClass).toBe(PCC.FREE); // the list copy has the class
    make(7);
    expect(page(1).m_nTotalPage).toBe(1); // 12
    make(1, PGT.SURVIVAL);
    expect(page(9)).toMatchObject({ m_nTotalPage: 2, m_nViewPage: 2 });
    expect(page(2).m_vRoomInfo.length).toBe(1);
    expect(page(1, PGT.SURVIVAL).m_vRoomInfo.length).toBe(1);
    expect(page(1, PGT.TEAM).m_vRoomInfo.length).toBe(12);
    make(11);
    expect(page(1).m_nTotalPage).toBe(2); // 24
    make(1);
    expect(page(1).m_nTotalPage).toBe(3); // 25
    expect(mgr.listed(5).length).toBe(0);
    for (const r of mgr.rooms.values()) expect(roomTypeOfUid(r.uid)).toBe(RT.PVP);
  });
  test('GetWaitingRoomUID: TEAM rooms only in S_WAIT, the same item mode, rand() % n', () => {
    const s1 = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0, m_fPlayTime: 200 });
    const s2 = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0, m_fPlayTime: 200 }, [C]);
    const s3 = setup({ m_PVPGameType: PGT.TEAM_DEATH, m_bIsItemMode: true }, [D]);
    const rooms = [s1.room, s2.room, s3.room];
    expect(waitingRoom(rooms, PGT.TEAM, false, () => 1)).toBe(s2.room);
    expect(waitingRoom(rooms, PGT.TEAM, false, () => 2)).toBe(s1.room);
    expect(waitingRoom(rooms, PGT.TEAM_DEATH, false, () => 0)).toBeUndefined();
    expect(waitingRoom(rooms, PGT.TEAM_DEATH, true, () => 0)).toBe(s3.room);
    expect(waitingRoom(rooms, 7, false, () => 0)).toBeUndefined();
    toPlay(s1);
    expect(waitingRoom(rooms, PGT.TEAM, false, () => 0)).toBe(s2.room);
  });
});

// ---- the room ----------------------------------------------------------------------------------

describe('KPvPRoom (doc 18 §3–§4)', () => {
  test('open / join: slots, teams, host, ACK fields; errors', () => {
    const s = setup({}, [A, B, C]);
    const { room } = s;
    expect(room.state).toBe(RS.WAIT);
    expect(room.user(A)!.slot).toBe(0);
    expect(room.user(B)!.slot).toBe(4); // the team with more empty slots (BLUE)
    expect(room.user(C)!.slot).toBe(1);
    expect(room.slotInfo().map(x => x.m_TeamNum)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(room.slotInfoOf(0)).toMatchObject({ m_SlotState: SS.WAIT, m_bHost: true, m_bReady: true });
    expect(room.slotInfoOf(2).m_SlotState).toBe(SS.EMPTY);
    expect(room.roomInfo()).toMatchObject({ m_RoomType: RT.PVP, m_iPVPChannelClass: -1, m_iDungeonID: PVP_DUNGEON_ID, m_MaxSlot: 8, m_JoinSlot: 3 });
    expect(s.f(A).last(EV.EGS_JOIN_ROOM_NOT)).toBeUndefined(); // joinNot is called by the GS after the ACK
    room.joinNot(C);
    expect(s.f(A).last(EV.EGS_JOIN_ROOM_NOT).m_JoinSlot.m_kRoomUserInfo.m_nUnitUID).toBe(C);
    // a private room / full / BaseHP 0 / official
    room.changePublic(A, false, 'pw');
    expect(s.f(A).last(EV.EGS_CHANGE_PVP_ROOM_PUBLIC_ACK)).toEqual({ m_bPublic: false, m_iOK: 0 });
    expect(s.f(B).last(EV.EGS_CHANGE_PVP_ROOM_PUBLIC_NOT)).toEqual({ m_bPublic: false });
    expect(room.join(userInfo(D), fake().link, 'x', false)).toBe(ERR.ERR_ROOM_04);
    expect(room.join(userInfo(D), fake().link, 'x', true)).toBe(ERR.NET_OK); // invitation
    expect(room.join(userInfo(105n, { m_kGameStat: { ...emptyRoomUserInfo().m_kGameStat, m_iBaseHP: 0 } }), fake().link, 'pw', false)).toBe(ERR.ERR_ROOM_30);
    for (let i = 0; i < 4; i++) expect(room.join(userInfo(BigInt(110 + i)), fake().link, 'pw', false)).toBe(ERR.NET_OK);
    expect(room.join(userInfo(120n), fake().link, 'pw', false)).toBe(ERR.ERR_ROOM_03);
    const off = setup({ m_iPVPChannelClass: PCC.OFFICIAL }, [A]);
    expect(off.room.join(userInfo(B), fake().link, '', false)).toBe(ERR.ERR_ROOM_53);
    // TOURNAMENT (not SURVIVAL): slots 2, 3, 6, 7 closed
    const t = setup({ m_iPVPChannelClass: PCC.TOURNAMENT }, [A]);
    expect(t.room.numOpenSlot()).toBe(4);
    expect(t.room.slotInfoOf(6).m_SlotState).toBe(SS.CLOSE);
  });

  test('host options: map / win kill / play time / name / slot open (team balance) / ban; non-host → ERR_ROOM_08', () => {
    const s = setup({}, [A, B]);
    const { room, f } = s;
    room.changeMap(B, 3);
    expect(f(B).last(EV.EGS_CHANGE_MAP_ACK).m_iOK).toBe(ERR.ERR_ROOM_08);
    room.changeMap(A, 3);
    expect(f(B).last(EV.EGS_CHANGE_MAP_NOT)).toEqual({ m_WorldID: 3 });
    room.changeWinKill(A, 5);
    expect(f(A).last(EV.EGS_CHANGE_WINNING_NUM_KILL_ACK).m_iOK).toBe(ERR.ERR_ROOM_47);
    room.changeWinKill(A, 8);
    expect(f(B).last(EV.EGS_CHANGE_WINNING_NUM_KILL_NOT)).toEqual({ m_iWinKillNum: 8 });
    room.changePlayTime(A, 300);
    expect(f(A).last(EV.EGS_CHANGE_PLAY_TIME_LIMIT_ACK).m_iOK).toBe(ERR.ERR_ROOM_30);
    room.changePlayTime(A, 500);
    expect(room.playTimeLimit).toBe(500);
    room.changeName(A, 'new');
    expect(f(B).last(EV.EGS_CHANGE_PVP_ROOM_NAME_NOT)).toEqual({ m_wstrRoomName: 'new' });
    expect(f(A).last(EV.EGS_CHANGE_PVP_ROOM_NAME_ACK)).toEqual({ m_wstrRoomName: 'new', m_iOK: 0 });
    room.changePublic(B, true, '');
    expect(f(B).last(EV.EGS_CHANGE_PVP_ROOM_PUBLIC_ACK).m_iOK).toBe(ERR.ERR_ROOM_08); // M6-8: its own ACK id
    // close slot 2 → the first open empty slot of the other half (5; 4 is b's) closes too
    room.changeSlotOpen(A, 2, SS.CLOSE);
    expect(f(B).last(EV.EGS_CHANGE_SLOT_OPEN_NOT)).toEqual({ m_SlotIndex: 2, m_SlotState: SS.CLOSE, m_TeamBalanceSlotIndex: 5 });
    expect(room.numOpenSlot()).toBe(6);
    room.changeSlotOpen(A, 4, SS.CLOSE); // occupied
    expect(f(A).last(EV.EGS_CHANGE_SLOT_OPEN_ACK).m_iOK).toBe(ERR.ERR_SLOT_02);
    room.changeSlotOpen(A, 2, SS.EMPTY);
    expect(f(B).last(EV.EGS_CHANGE_SLOT_OPEN_NOT).m_TeamBalanceSlotIndex).toBe(5);
    expect(room.numOpenSlot()).toBe(8);
    // team change / ready / pit in
    room.changeTeamReq(B, PTN.RED);
    expect(f(A).last(EV.EGS_CHANGE_TEAM_NOT)).toEqual({ m_UnitUID: B, m_TeamNum: PTN.RED, m_SwapSlotIndex: 1 });
    room.changeReady(B, true);
    expect(f(A).last(EV.EGS_CHANGE_READY_NOT)).toEqual({ m_UnitUID: B, m_bReady: true });
    room.changePitIn(B, true);
    expect(f(A).last(EV.EGS_CHANGE_PITIN_NOT)).toEqual({ m_UnitUID: B, m_bPitIn: true });
    // ban
    room.ban(A, 999n);
    expect(f(A).last(EV.EGS_BAN_USER_ACK).m_iOK).toBe(ERR.ERR_SLOT_05);
    room.ban(A, B);
    expect(f(A).last(EV.EGS_BAN_USER_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(f(B).last(EV.EGS_BAN_USER_NOT)).toBeUndefined(); // banned() is a link call
    expect(f(B).out.some(x => x.id === EV.EGS_BAN_USER_NOT)).toBe(true);
    expect(f(A).last(EV.EGS_LEAVE_ROOM_NOT).m_iUnitUID).toBe(B);
    expect(room.user(B)).toBeUndefined();
  });

  test('game start checks, loading → PLAY_START_NOT, a non-ready user stays out', () => {
    const s = setup({}, [A, B, C]);
    const { room, f } = s;
    room.gameStart(B, 5);
    expect(f(B).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_08);
    room.gameStart(A, 5);
    expect(f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_12); // only the host is ready
    room.changeReady(C, true); // c is RED like the host
    room.gameStart(A, 5);
    expect(f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_12); // nobody ready in BLUE
    room.changeReady(B, true);
    room.changeReady(C, false);
    room.gameStart(A, 0);
    expect(f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_36);
    room.gameStart(A, 5);
    expect(f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.NET_OK);
    const not = f(C).last(EV.EGS_STATE_CHANGE_GAME_START_NOT);
    expect(not).toMatchObject({ m_cRoomState: RS.LOAD, m_iGameType: PGT.TEAM_DEATH, m_sWorldID: 5 });
    expect(room.user(C)!.state).toBe(RUS.INIT);
    room.gameLoading(C, 50);
    expect(f(C).last(EV.EGS_GAME_LOADING_ACK).m_iOK).toBe(ERR.ERR_ROOM_13);
    room.gameLoading(A, 100);
    expect(f(B).last(EV.EGS_GAME_LOADING_NOT)).toEqual({ m_iUnitUID: A, m_iLoadingProgress: 100 });
    expect(room.state).toBe(RS.LOAD);
    room.gameLoading(B, 100);
    expect(room.state).toBe(RS.PLAY);
    expect(f(A).all(EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT).length).toBe(1);
    expect(f(C).last(EV.EGS_PLAY_START_NOT)).toMatchObject({ m_RoomState: RS.PLAY, m_iDungeonID: PVP_DUNGEON_ID });
    expect(room.remaining).toBe(200);
    // TEAM: uneven teams → ERR_ROOM_11; not all ready → ERR_ROOM_10
    const t = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0 }, [A, B, C]);
    t.room.gameStart(A, 5);
    expect(t.f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_11);
    t.room.changeTeamReq(C, PTN.BLUE);
    t.room.join(userInfo(D), fake().link, '', false);
    t.room.gameStart(A, 5);
    expect(t.f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.ERR_ROOM_10);
    // a GM host starts anyway (everybody ready)
    const g = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0 }, [A, B, C], { [String(A)]: { m_cAuthLevel: 2 } });
    g.room.gameStart(A, 5);
    expect(g.f(A).last(EV.EGS_STATE_CHANGE_GAME_START_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(g.room.playing().length).toBe(3);
  });

  test('TEAM_DEATH: kills, rebirth timing, the end after 3 s, the result with rating / RP / AP / EXP, back to WAIT', () => {
    const s = setup({}, [A, B, C]);
    const { room, f, c } = s;
    toPlay(s, [A, B]);
    room.userUnitDie(A, die(B));
    expect(f(A).last(EV.EGS_USER_UNIT_DIE_ACK)).toEqual({ m_fReBirthTime: 12, m_iOK: 0, m_VP: 0, m_EXP: 0 }); // 15 + (0 − 1) · 3
    expect(f(B).last(EV.EGS_USER_UNIT_DIE_ACK)).toEqual({ m_fReBirthTime: 0, m_iOK: 0, m_VP: 0, m_EXP: 0 });
    expect(f(C).last(EV.EGS_USER_UNIT_DIE_NOT)).toEqual({ m_KillerNPCUID: -1, m_KillerUserUnitUID: B, m_MaxDamageKillerUserUnitUID: B, m_KilledUserUnitUID: A });
    expect(f(C).last(EV.EGS_CURRENT_TEAM_KILL_SCORE_NOT)).toEqual({ m_RedTeamKill: 0, m_BlueTeamKill: 1 });
    expect(f(C).last(EV.EGS_CURRENT_KILL_SCORE_NOT).m_mapKillScore.get(B)).toEqual([1, 0]);
    // rebirth: DIE_COMPLETE + 12 s
    room.userUnitDieComplete(A);
    expect(f(B).last(EV.EGS_USER_UNIT_DIE_COMPLETE_NOT)).toEqual({ m_UnitUID: A });
    room.rebirthPos(A, 3);
    c.add(11_000); room.tick();
    expect(f(B).last(EV.EGS_USER_UNIT_RE_BIRTH_NOT)).toBeUndefined();
    c.add(1_000); room.tick();
    expect(f(B).last(EV.EGS_USER_UNIT_RE_BIRTH_NOT)).toEqual({ m_UserUnitUID: A, m_StartPosIndex: 0 }); // the position at the death
    expect(f(A).last(EV.EGS_REMAINING_PLAY_TIME_NOT)).toBe(189); // 11 s since the last notice; the next one after 5 s
    // an unknown killer: ERR_SLOT_07 and −1 in the NOT
    room.userUnitDie(A, die(999n));
    expect(f(A).last(EV.EGS_USER_UNIT_DIE_ACK).m_iOK).toBe(ERR.ERR_SLOT_07);
    expect(f(B).last(EV.EGS_USER_UNIT_DIE_NOT).m_KillerUserUnitUID).toBe(-1n);
    for (let i = 0; i < 3; i++) room.userUnitDie(A, die(B));
    expect(room.endPlayReserved).toBe(true);
    expect(room.isAbleToIntrude()).toBe(ERR.ERR_ROOM_29);
    c.add(2_000); room.tick();
    expect(room.state).toBe(RS.PLAY);
    c.add(1_000); room.tick();
    expect(room.state).toBe(RS.RESULT);
    expect(f(A).last(EV.EGS_END_GAME_NOT)).toMatchObject({ m_cRoomState: RS.PLAY, m_iWinTeam: -1 }); // DecideWinTeam before S_RESULT
    expect(f(C).last(EV.EGS_END_GAME_NOT)).toBeUndefined(); // not playing
    const r = f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
    expect(f(C).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT)).toBeUndefined();
    expect(r).toMatchObject({ m_cWinTeam: PTN.BLUE, m_bIsDrawn: false, m_iGameType: PGT.TEAM_DEATH, m_iPlayTime: 15 });
    expect(r.m_vecPVPUnitInfo.map((x: any) => [x.m_UnitUID, x.m_nRanking, x.m_bWin, x.m_bIsMVP])).toEqual([[B, 1, true, false], [A, 2, false, false]]);
    const rb = r.m_vecPVPUnitInfo[0], ra = r.m_vecPVPUnitInfo[1];
    expect(rb).toMatchObject({ m_nKillNum: 4, m_nMDKillNum: 4, m_nDeathNum: 0, m_iRating: 100, m_iRPoint: 6 + 8, m_iAPoint: 40, m_fKFactorIncrement: 0, m_nEXP: 160 });
    expect(ra).toMatchObject({ m_nKillNum: 0, m_nDeathNum: 5, m_iRating: -50, m_iRPoint: -6 - 4, m_iAPoint: 10, m_nEXP: 20 });
    expect(f(B).upd).toEqual([{ exp: 160, rating: 100, rpoint: 14, apoint: 40, kFactorIncrement: 0, win: 1, lose: 0, officialMatch: false, outRoom: false, memberCount: 3, playTime: 15 }]);
    expect(f(A).upd[0]).toMatchObject({ exp: 20, rating: -50, rpoint: -10, apoint: 10, win: 0, lose: 1 });
    // result → WAIT
    room.stateChangeResult(B);
    expect(f(B).last(EV.EGS_STATE_CHANGE_RESULT_ACK).m_iOK).toBe(ERR.ERR_ROOM_08);
    room.stateChangeResult(A);
    expect(f(B).last(EV.EGS_STATE_CHANGE_RESULT_NOT).m_cRoomState).toBe(RS.RESULT);
    room.resultSuccess(A);
    expect(room.state).toBe(RS.RESULT);
    room.resultSuccess(B);
    expect(room.state).toBe(RS.WAIT);
    expect(f(C).last(EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT).m_RoomInfo.m_RoomState).toBe(RS.WAIT);
    expect(room.members().map(m => [m.state, m.ready])).toEqual([[RUS.INIT, true], [RUS.INIT, false], [RUS.INIT, false]]);
  });

  test('FREE channel: every reward 0, no win / lose', () => {
    const s = setup({ m_uiRoomListID: 3, m_iPVPChannelClass: PCC.FREE });
    toPlay(s);
    for (let i = 0; i < 4; i++) s.room.userUnitDie(B, die(A));
    s.c.add(3_000); s.room.tick();
    const r = s.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
    expect(r.m_cWinTeam).toBe(PTN.RED);
    for (const x of r.m_vecPVPUnitInfo) expect([x.m_iRating, x.m_iRPoint, x.m_iAPoint, x.m_fKFactorIncrement, x.m_nEXP]).toEqual([0, 0, 0, 0, 0]);
    expect(r.m_vecPVPUnitInfo[0].m_bWin).toBe(true);
    for (const u of [A, B]) expect(s.f(u).upd[0]).toMatchObject({ exp: 0, rating: 0, rpoint: 0, apoint: 0, win: 0, lose: 0 });
  });

  test('M6-6: the team ratings of a normal room are 0 → E 0.5 whatever the unit ratings', () => {
    const s = setup({}, [A, B], { [String(A)]: { m_iRating: 2000, m_fKFactor: 40 }, [String(B)]: { m_iRating: 500, m_fKFactor: 40 } });
    toPlay(s);
    for (let i = 0; i < 4; i++) s.room.userUnitDie(B, die(A));
    s.c.add(3_000); s.room.tick();
    const r = s.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
    const [ra, rb] = [A, B].map(u => r.m_vecPVPUnitInfo.find((x: any) => x.m_UnitUID === u));
    expect(ra.m_iRating).toBe(20); // 40 · (1 − 0.5)
    expect(rb.m_iRating).toBe(-10); // 40 · (0 − 0.5) · 0.5 (arrange, lost)
    expect(ra.m_iRPoint).toBe(6 + 8); // max(12 · 0.5, −6) + min(12, 4 + 4 − 0)
  });

  test('TEAM: DecideWinTeam by HP % then the lower average level; the level cap → no EXP', () => {
    const run = (hpA: number, hpB: number, lvA = 10, lvB = 10) => {
      const s = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0 }, [A, B], { [String(A)]: { m_ucLevel: lvA }, [String(B)]: { m_ucLevel: lvB } });
      toPlay(s);
      s.room.myUserUnitInfo(A, s.room.user(A)!.info, hpA);
      expect(s.f(B).last(EV.EGS_CHANGE_USER_INFO_NOT)).toMatchObject({ m_iUnitUID: A });
      s.room.myUserUnitInfo(B, s.room.user(B)!.info, hpB);
      return s.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
    };
    expect(run(800, 500).m_cWinTeam).toBe(PTN.RED);
    expect(run(500, 800).m_cWinTeam).toBe(PTN.BLUE);
    expect(run(500, 500, 12, 11).m_cWinTeam).toBe(PTN.BLUE); // the lower average level
    expect(run(500, 500).m_cWinTeam).toBe(PTN.RED); // all equal → the first team
    const capped = run(800, 500, 80, 10);
    expect(capped.m_vecPVPUnitInfo.find((x: any) => x.m_UnitUID === A).m_nEXP).toBe(0);
  });

  test('SURVIVAL: ranking (MD kill, kill), the top half wins, rewards 0; an early one-player end is a draw', () => {
    const s = setup({ m_PVPGameType: PGT.SURVIVAL, m_WinKillNum: 3 }, [A, B, C, D]);
    expect(s.room.itemMode).toBe(true);
    expect(s.room.slotInfo().map(x => x.m_TeamNum)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    toPlay(s, [A, B, C, D]);
    s.room.userUnitDie(B, die(C, D));
    s.room.userUnitDie(A, die(C));
    s.room.userUnitDie(B, die(C));
    expect(s.room.endPlayReserved).toBe(true);
    s.c.add(3_000); s.room.tick();
    const r = s.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT);
    expect(r.m_cWinTeam).toBe(PTN.NONE);
    expect(r.m_vecPVPUnitInfo.map((x: any) => [x.m_UnitUID, x.m_nRanking, x.m_bWin])).toEqual([[C, 1, true], [D, 2, true], [A, 3, false], [B, 4, false]]);
    for (const x of r.m_vecPVPUnitInfo) expect([x.m_iRating, x.m_iRPoint, x.m_iAPoint, x.m_nEXP]).toEqual([0, 0, 0, 0]);
    // two players, one leaves at once → one result unit, < 30 s → draw
    const t = setup({ m_PVPGameType: PGT.SURVIVAL, m_WinKillNum: 3 }, [A, B]);
    toPlay(t);
    t.room.leave(B, ERR.NOT_LEAVE_ROOM_REASON_00);
    expect(t.room.state).toBe(RS.RESULT);
    expect(t.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT).m_bIsDrawn).toBe(true);
  });

  test('leaving a running game: penalties (Result_*_BREAK), LEAVE_GAME back to the slot', () => {
    // TEAM_DEATH, E1, reason 01 → RP −60, AP −5 · AP(rating, win), lose 1, out of the room
    const s = setup({}, [A, B, C, D]);
    toPlay(s, [A, B, C, D]);
    const ackB = s.room.leave(B, ERR.NOT_LEAVE_ROOM_REASON_01);
    expect(ackB.m_iOK).toBe(ERR.NET_OK);
    expect(s.f(B).upd).toEqual([{ exp: 0, rating: 0, rpoint: -60, apoint: -200, kFactorIncrement: 0, win: 0, lose: 1, officialMatch: false, outRoom: true, memberCount: 4, playTime: 0 }]);
    expect(s.f(A).last(EV.EGS_LEAVE_ROOM_NOT)).toMatchObject({ m_iUnitUID: B, m_iReason: ERR.NOT_LEAVE_ROOM_REASON_01, m_cRoomState: RS.PLAY });
    // reason 00 in TEAM_DEATH: no penalty
    s.room.leave(D, ERR.NOT_LEAVE_ROOM_REASON_00);
    expect(s.f(D).upd).toEqual([]);
    // RED a + c vs nobody in BLUE → the game ends at once
    expect(s.room.state).toBe(RS.RESULT);
    // reason 23 → lose only
    const t = setup({}, [A, B, C]);
    toPlay(t, [A, B, C]);
    t.room.leave(C, ERR.NOT_LEAVE_ROOM_REASON_23);
    expect(t.f(C).upd[0]).toMatchObject({ rpoint: 0, apoint: 0, lose: 1 });
    // LEAVE_GAME in TEAM: lose 1 only, the unit goes back to its slot (S_INIT), the room keeps going
    const g = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0 }, [A, B, C, D]); // RED a, c; BLUE b, d
    toPlay(g, [A, B, C, D]);
    g.room.leaveGame(D);
    expect(g.f(D).last(EV.EGS_LEAVE_GAME_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(g.f(D).upd[0]).toMatchObject({ rpoint: 0, apoint: 0, lose: 1, outRoom: false });
    expect(g.f(A).last(EV.EGS_LEAVE_GAME_NOT)).toMatchObject({ m_iUnitUID: D, m_cRoomState: RS.PLAY });
    expect(g.room.user(D)!.state).toBe(RUS.INIT);
    g.room.leaveGame(D);
    expect(g.f(D).last(EV.EGS_LEAVE_GAME_ACK).m_iOK).toBe(ERR.ERR_ROOM_19);
    // the host leaves the game → a playing member becomes host
    g.room.leaveGame(A);
    expect(g.room.user(A)!.host).toBe(false);
    expect(g.room.members().find(m => m.host)!.isPlaying()).toBe(true);
  });

  test('intrusion (TEAM_DEATH) and its limits', () => {
    const s = setup({ m_WinKillNum: 8 }, [A, B, C]);
    toPlay(s, [A, B]);
    s.room.userUnitDie(A, die(B));
    s.room.stateChangeGameIntrude(C);
    expect(s.f(C).last(EV.EGS_STATE_CHANGE_GAME_INTRUDE_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(s.f(A).last(EV.EGS_STATE_CHANGE_GAME_INTRUDE_NOT)).toMatchObject({ m_RoomState: RS.PLAY });
    s.room.stateChangeGameIntrude(C);
    expect(s.f(C).last(EV.EGS_STATE_CHANGE_GAME_INTRUDE_ACK).m_iOK).toBe(ERR.ERR_ROOM_18);
    s.room.intrudeStart(C, 2);
    expect(s.f(C).last(EV.EGS_INTRUDE_START_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(s.f(A).last(EV.EGS_INTRUDE_START_NOT)).toMatchObject({ m_StartPosIndex: 2, m_bObserver: false });
    expect(s.f(C).last(EV.EGS_CURRENT_TEAM_KILL_SCORE_NOT)).toEqual({ m_RedTeamKill: 0, m_BlueTeamKill: 1 });
    expect(s.room.user(C)!.state).toBe(RUS.PLAY);
    // TEAM rooms cannot be entered while playing
    const t = setup({ m_PVPGameType: PGT.TEAM, m_WinKillNum: 0 }, [A, B]);
    toPlay(t);
    expect(t.room.join(userInfo(C), fake().link, '', false)).toBe(ERR.ERR_ROOM_09);
  });

  test('Tick: loading time out, remaining play time, time out', () => {
    // AuthLevel ≥ 1 never times out; a unit at 100 % is still in S_LOAD until everybody is loaded
    const s = setup({}, [A, B], { [String(A)]: { m_cAuthLevel: 1 } });
    s.room.changeReady(B, true);
    s.room.gameStart(A, 5);
    s.room.gameLoading(A, 100);
    s.c.add(59_999); s.room.tick();
    expect(s.room.user(B)).toBeDefined();
    s.c.add(1); s.room.tick();
    expect(s.f(B).out.some(x => x.id === EV.EGS_GAME_LOADING_TIME_OUT_NOT)).toBe(true);
    expect(s.room.user(B)).toBeUndefined();
    expect(s.f(A).last(EV.EGS_LEAVE_ROOM_NOT).m_iUnitUID).toBe(B);
    // the remaining one is alone in PLAY → TEAM_DEATH ends at once
    expect(s.room.state).toBe(RS.RESULT);

    const t = setup({ m_fPlayTime: 50 }, [A, B]);
    toPlay(t);
    for (let i = 0; i < 9; i++) { t.c.add(5_000); t.room.tick(); }
    expect(t.f(A).all(EV.EGS_REMAINING_PLAY_TIME_NOT)).toEqual([45, 40, 35, 30, 25, 20, 15, 10, 5]);
    t.c.add(5_000); t.room.tick();
    expect(t.f(A).all(EV.EGS_PLAY_TIME_OUT_NOT).length).toBe(1);
    t.c.add(5_000); t.room.tick();
    expect(t.f(A).all(EV.EGS_PLAY_TIME_OUT_NOT).length).toBe(1);
    // the clients then report → EndPlay
    t.room.myUserUnitInfo(A, t.room.user(A)!.info, 1000);
    t.room.myUserUnitInfo(B, t.room.user(B)!.info, 100);
    expect(t.room.state).toBe(RS.RESULT);
    expect(t.f(A).last(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT).m_cWinTeam).toBe(PTN.RED); // 0 : 0, HP 100 % vs 10 %
  });

  test('manager: empty rooms are dropped on the tick', () => {
    const mgr = new PvpRoomManager({ relayIP: '', relayPort: 0, cnIP: '', limitsLevel: 80 }, 1);
    const r = mgr.create();
    r.open(roomReq(), userInfo(A), fake().link);
    expect(mgr.roomOfUnit(A)).toBe(r);
    r.leave(A, ERR.NOT_LEAVE_ROOM_REASON_00);
    expect(r.state).toBe(RS.CLOSE);
    mgr.tick();
    expect(mgr.rooms.size).toBe(0);
  });
});
