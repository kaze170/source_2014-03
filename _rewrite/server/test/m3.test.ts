/**
 * Milestone 3 module tests (doc 15): UserQuestManager on synthetic templets with a fake QuestHost (progress types,
 * groups, daily repeat, epic chains, complete-all, persistence), the room's quest item drop, skill tree rules.
 */
import { describe, expect, test } from 'bun:test';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { QuestData, QT, QRT, SQT } from '../src/data/quest';
import { UserQuestManager, type QuestHost, type CompletePlan } from '../src/game/quest';
import { GameData } from '../src/data/gamedata';
import { getSkill, planResetSkill, jobChangeDefaultSkills, newSkillPage, nextSkillPageED, addSPointEveryPage, type UnitSkills } from '../src/game/skill';
import { HK_OFFSET_SEC } from '../src/util/time';
import path from 'node:path';

const sub = (id: number, type: number, c: Record<string, unknown> = {}) => ['AddSubQuestTemplet_LUA', { m_iID: id, m_eClearType: type, m_ClearCondition: c }] as [string, unknown];
const quest = (id: number, subs: number[], o: Record<string, unknown> = {}) => ['AddQuestTemplet_LUA', {
  m_iID: id, m_eQuestType: QT.NORMAL, m_eRepeatType: QRT.NORMAL, m_vecSubQuest: subs, m_vecSubQuest_Group: [subs],
  QuestCondition: { m_iLevel: 1 }, Reward: { m_iED: 100, m_iEXP: 10 }, ...o,
}] as [string, unknown];

function questData() {
  const qd = new QuestData();
  qd.load([
    quest(1, [101]), // talk 9001
    quest(2, [201, 202], { m_vecSubQuest_Group: [[201], [202]] }), // hunt 2 × NPC 7 in 30000 → then clear 30000 in ≤ 100 s
    quest(3, [301], { m_eRepeatType: QRT.DAY }), // collect 3 × item 500
    quest(4, [401], { m_eQuestType: QT.EPIC, m_iAfterQuestID: [5], QuestCondition: { m_iLevel: 1, m_iEnableVillage: [20000] } }), // visit 20000
    quest(5, [501], { m_eQuestType: QT.EPIC, QuestCondition: { m_iLevel: 1 } }), // after 4: visit dungeon 30001 (upper difficulty)
    quest(6, [601], { m_eQuestType: QT.EPIC, QuestCondition: { m_iLevel: 1, m_vecBeforeQuestID: [1] } }), // epic after normal 1
    quest(7, [701, 702]), // learn 2 skills; use SP 3 times
    quest(8, [801]), // quest item 600 dropped by NPC 7 in 30000, 100 %
    quest(9, [901], { QuestCondition: { m_iLevel: 1 }, m_vecAcceptRewardItem: [{ m_iItemID: 700, m_iQuantity: 1 }] }), // accept item
    quest(10, []), // no sub quests: not registered (D2)
    quest(11, [1101]), // rank ≥ B (3) twice
  ], [
    sub(101, SQT.NPC_TALK, { m_eTalkNPCID: 9001 }),
    sub(201, SQT.NPC_HUNT, { m_eKillNPCID: [7], m_iKillNum: 2, m_eDungeonID: [30000] }),
    sub(202, SQT.DUNGEON_TIME, { m_eDungeonID: [30000], m_iDungeonClearTime: 100 }),
    sub(301, SQT.ITEM_COLLECTION, { m_iCollectionItemID: 500, m_iCollectionItemNum: 3 }),
    sub(401, SQT.VISIT_VILLAGE, { m_eVillageID: [20000] }),
    sub(501, SQT.VISIT_DUNGEON, { m_eDungeonID: [30000], m_bUpperDifficulty: 1 }),
    sub(601, SQT.NPC_TALK, { m_eTalkNPCID: 9002 }),
    sub(701, SQT.LEARN_NEW_SKILL, { m_iLearnNewSkillCount: 2 }),
    sub(702, SQT.USE_SKILL_POINT, { m_iSpUseCount: 3 }),
    sub(801, SQT.QUEST_ITEM_COLLECTION, { m_iCollectionItemID: 600, m_iCollectionItemNum: 2, m_eKillNPCID: [7], m_eDungeonID: [30000], m_fQuestItemDropRate: 100 }),
    sub(901, SQT.NPC_TALK, { m_eTalkNPCID: 9001 }),
    sub(1101, SQT.DUNGEON_RANK, { m_eDungeonRank: 3, m_iDungeonClearCount: 2 }),
  ]);
  return qd;
}

function fakeHost(over: Partial<QuestHost> = {}) {
  const sent: [number, any][] = [];
  const db: Record<string, number[]> = {};
  const deleted: number[] = [];
  const items = new Map<number, number>();
  const plans: CompletePlan[] = [];
  let now = 1_700_000_000;
  const h: QuestHost & { sent: typeof sent; db: any; items: typeof items; plans: typeof plans; setNow(n: number): void; map: number } = {
    unitUid: 77n,
    db: {
      gup_create_quest: (_u: number, q: number, c: number[]) => { db[q] = c; },
      gup_update_quest: (_u: number, q: number, c: number[]) => { db[q] = [...c]; },
      gup_delete_quest: (_u: number, q: number) => { if (!(q in db)) return -1; delete db[q]; deleted.push(q); return 0; },
      rows: db,
    } as any,
    level: () => 10, unitClass: () => 1, unitType: () => 1, mapId: () => h.map, map: 20001,
    roomDungeon: () => null,
    countItem: (id: number) => items.get(id) ?? 0, hasItem: (id: number) => (items.get(id) ?? 0) > 0, enoughSpace: () => true,
    insertAcceptItems: (m: Map<number, number>) => { for (const [id, n] of m) items.set(id, (items.get(id) ?? 0) + n); return []; },
    completeQuest: (plan: CompletePlan) => { plans.push(plan); return { iOK: 0, update: { m_kUnitInfo: {} as any, m_vecKInventorySlotInfo: [], m_mapItemObtained: new Map(), m_bGameEnd: false }, date: now }; },
    send: (id: number, body: unknown) => { sent.push([id, body]); },
    questItemInfoChanged: () => {},
    now: () => now, log: () => {},
    sent, items, plans, setNow: (n: number) => { now = n; },
    ...over,
  } as any;
  return h;
}
const ids = (sent: [number, any][], id: number) => sent.filter(x => x[0] === id).map(x => x[1]);
const req = (id: number, npc = 0) => ({ m_iQuestID: id, m_iTalkNPCID: npc });
const done = (id: number, select: number[] = []) => ({ m_iQuestID: id, m_iTalkNPCID: 0, m_bAutoComplete: false, m_mapSelectItemID: new Map(select.map(x => [x, 1])) });

describe('UserQuestManager (doc 15 §2)', () => {
  test('templets: no sub quests → not registered (D2); epic lists', () => {
    const qd = questData();
    expect(qd.quest(10)).toBeUndefined();
    expect(qd.epicList.map(q => q.id)).toEqual([4, 5, 6]);
    expect(qd.epicWithBefore.map(q => q.id)).toEqual([6]);
    expect(qd.conditionItems(3)).toEqual(new Map([[500, 3]]));
  });

  test('talk → complete → epic by before quest; U17 writes every change', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    expect(m.newQuest(h, req(1))).toBe(0);
    expect(h.db.rows[1]).toEqual([0]);
    expect(m.newQuest(h, req(1))).toBe(ERR.ERR_QUEST_01);
    m.talkWithNpc(h, 9001);
    expect(h.db.rows[1]).toEqual([1]);
    expect(ids(h.sent, EV.EGS_UPDATE_QUEST_NOT).length).toBe(1);
    m.talkWithNpc(h, 9001); // already done: nothing
    expect(ids(h.sent, EV.EGS_UPDATE_QUEST_NOT).length).toBe(1);
    m.complete(h, done(1));
    const ack = ids(h.sent, EV.EGS_QUEST_COMPLETE_ACK)[0];
    expect(ack.m_iOK).toBe(0);
    expect(h.plans[0]!.templet.id).toBe(1);
    expect(h.plans[0]!.repeat).toBe(false);
    // epic 6 (before = 1) is accepted automatically, without an ACK
    expect(m.isQuest(6)).toBe(true);
    expect(ids(h.sent, EV.EGS_NEW_QUEST_NOT).map(x => x.m_QuestInst.m_iID)).toEqual([1, 6]);
    expect(m.completeList().map(c => c.m_iQuestID)).toEqual([1]);
    expect(m.newQuest(h, req(1))).toBe(ERR.ERR_QUEST_04);
  });

  test('groups: the time sub quest waits for the hunt; hunt counts per kill in the right dungeon', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    m.newQuest(h, req(2));
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 5, sec: 50, damaged: 0 });
    expect(m.questList()[0]!.m_vecSubQuestInstance.map(s => s.m_bIsSuccess)).toEqual([false, false]); // group 2 waits
    m.npcUnitDie(h, 30010, 0, 7); // other dungeon
    m.npcUnitDie(h, 30000, 0, 8); // other NPC
    m.npcUnitDie(h, 30000, 0, 7);
    expect(m.questList()[0]!.m_vecSubQuestInstance[0]).toEqual({ m_iID: 201, m_ucClearData: 1, m_bIsSuccess: false });
    m.npcUnitDie(h, 30000, 0, 7);
    m.npcUnitDie(h, 30000, 0, 7); // full
    expect(m.questList()[0]!.m_vecSubQuestInstance[0]).toEqual({ m_iID: 201, m_ucClearData: 2, m_bIsSuccess: true });
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 5, sec: 101, damaged: 0 }); // too slow
    expect(m.questList()[0]!.m_vecSubQuestInstance[1]!.m_bIsSuccess).toBe(false);
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 5, sec: 100, damaged: 0 });
    expect(m.questList()[0]!.m_vecSubQuestInstance[1]!.m_bIsSuccess).toBe(true);
    expect(h.db.rows[2]).toEqual([2, 1]);
  });

  test('rank sub quest counts clears with rank ≥ the condition', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    m.newQuest(h, req(11));
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 2, sec: 1, damaged: 0 });
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 3, sec: 1, damaged: 0 });
    expect(m.questList()[0]!.m_vecSubQuestInstance[0]).toEqual({ m_iID: 1101, m_ucClearData: 1, m_bIsSuccess: false });
    m.dungeonClear(h, { idAndDif: 30000, mode: 0, rank: 5, sec: 1, damaged: 0 });
    expect(m.questList()[0]!.m_vecSubQuestInstance[0]!.m_bIsSuccess).toBe(true);
  });

  test('item collection: checked against the inventory, items taken on completion; daily repeat after 06:00', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    m.newQuest(h, req(3));
    m.complete(h, done(3));
    expect(ids(h.sent, EV.EGS_QUEST_COMPLETE_ACK)[0].m_iOK).toBe(ERR.ERR_QUEST_09);
    h.items.set(500, 3);
    // 05:00 HK local
    const day = Math.floor((1_700_000_000 + HK_OFFSET_SEC) / 86400) * 86400 - HK_OFFSET_SEC;
    h.setNow(day + 5 * 3600);
    m.complete(h, done(3));
    expect(ids(h.sent, EV.EGS_QUEST_COMPLETE_ACK)[1].m_iOK).toBe(0);
    expect(h.plans[0]!.conditionItems).toEqual(new Map([[500, 3]]));
    expect(h.plans[0]!.repeat).toBe(true);
    expect(m.newQuest(h, req(3))).toBe(ERR.ERR_QUEST_04); // before 06:00 of the same day
    h.setNow(day + 6 * 3600 + 1);
    expect(m.newQuest(h, req(3))).toBe(0);
  });

  test('epic: village entry accepts 4 and finishes it; completing 4 accepts 5; dungeon visit with upper difficulty', () => {
    const m = new UserQuestManager(questData(), 77n);
    let room: { idAndDif: number; mode: number } | null = null;
    const h = fakeHost({ roomDungeon: () => room });
    h.map = 20000;
    m.epicStateChange(h, 20000);
    expect(m.questList().map(q => [q.m_iID, q.m_vecSubQuestInstance[0]!.m_bIsSuccess])).toEqual([[4, true]]);
    expect(ids(h.sent, EV.EGS_NEW_QUEST_ACK)).toEqual([]); // epic: no ACK
    m.complete(h, done(4));
    expect(m.isQuest(5)).toBe(true);
    room = { idAndDif: 30000, mode: 0 };
    m.onEnterTheDungeon(h); // upper difficulty: script 30000 (normal) matches any difficulty of 3000x
    expect(m.questList().find(q => q.m_iID === 5)!.m_vecSubQuestInstance[0]!.m_bIsSuccess).toBe(true);
  });

  test('skill sub quests; complete-all collects the ACKs; accept items; give up', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    m.newQuest(h, req(7));
    m.onLearnNewSkill(h, [1000]);
    m.onUseSkillPoint(h, 2);
    expect(m.questList()[0]!.m_vecSubQuestInstance.map(s => [s.m_ucClearData, s.m_bIsSuccess])).toEqual([[1, false], [2, false]]);
    m.onLearnNewSkill(h, [1200]);
    m.onUseSkillPoint(h, 1);
    expect(m.questList()[0]!.m_vecSubQuestInstance.map(s => s.m_bIsSuccess)).toEqual([true, true]);
    m.newQuest(h, req(1));
    m.talkWithNpc(h, 9001);
    m.completeAll(h, [done(7), done(1)]);
    const all = ids(h.sent, EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK);
    expect(all.length).toBe(1);
    expect(all[0].m_iOK).toBe(0);
    expect(all[0].m_vecQuestCompleteAck.map((a: any) => a.m_kCompleteQuestInfo.m_iQuestID)).toEqual([7, 1]);
    expect(ids(h.sent, EV.EGS_QUEST_COMPLETE_ACK)).toEqual([]);
    // accept item
    expect(m.newQuest(h, req(9))).toBe(0);
    expect(h.items.get(700)).toBe(1);
    expect(m.giveUp(h, 9)).toBeUndefined();
    expect(ids(h.sent, EV.EGS_GIVE_UP_QUEST_ACK).at(-1).m_iOK).toBe(0);
    expect(m.newQuest(h, req(9))).toBe(ERR.ERR_QUEST_24); // still holds the accept item
  });

  test('load(): unknown quests and sub quests dropped, success recomputed; ongoingForRoom', () => {
    const m = new UserQuestManager(questData(), 77n), h = fakeHost();
    m.load([{ quest_id: 2, c0: 2, c1: 0, c2: 0, c3: 0, c4: 0 }, { quest_id: 999, c0: 0, c1: 0, c2: 0, c3: 0, c4: 0 }, { quest_id: 8, c0: 0, c1: 0, c2: 0, c3: 0, c4: 0 }], [{ quest_id: 1, complete_date: 5 }]);
    expect(m.questList().map(q => q.m_iID)).toEqual([2, 8]);
    expect(m.questList()[0]!.m_vecSubQuestInstance[0]!.m_bIsSuccess).toBe(true);
    expect(m.isComplete(1)).toBe(true);
    h.items.set(600, 1);
    const room = m.ongoingForRoom(id => h.countItem(id));
    expect([...room.keys()]).toEqual([8]);
    expect(room.get(8)!.m_mapSubQuestInfo.get(801)).toEqual({ m_iInInventoryItemCount: 1, m_bSussece: false });
  });
});

describe('skill tree (doc 15 §3)', () => {
  const gd = GameData.load(path.join(import.meta.dir, '../../data/gamedata'));
  const unit = (level: number, sp: number): { uid: bigint; unitClass: number; level: number; skill: UnitSkills } => {
    const p = newSkillPage(gd, 1, level);
    p.m_usSkillPoint = sp;
    return { uid: 1n, unitClass: 1, level, skill: { pages: [p], active: 1, available: 1, maxCS: 0, unsealed: new Set(), slotBEnd: 0, slotBEndText: '', slotBState: 0, notes: new Map() } as any };
  };
  const db = { P_GSkill_New_UPD() {}, updateSkillSlot() {}, P_GSkill_Expand_INS: () => 0, setActiveSkillPage() {} } as any;
  const one = (id: number, lvl: number, page = 1) => ({ m_vecNowLearnSkill: [], m_iActiveSkillPageNumber: page, m_mapSkillList: new Map([[id, { m_iSkillID: id, m_iBeforeSkillLevel: 0, m_iSkillLevel: lvl, m_iSpendSkillCSPoint: 0 }]]) });

  test('learn: SP cost, level requirement, tier exclusivity, upgrade', () => {
    const u = unit(5, 10);
    expect(getSkill(gd, u, one(1000, 1), db).ack.m_iOK).toBe(0);
    expect(u.skill.pages[0]!.m_usSkillPoint).toBe(8);
    expect(getSkill(gd, u, one(1200, 1), db).ack.m_iOK).toBe(ERR.ERR_SKILL_29);
    expect(getSkill(gd, u, one(1201, 1), db).ack.m_iOK).toBe(ERR.ERR_SKILL_03);
    const up = getSkill(gd, u, one(1000, 3), db);
    expect([up.ack.m_iOK, up.ack.m_iRemainSP, up.newSkills, up.levelsBought]).toEqual([0, 4, [], 2]);
    expect(getSkill(gd, u, one(1000, 2), db).ack.m_iOK).toBe(ERR.ERR_SKILL_17); // lower than now
    expect(getSkill(gd, u, one(99999, 1), db).ack.m_iOK).toBe(ERR.ERR_SKILL_01);
  });

  test('reset rules, job change default skills, page ED, SP on level up', () => {
    const u = unit(5, 10);
    getSkill(gd, u, one(1000, 3), db);
    const none = planResetSkill(gd, u, { m_iSkillID: 1000, m_iActiveSkillPageNumber: 1 }, () => 0);
    expect(none.iOK).toBe(ERR.ERR_RESET_SKILL_01);
    const ok = planResetSkill(gd, u, { m_iSkillID: 1000, m_iActiveSkillPageNumber: 1 }, id => (id === 130808 ? 1 : 0));
    expect([ok.iOK, ok.after, ok.refund, ok.itemId]).toEqual([0, 0, 6, 130808]);
    expect(planResetSkill(gd, u, { m_iSkillID: 1001, m_iActiveSkillPageNumber: 1 }, () => 1).iOK).toBe(ERR.ERR_SKILL_20); // default, level 1
    expect(jobChangeDefaultSkills(gd, 10)).toEqual([1208, 100]);
    expect(jobChangeDefaultSkills(gd, 1)).toBeNull();
    expect(nextSkillPageED(u.skill)).toEqual({ m_iOK: 0, m_iED: 50_000_000 });
    addSPointEveryPage(u.skill, 3);
    expect(u.skill.pages[0]!.m_usSkillPoint).toBe(7);
  });
});
