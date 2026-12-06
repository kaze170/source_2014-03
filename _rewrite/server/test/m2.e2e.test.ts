/**
 * Milestone 2 end to end (doc 14): quick start with the start count, NPC EXP / drops / spirit, pickup, END_GAME →
 * result → UPDATE_UNIT_INFO → RESULT_SUCCESS → return to field, DB writes; entry checks; leave penalty.
 * The GS rand() is fixed to 0 (U13).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, leaveRoom, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KEGS_NPC_UNIT_DIE_REQ, KDungeonPlayResultInfo } from '../src/proto/gen/types';
import { makeMachineID } from '../src/util/strfilter';
import { RS, TN } from '../src/game/room';
import { newItemInfo } from '../src/game/inventory';

const MID = makeMachineID(Uint8Array.from([2, 4, 6, 8, 10, 12, 14, 2, 4, 6, 8, 10, 12, 14]));
const HOST = '127.0.0.1';
const DUNGEON = 30000;
const RNG0 = { rand: () => 0, roulette: () => 0 };
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); (srv.gs as any).rng = RNG0; });
afterAll(() => srv?.cleanup());

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const body = async (gs: TestConn, id: number, ms = 5000) => (await gs.wait(id, ms)).body;

async function villageUnit(id: string, nick: string) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, 1);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, uid);
  return { gs: r.gs, uid, v };
}

/** 892 → 909(3) → 893 → 909(2) → 909(1) → 336 → loading → stage 0 / sub 0 */
async function quickStart(gs: TestConn, dungeonId = DUNGEON) {
  gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: dungeonId, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
  const c3 = await body(gs, EV.EGS_GAME_START_TIME_COUNT_NOT);
  const ack = await body(gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK);
  const c2 = await body(gs, EV.EGS_GAME_START_TIME_COUNT_NOT);
  const c1 = await body(gs, EV.EGS_GAME_START_TIME_COUNT_NOT);
  const start = await body(gs, EV.EGS_PARTY_GAME_START_NOT);
  gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
  expect((await body(gs, EV.EGS_GAME_LOADING_ACK)).m_iOK).toBe(0);
  const playStart = await body(gs, EV.EGS_PLAY_START_NOT);
  gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
  expect((await body(gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(0);
  const stage = await body(gs, EV.EGS_DUNGEON_STAGE_LOAD_NOT);
  gs.send(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ);
  await body(gs, EV.EGS_DUNGEON_STAGE_START_NOT);
  gs.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, { m_iSubStageID: 0 });
  await body(gs, EV.EGS_DUNGEON_SUB_STAGE_OPEN_NOT);
  gs.send(EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ, { m_iSubStageID: 0 });
  await body(gs, EV.EGS_DUNGEON_SUB_STAGE_START_NOT);
  return { c3, ack, c2, c1, start, playStart, stage };
}

const dieReq = (npcUid: number) => make<KEGS_NPC_UNIT_DIE_REQ>('KEGS_NPC_UNIT_DIE_REQ', {
  m_nDieNPCUID: npcUid, m_cNpcDieState: 1, m_uiAttUnit: 0n, m_iNpcMaxHP: 100, m_mapDamageByUser: new Map(),
});

describe('normal dungeon solo (doc 14)', () => {
  test('quick start → NPC drops → pickup → END_GAME → result → return to field; DB', async () => {
    const f = await villageUnit('m2_full', 'Solo01');
    const u = gsUser(f.uid);
    const spirit0 = u.unit.spirit;
    const q = await quickStart(f.gs);
    expect(q.c3).toEqual({ m_iRoomUID: 0n, m_cSecondCount: 3, m_bIsDungeonRoom: true });
    expect(q.ack.m_iOK).toBe(0);
    expect(q.c2.m_cSecondCount).toBe(2);
    expect(q.c1.m_cSecondCount).toBe(1);
    expect(q.c2.m_iRoomUID).toBe(q.start.m_RoomInfo.m_RoomUID);
    expect(q.start.m_RoomInfo.m_iDungeonID).toBe(DUNGEON);
    expect(q.start.m_RoomInfo.m_fPlayTime).toBe(19999);
    expect(q.start.m_RoomInfo.m_RoomName).toBe('혼자 하는 던전');
    expect(u.state).toBe(8); // S_ROOM
    expect(u.unit.dungeonPlay.get(DUNGEON).m_iPlayTimes).toBe(1);

    // NPC 201 (EXP NPC): NPC_DIE_NOT with EXP, drops, spirit
    const npcs = [...q.stage.m_mapNPCData.get(0).m_NPCList].filter((n: any) => n.m_NPCID === 201);
    f.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(npcs[0].m_UID));
    expect((await body(f.gs, EV.EGS_NPC_UNIT_DIE_ACK)).m_iOK).toBe(0);
    const die = await body(f.gs, EV.EGS_NPC_UNIT_DIE_NOT);
    const exp = die.m_EXPList.get(f.uid).m_iEXP;
    expect(exp).toBeGreaterThan(0);
    const drop = await body(f.gs, EV.EGS_DROP_ITEM_NOT);
    const sp = await body(f.gs, EV.EGS_DECREASE_SPIRIT_NOT);
    expect(sp.m_iSpirit).toBe(spirit0 - Math.trunc(40 / 6));
    expect(u.unit.exp).toBe(exp);

    // pickup an ED bag
    const bag = drop.m_DropItemDataList.find((d: any) => d.m_iItemID === 127000);
    const ed0 = u.unit.ed;
    f.gs.send(EV.EGS_GET_ITEM_REQ, { m_iDropItemUID: bag.m_iDropItemUID, m_kItemInfo: newItemInfo({ m_iItemID: 127000 }) });
    expect((await body(f.gs, EV.EGS_GET_ITEM_ACK)).m_iOK).toBe(0);
    const got = await body(f.gs, EV.EGS_GET_ITEM_NOT);
    expect(u.unit.ed).toBe(ed0 + got.m_iTotalED);
    // pickup an item → GET_ITEM_REALTIME_NOT with the new slot
    const item = drop.m_DropItemDataList.find((d: any) => d.m_iItemID !== 127000 && srv.gs.gd.items.get(d.m_iItemID)?.type !== 9);
    if (item) {
      f.gs.send(EV.EGS_GET_ITEM_REQ, { m_iDropItemUID: item.m_iDropItemUID, m_kItemInfo: newItemInfo({ m_iItemID: item.m_iItemID }) });
      expect((await body(f.gs, EV.EGS_GET_ITEM_ACK)).m_iOK).toBe(0);
      const rt = await body(f.gs, EV.EGS_GET_ITEM_REALTIME_NOT);
      expect(rt.m_vecKInventorySlotInfo.some((s: any) => s.m_kItemInfo.m_iItemID === item.m_iItemID)).toBe(true);
      const rows = srv.game.P_GItem_ItemList_SEL(Number(f.uid));
      expect(rows.some(r => r.item_id === item.m_iItemID)).toBe(true);
    }

    // END_GAME (win) → MY_USER_UNIT_INFO → result data + UPDATE_UNIT_INFO
    f.gs.send(EV.EGS_END_GAME_REQ, { m_iWinTeam: TN.RED });
    expect((await body(f.gs, EV.EGS_END_GAME_ACK)).m_iOK).toBe(0);
    expect((await body(f.gs, EV.EGS_END_GAME_NOT)).m_iWinTeam).toBe(TN.RED);
    f.gs.send(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ, { m_kMyPlayResult: make<KDungeonPlayResultInfo>('KDungeonPlayResultInfo', { m_TotalScore: 777 }) });
    await body(f.gs, EV.EGS_CHANGE_USER_INFO_NOT);
    expect((await body(f.gs, EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK)).m_iOK).toBe(0);
    const rd = await body(f.gs, EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT);
    expect(rd.m_bIsWin).toBe(true);
    const me = rd.m_vecDungeonUnitInfo[0];
    expect(me.m_nEXP).toBe(exp);
    const upd = await body(f.gs, EV.EGS_UPDATE_UNIT_INFO_NOT);
    expect(upd.m_bGameEnd).toBe(true);
    expect(upd.m_kUnitInfo.m_iEXP).toBe(exp + me.m_nClearBonusEXP + me.m_nRankBonusEXP);
    expect(upd.m_kUnitInfo.m_mapDungeonClear.get(DUNGEON).m_iMaxScore).toBe(777);
    expect(upd.m_kUnitInfo.m_mapDungeonPlay.get(DUNGEON)).toMatchObject({ m_iPlayTimes: 1, m_iClearTimes: 1 });

    // RESULT_SUCCESS → RESULT_ALL_UNIT_SUCCESS_NOT, room back to WAIT
    f.gs.send(EV.EGS_RESULT_SUCCESS_REQ, {});
    expect(await body(f.gs, EV.EGS_RESULT_SUCCESS_ACK)).toEqual({ m_iOK: 0, m_iDungeonID: DUNGEON });
    const all = await body(f.gs, EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT);
    expect(all.m_kReturnToFieldInfo.m_iReturnToFieldUnitUID).toBe(f.uid);
    expect(srv.gs.rooms.get(q.start.m_RoomInfo.m_RoomUID)!.state).toBe(RS.WAIT);

    // DB: EXP / level / ED, clear, play
    const row = srv.game.gup_get_unit_info_by_unituid(Number(f.uid))!;
    expect(row.exp).toBe(u.unit.exp);
    expect(row.ed).toBe(u.unit.ed);
    expect(row.spirit).toBe(u.unit.spirit);
    expect(srv.game.gup_get_dungeon_clear(Number(f.uid)).map(r => [r.dungeon_id, r.max_score])).toEqual([[DUNGEON, 777]]);
    expect(srv.game.dungeonPlayList(Number(f.uid))).toEqual([{ dungeon_id: DUNGEON, play_times: 1, clear_times: 1 }]);

    // back to the village (existing flow: STATE_CHANGE_FIELD from S_ROOM leaves the room silently)
    f.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: f.v.mapId, m_bUseWarpItem: false });
    expect((await body(f.gs, EV.EGS_STATE_CHANGE_FIELD_ACK)).m_iOK).toBe(0);
    expect(u.roomUid).toBe(0n);
  }, 20_000);

  test('entry checks: no spirit → ERR_ROOM_27; required item missing → ERROR_POPUP + ERR_DUNGEON_REQUIRE_ITEM_00', async () => {
    const f = await villageUnit('m2_entry', 'Solo02');
    const u = gsUser(f.uid);
    // 30230 needs item 109991 ×1 (doc 14 §7.5)
    f.gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: 30230, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
    expect(await body(f.gs, EV.EGS_ERROR_POPUP_NOT)).toEqual({ m_iOK: ERR.ERR_DUNGEON_REQUIRE_ITEM_00, m_iErrorData1: 109991, m_iErrorData2: 1, m_bPartyMember: false });
    const a1 = await body(f.gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK);
    expect([a1.m_iOK, a1.m_iFailUnitUID, a1.m_wstrFailUserNickName]).toEqual([ERR.ERR_DUNGEON_REQUIRE_ITEM_00, f.uid, 'Solo02']);
    u.unit.spirit = 0;
    f.gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: DUNGEON, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
    expect((await body(f.gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK)).m_iOK).toBe(ERR.ERR_ROOM_27);
  }, 20_000);

  test('leave in PLAY: ED −lv·100 clamped at 0 (M2-7), UPDATE_UNIT_INFO game end; disconnect during the count closes the room (U14)', async () => {
    const f = await villageUnit('m2_leave', 'Solo03');
    const u = gsUser(f.uid);
    u.unit.ed = 50;
    await quickStart(f.gs);
    const ack = await leaveRoom(f.gs);
    expect(ack.m_iOK).toBe(0);
    expect(u.unit.ed).toBe(0);
    const upd = await body(f.gs, EV.EGS_UPDATE_UNIT_INFO_NOT);
    expect(upd.m_bGameEnd).toBe(true);
    expect(srv.game.gup_get_unit_info_by_unituid(Number(f.uid))!.ed).toBe(0);

    // U14: disconnect during the start count → the counting room is left and closed
    const g = await villageUnit('m2_count', 'Solo04');
    g.gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: DUNGEON, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
    const c3 = await body(g.gs, EV.EGS_GAME_START_TIME_COUNT_NOT);
    expect(c3.m_cSecondCount).toBe(3);
    await body(g.gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK);
    const roomUid = gsUser(g.uid).countdownRoomUid;
    expect(roomUid).not.toBe(0n);
    g.gs.close();
    await Bun.sleep(300);
    expect(srv.gs.rooms.get(roomUid)?.state ?? RS.CLOSE).toBe(RS.CLOSE);
  }, 20_000);
});
