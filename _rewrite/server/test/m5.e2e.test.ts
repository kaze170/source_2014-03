/**
 * Milestone 5 end to end (doc 17): NPC shop buy / sell, equip with the field / room NOTs and the game stat, discard,
 * sort, inventory expansion, repair, quick slot use in a dungeon (cool time, USE_QUICK_SLOT_NOT), DB rows.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { makeMachineID } from '../src/util/strfilter';
import { ST } from '../src/game/inventory';

const MID = makeMachineID(Uint8Array.from([5, 7, 9, 11, 13, 15, 3, 5, 7, 9, 11, 13, 15, 3]));
const HOST = '127.0.0.1';
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); (srv.gs as any).rng = { rand: () => 0, roulette: () => 0 }; });
afterAll(() => srv?.cleanup());

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const body = async (gs: TestConn, id: number, ms = 5000) => (await gs.wait(id, ms)).body;
const sql = (q: string, ...a: unknown[]) => (srv.game as any).db.query(q).all(...a) as any[];

const SWORD = 1004000; // Lv 4, 16800 ED, atkP 262, PT_ENDURANCE 10000, RepairED 1.2
const POTION = 77010;  // quick slot, 150 ED, CoolTime 30

async function villageUnit(id: string, nick: string) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, 1);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, uid);
  await body(r.gs, EV.EGS_NEW_QUEST_NOT); // epic 11000 on entry
  await body(r.gs, EV.EGS_UPDATE_QUEST_NOT);
  return { gs: r.gs, uid, v, u: gsUser(uid) };
}

/** 892 → … → stage 0 / sub 0 of dungeon 30000 (m2.e2e quickStart) */
async function quickStart(gs: TestConn) {
  gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: 30000, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
  await body(gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK);
  const start = await body(gs, EV.EGS_PARTY_GAME_START_NOT);
  gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
  expect((await body(gs, EV.EGS_GAME_LOADING_ACK)).m_iOK).toBe(0);
  await body(gs, EV.EGS_PLAY_START_NOT);
  return start;
}

describe('NPC shop / equip / inventory (doc 17 §2)', () => {
  test('buy → equip (field NOT, game stat, DB) → sell potions → repair; error cases', async () => {
    const f = await villageUnit('m5_shop', 'Sh01');
    const unit = f.u.unit;
    const uid = Number(f.uid);
    unit.ed = 100000;
    // not sold by an NPC / blocked / debug without GM
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: false, m_sPeriod: 0, m_mapItem: new Map([[90980, 1]]) });
    expect((await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK)).m_iOK).toBe(ERR.ERR_BUY_ED_ITEM_06);
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: true, m_sPeriod: 0, m_mapItem: new Map([[SWORD, 1]]) });
    expect((await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK)).m_iOK).toBe(ERR.ERR_VERIFY_12);
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: false, m_sPeriod: 0, m_mapItem: new Map([[SWORD, 1], [POTION, 3]]) });
    const buy = await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK);
    expect(buy.m_iOK).toBe(0);
    expect(buy.m_iED).toBe(100000 - 16800 - 450);
    expect(unit.ed).toBe(buy.m_iED);
    const bought = buy.m_vecInventorySlotInfo.find((x: any) => x.m_kItemInfo.m_iItemID === SWORD);
    expect([bought.m_cSlotCategory, bought.m_kItemInfo.m_sEndurance]).toEqual([ST.EQUIP, 10000]);
    expect(sql('SELECT slot_category, endurance FROM GItem WHERE item_uid = ?', Number(bought.m_iItemUID))).toEqual([{ slot_category: ST.EQUIP, endurance: 10000 }]);
    expect(sql('SELECT ed FROM GUnit WHERE unit_uid = ?', uid)[0].ed).toBe(unit.ed);

    // level 1 cannot equip a Lv 4 sword
    const move = { m_cFromSlotType: ST.EQUIP, m_iFromSlotID: bought.m_sSlotID, m_cToSlotType: ST.E_EQUIP, m_iToSlotID: 9, m_iShareUnitUID: 0n };
    f.gs.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ, move);
    expect((await body(f.gs, EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK)).m_vecInventorySlotInfo).toEqual([]);
    unit.level = 10;
    const old = unit.inventory.itemUidAt(ST.E_EQUIP, 9) as bigint;
    const before = (srv.gs as any).gameStat(unit);
    f.gs.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ, move);
    const ch = (await body(f.gs, EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK)).m_vecInventorySlotInfo;
    expect(ch.map((x: any) => [x.m_cSlotCategory, x.m_iItemUID])).toEqual([[ST.EQUIP, old], [ST.E_EQUIP, bought.m_iItemUID]]);
    const fn = (await f.v.tr.wait(EV.EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT, 5000)).body as any;
    expect(fn.m_iUnitUID).toBe(f.uid);
    expect(fn.m_vecInventorySlotInfo.map((x: any) => x.m_iItemUID)).toEqual([bought.m_iItemUID]);
    expect(sql('SELECT slot_category, slot_id FROM GItem WHERE item_uid = ?', Number(bought.m_iItemUID))).toEqual([{ slot_category: ST.E_EQUIP, slot_id: 9 }]);
    const after = (srv.gs as any).gameStat(unit);
    expect(old).toBe(0n); // a new unit has no weapon in E_EQUIP slot 9
    expect(after.m_iAtkPhysic - before.m_iAtkPhysic).toBe(262);
    expect(unit.inventory.isEquippedItem(SWORD)).toBe(true);

    // sell 2 of the 3 potions (PT_QUANTITY: 0.2 × price × quantity), then the last one (deleted)
    const potion = buy.m_vecInventorySlotInfo.find((x: any) => x.m_kItemInfo.m_iItemID === POTION);
    const ed0 = unit.ed;
    f.gs.send(EV.EGS_SELL_ED_ITEM_REQ, { m_iItemUID: potion.m_iItemUID, m_iQuantity: 2 });
    const s = await body(f.gs, EV.EGS_SELL_ED_ITEM_ACK);
    expect([s.m_iOK, s.m_iED, s.m_kInventorySlotInfo.m_kItemInfo.m_iQuantity]).toEqual([0, ed0 + 60, 1]);
    expect(sql('SELECT quantity FROM GItem WHERE item_uid = ?', Number(potion.m_iItemUID))).toEqual([{ quantity: 1 }]);
    f.gs.send(EV.EGS_SELL_ED_ITEM_REQ, { m_iItemUID: potion.m_iItemUID, m_iQuantity: 1 });
    const s2 = await body(f.gs, EV.EGS_SELL_ED_ITEM_ACK);
    expect([s2.m_iOK, s2.m_kInventorySlotInfo.m_iItemUID]).toEqual([0, 0n]);
    expect(sql('SELECT deleted FROM GItem WHERE item_uid = ?', Number(potion.m_iItemUID))).toEqual([{ deleted: 1 }]);
    f.gs.send(EV.EGS_SELL_ED_ITEM_REQ, { m_iItemUID: 999999n, m_iQuantity: 1 });
    expect((await body(f.gs, EV.EGS_SELL_ED_ITEM_ACK)).m_iOK).toBe(ERR.ERR_SELL_ED_ITEM_05);

    // repair: half endurance → (int)(1.2 × 5000)
    unit.inventory.items.get(bought.m_iItemUID).m_kItemInfo.m_sEndurance = 5000;
    const ed1 = unit.ed;
    f.gs.send(EV.EGS_REPAIR_ITEM_REQ, { m_vecItemUID: [bought.m_iItemUID] });
    const rp = await body(f.gs, EV.EGS_REPAIR_ITEM_ACK);
    expect(rp.m_iOK).toBe(0);
    expect(rp.m_iED).toBe(ed1 - 6000);
    expect(rp.m_vecInventorySlotInfo[0].m_kItemInfo.m_sEndurance).toBe(10000);
    expect(sql('SELECT endurance FROM GItem WHERE item_uid = ?', Number(bought.m_iItemUID))).toEqual([{ endurance: 10000 }]);
    unit.inventory.items.get(bought.m_iItemUID).m_kItemInfo.m_sEndurance = 0;
    unit.ed = 10;
    f.gs.send(EV.EGS_REPAIR_ITEM_REQ, { m_vecItemUID: [bought.m_iItemUID] });
    expect((await body(f.gs, EV.EGS_REPAIR_ITEM_ACK)).m_iOK).toBe(ERR.ERR_ITEM_07);
    f.gs.close(); f.v.tr.close();
  });

  test('discard / sort / inventory expansion', async () => {
    const f = await villageUnit('m5_inv', 'Sh02');
    const unit = f.u.unit;
    const uid = Number(f.uid);
    unit.ed = 1000;
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: false, m_sPeriod: 0, m_mapItem: new Map([[POTION, 5], [77180, 0]]) });
    expect((await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK)).m_iOK).toBe(ERR.ERR_BUY_ED_ITEM_05); // quantity 0
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: false, m_sPeriod: 0, m_mapItem: new Map([[POTION, 5]]) });
    const potion = (await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK)).m_vecInventorySlotInfo.find((x: any) => x.m_kItemInfo.m_iItemID === POTION);
    f.gs.send(EV.EGS_DELETE_ITEM_REQ, { m_iItemUID: potion.m_iItemUID, m_iQuantity: 6 });
    expect((await body(f.gs, EV.EGS_DELETE_ITEM_ACK)).m_iOK).toBe(ERR.ERR_ITEM_04);
    f.gs.send(EV.EGS_DELETE_ITEM_REQ, { m_iItemUID: potion.m_iItemUID, m_iQuantity: 2 });
    const d = await body(f.gs, EV.EGS_DELETE_ITEM_ACK);
    expect([d.m_iOK, d.m_kInventoryItemInfo.m_kItemInfo.m_iQuantity]).toEqual([0, 3]);
    expect(sql('SELECT quantity FROM GItem WHERE item_uid = ?', Number(potion.m_iItemUID))).toEqual([{ quantity: 3 }]);

    // sort: the whole slot vector; again within 3 s → ERR_SORT_CATEGORY_01
    f.gs.send(EV.EGS_SORT_CATEGORY_ITEM_REQ, { m_iCategoryType: ST.QUICK_SLOT });
    const so = await body(f.gs, EV.EGS_SORT_CATEGORY_ITEM_ACK);
    expect([so.m_iOK, so.m_iCategoryType, so.m_vecUpdatedInventorySlot.length]).toEqual([0, ST.QUICK_SLOT, unit.inventory.slotSize(ST.QUICK_SLOT)]);
    expect(so.m_vecUpdatedInventorySlot.filter((x: bigint) => x !== 0n).length).toBe(unit.inventory.slotsOf(ST.QUICK_SLOT).filter((x: bigint) => x !== 0n).length);
    f.gs.send(EV.EGS_SORT_CATEGORY_ITEM_REQ, { m_iCategoryType: ST.QUICK_SLOT });
    expect((await body(f.gs, EV.EGS_SORT_CATEGORY_ITEM_ACK)).m_iOK).toBe(ERR.ERR_SORT_CATEGORY_01);

    // expansion: 5,000,000 ED for the first line
    f.gs.send(EV.EGS_GET_NEXT_INVENTORY_ED_REQ);
    expect(await body(f.gs, EV.EGS_GET_NEXT_INVENTORY_ED_ACK)).toEqual({ m_iOK: 0, m_iED: 5000000 });
    f.gs.send(EV.EGS_EXPAND_INVENTORY_ED_REQ);
    expect((await body(f.gs, EV.EGS_EXPAND_INVENTORY_ED_ACK)).m_iOK).toBe(ERR.ERR_EXPAND_INVENTORY_ED_01);
    unit.ed = 6000000;
    f.gs.send(EV.EGS_EXPAND_INVENTORY_ED_REQ);
    const ex = await body(f.gs, EV.EGS_EXPAND_INVENTORY_ED_ACK);
    expect([ex.m_iOK, ex.m_iED]).toEqual([0, 1000000]);
    expect([...ex.m_mapExpandedCategorySlot]).toEqual([[1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 8]]);
    expect(unit.inventory.slotSize(ST.EQUIP)).toBe(24);
    expect(sql('SELECT category, slots FROM GInventorySize WHERE unit_uid = ? ORDER BY category', uid).map((r: any) => [r.category, r.slots])).toEqual([[1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 8]]);
    f.gs.send(EV.EGS_GET_NEXT_INVENTORY_ED_REQ);
    expect((await body(f.gs, EV.EGS_GET_NEXT_INVENTORY_ED_ACK)).m_iED).toBe(10000000);
    f.gs.close(); f.v.tr.close();
  });

  test('quick slot in a dungeon: ACK, USE_QUICK_SLOT_NOT, cool time; equip change → IN_ROOM_NOT with the game stat', async () => {
    const f = await villageUnit('m5_qs', 'Sh03');
    const unit = f.u.unit;
    unit.ed = 100000;
    f.gs.send(EV.EGS_USE_QUICK_SLOT_REQ, { m_sSlotID: 0 }); // not in a room: VERIFY_STATE only logs
    f.gs.send(EV.EGS_BUY_ED_ITEM_REQ, { m_bDebug: false, m_sPeriod: 0, m_mapItem: new Map([[POTION, 2], [SWORD, 1]]) });
    const buy = await body(f.gs, EV.EGS_BUY_ED_ITEM_ACK);
    const potion = buy.m_vecInventorySlotInfo.find((x: any) => x.m_kItemInfo.m_iItemID === POTION);
    const sword = buy.m_vecInventorySlotInfo.find((x: any) => x.m_kItemInfo.m_iItemID === SWORD);
    // to an E_QUICK_SLOT slot that is free
    const qs = unit.inventory.slotsOf(ST.E_QUICK_SLOT).indexOf(0n);
    f.gs.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ, { m_cFromSlotType: potion.m_cSlotCategory, m_iFromSlotID: potion.m_sSlotID, m_cToSlotType: ST.E_QUICK_SLOT, m_iToSlotID: qs, m_iShareUnitUID: 0n });
    expect((await body(f.gs, EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK)).m_vecInventorySlotInfo).toHaveLength(2);
    unit.level = 10;
    await quickStart(f.gs);
    f.gs.send(EV.EGS_USE_QUICK_SLOT_REQ, { m_sSlotID: qs });
    const a = await body(f.gs, EV.EGS_USE_QUICK_SLOT_ACK);
    expect([a.m_iOK, a.m_ItemID, a.m_InventorySlotInfo.m_kItemInfo.m_iQuantity]).toEqual([0, POTION, 1]);
    const n = await body(f.gs, EV.EGS_USE_QUICK_SLOT_NOT);
    expect([n.m_UnitUID, n.m_ItemID, n.m_bUseItemNeedPayment]).toEqual([f.uid, POTION, false]);
    f.gs.send(EV.EGS_USE_QUICK_SLOT_REQ, { m_sSlotID: qs });
    expect((await body(f.gs, EV.EGS_USE_QUICK_SLOT_ACK)).m_iOK).toBe(ERR.ERR_ITEM_08); // 30 s cool time
    // equip in S_PLAY → EGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT with the new game stat
    f.gs.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ, { m_cFromSlotType: ST.EQUIP, m_iFromSlotID: sword.m_sSlotID, m_cToSlotType: ST.E_EQUIP, m_iToSlotID: 9, m_iShareUnitUID: 0n });
    expect((await body(f.gs, EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK)).m_vecInventorySlotInfo.length).toBeGreaterThanOrEqual(2);
    const rn = await body(f.gs, EV.EGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT);
    expect([rn.m_cChangeEquippedPacketType, rn.m_UnitUID]).toEqual([1, f.uid]);
    expect(rn.m_kGameStat).toEqual((srv.gs as any).gameStat(unit));
    expect(rn.m_vecInventorySlotInfo.map((x: any) => x.m_iItemUID)).toEqual([sword.m_iItemUID]);
    f.gs.close(); f.v.tr.close();
  });
});
