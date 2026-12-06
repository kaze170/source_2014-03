/**
 * Milestone 1b module tests: gamedata tables, cp950 length, PvP rank, sector grid / field lists, inventory
 * placement, select-unit rules (LastPos, unit type, trade block), DB stored procedures.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameData, defaultGameDataDir, isInitNormalJob } from '../src/data/gamedata';
import { cp950ByteLength, acpByteLength } from '../src/util/cp950';
import { computeNewPvpRank, pvpRankForClient, PVPRANK } from '../src/game/pvp';
import { sectorId, adjacentSectors, FieldManager, INVALID_SECTOR } from '../src/game/field';
import { Inventory, ST, baseSlotSize } from '../src/game/inventory';
import { selectUnit, unitTypeOf, charAbilType, canEnterVillage, CGCT_SELECT_CHAR } from '../src/game/selectunit';
import { GameDB } from '../src/db/game';
import { ERR } from '../src/proto/gen/errors';
import { EV } from '../src/proto/gen/events';
import { make, setStrictEncode } from '../src/proto/codec';
import { encodePayload } from '../src/proto/kevent';
import type { KFieldUserInfo, KInventoryItemInfo } from '../src/proto/gen/types';
import { nowSec } from '../src/util/time';

const gd = GameData.load(defaultGameDataDir());

describe('gamedata (06 §2.4, data/gamedata)', () => {
  test('table sizes and smoke values', () => {
    expect(gd.exp.size).toBe(80);
    expect(gd.stat.size).toBe(52);
    expect(gd.unitTemplets.size).toBe(55);
    expect(gd.skills.size).toBe(544);
    expect(gd.fields.size).toBe(21);
    expect(gd.battleFields.size).toBe(27);
    expect(gd.checkLevelUp(1, 0)).toBe(1);
    expect(gd.checkLevelUp(1, 600)).toBe(2);
    expect(gd.unitStat(1, 1)).toEqual({ hp: 11250, atkP: 360, atkM: 296, defP: 80, defM: 66 });
    expect(gd.initSkillPoint(10)).toBe(37);
    expect(gd.spiritMax).toBe(4800);
    expect(gd.defaultMapID).toBe(20000);
  });
  test('default skills [special active, active] for the 8 first jobs; Add has none in HK', () => {
    const want: Record<number, number[]> = { 1: [1001, 1205], 2: [2001, 2200], 3: [3001, 3202], 4: [4000, 4205], 5: [5001, 5205], 6: [6000, 6203], 7: [7001, 7204], 8: [8001, 8200] };
    for (const [c, ids] of Object.entries(want)) {
      expect(gd.unitClassDefaultSkills(Number(c))).toEqual(ids);
      expect(ids.map(i => gd.skills.get(i)!.type)).toEqual([7, 6]);
    }
    expect(gd.unitClassDefaultSkills(9)).toBeNull();
    expect(isInitNormalJob(9)).toBe(true);
    expect(isInitNormalJob(10)).toBe(false);
  });
  test('village requirements and boss field', () => {
    expect(gd.checkRequireData(20000, 1, new Set()).iOK).toBe(0);
    expect(gd.checkRequireData(20001, 1, new Set())).toEqual({ iOK: ERR.ERR_FIELD_05, limitLevel: 6, requireDungeon: 0 });
    expect(gd.checkRequireData(12345, 1, new Set()).iOK).toBe(ERR.ERR_FIELD_00);
    expect(gd.possibleEnterVillageMapID(1, new Set())).toBe(20000);
    expect(gd.isBossFieldID(40026)).toBe(true);
    expect(gd.battleFields.get(40001)!.returnVillage).toBe(20001);
  });
  test('nickname filter', () => {
    expect(gd.isValidNickName('Elsword')).toBe(true);
    expect(gd.isValidNickName('a b')).toBe(false);
    expect(gd.pvpNpcNames.size).toBeGreaterThan(0);
  });
});

describe('cp950 length (09 §12.1-1)', () => {
  test('ASCII 1 byte, Big5 CJK 2 bytes, others 1 byte', () => {
    expect(cp950ByteLength('abc')).toBe(3);
    expect(cp950ByteLength('艾索德')).toBe(6);
    expect(cp950ByteLength('a艾')).toBe(3);
    expect(cp950ByteLength('😀')).toBe(1);   // surrogate pair → one '?'
    expect(cp950ByteLength('가')).toBe(1);    // Hangul is not in cp950 → '?'
    expect(acpByteLength('艾', 'utf8')).toBe(3);
  });
});

describe('PvP rank (13 §4.5)', () => {
  test('ComputeNewPVPRank walks from E', () => {
    expect(computeNewPvpRank(PVPRANK.E, 0)).toBe(PVPRANK.E);
    expect(computeNewPvpRank(PVPRANK.E, 1000)).toBe(PVPRANK.B);
    expect(computeNewPvpRank(PVPRANK.E, 3000)).toBe(PVPRANK.SSS);
    expect(computeNewPvpRank(PVPRANK.E, 3301)).toBe(PVPRANK.NONE);
    expect(computeNewPvpRank(PVPRANK.ARRANGE, 1000)).toBe(PVPRANK.NONE);
    expect(pvpRankForClient(9, PVPRANK.B)).toBe(PVPRANK.ARRANGE);
    expect(pvpRankForClient(10, PVPRANK.B)).toBe(PVPRANK.B);
  });
});

describe('select-unit helpers', () => {
  test('unit type / char-ability type (Add classes → UT_NONE in HK)', () => {
    expect(unitTypeOf(1)).toBe(1);
    expect(unitTypeOf(122)).toBe(0);
    expect(unitTypeOf(9)).toBe(0);
    expect(unitTypeOf(121)).toBe(8);
    expect(charAbilType(1)).toBe(1);   // Elsword: WSP
    expect(charAbilType(8)).toBe(1);   // Elesis: WSP
    expect(charAbilType(6)).toBe(2);   // Chung: cannon balls
    expect(charAbilType(7)).toBe(3);   // Ara: force
    expect(charAbilType(2)).toBe(0);
    expect(charAbilType(9)).toBe(0);
  });
  test('CheckEnterTheVillage: GM always passes', () => {
    expect(canEnterVillage(gd, 2, 20005, 1, new Set()).iOK).toBe(0);
    expect(canEnterVillage(gd, 0, 20005, 1, new Set()).iOK).toBe(ERR.ERR_FIELD_05);
  });
});

describe('sector grid and field lists (09 §13.4–§13.5)', () => {
  test('sector ids and the adjacent cube', () => {
    expect(sectorId(1, 2, 3)).toBe(0x010203);
    expect(sectorId(-5, 300, 0)).toBe(0x00ff00);
    expect(adjacentSectors(sectorId(0, 0, 0), 2, 2, 1)).toEqual([sectorId(0, 0, 0), sectorId(0, 1, 0), sectorId(1, 0, 0), sectorId(1, 1, 0)]);
    expect(adjacentSectors(INVALID_SECTOR, 2, 2, 2)).toEqual([]);
  });

  const info = (uid: bigint, x = 0): KFieldUserInfo => make<KFieldUserInfo>('KFieldUserInfo', { m_iUnitUID: uid, m_wstrNickName: `u${uid}`, m_vPos: { x, y: 0, z: 0 } });

  test('join / sync / leave notifications, limit option', () => {
    const sent: { to: bigint[]; id: number; body: any }[] = [];
    const fm = new FieldManager(gd.fields.values(), (to, id, body) => sent.push({ to, id, body }));
    const fuid = fm.fieldUidOf(20000)!;
    const f = fm.byUid.get(fuid)!;
    const a = f.join(fuid, info(1n), 35, new Set(), new Set());
    expect(a.iOK).toBe(0);
    a.notify();
    expect(sent).toEqual([]); // alone
    const b = f.join(fuid, info(2n), 35, new Set(), new Set());
    b.notify();
    expect(sent.map(s => [s.to, s.id, s.body.m_vecNewUserList.map((x: any) => x.m_iUnitUID)])).toEqual([
      [[2n], EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT, [1n]],
      [[1n], EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT, [2n]],
    ]);
    sent.length = 0;
    f.sync(2n, { x: 1, y: 0, z: 0 }, [], true);
    expect(sent.map(s => [s.to, s.id])).toEqual([[[1n], EV.EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT]]);
    // the wrong field uid or an unknown user
    expect(f.join(fuid + 100n, info(3n), 35, new Set(), new Set()).iOK).toBe(ERR.ERR_FIELD_00);
    expect(f.leave(99n)).toBe(false);
    sent.length = 0;
    expect(f.leave(2n)).toBe(true);
    expect(sent.map(s => [s.to, s.body.m_vecDelUserList])).toEqual([[[1n], [2n]]]);
    // LimitOption 0 → sees nobody, but is still seen by others
    sent.length = 0;
    const c = f.join(fuid, info(4n), 0, new Set(), new Set());
    c.notify();
    expect(sent.map(s => s.to)).toEqual([[1n]]);
    // field packets encode in strict mode (no misspelled fields)
    setStrictEncode(true);
    try { for (const s of sent) encodePayload(s.id, s.body); } finally { setStrictEncode(false); }
  });

  test('field capacity (MakeUser)', () => {
    const fm = new FieldManager(gd.fields.values(), () => {}, 1);
    const fuid = fm.fieldUidOf(20000)!;
    const f = fm.byUid.get(fuid)!;
    expect(f.join(fuid, info(1n), 35, new Set(), new Set()).iOK).toBe(0);
    expect(f.join(fuid, info(2n), 35, new Set(), new Set()).iOK).toBe(ERR.ERR_FIELD_00);
    // CheckZombieUser: the same unit joining again replaces itself
    expect(f.join(fuid, info(1n), 35, new Set(), new Set()).iOK).toBe(0);
  });
});

describe('inventory (09 §13.2, Inventory.cpp)', () => {
  const item = (uid: bigint, cat: number, slot: number): KInventoryItemInfo => make<KInventoryItemInfo>('KInventoryItemInfo', { m_iItemUID: uid, m_cSlotCategory: cat, m_sSlotID: slot, m_kItemInfo: { m_iItemID: 1000 + Number(uid) } });
  test('slot sizes', () => {
    expect(baseSlotSize(ST.E_EQUIP)).toBe(21);
    expect(baseSlotSize(ST.BANK)).toBe(8);
    expect(baseSlotSize(ST.PET)).toBe(0);
    const inv = new Inventory();
    inv.init(new Map([[ST.EQUIP, 8]]), new Map());
    const m = inv.slotSizeMap();
    expect([...m.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(m.get(ST.EQUIP)).toBe(24);
  });
  test('placement: duplicates → (0,0), out of range → left out, (0,0) items skipped', () => {
    const inv = new Inventory();
    const db = new Map<bigint, KInventoryItemInfo>([
      [1n, item(1n, ST.EQUIP, 0)], [2n, item(2n, ST.EQUIP, 0)], [3n, item(3n, ST.EQUIP, 99)], [4n, item(4n, 0, 0)],
      [5n, item(5n, ST.E_EQUIP, 4)], [6n, item(6n, ST.BANK, 0)], [7n, item(7n, ST.QUEST, 2)],
    ]);
    const wrong = inv.init(new Map(), db);
    expect([...wrong.entries()]).toEqual([[2n, { category: 0, slotId: 0 }]]);
    expect([...inv.items.keys()].sort()).toEqual([1n, 5n, 6n, 7n]);
    expect([...inv.equippedMap().keys()]).toEqual([4]);
    expect(inv.equippedSimple()[0]).toMatchObject({ m_iItemUID: 5n, m_iItemID: 1005, m_cSlotCategory: ST.E_EQUIP, m_sSlotID: 4 });
    // GetSelectUnitInventoryInfo: non-empty categories except BANK and E_EQUIP, ascending
    expect(inv.selectUnitInventoryInfo().map(n => [n.m_iSlotCategory, [...n.m_mapItem.keys()]])).toEqual([[ST.EQUIP, [1n]], [ST.QUEST, [7n]]]);
  });
});

describe('DB stored procedures + selectUnit (13 §4–§5, 09 §13.3)', () => {
  let dir: string, db: GameDB, userUid = 77;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'els-db-')); db = new GameDB(join(dir, 'game.db')); db.gup_get_user_info(userUid, 'u77', 11); });
  afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  const create = (nick: string, cls = 1) => db.createUnit({ userUid, nick, unitClass: cls, perDay: 100, startSpirit: 4800, pvp: { rating: 1000, kfactor: 200, rank: 5 }, defaultSkills: gd.unitClassDefaultSkills(cls) ?? [], equipSlotA: gd.unitClassDefaultSkills(cls) ?? [] });
  const ctx = () => ({ game: db, gd, userUid, authLevel: 0, p2p: { ip: '', port: 0 }, guest: false, now: nowSec() });

  test('create / nickname rules', () => {
    const r = create('DbOne');
    expect(r.iOK).toBe(0);
    expect(create('dbone').iOK).toBe(-2);     // case-insensitive
    expect(db.gup_check_nickname('DBONE')).toBe(-1);
    expect(db.gup_delete_unit(userUid + 1, r.unitUid)).toBe(-1);
    expect(db.gup_delete_unit(userUid, r.unitUid)).toBe(0);
    expect(db.gup_check_nickname('DbOne')).toBe(-2);
    const again = create('DbOne');
    expect(again.iOK).toBe(-222);
    expect(again.enableDate).toBeGreaterThan(nowSec());
  });

  test('character count upsert', () => {
    const r = create('DbCount');
    expect(db.gup_get_Character_Count(r.unitUid)).toEqual([]);
    db.gup_update_Character_Count(r.unitUid, CGCT_SELECT_CHAR, 1);
    db.gup_update_Character_Count(r.unitUid, CGCT_SELECT_CHAR, 2);
    expect(db.gup_get_Character_Count(r.unitUid)).toEqual([{ log_type: CGCT_SELECT_CHAR, value: 2 }]);
  });

  test('selectUnit: first select flag, ownership, LastPos rules', () => {
    const r = create('DbSel', 4);
    const s1 = selectUnit(ctx(), BigInt(r.unitUid));
    expect(s1.iOK).toBe(0);
    if (!s1.unit) throw new Error('no unit');
    expect(s1.not5.m_bFirstSelect).toBe(true);
    expect(s1.not5.m_bCashShopOpen).toBe(true);
    expect(s1.not5.m_PacketHenirRewardCount.m_iNormal).toBe(3);
    expect(s1.unit.tradeBlock).toBe(true);   // HK: NewUnitTradeBlock 5 days
    expect(s1.not1.m_bIsNewUnitTradeBlock).toBe(true);
    expect(s1.not1.m_iNewUnitTradeBlockDay).toBe(5);
    expect(s1.not4.m_kGamePlayStatus.m_vecGamePlayStatus[0]).toMatchObject({ m_iMaxMP: 300, m_iCurMP: 300, m_iMaxHP: gd.unitStat(4, 1).hp, m_iCurHP: gd.unitStat(4, 1).hp });
    db.gup_update_Character_Count(r.unitUid, CGCT_SELECT_CHAR, 1);
    expect((selectUnit(ctx(), BigInt(r.unitUid)) as any).not5.m_bFirstSelect).toBe(false);
    expect(selectUnit({ ...ctx(), userUid: userUid + 1 }, BigInt(r.unitUid)).iOK).toBe(ERR.ERR_SELECT_UNIT_07);
    expect(selectUnit(ctx(), 0n).iOK).toBe(ERR.ERR_SELECT_UNIT_00);
    expect(selectUnit(ctx(), 999999n).iOK).toBe(ERR.ERR_SELECT_UNIT_00);

    const at = (map: number, line = 3, value = 9) => { db.updateLastPosition(r.unitUid, map, line, value); return selectUnit(ctx(), BigInt(r.unitUid)) as any; };
    // tutorial kept
    expect(at(2000).unit.lastPos).toMatchObject({ m_iMapID: 2000, m_ucLastTouchLineIndex: 3 });
    // battle field → RETURN_VILLAGE_ID; 40001 returns to 20001, which a level-1 unit cannot enter → possible village
    const bf = at(40000);
    expect(bf.unit.lastPos).toMatchObject({ m_iMapID: 20000, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
    expect(bf.lastPosChanged).toBe(true);
    expect(at(40001).unit.lastPos.m_iMapID).toBe(20000);
    // boss field → possible village with IgnoreLastTouch
    expect(at(40026).unit.lastPos.m_iMapID).toBe(20000);
    // village the unit cannot enter → possible village; enterable village kept with its touch line
    expect(at(20003).unit.lastPos.m_iMapID).toBe(20000);
    const ok = at(20000, 4, 11);
    expect(ok.unit.lastPos).toMatchObject({ m_iMapID: 20000, m_ucLastTouchLineIndex: 4, m_usLastPosValue: 11 });
    expect(ok.lastPosChanged).toBe(false);
    // anything else → 20000
    expect(at(30090).unit.lastPos.m_iMapID).toBe(20000);
  });
});
