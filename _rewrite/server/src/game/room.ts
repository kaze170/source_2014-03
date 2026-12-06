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
 * Milestone 2 (doc 14): single-open dungeon with the start count (§1.5), NPC EXP / ED / item drops (§2, §5.1–§5.2),
 * pickup (§5.5), player death and play info (§6), END_GAME → Result_DUNGEON → UPDATE_DUNGEON_UNIT_INFO (§4, §7.2),
 * RESULT_SUCCESS → return to field (§7.3), the leave penalty (§7.4).
 * Not in v1: event / time-drop / attribute monsters, henir, secret-stage specials, quests, statistics logs, buffs
 * (the buff lists are empty), defence dungeons, intrusion, zombie checks, parties (doc 14 §9 M2-5).
 */
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type {
  KSubQuestInfo,
  KRoomInfo, KRoomSlotInfo, KRoomUserInfo, KStat, KNPCUnitReq, KEGS_STATE_CHANGE_GAME_START_NOT, KEGS_PLAY_START_NOT,
  KEGS_GAME_LOADING_NOT, KEGS_LEAVE_ROOM_NOT, KEGS_LEAVE_ROOM_ACK, KEGS_DUNGEON_STAGE_LOAD_NOT, KEGS_NPC_UNIT_CREATE_NOT,
  KEGS_NPC_UNIT_DIE_REQ, KEGS_NPC_UNIT_DIE_NOT, KEGS_DUNGEON_SUB_STAGE_CLEAR_ACK, KEGS_UPDATE_BUFF_INFO_IN_ROOM_NOT, KBuffInfo,
  KEXPData, KDropItemData, KEGS_DROP_ITEM_NOT, KEGS_GET_ITEM_REQ, KEGS_GET_ITEM_NOT, KEGS_USER_UNIT_DIE_REQ, KEGS_USER_UNIT_DIE_NOT,
  KEGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT, KDungeonPlayResultInfo, KEGS_END_GAME_NOT, KEGS_END_GAME_DUNGEON_RESULT_DATA_NOT,
  KDungeonUnitResultInfo, KEGS_RESULT_ALL_UNIT_SUCCESS_NOT, KEGS_PARTY_GAME_START_NOT, KEGS_CHAR_LEVEL_UP_NOT, KInventoryItemInfo,
} from '../proto/gen/types';
import { type DungeonManager, type DungeonRng, type NextStage, defaultRng, CT, NUI_DUNGEON_CHECKER1, initNPCUnitReq, isTutorialDungeon, DungeonManager as DM } from '../data/dungeon';
import { type DropTable, isDropDieState, NDS, MG, monsterTypeFactor, levelBalanceRate, isEventDungeon, isItemDropDungeon, canEventDrop } from '../data/drop';
import type { ItemTemplet } from '../data/gamedata';
import { type QuestData, type QuestTemplet, QT, SQT, isCollectionType } from '../data/quest';
import { IT } from './inventory';
import { dungeonResult, killWeight, weightByDungeonId, RANK } from './result';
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

/**
 * KRoomUserManager party bonus (doc 16 §3.1): by the number of live members (at least 1) — 1 → 0, 2 → 0.5, 3 → 1.0,
 * 4 → 1.5 — times the difficulty factor (normal 1.0, hard 2.0, expert 2.25; ResultData_new.lua PartyDifficultyBonus).
 */
export function partyBonusRate(liveCount: number): number {
  const n = Math.max(1, liveCount);
  return n <= 1 ? 0 : Math.fround((n - 1) * 0.5);
}
export function partyDifficultyRate(difficulty: number): number {
  return difficulty >= 2 ? 2.25 : difficulty === 1 ? 2.0 : 1.0;
}
/** trunc( value × party rate × difficulty rate ) (AddDungeonRewardEXP / AddDungeonRewardED) */
export function partyBonus(value: number, liveCount: number, difficulty: number): number {
  return Math.max(0, Math.trunc(Math.fround(value * partyBonusRate(liveCount) * partyDifficultyRate(difficulty))));
}
/** Result_DUNGEON: MVP only with at least this many members (doc 16 §3.4) */
export const MVP_MIN_MEMBER = 3;

/** KDungeonRoom TE_TIME_COUNT: RE_TIME_COUNT_LIMIT (Room.h L24) */
export const TIME_COUNT_LIMIT = 3;
/** ReserveEndPlay delay after a player died (KRoom::CheckEndPlay) */
export const END_PLAY_DELAY_MS = 15_000;
/** S_RETURN_TO_FIELD: time a unit gets to leave before the next one (KRoom tick) */
export const RETURN_TO_FIELD_GAP_MS = 3_000;
/** CXSLRoom::TEAM_NUM */
export const TN = { RED: 0, BLUE: 1, MONSTER: 2 } as const;
/** CXSLUnit::UC_ARME_VOID_PRINCESS etc.: m_bSpecChar2 checks unit class 31 (M2-10) */
const SPEC_CHAR2_CLASS = 31;
/** NOT_LEAVE_ROOM_REASON_23 = disconnect (no endurance penalty) */
const LEAVE_REASON_DISCONNECT = 133;
/** KDungeonRoom::OnLeaveRoom: endurance damage of every equipped item (DecreaseEquippedItemEndurance( 2000 )) */
export const LEAVE_ENDURANCE_DAMAGE = 2000;

/** ERM_NPC_UNIT_DIE_NOT as the GS receives it (KERM_NPC_UNIT_DIE_NOT, the parts v1 uses) */
export interface RoomNpcDieNot {
  not: KEGS_NPC_UNIT_DIE_NOT;
  dungeonIdAndDif: number;
  /** m_cDungeonMode (quest hunt check, doc 15 §2.3) */
  dungeonMode: number;
  userCount: number;
  noDrop: boolean;
  subStageExpNpcNum: number;
  decreaseEndurance: boolean;
}

/** ERM_UPDATE_DUNGEON_UNIT_INFO_NOT (KERM_UPDATE_DUNGEON_UNIT_INFO_NOT, the parts v1 uses; doc 14 §4.3 / §7.4) */
export interface UpdateDungeonUnitInfo {
  /** what the GS adds (bonus parts, or the leave penalty) */
  exp: number;
  ed: number;
  dungeonIdAndDif: number;
  clear: boolean;
  maxScore: number;
  maxTotalRank: number;
  userCount: number;
  playTime: number;
  outRoom: boolean;
  /** m_mapGetItem: item id → count (display only) */
  getItems: Map<number, number>;
  /** leave with reason ≠ 23: endurance damage of the equipped items */
  leaveEnduranceDamage: number;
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
  // ---- milestone 2 ----
  /** ERM_PARTY_OPEN_DUNGEON_ROOM_NOT (TimeCountFinishProcess): the GS enters S_ROOM and sends EGS_PARTY_GAME_START_NOT */
  partyOpenDungeonRoomNot(not: KEGS_PARTY_GAME_START_NOT): void;
  /** ERM_NPC_UNIT_DIE_NOT: EXP / level up / endurance / spirit on the GS */
  npcDieNot(n: RoomNpcDieNot): void;
  /** ERM_GET_ITEM_NOT: forward; m_mapGetED of this unit → in-memory ED */
  getItemNot(not: KEGS_GET_ITEM_NOT): void;
  /** ERM_GET_ITEM_INSERT_TO_INVENTORY_NOT: the GS creates the item (or puts it into the temp inventory) */
  insertItem(itemId: number): void;
  /** ERM_END_GAME_DUNGEON_RESULT_DATA_NOT */
  resultData(not: KEGS_END_GAME_DUNGEON_RESULT_DATA_NOT): void;
  /** ERM_UPDATE_DUNGEON_UNIT_INFO_NOT */
  updateDungeonUnitInfo(info: UpdateDungeonUnitInfo): void;
  /** ERM_RESULT_ALL_UNIT_SUCCESS_NOT: the GS answers ERM_NEXT_RETURN_TO_FIELD_NOT and sends EGS_RESULT_ALL_UNIT_SUCCESS_NOT */
  resultAllUnitSuccess(not: KEGS_RESULT_ALL_UNIT_SUCCESS_NOT): void;
  /** the S_RETURN_TO_FIELD tick removed this unit from the room */
  returnedToField(): void;
  /** ERM_CLEAR_TEMP_INVENTORY_NOT (after each EGS_DUNGEON_STAGE_START_NOT) */
  clearTempInventory(): void;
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
  /** KDropTable (doc 14 §2); without it NPC deaths give nothing (the tutorial behaviour) */
  drops?: DropTable;
  /** CXSLItemManager::GetItemTemplet */
  itemTemplet?: (itemId: number) => ItemTemplet | undefined;
  /** CXSLQuestManager (quest item drops, doc 15 §2.5); without it no quest items drop */
  quests?: QuestData;
}

/** KDungeonPlayInfo kept by KRoomUser::SetDungeonPlayInfo (EGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT) */
const emptyPlayInfo = (): KEGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT => ({ m_ComboScore: 0, m_TechScore: 0, m_nDamageCount: 0, m_iTotalAttackedDamage: 0, m_iTotalRecoveryHP: 0, m_iUsingKindOfSkill: 0 });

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
  // ---- result data (KRoomUser) ----
  /** UpdateOldExpED: EXP / ED before the game (m_iCurEXP / m_iCurED of the open REQ) */
  oldExp = 0;
  oldED = 0;
  rewardExp = 0;
  rewardED = 0;
  /** the party bonus part of the NPC EXP (KEXPData::m_iPartyEXP, doc 16 §3.2) */
  partyExp = 0;
  /** Σ m_mapDamageByUser of the dead NPCs (MVP, doc 16 §3.4) */
  damage = 0;
  killNpc = 0;
  playInfo = emptyPlayInfo();
  /** SetDungeonUnitInfo (MY_USER_UNIT_INFO_TO_SERVER) */
  playResult?: KDungeonPlayResultInfo;
  resultSuccess = false;
  /** AddItem (ERM_GET_ITEM_COMPLETE_NOT): item id → count */
  readonly getItems = new Map<number, number>();
  constructor(public info: KRoomUserInfo, readonly link: RoomLink, public slot: number) {}
  resetResult() {
    this.rewardExp = 0; this.rewardED = 0; this.partyExp = 0; this.damage = 0; this.killNpc = 0; this.playInfo = emptyPlayInfo(); this.playResult = undefined;
    this.resultSuccess = false; this.getItems.clear();
  }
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
  // ---- milestone 2 ----
  /** TimeCountForStartGame: remaining count and the time of the last count */
  timeCount = 0;
  private timeCountAt = 0;
  /** m_nDropItemUID / m_mapDropItem */
  dropUidSeq = 1;
  readonly dropItems = new Map<number, { itemId: number; isGP: boolean; ed: number; got: boolean }>();
  /** IncreaseMonsterDieCount: MTF → count */
  readonly dieCount = new Map<number, number>();
  /** GetSubStageExpNpcNum of the loaded stage: sub stage → count */
  subStageExpNpc = new Map<number, number>();
  isWin = false;
  /** StartGame / StartPlay / EndPlay times (ms) for the play time */
  private startGameAt = 0;
  private startPlayAt = 0;
  totalPlayTime = 0;
  /** ReserveEndPlay */
  private endPlayReservedAt = 0;
  /** S_RETURN_TO_FIELD: units left to send, the unit just sent and when */
  private rtfQueue: bigint[] = [];
  private rtfSent = 0n;
  private rtfAt = 0;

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
      m_iPartyUID: this.partyUid, m_iBattleFieldID: 0, m_mapAllPlayersSelectedMap: new Map(), m_bDefenceDungeonOpen: false,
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
    this.dropUidSeq = 1; this.dropItems.clear(); this.dieCount.clear(); this.subStageExpNpc = new Map();
    this.isWin = false; this.totalPlayTime = 0; this.endPlayReservedAt = 0; this.startGameAt = now; this.startPlayAt = now;
    for (const m of this.members()) m.resetResult();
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
    this.startPlayAt = this.playTimeNotAt;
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
    // GetSubStageExpNpcNum input (DungeonRoom.cpp L3120–3146): before the checker NPCs are added
    const drops = this.deps.drops;
    this.subStageExpNpc = drops ? DM.countExpNpcs(r.npcData, id => drops.isExpDropNpc(this.dungeonIdAndDif, id)) : new Map();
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
    // CheckTempInventoryClear (normal dungeons; DungeonRoom.cpp L1998)
    if (!isTutorialDungeon(this.dungeonId)) for (const m of this.members()) m.link.clearTempInventory();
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

  /** ERM_NPC_UNIT_DIE_REQ (DungeonRoom.cpp L3951; doc 14 §5.2) */
  npcUnitDie(unitUid: bigint, req: KEGS_NPC_UNIT_DIE_REQ): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_NPC_UNIT_DIE_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    const npc = this.aliveNpc.get(req.m_nDieNPCUID);
    if (!npc) return ack(ERR.ERR_ROOM_21); // IsMonsterAlive == false (unknown or already dead)
    this.aliveNpc.delete(req.m_nDieNPCUID);
    this.deadNpc.set(req.m_nDieNPCUID, npc);
    ack(ERR.NET_OK);
    const drops = this.deps.drops;
    // NPC templet (client NPCTemplet.lua, IS_NPC only); without drop data every NPC counts as a templet NPC
    const isNpc = drops ? drops.npcTemplets.get(npc.m_NPCID) : true;
    if (isNpc === undefined) return;
    // Killing the checker NPC (HCT_DUNGEON_CANT_KILL_NPC_FIND) is only logged by the GS
    const dieState = req.m_cNpcDieState;
    const dropDie = isDropDieState(dieState);
    if (isNpc && dropDie && dieState !== NDS.KILL_SELF && req.m_uiAttUnit !== -1n) {
      const killer = this.user(req.m_uiAttUnit);
      if (killer) killer.killNpc++;
    }
    const not: KEGS_NPC_UNIT_DIE_NOT = { m_nDieNPCUID: req.m_nDieNPCUID, m_iNPCID: npc.m_NPCID, m_cAttUnitType: req.m_cAttUnitType, m_uiAttUnit: req.m_uiAttUnit, m_EXPList: new Map() };
    const base: Omit<RoomNpcDieNot, 'not' | 'decreaseEndurance'> = {
      dungeonIdAndDif: this.dungeonIdAndDif, dungeonMode: this.dungeonMode, userCount: this.members().length, noDrop: npc.m_bNoDrop,
      subStageExpNpcNum: this.subStageExpNpc.get(this.subStageId) ?? 0,
    };
    if (!drops || npc.m_bNoDrop || !dropDie) {
      for (const x of this.members()) x.link.npcDieNot({ ...base, not: { ...not, m_EXPList: new Map() }, decreaseEndurance: false });
      return;
    }
    if (isNpc && npc.m_bActive) {
      const f = monsterTypeFactor(npc.m_cMonsterGrade);
      this.dieCount.set(f, (this.dieCount.get(f) ?? 0) + 1);
    }
    const live = this.members().filter(x => x.isPlaying());
    const liveCount = Math.max(1, live.length); // GetLiveMember() ≥ 1
    let dmg = 0;
    for (const [uid, v] of req.m_mapDamageByUser) {
      dmg += v;
      const x = this.user(uid);
      if (x && v > 0) x.damage += v;
    }
    let ratio = Math.fround(dmg / req.m_iNpcMaxHP);
    if (Number.isNaN(ratio)) ratio = 1; // M2-9
    const contribution = Math.fround(Math.min(1.5, Math.max(1, ratio)) / liveCount);
    const eventDungeon = isEventDungeon(this.dungeonIdAndDif, id => this.deps.dungeons.isEventFlagged(id));
    const factor = monsterTypeFactor(npc.m_cMonsterGrade);
    const expRate = this.deps.dungeons.npcExpRate(this.dungeonIdAndDif, this.stageId, this.subStageId, npc.m_NPCID);
    const expList = new Map<bigint, KEXPData>();
    for (const x of live) {
      const lf = levelBalanceRate(x.info.m_ucLevel, npc.m_Level);
      const r = drops.normalNpcDrop({
        dungeonIdAndDif: this.dungeonIdAndDif, npcId: npc.m_NPCID, npcLevel: npc.m_Level, levelFactor: lf, dungeonFactor: factor,
        contribution, partyUserCount: live.length, dropRate: DROP_EVENT_PROB_DEFAULT, isBoss: npc.m_cMonsterGrade === MG.BOSS_NPC,
        eventDungeon, rng: this.rng,
      });
      const d = r.drop;
      drops.npcSpecialDrop(npc.m_NPCID, npc.m_cMonsterGrade, dieState, d.items, this.rng);
      d.exp = Math.trunc(Math.fround(d.exp * expRate));
      // KRoomUserManager::AddDungeonRewardEXP: party bonus by the live members (doc 16 §3.2; socket bonus = 0 in v1)
      if (d.exp <= 0 && lf <= 0) expList.set(x.uid, { m_iEXP: 0, m_iPartyEXP: 0, m_iSocketOptEXP: 0, m_iEventBonusEXP: 0 });
      else if (d.exp > 0 && !x.die) {
        const pe = partyBonus(d.exp, liveCount, this.difficulty);
        x.rewardExp += d.exp;
        x.partyExp += pe;
        expList.set(x.uid, { m_iEXP: d.exp, m_iPartyEXP: pe, m_iSocketOptEXP: 0, m_iEventBonusEXP: 0 });
      }
      x.link.npcDieNot({ ...base, not: { ...not, m_EXPList: new Map(expList) }, decreaseEndurance: r.decreaseEndurance });
      // drop items: ED bags, NPC items, static, event (only to this member)
      const isTut = (id: number) => isTutorialDungeon(id);
      const list: KDropItemData[] = [];
      if (d.ed !== -1) for (let i = 0; i < d.gpNum; i++) list.push(this.createDropItem(d.gpItemId, true, d.ed, x.uid));
      const items = d.items.filter(id => isItemDropDungeon(id, this.dungeonIdAndDif, isTut));
      items.push(...drops.staticDropItem(this.dungeonIdAndDif, contribution, this.rng).filter(id => isItemDropDungeon(id, this.dungeonIdAndDif, isTut)));
      if (npc.m_bActive && canEventDrop(this.dungeonIdAndDif, isTut)) {
        items.push(...drops.eventDropItem(contribution, this.rng).filter(id => isItemDropDungeon(id, this.dungeonIdAndDif, isTut)));
      }
      for (const id of items) list.push(this.createDropItem(id, false, 0, x.uid));
      if (list.length > 0) {
        const dn: KEGS_DROP_ITEM_NOT = { m_DropItemDataList: list, m_CreatePos: req.m_DiePos };
        x.link.send(EV.EGS_DROP_ITEM_NOT, dn);
      }
      // quest items go straight into the inventory (GetQuestDropItem → ERM_GET_ITEM_INSERT_TO_INVENTORY_NOT, GIT_QUEST_ITEM)
      for (const id of this.questDropItems(x, npc.m_NPCID)) { this.dropUidSeq++; x.link.insertItem(id); }
    }
  }

  /**
   * KRoomUser::GetQuestDropItem (RoomUser.cpp L590; doc 15 §2.5): for each QUEST_ITEM_COLLECTION sub quest of the
   * member's ongoing quests (EPIC above the level skipped) whose dungeon / kill NPC matches, with fewer items than needed
   * and the lower groups done, rand()%10000+1 / 100 ≤ drop rate → one item (the count in the room grows at once).
   */
  private questDropItems(x: RoomUser, npcId: number): number[] {
    const qd = this.deps.quests;
    const ongoing = x.info.m_mapOngoingQuest;
    if (!qd || ongoing.size === 0) return [];
    const out: number[] = [];
    for (const [qid, info] of ongoing) {
      const t = qd.quest(qid);
      if (!t || (t.type === QT.EPIC && t.playLevel > x.info.m_ucLevel)) continue;
      for (const [sid, data] of info.m_mapSubQuestInfo) {
        const s = qd.sub(sid);
        if (!s || s.clearType !== SQT.QUEST_ITEM_COLLECTION) continue;
        if (s.dungeons.size > 0 && !qd.isExistDungeonInSubQuest(sid, this.dungeonIdAndDif, s.upperDifficulty)) continue;
        if (s.killNPCs.size > 0 && !s.killNPCs.has(npcId)) continue;
        if (s.collectionNum <= data.m_iInInventoryItemCount || s.itemId <= 0) continue;
        if (!roomBeforGroupDone(qd, t, sid, info)) continue;
        const roll = (this.rng.rand() % 10000 + 1) / 100;
        if (roll <= s.dropRate) { out.push(s.itemId); data.m_iInInventoryItemCount++; }
      }
    }
    return out;
  }

  /** ERM_CHANGE_ROOM_USER_INFO_NOT-like update of a member's KRoomUserInfo (skills / class change, doc 15) */
  updateUserInfo(unitUid: bigint, patch: Partial<KRoomUserInfo>) {
    const m = this.user(unitUid);
    if (m) m.info = { ...m.info, ...patch, m_nUnitUID: m.info.m_nUnitUID };
  }

  /** ERM_SET_QUEST_ITEM_INFO_NOT: the member's ongoing quests (GetOngoingQuestForRoom) */
  setQuestItemInfo(unitUid: bigint, ongoing: Map<number, KSubQuestInfo>) {
    const m = this.user(unitUid);
    if (m) m.info = { ...m.info, m_mapOngoingQuest: ongoing };
  }

  /** KDungeonRoom::CreateItemProcess (L1049): UID, left / speed from rand(); the Center draws no enchant (doc 14 §5.2) */
  private createDropItem(itemId: number, isGP: boolean, ed: number, owner: bigint): KDropItemData {
    const uid = this.dropUidSeq++;
    const left = this.rng.rand() % 2 === 1;
    const speed = this.rng.rand() % 800 + 1;
    this.dropItems.set(uid, { itemId, isGP, ed, got: false });
    return { m_iItemID: itemId, m_iDropItemUID: uid, m_bLeft: left, m_fSpeed: speed, m_setGetPossibleUnitUID: [owner], m_cEnchantLevel: 0 };
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_GET_ITEM_REQ / ERM_GET_ITEM_COMPLETE_NOT (doc 14 §5.5)

  getItem(unitUid: bigint, req: KEGS_GET_ITEM_REQ): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_GET_ITEM_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY && this.state !== RS.RESULT) return ack(ERR.ERR_ROOM_09);
    const d = this.dropItems.get(req.m_iDropItemUID);
    if (!d) return ack(ERR.ERR_ITEM_00);
    if (d.itemId !== req.m_kItemInfo.m_iItemID) return ack(ERR.ERR_ITEM_05);
    if (d.got) return ack(ERR.ERR_ITEM_01);
    const not = make<KEGS_GET_ITEM_NOT>('KEGS_GET_ITEM_NOT', {
      m_GetUnitUID: unitUid, m_iItemID: d.itemId, m_iDropItemUID: req.m_iDropItemUID, m_cGetItemType: 0, m_bIsItemSuccess: false,
      m_iTotalED: 0, m_mapGetED: new Map(), m_cEnchantLevel: 0,
    });
    let create = false;
    if (d.isGP) {
      // AddDungeonRewardED: ED ≤ 0, not playing or dead → fails (the drop stays)
      if (d.ed <= 0 || !m.isPlaying() || m.die) return ack(ERR.ERR_ITEM_04);
      // party ED bonus by the live members (doc 16 §3.3)
      const bonus = partyBonus(d.ed, this.members().filter(x => x.isPlaying()).length, this.difficulty);
      m.rewardED += d.ed + bonus;
      not.m_iTotalED = d.ed + bonus;
      not.m_mapGetED.set(unitUid, { m_iED: d.ed, m_iBonusED: bonus });
    } else {
      const t = this.deps.itemTemplet?.(d.itemId);
      if (!t) { d.got = true; return ack(ERR.ERR_ITEM_04); }
      create = t.type !== IT.OUTLAY;
    }
    d.got = true;
    ack(ERR.NET_OK);
    if (create) m.link.insertItem(d.itemId);
    for (const x of this.members()) x.link.getItemNot({ ...not, m_mapGetED: new Map(not.m_mapGetED) });
  }

  /** ERM_GET_ITEM_COMPLETE_NOT (PLAY / RESULT): AddItem( cid, id ) once per id (count 1; unknown templets skipped) */
  getItemComplete(unitUid: bigint, itemIds: Iterable<number>): void {
    if (this.state !== RS.PLAY && this.state !== RS.RESULT) return;
    const m = this.user(unitUid);
    if (!m) return;
    for (const id of new Set(itemIds)) {
      if (!this.deps.itemTemplet?.(id)) continue;
      m.getItems.set(id, (m.getItems.get(id) ?? 0) + 1);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // player death / play info (doc 14 §6)

  /** ERM_USER_UNIT_DIE_REQ */
  userUnitDie(unitUid: bigint, req: KEGS_USER_UNIT_DIE_REQ): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_USER_UNIT_DIE_ACK, { m_fReBirthTime: 0, m_iOK: iOK, m_VP: 0, m_EXP: 0 });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (!m.isPlaying() || m.die) return ack(ERR.ERR_SLOT_07); // SetDie fails
    m.die = true;
    ack(ERR.NET_OK);
    const not: KEGS_USER_UNIT_DIE_NOT = { m_KillerNPCUID: req.m_KillerNPCUID, m_KillerUserUnitUID: -1n, m_MaxDamageKillerUserUnitUID: -1n, m_KilledUserUnitUID: unitUid };
    this.broadcast(EV.EGS_USER_UNIT_DIE_NOT, not);
    this.endPlayReservedAt = this.now(); // ReserveEndPlay
    if (this.goNext.next !== -1) this.sendGoNextAllNot();
  }

  /** ERM_USER_UNIT_DIE_COMPLETE_REQ (PLAY / RESULT): ACK + NOT{ UnitUID } */
  userUnitDieComplete(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.PLAY && this.state !== RS.RESULT) return m.link.send(EV.EGS_USER_UNIT_DIE_COMPLETE_ACK, { m_iOK: ERR.ERR_ROOM_09 });
    m.link.send(EV.EGS_USER_UNIT_DIE_COMPLETE_ACK, { m_iOK: ERR.NET_OK });
    this.broadcast(EV.EGS_USER_UNIT_DIE_COMPLETE_NOT, { m_UnitUID: unitUid });
  }

  /** ERM_DUNGEON_PLAY_INFO_TO_SERVER_NOT (PLAY only) */
  dungeonPlayInfo(unitUid: bigint, info: KEGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT): void {
    if (this.state !== RS.PLAY) return;
    const m = this.user(unitUid);
    if (m) m.playInfo = { ...info };
  }

  // ------------------------------------------------------------------------------------------------
  // END_GAME → result (doc 14 §4.1)

  /** ERM_END_GAME_REQ (L5224): PLAY, host */
  endGame(unitUid: bigint, winTeam: number): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_END_GAME_ACK, { m_iOK: iOK });
    if (this.state !== RS.PLAY) return ack(ERR.ERR_ROOM_09);
    if (!m.host) return ack(ERR.ERR_ROOM_08);
    ack(ERR.NET_OK);
    if (winTeam === TN.RED) this.isWin = true;
    this.endPlay();
  }

  /** KDungeonRoom::EndPlay → KRoom::EndPlay (Room.cpp L588): END_GAME_NOT to UL_PLAY, → S_RESULT */
  private endPlay() {
    const not = make<KEGS_END_GAME_NOT>('KEGS_END_GAME_NOT', { m_cRoomState: RS.RESULT, m_iWinTeam: this.isWin ? TN.RED : TN.MONSTER, m_vecSlot: [] });
    const playing = this.members().filter(x => x.isPlaying());
    for (const x of this.members()) if (x.isPlaying()) x.state = RUS.RESULT;
    this.state = RS.RESULT;
    this.endPlayReservedAt = 0;
    not.m_vecSlot = this.slotInfo();
    this.totalPlayTime = (this.now() - this.startPlayAt) / 1000;
    for (const x of playing) x.link.send(EV.EGS_END_GAME_NOT, not);
  }

  /** ERM_MY_USER_UNIT_INFO_TO_SERVER_REQ (L5173; M2-3: one ACK) */
  myUserUnitInfo(unitUid: bigint, roomUserInfo: KRoomUserInfo, result: KDungeonPlayResultInfo): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK, { m_iOK: iOK });
    if (this.state !== RS.RESULT) return ack(ERR.ERR_ROOM_09);
    if (roomUserInfo.m_nUnitUID !== unitUid) return ack(ERR.ERR_ROOM_17);
    m.info = roomUserInfo;
    // ERM_CHANGE_ROOM_USER_INFO_NOT → each GS: EGS_CHANGE_USER_INFO_NOT
    for (const x of this.members()) x.link.send(EV.EGS_CHANGE_USER_INFO_NOT, { m_iUnitUID: unitUid, m_cUnitClass: roomUserInfo.m_cUnitClass, m_wstrGuildName: '' });
    if (m.state !== RUS.RESULT) return ack(ERR.ERR_ROOM_01); // SetDungeonUnitInfo: only units of the result
    m.playResult = { ...result };
    ack(ERR.NET_OK);
    this.checkDungeonUnitInfoSuccess();
  }

  /** CheckDungeonUnitInfoSuccess (L1149): everybody of the result sent the unit info → Result_DUNGEON */
  private checkDungeonUnitInfoSuccess() {
    const inResult = this.members().filter(x => x.state === RUS.RESULT);
    if (inResult.length === 0 || inResult.some(x => !x.playResult)) return;
    const n = this.members().length;
    const w = killWeight(this.dieCount);
    const fConst = weightByDungeonId(this.dungeonIdAndDif);
    const sec = this.totalPlayTime;
    const not = make<KEGS_END_GAME_DUNGEON_RESULT_DATA_NOT>('KEGS_END_GAME_DUNGEON_RESULT_DATA_NOT', {
      m_nSec: Math.trunc(sec), m_bIsWin: this.isWin, m_iDungeonID: this.dungeonId, m_cDifficulty: this.difficulty, m_cDungeonMode: this.dungeonMode,
      m_vecDungeonUnitInfo: [], m_mapOngoingQuest: new Map(), m_mapHaveExpInDungeon: new Map(), m_mapSuitableLevelInfo: new Map(),
      m_bSpecChar1: true, m_bSpecChar2: this.members().some(x => x.info.m_cUnitClass === SPEC_CHAR2_CLASS), // M2-10
    });
    const updates = new Map<bigint, UpdateDungeonUnitInfo>();
    // MVP (doc 16 §3.4): at least MVP_MIN_MEMBER members; the one member with the strictly highest damage > 0
    let mvp = 0n;
    if (n >= MVP_MIN_MEMBER) {
      const top = inResult.reduce((a, x) => Math.max(a, x.damage), 0);
      const best = inResult.filter(x => x.damage === top);
      if (top > 0 && best.length === 1 && !best[0]!.die) mvp = best[0]!.uid;
    }
    for (const x of inResult) {
      const pr = x.playResult!;
      const o = dungeonResult({
        die: x.die, level: x.info.m_ucLevel, totalScore: pr.m_TotalScore, comboScore: pr.m_ComboScore, techScore: pr.m_TechScore,
        damageCount: pr.m_nDamageCount, attackedDamage: pr.m_iTotalAttackedDamage, recoveryHP: pr.m_iTotalRecoveryHP,
        usingKindOfSkill: pr.m_iUsingKindOfSkill, baseHP: x.info.m_kGameStat.m_iBaseHP, rewardExp: x.rewardExp, rewardED: x.rewardED,
        partyExp: x.partyExp, mvp: x.uid === mvp,
      }, { n, sec, w, fConst, isWin: this.isWin, limitsLevel: this.deps.limitsLevel });
      const ri = make<KDungeonUnitResultInfo>('KDungeonUnitResultInfo', {
        m_UnitUID: x.uid, m_bIsDie: x.die, m_nTotalScore: pr.m_TotalScore, m_nComboScore: pr.m_ComboScore, m_nTechnicalScore: pr.m_TechScore,
        m_nDamaged: pr.m_nDamageCount, m_nOldED: x.oldED, m_nOldEXP: x.oldExp, m_nED: o.ed, m_nEXP: o.exp, m_nClearBonusEXP: o.clearBonusExp,
        m_nRankBonusEXP: o.rankBonusExp, m_nPartyBonusEXP: o.partyBonusExp, m_nMvpBonusEXP: o.mvpBonusExp, m_nKillNPCNum: Math.max(1, x.killNpc),
        m_cComboRank: o.combo.rank, m_cTechnicalRank: o.tech.rank, m_cDamagedRank: o.damage.rank, m_cTimeRank: o.time.rank, m_cTotalRank: o.total,
        m_bIsMVP: x.uid === mvp,
      });
      not.m_vecDungeonUnitInfo.push(ri);
      updates.set(x.uid, {
        exp: o.updateExp, ed: o.updateED, dungeonIdAndDif: this.dungeonIdAndDif, clear: o.clear, maxScore: pr.m_TotalScore,
        maxTotalRank: x.die ? RANK.F : o.total, userCount: n, playTime: Math.trunc(sec), outRoom: false, getItems: new Map(x.getItems),
        leaveEnduranceDamage: 0,
      });
    }
    for (const x of this.members()) x.link.resultData(not);
    for (const x of inResult) x.link.updateDungeonUnitInfo(updates.get(x.uid)!);
  }

  /** ERM_STATE_CHANGE_RESULT_REQ (RESULT, host): ACK; NOT to UL_RESULT */
  stateChangeResult(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    const ack = (iOK: number) => m.link.send(EV.EGS_STATE_CHANGE_RESULT_ACK, { m_iOK: iOK });
    if (this.state !== RS.RESULT) return ack(ERR.ERR_ROOM_09);
    if (!m.host) return ack(ERR.ERR_ROOM_08);
    ack(ERR.NET_OK);
    const not = { m_cRoomState: this.state, m_vecSlot: this.slotInfo() };
    for (const x of this.members()) if (x.state === RUS.RESULT) x.link.send(EV.EGS_STATE_CHANGE_RESULT_NOT, not);
  }

  /** ERM_RESULT_SUCCESS_REQ (doc 14 §7.3): ACK{ OK, DungeonID }; all done → EndGame → S_RETURN_TO_FIELD */
  resultSuccess(unitUid: bigint): void {
    const m = this.user(unitUid);
    if (!m) return;
    if (this.state !== RS.RESULT) return m.link.send(EV.EGS_RESULT_SUCCESS_ACK, { m_iOK: ERR.ERR_ROOM_17, m_iDungeonID: 0 });
    m.resultSuccess = true;
    m.link.send(EV.EGS_RESULT_SUCCESS_ACK, { m_iOK: ERR.NET_OK, m_iDungeonID: this.dungeonIdAndDif });
    this.checkResultSuccess();
  }

  /** KRoom::CheckResultSuccess → EndGame (→ WAIT) → S_RETURN_TO_FIELD; the first unit (by UID) gets the NOT */
  private checkResultSuccess() {
    if (this.state !== RS.RESULT) return;
    if (this.members().some(x => x.state === RUS.RESULT && !x.resultSuccess)) return;
    // KRoom::EndGame
    for (const x of this.members()) { x.state = RUS.INIT; x.die = false; }
    this.dropItems.clear();
    this.state = RS.RETURN_TO_FIELD;
    this.rtfQueue = this.members().map(x => x.uid).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    this.sendReturnToField();
  }

  private sendReturnToField() {
    const uid = this.rtfQueue[0];
    const x = uid !== undefined ? this.user(uid) : undefined;
    if (uid === undefined || !x) { this.rtfSent = 0n; if (this.state === RS.RETURN_TO_FIELD) this.state = RS.WAIT; return; }
    this.rtfSent = uid;
    this.rtfAt = this.now();
    x.link.resultAllUnitSuccess({
      m_RoomInfo: this.roomInfo(), m_vecSlot: this.slotInfo(),
      m_kReturnToFieldInfo: { m_iReturnToFieldUnitUID: uid, m_iRoomUID: this.uid, m_setRemainUnitUID: this.rtfQueue.slice(1) },
    });
  }

  /** ERM_NEXT_RETURN_TO_FIELD_NOT (state 8): drop the sent unit from the queue; empty → WAIT, else the next one */
  nextReturnToField(unitUid: bigint): void {
    if (this.state !== RS.RETURN_TO_FIELD) return;
    this.rtfQueue = this.rtfQueue.filter(u => u !== unitUid);
    if (this.rtfSent === unitUid) this.rtfSent = 0n;
    if (this.rtfQueue.length === 0) { this.state = RS.WAIT; return; }
    this.sendReturnToField();
  }

  /** S_RETURN_TO_FIELD tick: after 3 s the sent unit leaves the room; then the next one or WAIT */
  private checkReturnToField() {
    if (this.rtfSent === 0n || this.now() - this.rtfAt < RETURN_TO_FIELD_GAP_MS) return;
    const uid = this.rtfSent;
    this.rtfSent = 0n;
    this.rtfQueue = this.rtfQueue.filter(u => u !== uid);
    const x = this.user(uid);
    if (x && this.removeUser(uid)) { x.link.returnedToField(); this.afterLeave([uid]); }
    if (this.state === RS.CLOSE) return;
    if (this.rtfQueue.length === 0) this.state = RS.WAIT;
    else this.sendReturnToField();
  }

  // ------------------------------------------------------------------------------------------------
  // GS → room notifications

  /** ERM_CHAR_LEVEL_UP_NOT (WAIT / LOAD / PLAY / RESULT): SetRoomUserInfo, broadcast EGS_CHAR_LEVEL_UP_NOT */
  charLevelUp(info: KRoomUserInfo, baseStat: KStat): void {
    if (!([RS.WAIT, RS.LOAD, RS.PLAY, RS.RESULT] as number[]).includes(this.state)) return;
    const m = this.user(info.m_nUnitUID);
    if (!m) return;
    m.info = info;
    const not: KEGS_CHAR_LEVEL_UP_NOT = { m_iUnitUID: info.m_nUnitUID, m_ucLevel: info.m_ucLevel, m_kBaseStat: baseStat, m_kGameStat: info.m_kGameStat };
    this.broadcast(EV.EGS_CHAR_LEVEL_UP_NOT, not);
  }

  /**
   * ERM_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT (Room.cpp L1564; doc 17 §2.7): S_WAIT / LOAD / PLAY / RESULT; the member's
   * KRoomUserInfo is replaced; a dungeon room in S_WAIT broadcasts the field form, otherwise the room form
   */
  changeEquipped(info: KRoomUserInfo, slots: KInventoryItemInfo[]): void {
    if (!this.inPlayStates) return;
    const m = this.user(info.m_nUnitUID);
    if (!m) return;
    m.info = info;
    if (this.state === RS.WAIT) {
      this.broadcast(EV.EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT, { m_iUnitUID: info.m_nUnitUID, m_vecInventorySlotInfo: slots, m_iEquippedTitleID: info.m_iTitleID });
      return;
    }
    this.broadcast(EV.EGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT, {
      m_cChangeEquippedPacketType: 1, m_UnitUID: info.m_nUnitUID, m_vecInventorySlotInfo: slots, m_kGameStat: info.m_kGameStat, m_iEquippedTitleID: info.m_iTitleID,
    }); // CEPT_CHANGE_EQUIP
  }

  /** ERM_SET_UNIT_INFO_NOT (Room.cpp L1536): S_WAIT / LOAD / PLAY / RESULT; the member's KRoomUserInfo is replaced */
  setUnitInfo(info: KRoomUserInfo): void {
    if (!this.inPlayStates) return;
    const m = this.user(info.m_nUnitUID);
    if (m) m.info = info;
  }

  /** ERM_REPAIR_ITEM_NOT (Room.cpp L1717) → EGS_REPAIR_ITEM_NOT (KEGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT typedef) to everyone */
  repairItemNot(unitUid: bigint, slots: KInventoryItemInfo[], gameStat: KStat): void {
    if (!this.inPlayStates) return;
    this.broadcast(EV.EGS_REPAIR_ITEM_NOT, { m_cChangeEquippedPacketType: 0, m_UnitUID: unitUid, m_vecInventorySlotInfo: slots, m_kGameStat: gameStat, m_iEquippedTitleID: 0 });
  }

  private get inPlayStates(): boolean { const st = this.state; return st === RS.WAIT || st === RS.LOAD || st === RS.PLAY || st === RS.RESULT; }

  /** ERM_USE_QUICK_SLOT_NOT (DungeonRoom.cpp L5304): S_PLAY only; CheckPaymentUseItem is always false in v1 (doc 17 M5-11) */
  useQuickSlotNot(unitUid: bigint, itemId: number): void {
    if (this.state !== RS.PLAY) return;
    this.broadcast(EV.EGS_USE_QUICK_SLOT_NOT, { m_UnitUID: unitUid, m_ItemID: itemId, m_bUseItemNeedPayment: false });
  }

  /** the room's S_WAIT test of ERM_CHECK_SELL_ED_ITEM_REQ (DungeonRoom.cpp L5671), inlined (doc 17 M5-9) */
  get isWaiting(): boolean { return this.state === RS.WAIT; }

  /** ERM_ZERO_ENDURANCE_ITEM_IN_ROOM_NOT → broadcast EGS_ZERO_ENDURANCE_ITEM_IN_ROOM_NOT */
  zeroEnduranceItem(info: KRoomUserInfo, slots: KInventoryItemInfo[]): void {
    const m = this.user(info.m_nUnitUID);
    if (!m) return;
    m.info = info;
    this.broadcast(EV.EGS_ZERO_ENDURANCE_ITEM_IN_ROOM_NOT, { m_UnitUID: info.m_nUnitUID, m_vecInventorySlotInfo: slots, m_kGameStat: info.m_kGameStat });
  }

  // ------------------------------------------------------------------------------------------------
  // ERM_SINGLE_OPEN_DUNGEON_ROOM_REQ (L2469) + TimeCountForStartGame (Room.cpp L255) (doc 14 §1.5)

  /** returns m_iOK of ERM_SINGLE_OPEN_DUNGEON_ROOM_ACK; on success the first TIME_COUNT_NOT was already sent */
  singleOpen(req: KRoomInfo, info: KRoomUserInfo, link: RoomLink, oldExp: number, oldED: number): number {
    const r = this.open(req, info, link);
    if (r.iOK !== ERR.NET_OK) return r.iOK;
    const m = this.user(info.m_nUnitUID)!;
    m.oldExp = oldExp; m.oldED = oldED;
    for (const x of this.members()) x.ready = true; // SetAllReady
    this.timeCount = TIME_COUNT_LIMIT;
    this.timeCountAt = this.now();
    this.state = RS.TIME_COUNT;
    // the first NOT keeps m_iRoomUID 0 (constructor value)
    this.broadcast(EV.EGS_GAME_START_TIME_COUNT_NOT, { m_iRoomUID: 0n, m_cSecondCount: this.timeCount, m_bIsDungeonRoom: true });
    return ERR.NET_OK;
  }

  /**
   * ERM_PARTY_OPEN_DUNGEON_ROOM_REQ (doc 16 §2.6): the party host opens the room, the other members enter in UID
   * order, SetAllReady and the same time count as a single room. Returns the ACK m_iOK.
   */
  partyOpen(req: KRoomInfo, users: { info: KRoomUserInfo; link: RoomLink; oldExp: number; oldED: number }[]): number {
    const [host, ...rest] = users;
    if (!host) return ERR.ERR_ROOM_30;
    const r = this.open(req, host.info, host.link);
    if (r.iOK !== ERR.NET_OK) return r.iOK;
    for (const x of rest) {
      if (!this.enterRoom(x.info, x.link)) { this.slots.fill(undefined); this.state = RS.CLOSE; return ERR.ERR_ROOM_30; }
    }
    for (const x of users) { const m = this.user(x.info.m_nUnitUID)!; m.oldExp = x.oldExp; m.oldED = x.oldED; }
    for (const x of this.members()) x.ready = true; // SetAllReady
    this.timeCount = TIME_COUNT_LIMIT;
    this.timeCountAt = this.now();
    this.state = RS.TIME_COUNT;
    this.broadcast(EV.EGS_GAME_START_TIME_COUNT_NOT, { m_iRoomUID: 0n, m_cSecondCount: this.timeCount, m_bIsDungeonRoom: true });
    return ERR.NET_OK;
  }

  /** KRoom::CheckTimeCount: every second count − 1; > 0 → NOT (with the room UID); 0 → TimeCountFinishProcess */
  private checkTimeCount() {
    if ((this.now() - this.timeCountAt) / 1000 <= 1.0) return;
    this.timeCountAt = this.now();
    this.timeCount--;
    if (this.timeCount > 0) {
      this.broadcast(EV.EGS_GAME_START_TIME_COUNT_NOT, { m_iRoomUID: this.uid, m_cSecondCount: this.timeCount, m_bIsDungeonRoom: true });
      return;
    }
    // I_TO_WAIT → KDungeonRoom::TimeCountFinishProcess (L2146): StartGame → ERM_PARTY_OPEN_DUNGEON_ROOM_NOT
    this.state = RS.WAIT;
    this.startGame();
    const not = make<KEGS_PARTY_GAME_START_NOT>('KEGS_PARTY_GAME_START_NOT', {
      m_sWorldID: this.worldId, m_RoomInfo: this.roomInfo(), m_vecSlot: this.slotInfo(), m_vecObserverSlot: this.observerSlotInfo(), m_wstrCNIP: '', m_vecInventorySlotInfo: [],
    });
    for (const x of this.members()) x.link.partyOpenDungeonRoomNot({ ...not, m_wstrCNIP: this.checkAuthLevel(x.uid) ? this.deps.cnIP : '' });
  }

  /** KRoom::CheckEndPlay: reserved, 15 s passed and nobody is alive → EndPlay (lost) */
  private checkEndPlay() {
    if (this.endPlayReservedAt === 0 || this.now() - this.endPlayReservedAt < END_PLAY_DELAY_MS) return;
    const playing = this.members().filter(x => x.isPlaying());
    if (playing.length > 0 && playing.every(x => x.die)) this.endPlay();
    else this.endPlayReservedAt = 0;
  }

  /** KDungeonRoom::OnLeaveRoom (L5867; doc 14 §7.4): normal dungeon in LOAD / PLAY → UPDATE_DUNGEON_UNIT_INFO */
  private leavePenalty(m: RoomUser, reason: number) {
    if (isTutorialDungeon(this.dungeonId)) return;
    if (this.state !== RS.LOAD && this.state !== RS.PLAY) return;
    const elapsed = (this.now() - this.startGameAt) / 1000;
    const loading = (this.startPlayAt - this.startGameAt) / 1000;
    m.link.updateDungeonUnitInfo({
      exp: 0, // M2-11
      ed: m.die ? 0 : -(m.info.m_ucLevel * 100), // the GS clamps at 0 (M2-7)
      dungeonIdAndDif: this.dungeonIdAndDif, clear: false, maxScore: 0, maxTotalRank: 0, userCount: this.members().length,
      playTime: Math.trunc(elapsed + 0.5 - (this.state === RS.PLAY ? loading : 0)), outRoom: true,
      getItems: m.die ? new Map(m.getItems) : new Map(),
      leaveEnduranceDamage: reason !== LEAVE_REASON_DISCONNECT ? LEAVE_ENDURANCE_DAMAGE : 0,
    });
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
    const m = this.user(unitUid);
    if (m) this.leavePenalty(m, reason);
    if (!this.removeUser(unitUid)) { ack.m_iOK = ERR.ERR_SLOT_04; return ack; }
    if (this.state === RS.RETURN_TO_FIELD) this.nextReturnToField(unitUid);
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
    if (this.state === RS.RESULT) { this.checkDungeonUnitInfoSuccess(); this.checkResultSuccess(); }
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
      case RS.TIME_COUNT: this.checkTimeCount(); break;
      case RS.LOAD: this.checkGameLoadingTimeOut(); break;
      case RS.PLAY: this.checkRemainingPlayTime(); this.checkGameLoadingTimeOut(); if (this.state === RS.PLAY) this.checkEndPlay(); break;
      case RS.RETURN_TO_FIELD: this.checkReturnToField(); break;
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
  start(intervalMs = 200) { this.timer ??= setInterval(() => this.tick(), intervalMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.rooms.clear(); }
}

/** KRoomUser::CheckCompleteSubQuest_BeforGroup: the sub quests of lower groups are done (collection: enough items) */
function roomBeforGroupDone(qd: QuestData, t: QuestTemplet, subId: number, info: KSubQuestInfo): boolean {
  const g = qd.groupOf(t, subId);
  if (g === 0) return false;
  for (const [gi, v] of t.subGroups) {
    if (gi >= g) continue;
    for (const sid of v) {
      const d = info.m_mapSubQuestInfo.get(sid);
      if (!d || d.m_bSussece) continue;
      const s = qd.sub(sid);
      if (s && isCollectionType(s.clearType) && d.m_iInInventoryItemCount >= s.collectionNum) continue;
      return false;
    }
  }
  return true;
}
