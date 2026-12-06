/**
 * Party (doc 16 §2): the Center's KCnPartyManager / KCnParty / KCnPartyUserManager (NewCnParty.cpp,
 * CnPartyUserManager.cpp) run in-process (99 U3). The GS side (GSUserNewParty.cpp, NewPartyListManager.cpp) is in
 * gameserver.ts: it calls the `PartyManager` methods where the original sends EPM_*_REQ / NOT to the Center, and the
 * Center reaches the GS users through `PartyGS` where the original sends EPM_* back (SendToGSCharacter / BroadCast).
 * Not in v1: the public party list, party fever, come-back buff, auto party, PVP party, henir server groups, chat.
 */
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type { KPartyInfo, KPartyUserInfo, KCreatePartyInfo, KEGS_JOIN_PARTY_NOT, KEGS_LEAVE_PARTY_NOT } from '../proto/gen/types';
import { fmtLocal } from '../util/time';
import { logger } from '../util/log';

const log = logger('party');

/** KCnPartyFSM (S_CHECK_AUTO_PARTY is not in v1) */
export const PS = { INIT: 1, MAKING: 2, WAIT: 3, CHECK_PLAY_CONDITION: 4, ACCEPT_FOR_PLAY: 5, PREPARE_FOR_PLAY: 6, CLOSE: 7 } as const;
/** CXSLPartyManager::PE_MAX_PARTY_NUM */
export const PARTY_MAX = 4;
/** PARTY_INVITE_TIME_LIMIT (XSLPartyManager.h: 7.0 s) — candidates and the first invite of a S_MAKING_PARTY party */
export const PARTY_INVITE_TIME_LIMIT_MS = 7_000;
/** KCnParty::Tick: TE_CHECK_PLAY_CONDITION 5 s, TE_ACCEPT_FOR_PLAY 10 s, TE_PREPARE_FOR_PLAY 5 s */
export const CHECK_PLAY_CONDITION_MS = 5_000;
export const ACCEPT_FOR_PLAY_MS = 10_000;
export const PREPARE_FOR_PLAY_MS = 5_000;
/** KCnParty::PE_CLOSE_PARTY_NUM_MEMBER: a party with this many members (or fewer) is closed */
const CLOSE_PARTY_NUM_MEMBER = 1;
/** KEGS_INVITE_PARTY_REPLY_NOT::REPLY_REASON */
export const RR = { ACCEPT: 0, NOT_ACCEPT: 1, BUSY: 2 } as const;
/** KPartyInfo::PARTY_TYPE */
export const PT = { NONE: 0, DUNGEON: 1, PVP: 2 } as const;
/** CXSLRoom::DUNGEON_GET_ITEM_TYPE */
const DGIT_RANDOM = 1, DGIT_PERSON = 2;
/** KCnParty::SetInfo( KCreatePartyInfo ): L"자동생성파티" */
export const AUTO_PARTY_NAME = '자동생성파티';

/** what the Center needs to know of a dungeon game (KPartyDungeonGameInfo-like) */
export interface PartyDungeonInfo { dungeonId: number; difficulty: number; mode: number }

/** the GS side of the EPM_* the Center sends (each call is one EPM_* to one GS user) */
export interface PartyGS {
  /** EPM_* whose GS handler only forwards it as the matching EGS_* (VERIFY_STATE FIELD_MAP | ROOM, log only) */
  send(unitUid: bigint, id: number, body?: unknown): void;
  /** EPM_INVITE_PARTY_NOT: SetCandidatePartyUID + EGS_INVITE_PARTY_NOT */
  inviteNot(unitUid: bigint, partyUid: bigint, body: unknown): void;
  /** EPM_LEAVE_CANDIDATE_PARTY_NOT: SetCandidatePartyUID( 0 ) */
  leaveCandidate(unitUid: bigint): void;
  /** EPM_CREATE_PARTY_BY_INVITE_ACK (OK): SetPartyUID + EGS_INVITE_PARTY_ACK */
  createdByInvite(hostUid: bigint, partyUid: bigint, receiverUid: bigint): void;
  /** EPM_JOIN_PARTY_NOT */
  joinNot(unitUid: bigint, not: KEGS_JOIN_PARTY_NOT): void;
  /** EPM_LEAVE_PARTY_NOT */
  leaveNot(unitUid: bigint, not: KEGS_LEAVE_PARTY_NOT): void;
  /** EPM_LEAVE_PARTY_ACK */
  leaveAck(unitUid: bigint, ack: { iOK: number; partyUid: bigint; reason: number }): void;
  /** EPM_CLOSE_PARTY_NOT */
  closeNot(unitUid: bigint, partyUid: bigint, reason: number): void;
  /** EPM_PARTY_BAN_USER_NOT */
  banNot(unitUid: bigint, partyUid: bigint): void;
  /** EPM_SEND_UPDATE_PARTY_MEMBER_LIST_NOT → KGSUser::SendUpdatePartyMemberList (field) */
  memberList(unitUid: bigint, partyUid: bigint, members: bigint[]): void;
  /** EPM_PARTY_GAME_START_ACK */
  gameStartAck(hostUid: bigint, ack: { iOK: number; failUid: bigint; failNick: string; mode: number; idAndDif: number }): void;
  /** EPM_CHECK_DUNGEON_GAME_PLAY_CONDITION_REQ → ..._ACK{ iOK, nick } */
  checkPlayCondition(unitUid: bigint, g: PartyDungeonInfo): { iOK: number; nick: string };
  /** EPM_CHECK_FOR_PARTY_GAME_START_REQ → ..._ACK (OK: the KPartyRoomUserInfo is kept by the GS until the room opens) */
  checkForPartyGameStart(unitUid: bigint, partyUid: bigint, g: PartyDungeonInfo): number;
  /** EPM_CHECK_PARTY_CHANGE_HOST_REQ → ..._ACK m_iOK */
  checkChangeHost(newHostUid: bigint, partyType: number, g: PartyDungeonInfo): number;
  /** EPM_PARTY_OPEN_DUNGEON_ROOM_NOT to the host's GS → ERM_PARTY_OPEN_DUNGEON_ROOM_REQ (members by UID) */
  openDungeonRoom(hostUid: bigint, party: Party, memberUids: bigint[]): void;
}

export class PartyMember {
  host = false;
  ready = false;
  /** SetCheckedPlayCondition */
  checkedPlay = false;
  /** SetPartyRoomUserInfo (EPM_CHECK_FOR_PARTY_GAME_START_ACK) */
  checkedGameStart = false;
  constructor(public info: KPartyUserInfo) {}
  get uid() { return this.info.m_iUnitUID; }
}

interface Candidate { info: KPartyUserInfo; since: number; invitedBy: bigint }

const byUid = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

export class Party {
  state: number = PS.INIT;
  type: number = PT.NONE;
  name = '';
  maxMember = 0;
  isPublic = true;
  dungeonId = 0;
  difficulty = 0;
  mode = 0;
  itemType = DGIT_RANDOM;
  checkLowLevel = false;
  pvpGameType = 0;
  playing = false;
  /** m_mapMember (std::map: iterated by UID) / m_mapCandidate */
  readonly members = new Map<bigint, PartyMember>();
  readonly candidates = new Map<bigint, Candidate>();
  /** TE_FIRST_INVITE / TE_CHECK_PLAY_CONDITION / TE_ACCEPT_FOR_PLAY / TE_PREPARE_FOR_PLAY */
  timerAt = 0;
  constructor(readonly uid: bigint) {}

  memberList(): PartyMember[] { return [...this.members.values()].sort((a, b) => byUid(a.uid, b.uid)); }
  uidList(): bigint[] { return this.memberList().map(m => m.uid); }
  host(): PartyMember | undefined { return this.memberList().find(m => m.host); }
  hostUid(): bigint { return this.host()?.uid ?? 0n; }
  numTotal() { return this.members.size + this.candidates.size; }

  /** KCnParty::SetInfo( KCreatePartyInfo ) → SetInfo( KPartyInfo ) (KPartyInfo() defaults: public, item type 1) */
  setCreateInfo(c: KCreatePartyInfo) {
    this.type = c.m_cPartyType;
    this.name = AUTO_PARTY_NAME;
    this.maxMember = PARTY_MAX;
    this.isPublic = true;
    this.dungeonId = c.m_iDungeonID;
    this.difficulty = c.m_DifficultyLevel;
    this.itemType = c.m_cGetItemType;
    this.mode = c.m_cDungeonMode;
    this.checkLowLevel = c.m_bCheckLowLevel;
    this.pvpGameType = c.m_cPVPGameType;
  }

  /** KCnParty::GetInfo (come-back buff never active: CTime() formatted) */
  info(): KPartyInfo {
    return make<KPartyInfo>('KPartyInfo', {
      m_iPartyUID: this.uid, m_cPartyType: this.type, m_wstrPartyName: this.name, m_JoinSlot: this.members.size, m_MaxSlot: this.maxMember,
      m_bPublic: this.isPublic, m_iDungeonID: this.dungeonId, m_DifficultyLevel: this.difficulty, m_cGetItemType: this.itemType,
      m_cDungeonMode: this.mode, m_sPartyFever: 0, m_bCheckLowLevel: this.checkLowLevel, m_cPVPGameType: this.pvpGameType,
      m_bComeBackBuff: false, m_wsrtComeBackBuffEnd: fmtLocal(0),
    });
  }

  /** KCnPartyUserManager::GetUserInfo / GetUserInfoList: the stored info with host / ready */
  userInfo(m: PartyMember): KPartyUserInfo { return { ...m.info, m_bHost: m.host, m_bReady: m.ready }; }
  userInfoList(): KPartyUserInfo[] { return this.memberList().map(m => this.userInfo(m)); }
  dungeonInfo(): PartyDungeonInfo { return { dungeonId: this.dungeonId, difficulty: this.difficulty, mode: this.mode }; }
  /** the m_cGetItemType of the party dungeon room: PERSON / RANDOM, anything else RANDOM */
  roomItemType() { return this.itemType === DGIT_PERSON || this.itemType === DGIT_RANDOM ? this.itemType : DGIT_RANDOM; }
}

/** KCnPartyManager + the KCnParty event handlers */
export class PartyManager {
  readonly parties = new Map<bigint, Party>();
  private nextIndex = 1;
  private timer?: ReturnType<typeof setInterval>;
  /** UDP relay of the Center for the invite / join packets (NetCommon::GetLocalIPW + NCUDP port) */
  relay = { ip: '', port: 0 };
  constructor(readonly gs: PartyGS, readonly serverId: number, readonly now: () => number = Date.now) {}

  get(uid: bigint) { return this.parties.get(uid); }
  /** the party a unit is a member of */
  partyOfMember(unitUid: bigint): Party | undefined {
    for (const p of this.parties.values()) if (p.members.has(unitUid)) return p;
    return undefined;
  }

  private newParty(): Party {
    // KncUid of the party: server id in bits 48–55, a running index below (like the room UIDs)
    const p = new Party((BigInt(this.serverId & 0xff) << 48n) | BigInt(this.nextIndex++));
    this.parties.set(p.uid, p);
    return p;
  }

  private broadcast(p: Party, id: number, body?: unknown, except = 0n) {
    for (const m of p.memberList()) if (m.uid !== except) this.gs.send(m.uid, id, body);
  }

  /** KCnPartyUserManager::ChangeAllReady: every non-host member, each followed by EPM_PARTY_CHANGE_READY_NOT to all */
  private changeAllReady(p: Party, ready: boolean) {
    for (const m of p.memberList()) {
      if (m.host) continue;
      m.ready = ready;
      this.broadcast(p, EV.EGS_PARTY_CHANGE_READY_NOT, { m_UnitUID: m.uid, m_bReady: ready });
    }
  }

  /** KCnPartyUserManager::UpdatePartyMemberListToFieldUser */
  private updateMemberList(p: Party) {
    const list = p.uidList();
    for (const m of p.memberList()) this.gs.memberList(m.uid, p.uid, list);
  }

  private joinNot(p: Party, users: KPartyUserInfo[]): KEGS_JOIN_PARTY_NOT {
    return make<KEGS_JOIN_PARTY_NOT>('KEGS_JOIN_PARTY_NOT', {
      m_iOK: ERR.NET_OK, m_vecPartyInfo: [p.info()], m_vecPartyUserInfo: users, m_vecCurPartyUnitUIDList: p.uidList(),
      m_wstrUDPRelayIP: this.relay.ip, m_usUDPRelayPort: this.relay.port,
    });
  }

  private inviteNot(p: Party, host: KPartyUserInfo) {
    return {
      m_iPartyUID: p.uid, m_iHostUnitUID: host.m_iUnitUID, m_wstrHostNickName: host.m_wstrNickName, m_cPartyType: p.type,
      m_wstrUDPRelayIP: this.relay.ip, m_usUDPRelayPort: this.relay.port,
    };
  }

  // ------------------------------------------------------------------------------------------------
  // invite / reply (NewCnParty.cpp L979–L1378)

  /** EPM_CREATE_PARTY_BY_INVITE_REQ (L979): a new party with the host and the receiver as a candidate */
  createByInvite(host: KPartyUserInfo, receiver: KPartyUserInfo, c: KCreatePartyInfo): number {
    const p = this.newParty();
    const m = new PartyMember(host);
    m.host = true; // KCnPartyUserManager::Create: the first member is SetHost( true )
    p.members.set(host.m_iUnitUID, m);
    p.setCreateInfo(c);
    if (receiver.m_iUnitUID === host.m_iUnitUID) { // JoinCandidate fails
      this.parties.delete(p.uid);
      return ERR.ERR_PARTY_07;
    }
    p.candidates.set(receiver.m_iUnitUID, { info: receiver, since: this.now(), invitedBy: host.m_iUnitUID });
    p.state = PS.MAKING;
    p.timerAt = this.now(); // TE_FIRST_INVITE
    this.gs.createdByInvite(host.m_iUnitUID, p.uid, receiver.m_iUnitUID);
    this.updateMemberList(p);
    this.gs.inviteNot(receiver.m_iUnitUID, p.uid, this.inviteNot(p, host));
    return ERR.NET_OK;
  }

  /** EPM_INVITE_PARTY_REQ (L1089): returns the EPM_INVITE_PARTY_ACK m_iOK (the GS forwards it) */
  invite(partyUid: bigint, senderUid: bigint, receiver: KPartyUserInfo): number {
    const p = this.parties.get(partyUid);
    if (!p) return ERR.ERR_PARTY_07; // no such party: the GS manager did not route it (logged)
    if (p.state === PS.MAKING) return ERR.ERR_PARTY_07;
    if (p.state !== PS.WAIT) return ERR.ERR_WRONG_STATE_00;
    if (p.hostUid() !== senderUid) return ERR.ERR_PARTY_26;
    const host = p.members.get(senderUid);
    if (!host) return ERR.ERR_PARTY_09;
    if (p.members.has(receiver.m_iUnitUID) || p.candidates.has(receiver.m_iUnitUID)) return ERR.ERR_PARTY_12;
    if (p.playing) return ERR.ERR_PARTY_07;
    if (p.numTotal() >= p.maxMember) return ERR.ERR_PARTY_15;
    p.candidates.set(receiver.m_iUnitUID, { info: receiver, since: this.now(), invitedBy: senderUid });
    this.gs.send(senderUid, EV.EGS_INVITE_PARTY_ACK, { m_iOK: ERR.NET_OK, m_iReceiverUID: receiver.m_iUnitUID, m_wstrUDPRelayIP: '', m_usUDPRelayPort: 0 });
    this.gs.inviteNot(receiver.m_iUnitUID, p.uid, this.inviteNot(p, host.info));
    return ERR.NET_OK;
  }

  /** KCnParty::LeaveCandidateMember (L753) */
  private leaveCandidateMember(p: Party, unitUid: bigint): boolean {
    if (!p.candidates.delete(unitUid)) return false;
    this.gs.leaveCandidate(unitUid);
    return true;
  }

  /** EPM_INVITE_PARTY_REPLY_NOT (L1220) */
  inviteReply(partyUid: bigint, info: KPartyUserInfo, reply: number) {
    const p = this.parties.get(partyUid);
    const uid = info.m_iUnitUID;
    if (!p || (p.state !== PS.MAKING && p.state !== PS.WAIT)) {
      // VERIFY_PARTY_STATE_WARN (or no party): nothing happens (U1: an accept gets ERR_PARTY_18 so the client is not left waiting)
      if (reply === RR.ACCEPT) this.gs.joinNot(uid, make<KEGS_JOIN_PARTY_NOT>('KEGS_JOIN_PARTY_NOT', { m_iOK: ERR.ERR_PARTY_18 }));
      return;
    }
    const fail = () => { if (p.state === PS.MAKING) this.closeParty(p, ERR.NOT_CLOSE_PARTY_REASON_00); };
    if (!p.candidates.has(uid)) {
      if (reply === RR.ACCEPT) this.gs.joinNot(uid, make<KEGS_JOIN_PARTY_NOT>('KEGS_JOIN_PARTY_NOT', { m_iOK: ERR.ERR_PARTY_18 }));
      return fail();
    }
    if (reply !== RR.ACCEPT) {
      this.leaveCandidateMember(p, uid);
      const host = p.host();
      if (host) this.gs.send(host.uid, EV.EGS_INVITE_PARTY_DENY_NOT, { m_iDenyReasonNetError: reply === RR.BUSY ? ERR.ERR_PARTY_42 : ERR.ERR_PARTY_19, m_iUnitUID: uid });
      return fail();
    }
    // KCnPartyUserManager::JoinMember: candidate → member (the info of the reply is the current one)
    if (p.members.size >= p.maxMember) {
      this.gs.joinNot(uid, make<KEGS_JOIN_PARTY_NOT>('KEGS_JOIN_PARTY_NOT', { m_iOK: ERR.ERR_PARTY_18 }));
      return fail();
    }
    p.candidates.delete(uid);
    p.members.set(uid, new PartyMember(info));
    if (p.state === PS.MAKING) {
      const host = p.host();
      const not = this.joinNot(p, p.userInfoList());
      if (host) this.gs.joinNot(host.uid, not);
      this.gs.joinNot(uid, not);
      p.state = PS.WAIT;
    } else {
      this.gs.joinNot(uid, this.joinNot(p, p.userInfoList()));
      const me = p.members.get(uid)!;
      const not = this.joinNot(p, [p.userInfo(me)]);
      for (const m of p.memberList()) if (m.uid !== uid) this.gs.joinNot(m.uid, not);
    }
    this.updateMemberList(p);
  }

  // ------------------------------------------------------------------------------------------------
  // leave / close (L753–L910, L1440)

  /** KCnParty::CloseParty (L872): candidates are denied (ERR_PARTY_19), members get EPM_CLOSE_PARTY_NOT */
  private closeParty(p: Party, reason: number) {
    const host = p.host();
    for (const uid of [...p.candidates.keys()]) {
      if (host) this.gs.send(host.uid, EV.EGS_INVITE_PARTY_DENY_NOT, { m_iDenyReasonNetError: ERR.ERR_PARTY_19, m_iUnitUID: uid });
      this.leaveCandidateMember(p, uid);
    }
    for (const m of p.memberList()) this.gs.closeNot(m.uid, p.uid, reason);
    p.members.clear();
    p.state = PS.CLOSE;
    this.parties.delete(p.uid);
    log.info(`party ${p.uid} closed (reason ${reason})`);
  }

  /** KCnParty::LeaveMember (L773): the leaver and the rest get EPM_LEAVE_PARTY_NOT; the lowest UID becomes host */
  private leaveMember(p: Party, unitUid: bigint, reason: number): boolean {
    const m = p.members.get(unitUid);
    if (!m) return false;
    p.members.delete(unitUid);
    if (m.host) { const next = p.memberList()[0]; if (next) next.host = true; } // KCnPartyUserManager::DeleteMember: the first in m_mapMember
    this.gs.leaveNot(unitUid, make<KEGS_LEAVE_PARTY_NOT>('KEGS_LEAVE_PARTY_NOT', { m_iLeaveUnitUID: unitUid, m_iPartyUID: p.uid, m_iReason: reason }));
    const not = make<KEGS_LEAVE_PARTY_NOT>('KEGS_LEAVE_PARTY_NOT', {
      m_iLeaveUnitUID: unitUid, m_iNewHostUID: p.hostUid(), m_vecPartyUnitUIDList: p.uidList(), m_iPartyUID: p.uid, m_bExistComeBackUser: false, m_iReason: reason,
    });
    for (const x of p.memberList()) this.gs.leaveNot(x.uid, not);
    this.updateMemberList(p);
    return true;
  }

  /** EPM_LEAVE_PARTY_REQ (L1440) */
  leave(partyUid: bigint, unitUid: bigint, reason: number) {
    const p = this.parties.get(partyUid);
    if (!p) { this.gs.leaveAck(unitUid, { iOK: ERR.ERR_PARTY_01, partyUid, reason }); return; }
    let iOK: number = ERR.NET_OK;
    if (p.members.has(unitUid)) {
      if (!this.leaveMember(p, unitUid, reason)) iOK = ERR.ERR_PARTY_01;
    } else if (p.candidates.has(unitUid)) {
      this.leaveCandidateMember(p, unitUid);
    } else iOK = ERR.ERR_PARTY_01;
    if (reason !== ERR.NOT_LEAVE_PARTY_REASON_05) this.gs.leaveAck(unitUid, { iOK, partyUid, reason });
    if (p.members.size <= CLOSE_PARTY_NUM_MEMBER) { this.closeParty(p, ERR.NOT_CLOSE_PARTY_REASON_01); return; }
    switch (p.state) {
      case PS.CHECK_PLAY_CONDITION: this.checkAllMembersPlayCondition(p); break;
      case PS.ACCEPT_FOR_PLAY: this.checkAllMembersAcceptForPlay(p); break;
      case PS.PREPARE_FOR_PLAY:
        if (p.memberList().every(x => x.checkedGameStart)) { const h = p.host(); if (h) this.gs.gameStartAck(h.uid, { iOK: ERR.ERR_PARTY_23, failUid: 0n, failNick: '', mode: 0, idAndDif: 0 }); }
        break;
    }
  }

  // ------------------------------------------------------------------------------------------------
  // member info / options (L1379, L1626–L1758, L2056–L2403, L2561)

  /** EPM_UPDATE_PARTY_USER_INFO_NOT (L1379): S_WAIT; broadcast; a field change of a non-host resets the ready */
  updateUserInfo(partyUid: bigint, info: { unitUid: bigint; unitClass: number; level: number; state: number; stateCode: number }, changeField: boolean) {
    const p = this.parties.get(partyUid);
    if (!p || p.state !== PS.WAIT) return;
    const m = p.members.get(info.unitUid);
    if (!m) return;
    m.info = { ...m.info, m_cUnitClass: info.unitClass, m_ucLevel: info.level, m_cState: info.state, m_iStateCode: info.stateCode };
    this.broadcast(p, EV.EGS_UPDATE_PARTY_USER_INFO_NOT, {
      m_iUnitUID: info.unitUid, m_cState: info.state, m_iStateCode: info.stateCode, m_cUnitClass: info.unitClass, m_ucLevel: info.level,
    });
    if (changeField && info.unitUid !== p.hostUid()) {
      m.ready = false;
      this.broadcast(p, EV.EGS_PARTY_CHANGE_READY_NOT, { m_UnitUID: info.unitUid, m_bReady: false });
    }
  }

  /** VERIFY_PARTY_STATE_ACK( S_WAIT ) of the option REQs: the party or the ACK error */
  private waitParty(partyUid: bigint): Party | number {
    const p = this.parties.get(partyUid);
    if (!p) return ERR.ERR_PARTY_03;
    return p.state === PS.WAIT ? p : ERR.ERR_WRONG_STATE_00;
  }

  /** EPM_PARTY_CHANGE_READY_REQ (L1626): returns the ACK m_iOK */
  changeReady(partyUid: bigint, unitUid: bigint, ready: boolean): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid === p.hostUid()) return ERR.ERR_PARTY_32;
    const m = p.members.get(unitUid);
    if (!m) return ERR.ERR_PARTY_21;
    m.ready = ready;
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_READY_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(p, EV.EGS_PARTY_CHANGE_READY_NOT, { m_UnitUID: unitUid, m_bReady: ready });
    return ERR.NET_OK;
  }

  /** EPM_PARTY_CHANGE_DUNGEON_REQ (L1669) */
  changeDungeon(partyUid: bigint, unitUid: bigint, g: PartyDungeonInfo): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (!p.members.has(unitUid)) return ERR.ERR_PARTY_03;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_DUNGEON_ACK, { m_iOK: ERR.NET_OK });
    p.dungeonId = g.dungeonId; p.difficulty = g.difficulty; p.mode = g.mode;
    this.broadcast(p, EV.EGS_PARTY_CHANGE_DUNGEON_NOT, { m_iDungeonID: g.dungeonId, m_DifficultyLevel: g.difficulty, m_cDungeonMode: g.mode });
    this.changeAllReady(p, false);
    return ERR.NET_OK;
  }

  /** EPM_PARTY_CHANGE_HOST_REQ (L2056) + EPM_CHECK_PARTY_CHANGE_HOST_ACK (L2116) */
  changeHost(partyUid: bigint, unitUid: bigint, newHostUid: bigint): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    const nh = p.members.get(newHostUid);
    if (!nh) return ERR.ERR_PARTY_27;
    const r = this.gs.checkChangeHost(newHostUid, p.type, p.dungeonInfo());
    if (r !== ERR.NET_OK) return r;
    // KCnPartyUserManager::ChangeHost (the ready flags stay; ChangeAllReady below resets the non-hosts)
    p.members.get(unitUid)!.host = false;
    nh.host = true;
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_HOST_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(p, EV.EGS_PARTY_CHANGE_HOST_NOT, { m_iBeforeUID: unitUid, m_iAfterUID: newHostUid, m_bRegroupParty: false });
    this.changeAllReady(p, false);
    return ERR.NET_OK;
  }

  /** EPM_PARTY_CHANGE_NUM_OF_PER_REQ (L2233) */
  changeNumOfPer(partyUid: bigint, unitUid: bigint, num: number): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    if (p.maxMember === num || p.numTotal() > num) return ERR.ERR_PARTY_28;
    // U1: the original accepts any char; a party of more than PE_MAX_PARTY_NUM (or < 1) is refused like an equal value
    if (num < 1 || num > PARTY_MAX) return ERR.ERR_PARTY_28;
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_NUM_OF_PER_ACK, { m_iOK: ERR.NET_OK });
    p.maxMember = num;
    this.broadcast(p, EV.EGS_PARTY_CHANGE_NUM_OF_PER_NOT, num);
    return ERR.NET_OK;
  }

  /** EPM_PARTY_CHANGE_GET_ITEM_TYPE_REQ (L2310) */
  changeGetItemType(partyUid: bigint, unitUid: bigint, type: number): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_GET_ITEM_TYPE_ACK, { m_iOK: ERR.NET_OK });
    p.itemType = type;
    this.broadcast(p, EV.EGS_PARTY_CHANGE_GET_ITEM_TYPE_NOT, type);
    return ERR.NET_OK;
  }

  /** EPM_PARTY_CHANGE_CHECK_MIN_LEVEL_REQ (L2561) */
  changeCheckMinLevel(partyUid: bigint, unitUid: bigint, check: boolean, dungeonMinLevel: (idAndDif: number) => number): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    if (p.checkLowLevel === check) return ERR.ERR_PARTY_43;
    // KCnPartyUserManager::CheckPartyMinLevel: every member at least the dungeon's min level − 2
    if (check) {
      const min = dungeonMinLevel(p.dungeonId + p.difficulty) - 2;
      if (p.memberList().some(m => m.info.m_ucLevel < min)) return ERR.ERR_CHANGE_PARTY_MIN_LEVEL_CHECK_FAILE;
    }
    this.gs.send(unitUid, EV.EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_ACK, { m_iOK: ERR.NET_OK });
    p.checkLowLevel = check;
    this.broadcast(p, EV.EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_NOT, check);
    return ERR.NET_OK;
  }

  /** EPM_PARTY_BAN_USER_REQ (L2341) */
  ban(partyUid: bigint, unitUid: bigint, banUid: bigint): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (unitUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    if (!p.members.has(banUid)) return ERR.ERR_ROOM_17;
    this.gs.send(unitUid, EV.EGS_PARTY_BAN_USER_ACK, { m_iOK: ERR.NET_OK });
    this.gs.banNot(banUid, p.uid);
    this.leaveMember(p, banUid, ERR.NOT_LEAVE_PARTY_REASON_07);
    if (p.members.size <= CLOSE_PARTY_NUM_MEMBER) this.closeParty(p, ERR.NOT_CLOSE_PARTY_REASON_01);
    return ERR.NET_OK;
  }

  // ------------------------------------------------------------------------------------------------
  // party dungeon start (L1759–L2055, L506–L750)

  /** EPM_PARTY_GAME_START_REQ (L1759): returns the EPM_PARTY_GAME_START_ACK error (NET_OK = the check started) */
  gameStart(partyUid: bigint, hostUid: bigint): number {
    const p = this.waitParty(partyUid);
    if (typeof p === 'number') return p;
    if (hostUid !== p.hostUid()) return ERR.ERR_PARTY_26;
    if (p.members.size <= 1) return ERR.ERR_BATTLEFIELD_09;
    p.timerAt = this.now();
    p.state = PS.CHECK_PLAY_CONDITION;
    for (const m of p.memberList()) m.checkedPlay = false;
    // EPM_CHECK_DUNGEON_GAME_PLAY_CONDITION_REQ to every member, the ACKs come back in UID order
    for (const m of p.memberList()) {
      if (p.state !== PS.CHECK_PLAY_CONDITION) break;
      const r = this.gs.checkPlayCondition(m.uid, p.dungeonInfo());
      this.checkPlayConditionAck(p, m.uid, r.iOK, r.nick);
    }
    return ERR.NET_OK;
  }

  /** EPM_CHECK_DUNGEON_GAME_PLAY_CONDITION_ACK (L1826) */
  private checkPlayConditionAck(p: Party, unitUid: bigint, iOK: number, nick: string) {
    if (p.state !== PS.CHECK_PLAY_CONDITION) return;
    if (iOK !== ERR.NET_OK) return this.failPlayCondition(p, iOK, unitUid, nick);
    const m = p.members.get(unitUid);
    if (!m) return;
    m.checkedPlay = true;
    this.checkAllMembersPlayCondition(p);
  }

  /** KCnParty::CheckAllMembersPlayCondition (L506) */
  private checkAllMembersPlayCondition(p: Party) {
    if (p.state !== PS.CHECK_PLAY_CONDITION || !p.memberList().every(m => m.checkedPlay)) return;
    const host = p.host();
    if (!host) return;
    this.changeAllReady(p, false);
    for (const m of p.memberList()) { m.checkedGameStart = false; m.checkedPlay = false; }
    p.timerAt = this.now();
    p.state = PS.ACCEPT_FOR_PLAY;
    this.gs.gameStartAck(host.uid, { iOK: ERR.NET_OK, failUid: 0n, failNick: '', mode: 0, idAndDif: 0 });
    this.broadcast(p, EV.EGS_PARTY_GAME_START_OPINION_CHECK_NOT, { m_iDungeonID: p.dungeonId, m_cDifficultyLevel: p.difficulty, m_cDungeonMode: p.mode });
  }

  /** KCnParty::FailProcessPlayCondition (L566) */
  private failPlayCondition(p: Party, iOK: number, failUid = 0n, failNick = '') {
    if (p.state !== PS.CHECK_PLAY_CONDITION) return;
    p.state = PS.WAIT;
    for (const m of p.memberList()) m.checkedPlay = false;
    const host = p.host();
    if (host) this.gs.gameStartAck(host.uid, { iOK, failUid, failNick, mode: p.mode, idAndDif: p.dungeonId + p.difficulty });
  }

  /** EPM_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT (L1855) */
  opinionReply(partyUid: bigint, unitUid: bigint, accept: boolean) {
    const p = this.parties.get(partyUid);
    if (!p || p.state !== PS.ACCEPT_FOR_PLAY) return;
    if (!accept) return this.failAcceptForPlay(p, ERR.NOT_PARTY_GAME_START_FAILED_00, unitUid);
    const m = p.members.get(unitUid);
    if (!m) return;
    m.ready = true; // ChangeReady( true ) (no NOT)
    this.checkAllMembersAcceptForPlay(p);
  }

  /** KCnParty::CheckAllMembersAcceptForPlay (L679): everybody ready → S_PREPARE_FOR_PLAY, EPM_CHECK_FOR_PARTY_GAME_START_REQ */
  private checkAllMembersAcceptForPlay(p: Party) {
    if (p.state !== PS.ACCEPT_FOR_PLAY || !p.memberList().every(m => m.host || m.ready)) return;
    p.timerAt = this.now();
    p.state = PS.PREPARE_FOR_PLAY;
    for (const m of p.memberList()) m.checkedGameStart = false;
    for (const m of p.memberList()) {
      if (p.state !== PS.PREPARE_FOR_PLAY) break;
      this.checkForPartyGameStartAck(p, m.uid, this.gs.checkForPartyGameStart(m.uid, p.uid, p.dungeonInfo()));
    }
  }

  /** KCnParty::FailProcessAcceptForPlay (L712) */
  private failAcceptForPlay(p: Party, reason: number, failUid = 0n) {
    if (p.state !== PS.ACCEPT_FOR_PLAY) return;
    p.state = PS.WAIT;
    this.broadcast(p, EV.EGS_PARTY_GAME_START_FAILED_NOT, { m_iReason: reason, m_iFailUnitUID: failUid });
  }

  /** KCnParty::FailProcessPrepareForPlay (L732) */
  private failPrepareForPlay(p: Party, reason: number) {
    if (p.state !== PS.PREPARE_FOR_PLAY) return;
    p.state = PS.WAIT;
    this.broadcast(p, EV.EGS_PARTY_GAME_START_FAILED_NOT, { m_iReason: reason, m_iFailUnitUID: 0n });
  }

  /** EPM_CHECK_FOR_PARTY_GAME_START_ACK (L1881): all checked → S_WAIT, playing, EPM_PARTY_OPEN_DUNGEON_ROOM_NOT to the host */
  private checkForPartyGameStartAck(p: Party, unitUid: bigint, iOK: number) {
    if (p.state !== PS.PREPARE_FOR_PLAY) return;
    const m = p.members.get(unitUid);
    const host = p.host();
    if (!m || !host) return;
    if (iOK !== ERR.NET_OK) return this.failPrepareForPlay(p, ERR.ERR_PARTY_23); // the GS answered ERR_UNKNOWN
    m.checkedGameStart = true;
    if (!p.memberList().every(x => x.checkedGameStart)) return;
    p.state = PS.WAIT;
    p.playing = true; // SetPlaying( true ) before the room answers
    this.gs.openDungeonRoom(host.uid, p, p.uidList());
  }

  /** EPM_END_GAME_NOT (L2035): from the host only → ready reset, not playing */
  endGame(partyUid: bigint, unitUid: bigint) {
    const p = this.parties.get(partyUid);
    if (!p || p.state !== PS.WAIT || unitUid !== p.hostUid()) return;
    this.changeAllReady(p, false);
    p.playing = false;
  }

  /** U1: the room could not be opened (ERM_PARTY_OPEN_DUNGEON_ROOM_ACK error) → not playing */
  roomOpenFailed(partyUid: bigint) { const p = this.parties.get(partyUid); if (p) p.playing = false; }

  // ------------------------------------------------------------------------------------------------
  // Tick (KCnParty::Tick L179 + KCnPartyUserManager::Tick L25)

  tick() {
    const now = this.now();
    for (const p of [...this.parties.values()]) {
      try { this.tickParty(p, now); } catch (e) { log.error(`party ${p.uid} tick:`, e); }
    }
  }

  private tickParty(p: Party, now: number) {
    // candidates whose invite timed out: the inviter gets EGS_INVITE_PARTY_DENY_NOT( ERR_PARTY_19 )
    for (const [uid, c] of [...p.candidates]) {
      if (now - c.since <= PARTY_INVITE_TIME_LIMIT_MS) continue;
      const inviter = p.members.get(c.invitedBy);
      if (inviter) this.gs.send(inviter.uid, EV.EGS_INVITE_PARTY_DENY_NOT, { m_iDenyReasonNetError: ERR.ERR_PARTY_19, m_iUnitUID: uid });
      this.leaveCandidateMember(p, uid);
    }
    const elapsed = now - p.timerAt;
    switch (p.state) {
      case PS.MAKING: if (elapsed > PARTY_INVITE_TIME_LIMIT_MS) this.closeParty(p, ERR.NOT_CLOSE_PARTY_REASON_02); break;
      case PS.CHECK_PLAY_CONDITION: if (elapsed > CHECK_PLAY_CONDITION_MS) this.failPlayCondition(p, ERR.ERR_PARTY_45); break;
      case PS.ACCEPT_FOR_PLAY: if (elapsed > ACCEPT_FOR_PLAY_MS) this.failAcceptForPlay(p, ERR.NOT_PARTY_GAME_START_FAILED_01); break;
      case PS.PREPARE_FOR_PLAY: if (elapsed > PREPARE_FOR_PLAY_MS) this.failPrepareForPlay(p, ERR.ERR_PARTY_23); break;
    }
  }

  start(intervalMs = 200) { this.timer ??= setInterval(() => this.tick(), intervalMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.parties.clear(); }
}
