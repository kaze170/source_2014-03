/**
 * In-process CenterServer PvP room (doc 18; 99 U20): KPvPRoom + KRoom + KRoomUserManager + KRoomSlot + KResultProcess
 * (Result_TEAM / Result_SURVIVAL / Result_TEAM_DEATH / *_BREAK / DecidePVPWinTeam), the PvP part of the GS room list
 * (KRoomListManager / KPVPList) and the room list templets of TW RoomListData.lua.
 *
 * Like room.ts, the GS side (VERIFY_STATE, repeat filter, ERM_* → EGS_*) stays in gameserver.ts and the room talks
 * back through one `PvpLink` per member, in the order the Center → GS messages arrive.
 *
 * Not in v1 (doc 18 §7 M6-*): observers, match making / official matches (MatchType is always MT_NONE, so the
 * reward formulas take their "else" branches), rematch, item mode drops, PvP NPCs, the revenge buff, PC-bang / event
 * / premium bonuses, PVP_USER_STATISTICS, quest / title / guild / pet hooks, trade, zombie / lan-bug checks.
 */
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type {
  KRoomInfo, KRoomSlotInfo, KRoomUserInfo, KEGS_STATE_CHANGE_GAME_START_NOT, KEGS_PLAY_START_NOT, KEGS_GAME_LOADING_NOT,
  KEGS_LEAVE_ROOM_NOT, KEGS_LEAVE_ROOM_ACK, KEGS_USER_UNIT_DIE_REQ, KEGS_USER_UNIT_DIE_NOT, KEGS_END_GAME_NOT,
  KEGS_END_GAME_PVP_RESULT_DATA_NOT, KPVPUnitResultInfo, KEGS_RESULT_ALL_UNIT_SUCCESS_NOT, KEGS_CURRENT_KILL_SCORE_NOT,
  KEGS_CURRENT_TEAM_KILL_SCORE_NOT, KEGS_CHANGE_TEAM_NOT, KEGS_LEAVE_GAME_NOT, KEGS_JOIN_ROOM_NOT, KEGS_ROOM_LIST_ACK,
  KEGS_ROOM_LIST_REQ, KPVPChannelInfo,
} from '../proto/gen/types';
import { RS, RUS, SS, RT, LOADING_TIME_OUT_MS, PLAY_TIME_NOTIFY_GAP, OBSERVER_SLOTS } from './room';
import { kFactorIncrement, ratingIncrement, rPointResult, aPointResult, expResult, RPOINT_PENALTY, aPointPenalty, MT } from './pvp';
import { makeRoomUid } from './room';
import { logger } from '../util/log';

const log = logger('pvproom');

// ---- constants -----------------------------------------------------------------------------------

/** CXSLRoom::PVP_GAME_TYPE */
export const PGT = { TEAM: 0, TEAM_DEATH: 1, SURVIVAL: 2 } as const;
/** KPVPChannelInfo::PVP_CHANNEL_CLASS */
export const PCC = { NONE: -1, RECRUIT: 0, E1: 1, E2: 2, E3: 3, FREE: 9, TOURNAMENT: 10, PLAY: 11, OFFICIAL: 12 } as const;
/** CXSLRoom::TEAM_NUM */
export const PTN = { NONE: -1, RED: 0, BLUE: 1 } as const;
/** KRoomList::ROOM_LIST_TYPE (TW RoomListData.lua) */
export const RLT = { PVP: 1, FREE_PVP: 2, SQUARE: 3 } as const;
export const PVP_SLOTS = 8;
/** SEnum::PE_PVP_LIMIT_LEVEL (Enum.h L144) */
export const PE_PVP_LIMIT_LEVEL = 3;
/** SEnum::ET_PVP_DRAWN_TIME (Enum.h L86): earlier than this a one-team end is a draw */
export const ET_PVP_DRAWN_TIME = 30;
/** RoomListManager.h L15 */
export const PVP_PAGE_NUM = 12;
/** KPvPRoom::CheckEndPlay: ReserveEndPlay → EndPlay after 3 s */
export const PVP_END_PLAY_DELAY_MS = 3000;
/** SEnum::DI_TUTORIAL_ELSWORD (DungeonEnum.h L30): KPvPRoom::SetRoomInfo's m_iDungeonID */
export const PVP_DUNGEON_ID = 30030;
/** CXSLUnit::PE_END */
const PE_END = 3300;
const UAL_GM = 2, UAL_DEVELOPER = 3;

/** TW RoomListData.lua (PVP_EMBLEM PE_RECRUIT is not defined → 0; PE_END 3300) */
export interface RoomListTemplet { id: number; type: number; cls: number; minVP: number; maxVP: number }
export const PVP_ROOM_LISTS: RoomListTemplet[] = [
  { id: 3, type: RLT.FREE_PVP, cls: PCC.FREE, minVP: 0, maxVP: PE_END },
  { id: 4, type: RLT.FREE_PVP, cls: PCC.TOURNAMENT, minVP: 0, maxVP: PE_END },
  { id: 5, type: RLT.FREE_PVP, cls: PCC.PLAY, minVP: 0, maxVP: PE_END },
  { id: 6, type: RLT.PVP, cls: PCC.RECRUIT, minVP: 0, maxVP: -1 },
  { id: 7, type: RLT.PVP, cls: PCC.E1, minVP: 0, maxVP: -1 },
  { id: 8, type: RLT.PVP, cls: PCC.E2, minVP: 0, maxVP: -1 },
  { id: 9, type: RLT.PVP, cls: PCC.E3, minVP: 0, maxVP: PE_END - 1 },
  { id: 10, type: RLT.PVP, cls: PCC.OFFICIAL, minVP: 0, maxVP: PE_END - 1 },
];
export const PVP_OFFICIAL_LIST_ID = 10;
export const roomListTemplet = (id: number) => PVP_ROOM_LISTS.find(t => t.id === id);
/** FREE / PLAY / TOURNAMENT channels: every reward is 0 (KPvPRoom::EndPlay L368) */
export const isNoRewardChannel = (cls: number) => cls === PCC.FREE || cls === PCC.PLAY || cls === PCC.TOURNAMENT;

/** CXSLRoom::IsValidWinKillNum (XSLRoom.cpp L11) */
export function isValidWinKillNum(gameType: number, n: number): boolean {
  switch (gameType) {
    case PGT.TEAM: return n === 0;
    case PGT.TEAM_DEATH: return n >= 4 && n <= 28 && n % 4 === 0;
    case PGT.SURVIVAL: return n === 3 || n === 6 || n === 9 || n === 12;
  }
  return false;
}
/** CXSLRoom::IsValidPvpPlayTime (XSLRoom.cpp L72) */
export function isValidPvpPlayTime(gameType: number, t: number): boolean {
  switch (gameType) {
    case PGT.TEAM: return [50, 200, 300, 400].includes(t);
    case PGT.TEAM_DEATH: case PGT.SURVIVAL: return [50, 200, 500, 800, 1100].includes(t);
  }
  return false;
}

/** CALCULATE_REBIRTH_TIME (TW PvPDropTable.lua L27) */
export function rebirthTime(myTeamKill: number, enemyTeamKill: number, rebirthRing: boolean): number {
  let t = Math.max(0, Math.min(30, 15 + (myTeamKill - enemyTeamKill) * 3));
  if (rebirthRing) t = t <= 4 ? 0 : t - 4;
  return t;
}

// ---- links / deps --------------------------------------------------------------------------------

/** ERM_UPDATE_PVP_UNIT_INFO_NOT as the GS uses it (KERM_UPDATE_PVP_UNIT_INFO_NOT) */
export interface UpdatePvpUnitInfo {
  exp: number;
  rating: number;
  rpoint: number;
  apoint: number;
  kFactorIncrement: number;
  win: number;
  lose: number;
  officialMatch: boolean;
  outRoom: boolean;
  memberCount: number;
  playTime: number;
}

export interface PvpLink {
  /** ACK/NOT whose GS handler only forwards it */
  send(id: number, body?: unknown): void;
  /** ERM_GAME_START_NOT → EGS_STATE_CHANGE_GAME_START_NOT (GS fills m_iSpirit) */
  gameStartNot(not: KEGS_STATE_CHANGE_GAME_START_NOT): void;
  /** ERM_PLAY_START_NOT → EGS_PLAY_START_NOT */
  playStartNot(not: KEGS_PLAY_START_NOT): void;
  /** ERM_GAME_LOADING_TIME_OUT_NOT (the room already removed the user) */
  loadingTimeOut(): void;
  /** ERM_BAN_USER_NOT: SetRoomUID(0), I_TO_FIELD_MAP, EGS_BAN_USER_NOT */
  banned(): void;
  /** ERM_UPDATE_PVP_UNIT_INFO_NOT: AddExp, UpdatePvpResult, level up, EGS_UPDATE_UNIT_INFO_NOT */
  updatePvpUnitInfo(info: UpdatePvpUnitInfo): void;
}

export interface PvpRoomDeps {
  relayIP: string;
  relayPort: number;
  cnIP: string;
  /** KGameSysVal::GetLimitsLevel (level cap → no PvP EXP) */
  limitsLevel: number;
  /** KPvpMatchResultTable::GetExpByLevel */
  pvpExpByLevel?: (level: number) => number;
  /** rand() (quick join) */
  rand?: () => number;
  now?: () => number;
}

// ---- room user / slot ----------------------------------------------------------------------------

export class PvpRoomUser {
  state: number = RUS.INIT;
  host = false;
  ready = false;
  pitIn = false;
  trade = false;
  loadingProgress = 0;
  loadingSince = 0;
  die = false;
  kill = 0;
  mdKill = 0;
  death = 0;
  /** SetHP (MY_USER_UNIT_INFO_TO_SERVER) */
  hp = 0;
  hpReported = false;
  resultSuccess = false;
  intrude = false;
  /** SetRebirthPos */
  rebirthPos = 0;
  constructor(public info: KRoomUserInfo, readonly link: PvpLink, public slot: number) {}
  get uid() { return this.info.m_nUnitUID; }
  get authLevel() { return this.info.m_cAuthLevel; }
  get level() { return this.info.m_ucLevel; }
  isPlaying() { return this.state === RUS.LOAD || this.state === RUS.PLAY; }
  isReady() { return (this.host || this.ready) && !this.trade; }
  isLoadingTimeOut(now: number) { return this.authLevel < 1 && this.state === RUS.LOAD && now - this.loadingSince >= LOADING_TIME_OUT_MS; }
  /** KRoomUser::GetPercentHP: int( HP · 100 / BaseHP ) */
  percentHP(): number { const b = this.info.m_kGameStat.m_iBaseHP; return b > 0 ? Math.trunc(this.hp * 100 / b) : 0; }
  resetPlay() { this.kill = 0; this.mdKill = 0; this.death = 0; this.die = false; this.hp = 0; this.hpReported = false; this.resultSuccess = false; this.intrude = false; }
}

interface Slot { user?: PvpRoomUser; open: boolean; team: number }

function emptySlotInfo(index: number, state: number, team: number): KRoomSlotInfo {
  return make<KRoomSlotInfo>('KRoomSlotInfo', { m_Index: index, m_SlotState: state, m_TeamNum: team });
}

interface Rebirth { uid: bigint; delay: number; at: number; ready: boolean; pos: number }

/** the result one user gets (KPVPUnitResultInfo + what the UPDATE NOT needs) */
interface UnitResult { r: KPVPUnitResultInfo; hp: number; level: number; slot: number }

// ---- the room ------------------------------------------------------------------------------------

export class PvpRoom {
  readonly roomType = RT.PVP;
  state: number = RS.INIT;
  name = '';
  password = '';
  isPublic = true;
  teamBalance = false;
  roomListId = 0;
  channelClass: number = PCC.NONE;
  gameType: number = PGT.TEAM;
  itemMode = false;
  winKillNum = 0;
  playTimeLimit = 0;
  worldId = 0;
  showMapWorldId = 0;
  canIntrude = false;
  matchType: number = MT.NONE;
  readonly slots: Slot[] = Array.from({ length: PVP_SLOTS }, () => ({ open: true, team: PTN.RED }));
  /** m_mapTeamNumKill */
  readonly teamKill = new Map<number, number>();
  rebirth: Rebirth[] = [];
  /** KRoom::m_fRemainingPlayTime (−1 before StartPlay) */
  remaining = -1;
  private playTimeNotAt = 0;
  private startPlayAt = 0;
  /** ReserveEndPlay: m_bEndPlay + TM_DELAY_PACKET */
  endPlayReserved = false;
  private endPlayAt = 0;
  /** the last END_GAME_PVP_RESULT_DATA_NOT (tests / logs) */
  lastResult?: KEGS_END_GAME_PVP_RESULT_DATA_NOT;
  readonly now: () => number;
  /** creation order (KPVPList::PreInsertVector: newest first) */
  constructor(readonly uid: bigint, readonly deps: PvpRoomDeps, readonly seq = 0) {
    this.now = deps.now ?? Date.now;
  }

  members(): PvpRoomUser[] { return this.slots.flatMap(s => (s.user ? [s.user] : [])); }
  user(unitUid: bigint): PvpRoomUser | undefined { return this.members().find(m => m.uid === unitUid); }
  isEmpty() { return this.members().length === 0; }
  playing() { return this.members().filter(m => m.isPlaying()); }
  teamOf(m: PvpRoomUser) { return this.slots[m.slot]!.team; }
  numOpenSlot() { return this.slots.filter(s => s.open).length; }
  isFull() { return this.members().length >= this.numOpenSlot(); }
  checkAuthLevel(unitUid: bigint) { const a = this.user(unitUid)?.authLevel ?? 0; return a >= UAL_GM && a <= UAL_DEVELOPER; }
  broadcast(id: number, body?: unknown) { for (const m of this.members()) m.link.send(id, body); }
  teamScore(team: number) { return this.teamKill.get(team) ?? 0; }

  // ------------------------------------------------------------------------------------------------
  // GetRoomInfo / GetRoomSlotInfo

  /** KRoom::GetRoomInfo (Room.cpp L225): m_iPVPChannelClass is not set (−1) */
  roomInfo(): KRoomInfo {
    return make<KRoomInfo>('KRoomInfo', {
      m_RoomType: RT.PVP, m_RoomUID: this.uid, m_uiRoomListID: this.roomListId, m_RoomName: this.name, m_RoomState: this.state,
      m_bPublic: this.isPublic, m_bTeamBalance: this.teamBalance, m_wstrPassword: this.password,
      m_MaxSlot: this.numOpenSlot(), m_JoinSlot: this.members().length,
      m_wstrUDPRelayIP: this.deps.relayIP, m_usUDPRelayPort: this.deps.relayPort, m_bStartedByAutoParty: false,
      m_PVPGameType: this.gameType, m_bIsItemMode: this.itemMode, m_iPVPChannelClass: -1, m_WinKillNum: this.winKillNum,
      m_bCanIntrude: this.canIntrude, m_fPlayTime: this.playTimeLimit, m_WorldID: this.worldId, m_ShowPvpMapWorldID: this.showMapWorldId,
      m_DifficultyLevel: 0, m_iDungeonID: PVP_DUNGEON_ID, m_cGetItemType: 0, m_cDungeonMode: 0,
      m_iPartyUID: 0n, m_iBattleFieldID: 0, m_mapAllPlayersSelectedMap: new Map(), m_bDefenceDungeonOpen: false,
    });
  }
  /** KPvPRoom::SendRoomListInfo: the room list copy carries the channel class */
  listInfo(): KRoomInfo { return { ...this.roomInfo(), m_iPVPChannelClass: this.channelClass }; }

  /** KRoomSlot::GetSlotInfo: closed → SS_CLOSE, empty → SS_EMPTY, else SS_WAIT + (state − S_INIT) (≤ SS_PLAY) */
  slotInfo(): KRoomSlotInfo[] { return this.slots.map((_, i) => this.slotInfoOf(i)); }
  slotInfoOf(i: number): KRoomSlotInfo {
    const s = this.slots[i]!;
    const m = s.user;
    if (!m) return emptySlotInfo(i, s.open ? SS.EMPTY : SS.CLOSE, s.team);
    return {
      m_Index: i, m_SlotState: Math.min(SS.PLAY, SS.WAIT + (m.state - RUS.INIT)), m_bHost: m.host, m_bReady: m.ready,
      m_bPitIn: m.pitIn, m_bTrade: m.trade, m_TeamNum: s.team, m_kRoomUserInfo: m.info,
    };
  }
  observerSlotInfo(): KRoomSlotInfo[] { return Array.from({ length: OBSERVER_SLOTS }, (_, i) => emptySlotInfo(i, SS.EMPTY, 0)); }

  // ------------------------------------------------------------------------------------------------
  // room members (KRoomUserManager)

  /** KRoomSlot::AssignTeam (RoomSlot.cpp L27) */
  private assignTeam() {
    this.slots.forEach((s, i) => { s.team = this.gameType === PGT.SURVIVAL ? i : (Math.trunc(i / 4) === 0 ? PTN.RED : PTN.BLUE); });
  }

  /** KRoomUserManager::FindEmptySlot (L4399): consider the team → the team with the most empty slots, its first one */
  private findEmptySlot(considerTeam: boolean): number {
    const empty = (s: Slot) => s.open && !s.user;
    if (considerTeam) {
      const count = new Map<number, number>();
      for (const s of this.slots) count.set(s.team, (count.get(s.team) ?? 0) + (empty(s) ? 1 : 0));
      let best = -1, bestN = 0;
      for (const [t, n] of [...count].sort((a, b) => a[0] - b[0])) if (n > bestN) { best = t; bestN = n; }
      if (best < 0) return -1;
      return this.slots.findIndex(s => s.team === best && empty(s));
    }
    return this.slots.findIndex(empty);
  }

  /** KRoomUserManager::EnterRoom (L670): BaseHP ≤ 0 fails; the first user is host (SetHost also sets ready) */
  private enterRoom(info: KRoomUserInfo, link: PvpLink): PvpRoomUser | undefined {
    if (info.m_kGameStat.m_iBaseHP <= 0 || this.user(info.m_nUnitUID)) return undefined;
    const i = this.findEmptySlot(this.gameType !== PGT.SURVIVAL);
    if (i < 0) return undefined;
    const m = new PvpRoomUser(info, link, i);
    if (!this.members().some(x => x.host)) { m.host = true; m.ready = true; }
    this.slots[i]!.user = m;
    return m;
  }

  /** KRoomUserManager::LeaveRoom (L912) + AppointNewHost (L4498) */
  private removeUser(unitUid: bigint): boolean {
    const m = this.user(unitUid);
    if (!m) return false;
    this.slots[m.slot]!.user = undefined;
    this.rebirth = this.rebirth.filter(r => r.uid !== unitUid); // DelRebirth
    if (m.host) { m.host = false; this.appointNewHost(); }
    return true;
  }

  /** AppointNewHost: a playing member first, otherwise the first one (ping / zombie are not kept in v1) */
  private appointNewHost(exclude?: bigint) {
    const rest = this.members().filter(x => x.uid !== exclude);
    const next = rest.find(x => x.isPlaying()) ?? rest[0];
    if (!next) return;
    for (const x of this.members()) x.host = false;
    next.host = true; next.ready = true;
  }

  /** KRoomUserManager::ChangeTeam (L1100): same team → true; else the first open empty slot of that team */
  private changeTeam(m: PvpRoomUser, team: number): boolean {
    if (this.teamOf(m) === team) return true;
    const i = this.slots.findIndex(s => s.team === team && s.open && !s.user);
    if (i < 0) return false;
    this.slots[m.slot]!.user = undefined;
    m.slot = i;
    this.slots[i]!.user = m;
    return true;
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_OPEN_PVP_ROOM_REQ (PvPRoom.cpp L1761)

  open(req: KRoomInfo, info: KRoomUserInfo, link: PvpLink): { iOK: number; cnIP: string } {
    if (this.state !== RS.INIT) return { iOK: ERR.ERR_ROOM_09, cnIP: '' };
    // KPvPRoom::SetRoomInfo (L148)
    this.roomListId = req.m_uiRoomListID;
    this.name = req.m_RoomName;
    this.isPublic = req.m_bPublic;
    this.teamBalance = req.m_bTeamBalance;
    this.password = req.m_wstrPassword;
    this.gameType = req.m_PVPGameType;
    this.winKillNum = req.m_WinKillNum;
    this.playTimeLimit = req.m_fPlayTime;
    this.worldId = req.m_WorldID;
    this.showMapWorldId = req.m_ShowPvpMapWorldID;
    this.canIntrude = req.m_bCanIntrude;
    this.channelClass = req.m_iPVPChannelClass;
    this.itemMode = this.gameType === PGT.SURVIVAL ? true : req.m_bIsItemMode;
    this.matchType = MT.NONE;
    this.assignTeam();
    if (this.channelClass === PCC.TOURNAMENT && this.gameType !== PGT.SURVIVAL) for (const i of [2, 3, 6, 7]) this.slots[i]!.open = false;
    if (!this.enterRoom(info, link)) return { iOK: ERR.ERR_ROOM_30, cnIP: '' };
    this.state = RS.WAIT;
    return { iOK: ERR.NET_OK, cnIP: this.checkAuthLevel(info.m_nUnitUID) ? this.deps.cnIP : '' };
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_JOIN_ROOM_REQ (Room.cpp L899)

  /** returns the error of the join; on NET_OK the caller sends the ACK, then calls joinNot() */
  join(info: KRoomUserInfo, link: PvpLink, password: string, invitation: boolean): number {
    if (!([RS.WAIT, RS.LOAD, RS.PLAY, RS.RESULT] as number[]).includes(this.state)) return ERR.ERR_ROOM_09;
    if (this.state !== RS.WAIT && this.isAbleToIntrude() !== ERR.NET_OK) return ERR.ERR_ROOM_09;
    if (this.isFull()) return ERR.ERR_ROOM_03;
    if (!this.isPublic && !invitation && this.password !== password) return ERR.ERR_ROOM_04;
    if (this.channelClass === PCC.OFFICIAL) return ERR.ERR_ROOM_53;
    if (!this.enterRoom(info, link)) return ERR.ERR_ROOM_30;
    return ERR.NET_OK;
  }
  /** ERM_JOIN_ROOM_NOT{ joined slot } to everybody */
  joinNot(unitUid: bigint) {
    const m = this.user(unitUid);
    if (!m) return;
    const not: KEGS_JOIN_ROOM_NOT = { m_JoinSlot: this.slotInfoOf(m.slot), m_StartPosIndex: 0 };
    this.broadcast(EV.EGS_JOIN_ROOM_NOT, not);
  }

  /** KPvPRoom::IsAbleToIntrude: NET_OK or the error (TEAM never; the end is near; the time is nearly over) */
  isAbleToIntrude(): number {
    if (this.gameType === PGT.TEAM) return ERR.ERR_ROOM_29;
    if (this.state === RS.RESULT) return ERR.ERR_ROOM_29;
    if (this.state === RS.PLAY) {
      if (this.endPlayReserved) return ERR.ERR_ROOM_29;
      if (this.channelClass !== PCC.PLAY) {
        const maxKill = this.gameType === PGT.TEAM_DEATH
          ? Math.max(this.teamScore(PTN.RED), this.teamScore(PTN.BLUE))
          : this.members().reduce((a, x) => Math.max(a, x.kill), 0);
        if (this.winKillNum - maxKill <= 1) return ERR.ERR_ROOM_29;
      }
      if (this.remaining >= 0 && this.remaining <= LOADING_TIME_OUT_MS / 1000) return ERR.ERR_ROOM_33;
    }
    return ERR.NET_OK;
  }

  // ------------------------------------------------------------------------------------------------
  // WAIT-state options (host)

  private hostAck(unitUid: bigint, ackId: number, states: number[] = [RS.WAIT]): PvpRoomUser | undefined {
    const m = this.user(unitUid);
    if (!m) return undefined;
    if (!states.includes(this.state)) { m.link.send(ackId, { m_iOK: ERR.ERR_ROOM_09 }); return undefined; }
    if (!m.host) { m.link.send(ackId, { m_iOK: ERR.ERR_ROOM_08 }); return undefined; }
    return m;
  }

  /** ERM_BAN_USER_REQ (Room.cpp L1039) */
  ban(unitUid: bigint, target: bigint): void {
    const m = this.hostAck(unitUid, EV.EGS_BAN_USER_ACK);
    if (!m) return;
    const t = this.user(target);
    if (!t || !this.removeUser(target)) return m.link.send(EV.EGS_BAN_USER_ACK, { m_iOK: ERR.ERR_SLOT_05 });
    m.link.send(EV.EGS_BAN_USER_ACK, { m_iOK: ERR.NET_OK });
    t.link.banned();
    this.afterLeave([target], 0);
  }

  /** ERM_CHANGE_READY_REQ (Room.cpp L1146) */
  changeReady(unitUid: bigint, ready: boolean): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.WAIT) return m.link.send(EV.EGS_CHANGE_READY_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    m.ready = ready;
    m.link.send(EV.EGS_CHANGE_READY_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_CHANGE_READY_NOT, { m_UnitUID: unitUid, m_bReady: ready });
  }

  /** ERM_CHANGE_PITIN_REQ (Room.cpp L1173) */
  changePitIn(unitUid: bigint, pitIn: boolean): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.WAIT) return m.link.send(EV.EGS_CHANGE_PITIN_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    m.pitIn = pitIn;
    m.link.send(EV.EGS_CHANGE_PITIN_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_CHANGE_PITIN_NOT, { m_UnitUID: unitUid, m_bPitIn: pitIn });
  }

  /** ERM_CHANGE_TEAM_REQ (PvPRoom.cpp L3423) */
  changeTeamReq(unitUid: bigint, team: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_CHANGE_TEAM_ACK, { m_iOK: iOK });
    if (!([RS.WAIT, RS.LOAD, RS.PLAY] as number[]).includes(this.state)) return ack(ERR.ERR_ROOM_09);
    if (this.isAbleToIntrude() !== ERR.NET_OK && this.state !== RS.WAIT) return ack(ERR.ERR_ROOM_09);
    if (!this.changeTeam(m, team)) return ack(ERR.ERR_SLOT_01);
    ack(ERR.NET_OK);
    const not: KEGS_CHANGE_TEAM_NOT = { m_UnitUID: unitUid, m_TeamNum: this.teamOf(m), m_SwapSlotIndex: m.slot };
    this.broadcast(EV.EGS_CHANGE_TEAM_NOT, not);
  }

  /** ERM_CHANGE_SLOT_OPEN_REQ (PvPRoom.cpp L2545) */
  changeSlotOpen(unitUid: bigint, index: number, slotState: number): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_SLOT_OPEN_ACK);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_CHANGE_SLOT_OPEN_ACK, { m_iOK: iOK });
    if (this.channelClass === PCC.TOURNAMENT) return ack(ERR.ERR_SLOT_02);
    const s = this.slots[index];
    const teamMode = this.gameType === PGT.TEAM || this.gameType === PGT.TEAM_DEATH;
    let balance = -1;
    if (!s || (slotState !== SS.EMPTY && slotState !== SS.CLOSE)) return ack(ERR.ERR_SLOT_02);
    const open = slotState === SS.EMPTY;
    if (teamMode) {
      // Open/CloseSlotTeam (RoomUserManager.cpp L3092 / L3166): the first slot of the other half in the same state too
      balance = 0;
      if (open ? (s.open || !!s.user) : (!s.open || !!s.user)) return ack(ERR.ERR_SLOT_02);
      const half = PVP_SLOTS / 2;
      const [from, to] = half > index ? [half, PVP_SLOTS] : [0, half];
      let j = from;
      for (; j < to; j++) { const o = this.slots[j]!; if (open ? (!o.open && !o.user) : (o.open && !o.user)) break; }
      if (j >= to) return ack(ERR.ERR_SLOT_02);
      balance = j;
      s.open = open; this.slots[j]!.open = open;
    } else if (open) {
      s.open = true; // KRoomSlot::Open: opened / occupied → true
    } else {
      if (s.user) return ack(ERR.ERR_SLOT_02); // KRoomSlot::Close of an occupied slot fails
      s.open = false;
    }
    ack(ERR.NET_OK);
    this.broadcast(EV.EGS_CHANGE_SLOT_OPEN_NOT, { m_SlotIndex: index, m_SlotState: slotState, m_TeamBalanceSlotIndex: balance });
  }

  /** ERM_CHANGE_MAP_REQ (PvPRoom.cpp L3465): the map shown in the UI */
  changeMap(unitUid: bigint, worldId: number): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_MAP_ACK);
    if (!m) return;
    this.showMapWorldId = worldId;
    m.link.send(EV.EGS_CHANGE_MAP_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_CHANGE_MAP_NOT, { m_WorldID: worldId });
  }

  /** ERM_CHANGE_WINNING_NUM_KILL_REQ (PvPRoom.cpp L3493) */
  changeWinKill(unitUid: bigint, n: number): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_WINNING_NUM_KILL_ACK);
    if (!m) return;
    if (!isValidWinKillNum(this.gameType, n)) return m.link.send(EV.EGS_CHANGE_WINNING_NUM_KILL_ACK, { m_iOK: ERR.ERR_ROOM_47 });
    this.winKillNum = n;
    m.link.send(EV.EGS_CHANGE_WINNING_NUM_KILL_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_CHANGE_WINNING_NUM_KILL_NOT, { m_iWinKillNum: n });
  }

  /** ERM_CHANGE_PLAY_TIME_LIMIT_REQ (Room.cpp L1498) */
  changePlayTime(unitUid: bigint, t: number): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_PLAY_TIME_LIMIT_ACK);
    if (!m) return;
    if (!isValidPvpPlayTime(this.gameType, Math.trunc(t))) return m.link.send(EV.EGS_CHANGE_PLAY_TIME_LIMIT_ACK, { m_iOK: ERR.ERR_ROOM_30 });
    this.playTimeLimit = t;
    m.link.send(EV.EGS_CHANGE_PLAY_TIME_LIMIT_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_CHANGE_PLAY_TIME_LIMIT_NOT, { m_fPlayTime: t });
  }

  /** ERM_CHANGE_PVP_ROOM_PUBLIC_REQ (L4053; M6-8: the host check answers with this ACK, not SLOT_OPEN_ACK) — NOT before ACK */
  changePublic(unitUid: bigint, isPublic: boolean, password: string): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_PVP_ROOM_PUBLIC_ACK);
    if (!m) return;
    if (!isPublic) this.password = password;
    this.isPublic = isPublic;
    this.broadcast(EV.EGS_CHANGE_PVP_ROOM_PUBLIC_NOT, { m_bPublic: isPublic });
    m.link.send(EV.EGS_CHANGE_PVP_ROOM_PUBLIC_ACK, { m_bPublic: isPublic, m_iOK: ERR.NET_OK });
  }

  /** ERM_CHANGE_PVP_ROOM_NAME_REQ (L4086) */
  changeName(unitUid: bigint, name: string): void {
    const m = this.hostAck(unitUid, EV.EGS_CHANGE_PVP_ROOM_NAME_ACK);
    if (!m) return;
    this.name = name;
    this.broadcast(EV.EGS_CHANGE_PVP_ROOM_NAME_NOT, { m_wstrRoomName: name });
    m.link.send(EV.EGS_CHANGE_PVP_ROOM_NAME_ACK, { m_wstrRoomName: name, m_iOK: ERR.NET_OK });
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_GAME_START_REQ (PvPRoom.cpp L1921)

  gameStart(unitUid: bigint, worldId: number): void {
    const m = this.hostAck(unitUid, EV.EGS_STATE_CHANGE_GAME_START_ACK);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_STATE_CHANGE_GAME_START_ACK, { m_iOK: iOK });
    if (this.channelClass !== PCC.PLAY) {
      if (!isValidWinKillNum(this.gameType, this.winKillNum)) return ack(ERR.ERR_ROOM_47);
      if (!isValidPvpPlayTime(this.gameType, Math.trunc(this.playTimeLimit))) return ack(ERR.ERR_ROOM_30);
    }
    const gm = this.checkAuthLevel(unitUid);
    if (gm) for (const x of this.members()) x.ready = true;
    const readyIn = (team: number) => this.members().filter(x => x.isReady() && this.teamOf(x) === team).length;
    const readyN = this.members().filter(x => x.isReady()).length;
    switch (this.gameType) {
      case PGT.TEAM_DEATH:
        if (!gm && (readyN < 2 || readyIn(PTN.RED) < 1 || readyIn(PTN.BLUE) < 1)) return ack(ERR.ERR_ROOM_12);
        this.deathTeamBalance();
        break;
      case PGT.TEAM: {
        const n = (t: number) => this.members().filter(x => this.teamOf(x) === t).length;
        if (!gm && n(PTN.RED) !== n(PTN.BLUE)) return ack(ERR.ERR_ROOM_11);
        if (!gm && !this.members().every(x => x.isReady())) return ack(ERR.ERR_ROOM_10);
        break;
      }
      case PGT.SURVIVAL:
        if (!gm && readyN < 2) return ack(ERR.ERR_ROOM_12);
        break;
    }
    if (this.channelClass === PCC.TOURNAMENT && !gm && readyN !== 4) return ack(ERR.ERR_ROOM_38);
    if (worldId === 0) return ack(ERR.ERR_ROOM_36);
    this.worldId = worldId;
    this.startGame();
    ack(ERR.NET_OK);
    const not = make<KEGS_STATE_CHANGE_GAME_START_NOT>('KEGS_STATE_CHANGE_GAME_START_NOT', {
      m_cRoomState: this.state, m_iGameType: this.gameType, m_sWorldID: this.worldId, m_vecSlot: this.slotInfo(), m_vecInventorySlotInfo: [],
    });
    for (const x of this.members()) x.link.gameStartNot({ ...not });
  }

  /** KRoomUserManager::DeathTeamBalance (L1252): ready gap 2–3 → move the last one, gap 4 → the last two */
  private deathTeamBalance() {
    if (!this.teamBalance || this.members().length <= 1) return;
    const red = this.members().filter(x => this.teamOf(x) === PTN.RED);
    const blue = this.members().filter(x => this.teamOf(x) === PTN.BLUE);
    const rr = red.filter(x => x.isReady()).length, rb = blue.filter(x => x.isReady()).length;
    if (rr === rb) return;
    const [big, otherTotal, to] = rr > rb ? [red, blue.length, PTN.BLUE] : [blue, red.length, PTN.RED];
    const gap = Math.abs(rr - rb);
    const moved: PvpRoomUser[] = [];
    if ((gap === 2 || gap === 3) && otherTotal < 4) {
      const x = big[big.length - 1]!;
      if (this.changeTeam(x, to)) moved.push(x);
    } else if (gap === 4 && otherTotal < 3) {
      for (const x of big.slice(-2).reverse()) if (this.changeTeam(x, to)) moved.push(x);
    }
    for (const x of moved) {
      const not: KEGS_CHANGE_TEAM_NOT = { m_UnitUID: x.uid, m_TeamNum: this.teamOf(x), m_SwapSlotIndex: x.slot };
      this.broadcast(EV.EGS_CHANGE_TEAM_NOT, not);
    }
  }

  /** KRoom::StartGame + KPvPRoom::StartGame: ready users → LOAD, scores cleared */
  private startGame() {
    this.remaining = -1;
    const now = this.now();
    this.teamKill.clear();
    this.rebirth = [];
    this.endPlayReserved = false;
    for (const m of this.members()) {
      m.resetPlay();
      if (!m.isReady()) continue;
      m.loadingProgress = 0; m.state = RUS.LOAD; m.loadingSince = now;
    }
    this.state = RS.LOAD;
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_GAME_LOADING_REQ (Room.cpp L1289) → StartPlay

  gameLoading(unitUid: bigint, progress: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_GAME_LOADING_ACK, { m_iOK: iOK });
    if (this.state !== RS.LOAD && this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (!m.isPlaying()) return ack(ERR.ERR_ROOM_13);
    m.loadingProgress = progress;
    ack(ERR.NET_OK);
    const not: KEGS_GAME_LOADING_NOT = { m_iUnitUID: unitUid, m_iLoadingProgress: progress };
    this.broadcast(EV.EGS_GAME_LOADING_NOT, not);
    this.checkAllPlayerFinishLoading();
  }

  private checkAllPlayerFinishLoading() {
    if (this.state !== RS.LOAD) return;
    const playing = this.playing();
    if (playing.length === 0 || playing.some(m => m.loadingProgress >= 0 && m.loadingProgress < 100)) return;
    this.broadcast(EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT);
    this.startPlay();
    const not = make<KEGS_PLAY_START_NOT>('KEGS_PLAY_START_NOT', { m_RoomState: this.state, m_vecSlot: this.slotInfo(), m_iDungeonID: PVP_DUNGEON_ID });
    for (const m of this.members()) m.link.playStartNot({ ...not });
  }

  /** KRoom::StartPlay + KPvPRoom::StartPlay (rebirth list cleared, m_bEndPlay = false) */
  private startPlay() {
    this.remaining = this.playTimeLimit;
    for (const m of this.members()) if (m.state === RUS.LOAD) { m.loadingProgress = -1; m.die = false; m.state = RUS.PLAY; }
    this.playTimeNotAt = this.now();
    this.startPlayAt = this.playTimeNotAt;
    this.rebirth = [];
    this.endPlayReserved = false;
    this.state = RS.PLAY;
  }

  // ------------------------------------------------------------------------------------------------
  // intrusion (TEAM_DEATH / SURVIVAL)

  /** ERM_STATE_CHANGE_GAME_INTRUDE_REQ (L3266) */
  stateChangeGameIntrude(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_STATE_CHANGE_GAME_INTRUDE_ACK, { m_iOK: iOK });
    if (this.state !== RS.LOAD && this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    const able = this.isAbleToIntrude();
    if (able !== ERR.NET_OK) return ack(able);
    if (this.channelClass === PCC.TOURNAMENT) return ack(ERR.ERR_ROOM_37);
    if (this.channelClass === PCC.OFFICIAL) return ack(ERR.ERR_ROOM_53);
    if (m.isPlaying()) return ack(ERR.ERR_ROOM_18); // KRoomUserManager::StartGame( user ) of a playing user fails
    m.ready = true;
    m.resetPlay();
    m.state = RUS.LOAD; m.loadingSince = this.now(); m.loadingProgress = 0;
    this.intrudeTeamBalance(m);
    if (this.state === RS.LOAD) m.loadingProgress = 100;
    ack(ERR.NET_OK);
    this.broadcast(EV.EGS_STATE_CHANGE_GAME_INTRUDE_NOT, { m_RoomState: this.state, m_IntruderSlot: this.slotInfoOf(m.slot) });
    m.intrude = true;
  }

  /** KPvPRoom::IntrudeTeamBalance (L1072) + CheckTeamChange (RoomUserManager.cpp L1149) */
  private intrudeTeamBalance(m: PvpRoomUser) {
    if (this.gameType !== PGT.TEAM_DEATH || !this.teamBalance || this.members().length <= 1) return;
    const playIn = (t: number) => this.members().filter(x => x.isPlaying() && this.teamOf(x) === t).length;
    const totalIn = (t: number) => this.members().filter(x => this.teamOf(x) === t).length;
    const my = this.teamOf(m), other = my === PTN.RED ? PTN.BLUE : PTN.RED;
    if (!(playIn(my) - playIn(other) > 1 && totalIn(other) < 4)) return;
    if (!this.changeTeam(m, other)) return;
    const not: KEGS_CHANGE_TEAM_NOT = { m_UnitUID: m.uid, m_TeamNum: this.teamOf(m), m_SwapSlotIndex: m.slot };
    this.broadcast(EV.EGS_CHANGE_TEAM_NOT, not);
  }

  /** ERM_INTRUDE_START_REQ (L3348) */
  intrudeStart(unitUid: bigint, startPos: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_INTRUDE_START_ACK, { m_iOK: iOK });
    if (this.state !== RS.LOAD && this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (this.channelClass === PCC.OFFICIAL) return ack(ERR.ERR_ROOM_53);
    if (m.state !== RUS.LOAD) return ack(ERR.ERR_ROOM_18); // KRoomUserManager::StartPlay( user )
    m.state = RUS.PLAY; m.loadingProgress = -1; m.die = false;
    ack(ERR.NET_OK);
    this.broadcast(EV.EGS_INTRUDE_START_NOT, { m_RoomState: this.state, m_StartPosIndex: startPos, m_IntruderSlot: this.slotInfoOf(m.slot), m_bObserver: false });
    m.link.send(EV.EGS_CURRENT_KILL_SCORE_NOT, this.killScore());
    if (this.state === RS.PLAY && this.gameType === PGT.TEAM_DEATH) m.link.send(EV.EGS_CURRENT_TEAM_KILL_SCORE_NOT, this.teamKillScore());
  }

  // ------------------------------------------------------------------------------------------------
  // death / rebirth (PvPRoom.cpp L2653–L3046)

  private killScore(): KEGS_CURRENT_KILL_SCORE_NOT {
    const not: KEGS_CURRENT_KILL_SCORE_NOT = { m_mapKillScore: new Map(), m_mapMDKillScore: new Map() };
    for (const m of this.members()) if (m.isPlaying()) { not.m_mapKillScore.set(m.uid, [m.kill, m.death]); not.m_mapMDKillScore.set(m.uid, m.mdKill); }
    return not;
  }
  private teamKillScore(): KEGS_CURRENT_TEAM_KILL_SCORE_NOT { return { m_RedTeamKill: this.teamScore(PTN.RED), m_BlueTeamKill: this.teamScore(PTN.BLUE) }; }
  private enemyTeamKill(m: PvpRoomUser): number {
    const my = this.teamOf(m);
    const enemy = this.members().find(x => this.teamOf(x) !== my);
    return enemy ? this.teamScore(this.teamOf(enemy)) : -1;
  }

  /** ERM_USER_UNIT_DIE_REQ (L2653) */
  userUnitDie(unitUid: bigint, req: KEGS_USER_UNIT_DIE_REQ): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (to: PvpRoomUser, iOK: number, t: number) => to.link.send(EV.EGS_USER_UNIT_DIE_ACK, { m_fReBirthTime: t, m_iOK: iOK, m_VP: 0, m_EXP: 0 });
    if (this.state !== RS.PLAY) return ack(m, ERR.ERR_ROOM_09, 0);
    let iOK: number = ERR.NET_OK;
    const killer = this.user(req.m_KillerUserUnitUID);
    const md = this.user(req.m_MaxDamageKillerUserUnitUID);
    if (killer) killer.kill++; else iOK = ERR.ERR_SLOT_07;
    if (md) md.mdKill++; else iOK = ERR.ERR_SLOT_07;
    m.death++;
    m.die = true;
    if (!killer && this.gameType === PGT.TEAM) {
      if (m.isPlaying()) { const t = this.teamOf(m) === PTN.RED ? PTN.BLUE : PTN.RED; this.teamKill.set(t, this.teamScore(t) + 1); }
    } else if (killer) {
      const t = this.teamOf(killer);
      this.teamKill.set(t, this.teamScore(t) + 1);
    }
    const delay = rebirthTime(this.teamScore(this.teamOf(m)), this.enemyTeamKill(m), m.info.m_bIsRingofpvprebirth);
    this.rebirth.push({ uid: unitUid, delay, at: this.now(), ready: false, pos: m.rebirthPos });
    const both = !!killer && !!md;
    const not: KEGS_USER_UNIT_DIE_NOT = {
      m_KillerNPCUID: req.m_KillerNPCUID, m_KillerUserUnitUID: both ? req.m_KillerUserUnitUID : -1n,
      m_MaxDamageKillerUserUnitUID: both ? req.m_MaxDamageKillerUserUnitUID : -1n, m_KilledUserUnitUID: unitUid,
    };
    this.broadcast(EV.EGS_USER_UNIT_DIE_NOT, not);
    if (this.gameType === PGT.SURVIVAL || this.gameType === PGT.TEAM_DEATH) this.broadcast(EV.EGS_CURRENT_KILL_SCORE_NOT, this.killScore());
    if (this.gameType === PGT.TEAM_DEATH) this.broadcast(EV.EGS_CURRENT_TEAM_KILL_SCORE_NOT, this.teamKillScore());
    ack(m, iOK, delay);
    if (both && killer!.isPlaying()) ack(killer!, ERR.NET_OK, 0);
    if (both && md!.isPlaying() && md !== killer) ack(md!, ERR.NET_OK, 0);
    if (this.checkIfPlayEnd()) this.reserveEndPlay();
  }

  /** ERM_USER_UNIT_DIE_COMPLETE_REQ (L3000) */
  userUnitDieComplete(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.PLAY && this.state !== RS.RESULT) return m.link.send(EV.EGS_USER_UNIT_DIE_COMPLETE_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    const r = this.rebirth.find(x => x.uid === unitUid);
    if (r) r.ready = true;
    m.link.send(EV.EGS_USER_UNIT_DIE_COMPLETE_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_USER_UNIT_DIE_COMPLETE_NOT, { m_UnitUID: unitUid });
  }

  /** ERM_USER_UNIT_RE_BIRTH_POS_REQ (L3034) */
  rebirthPos(unitUid: bigint, pos: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.PLAY) return m.link.send(EV.EGS_USER_UNIT_RE_BIRTH_POS_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    m.rebirthPos = pos;
    m.link.send(EV.EGS_USER_UNIT_RE_BIRTH_POS_ACK, { m_iOK: ERR.NET_OK });
  }

  /** KPvPRoom::CheckRebirth (L987) */
  private checkRebirth() {
    const now = this.now();
    this.rebirth = this.rebirth.filter(r => {
      if (!((now - r.at) / 1000 >= r.delay && r.ready)) return true;
      const m = this.user(r.uid);
      if (m?.isPlaying()) {
        this.broadcast(EV.EGS_USER_UNIT_RE_BIRTH_NOT, { m_UserUnitUID: r.uid, m_StartPosIndex: r.pos });
        m.die = false;
      }
      return false;
    });
  }

  /** KPvPRoom::CheckIfPlayEnd */
  checkIfPlayEnd(): boolean {
    if (this.state !== RS.PLAY) return false;
    const playing = this.playing();
    const teams = new Set(playing.map(x => this.teamOf(x)));
    switch (this.gameType) {
      case PGT.TEAM: {
        if (teams.size <= 1) return true;
        for (const t of teams) if (playing.filter(x => this.teamOf(x) === t).every(x => x.die)) return true;
        return false;
      }
      case PGT.TEAM_DEATH: {
        if (this.channelClass !== PCC.PLAY && (this.teamScore(PTN.RED) >= this.winKillNum || this.teamScore(PTN.BLUE) >= this.winKillNum)) return true;
        if (this.members().length <= 1 || playing.length <= 1) return true;
        return !teams.has(PTN.RED) || !teams.has(PTN.BLUE);
      }
      case PGT.SURVIVAL: {
        if (this.channelClass !== PCC.PLAY && playing.some(x => x.kill >= this.winKillNum)) return true;
        return playing.length <= 1;
      }
    }
    return false;
  }

  private reserveEndPlay() { this.endPlayReserved = true; this.endPlayAt = this.now(); }

  /** ERM_MY_USER_UNIT_INFO_TO_SERVER_REQ (L3049): HP for the result; everybody reported → EndPlay */
  myUserUnitInfo(unitUid: bigint, roomUserInfo: KRoomUserInfo, hp: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (roomUserInfo.m_nUnitUID !== unitUid) return ack(ERR.ERR_ROOM_17);
    m.info = roomUserInfo;
    for (const x of this.members()) x.link.send(EV.EGS_CHANGE_USER_INFO_NOT, { m_iUnitUID: unitUid, m_cUnitClass: roomUserInfo.m_cUnitClass, m_wstrGuildName: '' });
    m.hp = hp;
    m.hpReported = true;
    ack(ERR.NET_OK);
    const playing = this.playing();
    if (playing.length > 0 && playing.every(x => x.hpReported)) this.endPlay();
  }

  /** ERM_SET_UNIT_INFO_NOT (after ERM_UPDATE_PVP_UNIT_INFO_NOT): the GS's new KRoomUserInfo */
  setUnitInfo(unitUid: bigint, info: KRoomUserInfo): void {
    const m = this.user(unitUid);
    if (m && info.m_nUnitUID === unitUid) m.info = info;
  }

  // ------------------------------------------------------------------------------------------------
  // EndPlay → result (PvPRoom.cpp L259, ResultProcess.cpp)

  private elapsedPlay(): number { return this.playTimeLimit - this.remaining; }

  /** KResultProcess::DecidePVPWinTeam (L1420): only units in S_RESULT count */
  decideWinTeam(): number {
    const res = this.members().filter(x => x.state === RUS.RESULT);
    const teams = new Map<number, { hp: number; level: number; n: number }>();
    for (const x of res) {
      const t = this.teamOf(x);
      const d = teams.get(t) ?? { hp: 0, level: 0, n: 0 };
      d.hp += this.gameType === PGT.TEAM_DEATH && x.die ? 100 : x.percentHP();
      d.level += x.level; d.n++;
      teams.set(t, d);
    }
    if (teams.size <= 1) {
      if (this.elapsedPlay() < ET_PVP_DRAWN_TIME) return PTN.NONE;
      const only = [...teams.keys()][0];
      return only ?? PTN.NONE;
    }
    let win = PTN.NONE as number;
    let best: { score: number; hp: number; avg: number } | undefined;
    for (const [t, d] of [...teams].sort((a, b) => a[0] - b[0])) {
      const c = { score: this.teamScore(t), hp: d.hp, avg: Math.trunc(d.level / d.n) };
      if (!best || c.score > best.score || (c.score === best.score && (c.hp > best.hp || (c.hp === best.hp && c.avg < best.avg)))) { best = c; win = t; }
    }
    return win;
  }

  /** the rank order of the result (MD kill ↓, kill ↓, HP% ↓, level ↑, slot ↑) */
  private static rankSort(a: UnitResult, b: UnitResult): number {
    return b.r.m_nMDKillNum - a.r.m_nMDKillNum || b.r.m_nKillNum - a.r.m_nKillNum || b.hp - a.hp || a.level - b.level || a.slot - b.slot;
  }

  /**
   * team rating for GET_EXPECT_OF_VICTORY (M6-6): KRoomUserManager::m_iRed/BlueTeamRating are reset to 0 (RoomUserManager.cpp
   * L83) and only computed when a matched room is entered (L758 → L890 GetRatingByTeam), so in a normal room both are 0
   * and the expectation of victory is 0.5
   */
  private teamRating(_team: number, _res: PvpRoomUser[]): number { return 0; }
  private static isArrangeTeam(t: PvpRoomUser[]) { return t.length > 0 && t.every(x => x.info.m_iOfficialMatchCnt < 10); }

  /** Result_TEAM (L89) / Result_TEAM_DEATH (L499) / Result_SURVIVAL (L314) */
  private computeResult(not: KEGS_END_GAME_PVP_RESULT_DATA_NOT): UnitResult[] {
    const res = this.members().filter(x => x.state === RUS.RESULT);
    const deadIs100 = this.gameType !== PGT.TEAM;
    const base = (x: PvpRoomUser): UnitResult => ({
      r: make<KPVPUnitResultInfo>('KPVPUnitResultInfo', { m_UnitUID: x.uid, m_nKillNum: x.kill, m_nMDKillNum: x.mdKill, m_nDeathNum: x.death }),
      hp: deadIs100 && x.die ? 100 : x.percentHP(), level: x.level, slot: x.slot,
    });
    const out = res.map(base);
    const expOf = (x: PvpRoomUser, win: boolean) =>
      x.level >= this.deps.limitsLevel ? 0 : expResult(this.deps.pvpExpByLevel?.(x.level) ?? 0, win, x.kill, x.mdKill, this.matchType);
    const allSlots = PVP_SLOTS === res.length; // GetNumTotalSlot() == GetNumResultPlayer()
    if (this.gameType === PGT.SURVIVAL) {
      if (res.length <= 1 && this.elapsedPlay() < ET_PVP_DRAWN_TIME) { not.m_bIsDrawn = true; return out; }
      out.sort(PvpRoom.rankSort);
      const winners = Math.max(1, Math.trunc(out.length / 2));
      // rating / RP / AP / EXP stay 0 in Result_SURVIVAL
      out.forEach((u, i) => { u.r.m_nRanking = i + 1; u.r.m_bWin = u.r.m_nRanking <= winners; u.r.m_bIsMVP = i === 0 && allSlots; });
      not.m_cWinTeam = PTN.NONE;
      return out;
    }
    const winTeam = this.decideWinTeam();
    not.m_cWinTeam = winTeam;
    if (winTeam === PTN.NONE) { not.m_bIsDrawn = true; return out; }
    for (const u of out) {
      const x = res.find(y => y.uid === u.r.m_UnitUID)!;
      const my = this.teamOf(x);
      const win = my === winTeam;
      u.r.m_bWin = win;
      const myTeam = res.filter(y => this.teamOf(y) === my), enemyTeam = res.filter(y => this.teamOf(y) !== my);
      const myR = this.teamRating(my, res), enemyR = enemyTeam.length ? this.teamRating(this.teamOf(enemyTeam[0]!), res) : 0;
      const arrangeMe = x.info.m_iOfficialMatchCnt < 10;
      if (win || arrangeMe || !PvpRoom.isArrangeTeam(enemyTeam)) {
        const inc = kFactorIncrement(x.info.m_iOfficialMatchCnt, x.info.m_bIsWinBeforeMatch, win, x.info.m_iRating, x.info.m_fKFactor, x.info.m_bIsRedistributionUser);
        u.r.m_fKFactorIncrement = inc;
        u.r.m_iRating = ratingIncrement(myR, enemyR, win, x.info.m_fKFactor + inc, PvpRoom.isArrangeTeam(myTeam) === PvpRoom.isArrangeTeam(enemyTeam));
      }
      u.r.m_iRPoint = rPointResult(myR, enemyR, win, x.kill, x.mdKill, x.death, this.matchType);
      u.r.m_iAPoint = aPointResult(x.info.m_iRating, win, x.kill, x.mdKill, this.matchType);
      u.r.m_nEXP = expOf(x, win);
    }
    out.sort(PvpRoom.rankSort);
    let mvpDone = false;
    out.forEach((u, i) => {
      u.r.m_nRanking = i + 1;
      if (allSlots && !mvpDone && u.r.m_bWin) { u.r.m_bIsMVP = true; mvpDone = true; }
    });
    return out;
  }

  /** KPvPRoom::EndPlay (L259) */
  endPlay(): void {
    if (this.state !== RS.PLAY) return;
    this.endPlayReserved = false;
    // KRoom::EndPlay (Room.cpp L588): END_GAME_NOT in S_PLAY, DecideWinTeam before anybody is in S_RESULT (→ TN_NONE)
    const endNot = make<KEGS_END_GAME_NOT>('KEGS_END_GAME_NOT', { m_cRoomState: this.state, m_iWinTeam: this.decideWinTeam(), m_vecSlot: this.slotInfo() });
    for (const x of this.members()) if (x.isPlaying()) x.link.send(EV.EGS_END_GAME_NOT, endNot);
    for (const x of this.members()) if (x.isPlaying()) x.state = RUS.RESULT;
    this.state = RS.RESULT;
    const playTime = Math.trunc((this.now() - this.startPlayAt) / 1000 + 0.5);
    const not = make<KEGS_END_GAME_PVP_RESULT_DATA_NOT>('KEGS_END_GAME_PVP_RESULT_DATA_NOT', {
      m_cWinTeam: PTN.NONE, m_iPlayTime: playTime, m_iGameType: this.gameType, m_vecPVPUnitInfo: [], m_bOfficialMatch: false, m_iRematchCount: 0,
    });
    const results = this.computeResult(not);
    const zero = isNoRewardChannel(this.channelClass);
    if (zero) for (const u of results) { u.r.m_iRating = 0; u.r.m_iRPoint = 0; u.r.m_iAPoint = 0; u.r.m_fKFactorIncrement = 0; u.r.m_nEXP = 0; }
    not.m_vecPVPUnitInfo = results.map(u => u.r);
    this.lastResult = not;
    for (const x of this.members()) if (x.state === RUS.RESULT) x.link.send(EV.EGS_END_GAME_PVP_RESULT_DATA_NOT, not);
    const memberCount = this.members().length;
    for (const u of results) {
      const x = this.user(u.r.m_UnitUID);
      if (!x) continue;
      const info: UpdatePvpUnitInfo = { exp: 0, rating: 0, rpoint: 0, apoint: 0, kFactorIncrement: 0, win: 0, lose: 0, officialMatch: false, outRoom: false, memberCount, playTime };
      if (!zero) {
        Object.assign(info, { rating: u.r.m_iRating, rpoint: u.r.m_iRPoint, apoint: u.r.m_iAPoint, kFactorIncrement: u.r.m_fKFactorIncrement, exp: u.r.m_nEXP });
        if (!not.m_bIsDrawn) { if (u.r.m_bWin) info.win = 1; else info.lose = 1; }
      }
      x.link.updatePvpUnitInfo(info);
    }
  }

  /** Result_*_BREAK: a leaver of a running game (reason 23 = no penalty) */
  private breakInfo(m: PvpRoomUser, reason: number, outRoom: boolean): UpdatePvpUnitInfo {
    const info: UpdatePvpUnitInfo = { exp: 0, rating: 0, rpoint: 0, apoint: 0, kFactorIncrement: 0, win: 0, lose: 1, officialMatch: false, outRoom, memberCount: this.members().length, playTime: 0 };
    if (reason !== ERR.NOT_LEAVE_ROOM_REASON_23) { info.rpoint = RPOINT_PENALTY; info.apoint = aPointPenalty(m.info.m_iRating); }
    if (isNoRewardChannel(this.channelClass)) { info.rpoint = 0; info.apoint = 0; info.lose = 0; }
    return info;
  }

  // ------------------------------------------------------------------------------------------------
  // result → WAIT

  /** ERM_STATE_CHANGE_RESULT_REQ (Room.cpp L1373) */
  stateChangeResult(unitUid: bigint): void {
    const m = this.hostAck(unitUid, EV.EGS_STATE_CHANGE_RESULT_ACK, [RS.RESULT]);
    if (!m) return;
    m.link.send(EV.EGS_STATE_CHANGE_RESULT_ACK, { m_iOK: ERR.NET_OK });
    const not = { m_cRoomState: this.state, m_vecSlot: this.slotInfo() };
    for (const x of this.members()) if (x.state === RUS.RESULT) x.link.send(EV.EGS_STATE_CHANGE_RESULT_NOT, not);
  }

  /** ERM_RESULT_SUCCESS_REQ (Room.cpp L1604) */
  resultSuccess(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.RESULT) return m.link.send(EV.EGS_RESULT_SUCCESS_ACK, { m_iOK: ERR.ERR_ROOM_17, m_iDungeonID: 0 });
    m.resultSuccess = true;
    m.link.send(EV.EGS_RESULT_SUCCESS_ACK, { m_iOK: ERR.NET_OK, m_iDungeonID: 0 });
    this.checkResultSuccess();
  }

  /** KRoom::CheckResultSuccess → EndGame (S_WAIT, M6-10) + RESULT_ALL_UNIT_SUCCESS_NOT */
  private checkResultSuccess() {
    if (this.state !== RS.RESULT) return;
    if (this.members().some(x => x.state === RUS.RESULT && !x.resultSuccess)) return;
    this.endGame();
    const not: KEGS_RESULT_ALL_UNIT_SUCCESS_NOT = {
      m_RoomInfo: this.roomInfo(), m_vecSlot: this.slotInfo(),
      m_kReturnToFieldInfo: { m_iReturnToFieldUnitUID: 0n, m_iRoomUID: 0n, m_setRemainUnitUID: [] },
    };
    this.broadcast(EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT, not);
  }

  /** KRoom::EndGame: everybody back to S_INIT, not ready (the host stays ready), room → S_WAIT */
  private endGame() {
    for (const x of this.members()) { x.state = RUS.INIT; x.die = false; x.resultSuccess = false; x.ready = x.host; x.loadingProgress = 0; }
    this.rebirth = [];
    this.endPlayReserved = false;
    this.remaining = -1;
    this.state = RS.WAIT;
  }

  // ------------------------------------------------------------------------------------------------
  // leaving

  /** ERM_LEAVE_GAME_REQ (L3085): back to the waiting slot, the room keeps going */
  leaveGame(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_LEAVE_GAME_ACK, { m_iOK: iOK });
    if (!([RS.LOAD, RS.PLAY, RS.RESULT] as number[]).includes(this.state)) return ack(ERR.ERR_ROOM_09);
    if (m.state === RUS.INIT) return ack(ERR.ERR_ROOM_19); // LeaveGame fails for a unit that is not in the game
    const wasPlay = this.state === RS.PLAY && m.isPlaying();
    // KRoomUserManager::LeaveGame: the unit's EndGame (+ a new host if it was the host)
    m.state = RUS.INIT; m.die = false; m.resultSuccess = false; m.ready = m.host;
    this.rebirth = this.rebirth.filter(r => r.uid !== unitUid);
    if (m.host && this.members().length > 1) { this.appointNewHost(unitUid); if (!m.host) m.ready = false; }
    if (wasPlay) {
      const info = this.gameType === PGT.TEAM
        ? { ...this.breakInfo(m, ERR.NOT_LEAVE_ROOM_REASON_23, false), lose: isNoRewardChannel(this.channelClass) ? 0 : 1 }
        : this.breakInfo(m, ERR.NOT_LEAVE_ROOM_REASON_00, false);
      m.link.updatePvpUnitInfo(info);
    }
    ack(ERR.NET_OK);
    if (this.state === RS.LOAD) this.checkAllPlayerFinishLoading();
    if (this.state === RS.PLAY && this.checkIfPlayEnd()) {
      if (this.playing().length >= 1) this.reserveEndPlay();
      else { this.endPlay(); this.endGame(); }
    }
    if (this.state === RS.RESULT) this.checkResultSuccess();
    const not: KEGS_LEAVE_GAME_NOT = { m_cRoomState: this.state, m_iUnitUID: unitUid, m_vecSlot: this.slotInfo(), m_vecObserverSlot: this.observerSlotInfo() };
    this.broadcast(EV.EGS_LEAVE_GAME_NOT, not);
  }

  /** ERM_LEAVE_ROOM_REQ → KPvPRoom::OnLeaveRoom: returns the ACK for the leaving user */
  leave(unitUid: bigint, reason: number): KEGS_LEAVE_ROOM_ACK {
    const ack = make<KEGS_LEAVE_ROOM_ACK>('KEGS_LEAVE_ROOM_ACK', { m_iOK: ERR.NET_OK });
    if (this.state === RS.INIT || this.state === RS.CLOSE) { ack.m_iOK = ERR.ERR_ROOM_09; return ack; }
    const m = this.user(unitUid);
    if (!m) { ack.m_iOK = ERR.ERR_SLOT_04; return ack; }
    // a leaver of a running game: TEAM always, TEAM_DEATH / SURVIVAL only for reasons 01 / 23 (Result_*_BREAK)
    if ((this.state === RS.LOAD || this.state === RS.PLAY) && m.isPlaying()
      && (this.gameType === PGT.TEAM || reason === ERR.NOT_LEAVE_ROOM_REASON_01 || reason === ERR.NOT_LEAVE_ROOM_REASON_23)) {
      m.link.updatePvpUnitInfo(this.breakInfo(m, reason, true));
    }
    if (reason === ERR.NOT_LEAVE_ROOM_REASON_27) ack.m_iReason = reason;
    this.removeUser(unitUid);
    this.afterLeave([unitUid], reason);
    return ack;
  }

  /** after users left: LEAVE_ROOM_NOT, the LOAD / PLAY / RESULT checks, empty → S_CLOSE */
  private afterLeave(left: bigint[], reason: number) {
    if (this.isEmpty()) { this.state = RS.CLOSE; return; }
    for (const uid of left) {
      const not = make<KEGS_LEAVE_ROOM_NOT>('KEGS_LEAVE_ROOM_NOT', {
        m_cRoomState: this.state, m_iUnitUID: uid, m_iReason: reason, m_vecSlot: this.slotInfo(), m_vecObserverSlot: this.observerSlotInfo(),
      });
      this.broadcast(EV.EGS_LEAVE_ROOM_NOT, not);
    }
    if (this.state === RS.LOAD) this.checkAllPlayerFinishLoading();
    if (this.state === RS.PLAY && this.checkIfPlayEnd()) this.endPlay();
    if (this.state === RS.RESULT) this.checkResultSuccess();
  }

  // ------------------------------------------------------------------------------------------------
  // Tick (KRoom::Tick + KPvPRoom::Tick L63): true when the room can be dropped

  tick(): boolean {
    switch (this.state) {
      case RS.CLOSE: return true;
      case RS.LOAD: this.checkGameLoadingTimeOut(); break;
      case RS.PLAY:
        this.checkRemainingPlayTime();
        this.checkGameLoadingTimeOut();
        if (this.state !== RS.PLAY) break;
        if (this.gameType === PGT.SURVIVAL || this.gameType === PGT.TEAM_DEATH) this.checkRebirth();
        if (this.endPlayReserved && this.now() - this.endPlayAt >= PVP_END_PLAY_DELAY_MS) this.endPlay();
        break;
    }
    return false;
  }

  /** KRoom::CheckRemainingPlayTime: every 5 s EGS_REMAINING_PLAY_TIME_NOT; ≤ 0 → EGS_PLAY_TIME_OUT_NOT once */
  private checkRemainingPlayTime() {
    if (this.remaining <= 0) return;
    const elapsed = (this.now() - this.playTimeNotAt) / 1000;
    if (elapsed < PLAY_TIME_NOTIFY_GAP) return;
    this.remaining -= elapsed;
    if (this.remaining <= 0) { this.remaining = 0; this.broadcast(EV.EGS_PLAY_TIME_OUT_NOT); return; }
    this.playTimeNotAt = this.now();
    this.broadcast(EV.EGS_REMAINING_PLAY_TIME_NOT, this.remaining);
  }

  /** KRoom::CheckGameLoadingTimeOut → HandleTimeOutUser: one LEAVE_ROOM_NOT per timed-out unit */
  private checkGameLoadingTimeOut() {
    const now = this.now();
    const out = this.members().filter(m => m.isLoadingTimeOut(now));
    if (out.length === 0) return;
    for (const m of out) { this.removeUser(m.uid); m.link.loadingTimeOut(); }
    this.afterLeave(out.map(m => m.uid), 0);
  }
}

// ---- the PvP room list (KRoomListManager / KPVPList) --------------------------------------------

/** KRoomListManager::OpenPVPRoomList (RoomListManager.cpp L60): PLAY (+ TOURNAMENT during its event), then FREE */
export function openPvpRoomList(level: number, authLevel: number, tournamentEvent = false): { iOK: number; connectChannelId: number; channels: KPVPChannelInfo[] } {
  if (authLevel < UAL_GM && level < PE_PVP_LIMIT_LEVEL) return { iOK: ERR.ERR_ROOM_LIST_03, connectChannelId: 0, channels: [] };
  const info = (t: RoomListTemplet): KPVPChannelInfo => ({ m_iMinRating: t.minVP, m_iMaxRating: t.maxVP, m_iChannelID: t.id, m_cPVPChannelClass: t.cls });
  const channels: KPVPChannelInfo[] = [];
  for (const t of PVP_ROOM_LISTS) {
    if (t.cls === PCC.PLAY || (t.cls === PCC.TOURNAMENT && tournamentEvent)) channels.push(info(t));
  }
  const free = PVP_ROOM_LISTS.find(t => t.cls === PCC.FREE);
  if (!free) return { iOK: ERR.ERR_CHANNEL_07, connectChannelId: 0, channels: [] };
  channels.push(info(free));
  return { iOK: ERR.NET_OK, connectChannelId: free.id, channels };
}

/** KRoomListManager::ChangePVPRoomList (L175) */
export function changePvpRoomList(current: number, target: number, tournamentEvent = false): number {
  const t = roomListTemplet(target);
  if (!t || (t.type !== RLT.PVP && t.type !== RLT.FREE_PVP)) return ERR.ERR_CHANNEL_04;
  if (t.cls !== PCC.FREE && t.cls !== PCC.PLAY && t.cls !== PCC.TOURNAMENT) return ERR.ERR_CHANNEL_04;
  if (!roomListTemplet(current)) return ERR.ERR_CHANNEL_02;
  if (t.cls === PCC.TOURNAMENT && !tournamentEvent) return ERR.ERR_CHANNEL_09;
  return ERR.NET_OK;
}

/** the rooms a list shows: open rooms of that list, newest first (PreInsertVector), optionally one game type */
export function listedRooms(rooms: Iterable<PvpRoom>, listId: number, gameType = -1): PvpRoom[] {
  return [...rooms]
    .filter(r => r.roomListId === listId && r.state !== RS.INIT && r.state !== RS.CLOSE && (gameType < 0 || gameType > PGT.SURVIVAL || r.gameType === gameType))
    .sort((a, b) => b.seq - a.seq);
}

/** KPVPList::GetRoomInfoPage (PVPList.cpp L312) */
export function roomInfoPage(rooms: PvpRoom[], req: KEGS_ROOM_LIST_REQ, pageNum = PVP_PAGE_NUM): KEGS_ROOM_LIST_ACK {
  const ack: KEGS_ROOM_LIST_ACK = { m_iOK: ERR.NET_OK, m_nTotalPage: 1, m_nViewPage: 1, m_vRoomInfo: [] };
  if (rooms.length === 0) return ack;
  let total = Math.trunc(rooms.length / pageNum);
  if (total <= 0) total = 1;
  if (rooms.length % pageNum > 0 && rooms.length > pageNum) total++;
  let view = req.m_nViewPage;
  if (view > total) view = total;
  ack.m_nTotalPage = total;
  ack.m_nViewPage = view;
  const s = pageNum * (view - 1);
  for (let i = s; i < s + pageNum; i++) {
    if (i < 0 || i >= rooms.length) break;
    ack.m_vRoomInfo.push(rooms[i]!.listInfo());
  }
  return ack;
}

/** KPVPList::GetWaitingRoomUID (L27): TEAM → WAIT and not full; TEAM_DEATH / SURVIVAL → not full; the same item mode */
export function waitingRoom(rooms: PvpRoom[], option: number, itemMode: boolean, rand: () => number): PvpRoom | undefined {
  if (option !== PGT.TEAM && option !== PGT.TEAM_DEATH && option !== PGT.SURVIVAL) return undefined;
  const c = rooms.filter(r => r.gameType === option && (option !== PGT.TEAM || r.state === RS.WAIT) && r.numOpenSlot() > r.members().length && r.itemMode === itemMode);
  if (c.length === 0) return undefined;
  const i = rand() % c.length;
  return c[i < c.length ? i : 0];
}

/** the Center's PvP rooms (one process, one channel: 99 U3) */
export class PvpRoomManager {
  readonly rooms = new Map<bigint, PvpRoom>();
  private nextIndex = 1;
  private timer?: ReturnType<typeof setInterval>;
  constructor(readonly deps: PvpRoomDeps, readonly serverId: number) {}
  create(): PvpRoom {
    const i = this.nextIndex++;
    const room = new PvpRoom(makeRoomUid(i, RT.PVP, this.serverId), this.deps, i);
    this.rooms.set(room.uid, room);
    return room;
  }
  get(uid: bigint) { return this.rooms.get(uid); }
  roomOfUnit(unitUid: bigint): PvpRoom | undefined {
    for (const r of this.rooms.values()) if (r.state !== RS.CLOSE && r.user(unitUid)) return r;
    return undefined;
  }
  listed(listId: number, gameType = -1) { return listedRooms(this.rooms.values(), listId, gameType); }
  tick() {
    for (const [uid, r] of this.rooms) {
      try { if (r.tick()) this.rooms.delete(uid); } catch (e) { log.error(`pvp room ${uid} tick:`, e); }
    }
  }
  start(intervalMs = 200) { this.timer ??= setInterval(() => this.tick(), intervalMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.rooms.clear(); }
}
