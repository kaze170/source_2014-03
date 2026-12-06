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
import type { KInventoryItemInfo, KInventoryItemSimpleInfo } from '../proto/gen/types';
import type { ItemRow } from '../db/game';
import { fmtLocal } from '../util/time';

/** CXSLInventory::SORT_TYPE (XSLInventory.h L12–L39) */
export const ST = {
  NONE: 0, EQUIP: 1, ACCESSORY: 2, MATERIAL: 3, SPECIAL: 4, QUEST: 5, QUICK_SLOT: 6, AVARTA: 7, BANK: 8,
  E_EQUIP: 9, E_SKILL: 10, E_QUICK_SLOT: 11, PC_BANG: 12, PET: 13, SHARE_BANK: 14, E_DEFENCE_QUICK_SLOT: 15, END: 16,
} as const;
const FIRST: number = ST.EQUIP, SENTINEL: number = ST.END;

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
