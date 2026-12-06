/**
 * Milestone 2 unit tests (doc 14): Result_DUNGEON ranks (result.ts), drop formulas (data/drop.ts), inventory insert /
 * endurance (inventory.ts) and the normal-dungeon room flows (room.ts) with a fixed RNG and a fake clock (U13).
 */
import { describe, expect, test } from 'bun:test';
import { GameData, defaultGameDataDir } from '../src/data/gamedata';
import { RANK, weightByDungeonId, killWeight, timeRank, damageRank, comboRank, techRank, totalRank, skillKindBonus, dungeonResult } from '../src/game/result';
import { Lottery, levelBalanceRate, edItemId, monsterTypeFactor, MTF, MG, CASE_BLANK, isItemDropDungeon, canEventDrop, NDS } from '../src/data/drop';
import { Inventory, ST, PT, suitableCategory, newItemInfo } from '../src/game/inventory';
import {
  RoomManager, RS, TN, emptyRoomUserInfo, END_PLAY_DELAY_MS, RETURN_TO_FIELD_GAP_MS, LEAVE_ENDURANCE_DAMAGE, TIME_COUNT_LIMIT,
  type RoomLink, type RoomNpcDieNot, type UpdateDungeonUnitInfo,
} from '../src/game/room';
import { isTutorialDungeon } from '../src/data/dungeon';
import { QuestData, SQT } from '../src/data/quest';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KRoomInfo, KEGS_NPC_UNIT_DIE_REQ, KInventoryItemInfo, KDungeonPlayResultInfo } from '../src/proto/gen/types';

const gd = GameData.load(defaultGameDataDir());
const RNG0 = { rand: () => 0, roulette: () => 0 };
const templ = (id: number) => gd.items.get(id);

describe('Result_DUNGEON (doc 14 §4.2 / §7.1)', () => {
  test('weights and kill weight', () => {
    expect(weightByDungeonId(38100)).toBe(9);
    expect(weightByDungeonId(33041)).toBe(3);
    expect(weightByDungeonId(33050)).toBe(1.5);
    expect(weightByDungeonId(30000)).toBe(1);
    expect(killWeight(new Map([[MTF.NORMAL, 6], [MTF.MIDDLE_BOSS, 1], [MTF.BOSS, 1], [MTF.EVENT_BOSS, 3]]))).toBe(6 + 4 + 12);
  });
  test('rank thresholds and bonuses', () => {
    expect(timeRank(35, 10, 1)).toEqual({ rank: RANK.SS, bonus: 0.03 });
    expect(timeRank(42, 10, 1)).toEqual({ rank: RANK.S, bonus: 0.02 });
    expect(timeRank(101, 10, 1).rank).toBe(RANK.F);
    expect(timeRank(10, 0, 1).rank).toBe(RANK.F); // x / 0 = inf → F (M2-4)
    expect(damageRank(0, 0, 100)).toEqual({ rank: RANK.SS, bonus: 0.03 });
    expect(damageRank(200, 100, 100).rank).toBe(RANK.B); // (200 − 50) / 100 × 100 = 150 ≤ 150 → B
    expect(damageRank(140, 100, 100).rank).toBe(RANK.A); // 90 ≤ 90 → A
    expect(comboRank(660, 10, 1, 1)).toEqual({ rank: RANK.SS, bonus: 0.05 });
    expect(comboRank(650, 10, 1, 1)).toEqual({ rank: RANK.S, bonus: 0.03 }); // 65 is not > 65
    expect(comboRank(0, 0, 1, 1).rank).toBe(RANK.F); // 0 / 0 = NaN → F
    expect(skillKindBonus(8)).toBe(1.21);
    expect(skillKindBonus(1)).toBe(1);
    expect(techRank(2500, 0, 10, 1, 1).rank).toBe(RANK.B); // 250
    expect(techRank(5000, 0, 10, 1, 1).rank).toBe(RANK.S); // 500
    expect(totalRank(32)).toBe(RANK.SS);
    expect(totalRank(4)).toBe(RANK.D);
    expect(totalRank(3)).toBe(RANK.F);
  });
  test('alive / dead / level limit', () => {
    const x = { die: false, level: 5, totalScore: 0, comboScore: 660, techScore: 7600, damageCount: 0, attackedDamage: 0, recoveryHP: 0, usingKindOfSkill: 0, baseHP: 100, rewardExp: 100, rewardED: 40 };
    const a = { n: 1, sec: 35, w: 10, fConst: 1, isWin: true, limitsLevel: 70 };
    const o = dungeonResult(x, a);
    expect([o.combo.rank, o.tech.rank, o.damage.rank, o.time.rank, o.total]).toEqual([8, 8, 8, 8, 8]);
    expect(o.clearBonusExp).toBe(30);
    expect(o.rankBonusExp).toBe(15); // min(0.16, 0.15)
    expect(o.updateExp).toBe(45);
    expect(o.ed).toBe(40);
    expect(o.updateED).toBe(0);
    expect(o.clear).toBe(true);
    expect(dungeonResult(x, { ...a, isWin: false }).clearBonusExp).toBe(30); // M2-1
    const d = dungeonResult({ ...x, die: true }, a);
    expect([d.total, d.ed, d.updateExp, d.clear, d.exp]).toEqual([RANK.F, 0, 0, false, 100]);
    const l = dungeonResult({ ...x, level: 70 }, a);
    expect([l.exp, l.clearBonusExp, l.rankBonusExp, l.updateExp]).toEqual([0, 0, 0, 0]);
  });
});

describe('drop formulas (doc 14 §2 / §5)', () => {
  test('helpers', () => {
    expect(levelBalanceRate(10, 12)).toBe(1);
    expect(levelBalanceRate(10, 15)).toBe(Math.fround(0.5));
    expect(levelBalanceRate(1, 20)).toBe(0);
    expect([edItemId(0), edItemId(1), edItemId(51), edItemId(151), edItemId(2000)]).toEqual([0, 127000, 127010, 127020, 127041]);
    expect([monsterTypeFactor(MG.NORMAL_NPC), monsterTypeFactor(MG.MIDDLE_BOSS_NPC), monsterTypeFactor(MG.BOSS_NPC)]).toEqual([1, 4, 12]);
    expect(isItemDropDungeon(91620, 30040, isTutorialDungeon)).toBe(false);
    expect(isItemDropDungeon(91620, 30000, isTutorialDungeon)).toBe(true);
    expect(canEventDrop(39600, isTutorialDungeon)).toBe(false);
  });
  test('Lottery: cases, blank, multiply', () => {
    const l = new Lottery();
    expect(l.addCase(1, 30)).toBe(true);
    expect(l.addCase(2, 80)).toBe(false); // total > 100
    expect(l.decision({ rand: () => 0, roulette: () => 10 })).toBe(1);
    expect(l.decision({ rand: () => 0, roulette: () => 50 })).toBe(CASE_BLANK);
    const c = l.clone();
    c.addMultiProbRate(2);
    expect(c.prob(1)).toBe(60);
    expect(l.prob(1)).toBe(30);
  });
  test('NormalNpcDropItem 30000 / NPC 201 with rand() = 0', () => {
    const r = gd.drops.normalNpcDrop({ dungeonIdAndDif: 30000, npcId: 201, npcLevel: 2, levelFactor: 1, dungeonFactor: 1, contribution: 1, partyUserCount: 1, dropRate: 1, isBoss: false, eventDungeon: false, rng: RNG0 });
    expect(r.decreaseEndurance).toBe(true);
    expect(r.drop.exp).toBe(gd.drops.npcExpOf(2));
    expect(r.drop.gpNum).toBe(2); // rand() % 2 + 2
    expect(r.drop.ed).toBe(Math.trunc((10 + 16 * 2) / 2));
    expect(r.drop.gpItemId).toBe(127000);
    expect(r.drop.items.length).toBeGreaterThanOrEqual(1);
    const none = gd.drops.normalNpcDrop({ dungeonIdAndDif: 30000, npcId: 625, npcLevel: 2, levelFactor: 1, dungeonFactor: 1, contribution: 1, partyUserCount: 1, dropRate: 1, isBoss: false, eventDungeon: false, rng: RNG0 });
    expect(none.decreaseEndurance).toBe(false);
    const items: number[] = [];
    gd.drops.npcSpecialDrop(425, MG.BOSS_NPC, NDS.BONUS_DROP, items, RNG0);
    expect(items).toEqual([70055, 70058]);
  });
});

/** an inventory with the base slot sizes and the given items */
function inv(items: { uid: bigint; id: number; cat: number; slot: number; q?: number; e?: number }[] = []) {
  const i = new Inventory();
  const m = new Map<bigint, KInventoryItemInfo>(items.map(x => [x.uid, {
    m_iItemUID: x.uid, m_cSlotCategory: x.cat, m_sSlotID: x.slot,
    m_kItemInfo: newItemInfo({ m_iItemID: x.id, m_cUsageType: templ(x.id)!.periodType, m_iQuantity: x.q ?? 1, m_sEndurance: x.e ?? 0 }),
  }]));
  i.init(new Map(), m);
  return i;
}

describe('inventory insert / endurance (doc 14 §5.4 / §5.5)', () => {
  test('categories', () => {
    expect(suitableCategory(templ(4000))).toBe(ST.EQUIP);
    expect(suitableCategory(templ(111073))).toBe(ST.SPECIAL);
    expect(suitableCategory(undefined)).toBe(ST.NONE);
  });
  test('PrepareInsert stacks PT_QUANTITY first, then plans new items; InsertItem places them', () => {
    const i = inv([{ uid: 5n, id: 111073, cat: ST.SPECIAL, slot: 0, q: 99 }]);
    const p = i.prepareInsert(new Map([[111073, newItemInfo({ m_iItemID: 111073, m_iQuantity: 3 })]]), templ);
    expect(p.updated.map(x => x.m_kItemInfo.m_iQuantity)).toEqual([100]);
    expect(p.newItems).toHaveLength(1);
    expect(p.newItems[0]!.m_iQuantity).toBe(2);
    expect(p.newItems[0]!.m_cUsageType).toBe(PT.QUANTITY);
    expect(p.received.get(111073)).toBe(3);
    const placed = i.insertItem(9n, p.newItems[0]!, templ)!;
    expect([placed.m_cSlotCategory, placed.m_sSlotID]).toEqual([ST.SPECIAL, 1]);
    expect(i.countItem(111073)).toBe(102);
    // InsertItem checks the templet: quantity above Quantity is rejected
    expect(i.insertItem(10n, newItemInfo({ m_iItemID: 111073, m_cUsageType: PT.QUANTITY, m_iQuantity: 101 }), templ)).toBeUndefined();
  });
  test('full category → nothing received', () => {
    const i = inv();
    const n = i.slotSize(ST.EQUIP);
    for (let s = 0; s < n; s++) i.insertItem(BigInt(100 + s), newItemInfo({ m_iItemID: 4000, m_cUsageType: PT.ENDURANCE, m_sEndurance: 1 }), templ);
    const p = i.prepareInsert(new Map([[4000, newItemInfo({ m_iItemID: 4000, m_sEndurance: 10000 })]]), templ);
    expect(p.received.size).toBe(0);
  });
  test('equipped endurance stops at 0; deleteItemQuantity', () => {
    const i = inv([{ uid: 7n, id: 4000, cat: ST.E_EQUIP, slot: 0, e: 15 }, { uid: 8n, id: 111073, cat: ST.SPECIAL, slot: 0, q: 2 }, { uid: 9n, id: 111073, cat: ST.SPECIAL, slot: 1, q: 5 }]);
    let r = i.decreaseEquippedEndurance(templ, () => 10);
    expect(r.updates).toEqual([{ m_iItemUID: 7n, m_iEndurance: 5 }]);
    expect(r.zero).toHaveLength(0);
    r = i.decreaseEquippedEndurance(templ, () => 10);
    expect(r.updates[0]!.m_iEndurance).toBe(0);
    expect(r.zero).toHaveLength(1);
    expect(i.decreaseEquippedEndurance(templ, () => 10).updates).toHaveLength(0); // endurance 0 is skipped
    expect(i.deleteItemQuantity(111073, 8)).toBeUndefined();
    const d = i.deleteItemQuantity(111073, 3)!;
    expect(d.map(x => [x.uid, x.quantity])).toEqual([[8n, 0], [9n, 4]]);
    expect(i.items.has(8n)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------
// room flows

function fakeLink() {
  const sent: { id: number; body: any }[] = [];
  const calls: string[] = [];
  const npcDie: RoomNpcDieNot[] = [];
  const updates: UpdateDungeonUnitInfo[] = [];
  const link: RoomLink = {
    send: (id, body) => { sent.push({ id, body }); },
    gameStartNot: not => { sent.push({ id: EV.EGS_STATE_CHANGE_GAME_START_NOT, body: not }); },
    playStartNot: not => { sent.push({ id: EV.EGS_PLAY_START_NOT, body: not }); },
    updateBuffInfo: () => {},
    hackNot: t => { calls.push(`hack${t}`); },
    loadingTimeOut: () => { calls.push('timeout'); },
    partyOpenDungeonRoomNot: not => { calls.push('partyOpen'); sent.push({ id: EV.EGS_PARTY_GAME_START_NOT, body: not }); },
    npcDieNot: n => { sent.push({ id: EV.EGS_NPC_UNIT_DIE_NOT, body: n.not }); npcDie.push(n); },
    getItemNot: not => { sent.push({ id: EV.EGS_GET_ITEM_NOT, body: not }); },
    insertItem: id => { calls.push(`insert${id}`); },
    resultData: not => { sent.push({ id: EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT, body: not }); },
    updateDungeonUnitInfo: info => { updates.push(info); },
    resultAllUnitSuccess: not => { sent.push({ id: EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT, body: not }); },
    returnedToField: () => { calls.push('rtf'); },
    clearTempInventory: () => { calls.push('clearTemp'); },
  };
  const all = (id: number) => sent.filter(s => s.id === id).map(s => s.body);
  const last = (id: number) => all(id).at(-1);
  return { link, sent, calls, last, all, npcDie, updates };
}

const DUNGEON = 30000;
function setup(lv = 1, quests?: QuestData) {
  let now = 1_000_000;
  const mgr = new RoomManager({ dungeons: gd.dungeon, limitsLevel: 70, relayIP: '1.2.3.4', relayPort: 9500, cnIP: '5.6.7.8', rng: RNG0, now: () => now, drops: gd.drops, itemTemplet: templ, quests }, 3);
  const room = mgr.createDungeonRoom();
  const a = fakeLink();
  const info = { ...emptyRoomUserInfo(), m_nUnitUID: 10n, m_ucLevel: lv, m_cUnitClass: 1, m_wstrNickName: 'u10', m_kGameStat: { m_iBaseHP: 1000, m_iAtkPhysic: 0, m_iAtkMagic: 0, m_iDefPhysic: 0, m_iDefMagic: 0 } };
  const ri = make<KRoomInfo>('KRoomInfo', { m_RoomType: 1, m_iDungeonID: DUNGEON, m_fPlayTime: 19999, m_cGetItemType: 0 });
  const advance = (ms: number) => { now += ms; mgr.tick(); };
  /** single open → count → LOAD → PLAY → stage 0 / sub 0 loaded */
  const toPlay = () => {
    expect(room.singleOpen(ri, info, a.link, 500, 1000)).toBe(ERR.NET_OK);
    for (let i = 0; i < TIME_COUNT_LIMIT; i++) advance(1001);
    room.gameLoading(10n, 100);
    room.stageLoad(10n, 0);
    room.stageLoadComplete(10n);
    room.subStageOpen(10n, 0);
    room.subStageLoadComplete(10n, 0);
  };
  const npcUids = () => [...room.aliveNpc.values()].filter(n => n.m_NPCID === 201).map(n => n.m_UID);
  return { mgr, room, a, info, ri, advance, toPlay, npcUids, get now() { return now; } };
}

const dieReq = (uid: number, over: Partial<KEGS_NPC_UNIT_DIE_REQ> = {}) =>
  make<KEGS_NPC_UNIT_DIE_REQ>('KEGS_NPC_UNIT_DIE_REQ', { m_nDieNPCUID: uid, m_cNpcDieState: NDS.KILL_BY_USER, m_uiAttUnit: 10n, m_iNpcMaxHP: 100, m_mapDamageByUser: new Map([[10n, 100]]), ...over });
const playResult = (over: Partial<KDungeonPlayResultInfo> = {}) => make<KDungeonPlayResultInfo>('KDungeonPlayResultInfo', { m_TotalScore: 1234, m_ComboScore: 50, m_TechScore: 300, ...over });

describe('normal dungeon room (doc 14)', () => {
  test('single open: TIME_COUNT_NOT 3 (RoomUID 0), 2, 1 → PARTY_OPEN_DUNGEON_ROOM_NOT, S_LOAD', () => {
    const t = setup();
    expect(t.room.singleOpen(t.ri, t.info, t.a.link, 500, 1000)).toBe(ERR.NET_OK);
    expect(t.room.state).toBe(RS.TIME_COUNT);
    expect(t.a.all(EV.EGS_GAME_START_TIME_COUNT_NOT)).toEqual([{ m_iRoomUID: 0n, m_cSecondCount: 3, m_bIsDungeonRoom: true }]);
    t.advance(1000); // not > 1.0 s yet
    expect(t.a.all(EV.EGS_GAME_START_TIME_COUNT_NOT)).toHaveLength(1);
    t.advance(1);
    t.advance(1001);
    expect(t.a.all(EV.EGS_GAME_START_TIME_COUNT_NOT).map(x => [x.m_iRoomUID, x.m_cSecondCount])).toEqual([[0n, 3], [t.room.uid, 2], [t.room.uid, 1]]);
    expect(t.a.calls).not.toContain('partyOpen');
    t.advance(1001);
    expect(t.a.calls).toContain('partyOpen');
    expect(t.room.state).toBe(RS.LOAD);
    const not = t.a.last(EV.EGS_PARTY_GAME_START_NOT);
    expect(not.m_RoomInfo.m_RoomUID).toBe(t.room.uid);
    expect(not.m_vecSlot[0].m_kRoomUserInfo.m_nUnitUID).toBe(10n);
    expect(not.m_wstrCNIP).toBe('');
  });

  test('NPC die: EXP list, spirit / endurance inputs, ED bags + items to the killer; pickup rules', () => {
    const t = setup();
    t.toPlay();
    expect(t.room.state).toBe(RS.PLAY);
    expect(t.room.subStageExpNpc.get(0)).toBe(6);
    expect(t.a.calls).toContain('clearTemp'); // after STAGE_START_NOT
    const [n1, n2] = t.npcUids();
    t.room.npcUnitDie(10n, dieReq(n1!));
    expect(t.a.last(EV.EGS_NPC_UNIT_DIE_ACK)).toEqual({ m_iOK: ERR.NET_OK });
    const nd = t.a.npcDie.at(-1)!;
    expect(nd.noDrop).toBe(false);
    expect(nd.decreaseEndurance).toBe(true);
    expect(nd.subStageExpNpcNum).toBe(6);
    expect(nd.userCount).toBe(1);
    expect(nd.dungeonIdAndDif).toBe(DUNGEON);
    expect(nd.not.m_EXPList.get(10n)).toEqual({ m_iEXP: gd.drops.npcExpOf(2), m_iPartyEXP: 0, m_iSocketOptEXP: 0, m_iEventBonusEXP: 0 });
    expect(t.room.user(10n)!.rewardExp).toBe(gd.drops.npcExpOf(2));
    expect(t.room.user(10n)!.killNpc).toBe(1);
    expect(t.room.dieCount.get(MTF.NORMAL)).toBe(1);
    const drop = t.a.last(EV.EGS_DROP_ITEM_NOT);
    const bags = drop.m_DropItemDataList.filter((d: any) => d.m_iItemID === 127000);
    expect(bags).toHaveLength(2);
    expect(bags.map((d: any) => d.m_iDropItemUID)).toEqual([1, 2]);
    expect(bags[0].m_bLeft).toBe(false); // rand() % 2 == 1 → false for 0
    expect(bags[0].m_fSpeed).toBe(1);
    // the same NPC again → ERR_ROOM_21
    t.room.npcUnitDie(10n, dieReq(n1!));
    expect(t.a.last(EV.EGS_NPC_UNIT_DIE_ACK)).toEqual({ m_iOK: ERR.ERR_ROOM_21 });
    // M2-9: max HP 0 and no damage → contribution 1, the same EXP
    t.room.npcUnitDie(10n, dieReq(n2!, { m_iNpcMaxHP: 0, m_mapDamageByUser: new Map() }));
    expect(t.a.npcDie.at(-1)!.not.m_EXPList.get(10n)!.m_iEXP).toBe(gd.drops.npcExpOf(2));

    // pickup: ED bag
    const getReq = (uid: number, itemId: number) => ({ m_iDropItemUID: uid, m_kItemInfo: newItemInfo({ m_iItemID: itemId }) });
    t.room.getItem(10n, getReq(1, 127000));
    expect(t.a.last(EV.EGS_GET_ITEM_ACK)).toEqual({ m_iOK: ERR.NET_OK });
    const g = t.a.last(EV.EGS_GET_ITEM_NOT);
    expect(g.m_iTotalED).toBe(21);
    expect(g.m_mapGetED.get(10n)).toEqual({ m_iED: 21, m_iBonusED: 0 });
    expect(t.room.user(10n)!.rewardED).toBe(21);
    t.room.getItem(10n, getReq(1, 127000));
    expect(t.a.last(EV.EGS_GET_ITEM_ACK).m_iOK).toBe(ERR.ERR_ITEM_01);
    t.room.getItem(10n, getReq(2, 4000));
    expect(t.a.last(EV.EGS_GET_ITEM_ACK).m_iOK).toBe(ERR.ERR_ITEM_05);
    t.room.getItem(10n, getReq(999, 4000));
    expect(t.a.last(EV.EGS_GET_ITEM_ACK).m_iOK).toBe(ERR.ERR_ITEM_00);
    // an item (not OUTLAY) → INSERT_TO_INVENTORY to the getter
    const item = drop.m_DropItemDataList.find((d: any) => d.m_iItemID !== 127000);
    if (item) {
      t.room.getItem(10n, getReq(item.m_iDropItemUID, item.m_iItemID));
      expect(t.a.calls).toContain(`insert${item.m_iItemID}`);
      t.room.getItemComplete(10n, [item.m_iItemID]);
      expect(t.room.user(10n)!.getItems.get(item.m_iItemID)).toBe(1);
    }
    // a NO_DROP NPC → empty EXP list, no endurance / spirit
    const nodrop = [...t.room.aliveNpc.values()].find(n => n.m_NPCID === 625)!;
    t.room.npcUnitDie(10n, dieReq(nodrop.m_UID));
    expect(t.a.npcDie.at(-1)!.noDrop).toBe(true);
    expect(t.a.npcDie.at(-1)!.not.m_EXPList.size).toBe(0);
  });

  test('death: DIE NOT, dead users get no ED; 15 s later EndPlay (lost)', () => {
    const t = setup();
    t.toPlay();
    t.room.npcUnitDie(10n, dieReq(t.npcUids()[0]!));
    t.room.userUnitDie(10n, { m_KillerNPCUID: 3, m_KillerUserUnitUID: 0n, m_MaxDamageKillerUserUnitUID: 0n, m_ucDieReason: 0 });
    expect(t.a.last(EV.EGS_USER_UNIT_DIE_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(t.a.last(EV.EGS_USER_UNIT_DIE_NOT)).toEqual({ m_KillerNPCUID: 3, m_KillerUserUnitUID: -1n, m_MaxDamageKillerUserUnitUID: -1n, m_KilledUserUnitUID: 10n });
    t.room.userUnitDie(10n, { m_KillerNPCUID: 3, m_KillerUserUnitUID: 0n, m_MaxDamageKillerUserUnitUID: 0n, m_ucDieReason: 0 });
    expect(t.a.last(EV.EGS_USER_UNIT_DIE_ACK).m_iOK).toBe(ERR.ERR_SLOT_07);
    t.room.userUnitDieComplete(10n);
    expect(t.a.last(EV.EGS_USER_UNIT_DIE_COMPLETE_NOT)).toEqual({ m_UnitUID: 10n });
    t.room.getItem(10n, { m_iDropItemUID: 1, m_kItemInfo: newItemInfo({ m_iItemID: 127000 }) });
    expect(t.a.last(EV.EGS_GET_ITEM_ACK).m_iOK).toBe(ERR.ERR_ITEM_04);
    t.advance(END_PLAY_DELAY_MS - 10);
    expect(t.room.state).toBe(RS.PLAY);
    t.advance(20);
    expect(t.room.state).toBe(RS.RESULT);
    expect(t.a.last(EV.EGS_END_GAME_NOT).m_iWinTeam).toBe(TN.MONSTER);
    t.room.myUserUnitInfo(10n, t.info, playResult());
    const rd = t.a.last(EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT);
    const me = rd.m_vecDungeonUnitInfo[0];
    expect([me.m_bIsDie, me.m_cTotalRank, me.m_nED, me.m_nClearBonusEXP]).toEqual([true, RANK.F, 0, 0]);
    expect(t.a.updates.at(-1)!.clear).toBe(false);
  });

  test('END_GAME (win) → MY_USER_UNIT_INFO → result + UPDATE → RESULT_SUCCESS → return to field', () => {
    const t = setup();
    t.toPlay();
    for (const uid of t.npcUids()) t.room.npcUnitDie(10n, dieReq(uid));
    t.room.getItem(10n, { m_iDropItemUID: 1, m_kItemInfo: newItemInfo({ m_iItemID: 127000 }) });
    t.room.dungeonPlayInfo(10n, { m_ComboScore: 1, m_TechScore: 2, m_nDamageCount: 3, m_iTotalAttackedDamage: 4, m_iTotalRecoveryHP: 5, m_iUsingKindOfSkill: 6 });
    expect(t.room.user(10n)!.playInfo.m_iUsingKindOfSkill).toBe(6);
    t.advance(60_000);
    t.room.myUserUnitInfo(10n, t.info, playResult()); // not RESULT yet
    expect(t.a.last(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK).m_iOK).toBe(ERR.ERR_ROOM_09);
    t.room.endGame(10n, TN.RED);
    expect(t.a.last(EV.EGS_END_GAME_ACK).m_iOK).toBe(ERR.NET_OK);
    expect(t.room.state).toBe(RS.RESULT);
    const eg = t.a.last(EV.EGS_END_GAME_NOT);
    expect(eg.m_iWinTeam).toBe(TN.RED);
    expect(t.room.totalPlayTime).toBeGreaterThanOrEqual(60);
    t.room.myUserUnitInfo(10n, { ...t.info, m_nUnitUID: 11n }, playResult());
    expect(t.a.last(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK).m_iOK).toBe(ERR.ERR_ROOM_17);
    const acksBefore = t.a.all(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK).length;
    t.room.myUserUnitInfo(10n, t.info, playResult());
    expect(t.a.all(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK).length).toBe(acksBefore + 1); // M2-3: one ACK
    expect(t.a.last(EV.EGS_CHANGE_USER_INFO_NOT)).toEqual({ m_iUnitUID: 10n, m_cUnitClass: 1, m_wstrGuildName: '' });
    const rd = t.a.last(EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT);
    expect(rd.m_bIsWin).toBe(true);
    expect(rd.m_iDungeonID).toBe(DUNGEON);
    expect(rd.m_bSpecChar1).toBe(true);
    expect(rd.m_bSpecChar2).toBe(false);
    const me = rd.m_vecDungeonUnitInfo[0];
    const exp = gd.drops.npcExpOf(2) * 4;
    expect(me.m_nEXP).toBe(exp);
    expect(me.m_nClearBonusEXP).toBe(Math.trunc(exp * 0.3));
    expect(me.m_nED).toBe(21);
    expect(me.m_nOldEXP).toBe(500);
    expect(me.m_nOldED).toBe(1000);
    expect(me.m_nKillNPCNum).toBe(4);
    const up = t.a.updates.at(-1)!;
    expect(up.clear).toBe(true);
    expect(up.outRoom).toBe(false);
    expect(up.exp).toBe(me.m_nClearBonusEXP + me.m_nRankBonusEXP);
    expect(up.ed).toBe(0);
    expect(up.maxScore).toBe(1234);
    expect(up.maxTotalRank).toBe(me.m_cTotalRank);
    // STATE_CHANGE_RESULT (host)
    t.room.stateChangeResult(10n);
    expect(t.a.last(EV.EGS_STATE_CHANGE_RESULT_NOT).m_cRoomState).toBe(RS.RESULT);
    // RESULT_SUCCESS → S_RETURN_TO_FIELD, the first unit gets the NOT
    t.room.resultSuccess(10n);
    expect(t.a.last(EV.EGS_RESULT_SUCCESS_ACK)).toEqual({ m_iOK: ERR.NET_OK, m_iDungeonID: DUNGEON });
    expect(t.room.state).toBe(RS.RETURN_TO_FIELD);
    const rtf = t.a.last(EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT);
    expect(rtf.m_kReturnToFieldInfo).toEqual({ m_iReturnToFieldUnitUID: 10n, m_iRoomUID: t.room.uid, m_setRemainUnitUID: [] });
    // no NEXT_RETURN_TO_FIELD: after 3 s the unit is taken out of the room
    t.advance(RETURN_TO_FIELD_GAP_MS);
    expect(t.a.calls).toContain('rtf');
    expect(t.room.state).toBe(RS.CLOSE);
  });

  test('leaving in PLAY: UPDATE_DUNGEON_UNIT_INFO{ bOutRoom, EXP 0, ED −lv·100, endurance 2000 }; reason 23 → no endurance', () => {
    const t = setup(7);
    t.toPlay();
    t.advance(10_000);
    const ack = t.room.leave(10n, 0);
    expect(ack.m_iOK).toBe(ERR.NET_OK);
    const up = t.a.updates.at(-1)!;
    expect([up.outRoom, up.exp, up.ed, up.leaveEnduranceDamage, up.clear]).toEqual([true, 0, -700, LEAVE_ENDURANCE_DAMAGE, false]);
    expect(up.playTime).toBeGreaterThanOrEqual(10);
    const t2 = setup(7);
    t2.toPlay();
    t2.room.leave(10n, ERR.NOT_LEAVE_ROOM_REASON_23);
    expect(t2.a.updates.at(-1)!.leaveEnduranceDamage).toBe(0);
    // the tutorial has no penalty
    const t3 = setup();
    t3.room.singleOpen({ ...t3.ri, m_iDungeonID: 39600 }, t3.info, t3.a.link, 0, 0);
    for (let i = 0; i < 3; i++) t3.advance(1001);
    t3.room.leave(10n, 0);
    expect(t3.a.updates).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------
// milestone 3: quest item drops in the room (doc 15 §2.5)

describe('quest item drop (doc 15 §2.5)', () => {
  test('QUEST_ITEM_COLLECTION: NPC 201 in 30000 → straight into the inventory until the count is reached; hunt dungeon / mode in the die NOT', () => {
    const qd = new QuestData();
    qd.load(
      [['AddQuestTemplet_LUA', { m_iID: 1, m_eQuestType: 0, m_vecSubQuest: [11, 12], m_vecSubQuest_Group: [[11, 12]] }]],
      [
        ['AddSubQuestTemplet_LUA', { m_iID: 11, m_eClearType: SQT.QUEST_ITEM_COLLECTION, m_ClearCondition: { m_iCollectionItemID: 600, m_iCollectionItemNum: 2, m_eKillNPCID: [201], m_eDungeonID: [30000], m_fQuestItemDropRate: 50 } }],
        ['AddSubQuestTemplet_LUA', { m_iID: 12, m_eClearType: SQT.QUEST_ITEM_COLLECTION, m_ClearCondition: { m_iCollectionItemID: 601, m_iCollectionItemNum: 1, m_eKillNPCID: [999], m_fQuestItemDropRate: 100 } }],
      ],
    );
    const t = setup(1, qd);
    t.info.m_mapOngoingQuest = new Map([[1, { m_mapSubQuestInfo: new Map([[11, { m_iInInventoryItemCount: 1, m_bSussece: false }], [12, { m_iInInventoryItemCount: 0, m_bSussece: false }]]) }]]);
    t.toPlay();
    const [n1, n2] = t.npcUids();
    t.room.npcUnitDie(10n, dieReq(n1!));
    expect(t.a.calls.filter(c => c.startsWith('insert'))).toContain('insert600');
    expect(t.a.calls).not.toContain('insert601'); // other NPC
    expect(t.a.npcDie.at(-1)!.dungeonMode).toBe(0);
    const before = t.a.calls.filter(c => c === 'insert600').length;
    t.room.npcUnitDie(10n, dieReq(n2!)); // 2 / 2 now: no more
    expect(t.a.calls.filter(c => c === 'insert600').length).toBe(before);
    // the GS refreshes the counts (ERM_SET_QUEST_ITEM_INFO_NOT)
    t.room.setQuestItemInfo(10n, new Map());
    expect(t.room.user(10n)!.info.m_mapOngoingQuest.size).toBe(0);
  });
});
