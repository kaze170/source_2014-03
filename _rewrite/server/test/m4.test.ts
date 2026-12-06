/**
 * Milestone 4 unit tests (doc 16): the Center party FSM with a fake GS, the party EXP / ED bonus, the result with
 * party EXP and MVP, KField::SetParty.
 */
import { describe, expect, test } from 'bun:test';
import { PartyManager, PS, RR, PT, PARTY_INVITE_TIME_LIMIT_MS, ACCEPT_FOR_PLAY_MS, CHECK_PLAY_CONDITION_MS, type PartyGS, type Party } from '../src/game/party';
import { partyBonus, partyBonusRate, partyDifficultyRate } from '../src/game/room';
import { dungeonResult } from '../src/game/result';
import { Field } from '../src/game/field';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { make } from '../src/proto/codec';
import type { KPartyUserInfo, KCreatePartyInfo, KFieldUserInfo } from '../src/proto/gen/types';

type Sent = { to: bigint; what: string; id?: number; body?: any };

function fakeGS() {
  const sent: Sent[] = [];
  const partyOf = new Map<bigint, bigint>();
  const candOf = new Map<bigint, bigint>();
  const checks = { play: new Map<bigint, number>(), start: new Map<bigint, number>(), host: new Map<bigint, number>() };
  const opened: { host: bigint; party: Party; uids: bigint[] }[] = [];
  const gs: PartyGS = {
    send: (to: bigint, id: number, body?: unknown) => { sent.push({ to, what: 'send', id, body }); },
    inviteNot: (to: bigint, pid: bigint, body: unknown) => { candOf.set(to, pid); sent.push({ to, what: 'inviteNot', body }); },
    leaveCandidate: (to: bigint) => { candOf.delete(to); sent.push({ to, what: 'leaveCandidate' }); },
    createdByInvite: (host: bigint, pid: bigint, recv: bigint) => { partyOf.set(host, pid); sent.push({ to: host, what: 'created', body: recv }); },
    joinNot: (to: bigint, not: any) => { if (not.m_iOK === 0) { partyOf.set(to, not.m_vecPartyInfo[0].m_iPartyUID); candOf.delete(to); } sent.push({ to, what: 'join', body: not }); },
    leaveNot: (to: bigint, not: any) => { sent.push({ to, what: 'leaveNot', body: not }); },
    leaveAck: (to: bigint, a: any) => { partyOf.delete(to); sent.push({ to, what: 'leaveAck', body: a }); },
    closeNot: (to: bigint, pid: bigint, reason: number) => { partyOf.delete(to); sent.push({ to, what: 'close', body: { pid, reason } }); },
    banNot: (to: bigint) => { partyOf.delete(to); sent.push({ to, what: 'ban' }); },
    memberList: (to: bigint, _pid: bigint, members: bigint[]) => { sent.push({ to, what: 'members', body: members }); },
    gameStartAck: (to: bigint, a: any) => { sent.push({ to, what: 'startAck', body: a }); },
    checkPlayCondition: (uid: bigint) => ({ iOK: checks.play.get(uid) ?? 0, nick: `n${uid}` }),
    checkForPartyGameStart: (uid: bigint) => checks.start.get(uid) ?? 0,
    checkChangeHost: (uid: bigint) => checks.host.get(uid) ?? 0,
    openDungeonRoom: (host: bigint, party: Party, uids: bigint[]) => { opened.push({ host, party, uids }); },
  };
  return { gs, sent, partyOf, candOf, checks, opened };
}

const user = (uid: number, level = 10): KPartyUserInfo => make<KPartyUserInfo>('KPartyUserInfo', { m_iUnitUID: BigInt(uid), m_wstrNickName: `u${uid}`, m_ucLevel: level, m_cState: 1, m_iStateCode: 20000 });
const create = (dungeonId = 30000): KCreatePartyInfo => make<KCreatePartyInfo>('KCreatePartyInfo', { m_cPartyType: PT.DUNGEON, m_iDungeonID: dungeonId, m_cGetItemType: 1 });

function setup() {
  let t = 1_000_000;
  const f = fakeGS();
  const pm = new PartyManager(f.gs, 1, () => t);
  pm.relay = { ip: '1.2.3.4', port: 9300 };
  return { ...f, pm, advance: (ms: number) => { t += ms; pm.tick(); } };
}

/** host 1 invites 2 (create), 2 accepts; then 1 invites 3, 3 accepts */
function partyOf3() {
  const s = setup();
  expect(s.pm.createByInvite(user(1), user(2), create())).toBe(ERR.NET_OK);
  const pid = s.partyOf.get(1n)!;
  s.pm.inviteReply(pid, user(2), RR.ACCEPT);
  expect(s.pm.invite(pid, 1n, user(3))).toBe(ERR.NET_OK);
  s.pm.inviteReply(pid, user(3), RR.ACCEPT);
  s.sent.length = 0;
  return { ...s, pid, p: s.pm.get(pid)! };
}

describe('party FSM (doc 16 §2)', () => {
  test('create by invite: S_MAKING_PARTY, host ACK, candidate NOT; accept → S_WAIT with full info to both', () => {
    const s = setup();
    expect(s.pm.createByInvite(user(1), user(2), create())).toBe(ERR.NET_OK);
    const pid = s.partyOf.get(1n)!;
    const p = s.pm.get(pid)!;
    expect(p.state).toBe(PS.MAKING);
    expect(p.maxMember).toBe(4);
    expect(p.name).toBe('자동생성파티');
    expect(s.candOf.get(2n)).toBe(pid);
    const inv = s.sent.find(x => x.what === 'inviteNot')!;
    expect(inv.body).toMatchObject({ m_iPartyUID: pid, m_iHostUnitUID: 1n, m_wstrHostNickName: 'u1', m_cPartyType: PT.DUNGEON, m_wstrUDPRelayIP: '1.2.3.4', m_usUDPRelayPort: 9300 });
    s.sent.length = 0;
    s.pm.inviteReply(pid, user(2), RR.ACCEPT);
    expect(p.state).toBe(PS.WAIT);
    const joins = s.sent.filter(x => x.what === 'join');
    expect(joins.map(j => j.to)).toEqual([1n, 2n]);
    expect(joins[0]!.body.m_vecPartyUserInfo.map((i: any) => [i.m_iUnitUID, i.m_bHost])).toEqual([[1n, true], [2n, false]]);
    expect(joins[0]!.body.m_vecPartyInfo[0].m_JoinSlot).toBe(2);
    expect(s.sent.filter(x => x.what === 'members').map(x => x.body)).toEqual([[1n, 2n], [1n, 2n]]);
  });

  test('a third member: the joiner gets everybody, the others only the joiner', () => {
    const s = setup();
    s.pm.createByInvite(user(1), user(2), create());
    const pid = s.partyOf.get(1n)!;
    s.pm.inviteReply(pid, user(2), RR.ACCEPT);
    s.sent.length = 0;
    expect(s.pm.invite(pid, 2n, user(3))).toBe(ERR.ERR_PARTY_26); // not the host
    expect(s.pm.invite(pid, 1n, user(2))).toBe(ERR.ERR_PARTY_12); // already a member
    expect(s.pm.invite(pid, 1n, user(3))).toBe(ERR.NET_OK);
    expect(s.sent.find(x => x.id === EV.EGS_INVITE_PARTY_ACK)!.body).toMatchObject({ m_iOK: 0, m_iReceiverUID: 3n });
    s.sent.length = 0;
    s.pm.inviteReply(pid, user(3), RR.ACCEPT);
    const joins = s.sent.filter(x => x.what === 'join');
    expect(joins.find(j => j.to === 3n)!.body.m_vecPartyUserInfo.length).toBe(3);
    expect(joins.find(j => j.to === 1n)!.body.m_vecPartyUserInfo.map((i: any) => i.m_iUnitUID)).toEqual([3n]);
    expect(joins.find(j => j.to === 1n)!.body.m_vecCurPartyUnitUIDList).toEqual([1n, 2n, 3n]);
  });

  test('decline: host DENY_NOT 19 (busy 42), a S_MAKING_PARTY party closes', () => {
    const s = setup();
    s.pm.createByInvite(user(1), user(2), create());
    const pid = s.partyOf.get(1n)!;
    s.pm.inviteReply(pid, user(2), RR.BUSY);
    expect(s.sent.find(x => x.id === EV.EGS_INVITE_PARTY_DENY_NOT)!.body).toEqual({ m_iDenyReasonNetError: ERR.ERR_PARTY_42, m_iUnitUID: 2n });
    expect(s.sent.find(x => x.what === 'close')).toMatchObject({ to: 1n, body: { pid, reason: ERR.NOT_CLOSE_PARTY_REASON_00 } });
    expect(s.pm.get(pid)).toBeUndefined();
    expect(s.candOf.has(2n)).toBe(false);
  });

  test('timeouts: the candidate after 7 s (DENY 19), then the S_MAKING_PARTY party (CLOSE 02)', () => {
    const s = setup();
    s.pm.createByInvite(user(1), user(2), create());
    const pid = s.partyOf.get(1n)!;
    s.advance(PARTY_INVITE_TIME_LIMIT_MS);
    expect(s.pm.get(pid)).toBeDefined();
    s.advance(1);
    expect(s.sent.find(x => x.id === EV.EGS_INVITE_PARTY_DENY_NOT)!.body.m_iDenyReasonNetError).toBe(ERR.ERR_PARTY_19);
    expect(s.sent.find(x => x.what === 'close')!.body.reason).toBe(ERR.NOT_CLOSE_PARTY_REASON_02);
    expect(s.pm.get(pid)).toBeUndefined();
  });

  test('a reply of a non-candidate: JOIN_NOT ERR_PARTY_18', () => {
    const s = partyOf3();
    s.pm.inviteReply(s.pid, user(9), RR.ACCEPT);
    expect(s.sent.find(x => x.what === 'join')).toMatchObject({ to: 9n, body: { m_iOK: ERR.ERR_PARTY_18 } });
  });

  test('leave: NOTs, lowest UID becomes host; ≤ 1 member closes (REASON_01)', () => {
    const s = partyOf3();
    s.pm.leave(s.pid, 1n, ERR.NOT_LEAVE_PARTY_REASON_01);
    const nots = s.sent.filter(x => x.what === 'leaveNot');
    expect(nots.map(n => n.to)).toEqual([1n, 2n, 3n]);
    expect(nots[1]!.body).toMatchObject({ m_iLeaveUnitUID: 1n, m_iNewHostUID: 2n, m_vecPartyUnitUIDList: [2n, 3n], m_iPartyUID: s.pid });
    expect(s.sent.find(x => x.what === 'leaveAck')).toMatchObject({ to: 1n, body: { iOK: 0 } });
    expect(s.p.hostUid()).toBe(2n);
    s.sent.length = 0;
    s.pm.leave(s.pid, 3n, ERR.NOT_LEAVE_PARTY_REASON_01);
    expect(s.sent.find(x => x.what === 'close')).toMatchObject({ to: 2n, body: { reason: ERR.NOT_CLOSE_PARTY_REASON_01 } });
    expect(s.pm.get(s.pid)).toBeUndefined();
    s.sent.length = 0;
    s.pm.leave(s.pid, 2n, ERR.NOT_LEAVE_PARTY_REASON_01);
    expect(s.sent.find(x => x.what === 'leaveAck')!.body.iOK).toBe(ERR.ERR_PARTY_01);
  });

  test('REASON_05 gets no ACK', () => {
    const s = partyOf3();
    s.pm.leave(s.pid, 3n, ERR.NOT_LEAVE_PARTY_REASON_05);
    expect(s.sent.some(x => x.what === 'leaveAck')).toBe(false);
    expect(s.p.members.has(3n)).toBe(false);
  });

  test('ready / dungeon / host / options / ban', () => {
    const s = partyOf3();
    expect(s.pm.changeReady(s.pid, 1n, true)).toBe(ERR.ERR_PARTY_32); // the host
    expect(s.pm.changeReady(s.pid, 2n, true)).toBe(ERR.NET_OK);
    expect(s.sent.filter(x => x.id === EV.EGS_PARTY_CHANGE_READY_NOT).map(x => x.body)).toEqual(Array(3).fill({ m_UnitUID: 2n, m_bReady: true }));
    s.sent.length = 0;
    expect(s.pm.changeDungeon(s.pid, 2n, { dungeonId: 30010, difficulty: 1, mode: 0 })).toBe(ERR.ERR_PARTY_26);
    expect(s.pm.changeDungeon(s.pid, 1n, { dungeonId: 30010, difficulty: 1, mode: 0 })).toBe(ERR.NET_OK);
    expect(s.p.dungeonId).toBe(30010);
    expect(s.sent.filter(x => x.id === EV.EGS_PARTY_CHANGE_DUNGEON_NOT).length).toBe(3);
    // ChangeAllReady( false ): one READY_NOT per non-host member to everybody
    expect(s.sent.filter(x => x.id === EV.EGS_PARTY_CHANGE_READY_NOT).length).toBe(6);
    expect(s.p.members.get(2n)!.ready).toBe(false);

    expect(s.pm.changeNumOfPer(s.pid, 1n, 4)).toBe(ERR.ERR_PARTY_28); // same
    expect(s.pm.changeNumOfPer(s.pid, 1n, 2)).toBe(ERR.ERR_PARTY_28); // fewer than the members
    expect(s.pm.changeNumOfPer(s.pid, 1n, 9)).toBe(ERR.ERR_PARTY_28); // U1
    expect(s.pm.changeNumOfPer(s.pid, 1n, 3)).toBe(ERR.NET_OK);
    expect(s.pm.changeGetItemType(s.pid, 1n, 2)).toBe(ERR.NET_OK);
    expect(s.p.itemType).toBe(2);
    expect(s.pm.changeCheckMinLevel(s.pid, 1n, false, () => 1)).toBe(ERR.ERR_PARTY_43);
    expect(s.pm.changeCheckMinLevel(s.pid, 1n, true, () => 20)).toBe(ERR.ERR_CHANGE_PARTY_MIN_LEVEL_CHECK_FAILE);
    expect(s.pm.changeCheckMinLevel(s.pid, 1n, true, () => 12)).toBe(ERR.NET_OK);

    s.checks.host.set(3n, ERR.ERR_PARTY_31);
    expect(s.pm.changeHost(s.pid, 1n, 3n)).toBe(ERR.ERR_PARTY_31);
    expect(s.pm.changeHost(s.pid, 1n, 9n)).toBe(ERR.ERR_PARTY_27);
    s.sent.length = 0;
    expect(s.pm.changeHost(s.pid, 1n, 2n)).toBe(ERR.NET_OK);
    expect(s.p.hostUid()).toBe(2n);
    expect(s.sent.find(x => x.id === EV.EGS_PARTY_CHANGE_HOST_NOT)!.body).toEqual({ m_iBeforeUID: 1n, m_iAfterUID: 2n, m_bRegroupParty: false });

    expect(s.pm.ban(s.pid, 1n, 3n)).toBe(ERR.ERR_PARTY_26);
    expect(s.pm.ban(s.pid, 2n, 9n)).toBe(ERR.ERR_ROOM_17);
    s.sent.length = 0;
    expect(s.pm.ban(s.pid, 2n, 3n)).toBe(ERR.NET_OK);
    expect(s.sent.find(x => x.what === 'ban')!.to).toBe(3n);
    expect(s.sent.find(x => x.what === 'leaveNot' && x.to === 1n)!.body.m_iReason).toBe(ERR.NOT_LEAVE_PARTY_REASON_07);
    expect(s.p.members.size).toBe(2);
  });

  test('game start: check → opinion → prepare → room; decline / timeouts go back to S_WAIT', () => {
    const s = partyOf3();
    expect(s.pm.gameStart(s.pid, 2n)).toBe(ERR.ERR_PARTY_26);
    // a member fails the play condition → host ACK with the member
    s.checks.play.set(3n, ERR.ERR_ROOM_27);
    expect(s.pm.gameStart(s.pid, 1n)).toBe(ERR.NET_OK);
    expect(s.sent.find(x => x.what === 'startAck')!.body).toMatchObject({ iOK: ERR.ERR_ROOM_27, failUid: 3n, failNick: 'n3' });
    expect(s.p.state).toBe(PS.WAIT);
    s.checks.play.clear();
    s.sent.length = 0;
    // all pass → ACK OK + OPINION_CHECK_NOT; one declines → FAILED_NOT _00
    expect(s.pm.gameStart(s.pid, 1n)).toBe(ERR.NET_OK);
    expect(s.p.state).toBe(PS.ACCEPT_FOR_PLAY);
    expect(s.sent.find(x => x.what === 'startAck')!.body.iOK).toBe(0);
    expect(s.sent.filter(x => x.id === EV.EGS_PARTY_GAME_START_OPINION_CHECK_NOT).map(x => x.to)).toEqual([1n, 2n, 3n]);
    s.pm.opinionReply(s.pid, 2n, false);
    expect(s.sent.find(x => x.id === EV.EGS_PARTY_GAME_START_FAILED_NOT)!.body).toEqual({ m_iReason: ERR.NOT_PARTY_GAME_START_FAILED_00, m_iFailUnitUID: 2n });
    expect(s.p.state).toBe(PS.WAIT);
    // nobody answers → _01 after 10 s
    s.sent.length = 0;
    s.pm.gameStart(s.pid, 1n);
    s.advance(ACCEPT_FOR_PLAY_MS + 1);
    expect(s.sent.find(x => x.id === EV.EGS_PARTY_GAME_START_FAILED_NOT)!.body.m_iReason).toBe(ERR.NOT_PARTY_GAME_START_FAILED_01);
    // all accept → the host's GS opens the room; playing
    s.pm.gameStart(s.pid, 1n);
    s.pm.opinionReply(s.pid, 2n, true);
    expect(s.opened.length).toBe(0);
    s.pm.opinionReply(s.pid, 3n, true);
    expect(s.opened.length).toBe(1);
    expect(s.opened[0]!.uids).toEqual([1n, 2n, 3n]);
    expect(s.p.playing).toBe(true);
    expect(s.p.state).toBe(PS.WAIT);
    expect(s.pm.invite(s.pid, 1n, user(4))).toBe(ERR.ERR_PARTY_07); // playing
    s.pm.endGame(s.pid, 2n); // not the host: ignored
    expect(s.p.playing).toBe(true);
    s.pm.endGame(s.pid, 1n);
    expect(s.p.playing).toBe(false);
  });

  test('prepare fails when a member is not in the field (FAILED_NOT ERR_PARTY_23)', () => {
    const s = partyOf3();
    s.checks.start.set(2n, ERR.ERR_UNKNOWN);
    s.pm.gameStart(s.pid, 1n);
    s.pm.opinionReply(s.pid, 2n, true);
    s.pm.opinionReply(s.pid, 3n, true);
    expect(s.opened.length).toBe(0);
    expect(s.sent.find(x => x.id === EV.EGS_PARTY_GAME_START_FAILED_NOT)!.body.m_iReason).toBe(ERR.ERR_PARTY_23);
    expect(s.p.state).toBe(PS.WAIT);
    expect(CHECK_PLAY_CONDITION_MS).toBe(5000);
  });

  test('two members are enough to start', () => {
    const s = partyOf3();
    s.pm.leave(s.pid, 3n, 0);
    expect(s.pm.gameStart(s.pid, 1n)).toBe(ERR.NET_OK);
  });
});

describe('party reward (doc 16 §3)', () => {
  test('rates', () => {
    expect([1, 2, 3, 4].map(partyBonusRate)).toEqual([0, 0.5, 1, 1.5]);
    expect([0, 1, 2].map(partyDifficultyRate)).toEqual([1, 2, 2.25]);
    expect(partyBonus(101, 2, 0)).toBe(50);
    expect(partyBonus(100, 4, 2)).toBe(337);
    expect(partyBonus(100, 1, 2)).toBe(0);
  });

  test('result: party EXP joins the base, MVP = 10 % of EXP + party EXP', () => {
    const base = { die: false, level: 10, totalScore: 0, comboScore: 0, techScore: 0, damageCount: 0, attackedDamage: 0, recoveryHP: 0, usingKindOfSkill: 0, baseHP: 1000, rewardExp: 100, rewardED: 50 };
    const a = { n: 3, sec: 100, w: 1, fConst: 1, isWin: true, limitsLevel: 60 };
    const o = dungeonResult({ ...base, partyExp: 100, mvp: true }, a);
    expect(o.partyBonusExp).toBe(100);
    expect(o.clearBonusExp).toBe(60);
    expect(o.mvpBonusExp).toBe(20);
    // the NPC EXP and party EXP were given during the play
    expect(o.updateExp).toBe(o.clearBonusExp + o.rankBonusExp + o.mvpBonusExp);
    const d = dungeonResult({ ...base, die: true, partyExp: 100, mvp: true }, a);
    expect(d.mvpBonusExp).toBe(0);
    expect(d.updateExp).toBe(0);
  });
});

describe('KField::SetParty (doc 16 §2.8)', () => {
  test('party members outside the view appear / disappear; UPDATE_PARTY_UID_NOT', () => {
    const out: { to: bigint[]; id: number; body: any }[] = [];
    const info = { id: 1, tile: { numX: 10, numY: 1, numZ: 1, sizeX: 100, sizeY: 100, sizeZ: 100 }, map: { minX: 0, minY: 0, minZ: 0 } } as any;
    const f = new Field(1n, info, 100, (to, id, body) => out.push({ to, id, body }));
    const fu = (uid: number, x: number) => make<KFieldUserInfo>('KFieldUserInfo', { m_iUnitUID: BigInt(uid), m_vPos: { x, y: 0, z: 0 } });
    f.join(1n, fu(1, 0), 35, new Set(), new Set());
    f.join(1n, fu(2, 900), 35, new Set(), new Set()); // far away: not visible
    out.length = 0;
    f.setParty(1n, 77n, [1n, 2n]);
    expect(out[0]).toEqual({ to: [1n], id: EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT, body: { m_vecNewUserList: [expect.objectContaining({ m_iUnitUID: 2n })], m_vecDelUserList: [] } });
    expect(out[1]).toMatchObject({ to: [1n, 2n], id: EV.EGS_UPDATE_PARTY_UID_NOT, body: { m_iUnitUID: 1n, m_iPartyUID: 77n } });
    out.length = 0;
    f.setParty(1n, 0n, []);
    expect(out[0]!.body.m_vecDelUserList).toEqual([2n]);
    expect(out[1]).toMatchObject({ to: [1n], body: { m_iPartyUID: 0n } });
  });
});
