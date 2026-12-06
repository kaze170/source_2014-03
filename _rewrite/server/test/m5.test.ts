/**
 * Milestone 5 unit tests (doc 17): the new item templet fields and tables, KInventory move / buy / sell / discard /
 * quick slot / sort / expand / repair rules and the equipped stat (inventory.ts), SQT_ITEM_USE (quest.ts).
 */
import { describe, expect, test } from 'bun:test';
import { GameData, defaultGameDataDir } from '../src/data/gamedata';
import {
  Inventory, ST, PT, IG, SPT, EP, NESI_END, newItemInfo, suitableForSlot, unitClassDownGrade, unitClassBaseGrade, compareUnitClass,
  isAbleToEquip, sellPrice, calcAtkDefStat, maxSlotSize, type UnitCtx,
} from '../src/game/inventory';
import { QuestData, QT, QRT, SQT } from '../src/data/quest';
import { UserQuestManager, type QuestHost } from '../src/game/quest';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import type { KInventoryItemInfo } from '../src/proto/gen/types';

const gd = GameData.load(defaultGameDataDir());
const templ = (id: number) => gd.items.get(id);
const ELSWORD: UnitCtx = { level: 10, unitClass: 1, unitType: 1 };
const LOW: UnitCtx = { level: 1, unitClass: 1, unitType: 1 };

/** an inventory with the base slot sizes and the given items */
function inv(items: { uid: bigint; id: number; cat: number; slot: number; q?: number; e?: number; ench?: number }[] = [], extra = new Map<number, number>()) {
  const i = new Inventory();
  const m = new Map<bigint, KInventoryItemInfo>(items.map(x => [x.uid, {
    m_iItemUID: x.uid, m_cSlotCategory: x.cat, m_sSlotID: x.slot,
    m_kItemInfo: newItemInfo({ m_iItemID: x.id, m_cUsageType: templ(x.id)!.periodType, m_iQuantity: x.q ?? 1, m_sEndurance: x.e ?? 0, m_cEnchantLevel: x.ench ?? 0 }),
  }]));
  i.init(extra, m);
  return i;
}

const SWORD = 1004000;   // (舊)青銅大劍: Elsword, Lv 4, 16800 ED, PT_ENDURANCE 10000, RepairED 1.2, atkP 262
const STARTER = 100;     // (舊)破舊見習戰士長劍: ONE_CLASS 1, Lv 1, atkP 90 / atkM 74, RepairED 0.2
const COMMON = 30154;    // 班得斯的大劍: Lv 12, RelLv atkP / atkM 14 → CalcCommonItemStat
const POTION = 77010;    // 初級魔力藥水: quick slot, PT_QUANTITY 100, 150 ED, CoolTime 30
const QUEST_ITEM = 90980; // IT_QUEST, SPT_NONE
const MATERIAL = 61205;  // PT_QUANTITY 300, 1000 ED

describe('item templets and tables (doc 17 §1)', () => {
  test('new templet fields; m_byDefMagicRelLV uses the kim value (U9, §1.2)', () => {
    const s = templ(SWORD)!;
    expect([s.price, s.shopPriceType, s.useCondition, s.stat.atkP, s.isCommon]).toEqual([16800, SPT.GP, 2, 262, false]);
    expect(s.repairED).toBeCloseTo(1.2, 5);
    const c = templ(COMMON)!;
    expect([c.relLv.atkP, c.relLv.atkM, c.relLv.defM, c.isCommon]).toEqual([14, 14, 0, true]);
    expect(templ(POTION)!.coolTime).toBe(30);
    expect(templ(30224)!.relLv).toEqual({ hp: 0, atkP: 0, atkM: 0, defP: 9, defM: 9 });
    expect([...gd.items.values()].filter(t => t.relLv.defM !== 0).length).toBe(399); // doc 05 §9.1
  });
  test('ShopItem / EnchantTable / CharacterStatTable / EDInventoryExpand', () => {
    expect(gd.npcSellItems.size).toBeGreaterThan(300);
    expect(gd.npcSellItems.has(SWORD)).toBe(true);
    expect(gd.npcSellItems.has(POTION)).toBe(true);
    expect(gd.enchantRate.get(0)).toBe(1);
    expect(gd.enchantRate.get(3)).toBeCloseTo(1.09, 5);
    expect(gd.enchantRate.get(20)).toBeCloseTo(8.75, 5);
    expect(gd.charStat.eqip.get(EP.WEAPON_HAND)).toEqual({ atkP: 1, defP: 0, atkM: 1, defM: 0, hp: Math.fround(0.1) });
    expect(gd.charStat.unitType.get(1)).toEqual({ atkP: 450, defP: 100, atkM: 370, defM: 83, hp: 11250 });
    expect(gd.charStat.unitType.size).toBe(9);
    expect(gd.charStat.unitClass.has(100)).toBe(true);
    expect([...gd.inventoryGradeED]).toEqual([[1, 5000000], [2, 10000000], [3, 24000000], [4, 75000000]]);
  });
  test('ITEM_GRADE starts at NONE = 0 (M5-14)', () => {
    expect([IG.NONE, IG.UNIQUE, IG.ELITE, IG.RARE, IG.NORMAL, IG.LOW]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(templ(STARTER)!.grade).toBe(IG.LOW);
  });
});

describe('equip rules (doc 17 §2.1)', () => {
  test('class down / base grade', () => {
    expect([unitClassDownGrade(100), unitClassDownGrade(10), unitClassDownGrade(1), unitClassDownGrade(119), unitClassDownGrade(9)]).toEqual([10, 1, 1, 31, 0]);
    expect([unitClassBaseGrade(100), unitClassBaseGrade(121), unitClassBaseGrade(32), unitClassBaseGrade(122), unitClassBaseGrade(5)]).toEqual([1, 8, 9, 9, 5]);
  });
  test('CompareUnitClass / IsAbleToEquip', () => {
    const st = templ(STARTER)!; // ONE_CLASS 1
    expect(compareUnitClass(st, { level: 1, unitClass: 1, unitType: 1 })).toBe(true);
    expect(compareUnitClass(st, { level: 1, unitClass: 100, unitType: 1 })).toBe(true); // base grade of Lord Knight
    expect(compareUnitClass(st, { level: 1, unitClass: 2, unitType: 2 })).toBe(false);
    expect(isAbleToEquip(templ(SWORD), LOW)).toBe(false); // Lv 4
    expect(isAbleToEquip(templ(SWORD), ELSWORD)).toBe(true);
    expect(isAbleToEquip(templ(SWORD), { level: 10, unitClass: 2, unitType: 2 })).toBe(false);
  });
  test('IsSuitableSlot per category / equip slot', () => {
    const s = templ(SWORD)!, p = templ(POTION)!;
    expect(suitableForSlot(s, ST.EQUIP, 0)).toBe(true);
    expect(suitableForSlot(s, ST.E_EQUIP, 9)).toBe(true);   // NESI weapon
    expect(suitableForSlot(s, ST.E_EQUIP, 10)).toBe(false); // fashion weapon
    expect(suitableForSlot(s, ST.QUICK_SLOT, 0)).toBe(false);
    expect(suitableForSlot(p, ST.QUICK_SLOT, 0)).toBe(true);
    expect(suitableForSlot(p, ST.E_QUICK_SLOT, 0)).toBe(true);
    expect(suitableForSlot(s, ST.BANK, 0)).toBe(true);
    expect(suitableForSlot(s, ST.E_SKILL, 0)).toBe(false);
    expect(NESI_END).toBe(21);
  });
  test('MoveItem: equip, swap, unequip, level / broken / sealed checks', () => {
    const i = inv([{ uid: 1n, id: SWORD, cat: ST.EQUIP, slot: 0, e: 10000 }, { uid: 2n, id: STARTER, cat: ST.E_EQUIP, slot: 9, e: 10000 }]);
    expect(i.moveItem(ST.EQUIP, 0, ST.E_EQUIP, 9, LOW, templ, false, 0).ok).toBe(false); // level
    const r = i.moveItem(ST.EQUIP, 0, ST.E_EQUIP, 9, ELSWORD, templ, false, 0);
    expect(r.ok).toBe(true);
    expect(r.changed.map(x => [x.m_cSlotCategory, x.m_sSlotID, x.m_iItemUID])).toEqual([[ST.EQUIP, 0, 2n], [ST.E_EQUIP, 9, 1n]]);
    // unequip into an empty slot
    const u = i.moveItem(ST.E_EQUIP, 9, ST.EQUIP, 5, ELSWORD, templ, false, 0);
    expect(u.changed.map(x => x.m_iItemUID)).toEqual([0n, 1n]);
    expect(i.equippedMap().size).toBe(0);
    // same position → ok, nothing changed; to E_SKILL → fail
    expect(i.moveItem(ST.EQUIP, 5, ST.EQUIP, 5, ELSWORD, templ, false, 0)).toEqual({ ok: true, changed: [], deleted: [] });
    expect(i.moveItem(ST.EQUIP, 5, ST.E_SKILL, 0, ELSWORD, templ, false, 0).ok).toBe(false);
    const b = inv([{ uid: 3n, id: SWORD, cat: ST.EQUIP, slot: 0, e: 10000, ench: -1 }]);
    expect(b.moveItem(ST.EQUIP, 0, ST.E_EQUIP, 9, ELSWORD, templ, false, 0).ok).toBe(false); // broken
  });
  test('MoveItem: PT_QUANTITY stacks merge; quick slot move starts the cool time', () => {
    const i = inv([{ uid: 1n, id: POTION, cat: ST.QUICK_SLOT, slot: 0, q: 60 }, { uid: 2n, id: POTION, cat: ST.E_QUICK_SLOT, slot: 0, q: 70 }]);
    const r = i.moveItem(ST.QUICK_SLOT, 0, ST.E_QUICK_SLOT, 0, ELSWORD, templ, true, 1234);
    expect(r.ok).toBe(true);
    expect(i.items.get(2n)!.m_kItemInfo.m_iQuantity).toBe(100);
    expect(i.items.get(1n)!.m_kItemInfo.m_iQuantity).toBe(30);
    expect(i.coolTime.get(POTION)).toBe(1234);
    const j = inv([{ uid: 1n, id: POTION, cat: ST.QUICK_SLOT, slot: 0, q: 20 }, { uid: 2n, id: POTION, cat: ST.QUICK_SLOT, slot: 1, q: 30 }]);
    const m = j.moveItem(ST.QUICK_SLOT, 0, ST.QUICK_SLOT, 1, ELSWORD, templ, false, 0);
    expect(m.deleted).toEqual([1n]);
    expect(m.changed.map(x => [x.m_iItemUID, x.m_kItemInfo.m_iQuantity])).toEqual([[0n, 0], [2n, 50]]);
  });
});

describe('shop (doc 17 §2.2 / §2.3)', () => {
  const ctx = (ed: number) => ({ ed, apoint: 0, pvpRank: 0, isNpcSellItem: (id: number) => gd.npcSellItems.has(id) });
  test('PrepareBuy: checks and the plan', () => {
    const i = inv([{ uid: 1n, id: POTION, cat: ST.QUICK_SLOT, slot: 0, q: 95 }]);
    expect(i.prepareBuy(new Map([[QUEST_ITEM, 1]]), false, 0, ctx(1e9), templ)).toEqual({ err: ERR.ERR_BUY_ED_ITEM_06 });
    expect(i.prepareBuy(new Map([[SWORD, 0]]), false, 0, ctx(1e9), templ)).toEqual({ err: ERR.ERR_BUY_ED_ITEM_05 });
    expect(i.prepareBuy(new Map([[SWORD, 1]]), false, 0, ctx(16799), templ)).toEqual({ err: ERR.ERR_BUY_ED_ITEM_05 });
    expect(i.items.get(1n)!.m_kItemInfo.m_iQuantity).toBe(95); // nothing changed on failure
    const r = i.prepareBuy(new Map([[POTION, 210], [SWORD, 2]]), false, 0, ctx(1e9), templ);
    if ('err' in r) throw new Error(`err ${r.err}`);
    expect(r.totalED).toBe(210 * 150 + 2 * 16800);
    expect(r.updated.map(x => x.m_kItemInfo.m_iQuantity)).toEqual([100]);
    expect(r.newItems.map(x => [x.m_iItemID, x.m_iQuantity, x.m_sEndurance])).toEqual([[POTION, 100, 0], [POTION, 100, 0], [POTION, 5, 0], [SWORD, 1, 10000], [SWORD, 1, 10000]]);
    // debug buy (GM): any templet, free
    const d = i.prepareBuy(new Map([[QUEST_ITEM, 1]]), true, 0, ctx(0), templ);
    expect('err' in d ? d.err : d.totalED).toBe(0);
  });
  test('GetSellPrice / ProcessSell', () => {
    expect(sellPrice(templ(SWORD)!, { m_kItemInfo: newItemInfo({ m_iItemID: SWORD, m_sEndurance: 10000 }) } as KInventoryItemInfo, 1)).toBe(3360);
    expect(sellPrice(templ(SWORD)!, { m_kItemInfo: newItemInfo({ m_iItemID: SWORD, m_sEndurance: 5000 }) } as KInventoryItemInfo, 1)).toBe(1680);
    expect(sellPrice(templ(MATERIAL)!, { m_kItemInfo: newItemInfo({ m_iItemID: MATERIAL }) } as KInventoryItemInfo, 7)).toBe(1400);
    const i = inv([{ uid: 1n, id: MATERIAL, cat: ST.MATERIAL, slot: 0, q: 10 }, { uid: 2n, id: SWORD, cat: ST.EQUIP, slot: 0, e: 10000 }, { uid: 3n, id: QUEST_ITEM, cat: ST.QUEST, slot: 0, q: 5 }]);
    expect(i.processSell(1n, 11, 0, templ)).toBeUndefined();
    expect(i.processSell(1n, 0, 0, templ)).toBeUndefined();
    expect(i.processSell(3n, 1, 0, templ)).toBeUndefined(); // SPT_NONE
    expect(i.processSell(2n, 1, 2e9 - 100, templ)).toBeUndefined(); // CheckMaxED
    const a = i.processSell(1n, 4, 0, templ)!;
    expect([a.ed, a.deleted, a.info.m_kItemInfo.m_iQuantity]).toEqual([800, false, 6]);
    const b = i.processSell(2n, 0, 0, templ)!;
    expect([b.ed, b.deleted, b.info.m_iItemUID]).toEqual([3360, true, 0n]);
    expect(i.items.has(2n)).toBe(false);
  });
});

describe('discard / quick slot / sort / expand / repair (doc 17 §2.4–§2.6)', () => {
  test('DiscardItem', () => {
    const i = inv([{ uid: 1n, id: MATERIAL, cat: ST.MATERIAL, slot: 0, q: 10 }, { uid: 2n, id: QUEST_ITEM, cat: ST.QUEST, slot: 0, q: 5 }, { uid: 3n, id: SWORD, cat: ST.EQUIP, slot: 0, e: 1 }]);
    expect(i.discard(9n, 1, false, templ)).toEqual({ err: ERR.ERR_ITEM_04 });
    expect(i.discard(2n, 1, false, templ)).toEqual({ err: ERR.ERR_ITEM_17 });
    expect('info' in i.discard(2n, 1, true, templ)).toBe(true); // GM
    expect(i.discard(1n, 0, false, templ)).toEqual({ err: ERR.ERR_ITEM_15 });
    expect(i.discard(1n, 11, false, templ)).toEqual({ err: ERR.ERR_ITEM_04 });
    expect(i.discard(3n, 2, false, templ)).toEqual({ err: ERR.ERR_ITEM_04 });
    const r = i.discard(1n, 10, false, templ);
    expect('info' in r && r.deleted && r.info.m_iItemUID === 0n).toBe(true);
    expect(i.countItem(MATERIAL)).toBe(0);
  });
  test('UseQuickSlotItem: cool time per item id, one fewer, gone at 0', () => {
    const i = inv([{ uid: 1n, id: POTION, cat: ST.E_QUICK_SLOT, slot: 0, q: 2 }]);
    const a = i.useQuickSlot(0, templ, 1000)!;
    expect([a.itemId, a.info.m_kItemInfo.m_iQuantity, a.deleted]).toEqual([POTION, 1, null]);
    expect(i.useQuickSlot(0, templ, 30999)).toBeUndefined(); // 30 s
    const b = i.useQuickSlot(0, templ, 31000)!;
    expect([b.deleted, b.info.m_iItemUID]).toEqual([1n, 0n]);
    expect(i.useQuickSlot(0, templ, 99999)).toBeUndefined();
    expect(i.useQuickSlot(-1, templ, 0)).toBeUndefined();
  });
  test('SortCategory: own usable items first, grade, …; QUICK_SLOT by id', () => {
    const i = inv([
      { uid: 1n, id: 69689, cat: ST.EQUIP, slot: 0, e: 10000 },  // Lord Knight PvP sword: other class → unitType·10 = 10
      { uid: 2n, id: SWORD, cat: ST.EQUIP, slot: 3, e: 10000 },  // usable, NORMAL
      { uid: 3n, id: STARTER, cat: ST.EQUIP, slot: 5, e: 10000 }, // usable, LOW
      { uid: 4n, id: 128005, cat: ST.EQUIP, slot: 7 },            // Rena: unitType 3 → 30
    ]);
    const r = i.sortCategory(ST.EQUIP, ELSWORD, templ);
    expect(r.iOK).toBe(ERR.NET_OK);
    expect(r.slots.slice(0, 5)).toEqual([2n, 3n, 1n, 4n, 0n]);
    expect(r.slots.length).toBe(i.slotSize(ST.EQUIP));
    expect(i.sortCategory(ST.BANK, ELSWORD, templ).iOK).toBe(ERR.ERR_UNKNOWN);
    const q = inv([{ uid: 5n, id: 77180, cat: ST.QUICK_SLOT, slot: 2 }, { uid: 6n, id: POTION, cat: ST.QUICK_SLOT, slot: 4 }]);
    expect(q.sortCategory(ST.QUICK_SLOT, ELSWORD, templ).slots.slice(0, 2)).toEqual([6n, 5n]);
  });
  test('inventory expansion: +8 in six categories up to 56', () => {
    const i = inv();
    expect(maxSlotSize(ST.EQUIP)).toBe(56);
    expect(i.isAbleToExpandSlot(8)).toBe(true);
    expect(i.expandSlot(ST.EQUIP, 8)).toBe(8);
    expect([i.slotSize(ST.EQUIP), i.expandedSlotSize(ST.EQUIP)]).toEqual([24, 8]);
    const full = inv([], new Map([[ST.EQUIP, 40], [ST.ACCESSORY, 40], [ST.MATERIAL, 40], [ST.SPECIAL, 32], [ST.QUEST, 40], [ST.QUICK_SLOT, 40]]));
    expect(full.isAbleToExpandSlot(8)).toBe(false);
  });
  test('RepairItem: Σ (int)(RepairED × lost endurance); restore', () => {
    const i = inv([{ uid: 1n, id: SWORD, cat: ST.E_EQUIP, slot: 9, e: 0 }, { uid: 2n, id: STARTER, cat: ST.EQUIP, slot: 0, e: 9000 }, { uid: 3n, id: POTION, cat: ST.QUICK_SLOT, slot: 0 }]);
    expect(i.repairCost([1n, 3n], templ)).toBeUndefined();
    expect(i.repairCost([1n, 2n], templ)).toBe(12000 + 200);
    expect(i.zeroEnduranceEquipped([1n, 2n])).toEqual([1n]);
    expect(i.repair([1n, 2n], templ).map(x => x.m_kItemInfo.m_sEndurance)).toEqual([10000, 10000]);
  });
});

describe('equipped stat (doc 17 §3)', () => {
  test('CalcAtkDefStat', () => {
    expect(calcAtkDefStat(450, 450, 1, 12, 14)).toBe(1524);
    expect(calcAtkDefStat(370, 370, 1, 12, 14)).toBe(1253);
  });
  test('GetEquippedStat: templet stat / common item × enchant rate; skipped items', () => {
    const lv12: UnitCtx = { level: 12, unitClass: 1, unitType: 1 };
    const a = inv([{ uid: 1n, id: STARTER, cat: ST.E_EQUIP, slot: 9, e: 10000, ench: 3 }]);
    expect(a.equippedStat(lv12, templ, gd.charStat, gd.enchantRate)).toEqual({ m_iBaseHP: 0, m_iAtkPhysic: 98, m_iAtkMagic: 80, m_iDefPhysic: 0, m_iDefMagic: 0 });
    const b = inv([{ uid: 1n, id: COMMON, cat: ST.E_EQUIP, slot: 9, e: 10000 }]);
    expect(b.equippedStat(lv12, templ, gd.charStat, gd.enchantRate)).toEqual({ m_iBaseHP: 0, m_iAtkPhysic: 1524, m_iAtkMagic: 1253, m_iDefPhysic: 0, m_iDefMagic: 0 });
    expect(b.equippedStat(ELSWORD, templ, gd.charStat, gd.enchantRate).m_iAtkPhysic).toBe(0); // Lv 10 < 12
    const z = inv([{ uid: 1n, id: STARTER, cat: ST.E_EQUIP, slot: 9, e: 0 }]);
    expect(z.equippedStat(lv12, templ, gd.charStat, gd.enchantRate).m_iAtkPhysic).toBe(0); // endurance 0
    // common item with a magic defence relation level (U9): DefMagic is computed like DefPhysic
    const t = templ(30224)!;
    const ctx: UnitCtx = { level: t.useLevel, unitClass: t.unitClass || 1, unitType: t.unitType || 1 };
    const A = gd.charStat.unitType.get(ctx.unitType)!, C = gd.charStat.eqip.get(t.eqipPosition)!;
    const d = inv([{ uid: 1n, id: 30224, cat: ST.E_EQUIP, slot: 3, e: 10000 }]).equippedStat(ctx, templ, gd.charStat, gd.enchantRate);
    expect(d.m_iDefMagic).toBe(calcAtkDefStat(A.defM, A.defM, C.defM, t.useLevel, 9));
    expect(d.m_iDefMagic).toBeGreaterThan(0);
  });
});

describe('SQT_ITEM_USE (doc 17 §2.6)', () => {
  test('CountUseItem raises the clear data up to m_iUseItemCnt', () => {
    const qd = new QuestData();
    qd.load([['AddQuestTemplet_LUA', {
      m_iID: 1, m_eQuestType: QT.NORMAL, m_eRepeatType: QRT.NORMAL, m_vecSubQuest: [11], m_vecSubQuest_Group: [[11]], QuestCondition: { m_iLevel: 1 }, Reward: {},
    }]], [['AddSubQuestTemplet_LUA', { m_iID: 11, m_eClearType: SQT.ITEM_USE, m_ClearCondition: { m_listUseItemID: [POTION, 77180], m_iUseItemCnt: 2 } }]]);
    expect(qd.sub(11)!.useItems).toEqual([POTION, 77180]);
    const sent: [number, any][] = [];
    const rows: Record<number, number[]> = {};
    const h = {
      unitUid: 7n, level: () => 10, unitClass: () => 1, unitType: () => 1, mapId: () => 20001, roomDungeon: () => null,
      db: { gup_create_quest: (_u: number, q: number, c: number[]) => { rows[q] = [...c]; }, gup_update_quest: (_u: number, q: number, c: number[]) => { rows[q] = [...c]; } },
      countItem: () => 0, hasItem: () => false, enoughSpace: () => true, insertAcceptItems: () => [], send: (id: number, b: unknown) => { sent.push([id, b]); },
      questItemInfoChanged: () => {}, now: () => 1_700_000_000, log: () => {},
    } as unknown as QuestHost;
    const m = new UserQuestManager(qd, 7n);
    expect(m.newQuest(h, { m_iQuestID: 1, m_iTalkNPCID: 0 })).toBe(0);
    m.countUseItem(h, 0, 99999); // not in the list
    expect(sent.filter(x => x[0] === EV.EGS_UPDATE_QUEST_NOT)).toHaveLength(0);
    m.countUseItem(h, 0, POTION);
    m.countUseItem(h, 0, 77180);
    const nots = sent.filter(x => x[0] === EV.EGS_UPDATE_QUEST_NOT).map(x => x[1].m_vecQuestInst[0].m_vecSubQuestInstance[0]);
    expect(nots.map((s: any) => [s.m_ucClearData, s.m_bIsSuccess])).toEqual([[1, false], [2, true]]);
    expect(rows[1]).toEqual([2]);
    m.countUseItem(h, 0, POTION); // finished: nothing more
    expect(sent.filter(x => x[0] === EV.EGS_UPDATE_QUEST_NOT)).toHaveLength(2);
  });
});
