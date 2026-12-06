/**
 * Milestone 1b end to end: create / check / change nickname / delete (09 §12), select unit + inventory
 * (09 §7.1, §13.1–§13.3), village field + TCP relay (09 §7.3, §13.4–§13.6), deselect (09 §11.3).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, TRConn, TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { makeMachineID } from '../src/util/strfilter';
import { GameData, defaultGameDataDir } from '../src/data/gamedata';

const MID = makeMachineID(Uint8Array.from([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4]));
const HOST = '127.0.0.1';
const gd = GameData.load(defaultGameDataDir());
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(() => srv?.cleanup());

const login = (id: string) => loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
const unitsOf = (r: any): any[] => (r.characterList.m_mapServerGroupUnitInfo as Map<number, any[]>).get(0) ?? [];

describe('create unit (09 §12.1–§12.2)', () => {
  test('success: level / Now-Next EXP / StatTable added, character list recomputed', async () => {
    const r = await login('cu_ok');
    const ack = await createUnit(r.gs, 'Elsword01', 1);
    expect(ack.m_iOK).toBe(ERR.NET_OK);
    const ui = ack.m_kUnitInfo;
    expect(ui.m_nUnitUID).toBeGreaterThan(0n);
    expect(ui.m_wstrNickName).toBe('Elsword01');
    expect(ui.m_cUnitClass).toBe(1);
    expect(ui.m_ucLevel).toBe(1);
    const st = gd.unitStat(1, 1);
    expect(ui.m_kStat).toEqual({ m_iBaseHP: st.hp, m_iAtkPhysic: st.atkP, m_iAtkMagic: st.atkM, m_iDefPhysic: st.defP, m_iDefMagic: st.defM });
    expect(ui.m_nNowBaseLevelEXP).toBe(gd.requireTotalExp(1));
    expect(ui.m_nNextBaseLevelEXP).toBe(gd.requireTotalExp(2));
    expect(ui.m_cRank).toBe(1); // PVPRANK_RANK_ARRANGE while official matches < 10
    expect(ui.m_iRating).toBe(1000);
    expect(ui.m_fKFactor).toBe(200);
    expect(ui.m_iSpirit).toBe(4800);
    expect(ui.m_iPcBangType).toBe(-1);
    expect(ack.m_vecSkillSlot).toEqual([]);
    expect(ack.m_wstrEnableDate).toBe('2000-01-01 00:00:00');

    r.gs.send(EV.EGS_CHARACTER_LIST_REQ);
    const cl = (await r.gs.wait(EV.EGS_CHARACTER_LIST_ACK)).body;
    await r.gs.wait(EV.EGS_SECOND_SECURITY_INFO_NOT);
    const mu = (await r.gs.wait(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK)).body;
    const list = cl.m_mapServerGroupUnitInfo.get(0);
    expect(list.length).toBe(1);
    expect(list[0].m_kStat).toEqual(ui.m_kStat);
    expect(list[0].m_ucLevel).toBe(1);
    expect(list[0].m_iOwnerUserUID).toBe(r.userUid);
    expect(list[0].m_kLastPos.m_iMapID).toBe(20000);
    expect(mu.m_vecUnitInfo[0].m_kStat).toEqual(ui.m_kStat);
    r.gs.close();
  });

  test('validation order and error codes', async () => {
    const r = await login('cu_err');
    expect((await createUnit(r.gs, 'Nobody', 99)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_03);   // no templet
    expect((await createUnit(r.gs, 'Nobody', 10)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_11);   // not a first job
    expect((await createUnit(r.gs, 'abcdefghijklm', 1)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_04); // 13 bytes
    expect((await createUnit(r.gs, '', 1)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_04);
    expect((await createUnit(r.gs, '艾索德艾索德艾', 1)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_04); // 7 × 2 bytes in cp950
    expect((await createUnit(r.gs, 'a b', 1)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_08);       // filter (space)
    expect((await createUnit(r.gs, 'Group1', 1, 1)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_03); // §12.0 (U1)
    expect((await createUnit(r.gs, '艾索德艾索德', 1)).m_iOK).toBe(ERR.NET_OK);           // 12 bytes
    expect((await createUnit(r.gs, '艾索德艾索德', 2)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_01); // name in use
    r.gs.close();
  });

  test('daily limit (gup_create_unit -23 → ERR_CREATE_UNIT_09) and the today count', async () => {
    const r = await login('cu_day');
    for (let i = 0; i < 4; i++) expect((await createUnit(r.gs, `Day${i}`, 1 + i)).m_iOK).toBe(ERR.NET_OK);
    expect((await createUnit(r.gs, 'Day4', 5)).m_iOK).toBe(ERR.ERR_CREATE_UNIT_09);
    r.gs.send(EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ);
    const tc = (await r.gs.wait(EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_ACK)).body;
    expect(tc.m_mapCreateCharCountToday.get(0)).toBe(4);
    r.gs.close();
  });

  test('wrong state: CREATE before SERVER_SELECT → ERR_WRONG_STATE_00', async () => {
    const c = new TestConn(); await c.connect(HOST, srv.gsPort);
    c.send(EV.EGS_CREATE_NEW_UNIT_REQ, { m_wstrNickName: 'x', m_iClass: 1, m_iServerGroup: 0 });
    expect((await c.wait(EV.EGS_CREATE_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    c.close();
  });
});

describe('nickname check / change, delete (09 §12.3–§12.6)', () => {
  test('check nickname, delete, 14-day rule, ownership', async () => {
    const a = await login('nk_a');
    const b = await login('nk_b');
    const ua = await createUnit(a.gs, 'NickA', 3);
    expect(ua.m_iOK).toBe(0);

    const check = async (nick: string, group = 0) => {
      a.gs.send(EV.EGS_ENTRY_POINT_CHECK_NICK_NAME_REQ, { m_iServerGroup: group, m_wstrNickName: nick });
      return (await a.gs.wait(EV.EGS_ENTRY_POINT_CHECK_NICK_NAME_ACK)).body;
    };
    expect(await check('FreeName')).toEqual({ m_iOK: 0, m_iUnitUID: 0n, m_wstrNickName: 'FreeName' });
    expect((await check('NickA')).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_02);
    expect((await check('nicka')).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_02); // case-insensitive (13 §8.3)
    expect((await check('abcdefghijklm')).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_06);
    expect((await check('a b')).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_05);
    expect((await check('Grp', 1)).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_04);

    // b cannot delete a's unit; nothing about the unit is echoed
    b.gs.send(EV.EGS_ENTRY_POINT_DELETE_UNIT_REQ, { m_iUnitUID: ua.m_kUnitInfo.m_nUnitUID, m_iUserUID: 0n, m_iServerGroup: 0 });
    const bad = (await b.gs.wait(EV.EGS_DELETE_UNIT_ACK)).body;
    expect(bad.m_iOK).toBe(ERR.ERR_DELETE_UNIT_00);
    expect(bad.m_wstrNickName).toBe('');
    b.gs.send(EV.EGS_ENTRY_POINT_DELETE_UNIT_REQ, { m_iUnitUID: 999999n, m_iUserUID: 0n, m_iServerGroup: 0 });
    expect((await b.gs.wait(EV.EGS_DELETE_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_SELECT_UNIT_00);

    a.gs.send(EV.EGS_ENTRY_POINT_DELETE_UNIT_REQ, { m_iUnitUID: ua.m_kUnitInfo.m_nUnitUID, m_iUserUID: 0n, m_iServerGroup: 0 });
    const del = (await a.gs.wait(EV.EGS_DELETE_UNIT_ACK)).body;
    expect(del).toMatchObject({ m_iOK: 0, m_iUnitUID: ua.m_kUnitInfo.m_nUnitUID, m_wstrNickName: 'NickA', m_ucLevel: 1, m_cUnitClass: 3 });

    expect((await check('NickA')).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_03); // deleted < 14 days
    const again = await createUnit(b.gs, 'NickA', 1);
    expect(again.m_iOK).toBe(ERR.ERR_CREATE_UNIT_06);
    expect(again.m_wstrEnableDate).not.toBe('2000-01-01 00:00:00');
    a.gs.close(); b.gs.close();
  });

  test('change nickname: check-only and restore rules', async () => {
    const r = await login('nk_c');
    const u = await createUnit(r.gs, 'NickC', 2);
    const change = async (nick: string, checkOnly: boolean, unitUid = u.m_kUnitInfo.m_nUnitUID) => {
      r.gs.send(EV.EGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ, { m_iServerGroup: 0, m_iUnitUID: unitUid, m_wstrNickName: nick, m_bCheckOnly: checkOnly });
      return (await r.gs.wait(EV.EGS_CHANGE_NICK_NAME_ACK)).body;
    };
    expect(await change('NewNick', true)).toEqual({ m_iOK: 0, m_iUnitUID: u.m_kUnitInfo.m_nUnitUID, m_wstrNickName: 'NewNick', m_bCheckOnly: true });
    expect((await change('NickC', true)).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_02);
    // only units named __DELETED__ can be renamed (gup_restore_nickname -2 → _01)
    expect((await change('NewNick', false)).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_01);
    expect((await change('NewNick', false, 999999n)).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_00);
    expect((await change('abcdefghijklm', true)).m_iOK).toBe(ERR.ERR_RESTORE_NICK_NAME_06);
    r.gs.close();
  });
});

describe('select unit → village → TCP relay (09 §7, §13)', () => {
  test('select errors keep SERVER_SELECT and send only the ACK (U1)', async () => {
    const a = await login('sel_a');
    const b = await login('sel_b');
    const ub = await createUnit(b.gs, 'SelB', 4);
    a.gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: 424242n });
    expect((await a.gs.wait(EV.EGS_SELECT_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_SELECT_UNIT_00);
    a.gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: ub.m_kUnitInfo.m_nUnitUID });
    expect((await a.gs.wait(EV.EGS_SELECT_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_SELECT_UNIT_07);
    expect(a.gs.log.some(r => r.id === EV.EGS_SELECT_UNIT_1_NOT)).toBe(false);
    // still SERVER_SELECT: creating works
    expect((await createUnit(a.gs, 'SelA', 1)).m_iOK).toBe(0);
    a.gs.close(); b.gs.close();
  });

  test('unit with no templet: character list fails with CREATE_UNIT_03 twice, select → SELECT_UNIT_01 only', async () => {
    const r = await login('no_tpl');
    const u = (await createUnit(r.gs, 'NoTpl', 1)).m_kUnitInfo;
    srv.game.db.query('UPDATE GUnit SET unit_class = 99 WHERE unit_uid = ?').run(Number(u.m_nUnitUID));
    const n = r.gs.log.length;
    r.gs.send(EV.EGS_CHARACTER_LIST_REQ);
    expect((await r.gs.wait(EV.EGS_CHARACTER_LIST_ACK)).body.m_iOK).toBe(ERR.ERR_CREATE_UNIT_03);
    expect((await r.gs.wait(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK)).body.m_iOK).toBe(ERR.ERR_CREATE_UNIT_03);
    await Bun.sleep(50);
    expect(r.gs.log.slice(n).map(p => p.id)).toEqual([EV.EGS_CHARACTER_LIST_ACK, EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK]);
    const m = r.gs.log.length;
    r.gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: u.m_nUnitUID });
    expect((await r.gs.wait(EV.EGS_SELECT_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_SELECT_UNIT_01);
    await Bun.sleep(50);
    expect(r.gs.log.slice(m).map(p => p.id)).toEqual([EV.EGS_SELECT_UNIT_ACK]);
    // still SERVER_SELECT
    srv.game.db.query('UPDATE GUnit SET unit_class = 1 WHERE unit_uid = ?').run(Number(u.m_nUnitUID));
    const e = await selectAndEnterVillage(r.gs, HOST, srv.trPort, u.m_nUnitUID);
    expect(e.ack.m_iOK).toBe(0);
    e.tr.close(); r.gs.close();
  });

  test('full flow with two players: packets, sector lists, sync, leave, deselect', async () => {
    const a = await login('vil_a');
    const b = await login('vil_b');
    const ua = (await createUnit(a.gs, 'VilA', 1)).m_kUnitInfo;
    const ub = (await createUnit(b.gs, 'VilB', 2)).m_kUnitInfo;
    // items for a: one in ST_EQUIP slot 0, a second one in the same slot (→ moved to (0,0) and written back),
    // one equipped weapon in ST_E_EQUIP slot 3
    const ins = srv.game.db.query('INSERT INTO GItem (unit_uid, item_id, usage_type, quantity, endurance, enchant, sock0, sock1, slot_category, slot_id) VALUES (?, ?, 1, 1, 10000, ?, ?, 0, ?, ?)');
    const aUid = Number(ua.m_nUnitUID);
    const itBag = BigInt(ins.run(aUid, 128001, 0, 0, 1, 0).lastInsertRowid);
    const itDup = BigInt(ins.run(aUid, 128002, 0, 0, 1, 0).lastInsertRowid);
    const itEq = BigInt(ins.run(aUid, 128003, 5, 77, 9, 3).lastInsertRowid);

    const ea = await selectAndEnterVillage(a.gs, HOST, srv.trPort, ua.m_nUnitUID);
    // 1_NOT
    const ui = ea.n1.m_kUnitInfo;
    expect(ui.m_nUnitUID).toBe(ua.m_nUnitUID);
    expect(ui.m_ucLevel).toBe(1);
    expect(ui.m_kStat).toEqual(ua.m_kStat);
    expect(ui.m_kLastPos.m_iMapID).toBe(20000);
    expect(ui.m_iSpiritMax).toBe(gd.spiritMax);
    expect(ui.m_UnitSkillData.m_nActiveSkillPagesNumber).toBe(1);
    expect(ui.m_UnitSkillData.m_nTheNumberOfSkillPagesAvailable).toBe(1);
    // slot A = [special active, active, 0, 0] (99: creation decision), levels from the learned skills
    expect(ui.m_UnitSkillData.m_aEquippedSkill.map((s: any) => s.m_iSkillID)).toEqual([1001, 1205, 0, 0]);
    expect(ui.m_UnitSkillData.m_aEquippedSkill.map((s: any) => s.m_cSkillLevel)).toEqual([1, 1, 0, 0]);
    expect(ea.n1.m_vecUserSkillPageData.length).toBe(1);
    expect(ea.n1.m_vecUserSkillPageData[0].m_usSkillPoint).toBe(gd.initSkillPoint(1) - gd.usedSkillPoints([{ id: 1001, level: 1, cs: 0 }, { id: 1205, level: 1, cs: 0 }], 0).sp);
    expect(ea.n1.m_wstrUnitCreateDate).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(ea.n1.m_mapInventorySlotSize.get(9)).toBe(21); // ST_E_EQUIP
    // the tutorial quest 13 inserted by gup_create_unit (doc 15 §2.2), its only sub quest already done
    expect(ea.n2.m_vecQuest.map((q: any) => [q.m_iID, q.m_vecSubQuestInstance.map((x: any) => [x.m_iID, x.m_bIsSuccess])])).toEqual([[13, [[13, true]]]]);
    expect(ea.n3.m_vecMission).toEqual([]);
    expect(ea.n4.m_kGamePlayStatus.m_vecGamePlayStatus[0].m_iMaxHP).toBe(ua.m_kStat.m_iBaseHP);
    expect(ea.world.m_bActive).toBe(false);
    // equipped item: 1_NOT m_mapItem (by ItemUID) and KUnitInfo.m_mapEquippedItem (by slot), sockets trimmed
    expect([...ea.n1.m_mapItem.keys()]).toEqual([itEq]);
    expect(ui.m_mapEquippedItem.get(3).m_iItemUID).toBe(itEq);
    expect(ui.m_mapEquippedItem.get(3).m_kItemInfo).toMatchObject({ m_iItemID: 128003, m_cEnchantLevel: 5, m_vecItemSocket: [77] });
    // duplicate slot → DBE_UPDATE_INVENTORY_ITEM_POS_NOT (0, 0)
    expect(srv.game.db.query('SELECT slot_category AS c, slot_id AS s FROM GItem WHERE item_uid = ?').get(Number(itDup))).toEqual({ c: 0, s: 0 });
    // inventory: one NOT per non-empty category (not BANK / E_EQUIP), then the ACK
    expect(ea.inv.map((n: any) => n.m_iSlotCategory)).toEqual([1]);
    expect([...ea.inv[0].m_mapItem.keys()]).toEqual([itBag]);
    expect(ea.invOrder[ea.invOrder.length - 1]).toBe(EV.EGS_GET_MY_INVENTORY_ACK);
    expect(ea.invAck.m_iOK).toBe(0);
    expect(ea.stateChange).toEqual({ m_iOK: 0, m_iLimitLevel: 0, m_iRequireDungeonID: 0 });
    expect(ea.loadingComplete.m_iOK).toBe(0);
    // packet order of the select (09 §13.8): WORLD, GLOBAL, 1..5_NOT, ACK
    const order = a.gs.log.map(r => r.id).filter(id => [EV.EGS_WORLD_MISSION_UPDATE_NOT, EV.EGS_GLOBAL_MISSION_UPDATE_NOT, EV.EGS_SELECT_UNIT_1_NOT,
      EV.EGS_SELECT_UNIT_2_NOT, EV.EGS_SELECT_UNIT_3_NOT, EV.EGS_SELECT_UNIT_4_NOT, EV.EGS_SELECT_UNIT_5_NOT, EV.EGS_SELECT_UNIT_ACK].includes(id));
    expect(order).toEqual([783, 1289, 42, 43, 44, 45, 46, 41]);

    // second player at the same place → both get the other in CHANGE_USER_LIST_IN_SECTOR_NOT via the relay
    const eb = await selectAndEnterVillage(b.gs, HOST, srv.trPort, ub.m_nUnitUID);
    const nb = (await eb.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT)).body;
    expect(nb.m_vecNewUserList.map((x: any) => x.m_iUnitUID)).toEqual([ua.m_nUnitUID]);
    expect(nb.m_vecNewUserList[0].m_wstrNickName).toBe('VilA');
    const na = (await ea.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT)).body;
    expect(na.m_vecNewUserList.map((x: any) => x.m_iUnitUID)).toEqual([ub.m_nUnitUID]);
    expect(na.m_vecNewUserList[0].m_cUnitClass).toBe(2);
    // a's equipment is visible to b (GetFieldUserInfo → KInventoryItemSimpleInfo)
    expect(nb.m_vecNewUserList[0].m_vecEquippedItem).toEqual([{ m_iItemUID: itEq, m_iItemID: 128003, m_cSlotCategory: 9, m_sSlotID: 3, m_EnchantLevel: 5,
      m_kAttribEnchantInfo: { m_cAttribEnchant0: 0, m_cAttribEnchant1: 0, m_cAttribEnchant2: 0 } }]);

    // sync (1.5 s gap since the connection) → broadcast to the other
    await Bun.sleep(1600);
    b.gs.send(EV.EGS_FIELD_UNIT_SYNC_DATA_NOT, { m_vPos: { x: 10, y: 0, z: 0 }, m_vecFieldFrame: [{ m_StateID: 3, m_FrameCount: 7 }], m_bIsRight: true, m_ucLastTouchLineIndex: 2, m_usLastPosValue: 5 });
    const bc = (await ea.tr.wait(EV.EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT)).body;
    expect(bc).toEqual({ m_UnitUID: ub.m_nUnitUID, m_vPos: { x: 10, y: 0, z: 0 }, m_vecFieldFrame: [{ m_StateID: 3, m_FrameCount: 7 }], m_bIsRight: true });

    // option update: invalid LimitOption → 35, ACK OK (U2-3)
    a.gs.send(EV.EGS_OPTION_UPDATE_REQ, { m_kFieldOption: { m_sLimitOption: 999 } });
    expect((await a.gs.wait(EV.EGS_OPTION_UPDATE_ACK)).body.m_iOK).toBe(0);

    // b leaves the field (no ACK) → a gets the delete list
    b.gs.send(EV.EGS_LEAVE_FIELD_NOT);
    const dl = (await ea.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT)).body;
    expect(dl.m_vecDelUserList).toEqual([ub.m_nUnitUID]);

    // b back to the server select: deselect closes the relay, then select works again from SERVER_SELECT
    b.gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ);
    expect((await b.gs.wait(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK)).body.m_iOK).toBe(0);
    await eb.tr.waitClosed();
    b.gs.send(EV.EGS_CHARACTER_LIST_REQ);
    const cl = (await b.gs.wait(EV.EGS_CHARACTER_LIST_ACK)).body;
    expect(cl.m_mapServerGroupUnitInfo.get(0)[0].m_kLastPos).toMatchObject({ m_iMapID: 20000, m_ucLastTouchLineIndex: 2, m_usLastPosValue: 5 });

    // the character list shows a's equipment
    a.gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ);
    await a.gs.wait(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK);
    await ea.tr.waitClosed();
    a.gs.send(EV.EGS_CHARACTER_LIST_REQ);
    const cla = (await a.gs.wait(EV.EGS_CHARACTER_LIST_ACK)).body;
    expect([...cla.m_mapServerGroupUnitInfo.get(0)[0].m_mapEquippedItem.keys()]).toEqual([3]);

    // re-select a and disconnect without deselecting → OnDestroy removes the field entry and the relay
    await a.gs.wait(EV.EGS_SECOND_SECURITY_INFO_NOT);
    await a.gs.wait(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK);
    const ea2 = await selectAndEnterVillage(a.gs, HOST, srv.trPort, ua.m_nUnitUID);
    expect(ea2.loadingComplete.m_iOK).toBe(0);
    a.gs.close();
    await ea2.tr.waitClosed();
    expect(srv.gs.fields.byMap.get(20000)!.users.has(ua.m_nUnitUID)).toBe(false);
    a.gs.close();
    b.gs.close();
  });

  test('CLIENT_QUIT in the village: the others get the delete list, LastPos written, TR closed', async () => {
    const a = await login('cq_a');
    const b = await login('cq_b');
    const ua = (await createUnit(a.gs, 'CqA', 3)).m_kUnitInfo;
    const ub = (await createUnit(b.gs, 'CqB', 5)).m_kUnitInfo;
    const ea = await selectAndEnterVillage(a.gs, HOST, srv.trPort, ua.m_nUnitUID);
    const eb = await selectAndEnterVillage(b.gs, HOST, srv.trPort, ub.m_nUnitUID);
    // b entered after a: a learns about b through TR
    const seen = await ea.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT);
    expect(seen.body.m_vecNewUserList.map((x: any) => x.m_iUnitUID)).toEqual([ub.m_nUnitUID]);
    const seenB = await eb.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT);
    expect(seenB.body.m_vecNewUserList.map((x: any) => x.m_iUnitUID)).toEqual([ua.m_nUnitUID]);
    await Bun.sleep(1600);
    a.gs.send(EV.EGS_FIELD_UNIT_SYNC_DATA_NOT, { m_vPos: { x: 3, y: 0, z: 0 }, m_vecFieldFrame: [], m_bIsRight: false, m_ucLastTouchLineIndex: 4, m_usLastPosValue: 9 });
    await eb.tr.wait(EV.EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT);
    a.gs.send(EV.EGS_CLIENT_QUIT_REQ, { m_iReason: 0 });
    expect((await a.gs.wait(EV.EGS_CLIENT_QUIT_ACK)).raw.length).toBe(0);
    await a.gs.waitClosed();
    await ea.tr.waitClosed();
    const del = await eb.tr.wait(EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT);
    expect(del.body).toEqual({ m_vecNewUserList: [], m_vecDelUserList: [ua.m_nUnitUID] });
    const f = srv.gs.fields.byMap.get(20000)!;
    expect(f.users.has(ua.m_nUnitUID)).toBe(false);
    expect(f.users.has(ub.m_nUnitUID)).toBe(true);
    expect(srv.game.db.query('SELECT map_id AS m, last_touch_line AS l, last_pos_value AS v FROM GUnit WHERE unit_uid = ?').get(Number(ua.m_nUnitUID))).toEqual({ m: 20000, l: 4, v: 9 });
    eb.tr.close(); b.gs.close();
  });

  test('field handlers: state filters and errors', async () => {
    const r = await login('fld_err');
    // before a unit is selected
    r.gs.send(EV.EGS_FIELD_LOADING_COMPLETE_REQ, { m_vPos: { x: 0, y: 0, z: 0 }, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
    expect((await r.gs.wait(EV.EGS_FIELD_LOADING_COMPLETE_ACK)).body.m_iOK).toBe(ERR.ERR_FIELD_00);
    r.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: 12345, m_bUseWarpItem: false });
    const bad = gd.checkRequireData(12345, 0, new Set());
    expect(bad.iOK).not.toBe(0);
    expect((await r.gs.wait(EV.EGS_STATE_CHANGE_FIELD_ACK)).body.m_iOK).toBe(bad.iOK);
    const mark = r.gs.log.length;
    r.gs.send(EV.EGS_GET_MY_INVENTORY_REQ); // VERIFY_STATE(FIELD_MAP): log only, no reply
    const u = (await createUnit(r.gs, 'FldErr', 5)).m_kUnitInfo;
    expect(r.gs.log.slice(mark).some(x => x.id === EV.EGS_GET_MY_INVENTORY_ACK)).toBe(false);
    const e = await selectAndEnterVillage(r.gs, HOST, srv.trPort, u.m_nUnitUID);
    // loading complete again while in the field → ERR_FIELD_00
    r.gs.send(EV.EGS_FIELD_LOADING_COMPLETE_REQ, { m_vPos: { x: 0, y: 0, z: 0 }, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
    expect((await r.gs.wait(EV.EGS_FIELD_LOADING_COMPLETE_ACK)).body.m_iOK).toBe(ERR.ERR_FIELD_00);
    // select again from FIELD_MAP → wrong state
    r.gs.send(EV.EGS_SELECT_UNIT_REQ, { m_iUnitUID: u.m_nUnitUID });
    expect((await r.gs.wait(EV.EGS_SELECT_UNIT_ACK)).body.m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    // moving to another village the unit cannot enter yet → limit level / dungeon in the ACK
    const locked = [...gd.fields.keys()].find(m => gd.checkRequireData(m, 1, new Set()).iOK !== 0);
    if (locked !== undefined) {
      r.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: locked, m_bUseWarpItem: false });
      const sc = (await r.gs.wait(EV.EGS_STATE_CHANGE_FIELD_ACK)).body;
      const want = gd.checkRequireData(locked, 1, new Set());
      expect(sc).toEqual({ m_iOK: want.iOK, m_iLimitLevel: want.limitLevel, m_iRequireDungeonID: want.requireDungeon });
    }
    // state change inside the village (leave + re-verify) → OK, then loading complete joins again
    r.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: 20000, m_bUseWarpItem: false });
    expect((await r.gs.wait(EV.EGS_STATE_CHANGE_FIELD_ACK)).body.m_iOK).toBe(0);
    r.gs.send(EV.EGS_FIELD_LOADING_COMPLETE_REQ, { m_vPos: { x: 0, y: 0, z: 0 }, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
    expect((await r.gs.wait(EV.EGS_FIELD_LOADING_COMPLETE_ACK)).body.m_iOK).toBe(0);
    e.tr.close();
    r.gs.close();
  });

  test('TR registration rules (U2-1/U2-2) and disconnect for server select', async () => {
    const r = await login('tr_rules');
    const u = (await createUnit(r.gs, 'TrRule', 6)).m_kUnitInfo;
    // not selected yet → rejected
    const t0 = new TRConn(); await t0.connect(HOST, srv.trPort);
    t0.heartbeat();
    t0.regUid(u.m_nUnitUID);
    await t0.waitClosed();
    const e = await selectAndEnterVillage(r.gs, HOST, srv.trPort, u.m_nUnitUID);
    // a second registration for the same unit replaces the first
    const t2 = new TRConn(); await t2.connect(HOST, srv.trPort);
    t2.regUid(u.m_nUnitUID);
    await e.tr.waitClosed();
    expect(t2.closed).toBe(false);
    // other client events are dropped, the connection stays
    t2.send(EV.EGS_FIELD_UNIT_SYNC_DATA_NOT, { m_vPos: { x: 0, y: 0, z: 0 }, m_vecFieldFrame: [], m_bIsRight: false, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0 });
    await Bun.sleep(100);
    expect(t2.closed).toBe(false);
    // EGS_DISCONNECT_FOR_SERVER_SELECT: deselect, ACK, connection closed, login entry released
    r.gs.send(EV.EGS_DISCONNECT_FOR_SERVER_SELECT_REQ);
    const dack = await r.gs.wait(EV.EGS_DISCONNECT_FOR_SERVER_SELECT_ACK);
    expect(dack.raw.length).toBe(0); // KEvent with no payload (EVENT_PAYLOAD[576] = null)
    await r.gs.waitClosed();
    await t2.waitClosed();
    // logging in again works (not "already logged in")
    const again = await login('tr_rules');
    expect(unitsOf(again).length).toBe(1);
    again.gs.close();
  });

  test('TR framing: length < 3 or > 512 drops the connection, 512 is accepted, ETR_UNIT_DISCONNECT closes', async () => {
    const lenFrame = (n: number) => { const b = Buffer.alloc(n); b.writeUInt16LE(n, 0); return b; };
    const t1 = new TRConn(); await t1.connect(HOST, srv.trPort);
    t1.sendRaw(Uint8Array.of(2, 0));
    await t1.waitClosed();
    const t2 = new TRConn(); await t2.connect(HOST, srv.trPort);
    const big = Buffer.alloc(2); big.writeUInt16LE(513, 0);
    t2.sendRaw(big); // rejected on the header alone
    await t2.waitClosed();
    const t3 = new TRConn(); await t3.connect(HOST, srv.trPort);
    t3.sendRaw(lenFrame(512)); // undecodable but within the cap → dropped, connection kept
    t3.heartbeat();
    await Bun.sleep(100);
    expect(t3.closed).toBe(false);
    t3.send(EV.ETR_UNIT_DISCONNECT);
    await t3.waitClosed();
  });

  test('new-unit trade block: 1_NOT carries KGameSysVal, release message once the 5 days pass (CheckTradeBlockUnit)', async () => {
    expect(gd.sysVal.newUnitTradeBlock).toBe(true);
    expect(gd.sysVal.newUnitTradeBlockDay).toBe(5);
    const r = await login('tb_rel');
    const fresh = (await createUnit(r.gs, 'TbFresh', 1)).m_kUnitInfo;
    const old = (await createUnit(r.gs, 'TbOld', 1)).m_kUnitInfo;
    // TbOld was created 5 days minus 1 second ago → blocked now, released in about 1 s
    srv.game.db.query('UPDATE GUnit SET reg_date = ? WHERE unit_uid = ?').run(Math.floor(Date.now() / 1000) - 5 * 86400 + 1, Number(old.m_nUnitUID));
    const e = await selectAndEnterVillage(r.gs, HOST, srv.trPort, old.m_nUnitUID);
    expect(e.n1.m_bIsNewUnitTradeBlock).toBe(true);
    expect(e.n1.m_iNewUnitTradeBlockDay).toBe(5);
    expect(e.n1.m_iNewUnitTradeBlockUnitClass).toBe(0);
    const msg = (await r.gs.wait(EV.EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT, 4000)).body;
    expect(msg).toEqual({ m_wstrNewCharTBMsg: 'TbOld;' });
    // a fresh unit is blocked for 5 days: no message; the timer dies with the deselect
    r.gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ);
    await r.gs.wait(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK);
    e.tr.close();
    const n = r.gs.log.length;
    await selectAndEnterVillage(r.gs, HOST, srv.trPort, fresh.m_nUnitUID);
    await Bun.sleep(300);
    expect(r.gs.log.slice(n).some((p: any) => p.id === EV.EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT)).toBe(false);
    r.gs.close();
  });

  test('deselect before the release time: no message after returning to server select', async () => {
    const r = await login('tb_desel');
    const u = (await createUnit(r.gs, 'TbDesel', 1)).m_kUnitInfo;
    srv.game.db.query('UPDATE GUnit SET reg_date = ? WHERE unit_uid = ?').run(Math.floor(Date.now() / 1000) - 5 * 86400 + 1, Number(u.m_nUnitUID));
    const e = await selectAndEnterVillage(r.gs, HOST, srv.trPort, u.m_nUnitUID);
    r.gs.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ);
    await r.gs.wait(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK);
    e.tr.close();
    const n = r.gs.log.length;
    await Bun.sleep(1600);
    expect(r.gs.log.slice(n).some((p: any) => p.id === EV.EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT)).toBe(false);
    r.gs.close();
  });
});
