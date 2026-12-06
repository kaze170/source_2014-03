/**
 * Milestone 4 end to end (doc 16): two clients — invite by nickname, join, field party UID, ready, party start through
 * EGS_QUICK_START_DUNGEON_GAME_REQ (check → opinion → start count), one room for both, party EXP on NPC deaths,
 * the two-member result; invite errors; leave / close. The GS rand() is fixed to 0 (U13).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, createUnit, selectAndEnterVillage, type TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KEGS_NPC_UNIT_DIE_REQ, KDungeonPlayResultInfo } from '../src/proto/gen/types';
import { makeMachineID } from '../src/util/strfilter';
import { TN } from '../src/game/room';
import { RR } from '../src/game/party';

const MID = makeMachineID(Uint8Array.from([3, 5, 7, 9, 11, 13, 15, 3, 5, 7, 9, 11, 13, 15]));
const HOST = '127.0.0.1';
const DUNGEON = 30000;
const RNG0 = { rand: () => 0, roulette: () => 0 };
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); (srv.gs as any).rng = RNG0; });
afterAll(() => srv?.cleanup());

const gsUser = (uid: bigint) => [...(srv.gs as any).users].find((u: any) => u.charUid === uid);
const body = async (gs: TestConn, id: number, ms = 5000) => (await gs.wait(id, ms)).body;

async function villageUnit(id: string, nick: string) {
  const r = await loginToCharacterList(HOST, srv.channelPort, id, 'pw', MID);
  const c = await createUnit(r.gs, nick, 1);
  expect(c.m_iOK).toBe(0);
  const uid = c.m_kUnitInfo.m_nUnitUID as bigint;
  const v = await selectAndEnterVillage(r.gs, HOST, srv.trPort, uid);
  return { gs: r.gs, uid, v, nick };
}
type VU = Awaited<ReturnType<typeof villageUnit>>;

const createInfo = { m_cPartyType: 1, m_iDungeonID: DUNGEON, m_DifficultyLevel: 0, m_cGetItemType: 1, m_cDungeonMode: 0, m_bCheckLowLevel: false, m_cPVPGameType: 0 };
const invite = (from: VU, nick: string, receiver = 0n) =>
  from.gs.send(EV.EGS_INVITE_PARTY_REQ, { m_iReceiverUID: receiver, m_wstrNickName: nick, m_iServerGroupID: 0, m_kCreatePartyInfo: createInfo });

/** a invites b by nickname, b accepts */
async function makeParty(a: VU, b: VU) {
  invite(a, b.nick);
  const ack = await body(a.gs, EV.EGS_INVITE_PARTY_ACK);
  expect(ack).toMatchObject({ m_iOK: 0, m_iReceiverUID: b.uid });
  const inv = await body(b.gs, EV.EGS_INVITE_PARTY_NOT);
  expect(inv).toMatchObject({ m_iHostUnitUID: a.uid, m_wstrHostNickName: a.nick, m_cPartyType: 1 });
  b.gs.send(EV.EGS_INVITE_PARTY_REPLY_NOT, { m_iPartyUID: inv.m_iPartyUID, m_iHostUnitUID: a.uid, m_cReplyReason: RR.ACCEPT });
  const ja = await body(a.gs, EV.EGS_JOIN_PARTY_NOT);
  const jb = await body(b.gs, EV.EGS_JOIN_PARTY_NOT);
  return { partyUid: inv.m_iPartyUID as bigint, ja, jb };
}

const dieReq = (npcUid: number, by: bigint) => make<KEGS_NPC_UNIT_DIE_REQ>('KEGS_NPC_UNIT_DIE_REQ', {
  m_nDieNPCUID: npcUid, m_cNpcDieState: 1, m_uiAttUnit: by, m_iNpcMaxHP: 100, m_mapDamageByUser: new Map([[by, 100]]),
});

describe('party + party dungeon (doc 16)', () => {
  test('invite → join → ready → party start → one room → party EXP → two-member result', async () => {
    const a = await villageUnit('m4_host', 'Pa01');
    const b = await villageUnit('m4_mem', 'Pb01');
    const { partyUid, ja, jb } = await makeParty(a, b);
    expect(ja.m_iOK).toBe(0);
    expect(ja.m_vecPartyUserInfo.map((i: any) => [i.m_iUnitUID, i.m_bHost])).toEqual([[a.uid, true], [b.uid, false]].sort((x, y) => (x[0]! < y[0]! ? -1 : 1)));
    expect(jb.m_vecPartyInfo[0]).toMatchObject({ m_iPartyUID: partyUid, m_iDungeonID: DUNGEON, m_MaxSlot: 4, m_JoinSlot: 2 });
    expect(jb.m_vecCurPartyUnitUIDList.length).toBe(2);
    expect(gsUser(a.uid).partyUid).toBe(partyUid);
    expect(gsUser(b.uid).partyUid).toBe(partyUid);
    expect(gsUser(b.uid).candidatePartyUid).toBe(0n);
    // the field: UPDATE_PARTY_UID_NOT through the TCP relay
    const pu = await a.v.tr.wait(EV.EGS_UPDATE_PARTY_UID_NOT);
    expect(pu.body.m_iPartyUID).toBe(partyUid);

    // ready (member) → ACK + NOT to both
    b.gs.send(EV.EGS_PARTY_CHANGE_READY_REQ, { m_bReady: true });
    expect((await body(b.gs, EV.EGS_PARTY_CHANGE_READY_ACK)).m_iOK).toBe(0);
    expect(await body(a.gs, EV.EGS_PARTY_CHANGE_READY_NOT)).toEqual({ m_UnitUID: b.uid, m_bReady: true });
    // the member cannot start, the host can
    b.gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: DUNGEON, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
    expect((await body(b.gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK)).m_iOK).toBe(ERR.ERR_PARTY_26);
    a.gs.send(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, { m_iDungeonID: DUNGEON, m_DifficultyLevel: 0, m_cGetItemType: 0, m_cDungeonMode: 0 });
    expect((await body(a.gs, EV.EGS_QUICK_START_DUNGEON_GAME_ACK)).m_iOK).toBe(0);
    for (const x of [a, b]) expect(await body(x.gs, EV.EGS_PARTY_GAME_START_OPINION_CHECK_NOT)).toEqual({ m_iDungeonID: DUNGEON, m_cDifficultyLevel: 0, m_cDungeonMode: 0 });
    b.gs.send(EV.EGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT, { m_bAccept: true, m_iReason: 0 });
    // the start count for both, then EGS_PARTY_GAME_START_NOT with both slots
    for (const x of [a, b]) expect((await body(x.gs, EV.EGS_GAME_START_TIME_COUNT_NOT)).m_cSecondCount).toBe(3);
    const sa = await body(a.gs, EV.EGS_PARTY_GAME_START_NOT, 8000);
    const sb = await body(b.gs, EV.EGS_PARTY_GAME_START_NOT, 8000);
    expect(sa.m_RoomInfo.m_RoomUID).toBe(sb.m_RoomInfo.m_RoomUID);
    expect(sa.m_RoomInfo.m_iPartyUID).toBe(partyUid);
    expect(sa.m_RoomInfo.m_JoinSlot).toBe(2);
    expect(sa.m_vecSlot.filter((s: any) => s.m_kRoomUserInfo.m_nUnitUID !== 0n).map((s: any) => [s.m_kRoomUserInfo.m_nUnitUID, s.m_bHost])).toEqual([[a.uid, true], [b.uid, false]]);
    expect(srv.gs.parties.get(partyUid)!.playing).toBe(true);

    // loading → play → stage 0 / sub 0 (everybody)
    for (const x of [a, b]) x.gs.send(EV.EGS_GAME_LOADING_REQ, { m_iLoadingProgress: 100, m_iUnitLevel: 0 });
    for (const x of [a, b]) await body(x.gs, EV.EGS_PLAY_START_NOT);
    a.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_REQ, { m_iStageID: 0, m_sPartyFever: 0 });
    expect((await body(a.gs, EV.EGS_DUNGEON_STAGE_LOAD_ACK)).m_iOK).toBe(0);
    const stage = await body(a.gs, EV.EGS_DUNGEON_STAGE_LOAD_NOT);
    await body(b.gs, EV.EGS_DUNGEON_STAGE_LOAD_NOT);
    for (const x of [a, b]) x.gs.send(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ);
    for (const x of [a, b]) await body(x.gs, EV.EGS_DUNGEON_STAGE_START_NOT);
    a.gs.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, { m_iSubStageID: 0 });
    for (const x of [a, b]) await body(x.gs, EV.EGS_DUNGEON_SUB_STAGE_OPEN_NOT);
    for (const x of [a, b]) x.gs.send(EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ, { m_iSubStageID: 0 });
    for (const x of [a, b]) await body(x.gs, EV.EGS_DUNGEON_SUB_STAGE_START_NOT);

    // NPC 201 killed by the host: both get EXP + 50 % party EXP (2 live members, normal)
    const npc = [...stage.m_mapNPCData.get(0).m_NPCList].find((n: any) => n.m_NPCID === 201);
    a.gs.send(EV.EGS_NPC_UNIT_DIE_REQ, dieReq(npc.m_UID, a.uid));
    expect((await body(a.gs, EV.EGS_NPC_UNIT_DIE_ACK)).m_iOK).toBe(0);
    const da = await body(a.gs, EV.EGS_NPC_UNIT_DIE_NOT);
    const db = await body(b.gs, EV.EGS_NPC_UNIT_DIE_NOT);
    const ea = da.m_EXPList.get(a.uid);
    expect(ea.m_iEXP).toBeGreaterThan(0);
    expect(ea.m_iPartyEXP).toBe(Math.trunc(ea.m_iEXP * 0.5));
    expect(db.m_EXPList.get(b.uid).m_iPartyEXP).toBe(Math.trunc(db.m_EXPList.get(b.uid).m_iEXP * 0.5));
    expect(gsUser(a.uid).unit.exp).toBe(ea.m_iEXP + ea.m_iPartyEXP);

    // END_GAME (host, win) → both send the unit info → result with both members and the party EXP
    a.gs.send(EV.EGS_END_GAME_REQ, { m_iWinTeam: TN.RED });
    expect((await body(a.gs, EV.EGS_END_GAME_ACK)).m_iOK).toBe(0);
    for (const x of [a, b]) await body(x.gs, EV.EGS_END_GAME_NOT);
    for (const x of [a, b]) x.gs.send(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ, { m_kMyPlayResult: make<KDungeonPlayResultInfo>('KDungeonPlayResultInfo', { m_TotalScore: 100 }) });
    const ra = await body(a.gs, EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT);
    await body(b.gs, EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT);
    expect(ra.m_vecDungeonUnitInfo.length).toBe(2);
    const me = ra.m_vecDungeonUnitInfo.find((x: any) => x.m_UnitUID === a.uid);
    expect(me.m_nPartyBonusEXP).toBe(ea.m_iPartyEXP);
    expect(me.m_bIsMVP).toBe(false); // MVP needs 3 members
    expect(me.m_nClearBonusEXP).toBe(Math.trunc(Math.fround((ea.m_iEXP + ea.m_iPartyEXP) * 0.3)));

    // result success → back to the village (STATE_CHANGE_FIELD from the S_WAIT room): the party stays
    for (const x of [a, b]) x.gs.send(EV.EGS_RESULT_SUCCESS_REQ, {});
    for (const x of [a, b]) expect((await body(x.gs, EV.EGS_RESULT_SUCCESS_ACK)).m_iOK).toBe(0);
    await body(a.gs, EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT);
    for (const x of [a, b]) {
      x.gs.send(EV.EGS_STATE_CHANGE_FIELD_REQ, { m_iMapID: x.v.mapId, m_bUseWarpItem: false });
      expect((await body(x.gs, EV.EGS_STATE_CHANGE_FIELD_ACK)).m_iOK).toBe(0);
    }
    expect(gsUser(a.uid).partyUid).toBe(partyUid);
    expect(gsUser(b.uid).partyUid).toBe(partyUid);
    expect(srv.gs.parties.get(partyUid)!.playing).toBe(false); // EPM_END_GAME_NOT from the host
  }, 30_000);

  test('invite errors; decline; leave closes a two-member party', async () => {
    const a = await villageUnit('m4_a', 'Pc01');
    const b = await villageUnit('m4_b', 'Pd01');
    invite(a, 'NoSuch');
    expect((await body(a.gs, EV.EGS_INVITE_PARTY_ACK)).m_iOK).toBe(ERR.ERR_SEARCH_UNIT_04);
    invite(a, 'Pa01'); // online (first test) and in a party → ERR_PARTY_54
    expect((await body(a.gs, EV.EGS_INVITE_PARTY_ACK)).m_iOK).toBe(ERR.ERR_PARTY_54);
    invite(a, a.nick);
    expect((await body(a.gs, EV.EGS_INVITE_PARTY_ACK)).m_iOK).toBe(ERR.ERR_PARTY_12);
    gsUser(b.uid).unit.denyParty = true;
    invite(a, b.nick);
    expect((await body(a.gs, EV.EGS_INVITE_PARTY_ACK)).m_iOK).toBe(ERR.ERR_PARTY_19);
    gsUser(b.uid).unit.denyParty = false;

    // decline → host DENY_NOT, the S_MAKING_PARTY party closes
    invite(a, b.nick);
    expect((await body(a.gs, EV.EGS_INVITE_PARTY_ACK)).m_iOK).toBe(0);
    const inv = await body(b.gs, EV.EGS_INVITE_PARTY_NOT);
    b.gs.send(EV.EGS_INVITE_PARTY_REPLY_NOT, { m_iPartyUID: inv.m_iPartyUID, m_iHostUnitUID: a.uid, m_cReplyReason: RR.NOT_ACCEPT });
    expect(await body(a.gs, EV.EGS_INVITE_PARTY_DENY_NOT)).toEqual({ m_iDenyReasonNetError: ERR.ERR_PARTY_19, m_iUnitUID: b.uid });
    expect(await body(a.gs, EV.EGS_CLOSE_PARTY_NOT)).toEqual({ m_iPartyUID: inv.m_iPartyUID, m_iReason: ERR.NOT_CLOSE_PARTY_REASON_00 });
    expect(gsUser(a.uid).partyUid).toBe(0n);

    // party again; the member leaves → LEAVE_NOT + ACK; the host gets LEAVE_NOT and CLOSE_NOT
    const { partyUid } = await makeParty(a, b);
    b.gs.send(EV.EGS_LEAVE_PARTY_REQ, { m_iReason: ERR.NOT_LEAVE_PARTY_REASON_01 });
    expect((await body(b.gs, EV.EGS_LEAVE_PARTY_NOT)).m_iLeaveUnitUID).toBe(b.uid);
    expect((await body(b.gs, EV.EGS_LEAVE_PARTY_ACK)).m_iOK).toBe(0);
    expect(await body(a.gs, EV.EGS_LEAVE_PARTY_NOT)).toMatchObject({ m_iLeaveUnitUID: b.uid, m_iNewHostUID: a.uid, m_iPartyUID: partyUid });
    expect(await body(a.gs, EV.EGS_CLOSE_PARTY_NOT)).toEqual({ m_iPartyUID: partyUid, m_iReason: ERR.NOT_CLOSE_PARTY_REASON_01 });
    expect(gsUser(a.uid).partyUid).toBe(0n);
    expect(gsUser(b.uid).partyUid).toBe(0n);
    expect(srv.gs.parties.get(partyUid)).toBeUndefined();
    b.gs.send(EV.EGS_LEAVE_PARTY_REQ, { m_iReason: 0 });
    expect((await body(b.gs, EV.EGS_LEAVE_PARTY_ACK)).m_iOK).toBe(ERR.ERR_PARTY_01);

    // a disconnect leaves the party (NOT_LEAVE_PARTY_REASON_01)
    const p2 = await makeParty(a, b);
    b.gs.close();
    expect(await body(a.gs, EV.EGS_CLOSE_PARTY_NOT)).toEqual({ m_iPartyUID: p2.partyUid, m_iReason: ERR.NOT_CLOSE_PARTY_REASON_01 });
  }, 30_000);
});
