/**
 * KUserSkillTree (GameServer/UserSkillTree.cpp) + the skill handlers of GSUserGameCommon.cpp for v1 — doc 15 §3 (U16).
 *
 * The state lives in {@link UnitSkills} on the selected unit; the functions here check a request, change the state,
 * write the DB and return the ACK. The GS (gameserver.ts) does the state filter, ED, items and notifications.
 * Cash skill points (CSP) are expired in v1 (max CSP 0): they are carried but never spent.
 */
import { ERR } from '../proto/gen/errors';
import type {
  KUserSkillPageData, KSkillData, KUnitSkillData, KEGS_GET_SKILL_REQ, KEGS_GET_SKILL_ACK, KGetSkillInfo, KEGS_CHANGE_SKILL_SLOT_REQ,
  KEGS_CHANGE_SKILL_SLOT_ACK, KEGS_RESET_SKILL_REQ, KEGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK, KEGS_EXPAND_SKILL_PAGE_ACK,
} from '../proto/gen/types';
import type { GameData } from '../data/gamedata';

/** KUserSkillTree::MAX_SKILL_SLOT (A 0..3, B 4..7) */
export const MAX_SKILL_SLOT = 8;
/** the ED price of the 2nd and 3rd skill page (GetNextSkillPageED) */
export const SKILL_PAGE_ED = 50_000_000;
/** pages that can be bought with ED: up to 3 */
export const MAX_SKILL_PAGES_ED = 3;
/** EGS_RESET_SKILL_REQ items, checked in this order; the first one is not consumed */
export const RESET_SKILL_ITEMS = [60008069, 160947, 135433, 130808, 60001726, 67006453, 67006451, 200730] as const;
export const RESET_SKILL_ITEM_UNLIMITED = 60008069;
/** CXSLSkillTree::SI_ETC_WS_COMMON_LOVE */
const SI_ETC_WS_COMMON_LOVE = 900;

export interface UnitSkills {
  /** m_vecUserSkillPageData (index = page − 1) */
  pages: KUserSkillPageData[];
  /** 1-based active page (0 = none: every page request fails) */
  active: number;
  available: number;
  maxCS: number;
  unsealed: Set<number>;
  /** m_tSkillSlotBEndDate (epoch seconds) */
  slotBEnd: number;
  slotBEndText: string;
  slotBState: number;
  notes: Map<number, number>;
}

/** the DB calls (db/game.ts) */
export interface SkillDB {
  P_GSkill_New_UPD(unitUid: number, page: number, skills: { id: number; level: number; cs: number }[]): void;
  updateSkillSlot(unitUid: number, page: number, b: 0 | 1, ids: number[]): void;
  P_GSkill_Expand_INS(unitUid: number, page: number, skills: number[]): number;
  setActiveSkillPage(unitUid: number, page: number): void;
}

const sd = (id = 0, lv = 0): KSkillData => ({ m_iSkillID: id, m_cSkillLevel: lv });

export function activePage(s: UnitSkills): KUserSkillPageData | undefined {
  return s.active >= 1 && s.active <= s.pages.length ? s.pages[s.active - 1] : undefined;
}

export function skillLevel(p: KUserSkillPageData | undefined, id: number): number {
  return p?.m_vecUserSkillData.find(x => x.m_iSkillID === id)?.m_cSkillLevel ?? 0;
}

function setSkillLevel(p: KUserSkillPageData, id: number, level: number, cs = 0) {
  const i = p.m_vecUserSkillData.findIndex(x => x.m_iSkillID === id);
  if (level <= 0) { if (i >= 0) p.m_vecUserSkillData.splice(i, 1); return; }
  if (i >= 0) { p.m_vecUserSkillData[i]!.m_cSkillLevel = level; p.m_vecUserSkillData[i]!.m_cSkillCSPoint = cs; }
  else { p.m_vecUserSkillData.push({ m_iSkillID: id, m_cSkillLevel: level, m_cSkillCSPoint: cs }); p.m_vecUserSkillData.sort((a, b) => a.m_iSkillID - b.m_iSkillID); }
}

/** the slot ids of the active page: A 0..3, B 4..7 */
function slotIds(p: KUserSkillPageData): number[] { return [...p.m_aEquippedSkill.map(x => x.m_iSkillID), ...p.m_aEquippedSkillSlotB.map(x => x.m_iSkillID)]; }

/** KUnitSkillData of GetUnitInfo / GetRoomUserInfo from the active page */
export function unitSkillData(s: UnitSkills): KUnitSkillData {
  const p = activePage(s);
  const lv = (id: number) => (id === SI_ETC_WS_COMMON_LOVE ? 0 : skillLevel(p, id));
  const a = p ? p.m_aEquippedSkill.map(x => sd(x.m_iSkillID, lv(x.m_iSkillID))) : [sd(), sd(), sd(), sd()];
  const b = p ? p.m_aEquippedSkillSlotB.map(x => sd(x.m_iSkillID, lv(x.m_iSkillID))) : [sd(), sd(), sd(), sd()];
  return {
    m_aEquippedSkill: a, m_aEquippedSkillSlotB: b, m_wstrSkillSlotBEndDate: s.slotBEndText, m_cSkillSlotBExpirationState: s.slotBState,
    m_vecPassiveSkill: (p?.m_vecUserSkillData ?? []).map(x => sd(x.m_iSkillID, x.m_cSkillLevel)).sort((x, y) => x.m_iSkillID - y.m_iSkillID),
    m_vecGuildPassiveSkill: [], m_vecSkillNote: [...s.notes.entries()].sort((x, y) => x[0] - y[0]).map(e => e[1]),
    m_nActiveSkillPagesNumber: s.active, m_nTheNumberOfSkillPagesAvailable: s.available,
  };
}

/** AddSPointEveryPage (level up) */
export function addSPointEveryPage(s: UnitSkills, n: number) {
  for (const p of s.pages) p.m_usSkillPoint = Math.max(0, p.m_usSkillPoint + n) & 0xffff;
}

/** the tier holds one of the unit class's default skills */
function tierHasDefault(gd: GameData, unitClass: number, tier: number): boolean {
  const row = new Set(gd.defaultSkillRow(unitClass).filter(x => x > 0));
  for (const n of gd.skillTree.get(unitClass)?.values() ?? []) if (n.tier === tier && row.has(n.skillId)) return true;
  return false;
}

/** the other skill of a 0/1 column pair in the same tier */
function tierSiblings(gd: GameData, unitClass: number, skillId: number): number[] {
  const n = gd.skillNode(unitClass, skillId);
  if (!n || (n.column !== 0 && n.column !== 1)) return [];
  const out: number[] = [];
  for (const o of gd.skillTree.get(unitClass)?.values() ?? []) if (o.tier === n.tier && o.column === 1 - n.column) out.push(o.skillId);
  return out;
}

// ---------------------------------------------------------------------------------------------------
// EGS_GET_SKILL_REQ (GSUserGameCommon L3153 → KUserSkillTree::CheckGetNewSkill / GetNecessarySkillPoint)

export interface GetSkillResult { ack: KEGS_GET_SKILL_ACK; newSkills: number[]; levelsBought: number }

export function getSkill(gd: GameData, unit: { uid: bigint; unitClass: number; level: number; skill: UnitSkills }, req: KEGS_GET_SKILL_REQ, db: SkillDB): GetSkillResult {
  const s = unit.skill;
  const fail = (iOK: number): GetSkillResult => ({
    ack: { m_iOK: iOK, m_iActiveSkillPageNumber: req.m_iActiveSkillPageNumber, m_mapSkillList: new Map(), m_iRemainSP: activePage(s)?.m_usSkillPoint ?? 0, m_iRemainCSP: activePage(s)?.m_usCashSkillPoint ?? 0 },
    newSkills: [], levelsBought: 0,
  });
  const p = activePage(s);
  if (!p || req.m_iActiveSkillPageNumber !== s.active) return fail(ERR.ERR_SKILL_PAGE_01);
  if (req.m_mapSkillList.size === 0) return fail(ERR.ERR_SKILL_09);
  const cls = unit.unitClass;
  const learnedOrRequested = (id: number) => skillLevel(p, id) > 0 || (req.m_mapSkillList.get(id)?.m_iSkillLevel ?? 0) > 0;
  let cost = 0;
  for (const [id, info] of req.m_mapSkillList) {
    const t = gd.skills.get(id), node = gd.skillNode(cls, id);
    if (!t || !node) return fail(ERR.ERR_SKILL_01);
    const cur = skillLevel(p, id), lvl = info.m_iSkillLevel;
    if (cur >= node.master || lvl > node.master || lvl <= 0) return fail(ERR.ERR_SKILL_00);
    if ((t.requireLevel[lvl - 1] ?? Number.MAX_SAFE_INTEGER) > unit.level) return fail(ERR.ERR_SKILL_03);
    if (t.bornSealed && !s.unsealed.has(id)) return fail(ERR.ERR_SKILL_15);
    if (node.master === 0) return fail(ERR.ERR_SKILL_16);
    if (node.preceding > 0 && !learnedOrRequested(node.preceding)) return fail(ERR.ERR_SKILL_07);
    if (!tierHasDefault(gd, cls, node.tier)) {
      for (const sib of tierSiblings(gd, cls, id)) if (learnedOrRequested(sib)) return fail(ERR.ERR_SKILL_29);
    }
    const delta = lvl - cur;
    if (delta < 0) return fail(ERR.ERR_SKILL_17);
    cost += cur > 0 ? t.upgradeSP * delta : t.learnSP + t.upgradeSP * (lvl - 1);
  }
  if (p.m_usSkillPoint <= 0) return fail(ERR.ERR_SKILL_17);
  if (cost > p.m_usSkillPoint) return fail(ERR.ERR_SKILL_18);
  const out = new Map<number, KGetSkillInfo>();
  const rows: { id: number; level: number; cs: number }[] = [];
  const newSkills: number[] = [];
  let bought = 0;
  for (const [id, info] of req.m_mapSkillList) {
    const cur = skillLevel(p, id);
    out.set(id, { m_iSkillID: id, m_iBeforeSkillLevel: cur, m_iSkillLevel: info.m_iSkillLevel, m_iSpendSkillCSPoint: 0 });
    rows.push({ id, level: info.m_iSkillLevel, cs: 0 });
    if (cur === 0) newSkills.push(id);
    bought += info.m_iSkillLevel - cur;
  }
  try { db.P_GSkill_New_UPD(Number(unit.uid), s.active, rows); }
  catch { return fail(ERR.ERR_SKILL_24); } // DB failure: nothing was taken (the original refunds the SP)
  p.m_usSkillPoint -= cost;
  for (const r of rows) setSkillLevel(p, r.id, r.level, 0);
  return {
    ack: { m_iOK: ERR.NET_OK, m_iActiveSkillPageNumber: s.active, m_mapSkillList: out, m_iRemainSP: p.m_usSkillPoint, m_iRemainCSP: p.m_usCashSkillPoint },
    newSkills, levelsBought: bought,
  };
}

// ---------------------------------------------------------------------------------------------------
// EGS_CHANGE_SKILL_SLOT_REQ (KUserSkillTree::ChangeSkillSlot L193)

export function changeSkillSlot(unit: { uid: bigint; skill: UnitSkills }, req: KEGS_CHANGE_SKILL_SLOT_REQ, now: number, db: SkillDB): KEGS_CHANGE_SKILL_SLOT_ACK {
  const s = unit.skill;
  const p = activePage(s);
  const ack = (iOK: number, a: Partial<KEGS_CHANGE_SKILL_SLOT_ACK> = {}): KEGS_CHANGE_SKILL_SLOT_ACK =>
    ({ m_iOK: iOK, m_iSlotID: req.m_iSlotID, m_iSkillID: req.m_iSkillID, m_iSlotID2: -1, m_iSkillID2: 0, ...a });
  const slot = req.m_iSlotID, skill = req.m_iSkillID;
  if (!p || slot < 0 || slot >= MAX_SKILL_SLOT) return ack(ERR.ERR_SKILL_09);
  const ids = slotIds(p);
  const isB = (i: number) => i >= 4;
  if (skill > 0 && skillLevel(p, skill) <= 0) return ack(ERR.ERR_SKILL_10);
  if (skill > 0 && isB(slot) && now > s.slotBEnd) return ack(ERR.ERR_SKILL_13);
  // swap: the slot that holds the skill gets the skill of the target slot (only for a real skill: doc 15 D8)
  const slot2 = skill > 0 ? ids.indexOf(skill) : -1;
  const skill2 = ids[slot]!;
  if (slot2 >= 0 && slot2 !== slot) {
    if (skill2 > 0 && skillLevel(p, skill2) <= 0) return ack(ERR.ERR_SKILL_10);
    if (skill2 > 0 && isB(slot2) && now > s.slotBEnd) return ack(ERR.ERR_SKILL_13);
    ids[slot2] = skill2; // the original first wrote 2 here when the target slot was empty (doc 15 D8)
  }
  ids[slot] = skill;
  try {
    db.updateSkillSlot(Number(unit.uid), s.active, 0, ids.slice(0, 4));
    db.updateSkillSlot(Number(unit.uid), s.active, 1, ids.slice(4, 8));
  } catch { return ack(ERR.ERR_SKILL_24); }
  ids.slice(0, 4).forEach((id, i) => { p.m_aEquippedSkill[i] = sd(id, 0); });
  ids.slice(4, 8).forEach((id, i) => { p.m_aEquippedSkillSlotB[i] = sd(id, 0); });
  const swapped = slot2 >= 0 && slot2 !== slot;
  return ack(ERR.NET_OK, { m_iSlotID2: swapped ? slot2 : -1, m_iSkillID2: swapped ? skill2 : 0 });
}

// ---------------------------------------------------------------------------------------------------
// EGS_RESET_SKILL_REQ (GSUserGameCommon L3399 → KUserSkillTree::CheckResetSkill)

export interface ResetPlan { iOK: number; skillId: number; after: number; refund: number; itemId: number }

/** checks + the item to use; nothing is changed */
export function planResetSkill(gd: GameData, unit: { unitClass: number; skill: UnitSkills }, req: KEGS_RESET_SKILL_REQ, countItem: (id: number) => number): ResetPlan {
  const s = unit.skill;
  const r: ResetPlan = { iOK: ERR.NET_OK, skillId: req.m_iSkillID, after: 0, refund: 0, itemId: 0 };
  const p = activePage(s);
  if (!p || req.m_iActiveSkillPageNumber !== s.active) return { ...r, iOK: ERR.ERR_SKILL_PAGE_01 };
  const t = gd.skills.get(req.m_iSkillID), node = gd.skillNode(unit.unitClass, req.m_iSkillID);
  if (!t || !node) return { ...r, iOK: ERR.ERR_RESET_SKILL_00 };
  const lvl = skillLevel(p, req.m_iSkillID);
  if (lvl < 1) return { ...r, iOK: ERR.ERR_SKILL_20 };
  const isDefault = gd.defaultSkillRow(unit.unitClass).includes(req.m_iSkillID);
  const after = isDefault || node.following.some(f => skillLevel(p, f) > 0) ? 1 : 0;
  if (after >= lvl) return { ...r, iOK: ERR.ERR_SKILL_20 }; // nothing to reset (doc 15 D9)
  if (after === 0 && slotIds(p).includes(req.m_iSkillID)) return { ...r, iOK: ERR.ERR_RESET_SKILL_05 };
  const itemId = RESET_SKILL_ITEMS.find(id => countItem(id) > 0);
  if (itemId === undefined) return { ...r, iOK: ERR.ERR_RESET_SKILL_01 };
  return { ...r, after, itemId, refund: (after === 0 ? t.learnSP : 0) + t.upgradeSP * (lvl - 1) };
}

export function applyResetSkill(unit: { uid: bigint; skill: UnitSkills }, plan: ResetPlan, db: SkillDB): boolean {
  const s = unit.skill;
  const p = activePage(s)!;
  try { db.P_GSkill_New_UPD(Number(unit.uid), s.active, [{ id: plan.skillId, level: plan.after, cs: 0 }]); } catch { return false; }
  setSkillLevel(p, plan.skillId, plan.after, 0);
  p.m_usSkillPoint = (p.m_usSkillPoint + plan.refund) & 0xffff;
  return true;
}

// ---------------------------------------------------------------------------------------------------
// skill pages (GSUserGameCommon L6085–L6345)

/** EGS_GET_NEXT_SKILL_PAGE_ED_REQ */
export function nextSkillPageED(s: UnitSkills): { m_iOK: number; m_iED: number } {
  if (s.available >= 1 && s.available < MAX_SKILL_PAGES_ED) return { m_iOK: ERR.NET_OK, m_iED: SKILL_PAGE_ED };
  return { m_iOK: ERR.ERR_SKILL_PAGE_02, m_iED: 0 };
}

/** a new page with the class's default skills (level 1), empty slots and SP = GetCalcInitSkillPoint(level) */
export function newSkillPage(gd: GameData, unitClass: number, level: number): KUserSkillPageData {
  const ids = gd.defaultSkillRow(unitClass).filter(x => x > 0);
  return {
    m_aEquippedSkill: [sd(), sd(), sd(), sd()], m_aEquippedSkillSlotB: [sd(), sd(), sd(), sd()],
    m_usSkillPoint: gd.initSkillPoint(level) & 0xffff, m_usCashSkillPoint: 0,
    m_vecUserSkillData: ids.map(id => ({ m_iSkillID: id, m_cSkillLevel: 1, m_cSkillCSPoint: 0 })).sort((a, b) => a.m_iSkillID - b.m_iSkillID),
  };
}

/** EGS_EXPAND_SKILL_PAGE_REQ: the ED check and payment are done by the caller (`ed` = ED before) */
export function expandSkillPage(gd: GameData, unit: { uid: bigint; unitClass: number; level: number; skill: UnitSkills }, ed: number, db: SkillDB): KEGS_EXPAND_SKILL_PAGE_ACK {
  const s = unit.skill;
  const ack = (iOK: number, a: Partial<KEGS_EXPAND_SKILL_PAGE_ACK> = {}): KEGS_EXPAND_SKILL_PAGE_ACK => ({
    m_iOK: iOK, m_iED: ed, m_iTheNumberOfSkillPagesAvailable: s.available, m_iSPointAvailable: 0, m_iCSPointAvailable: 0,
    m_vecSkillListLearned: [], m_vecUnsealedSkillID: [], m_bPayWithED: true, ...a,
  });
  if (nextSkillPageED(s).m_iOK !== ERR.NET_OK) return ack(ERR.ERR_SKILL_PAGE_02);
  if (ed < SKILL_PAGE_ED) return ack(ERR.ERR_EXPAND_INVENTORY_ED_01);
  const page = newSkillPage(gd, unit.unitClass, unit.level);
  const ids = page.m_vecUserSkillData.map(x => x.m_iSkillID);
  let r = -1;
  try { r = db.P_GSkill_Expand_INS(Number(unit.uid), s.available + 1, ids); } catch { r = -1; }
  if (r !== 0) return ack(ERR.ERR_SKILL_PAGE_02);
  s.pages.length = s.available; // drop pages beyond the count (SEL quirk) before appending
  s.pages.push(page);
  s.available++;
  return ack(ERR.NET_OK, {
    m_iED: ed - SKILL_PAGE_ED, m_iTheNumberOfSkillPagesAvailable: s.available, m_iSPointAvailable: page.m_usSkillPoint,
    m_iCSPointAvailable: 0, m_vecSkillListLearned: ids, m_vecUnsealedSkillID: [...s.unsealed].sort((a, b) => a - b),
  });
}

/** EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ */
export function decideSkillPage(unit: { uid: bigint; skill: UnitSkills }, page: number, db: SkillDB): KEGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK {
  const s = unit.skill;
  const empty: KUserSkillPageData = { m_aEquippedSkill: [sd(), sd(), sd(), sd()], m_aEquippedSkillSlotB: [sd(), sd(), sd(), sd()], m_usSkillPoint: 0, m_usCashSkillPoint: 0, m_vecUserSkillData: [] };
  if (page < 1 || page > s.available || page > s.pages.length) {
    return { m_iOK: ERR.ERR_SKILL_PAGE_03, m_iSkillPagesNumberDecidedToUse: page, m_iSPointAvailable: 0, m_iCSPointAvailable: 0, m_kUserSkillPageData: empty };
  }
  try { db.setActiveSkillPage(Number(unit.uid), page); }
  catch { return { m_iOK: ERR.ERR_SKILL_PAGE_03, m_iSkillPagesNumberDecidedToUse: page, m_iSPointAvailable: 0, m_iCSPointAvailable: 0, m_kUserSkillPageData: empty }; }
  s.active = page;
  const p = s.pages[page - 1]!;
  return { m_iOK: ERR.NET_OK, m_iSkillPagesNumberDecidedToUse: page, m_iSPointAvailable: p.m_usSkillPoint, m_iCSPointAvailable: p.m_usCashSkillPoint, m_kUserSkillPageData: structuredClone(p) };
}

// ---------------------------------------------------------------------------------------------------
// job change (Handler_DBE_QUEST_COMPLETE_ACK → KGSUser: default skills of the new class on every page)

/**
 * GetUnitClassDefaultSkill(newClass): entries [2, 3] for a 1st job (class 10..99), [4, 5] for a 2nd job (class ≥ 100);
 * anything else → null (ERR_QUEST_18).
 */
export function jobChangeDefaultSkills(gd: GameData, newClass: number): [number, number] | null {
  const row = gd.defaultSkills.get(newClass);
  if (!row) return null;
  if (newClass >= 100) return [row[4] ?? 0, row[5] ?? 0];
  if (newClass >= 10) return [row[2] ?? 0, row[3] ?? 0];
  return null;
}

/** add the two default skills (level 1) to every page */
export function addDefaultSkillsEveryPage(s: UnitSkills, ids: number[]) {
  for (const p of s.pages) for (const id of ids) if (id > 0 && skillLevel(p, id) <= 0) setSkillLevel(p, id, 1, 0);
}
