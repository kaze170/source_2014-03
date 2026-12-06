/**
 * KInventory subset for select unit / GET_MY_INVENTORY (09 §7.2, §13.3-7; GameServer/Inventory.cpp).
 *
 * Implemented: slot sizes (Init L93–L125, GetBaseSlotSize L458, GetInventorySlotSize L365), placing DB items
 * into slots (Init L127–L215: cat 0/slot 0 → not inserted; bad slot / occupied slot → wrong position),
 * GetInventoryInfo and GetSelectUnitInventoryInfo (L344).
 * Not yet: VerifyInventoryCategory and InsertItem of "not inserted" items need the item templets (Item.lua);
 * no milestone-1b path creates items, so such items are only reported (DBE_UPDATE_INVENTORY_ITEM_POS_NOT
 * is written back as (0,0) exactly like the original) and left out of the slots.
 */
import type { KInventoryItemInfo, KInventoryItemSimpleInfo, KItemInfo, KDecreaseEnduranceInfo } from '../proto/gen/types';
import type { ItemTemplet, CharStatTable } from '../data/gamedata';
import type { ItemRow } from '../db/game';
import { fmtLocal } from '../util/time';
import { ERR } from '../proto/gen/errors';

/** CXSLInventory::SORT_TYPE (XSLInventory.h L12–L39) */
export const ST = {
  NONE: 0, EQUIP: 1, ACCESSORY: 2, MATERIAL: 3, SPECIAL: 4, QUEST: 5, QUICK_SLOT: 6, AVARTA: 7, BANK: 8,
  E_EQUIP: 9, E_SKILL: 10, E_QUICK_SLOT: 11, PC_BANG: 12, PET: 13, SHARE_BANK: 14, E_DEFENCE_QUICK_SLOT: 15, END: 16,
} as const;
const FIRST: number = ST.EQUIP, SENTINEL: number = ST.END;

/** CXSLItem::ITEM_TYPE */
export const IT = { NONE: 0, WEAPON: 1, DEFENCE: 2, ACCESSORY: 3, SKILL: 4, QICK_SLOT: 5, MATERIAL: 6, SPECIAL: 7, QUEST: 8, OUTLAY: 9, ETC: 10, SKILL_MEMO: 11, PET: 12, RIDING: 13 } as const;
/** CXSLItem::PERIOD_TYPE */
export const PT = { INFINITY: 0, ENDURANCE: 1, QUANTITY: 2 } as const;
/** CXSLItem::ITEM_GRADE (XSLItem.h L38; until M5 this table was shifted by one, doc 17 M5-14) */
export const IG = { NONE: 0, UNIQUE: 1, ELITE: 2, RARE: 3, NORMAL: 4, LOW: 5 } as const;
/** CXSLItem::SHOP_PRICE_TYPE */
export const SPT = { NONE: 0, CASH: 1, GP: 2 } as const;
/** CXSLItem::USE_CONDITION */
export const UCOND = { NONE: 0, ANYONE: 1, ONE_UNIT: 2, ONE_CLASS: 3 } as const;
/** CXSLUnit::EQIP_POSITION (the values the server compares) */
export const EP = {
  NONE: 0, QUICK_SLOT: 1, WEAPON_HAND: 2, DEFENCE_HAIR: 6, DEFENCE_BODY: 8, DEFENCE_LEG: 9, DEFENCE_HAND: 10, DEFENCE_FOOT: 11,
  AC_FACE1: 17, AC_FACE2: 18, AC_FACE3: 19, AC_BODY: 20, AC_LEG: 21, AC_ARM: 22, AC_RING: 23, AC_NECKLESS: 24, AC_WEAPON: 25, ONEPIECE_FASHION: 38,
} as const;
/** CXSLInventory::SLOT_COUNT_ONE_LINE */
export const SLOT_COUNT_ONE_LINE = 8;
/** SEnum::UI_MAX_ED_CHAR_HAVE */
export const MAX_ED_CHAR_HAVE = 2000000000;
/** CXSLEnchantItemManager::MAX_ENCHANT_LEVEL */
export const MAX_ENCHANT_LEVEL = 20;
export type TempletOf = (itemId: number) => ItemTemplet | undefined;

/** KInventory::GetSuitableCategory (Inventory.cpp L9057) */
export function suitableCategory(t: ItemTemplet | undefined): number {
  if (!t) return ST.NONE;
  if (t.isPcBang) return ST.PC_BANG;
  if (t.fashion) return ST.AVARTA;
  switch (t.type) {
    case IT.WEAPON: case IT.DEFENCE: return ST.EQUIP;
    case IT.ACCESSORY: return ST.ACCESSORY;
    case IT.MATERIAL: return ST.MATERIAL;
    case IT.SPECIAL: return ST.SPECIAL;
    case IT.QUEST: return ST.QUEST;
    case IT.QICK_SLOT: return ST.QUICK_SLOT;
    case IT.SKILL_MEMO: case IT.PET: case IT.RIDING: return ST.SPECIAL;
    default: return ST.NONE;
  }
}

/** KItemInfo() defaults */
export function newItemInfo(a: Partial<KItemInfo> & { m_iItemID: number }): KItemInfo {
  return {
    m_cUsageType: 0, m_iQuantity: 1, m_sEndurance: 0, m_ucSealData: 0, m_cEnchantLevel: 0,
    m_kAttribEnchantInfo: { m_cAttribEnchant0: 0, m_cAttribEnchant1: 0, m_cAttribEnchant2: 0 },
    m_vecItemSocket: [], m_vecRandomSocket: [], m_cItemState: 0, m_sPeriod: 0, m_wstrExpirationDate: '', m_byteExpandedSocketNum: 0,
    ...a,
  };
}

/** result of KInventory::PrepareInsert */
export interface PreparedInsert {
  /** item id → quantity received (stacked + new) */
  received: Map<number, number>;
  /** slots whose quantity was increased (already applied to the inventory) */
  updated: KInventoryItemInfo[];
  /** new items to create in the DB, then InsertItem */
  newItems: KItemInfo[];
}

/** CXSLUnit::NESI_END (XSLUnit.h L180–L204) and NSSI_END (L207–L213) */
export const NESI_END = 21;
export const NSSI_END = 3;

/** CXSLInventory::IsValidBankMemberShip: MPB_NORMAL..MPB_PLATINUM = 8, 16, …, 48 */
const isValidBankMembership = (n: number) => n === 8 || n === 16 || n === 24 || n === 32 || n === 40 || n === 48;

/** KInventory::GetBaseSlotSize */
export function baseSlotSize(cat: number): number {
  if (cat < FIRST || cat >= SENTINEL) return 0;
  switch (cat) {
    case ST.BANK: return 8;
    case ST.SHARE_BANK: return 48;
    case ST.E_EQUIP: return NESI_END;
    case ST.E_SKILL: return NSSI_END;
    case ST.E_QUICK_SLOT: return 3;
    case ST.AVARTA: return 224;
    case ST.SPECIAL: return 24;
    case ST.PET: return 0;
    case ST.E_DEFENCE_QUICK_SLOT: return 4;
    default: return 16;
  }
}

export interface ItemPosition { category: number; slotId: number }

/** KInventory::GetMaxSlotSize (Inventory.cpp L505) */
export function maxSlotSize(cat: number): number {
  if (cat < FIRST || cat >= SENTINEL) return 0;
  switch (cat) {
    case ST.BANK: case ST.SHARE_BANK: return 48;
    case ST.E_EQUIP: return NESI_END;
    case ST.E_SKILL: return NSSI_END;
    case ST.E_QUICK_SLOT: return 10;
    case ST.AVARTA: return 224;
    case ST.SPECIAL: return 56;
    case ST.PET: return 16;
    case ST.E_DEFENCE_QUICK_SLOT: return 4;
    default: return 56;
  }
}

/** ST_E_EQUIP slot (CXSLUnit::EQIP_SLOT_ID, XSLUnit.h L180) → required equip position and fashion flag (null = any) */
const NESI_RULE: readonly (readonly [number, boolean | null])[] = [
  [EP.DEFENCE_HAIR, true], [EP.DEFENCE_BODY, false], [EP.DEFENCE_BODY, true], [EP.DEFENCE_LEG, false], [EP.DEFENCE_LEG, true],
  [EP.DEFENCE_HAND, false], [EP.DEFENCE_HAND, true], [EP.DEFENCE_FOOT, false], [EP.DEFENCE_FOOT, true], [EP.WEAPON_HAND, false],
  [EP.WEAPON_HAND, true], [EP.AC_FACE1, null], [EP.AC_FACE2, null], [EP.AC_FACE3, null], [EP.AC_BODY, null], [EP.AC_LEG, null],
  [EP.AC_ARM, null], [EP.AC_RING, null], [EP.AC_NECKLESS, null], [EP.AC_WEAPON, null], [EP.ONEPIECE_FASHION, true],
];

/** KInventory::IsSuitableSlot without the slot range check (Inventory.cpp L761) */
export function suitableForSlot(t: ItemTemplet, cat: number, slotId: number): boolean {
  if (t.isPcBang && cat !== ST.E_EQUIP && cat !== ST.PC_BANG) return false;
  switch (cat) {
    case ST.EQUIP: return (t.type === IT.WEAPON || t.type === IT.DEFENCE) && !t.fashion;
    case ST.ACCESSORY: return t.type === IT.ACCESSORY && !t.fashion;
    case ST.MATERIAL: return t.type === IT.MATERIAL;
    case ST.SPECIAL: return t.type === IT.SPECIAL || t.type === IT.SKILL_MEMO;
    case ST.QUEST: return t.type === IT.QUEST;
    case ST.QUICK_SLOT: return t.type === IT.QICK_SLOT;
    case ST.AVARTA: return t.fashion;
    case ST.BANK: case ST.SHARE_BANK: case ST.PET: return true;
    case ST.E_EQUIP: {
      const r = NESI_RULE[slotId];
      return !!r && t.eqipPosition === r[0] && (r[1] === null || t.fashion === r[1]);
    }
    case ST.E_SKILL: return false;
    case ST.E_QUICK_SLOT: return t.eqipPosition === EP.QUICK_SLOT;
    case ST.PC_BANG: return t.isPcBang;
    default: return false;
  }
}

/** CXSLUnit::GetUnitClassDownGrade (XSLUnit.cpp L162): job → previous job (base classes → themselves, ADD base → NONE) */
const DOWNGRADE: Readonly<Record<number, number>> = {
  1: 1, 10: 1, 11: 1, 22: 1, 100: 10, 101: 11, 112: 22,
  2: 2, 14: 2, 15: 2, 23: 2, 104: 14, 105: 15, 113: 23,
  3: 3, 12: 3, 13: 3, 24: 3, 102: 12, 103: 13, 114: 24,
  4: 4, 16: 4, 17: 4, 25: 4, 106: 16, 107: 17, 115: 25,
  5: 5, 18: 5, 19: 5, 26: 5, 108: 18, 109: 19, 116: 26,
  6: 6, 20: 6, 21: 6, 27: 6, 110: 20, 111: 21, 117: 27,
  7: 7, 28: 7, 118: 28, 31: 7, 119: 31,
  8: 8, 29: 8, 30: 8, 120: 29, 121: 30,
  32: 9, 122: 32,
};
export function unitClassDownGrade(c: number): number { return DOWNGRADE[c] ?? 0; }
/** CXSLUnit::GetUnitClassBaseGrade (L249): the base class of the job line */
export function unitClassBaseGrade(c: number): number {
  if (c >= 1 && c <= 9) return c;
  let x = c;
  for (let i = 0; i < 3 && x > 9; i++) x = DOWNGRADE[x] ?? 0;
  return x >= 1 && x <= 9 ? x : 0;
}
/** CXSLUnit::IsSecondChangeJob (L540): UC_ELSWORD_LORD_KNIGHT (100) … UC_ADD_LUNATIC_PSYKER (122) */
export const isSecondChangeJob = (c: number) => c >= 100 && c <= 122;
/** CXSLUnit::IsValidUnitClass: a class of Enum.lua UNIT_CLASS */
const isValidUnitClass = (c: number) => (c >= 1 && c <= 32) || (c >= 100 && c <= 122);

/** the KGSUser values the equip checks read */
export interface UnitCtx { level: number; unitClass: number; unitType: number }

/** KInventory::CompareUnitClass (Inventory.cpp L7555) */
export function compareUnitClass(t: ItemTemplet, u: UnitCtx): boolean {
  switch (t.useCondition) {
    case UCOND.NONE: case UCOND.ANYONE: case UCOND.ONE_UNIT:
      if (t.unitType === 0) {
        if (t.unitClass === 0) return true;
        if (!isValidUnitClass(t.unitClass)) return false;
        return u.unitClass === t.unitClass;
      }
      if (t.unitType >= 1 && t.unitType <= 9) return u.unitType === t.unitType;
      return false;
    case UCOND.ONE_CLASS:
      return t.unitClass === u.unitClass || t.unitClass === unitClassDownGrade(u.unitClass) || t.unitClass === unitClassBaseGrade(u.unitClass);
    default: return false;
  }
}

/** KInventory::IsAbleToEquip (L1108): CompareLevel, CompareUnitClass, !m_bNoEquip */
export function isAbleToEquip(t: ItemTemplet | undefined, u: UnitCtx): boolean {
  return !!t && u.level >= t.useLevel && compareUnitClass(t, u) && !t.noEquip;
}

/** KInventoryItem::IsBroken: enchant level < 0 (the broken mark); IsSealed: seal data ≥ 100 */
export const isBroken = (it: KInventoryItemInfo) => it.m_kItemInfo.m_cEnchantLevel < 0;
export const isSealed = (it: KInventoryItemInfo) => it.m_kItemInfo.m_ucSealData >= 100;

/** an empty slot as GetInventorySlotInfo reports it (ItemUID 0, the rest default) */
export function emptySlotInfo(cat: number, slotId: number): KInventoryItemInfo {
  return { m_iItemUID: 0n, m_cSlotCategory: cat, m_sSlotID: slotId, m_kItemInfo: newItemInfo({ m_iItemID: 0, m_iQuantity: 0 }) };
}

/** the categories IsAbleToExpandSlot / EGS_EXPAND_INVENTORY_ED_REQ expand */
export const EXPAND_CATEGORIES = [ST.EQUIP, ST.ACCESSORY, ST.MATERIAL, ST.SPECIAL, ST.QUEST, ST.QUICK_SLOT] as const;

/** KInventory::GetSellPrice (Inventory.cpp L11593): float32 math, floorf */
export function sellPrice(t: ItemTemplet, it: KInventoryItemInfo, quantity: number): number | undefined {
  const f = Math.fround;
  switch (t.periodType) {
    case PT.INFINITY: return Math.floor(f(f(f(0.2) * f(t.price)) + f(0.01)));
    case PT.ENDURANCE: {
      const e = it.m_kItemInfo.m_sEndurance;
      if (t.endurance <= 0 || e < 0) return undefined;
      const rate = f(f(e) / f(t.endurance));
      return Math.floor(f(f(f(f(t.price) * f(0.2)) * rate) + f(0.01)));
    }
    case PT.QUANTITY:
      if (t.quantity <= 0) return undefined;
      return Math.floor(f(f(f(f(0.2) * f(t.price)) * f(quantity)) + f(0.01)));
    default: return undefined;
  }
}

/** a KStat with all five values */
export interface KStatLike { m_iBaseHP: number; m_iAtkPhysic: number; m_iAtkMagic: number; m_iDefPhysic: number; m_iDefMagic: number }
export const zeroStat = (): KStatLike => ({ m_iBaseHP: 0, m_iAtkPhysic: 0, m_iAtkMagic: 0, m_iDefPhysic: 0, m_iDefMagic: 0 });

/** CXSLCharacterStatTable::CalcAtkDefStat (L328), float32 like the original */
export function calcAtkDefStat(a: number, b: number, c: number, useLevel: number, addLv: number): number {
  const f = Math.fround;
  const lv = f(f(useLevel + addLv) - 1);
  const cal1 = f(a + f(f(a * lv) * f(0.15)));
  const cal2 = f(b * f(0.8));
  const cal3 = f(f(b * lv) * f(0.0225));
  const cal4 = f(c * f(f(cal1 - cal2) - cal3));
  return Math.floor(f(cal4 + 0.5));
}
/** CXSLCharacterStatTable::CalcHPStat (L347) */
export function calcHPStat(a: number, b: number, c: number, useLevel: number, addLv: number): number {
  const f = Math.fround;
  const lv = f(useLevel - 1);
  const cal1 = f(a + f(f(a * lv) * f(0.15)));
  const cal3 = f(f(b * lv) * f(0.15));
  const cal4 = f(f(addLv / 10) * f(f(cal1 - b) - cal3));
  const cal5 = f(c * cal4);
  return Math.floor(cal5 + 0.5); // ::floor( fCal5 + 0.5 ) in double
}

/** CXSLCharacterStatTable::CalcCommonItemStat (L245); undefined when a table row is missing (LIF only logs → 0 stat) */
export function calcCommonItemStat(t: ItemTemplet, unitType: number, unitClass: number, tbl: CharStatTable): KStatLike | undefined {
  const A = isSecondChangeJob(unitClass) ? tbl.unitClass.get(unitClass) : tbl.unitType.get(unitType);
  const B = tbl.unitType.get(unitType);
  const C = tbl.eqip.get(t.eqipPosition);
  if (!A || !B || !C) return undefined;
  const L = t.useLevel, r = t.relLv;
  return {
    m_iBaseHP: calcHPStat(A.hp, B.hp, C.hp, L, r.hp),
    m_iAtkPhysic: calcAtkDefStat(A.atkP, B.atkP, C.atkP, L, r.atkP),
    m_iAtkMagic: calcAtkDefStat(A.atkM, B.atkM, C.atkM, L, r.atkM),
    m_iDefPhysic: calcAtkDefStat(A.defP, B.defP, C.defP, L, r.defP),
    m_iDefMagic: calcAtkDefStat(A.defM, B.defM, C.defM, L, r.defM),
  };
}

/** trailing zeros removed (Query_GetInventory socket loops, GDB L3604) */
function trimSockets(a: number[]): number[] {
  let n = a.length;
  while (n > 0 && a[n - 1] === 0) n--;
  return a.slice(0, n);
}

/**
 * Query_GetInventory row → KInventoryItemInfo (P_GItem_ItemList_SEL 16 columns + gup_get_attribute,
 * gup_get_item_list_seal and P_GItemSocket_Random_SEL, which are projections of GItem here, 13 §8.2).
 * ST_PET items (pet inventories) are handled by the caller.
 */
export function itemInfoFromRow(r: ItemRow): KInventoryItemInfo {
  return {
    m_iItemUID: BigInt(r.item_uid), m_cSlotCategory: r.slot_category, m_sSlotID: r.slot_id,
    m_kItemInfo: {
      m_iItemID: r.item_id, m_cUsageType: r.usage_type, m_iQuantity: r.quantity, m_sEndurance: r.endurance,
      m_ucSealData: r.seal ?? 0, m_cEnchantLevel: r.enchant,
      m_kAttribEnchantInfo: { m_cAttribEnchant0: r.attr1 ?? 0, m_cAttribEnchant1: r.attr2 ?? 0, m_cAttribEnchant2: r.attr3 ?? 0 },
      m_vecItemSocket: trimSockets([r.sock0, r.sock1, r.sock2, r.sock3, r.sock4].map(v => v ?? 0)),
      m_vecRandomSocket: trimSockets([r.rsock0, r.rsock1, r.rsock2, r.rsock3, r.rsock4].map(v => v ?? 0)),
      m_cItemState: 0, m_sPeriod: r.period, m_wstrExpirationDate: r.expire === null ? '' : fmtLocal(r.expire),
      m_byteExpandedSocketNum: r.expanded_socket ?? 0,
    },
  };
}

export class Inventory {
  /** category → slot array (ItemUID or 0n) */
  private slots = new Map<number, bigint[]>();
  readonly items = new Map<bigint, KInventoryItemInfo>();

  /**
   * KInventory::Init. `extra` = gup_get_inventory_size (category → extra slots), `dbItems` = Query_GetInventory
   * m_mapItem. Returns the items with a wrong position (→ DBE_UPDATE_INVENTORY_ITEM_POS_NOT with (0,0)).
   */
  init(extra: ReadonlyMap<number, number>, dbItems: ReadonlyMap<bigint, KInventoryItemInfo>): Map<bigint, ItemPosition> {
    this.slots.clear(); this.items.clear();
    const wrong = new Map<bigint, ItemPosition>();
    for (let cat = FIRST; cat < SENTINEL; cat++) {
      let size = baseSlotSize(cat);
      const e = extra.get(cat);
      if (e !== undefined) size += e; // LIF( mit->second > 0 ) only logs
      if (cat === ST.BANK) { if (!isValidBankMembership(size)) size = baseSlotSize(cat); }
      else if (cat === ST.PET) { this.slots.set(cat, []); continue; }
      this.slots.set(cat, size > 0 ? new Array<bigint>(size).fill(0n) : []);
    }
    for (const [uid, it] of [...dbItems].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) { // std::map order
      if (it.m_cSlotCategory === ST.PET) continue;
      if (it.m_cSlotCategory === 0 && it.m_sSlotID === 0) continue; // mapNotInsertedItem (needs item templet)
      // VerifyInventoryCategory(ItemID, category) needs Item.lua — not loaded in 1b (see header)
      if (this.verifyCategorySlotID(it.m_cSlotCategory, it.m_sSlotID)) {
        const row = this.slots.get(it.m_cSlotCategory)!;
        if (row[it.m_sSlotID] === 0n) { this.items.set(uid, it); row[it.m_sSlotID] = uid; }
        else wrong.set(uid, { category: 0, slotId: 0 });
      }
      // else: the original only logs (the item stays out of the inventory)
    }
    return wrong;
  }

  /** KInventory::VerifyCategorySlotID */
  verifyCategorySlotID(cat: number, slotId: number): boolean {
    if (cat < FIRST || cat >= SENTINEL) return false;
    return slotId >= 0 && slotId < this.slotSize(cat);
  }

  slotSize(cat: number): number { return cat < FIRST || cat >= SENTINEL ? 0 : this.slots.get(cat)?.length ?? 0; }

  /** KInventory::GetInventorySlotSize: every category FIRST..END-1 */
  slotSizeMap(): Map<number, number> {
    const m = new Map<number, number>();
    for (let c = FIRST; c < SENTINEL; c++) m.set(c, this.slotSize(c));
    return m;
  }

  /** KInventory::GetInventoryInfo(category) */
  inventoryInfo(cat: number): Map<bigint, KInventoryItemInfo> {
    const m = new Map<bigint, KInventoryItemInfo>();
    if (cat < FIRST || cat >= SENTINEL) return m;
    for (const uid of this.slots.get(cat) ?? []) if (uid !== 0n) { const it = this.items.get(uid); if (it) m.set(uid, it); }
    return m;
  }

  /** KInventory::GetEquippedItem(map): ST_E_EQUIP slot id → item */
  equippedMap(): Map<number, KInventoryItemInfo> {
    const m = new Map<number, KInventoryItemInfo>();
    (this.slots.get(ST.E_EQUIP) ?? []).forEach((uid, slot) => { const it = uid !== 0n ? this.items.get(uid) : undefined; if (it) m.set(slot, it); });
    return m;
  }

  /** KInventory::GetSpecialItem (Inventory.cpp): ST_SPECIAL slot id → item */
  specialMap(): Map<number, KInventoryItemInfo> {
    const m = new Map<number, KInventoryItemInfo>();
    (this.slots.get(ST.SPECIAL) ?? []).forEach((uid, slot) => { const it = uid !== 0n ? this.items.get(uid) : undefined; if (it) m.set(slot, it); });
    return m;
  }

  /** KInventory::IsEquippedItem(iItemID): any ST_E_EQUIP slot holds this item id */
  isEquippedItem(itemId: number): boolean {
    for (const it of this.equippedMap().values()) if (it.m_kItemInfo.m_iItemID === itemId) return true;
    return false;
  }

  /** KInventory::GetEquippedItem(vector<KInventoryItemSimpleInfo>) → GetInventoryItemSimpleInfo per slot */
  equippedSimple(): KInventoryItemSimpleInfo[] {
    return [...this.equippedMap().values()].map(it => ({
      m_iItemUID: it.m_iItemUID, m_iItemID: it.m_kItemInfo.m_iItemID, m_cSlotCategory: it.m_cSlotCategory, m_sSlotID: it.m_sSlotID,
      m_EnchantLevel: it.m_kItemInfo.m_cEnchantLevel, m_kAttribEnchantInfo: { ...it.m_kItemInfo.m_kAttribEnchantInfo },
    }));
  }

  slotsOf(cat: number): readonly bigint[] { return this.slots.get(cat) ?? []; }

  /** KInventory::GetNumFreeSlot */
  private freeSlots(): Map<number, number> {
    const m = new Map<number, number>();
    for (const [cat, row] of this.slots) m.set(cat, row.filter(u => u === 0n).length);
    return m;
  }

  /**
   * KInventory::PrepareInsert (Inventory.cpp L5280, bTransaction = false): items in ascending id order; quantity > 0
   * and a category in EQUIP..AVARTA only. First stack onto existing slots of the same id (IncreaseQuantity: PT_QUANTITY
   * up to the templet quantity, applied immediately), then plan new items per free slot of the category.
   */
  prepareInsert(reward: ReadonlyMap<number, KItemInfo>, templ: TempletOf): PreparedInsert {
    const out: PreparedInsert = { received: new Map(), updated: [], newItems: [] };
    const copy = new Map([...reward].sort((a, b) => a[0] - b[0]).map(([id, it]) => [id, { ...it }]));
    const addRecv = (id: number, n: number) => out.received.set(id, (out.received.get(id) ?? 0) + n);
    for (const [id, it] of copy) {
      if (!(it.m_iQuantity > 0)) continue;
      const cat = suitableCategory(templ(id));
      if (cat < ST.EQUIP || cat > ST.AVARTA) continue;
      const row = this.slots.get(cat) ?? [];
      for (let slot = 0; slot < row.length; slot++) {
        const uid = row[slot]!;
        if (uid === 0n) continue;
        const cur = this.items.get(uid)!;
        if (cur.m_kItemInfo.m_iItemID !== id) continue;
        const inc = this.increaseQuantity(uid, it.m_iQuantity, templ);
        if (inc <= 0) continue;
        it.m_iQuantity -= inc;
        addRecv(id, inc);
        out.updated.push(structuredClone(cur));
        if (it.m_iQuantity <= 0) break;
      }
    }
    const free = this.freeSlots();
    for (const [id, it] of copy) {
      const t = templ(id);
      if (!t) continue;
      let q = t.periodType === PT.QUANTITY ? t.quantity : 1;
      if (q <= 0) continue;
      const e = t.periodType === PT.ENDURANCE ? t.endurance : 0;
      if (e < 0) continue;
      const cat = suitableCategory(t);
      while (it.m_iQuantity > 0) {
        const n = free.get(cat);
        if (n === undefined || n <= 0) break;
        q = Math.min(it.m_iQuantity, q);
        out.newItems.push(newItemInfo({
          ...structuredClone(it), m_iItemID: id, m_cUsageType: t.periodType, m_iQuantity: q, m_sEndurance: Math.min(it.m_sEndurance, e),
          m_cEnchantLevel: Math.min(it.m_cEnchantLevel, MAX_ENCHANT_LEVEL),
        }));
        it.m_iQuantity -= q;
        free.set(cat, n - 1);
        addRecv(id, q);
      }
    }
    return out;
  }

  /**
   * KInventory::IsEnoughSpaceExist (doc 15 §2.4): every id fits by stacking onto items of the same id (PT_QUANTITY up
   * to the templet quantity) and into the free slots of its category. Nothing is changed; unknown templets fail.
   */
  enoughSpace(req: ReadonlyMap<number, number>, templ: TempletOf): boolean {
    const free = this.freeSlots();
    for (const [id, qty0] of [...req].sort((a, b) => a[0] - b[0])) {
      const t = templ(id);
      if (!t) return false;
      let qty = qty0;
      if (qty <= 0) continue;
      const cat = suitableCategory(t);
      let perSlot = 1;
      if (t.periodType === PT.QUANTITY) {
        perSlot = Math.max(1, t.quantity);
        for (const uid of this.slots.get(cat) ?? []) {
          if (uid === 0n) continue;
          const it = this.items.get(uid)!;
          if (it.m_kItemInfo.m_iItemID === id) qty -= Math.max(0, t.quantity - it.m_kItemInfo.m_iQuantity);
        }
      }
      while (qty > 0) {
        const n = free.get(cat) ?? 0;
        if (n <= 0) return false;
        free.set(cat, n - 1);
        qty -= perSlot;
      }
    }
    return true;
  }

  /** KInventory::IncreaseQuantity: PT_QUANTITY only, up to the templet quantity; returns the increase */
  increaseQuantity(uid: bigint, n: number, templ: TempletOf): number {
    const it = this.items.get(uid);
    if (!it || n <= 0) return 0;
    const t = templ(it.m_kItemInfo.m_iItemID);
    if (!t || t.periodType !== PT.QUANTITY) return 0;
    const inc = Math.max(0, Math.min(n, t.quantity - it.m_kItemInfo.m_iQuantity));
    it.m_kItemInfo.m_iQuantity += inc;
    return inc;
  }

  /**
   * KInventory::InsertItem (after the DB created the item): checks the item against the templet (usage = period type,
   * PT_QUANTITY 0 < q ≤ Quantity, PT_ENDURANCE 0 ≤ e ≤ Endurance, W/D |enchant| ≤ MAX) and puts it into the first
   * empty slot of its category. Returns the slot info or undefined.
   */
  insertItem(uid: bigint, info: KItemInfo, templ: TempletOf): KInventoryItemInfo | undefined {
    const t = templ(info.m_iItemID);
    if (!t || info.m_cUsageType !== t.periodType) return undefined;
    if (t.periodType === PT.QUANTITY && !(info.m_iQuantity > 0 && info.m_iQuantity <= t.quantity)) return undefined;
    if (t.periodType === PT.ENDURANCE && !(info.m_sEndurance >= 0 && info.m_sEndurance <= t.endurance)) return undefined;
    if ((t.type === IT.WEAPON || t.type === IT.DEFENCE) && Math.abs(info.m_cEnchantLevel) > MAX_ENCHANT_LEVEL) return undefined;
    const cat = suitableCategory(t);
    const row = this.slots.get(cat);
    if (!row) return undefined;
    const slot = row.indexOf(0n);
    if (slot < 0) return undefined;
    const it: KInventoryItemInfo = { m_iItemUID: uid, m_cSlotCategory: cat, m_sSlotID: slot, m_kItemInfo: structuredClone(info) };
    row[slot] = uid;
    this.items.set(uid, it);
    return it;
  }

  /** total quantity of an item id in the slots (CheckRequiredItemToEnterDungeonRoom: IsEnoughItemExist) */
  countItem(itemId: number): number {
    let n = 0;
    for (const it of this.items.values()) if (it.m_kItemInfo.m_iItemID === itemId) n += it.m_kItemInfo.m_iQuantity > 0 ? it.m_kItemInfo.m_iQuantity : 1;
    return n;
  }

  /**
   * DeleteItemOnlyInventory by id and quantity (DeleteRequiredItemToEnterDungeonRoom): lowest item UID first.
   * Returns the changed slots (quantity 0 = removed) or undefined when there are not enough.
   */
  deleteItemQuantity(itemId: number, qty: number): { uid: bigint; quantity: number; info: KInventoryItemInfo }[] | undefined {
    if (this.countItem(itemId) < qty) return undefined;
    const out: { uid: bigint; quantity: number; info: KInventoryItemInfo }[] = [];
    const uids = [...this.items.keys()].filter(u => this.items.get(u)!.m_kItemInfo.m_iItemID === itemId).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const uid of uids) {
      if (qty <= 0) break;
      const it = this.items.get(uid)!;
      const have = it.m_kItemInfo.m_iQuantity > 0 ? it.m_kItemInfo.m_iQuantity : 1;
      const d = Math.min(have, qty);
      qty -= d;
      const left = have - d;
      if (left <= 0) {
        this.items.delete(uid);
        const row = this.slots.get(it.m_cSlotCategory);
        if (row && row[it.m_sSlotID] === uid) row[it.m_sSlotID] = 0n;
        out.push({ uid, quantity: 0, info: { ...it, m_kItemInfo: { ...it.m_kItemInfo, m_iQuantity: 0 } } });
      } else {
        it.m_kItemInfo.m_iQuantity = left;
        out.push({ uid, quantity: left, info: structuredClone(it) });
      }
    }
    return out;
  }

  /**
   * Equipped PT_ENDURANCE items with endurance > 0 (KInventory::DecreaseEquippedItemEndurance*): `dmgOf` gives the
   * damage per item (null = skip this item). KInventoryItem::DecreaseEndurance stops at 0.
   */
  decreaseEquippedEndurance(templ: TempletOf, dmgOf: (t: ItemTemplet) => number | null): { updates: KDecreaseEnduranceInfo[]; zero: KInventoryItemInfo[] } {
    const updates: KDecreaseEnduranceInfo[] = [], zero: KInventoryItemInfo[] = [];
    for (const uid of this.slots.get(ST.E_EQUIP) ?? []) {
      if (uid === 0n) continue;
      const it = this.items.get(uid)!;
      const t = templ(it.m_kItemInfo.m_iItemID);
      if (!t || t.periodType !== PT.ENDURANCE || it.m_kItemInfo.m_sEndurance <= 0) continue;
      const d = dmgOf(t);
      if (d === null) continue;
      it.m_kItemInfo.m_sEndurance = Math.max(0, it.m_kItemInfo.m_sEndurance - d);
      updates.push({ m_iItemUID: uid, m_iEndurance: it.m_kItemInfo.m_sEndurance });
      if (it.m_kItemInfo.m_sEndurance === 0) zero.push(structuredClone(it));
    }
    return { updates, zero };
  }

  // ---- milestone 5: items and shop (doc 17) -------------------------------------------------------

  /** m_mapItemCoolTime: item id → Date.now() of the last restart (KTimerManager) */
  readonly coolTime = new Map<number, number>();

  itemUidAt(cat: number, slotId: number): bigint { return this.slots.get(cat)?.[slotId] ?? 0n; }

  /** KInventory::GetInventorySlotInfo (L1673): a copy of the slot; an empty slot reports ItemUID 0 */
  slotInfo(cat: number, slotId: number): KInventoryItemInfo {
    const uid = this.itemUidAt(cat, slotId);
    const it = uid !== 0n ? this.items.get(uid) : undefined;
    return it ? structuredClone(it) : emptySlotInfo(cat, slotId);
  }

  private place(uid: bigint, cat: number, slotId: number) {
    const it = this.items.get(uid)!;
    it.m_cSlotCategory = cat; it.m_sSlotID = slotId;
    this.slots.get(cat)![slotId] = uid;
  }

  /** KInventory::DeleteItem / DecreaseQuantity to 0: the item leaves the slot and the map */
  private remove(uid: bigint) {
    const it = this.items.get(uid);
    if (!it) return;
    const row = this.slots.get(it.m_cSlotCategory);
    if (row && row[it.m_sSlotID] === uid) row[it.m_sSlotID] = 0n;
    this.items.delete(uid);
  }

  /** KInventory::IsSuitableSlot (L761) */
  isSuitableSlot(itemId: number, cat: number, slotId: number, templ: TempletOf): boolean {
    if (!this.verifyCategorySlotID(cat, slotId)) return false;
    const t = templ(itemId);
    return !!t && suitableForSlot(t, cat, slotId);
  }

  /** KInventory::GetEmptyCategorySlotForItem (L9110): first empty slot of the suitable category */
  emptySlotFor(itemId: number, templ: TempletOf): ItemPosition | undefined {
    const cat = suitableCategory(templ(itemId));
    const slotId = (this.slots.get(cat) ?? []).indexOf(0n);
    return slotId < 0 ? undefined : { category: cat, slotId };
  }

  /**
   * KInventory::MoveItem (L4436; doc 17 §2.1). `changed` is vecChanged (src first); `deleted` = items removed by a
   * stack merge. No pet / share bank / personal shop in v1 (ST_PET has no summoned pet → false).
   */
  moveItem(srcCat: number, srcSlot: number, dstCat: number, dstSlot: number, u: UnitCtx, templ: TempletOf, coolTimeCheck: boolean, now: number):
    { ok: boolean; changed: KInventoryItemInfo[]; deleted: bigint[] } {
    const fail = { ok: false, changed: [], deleted: [] };
    if (!this.verifyCategorySlotID(dstCat, dstSlot)) return fail;
    if (dstCat === ST.PET) return fail; // GetSummonedPetUID() == 0
    const uid = this.verifyCategorySlotID(srcCat, srcSlot) ? this.itemUidAt(srcCat, srcSlot) : 0n;
    const src = this.items.get(uid);
    if (!src) return fail;
    if (srcCat === dstCat && srcSlot === dstSlot) return { ok: true, changed: [], deleted: [] };
    const itemId = src.m_kItemInfo.m_iItemID;
    if (!this.isSuitableSlot(itemId, dstCat, dstSlot, templ)) return fail;
    if (dstCat === ST.E_EQUIP) {
      if (!isAbleToEquip(templ(itemId), u) || isBroken(src) || isSealed(src)) return fail;
    } else if (srcCat !== ST.E_QUICK_SLOT && dstCat === ST.E_QUICK_SLOT && coolTimeCheck) {
      this.coolTime.set(itemId, now);
    }
    const dUid = this.itemUidAt(dstCat, dstSlot);
    if (dUid === 0n) {
      this.slots.get(srcCat)![srcSlot] = 0n;
      this.place(uid, dstCat, dstSlot);
      return { ok: true, changed: [this.slotInfo(srcCat, srcSlot), this.slotInfo(dstCat, dstSlot)], deleted: [] };
    }
    const dst = this.items.get(dUid);
    if (!dst) return fail;
    if (src.m_kItemInfo.m_cUsageType === PT.QUANTITY && dst.m_kItemInfo.m_cUsageType === PT.QUANTITY && itemId === dst.m_kItemInfo.m_iItemID) {
      const inc = this.increaseQuantity(dUid, src.m_kItemInfo.m_iQuantity, templ);
      const deleted: bigint[] = [];
      if (inc <= 0) return { ok: true, changed: [], deleted };
      src.m_kItemInfo.m_iQuantity -= inc;
      if (src.m_kItemInfo.m_iQuantity <= 0) { this.remove(uid); deleted.push(uid); }
      return { ok: true, changed: [this.slotInfo(srcCat, srcSlot), this.slotInfo(dstCat, dstSlot)], deleted };
    }
    const dItemId = dst.m_kItemInfo.m_iItemID;
    if (!this.isSuitableSlot(dItemId, srcCat, srcSlot, templ)) {
      if (dstCat !== ST.BANK && dstCat !== ST.PET && dstCat !== ST.E_EQUIP) return fail;
      const e = this.emptySlotFor(dItemId, templ);
      if (!e) return fail;
      this.slots.get(srcCat)![srcSlot] = 0n;
      const changed = [this.slotInfo(srcCat, srcSlot)];
      this.place(uid, dstCat, dstSlot);
      changed.push(this.slotInfo(dstCat, dstSlot));
      this.place(dUid, e.category, e.slotId);
      changed.push(this.slotInfo(e.category, e.slotId));
      return { ok: true, changed, deleted: [] };
    }
    if (srcCat === ST.E_EQUIP && (!isAbleToEquip(templ(dItemId), u) || isBroken(dst) || isSealed(dst))) return fail;
    this.place(uid, dstCat, dstSlot);
    this.place(dUid, srcCat, srcSlot);
    return { ok: true, changed: [this.slotInfo(srcCat, srcSlot), this.slotInfo(dstCat, dstSlot)], deleted: [] };
  }

  /**
   * KInventory::DiscardItem (L4151). Returns the NetError or the slot info after the change (ItemUID 0 when the item
   * is gone).
   */
  discard(uid: bigint, qty: number, debug: boolean, templ: TempletOf): { err: number } | { info: KInventoryItemInfo; deleted: boolean } {
    const it = this.items.get(uid);
    const t = it ? templ(it.m_kItemInfo.m_iItemID) : undefined;
    if (!it || !t) return { err: ERR.ERR_ITEM_04 };
    if (!debug && t.shopPriceType === SPT.NONE && t.type === IT.QUEST) return { err: ERR.ERR_ITEM_17 };
    if (it.m_kItemInfo.m_cUsageType === PT.QUANTITY) {
      if (qty <= 0) return { err: ERR.ERR_ITEM_15 };
      if (qty > it.m_kItemInfo.m_iQuantity) return { err: ERR.ERR_ITEM_04 };
      if (qty < it.m_kItemInfo.m_iQuantity) {
        it.m_kItemInfo.m_iQuantity -= qty;
        return { info: structuredClone(it), deleted: false };
      }
    } else if (qty !== 1) return { err: ERR.ERR_ITEM_04 };
    const { m_cSlotCategory: cat, m_sSlotID: slotId } = it;
    this.remove(uid);
    return { info: this.slotInfo(cat, slotId), deleted: true }; // DeleteItem → GetInventorySlotInfo: the now empty slot
  }

  /**
   * KInventory::ProcessSell (L5121): SPT_NONE and period GP accessories cannot be sold; PT_QUANTITY 0 < q ≤ the
   * templet quantity and ≤ the held quantity; CheckMaxED. Returns the ED and the slot info after the change.
   */
  processSell(uid: bigint, qty: number, curED: number, templ: TempletOf): { itemId: number; ed: number; info: KInventoryItemInfo; deleted: boolean } | undefined {
    const it = this.items.get(uid);
    const t = it ? templ(it.m_kItemInfo.m_iItemID) : undefined;
    if (!it || !t) return undefined;
    if (t.shopPriceType === SPT.NONE) return undefined;
    if (t.shopPriceType === SPT.GP && t.type === IT.ACCESSORY && it.m_kItemInfo.m_sPeriod !== 0) return undefined;
    if (t.periodType === PT.QUANTITY) {
      if (qty <= 0 || qty > t.quantity) return undefined;
      if (it.m_kItemInfo.m_iQuantity < qty) return undefined;
    }
    const ed = sellPrice(t, it, qty);
    if (ed === undefined) return undefined;
    if (curED + ed > MAX_ED_CHAR_HAVE) return undefined;
    const itemId = it.m_kItemInfo.m_iItemID, cat = it.m_cSlotCategory, slotId = it.m_sSlotID;
    let deleted = false;
    if (t.periodType === PT.QUANTITY) {
      it.m_kItemInfo.m_iQuantity -= qty;
      if (it.m_kItemInfo.m_iQuantity <= 0) { this.remove(uid); deleted = true; }
    } else { this.remove(uid); deleted = true; }
    return { itemId, ed, info: this.slotInfo(cat, slotId), deleted };
  }

  /**
   * KInventory::PrepareBuy (L4836) after the checks the handler does: stack onto items of the same id, then plan the
   * new items (KBuyGPItemInfo: PT_QUANTITY chunks of the templet quantity, else 1; endurance for PT_ENDURANCE).
   * Returns the NetError or the totals and the plan (the stacking is already applied).
   */
  prepareBuy(req: ReadonlyMap<number, number>, debug: boolean, period: number, ctx: { ed: number; apoint: number; pvpRank: number; isNpcSellItem: (id: number) => boolean }, templ: TempletOf):
    { err: number } | { totalED: number; totalPvP: number; updated: KInventoryItemInfo[]; newItems: KItemInfo[] } {
    let totalED = 0, totalPvP = 0;
    const sorted = [...req].sort((a, b) => a[0] - b[0]); // std::map order
    for (const [id, q] of sorted) {
      if (id <= 0 || q <= 0) return { err: ERR.ERR_BUY_ED_ITEM_05 };
      const t = templ(id);
      if (!t) return { err: ERR.ERR_BUY_ED_ITEM_05 };
      if (!debug) {
        if (!ctx.isNpcSellItem(id)) return { err: ERR.ERR_BUY_ED_ITEM_06 };
        if (t.buyPvpRankCondition !== 0 && t.buyPvpRankCondition > ctx.pvpRank) return { err: ERR.ERR_BUY_ED_ITEM_07 };
      }
      if (t.price < 0 || t.pricePvPPoint < 0) return { err: ERR.ERR_BUY_ED_ITEM_05 };
      totalED += debug ? 0 : t.price * q;
      totalPvP += debug ? 0 : t.pricePvPPoint * q;
    }
    if (ctx.ed < totalED || totalED < 0 || totalED > 0x7fffffff) return { err: ERR.ERR_BUY_ED_ITEM_05 };
    if (ctx.apoint < totalPvP || totalPvP < 0 || totalPvP > 0x7fffffff) return { err: ERR.ERR_BUY_ED_ITEM_05 };
    if (!this.enoughSpace(new Map(sorted), templ)) return { err: ERR.ERR_BUY_ED_ITEM_05 };
    const left = new Map(sorted);
    const updated: KInventoryItemInfo[] = [];
    for (const [id] of sorted) {
      const cat = suitableCategory(templ(id));
      if (cat < ST.EQUIP || cat > ST.AVARTA) continue;
      for (const uid of this.slots.get(cat) ?? []) {
        if (uid === 0n || this.items.get(uid)!.m_kItemInfo.m_iItemID !== id) continue;
        const inc = this.increaseQuantity(uid, left.get(id)!, templ);
        left.set(id, left.get(id)! - inc);
        if (inc > 0) updated.push(structuredClone(this.items.get(uid)!));
        if (left.get(id)! <= 0) break;
      }
    }
    const newItems: KItemInfo[] = [];
    for (const [id, q0] of left) {
      const t = templ(id)!;
      const max = t.periodType === PT.QUANTITY ? t.quantity : 1;
      if (max <= 0) continue;
      for (let q = q0; q > 0;) {
        const n = Math.min(q, max);
        newItems.push(newItemInfo({
          m_iItemID: id, m_cUsageType: t.periodType, m_iQuantity: n, m_sEndurance: t.periodType === PT.ENDURANCE ? t.endurance : 0,
          m_sPeriod: t.periodType === PT.INFINITY && debug ? period : 0,
        }));
        q -= n;
      }
    }
    return { totalED, totalPvP, updated, newItems };
  }

  /** InsertItem of an item the DB created into a given free slot (DBE_BUY_ED_ITEM_ACK → InsertItem) */
  insertItemAt(uid: bigint, info: KItemInfo, cat: number, slotId: number): KInventoryItemInfo | undefined {
    const row = this.slots.get(cat);
    if (!row || row[slotId] !== 0n) return undefined;
    const it: KInventoryItemInfo = { m_iItemUID: uid, m_cSlotCategory: cat, m_sSlotID: slotId, m_kItemInfo: structuredClone(info) };
    row[slotId] = uid;
    this.items.set(uid, it);
    return structuredClone(it);
  }

  /**
   * KInventory::UseQuickSlotItem (L4309): a non-empty ST_E_QUICK_SLOT slot, the cool time of the item id
   * (m_CoolTime seconds since the last use / move into the quick slot), then one fewer (gone at 0).
   */
  useQuickSlot(slotId: number, templ: TempletOf, now: number): { itemId: number; info: KInventoryItemInfo; deleted: bigint | null } | undefined {
    if (slotId < 0 || slotId >= this.slotSize(ST.E_QUICK_SLOT)) return undefined;
    const uid = this.itemUidAt(ST.E_QUICK_SLOT, slotId);
    const it = this.items.get(uid);
    if (!it) return undefined;
    const itemId = it.m_kItemInfo.m_iItemID;
    const last = this.coolTime.get(itemId);
    if (last !== undefined) {
      const t = templ(itemId);
      if (!t) return undefined;
      if ((now - last) / 1000 < t.coolTime) return undefined;
    }
    if (it.m_kItemInfo.m_cUsageType !== PT.QUANTITY || it.m_kItemInfo.m_iQuantity < 1) return undefined; // DecreaseQuantity: PT_QUANTITY only
    it.m_kItemInfo.m_iQuantity -= 1;
    let deleted: bigint | null = null;
    if (it.m_kItemInfo.m_iQuantity <= 0) { this.remove(uid); deleted = uid; }
    this.coolTime.set(itemId, now);
    return { itemId, info: this.slotInfo(ST.E_QUICK_SLOT, slotId), deleted };
  }

  /**
   * KInventory::SortCategory (L13296; doc 17 §2.5). Returns the NetError and the new slot vector (empty when nothing
   * was rearranged). The cascaded std::multimap passes are stable sorts applied in the same order.
   */
  sortCategory(cat: number, u: UnitCtx, templ: TempletOf): { iOK: number; slots: bigint[] } {
    if ((cat < ST.EQUIP || cat > ST.AVARTA) && cat !== ST.PC_BANG) return { iOK: ERR.ERR_UNKNOWN, slots: [] };
    const uids = [...this.items.values()].filter(it => it.m_cSlotCategory === cat).map(it => it.m_iItemUID).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const id = (x: bigint) => this.items.get(x)!.m_kItemInfo.m_iItemID;
    let list = [...uids];
    const by = (key: (t: ItemTemplet, x: bigint) => number, desc: boolean) => {
      list = list.filter(x => templ(id(x)) !== undefined); // a missing templet drops the item → size check fails below
      list.sort((a, b) => { const d = key(templ(id(a))!, a) - key(templ(id(b))!, b); return desc ? -d : d; });
    };
    const grade = (t: ItemTemplet) => (t.grade === IG.NONE ? IG.LOW + 1 : t.grade);
    switch (cat) {
      case ST.EQUIP: case ST.ACCESSORY: case ST.AVARTA: case ST.PC_BANG:
        list.sort((a, b) => id(b) - id(a));
        by(t => t.useLevel, true);
        by(t => t.eqipPosition, false);
        by(t => t.setId, true);
        by(grade, false);
        by(t => compareUnitClass(t, u) ? (u.level >= t.useLevel ? (t.useCondition !== UCOND.ANYONE ? 0 : 1) : (t.useCondition !== UCOND.ANYONE ? 3 : 4)) : t.unitType * 10, false);
        break;
      case ST.MATERIAL: case ST.SPECIAL: case ST.QUEST:
        list.sort((a, b) => id(b) - id(a));
        by(t => t.useLevel, true);
        by(t => t.id, true); // multimapItem key = KInventoryItemSortInfo.first = item ID
        by(grade, false);
        break;
      case ST.QUICK_SLOT:
        list.sort((a, b) => id(a) - id(b));
        break;
    }
    if (list.length !== uids.length) return { iOK: ERR.NET_OK, slots: [] };
    const row = this.slots.get(cat)!;
    row.fill(0n);
    list.forEach((x, i) => this.place(x, cat, i));
    return { iOK: ERR.NET_OK, slots: [...row] };
  }

  /** KInventory::GetExpandedSlotSize */
  expandedSlotSize(cat: number): number { return this.slotSize(cat) - baseSlotSize(cat); }

  /** KInventory::IsAbleToExpandSlot(nSlot) (L7644): the six item categories all have room for nSlot more */
  isAbleToExpandSlot(n: number): boolean {
    return EXPAND_CATEGORIES.every(c => maxSlotSize(c) - this.slotSize(c) >= n);
  }

  /** KInventory::ExpandSlot (L7707): returns the number of slots added */
  expandSlot(cat: number, n: number): number {
    if (!EXPAND_CATEGORIES.includes(cat as typeof EXPAND_CATEGORIES[number]) && cat !== ST.BANK && cat !== ST.E_QUICK_SLOT) return 0;
    const add = Math.max(0, Math.min(maxSlotSize(cat) - this.slotSize(cat), n));
    for (let i = 0; i < add; i++) this.slots.get(cat)!.push(0n);
    return add;
  }

  /**
   * KInventory::RepairItem (L6539): every item must exist and be PT_ENDURANCE; cost = Σ (int)(RepairED × endurance to
   * restore) (float32), no discount in v1 (socket / title / buff discounts do not exist). Returns undefined on failure.
   */
  repairCost(uids: readonly bigint[], templ: TempletOf): number | undefined {
    let total = 0;
    for (const uid of uids) {
      const it = this.items.get(uid);
      const t = it ? templ(it.m_kItemInfo.m_iItemID) : undefined;
      if (!it || !t || t.periodType !== PT.ENDURANCE) return undefined;
      total += Math.trunc(Math.fround(t.repairED * Math.fround(t.endurance - it.m_kItemInfo.m_sEndurance)));
    }
    return Math.max(0, total);
  }

  /** the restore part of RepairItem: endurance back to the templet value; returns the changed slots */
  repair(uids: readonly bigint[], templ: TempletOf): KInventoryItemInfo[] {
    const out: KInventoryItemInfo[] = [];
    for (const uid of uids) {
      const it = this.items.get(uid);
      const t = it ? templ(it.m_kItemInfo.m_iItemID) : undefined;
      if (!it || !t) continue;
      const add = t.endurance - it.m_kItemInfo.m_sEndurance;
      if (add <= 0) continue;
      it.m_kItemInfo.m_sEndurance = t.endurance;
      out.push(structuredClone(it));
    }
    return out;
  }

  /**
   * KInventory::GetEquippedStat (L1847), the parts v1 has: templet stat (or CalcCommonItemStat for common items) ×
   * the enchant rate, summed with the C++ int truncations. Skipped like the original: PT_ENDURANCE with endurance ≤ 0,
   * broken (enchant < 0), unit level below the use level. Socket options / set items are not in v1 (doc 17 M5-6).
   */
  equippedStat(u: UnitCtx, templ: TempletOf, tbl: CharStatTable, enchantRate: ReadonlyMap<number, number>): KStatLike {
    const add = zeroStat();
    for (const uid of this.slots.get(ST.E_EQUIP) ?? []) {
      if (uid === 0n) continue;
      const it = this.items.get(uid)!;
      if (it.m_kItemInfo.m_cUsageType === PT.ENDURANCE && it.m_kItemInfo.m_sEndurance <= 0) continue;
      if (it.m_kItemInfo.m_cEnchantLevel < 0) continue;
      const t = templ(it.m_kItemInfo.m_iItemID);
      if (!t || u.level < t.useLevel) continue;
      const base = t.isCommon
        ? calcCommonItemStat(t, u.unitType, u.unitClass, tbl) ?? zeroStat()
        : { m_iBaseHP: Math.trunc(t.stat.hp), m_iAtkPhysic: Math.trunc(t.stat.atkP), m_iAtkMagic: Math.trunc(t.stat.atkM), m_iDefPhysic: Math.trunc(t.stat.defP), m_iDefMagic: Math.trunc(t.stat.defM) };
      const r = enchantRate.get(it.m_kItemInfo.m_cEnchantLevel) ?? 1;
      const f = (v: number) => Math.trunc(Math.fround(v * r));
      add.m_iBaseHP += f(base.m_iBaseHP); add.m_iAtkPhysic += f(base.m_iAtkPhysic); add.m_iAtkMagic += f(base.m_iAtkMagic);
      add.m_iDefPhysic += f(base.m_iDefPhysic); add.m_iDefMagic += f(base.m_iDefMagic);
    }
    return add;
  }

  /** KInventory::GetZeroOfEndurancebyEquippedItem: the equipped items among `uids` whose endurance is ≤ 0 */
  zeroEnduranceEquipped(uids: readonly bigint[]): bigint[] {
    return uids.filter(uid => { const it = this.items.get(uid); return !!it && it.m_cSlotCategory === ST.E_EQUIP && it.m_kItemInfo.m_sEndurance <= 0; });
  }

  /** KInventory::GetSelectUnitInventoryInfo: non-empty categories except BANK and E_EQUIP */
  selectUnitInventoryInfo(): { m_iSlotCategory: number; m_mapItem: Map<bigint, KInventoryItemInfo> }[] {
    const out: { m_iSlotCategory: number; m_mapItem: Map<bigint, KInventoryItemInfo> }[] = [];
    for (let c = FIRST; c < SENTINEL; c++) {
      if (c === ST.BANK || c === ST.E_EQUIP) continue;
      const m = this.inventoryInfo(c);
      if (m.size) out.push({ m_iSlotCategory: c, m_mapItem: m });
    }
    return out;
  }
}
