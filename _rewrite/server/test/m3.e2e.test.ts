/**
 * Milestone 3 end to end (doc 15): quest accept / talk / complete / give up with the DB rows (U17), the job change
 * quest (class, stats, default skills, EGS_CHANGE_MY_UNIT_INFO_NOT), skill learning / slots / reset / pages.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { makeMachineID } from '../src/util/strfilter';
import { activePage, SKILL_PAGE_ED } from '../src/game/skill';

const MID = makeMachineID(Uint8Array.from([3, 5, 7, 9, 11, 13, 15, 3, 5, 7, 9, 11, 13, 15]));
const HOST = '127.0.0.1';
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); (srv.gs as any).rng = { rand: () => 0, roulette: () => 0 }; });
afterAll(() => srv?.cleanup());

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const body = async (gs: TestConn, id: number, ms = 5000) => (await gs.wait(id, ms)).body;
const sql = (q: string, ...a: unknown[]) => (srv.game as any).db.query(q).all(...a) as any[];

async function villageUnit(id: string, nick: string, cls = 1) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, cls);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, uid);
  // CheckEpicQuest_SuccessStateChange: epic 11000 (visit village 20000) is accepted on entry and done at once
  const en = await body(r.gs, EV.EGS_NEW_QUEST_NOT);
  expect(en.m_QuestInst.m_iID).toBe(11000);
  const eu = await body(r.gs, EV.EGS_UPDATE_QUEST_NOT);
  expect(eu.m_vecQuestInst.map((q: any) => [q.m_iID, q.m_vecSubQuestInstance[0].m_bIsSuccess])).toEqual([[11000, true]]);
  return { gs: r.gs, uid, v, u: gsUser(uid) };
}

/** give items through the GS insert path (DB + inventory) */
function giveItem(u: any, itemId: number, quantity = 1) {
  const r = (srv.gs as any).insertRewards(u, new Map([[itemId, (srv.gs as any).questItemInfo(itemId, quantity, 0)]]));
  expect(r).toBeDefined();
}

const complete = (questId: number, select: number[] = []) => ({ m_iQuestID: questId, m_iTalkNPCID: 0, m_bAutoComplete: false, m_mapSelectItemID: new Map(select.map(x => [x, 1])) });

describe('quests (doc 15 §2)', () => {
  test('accept → NPC talk → complete: ACKs, UPDATE_QUEST_NOT, rewards, DB rows; repeat / give up', async () => {
    const f = await villageUnit('m3_q1', 'Qa01');
    const uid = Number(f.uid);
    // quest 2700: talk to NPC 10015 (no start NPC), ED 4400, EXP 7000
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 2700, m_iTalkNPCID: 0 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(0);
    const nn = await body(f.gs, EV.EGS_NEW_QUEST_NOT);
    expect(nn.m_QuestInst.m_iID).toBe(2700);
    expect(nn.m_QuestInst.m_vecSubQuestInstance).toEqual([{ m_iID: 3100, m_ucClearData: 0, m_bIsSuccess: false }]);
    expect(sql('SELECT quest_id, c0 FROM GQuests WHERE unit_uid = ? AND quest_id = 2700', uid)).toEqual([{ quest_id: 2700, c0: 0 }]);
    // wrong start NPC / already questing
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 2700, m_iTalkNPCID: 0 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(ERR.ERR_QUEST_01);
    // not finished yet
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(2700));
    expect((await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK)).m_iOK).toBe(ERR.ERR_QUEST_09);
    // the wrong NPC changes nothing (no UPDATE_QUEST_NOT before the ACK)
    f.gs.send(EV.EGS_TALK_WITH_NPC_REQ, { m_iNPCID: 10001 });
    expect((await body(f.gs, EV.EGS_TALK_WITH_NPC_ACK)).m_iOK).toBe(0);
    f.gs.send(EV.EGS_TALK_WITH_NPC_REQ, { m_iNPCID: 10015 });
    const upd = await body(f.gs, EV.EGS_UPDATE_QUEST_NOT);
    expect(upd.m_vecQuestInst.map((q: any) => [q.m_iID, q.m_vecSubQuestInstance[0].m_bIsSuccess])).toEqual([[2700, true]]);
    expect((await body(f.gs, EV.EGS_TALK_WITH_NPC_ACK)).m_iOK).toBe(0);
    // U17: written at once
    expect(sql('SELECT c0 FROM GQuests WHERE unit_uid = ? AND quest_id = 2700', uid)).toEqual([{ c0: 1 }]);
    const ed0 = f.u.unit.ed;
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(2700));
    const ca = await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK);
    expect(ca.m_iOK).toBe(0);
    expect(ca.m_kCompleteQuestInfo.m_iQuestID).toBe(2700);
    expect(ca.m_kCompleteQuestInfo.m_iCompleteCount).toBe(1);
    expect(ca.m_kUpdateUnitInfo.m_kUnitInfo.m_iED).toBe(ed0 + 4400);
    expect(f.u.unit.ed).toBe(ed0 + 4400);
    expect(f.u.unit.level).toBeGreaterThan(1); // 7000 EXP
    expect(sql('SELECT quest_id FROM GQuests WHERE unit_uid = ? AND quest_id = 2700', uid)).toEqual([]);
    expect(sql('SELECT quest_id, repeat FROM GQuestsComplete WHERE unit_uid = ? AND quest_id = 2700', uid)).toEqual([{ quest_id: 2700, repeat: 0 }]);
    expect(srv.game.gup_get_unit_info_by_unituid(uid)!.ed).toBe(ed0 + 4400);
    // a NORMAL quest only once
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 2700, m_iTalkNPCID: 0 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(ERR.ERR_QUEST_04);
    // give up
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 2820, m_iTalkNPCID: 0 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(0);
    await body(f.gs, EV.EGS_NEW_QUEST_NOT);
    f.gs.send(EV.EGS_GIVE_UP_QUEST_REQ, { m_iQuestID: 2820 });
    const gu = await body(f.gs, EV.EGS_GIVE_UP_QUEST_ACK);
    expect([gu.m_iOK, gu.m_iQuestID]).toEqual([0, 2820]);
    expect(sql('SELECT quest_id FROM GQuests WHERE unit_uid = ? AND quest_id = 2820', uid)).toEqual([]);
    f.gs.send(EV.EGS_GIVE_UP_QUEST_REQ, { m_iQuestID: 2820 });
    expect((await body(f.gs, EV.EGS_GIVE_UP_QUEST_ACK)).m_iOK).toBe(ERR.ERR_QUEST_02);
    // quest 13 (tutorial, done at creation): select reward check
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(13, [999999]));
    expect((await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK)).m_iOK).toBe(ERR.ERR_QUEST_15);
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(13, [131641]));
    const c13 = await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK);
    expect(c13.m_iOK).toBe(0);
    expect([...c13.m_kUpdateUnitInfo.m_mapItemObtained.keys()]).toEqual([131641]);
    expect(f.u.unit.inventory.countItem(131641)).toBe(1);
    f.gs.close();
  });

  test('progress survives a reselect (GQuests → SELECT_UNIT_2_NOT)', async () => {
    const f = await villageUnit('m3_q2', 'Qa02');
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 2700, m_iTalkNPCID: 0 });
    await body(f.gs, EV.EGS_NEW_QUEST_NOT);
    f.gs.send(EV.EGS_TALK_WITH_NPC_REQ, { m_iNPCID: 10015 });
    await body(f.gs, EV.EGS_TALK_WITH_NPC_ACK);
    f.gs.close();
    await Bun.sleep(100);
    const r = await loginToCharacterList(HOST, srv.channelPort, 'm3_q2', 'pw', MID);
    const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, f.uid);
    const q = v.n2.m_vecQuest.find((x: any) => x.m_iID === 2700);
    expect(q.m_vecSubQuestInstance).toEqual([{ m_iID: 3100, m_ucClearData: 1, m_bIsSuccess: true }]);
    r.gs.close();
  });

  test('job change quest 5200: collection item taken, class 10, stats, default skills on every page, 1091', async () => {
    const f = await villageUnit('m3_job', 'JobCh01');
    const uid = Number(f.uid);
    const u = f.u;
    u.unit.quests['completed'].set(5190, { m_iQuestID: 5190, m_iCompleteCount: 1, m_tCompleteDate: 0n }); // before quest
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 5200, m_iTalkNPCID: 10007 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(ERR.ERR_QUEST_12); // level 15 needed
    u.unit.level = 15;
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 5200, m_iTalkNPCID: 10007 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(0);
    await body(f.gs, EV.EGS_NEW_QUEST_NOT);
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(5200));
    expect((await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK)).m_iOK).toBe(ERR.ERR_QUEST_09); // no 91680
    giveItem(u, 91680);
    const hp0 = u.unit.stat.m_iBaseHP;
    f.gs.send(EV.EGS_QUEST_COMPLETE_REQ, complete(5200));
    const ca = await body(f.gs, EV.EGS_QUEST_COMPLETE_ACK);
    expect(ca.m_iOK).toBe(0);
    expect(ca.m_kUpdateUnitInfo.m_kUnitInfo.m_cUnitClass).toBe(10);
    const ch = await body(f.gs, EV.EGS_CHANGE_MY_UNIT_INFO_NOT);
    expect(ch).toEqual({ m_cUnitClass: 10, m_iNewDefaultSkill_1: 1208, m_iNewDefaultSkill_2: 100 });
    expect(u.unit.unitClass).toBe(10);
    expect(u.unit.inventory.countItem(91680)).toBe(0);
    expect(u.unit.inventory.countItem(109999)).toBe(1);
    const st = (srv.gs as any).gd.unitStat(10, 15), old = (srv.gs as any).gd.unitStat(1, 15);
    expect(u.unit.stat.m_iBaseHP).toBe(hp0 - old.hp + st.hp);
    expect(sql('SELECT unit_class FROM GUnit WHERE unit_uid = ?', uid)).toEqual([{ unit_class: 10 }]);
    expect(sql('SELECT skill_id FROM GSkill WHERE unit_uid = ? AND page = 1 ORDER BY skill_id', uid).map(r => r.skill_id)).toEqual([100, 1001, 1205, 1208]);
    expect(activePage(u.unit.skill)!.m_vecUserSkillData.map((x: any) => x.m_iSkillID)).toEqual([100, 1001, 1205, 1208]);
    // only one job change quest at a time / not twice
    f.gs.send(EV.EGS_NEW_QUEST_REQ, { m_iQuestID: 5200, m_iTalkNPCID: 10007 });
    expect((await body(f.gs, EV.EGS_NEW_QUEST_ACK)).m_iOK).toBe(ERR.ERR_QUEST_04);
    f.gs.close();
  });
});

describe('skills (doc 15 §3)', () => {
  test('learn / exclusivity / slot / reset / pages', async () => {
    const f = await villageUnit('m3_sk', 'Skill01');
    const uid = Number(f.uid);
    const u = f.u;
    u.unit.level = 15;
    activePage(u.unit.skill)!.m_usSkillPoint = 20;
    const get = (id: number, lvl: number, page = 1) => f.gs.send(EV.EGS_GET_SKILL_REQ, {
      m_vecNowLearnSkill: [], m_iActiveSkillPageNumber: page,
      m_mapSkillList: new Map([[id, { m_iSkillID: id, m_iBeforeSkillLevel: 0, m_iSkillLevel: lvl, m_iSpendSkillCSPoint: 0 }]]),
    });
    get(1000, 2);
    const a1 = await body(f.gs, EV.EGS_GET_SKILL_ACK);
    expect(a1.m_iOK).toBe(0);
    expect(a1.m_iRemainSP).toBe(16); // learn 2 + upgrade 2
    expect(a1.m_mapSkillList.get(1000)).toEqual({ m_iSkillID: 1000, m_iBeforeSkillLevel: 0, m_iSkillLevel: 2, m_iSpendSkillCSPoint: 0 });
    expect(sql('SELECT level FROM GSkill WHERE unit_uid = ? AND page = 1 AND skill_id = 1000', uid)).toEqual([{ level: 2 }]);
    get(1200, 1); // same tier, other column
    expect((await body(f.gs, EV.EGS_GET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_SKILL_29);
    get(1002, 1); // level 20
    expect((await body(f.gs, EV.EGS_GET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_SKILL_03);
    get(1000, 3, 2); // inactive page
    expect((await body(f.gs, EV.EGS_GET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_SKILL_PAGE_01);
    activePage(u.unit.skill)!.m_usSkillPoint = 1;
    get(1201, 1); // 2 SP
    expect((await body(f.gs, EV.EGS_GET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_SKILL_18);
    activePage(u.unit.skill)!.m_usSkillPoint = 16;
    // slot A 0 ← 1000
    f.gs.send(EV.EGS_CHANGE_SKILL_SLOT_REQ, { m_iSlotID: 0, m_iSkillID: 1000 });
    const sl = await body(f.gs, EV.EGS_CHANGE_SKILL_SLOT_ACK);
    expect(sl.m_iOK).toBe(0);
    expect(u.unit.skillData.m_aEquippedSkill[0].m_iSkillID).toBe(1000);
    expect(sql('SELECT s0 FROM GSkillSlot WHERE unit_uid = ? AND page = 1 AND b = 0', uid)).toEqual([{ s0: 1000 }]);
    f.gs.send(EV.EGS_CHANGE_SKILL_SLOT_REQ, { m_iSlotID: 1, m_iSkillID: 1200 }); // not learned
    expect((await body(f.gs, EV.EGS_CHANGE_SKILL_SLOT_ACK)).m_iOK).not.toBe(0);
    // reset: no item → error; in a slot → ERR_RESET_SKILL_05 (checked before the item)
    f.gs.send(EV.EGS_RESET_SKILL_REQ, { m_iSkillID: 1000, m_iActiveSkillPageNumber: 1 });
    expect((await body(f.gs, EV.EGS_RESET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_RESET_SKILL_05);
    f.gs.send(EV.EGS_CHANGE_SKILL_SLOT_REQ, { m_iSlotID: 0, m_iSkillID: 0 });
    expect((await body(f.gs, EV.EGS_CHANGE_SKILL_SLOT_ACK)).m_iOK).toBe(0);
    f.gs.send(EV.EGS_RESET_SKILL_REQ, { m_iSkillID: 1000, m_iActiveSkillPageNumber: 1 });
    expect((await body(f.gs, EV.EGS_RESET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_RESET_SKILL_01);
    giveItem(u, 130808, 2);
    f.gs.send(EV.EGS_RESET_SKILL_REQ, { m_iSkillID: 1000, m_iActiveSkillPageNumber: 1 });
    const rs = await body(f.gs, EV.EGS_RESET_SKILL_ACK);
    expect([rs.m_iOK, rs.m_iDelSkillID, rs.m_iSPoint]).toEqual([0, 1000, 20]);
    expect(rs.m_vecInventorySlotInfo.length).toBe(1);
    expect(u.unit.inventory.countItem(130808)).toBe(1);
    expect(sql('SELECT level FROM GSkill WHERE unit_uid = ? AND skill_id = 1000', uid)).toEqual([]);
    // the default skill keeps level 1
    f.gs.send(EV.EGS_RESET_SKILL_REQ, { m_iSkillID: 1001, m_iActiveSkillPageNumber: 1 });
    expect((await body(f.gs, EV.EGS_RESET_SKILL_ACK)).m_iOK).toBe(ERR.ERR_SKILL_20);
    // pages
    f.gs.send(EV.EGS_GET_NEXT_SKILL_PAGE_ED_REQ);
    expect(await body(f.gs, EV.EGS_GET_NEXT_SKILL_PAGE_ED_ACK)).toEqual({ m_iOK: 0, m_iED: SKILL_PAGE_ED });
    f.gs.send(EV.EGS_EXPAND_SKILL_PAGE_REQ);
    expect((await body(f.gs, EV.EGS_EXPAND_SKILL_PAGE_ACK)).m_iOK).toBe(ERR.ERR_EXPAND_INVENTORY_ED_01);
    u.unit.ed = SKILL_PAGE_ED + 5;
    f.gs.send(EV.EGS_EXPAND_SKILL_PAGE_REQ);
    const ex = await body(f.gs, EV.EGS_EXPAND_SKILL_PAGE_ACK);
    expect([ex.m_iOK, ex.m_iED, ex.m_iTheNumberOfSkillPagesAvailable, ex.m_iSPointAvailable]).toEqual([0, 5, 2, (srv.gs as any).gd.initSkillPoint(15)]);
    expect(ex.m_vecSkillListLearned).toEqual([1001, 1205]);
    expect(srv.game.gup_get_unit_info_by_unituid(uid)!.ed).toBe(5);
    expect(sql('SELECT skill_pages FROM GUnit WHERE unit_uid = ?', uid)).toEqual([{ skill_pages: 2 }]);
    f.gs.send(EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ, { m_iSkillPagesNumberDecidedToUse: 3 });
    expect((await body(f.gs, EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK)).m_iOK).toBe(ERR.ERR_SKILL_PAGE_03);
    f.gs.send(EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ, { m_iSkillPagesNumberDecidedToUse: 2 });
    const dc = await body(f.gs, EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK);
    expect([dc.m_iOK, dc.m_iSPointAvailable]).toEqual([0, (srv.gs as any).gd.initSkillPoint(15)]);
    expect(u.unit.skill.active).toBe(2);
    expect(sql('SELECT active_skill_page FROM GUnit WHERE unit_uid = ?', uid)).toEqual([{ active_skill_page: 2 }]);
    get(1200, 1, 2); // page 2 is free of page 1's choices
    expect((await body(f.gs, EV.EGS_GET_SKILL_ACK)).m_iOK).toBe(0);
    f.gs.close();
  });
});
