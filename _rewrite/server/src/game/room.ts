/**
 * In-process CenterServer dungeon room (doc 11; 99 U3/U8): KDungeonRoom + KRoom + KRoomUserManager + KRoomSlot +
 * KRoomUser + KRoomMonsterManager, reduced to what the 1-player tutorial and a later normal dungeon need.
 *
 * The GS side (VERIFY_STATE, repeat filter, ERM_* ACK/NOT → EGS_*) stays in gameserver.ts; the room talks back
 * through `RoomLink` (one per member), in the order the original Center → GS messages arrive.
 *
 * Original behaviour kept on purpose (doc 11 §3):
 *   - 4 game slots / 3 observer slots, the first user is host (= ready), KRoomInfo.m_MaxSlot = open slots.
 *   - STAGE_LOAD: non-GM → stage 0 first, later only the next-stage data of a CT_STAGE* clear (else ERR_ROOM_51);
 *     the same stage again → ERR_ROOM_22 (the 5th time also HCT_DUNGEON_STAGE_LOADING); one inactive
 *     NUI_DUNGEON_CHECKER per non-empty sub stage.
 *   - SUB_STAGE_OPEN: non-GM → 0 first, later only after a CT_SUB_STAGE clear.
 *   - NPC UIDs count from 1 per game; NPC_UNIT_CREATE forces m_bNoDrop unless NPC_DROP_TIMES allows a drop.
 * Fixes (documented in doc 11 §6 / 99 U1):
 *   - OnLeaveRoom in S_INIT / S_CLOSE answers ERR_ROOM_09 once (the original sent a second ACK).
 *   - HandleTimeOutUser sends one EGS_LEAVE_ROOM_NOT per timed-out unit with that unit's UID (the original sent
 *     one NOT with an end() iterator).
 * Not in v1: EXP / drops / END_GAME / result, event / time-drop / attribute monsters, henir, secret stages,
 * quests, statistics logs, buffs (the buff lists are empty), defence dungeons, intrusion, zombie checks.
 */
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type {
  KRoomInfo, KRoomSlotInfo, KRoomUserInfo, KStat, KNPCUnitReq, KEGS_STATE_CHANGE_GAME_START_NOT, KEGS_PLAY_START_NOT,
  KEGS_GAME_LOADING_NOT, KEGS_LEAVE_ROOM_NOT, KEGS_LEAVE_ROOM_ACK, KEGS_DUNGEON_STAGE_LOAD_NOT, KEGS_NPC_UNIT_CREATE_NOT,
  KEGS_NPC_UNIT_DIE_REQ, KEGS_NPC_UNIT_DIE_NOT, KEGS_DUNGEON_SUB_STAGE_CLEAR_ACK, KEGS_UPDATE_BUFF_INFO_IN_ROOM_NOT, KBuffInfo,
} from '../proto/gen/types';
import { type DungeonManager, type DungeonRng, type NextStage, defaultRng, CT, NUI_DUNGEON_CHECKER1, initNPCUnitReq } from '../data/dungeon';
import { logger } from '../util/log';

const log = logger('room');

/** KRoomFSM (RoomFSMState_def.h) — m_RoomState / m_cRoomState */
export const RS = { INIT: 1, CLOSE: 2, WAIT: 3, TIME_COUNT: 4, LOAD: 5, PLAY: 6, RESULT: 7, RETURN_TO_FIELD: 8, WAIT_FOR_DEFENCE: 9 } as const;
/** KRoomUserFSM */
export const RUS = { INIT: 1, LOAD: 2, PLAY: 3, RESULT: 4 } as const;
/** CXSLRoom::SLOT_STATE */
export const SS = { EMPTY: 1, CLOSE: 2, WAIT: 3, LOADING: 4, PLAY: 5 } as const;
/** CXSLRoom::ROOM_TYPE (subset) */
export const RT = { PVP: 0, DUNGEON: 1 } as const;
/** CXSLRoom::PVP_GAME_TYPE::PGT_TEAM */
export const PGT_TEAM = 0;
/** CXSLRoom::DUNGEON_GET_ITEM_TYPE */
export const DGIT = { NONE: 0, RANDOM: 1, END: 3 } as const;
/** HACKING_CHECK_TYPE used by the room */
export const HCT_DUNGEON_STAGE_LOADING = 7;
/** SEnum::USER_AUTH_LEVEL */
const UAL_GM = 2, UAL_DEVELOPER = 3;
/** RoomUser.h LOADING_TIME_OUT (s) */
export const LOADING_TIME_OUT_MS = 60_000;
/** KRoom::ms_fPlayTimeNotifyGap (s) */
export const PLAY_TIME_NOTIFY_GAP = 5;
/** KDungeonRoom: Init( RT_DUNGEON, 4 ); observer slots (KRoomUserManager UT_OBSERVER) */
export const DUNGEON_SLOTS = 4;
export const OBSERVER_SLOTS = 3;
/** Room.h REE_DROP_EVENT_PROB_DEFAULT */
const DROP_EVENT_PROB_DEFAULT = 1;
/** KncUid: ReservedID bits 40–47 = room type, ServerID bits 48–55 (CXSLRoom::GetRoomType) */
export const roomTypeOfUid = (uid: bigint) => Number((uid >> 40n) & 0xffn);
export function makeRoomUid(index: number, roomType: number, serverId: number): bigint {
  return (BigInt(serverId & 0xff) << 48n) | (BigInt(roomType & 0xff) << 40n) | BigInt(index & 0xff_ffff_ffff);
}

/** messages from the room to one member's GS user (ERM_* ACK/NOT handlers of KGSUser) */
export interface RoomLink {
  /** ACK/NOT whose GS handler only forwards it as the matching EGS_* event */
  send(id: number, body?: unknown): void;
  /** ERM_GAME_START_NOT → EGS_STATE_CHANGE_GAME_START_NOT (GS fills m_iSpirit) */
  gameStartNot(not: KEGS_STATE_CHANGE_GAME_START_NOT): void;
  /** ERM_PLAY_START_NOT → EGS_HENIR_REWARD_COUNT_NOT + EGS_PLAY_START_NOT */
  playStartNot(not: KEGS_PLAY_START_NOT): void;
  /** ERM_UPDATE_BUFF_INFO_NOT → KGSUser::SendUpdateBuffInfo → ERM_UPDATE_BUFF_INFO_IN_ROOM_NOT back to the room */
  updateBuffInfo(): void;
  /** ERM_SERVER_CHECK_HACK_USER_NOT */
  hackNot(type: number): void;
  /** ERM_GAME_LOADING_TIME_OUT_NOT (the room already removed the user) */
  loadingTimeOut(): void;
}

export interface RoomDeps {
  dungeons: DungeonManager;
  /** KGameSysVal::GetLimitsLevel */
  limitsLevel: number;
  /** m_wstrUDPRelayIP / m_usUDPRelayPort (doc 10 §6: public IP + NCUDP port) */
  relayIP: string;
  relayPort: number;
  /** Center local IP for m_wstrCNIP (GM only) */
  cnIP: string;
  rng?: DungeonRng;
  now?: () => number;
}

export class RoomUser {
  state: number = RUS.INIT;
  host = false;
  ready = false;
  trade = false;
  loadingProgress = 0;
  loadingSince = 0;
  stageLoaded = false;
  /** m_iNowStageID (GO_NEXT) / m_iSubStageID */
  stageId = -1;
  subStageId = -1;
  die = false;
  constructor(public info: KRoomUserInfo, readonly link: RoomLink, public slot: number) {}
  get uid() { return this.info.m_nUnitUID; }
  get authLevel() { return this.info.m_cAuthLevel; }
  isPlaying() { return this.state === RUS.LOAD || this.state === RUS.PLAY; }
  isReady() { return (this.host || this.ready) && !this.trade; }
  /** KRoomUser::IsLoadingTimeOut: AuthLevel ≥ 1 never times out */
  isLoadingTimeOut(now: number) { return this.authLevel < 1 && this.state === RUS.LOAD && now - this.loadingSince >= LOADING_TIME_OUT_MS; }
}

/** KRoomUserInfo() / KUnitSkillData() defaults (CommonPacket.h) — the m_kRoomUserInfo of an empty slot */
export function emptyRoomUserInfo(): KRoomUserInfo {
  return make<KRoomUserInfo>('KRoomUserInfo', {
    m_sServerGroupID: -1, m_iPcBangType: -1,
    m_UnitSkillData: make('KUnitSkillData', { m_nActiveSkillPagesNumber: 1, m_nTheNumberOfSkillPagesAvailable: 1 }),
  });
}

/** KRoomInfo::Initialize (CommonPacket.h L1441) — e.g. the m_RoomInfo of a failed EGS_CREATE_TUTORIAL_ROOM_ACK */
export function defaultRoomInfo(): KRoomInfo {
  return make<KRoomInfo>('KRoomInfo', { m_RoomType: -1, m_bPublic: true, m_PVPGameType: -1, m_iPVPChannelClass: -1 });
}

function emptySlot(index: number): KRoomSlotInfo {
  return { m_Index: index, m_SlotState: SS.EMPTY, m_bHost: false, m_bReady: false, m_bPitIn: false, m_bTrade: false, m_TeamNum: 0, m_kRoomUserInfo: emptyRoomUserInfo() };
}

const clearedNextStage = (): NextStage => ({ clearType: CT.GAME, stage: -1, sub: -1, rate: 100, speech: 0 });

export class DungeonRoom {
  state: number = RS.INIT;
  // ---- SetRoomInfo ----
  roomType: number = RT.DUNGEON;
  roomListId = 0;
  name = '';
  isPublic = true;
  password = '';
  worldId = 0;
  difficulty = 0;
  dungeonId = 0;
  dungeonMode = 0;
  getItemType = 0;
  partyUid = 0n;
  startedByAutoParty = false;
  playTimeLimit = 0;
  // ---- KRoom ----
  remaining = -1;
  private playTimeNotAt = 0;
  readonly slots: (RoomUser | undefined)[] = new Array(DUNGEON_SLOTS).fill(undefined);
  // ---- KDungeonRoom ----
  stageId = 0;
  subStageId = 0;
  firstStage = true;
  firstSubStage = true;
  nextStage: NextStage = clearedNextStage();
  clearConditionIndex = 0;
  averageLevelAtStart = 0;
  highestLevelAtStart = 0;
  goNext = { before: -1, next: -1 };
  /** m_usLoadingState (CheckLoadingSuccess) */
  loadingState = 0;
  /** m_mapStageLoadingCheck */
  readonly stageLoadingCheck = new Map<number, number>();
  // ---- KRoomMonsterManager ----
  npcUidSeq = 1;
  readonly aliveNpc = new Map<number, KNPCUnitReq>();
  readonly deadNpc = new Map<number, KNPCUnitReq>();
  /** NPC_UNIT_CREATE drops granted per (stage, sub, npc id) — NPC_DROP_TIMES */
  private readonly npcDropCount = new Map<string, number>();
  private readonly rng: DungeonRng;
  private readonly now: () => number;

  constructor(readonly uid: bigint, readonly deps: RoomDeps) {
    this.rng = deps.rng ?? defaultRng;
    this.now = deps.now ?? Date.now;
  }

  get dungeonIdAndDif() { return this.dungeonId + this.difficulty; }
  members(): RoomUser[] { return this.slots.filter((s): s is RoomUser => !!s); }
  user(unitUid: bigint): RoomUser | undefined { return this.members().find(m => m.uid === unitUid); }
  isEmpty() { return this.members().length === 0; }
  /** KRoomUserManager::CheckAuthLevel: UAL_GM ≤ auth ≤ UAL_DEVELOPER */
  checkAuthLevel(unitUid: bigint) { const a = this.user(unitUid)?.authLevel ?? 0; return a >= UAL_GM && a <= UAL_DEVELOPER; }

  // ------------------------------------------------------------------------------------------------
  // GetRoomInfo / GetRoomSlotInfo

  roomInfo(): KRoomInfo {
    return make<KRoomInfo>('KRoomInfo', {
      m_RoomType: this.roomType, m_RoomUID: this.uid, m_uiRoomListID: this.roomListId, m_RoomName: this.name, m_RoomState: this.state,
      m_bPublic: this.isPublic, m_bTeamBalance: false, m_wstrPassword: this.password,
      m_MaxSlot: DUNGEON_SLOTS /* GetNumOpenSlot: no slot is ever closed in a dungeon room */, m_JoinSlot: this.members().length,
      m_wstrUDPRelayIP: this.deps.relayIP, m_usUDPRelayPort: this.deps.relayPort, m_bStartedByAutoParty: this.startedByAutoParty,
      m_PVPGameType: PGT_TEAM, m_bIsItemMode: false, m_iPVPChannelClass: -1, m_WinKillNum: 0, m_bCanIntrude: false,
      m_fPlayTime: this.playTimeLimit, m_WorldID: this.worldId, m_ShowPvpMapWorldID: 0, m_DifficultyLevel: this.difficulty,
      m_iDungeonID: this.dungeonId, m_cGetItemType: this.getItemType, m_cDungeonMode: this.dungeonMode,
      // KRoomInfo::Initialize values that GetRoomInfo does not set
      m_iPartyUID: 0n, m_iBattleFieldID: 0, m_mapAllPlayersSelectedMap: new Map(), m_bDefenceDungeonOpen: false,
    });
  }

  /** KRoomSlot::GetSlotInfo: SS_WAIT + (user state − S_INIT), at most SS_PLAY */
  slotInfo(): KRoomSlotInfo[] {
    return this.slots.map((m, i) => !m ? emptySlot(i) : {
      m_Index: i, m_SlotState: Math.min(SS.PLAY, SS.WAIT + (m.state - RUS.INIT)), m_bHost: m.host, m_bReady: m.ready,
      m_bPitIn: false, m_bTrade: m.trade, m_TeamNum: 0, m_kRoomUserInfo: m.info,
    });
  }
  observerSlotInfo(): KRoomSlotInfo[] { return Array.from({ length: OBSERVER_SLOTS }, (_, i) => emptySlot(i)); }

  broadcast(id: number, body?: unknown) { for (const m of this.members()) m.link.send(id, body); }

  // ------------------------------------------------------------------------------------------------
  // ERM_OPEN_DUNGEON_ROOM_REQ (DungeonRoom.cpp L2312)

  open(req: KRoomInfo, info: KRoomUserInfo, link: RoomLink): { iOK: number; cnIP: string } {
    if (this.state !== RS.INIT) return { iOK: ERR.ERR_ROOM_09, cnIP: '' };
    // 99 U8 / doc 11 §1: a dungeon without loaded data (39608 has no DungeonData entry) cannot be played
    if (!this.deps.dungeons.dungeons.has(req.m_iDungeonID + req.m_DifficultyLevel)) return { iOK: ERR.ERR_ROOM_30, cnIP: '' };
    // KDungeonRoom::SetRoomInfo
    this.roomType = req.m_RoomType;
    this.roomListId = req.m_uiRoomListID;
    this.isPublic = req.m_bPublic;
    this.password = req.m_wstrPassword;
    this.worldId = req.m_WorldID;
    this.difficulty = req.m_DifficultyLevel;
    this.dungeonId = req.m_iDungeonID;
    this.dungeonMode = req.m_cDungeonMode;
    this.partyUid = req.m_iPartyUID;
    this.startedByAutoParty = req.m_bStartedByAutoParty;
    this.getItemType = req.m_cGetItemType <= DGIT.NONE || req.m_cGetItemType >= DGIT.END ? DGIT.RANDOM : req.m_cGetItemType;
    this.name = req.m_RoomName;
    this.playTimeLimit = req.m_fPlayTime;
    if (!this.enterRoom(info, link)) return { iOK: ERR.ERR_ROOM_30, cnIP: '' };
    this.state = RS.WAIT;
    return { iOK: ERR.NET_OK, cnIP: this.checkAuthLevel(info.m_nUnitUID) ? this.deps.cnIP : '' };
  }

  /** KRoomUserManager::EnterRoom: first empty slot; the first user becomes host (SetHost also sets ready) */
  private enterRoom(info: KRoomUserInfo, link: RoomLink): boolean {
    if (this.user(info.m_nUnitUID)) return false;
    const i = this.slots.findIndex(s => !s);
    if (i < 0) return false;
    const m = new RoomUser(info, link, i);
    if (!this.members().some(x => x.host)) { m.host = true; m.ready = true; }
    this.slots[i] = m;
    return true;
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_GAME_START_REQ (DungeonRoom.cpp L2601)

  gameStart(unitUid: bigint): void {
    const m = this.user(unitUid);
    const ack = (iOK: number) => m?.link.send(EV.EGS_STATE_CHANGE_GAME_START_ACK, { m_iOK: iOK });
    if (!m) return; // the GS only forwards for a user of this room
    if (this.state !== RS.WAIT) return ack(ERR.ERR_ROOM_09);
    if (!m.host) return ack(ERR.ERR_ROOM_08); // VERIFY_HOST (no observers in v1)
    if (!this.members().every(x => x.isReady())) return ack(ERR.ERR_ROOM_10);
    this.startGame();
    ack(ERR.NET_OK);
    const not = make<KEGS_STATE_CHANGE_GAME_START_NOT>('KEGS_STATE_CHANGE_GAME_START_NOT', {
      m_cRoomState: this.state, m_iGameType: PGT_TEAM, m_sWorldID: this.worldId, m_vecSlot: this.slotInfo(), m_vecInventorySlotInfo: [],
    });
    for (const x of this.members()) x.link.gameStartNot({ ...not, m_vecSlot: not.m_vecSlot });
    // StartGame broadcast ERM_UPDATE_BUFF_INFO_NOT (UL_ALL) before the ACK; each GS answers with
    // ERM_UPDATE_BUFF_INFO_IN_ROOM_NOT, which the Center processes after this handler → 928 after 143/144
    for (const x of this.members()) x.link.updateBuffInfo();
  }

  /** KRoom::StartGame + KDungeonRoom::StartGame (v1 subset) */
  private startGame() {
    this.remaining = -1;
    const now = this.now();
    for (const m of this.members()) {
      if (!m.isReady()) continue;
      m.loadingProgress = 0; m.stageLoaded = false; m.stageId = -1; m.die = false;
      m.state = RUS.LOAD; m.loadingSince = now;
    }
    this.state = RS.LOAD;
    // KDungeonMonsterManager::StartGame
    this.npcUidSeq = 1; this.aliveNpc.clear(); this.deadNpc.clear(); this.npcDropCount.clear();
    this.stageId = 0; this.subStageId = 0;
    this.firstStage = true; this.firstSubStage = true;
    this.nextStage = clearedNextStage();
    this.goNext = { before: -1, next: -1 };
    this.loadingState = 0;
    this.stageLoadingCheck.clear();
    // GetHighestUserLevel / GetAverageUserLevel( DE_CALC_AVERAGE_INCLUDE_LEVEL_GAP = 5 )
    const levels = this.members().map(x => x.info.m_ucLevel);
    const highest = levels.reduce((a, b) => Math.max(a, b), 0);
    const counted = levels.filter(l => highest - l <= 5);
    const average = counted.length ? Math.trunc(counted.reduce((a, b) => a + b, 0) / counted.length) : 0;
    this.highestLevelAtStart = highest > 0 ? highest : this.deps.limitsLevel;
    this.averageLevelAtStart = average > 0 ? average : this.deps.limitsLevel;
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_UPDATE_BUFF_INFO_IN_ROOM_NOT (Room.cpp L2222): VERIFY_STATE (log only) → broadcast 928

  updateBuffInfoInRoom(unitUid: bigint, buffs: KBuffInfo[], gameStat: KStat): void {
    if (!([RS.WAIT, RS.LOAD, RS.PLAY, RS.RESULT, RS.WAIT_FOR_DEFENCE] as number[]).includes(this.state)) return;
    const m = this.user(unitUid);
    if (!m) return;
    m.info.m_vecBuffInfo = buffs;
    m.info.m_kGameStat = gameStat;
    const not: KEGS_UPDATE_BUFF_INFO_IN_ROOM_NOT = { m_iUnitUID: unitUid, m_vecActivateBuffList: buffs, m_kGameStat: gameStat };
    this.broadcast(EV.EGS_UPDATE_BUFF_INFO_IN_ROOM_NOT, not);
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_GAME_LOADING_REQ (Room.cpp L1289)

  gameLoading(unitUid: bigint, progress: number): void {
    const m = this.user(unitUid);
    const link = m?.link;
    if (!link) return;
    const ack = (iOK: number) => link.send(EV.EGS_GAME_LOADING_ACK, { m_iOK: iOK });
    if (this.state !== RS.LOAD && this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (this.state === RS.PLAY) return ack(ERR.NET_OK);
    if (!m.isPlaying()) return ack(ERR.ERR_ROOM_13); // SetLoadingProgress → GetUser( UT_GAME ) of a playing user
    m.loadingProgress = progress;
    ack(ERR.NET_OK);
    const not: KEGS_GAME_LOADING_NOT = { m_iUnitUID: unitUid, m_iLoadingProgress: progress };
    this.broadcast(EV.EGS_GAME_LOADING_NOT, not);
    this.checkAllPlayerFinishLoading();
  }

  /** KRoom::CheckAllPlayerFinishLoading: every playing user's progress is outside [0, 100) */
  private checkAllPlayerFinishLoading() {
    if (this.state !== RS.LOAD) return;
    const playing = this.members().filter(m => m.isPlaying());
    if (playing.length === 0 || playing.some(m => m.loadingProgress >= 0 && m.loadingProgress < 100)) return;
    this.broadcast(EV.EGS_GAME_LOADING_ALL_UNIT_OK_NOT);
    this.startPlay();
    const not = make<KEGS_PLAY_START_NOT>('KEGS_PLAY_START_NOT', { m_RoomState: this.state, m_vecSlot: this.slotInfo(), m_iDungeonID: this.dungeonIdAndDif });
    for (const m of this.members()) m.link.playStartNot(not);
  }

  /** KRoom::StartPlay */
  private startPlay() {
    this.remaining = this.playTimeLimit;
    for (const m of this.members()) if (m.state === RUS.LOAD) { m.loadingProgress = -1; m.die = false; m.state = RUS.PLAY; }
    this.playTimeNotAt = this.now();
    this.state = RS.PLAY;
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_DUNGEON_STAGE_LOAD_REQ (DungeonRoom.cpp L2655)

  stageLoad(unitUid: bigint, reqStageId: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_DUNGEON_STAGE_LOAD_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    let stageId = reqStageId;
    if (!this.checkAuthLevel(unitUid)) {
      if (!this.firstStage) {
        const ct = this.nextStage.clearType;
        if (ct !== CT.STAGE && ct !== CT.STAGE_FORCE && ct !== CT.STAGE_SECRET) return ack(ERR.ERR_ROOM_51);
        stageId = this.nextStage.stage;
      } else {
        stageId = 0;
        this.firstStage = false;
      }
    }
    this.firstSubStage = true;
    this.nextStage = clearedNextStage();
    const seen = this.stageLoadingCheck.get(stageId);
    if (seen !== undefined) {
      this.stageLoadingCheck.set(stageId, seen + 1);
      ack(ERR.ERR_ROOM_22);
      if (seen + 1 >= 5) m.link.hackNot(HCT_DUNGEON_STAGE_LOADING); // 99 decision: report only, no kick
      return;
    }
    const r = this.deps.dungeons.getNPCData(this.dungeonIdAndDif, stageId, this.averageLevelAtStart, this.rng);
    if (!r) return ack(ERR.ERR_ROOM_22);
    this.stageId = stageId;
    ack(ERR.NET_OK);
    // event / time-drop / secret-extra / attribute monsters: not for the tutorial and not in v1
    const not = make<KEGS_DUNGEON_STAGE_LOAD_NOT>('KEGS_DUNGEON_STAGE_LOAD_NOT', {
      m_iStageID: stageId, m_iNumMember: this.members().length, m_mapNPCData: new Map(), m_mapAttribNpcInfo: new Map(),
      m_fItemDropEventProbRate: DROP_EVENT_PROB_DEFAULT, m_bWithPlayPcBangEvent: false,
    });
    for (const [sub, list] of [...r.npcData.entries()].sort((a, b) => a[0] - b[0])) {
      if (list.length > 0) {
        // anti-hack checker NPC (DungeonRoom.cpp L3010)
        const chk = initNPCUnitReq();
        chk.m_NPCID = NUI_DUNGEON_CHECKER1 + (this.rng.rand() % 5);
        chk.m_KeyCode = -1;
        chk.m_bFocusCamera = false;
        chk.m_nStartPos = this.deps.dungeons.getStartPosByRandom(this.dungeonIdAndDif, this.stageId, sub, this.rng);
        chk.m_bActive = false;
        chk.m_bShowGage = false;
        chk.m_Level = this.deps.limitsLevel;
        chk.m_bNoDrop = true;
        if (chk.m_nStartPos === -1) chk.m_nStartPos = list[0]!.m_nStartPos;
        list.push(chk);
      }
      for (const npc of list) this.createMonster(npc);
      not.m_mapNPCData.set(sub, { m_NPCList: list });
    }
    this.broadcast(EV.EGS_DUNGEON_STAGE_LOAD_NOT, not);
    this.stageLoadingCheck.set(stageId, 1);
  }

  /** KRoomMonsterManager::CreateMonster: next NPC UID, alive list */
  private createMonster(npc: KNPCUnitReq) {
    npc.m_UID = this.npcUidSeq++;
    this.aliveNpc.set(npc.m_UID, npc);
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_DUNGEON_STAGE_LOAD_COMPLETE_REQ (L3401)

  stageLoadComplete(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    this.loadingState = EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ;
    m.stageLoaded = true;
    ack(ERR.NET_OK);
    this.broadcast(EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_NOT, { m_iSlotID: m.slot, m_iUnitUID: unitUid });
    this.checkStageStart();
  }

  private allStageLoaded() { return this.members().every(m => !m.isPlaying() || m.stageLoaded); }
  private resetStageLoaded() { for (const m of this.members()) m.stageLoaded = false; }

  private checkStageStart() {
    if (!this.allStageLoaded()) return;
    this.resetStageLoaded();
    this.broadcast(EV.EGS_DUNGEON_STAGE_START_NOT, { m_iStageID: this.stageId });
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_DUNGEON_SUB_STAGE_OPEN_REQ / GO_NEXT / LOAD_COMPLETE (L3576–L3700)

  subStageOpen(unitUid: bigint, reqSub: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_DUNGEON_SUB_STAGE_OPEN_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    let sub = reqSub;
    if (!this.checkAuthLevel(unitUid)) {
      if (!this.firstSubStage) {
        if (this.nextStage.clearType !== CT.SUB_STAGE) return ack(ERR.ERR_ROOM_51);
        sub = this.nextStage.sub;
      } else {
        sub = 0;
        this.firstSubStage = false;
      }
    }
    this.nextStage = clearedNextStage();
    ack(ERR.NET_OK);
    this.subStageId = sub;
    this.npcDropCount.clear();
    this.broadcast(EV.EGS_DUNGEON_SUB_STAGE_OPEN_NOT, { m_iSubStageID: sub });
  }

  subStageGoNext(unitUid: bigint, before: number, next: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.PLAY) return m.link.send(EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    this.loadingState = EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ;
    m.stageId = next;
    m.link.send(EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ACK, { m_iOK: ERR.NET_OK });
    this.goNext = { before, next };
    this.sendGoNextAllNot();
  }

  /** KDungeonRoom::SendDSSGoNextAllNot: every playing, living user has reported a stage id */
  private sendGoNextAllNot() {
    if (this.members().some(m => m.isPlaying() && !m.die && m.stageId === -1)) return;
    for (const m of this.members()) { m.stageId = -1; m.subStageId = -1; }
    this.broadcast(EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ALL_NOT, { m_iBeforeStageID: this.goNext.before, m_iNextStageID: this.goNext.next });
    this.goNext = { before: -1, next: -1 };
  }

  subStageLoadComplete(unitUid: bigint, sub: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    this.loadingState = EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ;
    m.stageLoaded = true;
    m.subStageId = sub;
    ack(ERR.NET_OK);
    if (this.allStageLoaded()) this.subStageStart(sub);
    // ERM_UPDATE_QUEST_INFO_NOT (find-NPC quests): no quests in v1
  }

  /** KDungeonRoom::DungeonSubStageStartProcess (kill / loading statistics are not kept in v1) */
  private subStageStart(sub: number) {
    this.resetStageLoaded();
    this.broadcast(EV.EGS_DUNGEON_SUB_STAGE_START_NOT, { m_iSubStageID: sub });
  }

  /** ERM_DUNGEON_SUB_STAGE_CLEAR_REQ (L3463) */
  subStageClear(unitUid: bigint, clearConditionIndex: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (a: Partial<KEGS_DUNGEON_SUB_STAGE_CLEAR_ACK>) => m.link.send(EV.EGS_DUNGEON_SUB_STAGE_CLEAR_ACK, make<KEGS_DUNGEON_SUB_STAGE_CLEAR_ACK>('KEGS_DUNGEON_SUB_STAGE_CLEAR_ACK', a));
    if (this.state !== RS.PLAY) return ack({ m_iOK: ERR.ERR_ROOM_09 });
    const n = this.deps.dungeons.getNextStage(this.dungeonIdAndDif, this.stageId, this.subStageId, clearConditionIndex, 0, this.rng);
    if (!n) {
      this.nextStage = clearedNextStage();
      return ack({ m_iOK: ERR.ERR_ROOM_51 });
    }
    this.nextStage = n;
    this.clearConditionIndex = clearConditionIndex;
    ack({ m_iOK: ERR.NET_OK, m_iClearType: n.clearType, m_iStageIndex: n.stage, m_iSubStageIndex: n.sub });
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_NPC_UNIT_CREATE_REQ (L3804) / ERM_NPC_UNIT_DIE_REQ (L3951)

  npcUnitCreate(unitUid: bigint, reqs: KNPCUnitReq[]): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_NPC_UNIT_CREATE_ACK, { m_iOK: iOK });
    if (this.state === RS.RESULT) return ack(ERR.NET_OK); // VERIFY_ROOM_STATE_WARN: ACK only
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    ack(ERR.NET_OK);
    const not = make<KEGS_NPC_UNIT_CREATE_NOT>('KEGS_NPC_UNIT_CREATE_NOT', { m_vecNPCUnitAck: [], m_mapAttribNpcInfo: new Map(), m_iBattleFieldID: 0 });
    for (const req of reqs) {
      const npc: KNPCUnitReq = { ...req };
      const key = `${this.stageId}/${this.subStageId}/${npc.m_NPCID}`;
      const allowed = this.deps.dungeons.npcDropTime(this.dungeonIdAndDif, this.stageId, this.subStageId, npc.m_NPCID);
      const used = this.npcDropCount.get(key) ?? 0;
      if (allowed > used) this.npcDropCount.set(key, used + 1);
      else npc.m_bNoDrop = true;
      this.createMonster(npc);
      // m_iAllyUID > 0 → ally registration (ally NPCs are not tracked in v1)
      not.m_vecNPCUnitAck.push({ m_kNPCUnitReq: npc });
    }
    this.broadcast(EV.EGS_NPC_UNIT_CREATE_NOT, not);
  }

  npcUnitDie(unitUid: bigint, req: KEGS_NPC_UNIT_DIE_REQ): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_NPC_UNIT_DIE_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    const npc = this.aliveNpc.get(req.m_nDieNPCUID);
    if (!npc) return ack(ERR.ERR_ROOM_21); // IsMonsterAlive == false (unknown or already dead)
    ack(ERR.NET_OK);
    this.aliveNpc.delete(req.m_nDieNPCUID);
    this.deadNpc.set(req.m_nDieNPCUID, npc);
    // EXP / drops / quest counters: v1 sends an empty EXP list (the tutorial NPCs are NO_DROP anyway).
    // Killing the checker NPC (HCT_CANT_KILL_NPC) is a no-op in the original GS as well.
    const not: KEGS_NPC_UNIT_DIE_NOT = { m_nDieNPCUID: req.m_nDieNPCUID, m_iNPCID: npc.m_NPCID, m_cAttUnitType: req.m_cAttUnitType, m_uiAttUnit: req.m_uiAttUnit, m_EXPList: new Map() };
    this.broadcast(EV.EGS_NPC_UNIT_DIE_NOT, not);
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_LEAVE_ROOM_REQ → KRoom::OnLeaveRoom (Room.cpp L860) / KDungeonRoom::OnLeaveRoom (L5867)

  /** returns the ERM_LEAVE_ROOM_ACK for the leaving user */
  leave(unitUid: bigint, reason: number): KEGS_LEAVE_ROOM_ACK {
    const ack = make<KEGS_LEAVE_ROOM_ACK>('KEGS_LEAVE_ROOM_ACK', { m_iOK: ERR.NET_OK });
    if (this.state === RS.INIT || this.state === RS.CLOSE) { ack.m_iOK = ERR.ERR_ROOM_09; return ack; } // U1: one ACK
    // the tutorial sends no ERM_UPDATE_DUNGEON_UNIT_INFO_NOT; statistics / logs are not kept in v1
    if (reason === ERR.NOT_LEAVE_ROOM_REASON_22 || reason === ERR.NOT_LEAVE_ROOM_REASON_27 || reason === ERR.NOT_LEAVE_ROOM_REASON_34) ack.m_iReason = reason;
    if (this.state === RS.WAIT || this.state === RS.RETURN_TO_FIELD) ack.m_bNotLeaveParty = true;
    if (!this.removeUser(unitUid)) { ack.m_iOK = ERR.ERR_SLOT_04; return ack; }
    this.afterLeave([unitUid]);
    return ack;
  }

  /** KRoomUserManager::LeaveRoom: free the slot, hand the host over */
  private removeUser(unitUid: bigint): boolean {
    const m = this.user(unitUid);
    if (!m) return false;
    this.slots[m.slot] = undefined;
    if (m.host) {
      const next = this.members()[0];
      if (next) { next.host = true; next.ready = true; }
    }
    return true;
  }

  /** after one or more users left: EGS_LEAVE_ROOM_NOT to the rest, stage checks, empty → S_CLOSE */
  private afterLeave(left: bigint[]) {
    if (this.isEmpty()) { this.state = RS.CLOSE; return; }
    for (const uid of left) {
      const not = make<KEGS_LEAVE_ROOM_NOT>('KEGS_LEAVE_ROOM_NOT', {
        m_cRoomState: this.state, m_iUnitUID: uid, m_iReason: 0, m_vecSlot: this.slotInfo(), m_vecObserverSlot: this.observerSlotInfo(),
      });
      this.broadcast(EV.EGS_LEAVE_ROOM_NOT, not);
    }
    if (this.state === RS.LOAD || this.state === RS.PLAY) this.checkLoadingSuccess();
  }

  /** KDungeonRoom::CheckLoadingSuccess: the leaver may have been the last one everybody waited for */
  private checkLoadingSuccess() {
    switch (this.loadingState) {
      case EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ: this.checkStageStart(); break;
      case EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ: this.sendGoNextAllNot(); break;
      case EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ: if (this.allStageLoaded()) this.subStageStart(this.subStageId); break;
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Tick (Room.cpp L69): returns true when the room is closed and can be dropped

  tick(): boolean {
    switch (this.state) {
      case RS.CLOSE: return true;
      case RS.LOAD: this.checkGameLoadingTimeOut(); break;
      case RS.PLAY: this.checkRemainingPlayTime(); this.checkGameLoadingTimeOut(); break;
    }
    return false;
  }

  /** KRoom::CheckRemainingPlayTime: every 5 s EGS_REMAINING_PLAY_TIME_NOT; ≤ 0 → EGS_PLAY_TIME_OUT_NOT once */
  private checkRemainingPlayTime() {
    if (this.remaining <= 0) return;
    const elapsed = (this.now() - this.playTimeNotAt) / 1000;
    if (elapsed < PLAY_TIME_NOTIFY_GAP) return;
    this.remaining -= elapsed;
    if (this.remaining <= 0) { this.broadcast(EV.EGS_PLAY_TIME_OUT_NOT); return; }
    this.playTimeNotAt = this.now();
    this.broadcast(EV.EGS_REMAINING_PLAY_TIME_NOT, this.remaining);
  }

  /** KRoom::CheckGameLoadingTimeOut → KDungeonRoom::HandleTimeOutUser (fixed: one NOT per timed-out unit) */
  private checkGameLoadingTimeOut() {
    const now = this.now();
    const out = this.members().filter(m => m.isLoadingTimeOut(now));
    if (out.length === 0) return;
    for (const m of out) {
      this.removeUser(m.uid);
      m.link.loadingTimeOut();
    }
    this.afterLeave(out.map(m => m.uid));
  }
}

/** the Center's room list (one process, one channel: 99 U3) */
export class RoomManager {
  readonly rooms = new Map<bigint, DungeonRoom>();
  private nextIndex = 1;
  private timer?: ReturnType<typeof setInterval>;
  constructor(readonly deps: RoomDeps, readonly serverId: number) {}

  createDungeonRoom(): DungeonRoom {
    const room = new DungeonRoom(makeRoomUid(this.nextIndex++, RT.DUNGEON, this.serverId), this.deps);
    this.rooms.set(room.uid, room);
    return room;
  }
  get(uid: bigint) { return this.rooms.get(uid); }
  roomOfUnit(unitUid: bigint): DungeonRoom | undefined {
    for (const r of this.rooms.values()) if (r.state !== RS.CLOSE && r.user(unitUid)) return r;
    return undefined;
  }
  /** KCnRoomManager tick → KRoom::Tick; S_CLOSE rooms are dropped (CloseRoom) */
  tick() {
    for (const [uid, r] of this.rooms) {
      try { if (r.tick()) this.rooms.delete(uid); } catch (e) { log.error(`room ${uid} tick:`, e); }
    }
  }
  start(intervalMs = 1000) { this.timer ??= setInterval(() => this.tick(), intervalMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.rooms.clear(); }
}
