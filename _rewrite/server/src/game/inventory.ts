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
import type { ItemTemplet } from '../data/gamedata';
import type { ItemRow } from '../db/game';
import { fmtLocal } from '../util/time';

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
/** CXSLItem::ITEM_GRADE */
export const IG = { UNIQUE: 0, ELITE: 1, RARE: 2, NORMAL: 3, LOW: 4 } as const;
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
