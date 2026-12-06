/**
 * Game server (KGSUser).
 *  - 1a login part: doc 09 §5–§6, §11.1–§11.2, §12.7; doc 13 §3, §4.1, §6.2.
 *  - 1b: create / delete / nickname (09 §12), select unit + inventory (09 §7, §13.1–§13.3), entering the
 *    village field, field sync and the TCP relay (09 §7.3, §11.3–§11.4, §13.4–§13.6).
 *  - U8: the 1-player tutorial dungeon (doc 11): GS room handlers here, the Center room in room.ts, the UDP
 *    relay in net/relay.ts.
 * Login-server and Center logic (ELG_* / ERM_*) run in-process (99 U3).
 */
import type { Server } from 'node:net';
import { listen, decodeEvent, type Session } from '../net/session';
import { startNCUDP, type PortCheckInfo, type NCUDP } from '../net/udp';
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import { payloadDesc } from '../proto/kevent';
import type {
  KEGS_CONNECT_REQ, KUserAuthenticateReq, KEGS_CHECK_MACHINE_ID_REQ, KEGS_CLIENT_QUIT_REQ, KAccountInfo, KUnitInfo,
  KEGS_CREATE_NEW_UNIT_REQ, KEGS_ENTRY_POINT_DELETE_UNIT_REQ, KEGS_ENTRY_POINT_CHECK_NICK_NAME_REQ, KEGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ,
  KEGS_SELECT_UNIT_REQ, KEGS_STATE_CHANGE_FIELD_REQ, KEGS_FIELD_LOADING_COMPLETE_REQ, KEGS_FIELD_UNIT_SYNC_DATA_NOT, KEGS_OPTION_UPDATE_REQ,
  KFieldUserInfo, KLastPositionInfo, KInventoryItemInfo,
  KEGS_CREATE_TUTORIAL_ROOM_REQ, KEGS_CREATE_TUTORIAL_ROOM_ACK, KEGS_STATE_CHANGE_GAME_START_REQ, KEGS_GAME_LOADING_REQ, KEGS_DUNGEON_STAGE_LOAD_REQ,
  KEGS_DUNGEON_SUB_STAGE_OPEN_REQ, KEGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ, KEGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ, KEGS_DUNGEON_SUB_STAGE_CLEAR_REQ,
  KEGS_NPC_UNIT_CREATE_REQ, KEGS_NPC_UNIT_DIE_REQ, KEGS_LEAVE_ROOM_REQ, KEGS_LEAVE_ROOM_ACK, KRoomUserInfo, KStat,
  KEGS_UPDATE_UNIT_INFO_NOT, KEGS_CHAR_LEVEL_UP_NOT, KItemInfo, KTempInventoryItemInfo, KEGS_GET_TEMP_ITEM_REQ, KEGS_GET_TEMP_ITEM_ACK,
  KEGS_QUICK_START_DUNGEON_GAME_REQ, KEGS_QUICK_START_DUNGEON_GAME_ACK, KRoomInfo, KEGS_PARTY_GAME_START_NOT, KEGS_GET_ITEM_REQ,
  KEGS_USER_UNIT_DIE_REQ, KEGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT, KEGS_END_GAME_REQ, KEGS_MY_USER_UNIT_INFO_TO_SERVER_REQ,
  KEGS_NEW_QUEST_REQ, KEGS_GIVE_UP_QUEST_REQ, KEGS_TALK_WITH_NPC_REQ, KEGS_QUEST_COMPLETE_REQ, KEGS_ALL_COMPLETED_QUEST_COMPLETE_REQ, KQuestAck,
  KEGS_GET_SKILL_REQ, KEGS_CHANGE_SKILL_SLOT_REQ, KEGS_RESET_SKILL_REQ, KEGS_RESET_SKILL_ACK, KEGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ,
  KEGS_CHANGE_MY_UNIT_INFO_NOT, KEGS_CHANGE_SKILL_INFO_IN_ROOM_NOT,
  KEGS_INVITE_PARTY_REQ, KEGS_INVITE_PARTY_REPLY_NOT, KEGS_LEAVE_PARTY_REQ, KEGS_PARTY_CHANGE_READY_REQ, KEGS_PARTY_CHANGE_DUNGEON_REQ,
  KEGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT, KPartyUserInfo,
  KEGS_CHANGE_INVENTORY_SLOT_ITEM_REQ, KEGS_BUY_ED_ITEM_REQ, KEGS_BUY_ED_ITEM_ACK, KEGS_SELL_ED_ITEM_REQ, KEGS_SELL_ED_ITEM_ACK,
  KEGS_DELETE_ITEM_REQ, KEGS_DELETE_ITEM_ACK, KEGS_USE_QUICK_SLOT_REQ, KEGS_USE_QUICK_SLOT_ACK, KEGS_SORT_CATEGORY_ITEM_REQ,
  KEGS_SORT_CATEGORY_ITEM_ACK, KEGS_REPAIR_ITEM_REQ, KEGS_REPAIR_ITEM_ACK, KEGS_EXPAND_BANK_SLOT_ED_ACK, KEGS_GET_NEXT_BANK_ED_ACK,
  KEGS_ROOM_LIST_REQ, KEGS_ROOM_LIST_ACK, KEGS_CREATE_ROOM_REQ, KEGS_CREATE_ROOM_ACK, KEGS_JOIN_ROOM_REQ, KEGS_JOIN_ROOM_ACK, KEGS_QUICK_JOIN_REQ,
  KEGS_BAN_USER_REQ, KEGS_CHANGE_TEAM_REQ, KEGS_CHANGE_READY_REQ, KEGS_CHANGE_PITIN_REQ, KEGS_CHANGE_MAP_REQ, KEGS_CHANGE_SLOT_OPEN_REQ,
  KEGS_CHANGE_PLAY_TIME_LIMIT_REQ, KEGS_CHANGE_WINNING_NUM_KILL_REQ, KEGS_CHANGE_PVP_ROOM_PUBLIC_REQ, KEGS_CHANGE_PVP_ROOM_NAME_REQ,
  KEGS_INTRUDE_START_REQ, KEGS_USER_UNIT_RE_BIRTH_POS_REQ, KEGS_OPEN_PVP_ROOM_LIST_ACK,
} from '../proto/gen/types';
import type { KEvent } from '../proto/kevent';
import { PartyManager, PS, PT as PARTY_TYPE, RR, PARTY_MAX, type Party, type PartyGS, type PartyDungeonInfo } from './party';
import type { QuestHost, CompletePlan } from './quest';
import {
  getSkill, changeSkillSlot, planResetSkill, applyResetSkill, nextSkillPageED, expandSkillPage, decideSkillPage, activePage, unitSkillData,
  addSPointEveryPage, jobChangeDefaultSkills, addDefaultSkillsEveryPage, RESET_SKILL_ITEM_UNLIMITED, SKILL_PAGE_ED,
} from './skill';
import { AccountDB, makeOTP, BLOCK_TYPE } from '../db/account';
import { GameDB, type UnitListRow } from '../db/game';
import { GameData, defaultGameDataDir, isInitNormalJob } from '../data/gamedata';
import { FieldManager } from './field';
import { selectUnit, canEnterVillage, CGCT_SELECT_CHAR, henirRewardCount, unitTypeOf, type SelectedUnit } from './selectunit';
import { RoomManager, RT, RS, roomTypeOfUid, emptyRoomUserInfo, defaultRoomInfo, type DungeonRoom, type RoomLink, type RoomNpcDieNot, type UpdateDungeonUnitInfo } from './room';
import { isSinglePlayDungeon, isTutorialDungeon, defaultRng, DT, type DungeonRng } from '../data/dungeon';
import { isEventDungeon } from '../data/drop';
import { IT, PT, IG, ST, SPT, SLOT_COUNT_ONE_LINE, EXPAND_CATEGORIES, suitableCategory, newItemInfo, emptySlotInfo, type UnitCtx } from './inventory';
import { computeNewPvpRank, pvpRankForClient, PVPRANK, updatePvpResult, type PvpState } from './pvp';
import {
  PvpRoomManager, PCC, PVP_OFFICIAL_LIST_ID, roomListTemplet, openPvpRoomList, changePvpRoomList, roomInfoPage, waitingRoom,
  isValidWinKillNum, isValidPvpPlayTime, type PvpRoom, type PvpLink, type UpdatePvpUnitInfo,
} from './pvproom';
import { itemInfoFromRow } from './inventory';
import { TRServer } from '../net/tr';
import { acpByteLength } from '../util/cp950';
import { LoginUserList, type LoginEntry } from '../login/userlist';
import type { Config, GameServerCfg } from '../config';
import { fmtLocal, nowSec, NO_DATE } from '../util/time';
import { isInvalidMarkIn, isInvalidMarkInForMachineID, checkValidMachineID } from '../util/strfilter';
import { logger } from '../util/log';

const log = logger('game');

/** KGSFSM (doc 09 §0) */
export const enum GS { ZERO = 0, INIT = 1, EXIT = 2, UID_UPDATED = 3, LOGINED = 4, CHECK_SECOND_PW = 5, SERVER_SELECT = 6, FIELD_MAP = 7, ROOM = 8 }

/** SEnum::USER_AUTH_LEVEL (Common/Enum/Enum.h) */
/** EGS_BUY_ED_ITEM_REQ: item ids the HK handler refuses with ERR_BUY_ED_ITEM_06 (GSUserInventory.cpp L129) */
const BUY_BLOCKED_ITEMS = new Set([141000894, 67006451, 141000906, 141000895, 141000897, 141000802, 141000898]);

export const UAL = { BLOCKED_9: -9, BLOCKED_2: -2, BLOCKED_1: -1, NORMAL: 0, SUPERIOR: 1, GM: 2, DEVELOPER: 3, SUPERDEVELOPER: 4 } as const;
/** HACKING_CHECK_TYPE (subset) */
export const HCT = {
  NPC_DIE: 1, GET_ITEM: 2, CANT_KILL_NPC: 3, KICK: 4, PLAY_START: 5, CLEAR_RESULT: 6, DUNGEON_STAGE_LOADING: 7, DUNGEON_CLEAR_TIME: 8,
  CHECK_MACHINE_ID: 13, CHECK_SEQUENCE_COUNT: 27, CHECK_GAME_VERSION: 28, CHECK_OVERLAP_ACCOUNT: 29, CHECK_BLOCK_MACHINE_ID: 32,
  IMPOSSIBLE_SELL_ITEM: 39,
} as const;
/** CXSLItem::SI_RING_OF_PVP_REBIRTH / SI_RING_OF_PVP_REBIRTH_EVENT */
const RING_OF_PVP_REBIRTH = [202410, 83000001];
/** NetError NOT_LEAVE_FIELD_REASON_* (ERM_LEAVE_FIELD_REQ.m_iReason; internal only) */
export const LEAVE_FIELD_REASON = { STATE_CHANGE: 0, LEAVE_NOT: 1, DESELECT: 2 } as const;
/** KFieldOption::LIMIT_OPTION (CommonPacket.h L4992); 99 U2-3: anything else → LO_HIGH */
const LIMIT_OPTIONS = new Set([10, 25, 35]);
const LO_HIGH = 35;
/** EGS_FIELD_UNIT_SYNC_DATA_NOT gap (TM_FIELD_SYNC_GAP, GSUserField L494) */
const FIELD_SYNC_GAP_MS = 1500;
/** KFieldManager: user limit of one field (Field.cpp EnterField) */
const FIELD_MAX_USER = 3000;
/** XSLDungeon.h DUNGEON_DEFAULT_LIMIT_PLAY_TIME */
const DUNGEON_DEFAULT_LIMIT_PLAY_TIME = 19999;
/** KPartyUserInfo::PARTY_USER_STATE (subset) */
const PUS = { FIELD_MAP: 1, DUNGEON_PLAY: 7 } as const;
/** CXSLDungeon::DUNGEON_MODE */
const DM = { INVALID: 0, HENIR_PRACTICE: 1, HENIR_CHALLENGE: 2, SECRET_NORMAL: 3, SECRET_HELL: 4 } as const;

const gameDataCache = new Map<string, GameData>();
/** GameData is immutable after load; tests start many servers on the same directory */
function loadGameData(dir: string): GameData {
  let g = gameDataCache.get(dir);
  if (!g) { g = GameData.load(dir); gameDataCache.set(dir, g); }
  return g;
}

export class GSUser {
  state = GS.INIT;
  userUid = 0;
  userId = '';
  authLevel = 0;
  account?: KAccountInfo;
  accCount = new Map<number, number>();
  machineId = '';
  p2p = { ip: '', port: 0, internalIP: '', internalPort: 0 };
  charUid = 0n;
  reportDisconnectToLogin = true;
  loginEntry?: LoginEntry;
  sentSeqCountHack = false;
  /** selected unit (charUid ≠ 0n) */
  unit?: SelectedUnit;
  /** m_iMapID / m_iFieldUID / m_kFieldOption */
  mapId = 0;
  fieldUid = 0n;
  limitOption = LO_HIGH;
  /** m_kTimer[TM_FIELD_SYNC_GAP]: KTimer starts at construction */
  lastFieldSync = Date.now();
  /** CheckTradeBlockUnit (Tick) as a one-shot timer at m_tReleaseTradeBlockTime */
  tradeBlockTimer?: ReturnType<typeof setTimeout>;
  /** m_iRoomUID (KncUid with the room type in bits 40–47); 0 = not in a room */
  roomUid = 0n;
  /** KUserDungeonManager::SetDungeonGameInfo (dungeon id, difficulty, mode) */
  dungeonGame = { id: 0, difficulty: 0, mode: 0 };
  /** KUserDungeonManager play count (PLAY_START_NOT) */
  dungeonPlayCount = 0;
  /** U14: the room of EGS_QUICK_START_DUNGEON_GAME_REQ during the start count (the original keeps RoomUID 0 there) */
  countdownRoomUid = 0n;
  /** KTempInventory (doc 14 §5.7) */
  tempInv = { seq: 0, items: new Map<number, KTempInventoryItemInfo>() };
  /** SetDungeonRequiredItemID */
  requiredItem = { id: 0, qty: 0 };
  /** items whose endurance / quantity changed since the last WriteUnitInfoToDB */
  dirtyItems = new Set<bigint>();
  /** Date.now() of the last EGS_PLAY_START_NOT (EGS_CHANGE_SKILL_SLOT_REQ: ERR_SKILL_28 within 3 s) */
  playStartAt = 0;
  // ---- milestone 4 (doc 16) ----
  /** m_kUserPartyManager: m_iPartyUID / m_iCandidatePartyUID */
  partyUid = 0n;
  candidatePartyUid = 0n;
  /** EPM_SEND_UPDATE_PARTY_MEMBER_LIST_NOT: the party member UIDs (the field party set) */
  partyMembers: bigint[] = [];
  // ---- milestone 5 (doc 17) ----
  /** m_kTimer[TM_SORT_INVENTORY]: Date.now() of the last sort (KTimer starts at construction) */
  lastSort = Date.now() - 3000;
  // ---- milestone 6 (doc 18) ----
  /** m_uiRoomListID: the PvP channel of the lobby (0 = not in the PvP lobby) */
  roomListId = 0;
  /** KRepeatEventFilter: REQ ids waiting for their ACK */
  private pending = new Map<number, number>(); // ackId -> reqId
  constructor(readonly s: Session, readonly gs: GameServer) {}

  /** SendPacket; clears the repeat filter for this ACK id */
  send(id: number, value?: unknown) { this.pending.delete(id); this.s.send(id, value); }

  /** VERIFY_STATE: log only */
  verify(...states: GS[]): boolean {
    if (states.includes(this.state)) return true;
    this.s.log.warn(`wrong state ${this.state}, allowed ${states.join('|')}`);
    return false;
  }

  /** _VERIFY_STATE_REPEAT_FILTER (GSUser.h L230): repeat → drop; wrong state → ACK{ERR_WRONG_STATE_00} */
  verifyRepeat(reqId: number, ackId: number, ...states: GS[]): boolean {
    if (this.pending.has(ackId)) { this.s.log.warn(`repeat event filtered: ${reqId}`); return false; }
    this.pending.set(ackId, reqId);
    if (states.includes(this.state)) return true;
    this.s.log.warn(`wrong state ${this.state} for ${reqId}, return ack`);
    this.sendAckOK(ackId, ERR.ERR_WRONG_STATE_00);
    return false;
  }

  /** send an ACK whose struct starts with m_iOK, rest default */
  sendAckOK(ackId: number, iOK: number) {
    const d = payloadDesc(ackId);
    this.send(ackId, typeof d === 'string' && d !== '' ? make(d, { m_iOK: iOK }) : undefined);
  }

  hackReport(type: number) { this.send(EV.EGS_SERVER_CHECK_HACK_USER_REQ, { m_cHackingCheckType: type }); }

  /** KGSUser::Kick — no packet to the client (doc 09 §11.1) */
  kick(code: number) {
    if (code === ERR.ERR_USER_REGISTRATION_00) this.reportDisconnectToLogin = false;
    this.s.destroy(`kick ${code}`);
  }
}

export class GameServer {
  private srv?: Server;
  private udp?: NCUDP;
  readonly users = new Set<GSUser>();
  /** KActorManager by UserUID (after UpdateUID) */
  readonly actors = new Map<number, GSUser>();
  /** client script tables (06 §2.4, data/gamedata) */
  readonly gd: GameData;
  readonly fields: FieldManager;
  readonly tr: TRServer;
  /** in-process Center rooms (doc 11) */
  readonly rooms: RoomManager;
  /** rand() of the GS and the rooms (U13: tests inject a fixed sequence) */
  rng: DungeonRng = defaultRng;
  /** in-process Center parties (doc 16) */
  readonly parties: PartyManager;
  /** in-process Center PvP rooms (doc 18) */
  readonly pvp: PvpRoomManager;

  constructor(readonly cfg: Config, readonly gcfg: GameServerCfg, readonly accounts: AccountDB, readonly game: GameDB, readonly login: LoginUserList) {
    this.gd = loadGameData(cfg.server.gameDataDir || defaultGameDataDir());
    // field events go through the TCP relay (09 §13.5, TRWorkerThread)
    this.fields = new FieldManager(this.gd.fields.values(), (uids, id, body) => this.tr.deliver(uids, id, body), FIELD_MAX_USER);
    // 99 U2-1: REG_UID only for a unit selected on this GS by a connection from the same IP
    this.tr = new TRServer({
      canRegister: (unitUid, ip) => {
        for (const u of this.users) if (u.unit && u.charUid === unitUid && u.s.remoteIP === ip) return true;
        return false;
      },
    }, cfg.tr.timeoutSec);
    this.rooms = new RoomManager({
      dungeons: this.gd.dungeon, limitsLevel: this.gd.sysVal.limitsLevel,
      relayIP: cfg.server.publicIP, relayPort: gcfg.udpPort, cnIP: cfg.server.publicIP,
      rng: { rand: () => this.rng.rand(), roulette: () => this.rng.roulette() },
      drops: this.gd.drops, itemTemplet: id => this.gd.items.get(id), quests: this.gd.quests,
    }, gcfg.serverUID);
    this.pvp = new PvpRoomManager({
      relayIP: cfg.server.publicIP, relayPort: gcfg.udpPort, cnIP: cfg.server.publicIP, limitsLevel: this.gd.sysVal.limitsLevel,
      pvpExpByLevel: lv => this.gd.pvpExp.get(lv) ?? 0, rand: () => this.rng.rand(),
    }, gcfg.serverUID);
    this.parties = new PartyManager(this.partyGS(), gcfg.serverUID);
    this.parties.relay = { ip: cfg.server.publicIP, port: gcfg.udpPort };
  }

  /** NCUDP relay (doc 10 §4.3, tests) */
  get relay() { return this.udp?.relay; }

  get currentUser() { return this.users.size; }

  async start() {
    const { cfg, gcfg } = this;
    this.srv = await listen(cfg.server.bindIP, gcfg.port, {
      name: 'game', authFailLimit: cfg.net.gsAuthFailLimit, checkSequenceNum: cfg.net.checkSequenceNum,
      heartbeatMs: cfg.net.heartbeatSec * 1000, spi0Key: cfg.server.spi0Key,
    }, s => this.accept(s));
    log.info(`GS ${gcfg.serverUID} (channel ${gcfg.channelID}) listening on ${cfg.server.bindIP}:${gcfg.port}`);
    if (gcfg.udpPort) {
      // 99 U2: relay binding only for a unit in a room on this GS, from the IP of its TCP connection;
      // forwarding only between members of the same room
      this.udp = await startNCUDP(cfg.server.bindIP, gcfg.udpPort, i => this.onPortCheck(i), {
        canBind: (unitUid, ip) => {
          for (const u of this.users) {
            if (!(u.unit && u.charUid === unitUid && u.roomUid !== 0n && u.s.remoteIP === ip)) continue;
            return !!(roomTypeOfUid(u.roomUid) === RT.PVP ? this.pvp.get(u.roomUid) : this.rooms.get(u.roomUid))?.user(unitUid);
          }
          return false;
        },
        sameRoom: (a, b) => { const r = this.rooms.roomOfUnit(a) ?? this.pvp.roomOfUnit(a); return !!r && !!r.user(b); },
      });
    }
    await this.tr.start(cfg.server.bindIP, cfg.tr.port);
    this.rooms.start();
    this.pvp.start();
    this.parties.start();
  }

  stop() { this.srv?.close(); this.udp?.sock.close(); this.tr.stop(); this.rooms.stop(); this.pvp.stop(); this.parties.stop(); for (const u of this.users) u.s.destroy('server stop'); }

  private accept(s: Session) {
    const u = new GSUser(s, this);
    this.users.add(u);
    s.onClose = reason => this.onDestroy(u, reason);
    s.onEvent = ev => {
      // milestone 6: the room REQs PvP rooms share with dungeon rooms (doc 18 §3)
      if (this.isPvp(u) && this.onPvpRoomEvent(u, ev)) return;
      switch (ev.id) {
        case EV.EGS_CONNECT_REQ: return this.onConnect(u, decodeEvent<KEGS_CONNECT_REQ>(ev));
        case EV.EGS_VERIFY_ACCOUNT_REQ: return this.onVerifyAccount(u, decodeEvent<KUserAuthenticateReq>(ev));
        case EV.EGS_CHECK_MACHINE_ID_REQ: return this.onCheckMachineID(u, decodeEvent<KEGS_CHECK_MACHINE_ID_REQ>(ev));
        case EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ: return this.onCreateUnitTodayCount(u);
        case EV.EGS_STATE_CHANGE_SERVER_SELECT_REQ: return this.onStateChangeServerSelect(u);
        case EV.EGS_CURRENT_TIME_REQ: return this.onCurrentTime(u);
        case EV.EGS_SELECT_SERVER_SET_REQ: return this.onSelectServerSet(u);
        case EV.EGS_CHARACTER_LIST_REQ: return this.onCharacterList(u);
        case EV.EGS_CLIENT_QUIT_REQ: return this.onClientQuit(u, decodeEvent<KEGS_CLIENT_QUIT_REQ>(ev));
        case EV.EGS_KOM_FILE_CHECK_LOG_REQ: return s.log.info('EGS_KOM_FILE_CHECK_LOG_REQ (log only, U4)');
        case EV.E_CHECK_SEQUENCE_COUNT_NOT: return this.onCheckSequenceCount(u);
        case EV.EGS_DISCONNECT_FOR_SERVER_SELECT_REQ: return this.onDisconnectForServerSelect(u);
        // ---- 1b ----
        case EV.EGS_CREATE_NEW_UNIT_REQ: return this.onCreateNewUnit(u, decodeEvent<KEGS_CREATE_NEW_UNIT_REQ>(ev));
        case EV.EGS_ENTRY_POINT_DELETE_UNIT_REQ: return this.onDeleteUnit(u, decodeEvent<KEGS_ENTRY_POINT_DELETE_UNIT_REQ>(ev));
        case EV.EGS_ENTRY_POINT_CHECK_NICK_NAME_REQ: return this.onCheckNickName(u, decodeEvent<KEGS_ENTRY_POINT_CHECK_NICK_NAME_REQ>(ev));
        case EV.EGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ: return this.onChangeNickName(u, decodeEvent<KEGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ>(ev));
        case EV.EGS_SELECT_UNIT_REQ: return this.onSelectUnit(u, decodeEvent<KEGS_SELECT_UNIT_REQ>(ev));
        case EV.EGS_GET_MY_INVENTORY_REQ: return this.onGetMyInventory(u);
        case EV.EGS_STATE_CHANGE_FIELD_REQ: return this.onStateChangeField(u, decodeEvent<KEGS_STATE_CHANGE_FIELD_REQ>(ev));
        case EV.EGS_FIELD_LOADING_COMPLETE_REQ: return this.onFieldLoadingComplete(u, decodeEvent<KEGS_FIELD_LOADING_COMPLETE_REQ>(ev));
        case EV.EGS_FIELD_UNIT_SYNC_DATA_NOT: return this.onFieldUnitSync(u, decodeEvent<KEGS_FIELD_UNIT_SYNC_DATA_NOT>(ev));
        case EV.EGS_LEAVE_FIELD_NOT: return this.onLeaveFieldNot(u);
        case EV.EGS_OPTION_UPDATE_REQ: return this.onOptionUpdate(u, decodeEvent<KEGS_OPTION_UPDATE_REQ>(ev));
        // ---- U8 tutorial dungeon (doc 11) ----
        case EV.EGS_CREATE_TUTORIAL_ROOM_REQ: return this.onCreateTutorialRoom(u, decodeEvent<KEGS_CREATE_TUTORIAL_ROOM_REQ>(ev));
        case EV.EGS_STATE_CHANGE_GAME_START_REQ: return this.onGameStart(u, decodeEvent<KEGS_STATE_CHANGE_GAME_START_REQ>(ev));
        case EV.EGS_GAME_LOADING_REQ: return this.onGameLoading(u, decodeEvent<KEGS_GAME_LOADING_REQ>(ev));
        case EV.EGS_DUNGEON_STAGE_LOAD_REQ: return this.onDungeonStageLoad(u, decodeEvent<KEGS_DUNGEON_STAGE_LOAD_REQ>(ev));
        case EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ: return this.onRoomForward(u, EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ, EV.EGS_DUNGEON_STAGE_LOAD_COMPLETE_ACK, r => r.stageLoadComplete(u.charUid));
        case EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ: {
          const req = decodeEvent<KEGS_DUNGEON_SUB_STAGE_OPEN_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_DUNGEON_SUB_STAGE_OPEN_REQ, EV.EGS_DUNGEON_SUB_STAGE_OPEN_ACK, r => r.subStageOpen(u.charUid, req.m_iSubStageID));
        }
        case EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ: {
          const req = decodeEvent<KEGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ, EV.EGS_DUNGEON_SUB_STAGE_GO_NEXT_ACK, r => r.subStageGoNext(u.charUid, req.m_iBeforeStageID, req.m_iNextStageID));
        }
        case EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ: {
          const req = decodeEvent<KEGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ, EV.EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_ACK, r => r.subStageLoadComplete(u.charUid, req.m_iSubStageID));
        }
        case EV.EGS_DUNGEON_SUB_STAGE_CLEAR_REQ: {
          const req = decodeEvent<KEGS_DUNGEON_SUB_STAGE_CLEAR_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_DUNGEON_SUB_STAGE_CLEAR_REQ, EV.EGS_DUNGEON_SUB_STAGE_CLEAR_ACK, r => r.subStageClear(u.charUid, req.m_iClearConditionIndex));
        }
        case EV.EGS_NPC_UNIT_CREATE_REQ: return this.onNpcUnitCreate(u, decodeEvent<KEGS_NPC_UNIT_CREATE_REQ>(ev));
        case EV.EGS_NPC_UNIT_DIE_REQ: return this.onNpcUnitDie(u, decodeEvent<KEGS_NPC_UNIT_DIE_REQ>(ev));
        case EV.EGS_LEAVE_ROOM_REQ: return this.onLeaveRoom(u, decodeEvent<KEGS_LEAVE_ROOM_REQ>(ev));
        // ---- milestone 2: normal dungeon (doc 14) ----
        case EV.EGS_QUICK_START_DUNGEON_GAME_REQ: return this.onQuickStartDungeon(u, decodeEvent<KEGS_QUICK_START_DUNGEON_GAME_REQ>(ev));
        case EV.EGS_GET_ITEM_REQ: {
          const req = decodeEvent<KEGS_GET_ITEM_REQ>(ev);
          return this.roomOf(u, EV.EGS_GET_ITEM_ACK)?.getItem(u.charUid, req);
        }
        case EV.EGS_GET_TEMP_ITEM_REQ: return this.onGetTempItem(u, decodeEvent<KEGS_GET_TEMP_ITEM_REQ>(ev));
        case EV.EGS_USER_UNIT_DIE_REQ: {
          const req = decodeEvent<KEGS_USER_UNIT_DIE_REQ>(ev);
          return this.roomOf(u, EV.EGS_USER_UNIT_DIE_ACK)?.userUnitDie(u.charUid, req);
        }
        case EV.EGS_USER_UNIT_DIE_COMPLETE_REQ: return this.roomOf(u, EV.EGS_USER_UNIT_DIE_COMPLETE_ACK)?.userUnitDieComplete(u.charUid);
        case EV.EGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT: {
          const req = decodeEvent<KEGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT>(ev);
          if (u.state === GS.ROOM && u.roomUid !== 0n) this.myRoom(u)?.dungeonPlayInfo(u.charUid, req);
          return;
        }
        case EV.EGS_END_GAME_REQ: {
          const req = decodeEvent<KEGS_END_GAME_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_END_GAME_REQ, EV.EGS_END_GAME_ACK, r => r.endGame(u.charUid, req.m_iWinTeam));
        }
        case EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ: {
          const req = decodeEvent<KEGS_MY_USER_UNIT_INFO_TO_SERVER_REQ>(ev);
          return this.onRoomForward(u, EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ, EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK,
            r => r.myUserUnitInfo(u.charUid, this.roomUserInfo(u, u.unit!), req.m_kMyPlayResult));
        }
        case EV.EGS_STATE_CHANGE_RESULT_REQ: return this.onRoomForward(u, EV.EGS_STATE_CHANGE_RESULT_REQ, EV.EGS_STATE_CHANGE_RESULT_ACK, r => r.stateChangeResult(u.charUid));
        case EV.EGS_RESULT_SUCCESS_REQ: return this.roomOf(u, EV.EGS_RESULT_SUCCESS_ACK)?.resultSuccess(u.charUid);
        // ---- milestone 3: quests / skills (doc 15) ----
        case EV.EGS_NEW_QUEST_REQ: return this.onNewQuest(u, decodeEvent<KEGS_NEW_QUEST_REQ>(ev));
        case EV.EGS_GIVE_UP_QUEST_REQ: return this.onGiveUpQuest(u, decodeEvent<KEGS_GIVE_UP_QUEST_REQ>(ev));
        case EV.EGS_TALK_WITH_NPC_REQ: return this.onTalkWithNpc(u, decodeEvent<KEGS_TALK_WITH_NPC_REQ>(ev));
        case EV.EGS_QUEST_COMPLETE_REQ: return this.onQuestComplete(u, decodeEvent<KEGS_QUEST_COMPLETE_REQ>(ev));
        case EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ: return this.onAllCompletedQuestComplete(u, decodeEvent<KEGS_ALL_COMPLETED_QUEST_COMPLETE_REQ>(ev));
        case EV.EGS_GET_SKILL_REQ: return this.onGetSkill(u, decodeEvent<KEGS_GET_SKILL_REQ>(ev));
        case EV.EGS_CHANGE_SKILL_SLOT_REQ: return this.onChangeSkillSlot(u, decodeEvent<KEGS_CHANGE_SKILL_SLOT_REQ>(ev));
        case EV.EGS_RESET_SKILL_REQ: return this.onResetSkill(u, decodeEvent<KEGS_RESET_SKILL_REQ>(ev));
        case EV.EGS_GET_NEXT_SKILL_PAGE_ED_REQ: return this.onGetNextSkillPageED(u);
        case EV.EGS_EXPAND_SKILL_PAGE_REQ: return this.onExpandSkillPage(u);
        case EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ: return this.onDecideSkillPage(u, decodeEvent<KEGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ>(ev));
        // ---- milestone 4: party (doc 16) ----
        case EV.EGS_INVITE_PARTY_REQ: return this.onInviteParty(u, decodeEvent<KEGS_INVITE_PARTY_REQ>(ev));
        case EV.EGS_INVITE_PARTY_REPLY_NOT: return this.onInvitePartyReply(u, decodeEvent<KEGS_INVITE_PARTY_REPLY_NOT>(ev));
        case EV.EGS_LEAVE_PARTY_REQ: return this.onLeaveParty(u, decodeEvent<KEGS_LEAVE_PARTY_REQ>(ev));
        case EV.EGS_PARTY_CHANGE_READY_REQ: return this.onPartyChangeReady(u, decodeEvent<KEGS_PARTY_CHANGE_READY_REQ>(ev));
        case EV.EGS_PARTY_CHANGE_DUNGEON_REQ: return this.onPartyChangeDungeon(u, decodeEvent<KEGS_PARTY_CHANGE_DUNGEON_REQ>(ev));
        case EV.EGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT: return this.onPartyOpinionReply(u, decodeEvent<KEGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT>(ev));
        case EV.EGS_PARTY_CHANGE_HOST_REQ: return this.onPartyOption(u, EV.EGS_PARTY_CHANGE_HOST_REQ, EV.EGS_PARTY_CHANGE_HOST_ACK, p => this.parties.changeHost(p, u.charUid, decodeEvent<bigint>(ev)));
        case EV.EGS_PARTY_BAN_USER_REQ: {
          const ban = decodeEvent<bigint>(ev);
          return this.onPartyOption(u, EV.EGS_PARTY_BAN_USER_REQ, EV.EGS_PARTY_BAN_USER_ACK, p => ban === u.charUid ? ERR.ERR_ROOM_26 : this.parties.ban(p, u.charUid, ban));
        }
        case EV.EGS_PARTY_CHANGE_GET_ITEM_TYPE_REQ: return this.onPartyOption(u, EV.EGS_PARTY_CHANGE_GET_ITEM_TYPE_REQ, EV.EGS_PARTY_CHANGE_GET_ITEM_TYPE_ACK, p => this.parties.changeGetItemType(p, u.charUid, decodeEvent<number>(ev)));
        case EV.EGS_PARTY_CHANGE_NUM_OF_PER_REQ: return this.onPartyOption(u, EV.EGS_PARTY_CHANGE_NUM_OF_PER_REQ, EV.EGS_PARTY_CHANGE_NUM_OF_PER_ACK, p => this.parties.changeNumOfPer(p, u.charUid, decodeEvent<number>(ev)));
        case EV.EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_REQ: return this.onPartyOption(u, EV.EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_REQ, EV.EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_ACK,
          p => this.parties.changeCheckMinLevel(p, u.charUid, decodeEvent<boolean>(ev), idd => this.gd.dungeon.data.get(idd)?.minLevel ?? 0));
        // ---- milestone 5: items and shop (doc 17) ----
        case EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ: return this.onChangeInventorySlot(u, decodeEvent<KEGS_CHANGE_INVENTORY_SLOT_ITEM_REQ>(ev));
        case EV.EGS_BUY_ED_ITEM_REQ: return this.onBuyEDItem(u, decodeEvent<KEGS_BUY_ED_ITEM_REQ>(ev));
        case EV.EGS_SELL_ED_ITEM_REQ: return this.onSellEDItem(u, decodeEvent<KEGS_SELL_ED_ITEM_REQ>(ev));
        case EV.EGS_DELETE_ITEM_REQ: return this.onDeleteItem(u, decodeEvent<KEGS_DELETE_ITEM_REQ>(ev));
        case EV.EGS_USE_QUICK_SLOT_REQ: return this.onUseQuickSlot(u, decodeEvent<KEGS_USE_QUICK_SLOT_REQ>(ev));
        case EV.EGS_SORT_CATEGORY_ITEM_REQ: return this.onSortCategory(u, decodeEvent<KEGS_SORT_CATEGORY_ITEM_REQ>(ev));
        case EV.EGS_GET_NEXT_INVENTORY_ED_REQ: return this.onGetNextInventoryED(u);
        case EV.EGS_EXPAND_INVENTORY_ED_REQ: return this.onExpandInventoryED(u);
        case EV.EGS_REPAIR_ITEM_REQ: return this.onRepairItem(u, decodeEvent<KEGS_REPAIR_ITEM_REQ>(ev));
        // ---- milestone 6: PvP (doc 18) ----
        case EV.EGS_OPEN_PVP_ROOM_LIST_REQ: return this.onOpenPvpRoomList(u);
        case EV.EGS_CHANGE_PVP_ROOM_LIST_REQ: return this.onChangePvpRoomList(u, decodeEvent<number>(ev));
        case EV.EGS_ROOM_LIST_REQ: return this.onRoomList(u, decodeEvent<KEGS_ROOM_LIST_REQ>(ev));
        case EV.EGS_CREATE_ROOM_REQ: return this.onCreateRoom(u, decodeEvent<KEGS_CREATE_ROOM_REQ>(ev));
        case EV.EGS_JOIN_ROOM_REQ: return this.onJoinRoom(u, decodeEvent<KEGS_JOIN_ROOM_REQ>(ev));
        case EV.EGS_QUICK_JOIN_REQ: return this.onQuickJoin(u, decodeEvent<KEGS_QUICK_JOIN_REQ>(ev));
        case EV.EGS_LEAVE_GAME_REQ: return this.pvpForward(u, ev.id, EV.EGS_LEAVE_GAME_ACK, true, r => r.leaveGame(u.charUid));
        case EV.EGS_BAN_USER_REQ: {
          const req = decodeEvent<KEGS_BAN_USER_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_BAN_USER_ACK, true, r => r.ban(u.charUid, req.m_iUnitUID));
        }
        case EV.EGS_CHANGE_TEAM_REQ: {
          const req = decodeEvent<KEGS_CHANGE_TEAM_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_TEAM_ACK, false, r => r.changeTeamReq(u.charUid, req.m_TeamNum));
        }
        case EV.EGS_CHANGE_READY_REQ: {
          const req = decodeEvent<KEGS_CHANGE_READY_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_READY_ACK, true, r => r.changeReady(u.charUid, req.m_bReady));
        }
        case EV.EGS_CHANGE_PITIN_REQ: {
          const req = decodeEvent<KEGS_CHANGE_PITIN_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_PITIN_ACK, false, r => r.changePitIn(u.charUid, req.m_bPitIn));
        }
        case EV.EGS_CHANGE_MAP_REQ: {
          const req = decodeEvent<KEGS_CHANGE_MAP_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_MAP_ACK, true, r => r.changeMap(u.charUid, req.m_WorldID));
        }
        case EV.EGS_CHANGE_SLOT_OPEN_REQ: {
          const req = decodeEvent<KEGS_CHANGE_SLOT_OPEN_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_SLOT_OPEN_ACK, true, r => r.changeSlotOpen(u.charUid, req.m_SlotIndex, req.m_SlotState));
        }
        case EV.EGS_CHANGE_PLAY_TIME_LIMIT_REQ: {
          const req = decodeEvent<KEGS_CHANGE_PLAY_TIME_LIMIT_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_PLAY_TIME_LIMIT_ACK, true, r => r.changePlayTime(u.charUid, req.m_fPlayTime));
        }
        case EV.EGS_CHANGE_WINNING_NUM_KILL_REQ: {
          const req = decodeEvent<KEGS_CHANGE_WINNING_NUM_KILL_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_WINNING_NUM_KILL_ACK, true, r => r.changeWinKill(u.charUid, req.m_iWinKillNum));
        }
        case EV.EGS_CHANGE_PVP_ROOM_PUBLIC_REQ: {
          const req = decodeEvent<KEGS_CHANGE_PVP_ROOM_PUBLIC_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_PVP_ROOM_PUBLIC_ACK, false, r => r.changePublic(u.charUid, req.m_bPublic, req.m_wstrPassword));
        }
        case EV.EGS_CHANGE_PVP_ROOM_NAME_REQ: {
          const req = decodeEvent<KEGS_CHANGE_PVP_ROOM_NAME_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_CHANGE_PVP_ROOM_NAME_ACK, false, r => r.changeName(u.charUid, req.m_wstrRoomName));
        }
        case EV.EGS_STATE_CHANGE_GAME_INTRUDE_REQ: return this.pvpForward(u, ev.id, EV.EGS_STATE_CHANGE_GAME_INTRUDE_ACK, true, r => r.stateChangeGameIntrude(u.charUid));
        case EV.EGS_INTRUDE_START_REQ: {
          const req = decodeEvent<KEGS_INTRUDE_START_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_INTRUDE_START_ACK, true, r => r.intrudeStart(u.charUid, req.m_StartPosIndex));
        }
        case EV.EGS_USER_UNIT_RE_BIRTH_POS_REQ: {
          const req = decodeEvent<KEGS_USER_UNIT_RE_BIRTH_POS_REQ>(ev);
          return this.pvpForward(u, ev.id, EV.EGS_USER_UNIT_RE_BIRTH_POS_ACK, true, r => r.rebirthPos(u.charUid, req.m_StartPosIndex));
        }
        default: s.log.warn(`unhandled event ${ev.id}`);
      }
    };
  }

  // ---- §5.1 EGS_CONNECT -----------------------------------------------------------------------

  private onConnect(u: GSUser, req: KEGS_CONNECT_REQ) {
    if (!u.verify(GS.INIT)) return;
    if (req.m_wstrVersion !== this.cfg.server.clientVersion) {
      u.s.log.warn(`client version mismatch: '${req.m_wstrVersion}' != '${this.cfg.server.clientVersion}'`);
      u.hackReport(HCT.CHECK_GAME_VERSION);
      u.send(EV.EGS_CONNECT_ACK, { m_iOK: ERR.ERR_CONNECT_00 });
      return u.s.destroy('version mismatch');
    }
    const maxUser = Math.max(1, this.gcfg.maxUser);
    if (this.users.size - 1 >= maxUser) {
      u.send(EV.EGS_CONNECT_ACK, { m_iOK: ERR.ERR_CONNECT_04 });
      return u.s.destroy('server full');
    }
    u.send(EV.EGS_CONNECT_ACK, { m_iOK: ERR.NET_OK, m_UDPPort: this.gcfg.udpPort, m_iChannelID: this.gcfg.channelID });
  }

  // ---- §5.2 EGS_VERIFY_ACCOUNT ----------------------------------------------------------------

  private onVerifyAccount(u: GSUser, req: KUserAuthenticateReq) {
    if (!u.verifyRepeat(EV.EGS_VERIFY_ACCOUNT_REQ, EV.EGS_VERIFY_ACCOUNT_ACK, GS.INIT)) return;
    req.m_bDebugAuth = false;
    if (isInvalidMarkIn(req.m_wstrUserID)) return u.sendAckOK(EV.EGS_VERIFY_ACCOUNT_ACK, ERR.ERR_ODBC_00);
    u.machineId = req.m_strMachineID; // MachineIDDuplicateCheck = False in HK

    // ---- Login AccountDB: ELG_NEXON_USER_AUTHENTICATE_REQ (LDB L135) ----
    const r = this.loginAuthenticate(req.m_wstrUserID, req.m_wstrPasswd);

    // ---- GS: ELG_NEXON_USER_AUTHENTICATE_ACK (GSUserSession L347 / OnNexonUserAuthenticateAck) ----
    if (r.iOK !== ERR.NET_OK) {
      u.send(EV.EGS_VERIFY_ACCOUNT_ACK, make('KEGS_VERIFY_ACCOUNT_ACK', { m_iOK: r.iOK === ERR.ERR_ACCOUNT_BLOCK_00 ? ERR.NET_OK : r.iOK, m_kAccountInfo: r.account }));
      return u.s.destroy(`verify account failed ${r.iOK}`);
    }
    const acc = r.account!;
    const userUid = Number(acc.m_nUserUID);
    const other = this.actors.get(userUid);
    if (other && other !== u) {
      u.hackReport(HCT.CHECK_OVERLAP_ACCOUNT);
      u.sendAckOK(EV.EGS_VERIFY_ACCOUNT_ACK, ERR.ERR_VERIFY_00);
      other.s.destroy('overlap account (old)');
      return u.s.destroy('overlap account (new)');
    }
    // UpdateUID + account fields
    u.userUid = userUid;
    u.s.uid = BigInt(userUid);
    u.userId = req.m_wstrUserID;
    u.authLevel = acc.m_iAuthLevel === UAL.SUPERDEVELOPER ? UAL.DEVELOPER : acc.m_iAuthLevel;
    acc.m_iAuthLevel = u.authLevel;
    u.account = acc;
    u.accCount = r.accCount;
    this.actors.set(userUid, u);

    u.send(EV.EGS_VERIFY_ACCOUNT_ACK, make('KEGS_VERIFY_ACCOUNT_ACK', {
      m_iOK: ERR.NET_OK, m_kAccountInfo: acc, m_cHackingUserType: r.hackType, m_wstrAdURL: '',
      m_bSex: false, m_uiAge: 0, m_uiNexonSN: userUid, m_wstrClientIP: u.s.remoteIP, m_uChannelCode: req.m_iChannelingCode & 0xff, m_wstrChannelUserID: '',
    }));
    u.state = GS.UID_UPDATED; // I_TO_UID_UPDATED

    // AccountDB: keyboard mapping / chat option (forwarded as-is)
    try {
      u.send(EV.EGS_KEYBOARD_MAPPING_INFO_NOT, { m_iOK: ERR.NET_OK, m_kKeyboardMappingInfo: { m_mapKeyboardMappingInfo: this.accounts.P_MUserKeyBoard_GET(userUid) } });
      u.send(EV.EGS_CHAT_OPTION_INFO_NOT, { m_iOK: ERR.NET_OK, m_mapChatOptionSetInfo: this.accounts.P_MChatOption_GET(userUid) });
    } catch (e) {
      u.s.log.error('keyboard/chat option DB error:', e);
    }

    // ---- Login: ELG_REGISTER_USER_REQ (LoginUser.cpp L1035) → GS ELG_REGISTER_USER_ACK ----
    this.registerUser(u);
  }

  /** LoginAccountDBThread ELG_NEXON_USER_AUTHENTICATE_REQ with KogOTP (doc 09 §5.2, 13 §3.1) */
  private loginAuthenticate(userId: string, otp: string): { iOK: number; account?: KAccountInfo; hackType: number; accCount: Map<number, number> } {
    const res = { iOK: ERR.ERR_UNKNOWN as number, account: undefined as KAccountInfo | undefined, hackType: 0, accCount: new Map<number, number>() };
    try {
      const a = this.accounts.mup_auth_user(userId);
      if (!a) return res;
      switch (a.iOK) {
        case 0: break;
        case -1: res.iOK = ERR.ERR_VERIFY_04; return res;
        case -2: res.iOK = ERR.ERR_VERIFY_05; return res;
        case -3: res.iOK = ERR.ERR_VERIFY_06; return res;
        default: return res;
      }
      res.account = make<KAccountInfo>('KAccountInfo', {
        m_nUserUID: BigInt(a.userUid), m_wstrID: userId, m_wstrName: a.name, m_iAuthLevel: a.authLevel, m_bInternalUser: a.internalUser,
        m_kAccountOption: { m_bPlayGuide: a.playGuide },
        m_kAccountBlockInfo: { m_wstrEndTime: a.blockEnd ? fmtLocal(a.blockEnd) : '', m_wstrBlockReason: a.blockReason },
        m_bIsRecommend: a.isRecommend, m_bIsGuestUser: false,
        m_wstrRegDate: fmtLocal(a.regDate), m_wstrLastLogin: a.lastLogin ? fmtLocal(a.lastLogin) : '',
      });
      if (!this.accounts.mup_verify_user_otp(a.userUid, otp)) return res; // ERR_UNKNOWN (13 §9 #10)
      const newOtp = makeOTP();
      this.accounts.mup_update_user_otp(a.userUid, newOtp); // throws → ERR_UNKNOWN (13 §9 #11)
      res.account.m_wstrOTP = newOtp;
      res.hackType = this.accounts.mup_get_hackerlist(a.userUid);
      res.accCount = this.accounts.mup_get_UserUID_Count(a.userUid);
      res.iOK = ERR.NET_OK;
    } catch (e) {
      log.error('loginAuthenticate DB error:', e);
      res.iOK = ERR.ERR_UNKNOWN;
    }
    return res;
  }

  private registerUser(u: GSUser) {
    let iOK: number = ERR.NET_OK;
    if (this.accounts.isAccountBlocked(u.userUid, BLOCK_TYPE.REJECTED)) iOK = ERR.ERR_ACCOUNT_BLOCK_00;
    else if (this.cfg.gameplay.machineIDBlock && u.machineId && this.accounts.isBlockedMachineID(u.machineId)) iOK = ERR.ERR_CHECK_MACHINE_ID_00;
    else {
      const entry: LoginEntry = {
        userUid: u.userUid, userId: u.userId, gsUid: this.gcfg.serverUID, channelId: this.gcfg.channelID, machineId: u.machineId,
        kick: code => u.kick(code),
      };
      iOK = this.login.regUser(entry, gsUid => gsUid === this.gcfg.serverUID);
      if (iOK === ERR.NET_OK) u.loginEntry = entry;
    }
    if (iOK !== ERR.NET_OK) return u.kick(iOK); // Login → E_KICK_USER_NOT to the new GS user
    try { this.accounts.mup_update_islogin(u.userUid, true); } catch (e) { log.error('mup_update_islogin:', e); }

    // GS ELG_REGISTER_USER_ACK (GSUserSession L548)
    if (!u.verify(GS.UID_UPDATED)) return;
    u.state = GS.LOGINED; // I_TO_LOGINED
    u.send(EV.ENX_USER_LOGIN_NOT, { m_bIsGameBang: false, m_kPcBangReward: { m_iPcBangType: -1 } });
    try { this.accounts.mup_update_login_time(u.userUid); } catch (e) { log.error('mup_update_login_time:', e); }
  }

  // ---- §11.2 EGS_CHECK_MACHINE_ID (no state restriction in the original) ------------------------

  private onCheckMachineID(u: GSUser, req: KEGS_CHECK_MACHINE_ID_REQ) {
    const mid = req.m_strMachineID;
    if (!this.cfg.gameplay.machineIDBlock) return u.send(EV.EGS_CHECK_MACHINE_ID_ACK, { m_iOK: ERR.NET_OK, m_strMachineID: mid });
    if (mid.length === 0 || mid.length > 24 || isInvalidMarkInForMachineID(mid) || !checkValidMachineID(mid)) {
      u.hackReport(HCT.CHECK_MACHINE_ID);
      return u.kick(ERR.ERR_CHECK_MACHINE_ID_00);
    }
    // Login ELG_CHECK_MACHINE_ID_REQ → ACK
    const blocked = this.accounts.isBlockedMachineID(mid);
    u.machineId = mid;
    if (blocked) {
      u.hackReport(HCT.CHECK_BLOCK_MACHINE_ID);
      return u.kick(ERR.ERR_CHECK_MACHINE_ID_00);
    }
    u.send(EV.EGS_CHECK_MACHINE_ID_ACK, { m_iOK: ERR.NET_OK, m_strMachineID: mid });
  }

  // ---- §12.4 EGS_GET_CREATE_UNIT_TODAY_COUNT --------------------------------------------------

  private onCreateUnitTodayCount(u: GSUser) {
    let n = 0;
    try { if (u.userUid > 0) n = this.game.P_GUnit_CreateCNT_GET(u.userUid); } catch (e) { log.error('P_GUnit_CreateCNT_GET:', e); }
    u.send(EV.EGS_GET_CREATE_UNIT_TODAY_COUNT_ACK, { m_iUserUID: BigInt(u.userUid), m_mapCreateCharCountToday: new Map([[this.cfg.server.serverGroupID, n]]) });
  }

  // ---- §5.4 UDP port check --------------------------------------------------------------------

  private onPortCheck(i: PortCheckInfo) {
    const u = this.actors.get(Number(i.userUid));
    if (!u) return;
    u.p2p = { ip: i.ip, port: i.port, internalIP: i.internalIP, internalPort: i.internalPort };
    u.s.log.debug(`P2P address ${i.ip}:${i.port} (internal ${i.internalIP}:${i.internalPort})`);
  }

  // ---- §6 server select -----------------------------------------------------------------------

  private onStateChangeServerSelect(u: GSUser) {
    if (!u.verify(GS.LOGINED, GS.FIELD_MAP, GS.ROOM)) return;
    if (u.state === GS.LOGINED) {
      u.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK, { m_iOK: ERR.NET_OK });
    } else {
      // FIELD_MAP / ROOM (S_ROOM → I_TO_FIELD_MAP first): OnDeselectUnit → DBE_UPDATE_UNIT_INFO_ACK sends the ACK
      // (§11.3/§11.4); the save is synchronous here, so the order (save, then ACK) is the same.
      if (u.state === GS.ROOM) u.state = GS.FIELD_MAP;
      this.deselectUnit(u, LEAVE_FIELD_REASON.DESELECT);
      u.send(EV.EGS_STATE_CHANGE_SERVER_SELECT_ACK, { m_iOK: ERR.NET_OK });
    }
    u.state = GS.SERVER_SELECT; // I_TO_SERVER_SELECT
  }

  /** GSUserGameCommon L6232 — no state check in the original */
  private onCurrentTime(u: GSUser) {
    const now = nowSec();
    u.send(EV.EGS_CURRENT_TIME_ACK, { m_wstrCurrentTime: fmtLocal(now), m_tCurrentTime: BigInt(now) });
  }

  /** GSUserSession L2166. m_ServerSetID is uninitialised on the client and never read (09 §9.3). */
  private onSelectServerSet(u: GSUser) {
    if (!u.verify(GS.SERVER_SELECT)) return;
    const block = u.account?.m_kAccountBlockInfo ?? { m_wstrEndTime: '', m_wstrBlockReason: '' };
    if (u.authLevel <= UAL.BLOCKED_2 && u.authLevel >= UAL.BLOCKED_9) {
      u.send(EV.EGS_SELECT_SERVER_SET_ACK, { m_iOK: ERR.ERR_VERIFY_11, m_wstrIP: '', m_usPort: 0, m_kAccountBlockInfo: block });
      return u.s.destroy('blocked account');
    }
    u.send(EV.EGS_SELECT_SERVER_SET_ACK, { m_iOK: ERR.NET_OK, m_wstrIP: this.cfg.server.publicIP, m_usPort: this.gcfg.port, m_kAccountBlockInfo: block });
  }

  /** GSUserGameCommon L10515 → DBE_CHARACTER_LIST_REQ + DBE_GET_SECOND_SECURITY_INFO_REQ → MY_UNIT_AND_INVENTORY */
  private onCharacterList(u: GSUser) {
    if (!u.verifyRepeat(EV.EGS_CHARACTER_LIST_REQ, EV.EGS_CHARACTER_LIST_ACK, GS.LOGINED, GS.SERVER_SELECT)) return;
    const group = this.cfg.server.serverGroupID;
    let slots = 0, list: (KUnitInfo | undefined)[] = [];
    try {
      slots = this.game.gup_get_user_info(u.userUid, u.userId, this.cfg.gameplay.unitSlotsDefault);
      list = this.game.P_GUnit_Userinfo_GET(u.userUid).map(r => this.unitInfoFromListRow(u, r));
    } catch (e) {
      u.s.log.error('character list DB error:', e);
      return u.sendAckOK(EV.EGS_CHARACTER_LIST_ACK, ERR.ERR_ODBC_01);
    }
    // templet NULL → goto end_proc with ERR_CREATE_UNIT_03 (both lists fail the same way)
    if (list.some(x => x === undefined)) {
      u.sendAckOK(EV.EGS_CHARACTER_LIST_ACK, ERR.ERR_CREATE_UNIT_03);
      return u.sendAckOK(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK, ERR.ERR_CREATE_UNIT_03);
    }
    const units = list as KUnitInfo[];
    u.send(EV.EGS_CHARACTER_LIST_ACK, {
      m_iOK: ERR.NET_OK, m_mapServerGroupUnitSlot: new Map([[group, slots]]), m_mapServerGroupUnitInfo: new Map([[group, units]]), m_strUserID: u.userId,
    });

    // DBE_GET_SECOND_SECURITY_INFO_ACK (USec L376): HK has SERV_DISABLE_SECOND_SECURITY; default off (99 U6)
    const spw = this.accounts.mup_get_second_pw_Info(u.userUid);
    if (spw.use && spw.failed >= 10) {
      u.send(EV.EGS_SECOND_SECURITY_INFO_NOT, { m_iOK: ERR.ERR_SECOND_SECURITY_AUTH_FAILED_LIMIT, m_bUseSecondPW: true });
    } else {
      u.send(EV.EGS_SECOND_SECURITY_INFO_NOT, { m_iOK: ERR.NET_OK, m_bUseSecondPW: spw.use });
      if (spw.use && u.state === GS.SERVER_SELECT) u.state = GS.CHECK_SECOND_PW;
    }
    // DBE_MY_UNIT_AND_INVENTORY_INFO_LIST_REQ
    u.send(EV.EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK, { m_iOK: ERR.NET_OK, m_nUnitSlot: slots, m_vecUnitInfo: units, m_bSharingBank: this.game.P_GBankShare_CHK(u.userUid) === 0 });
  }

  /**
   * KUnitInfo for the character lists (EGS_CHARACTER_LIST_ACK GSUserGameCommon L6395 and
   * DBE_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK L116 do the same): owner, P2P address, level from the ExpTable,
   * Now/Next base EXP, StatTable added to the DB stats, boss-field LastPos → possible village (the list has no
   * dungeon-clear data, so the empty set is used like the original), PvP rank for the client.
   * Templet NULL → undefined (the whole ACK fails with ERR_CREATE_UNIT_03).
   */
  private unitInfoFromListRow(u: GSUser, r: UnitListRow): KUnitInfo | undefined {
    if (!this.gd.unitTemplets.has(r.unit_class)) { u.s.log.error(`character list: no unit templet for class ${r.unit_class}`); return undefined; }
    const level = this.gd.checkLevelUp(1, r.exp);
    const st = this.gd.unitStat(r.unit_class, level);
    const lastPos: KLastPositionInfo = { m_iMapID: r.map_id, m_ucLastTouchLineIndex: r.last_touch_line & 0xff, m_usLastPosValue: r.last_pos_value & 0xffff, m_bIgnoreLastTouch: false };
    if (this.gd.isBossFieldID(lastPos.m_iMapID)) {
      lastPos.m_iMapID = this.gd.possibleEnterVillageMapID(level, new Set());
      lastPos.m_bIgnoreLastTouch = true;
    }
    const equipped = new Map<number, KInventoryItemInfo>();
    for (const row of this.game.P_GItem_Equipped_Item_SEL(r.unit_uid)) equipped.set(row.slot_id, itemInfoFromRow(row));
    return make<KUnitInfo>('KUnitInfo', {
      m_iOwnerUserUID: BigInt(u.userUid), m_nUnitUID: BigInt(r.unit_uid), m_cUnitClass: r.unit_class, m_wstrNickName: r.nick,
      m_wstrIP: u.p2p.ip, m_usPort: u.p2p.port, m_iED: r.ed, m_ucLevel: level, m_iEXP: r.exp,
      m_iOfficialMatchCnt: r.official_match, m_cRank: pvpRankForClient(r.official_match, r.rank), m_iSPoint: r.spoint,
      m_nNowBaseLevelEXP: this.gd.requireTotalExp(level), m_nNextBaseLevelEXP: this.gd.requireTotalExp(level + 1),
      m_kStat: { m_iBaseHP: r.base_hp + st.hp, m_iAtkPhysic: r.atk_p + st.atkP, m_iAtkMagic: r.atk_m + st.atkM, m_iDefPhysic: r.def_p + st.defP, m_iDefMagic: r.def_m + st.defM },
      m_kLastPos: lastPos, m_mapEquippedItem: equipped, m_wstrCSPointEndDate: '2000-01-01 00:00:00',
      m_iPcBangType: -1, m_iNewYearMissionStepID: -1,
    } satisfies Partial<KUnitInfo>);
  }

  // ---- §12 create / delete / nickname (1b) ----------------------------------------------------

  /** nickname length in CP_ACP bytes must be 1..12 (09 §12.1-1) */
  private nickLengthOK(nick: string): boolean {
    const n = acpByteLength(nick, this.cfg.nickname.codepage);
    return n >= 1 && n <= 12;
  }
  /** CheckIsValidString(FT_NICKNAME), skipped for GM and above (09 §12.1-2) */
  private nickFilterOK(u: GSUser, nick: string): boolean {
    return u.authLevel >= UAL.GM || this.gd.isValidNickName(nick);
  }
  /**
   * §12.0 server-group routing. The TS server has one GameDB: the packet group must be this server's
   * group and that group must be SOLES/GAIA (the original's other branches send nothing; 99 U1 → error ACK).
   */
  private groupRoutable(group: number): boolean {
    const g = this.cfg.server.serverGroupID;
    return group === g && (g === 0 || g === 1);
  }

  /** UGC L6466 EGS_CREATE_NEW_UNIT_REQ → GDB L5292 → UGC L298 / ~L313 */
  private onCreateNewUnit(u: GSUser, req: KEGS_CREATE_NEW_UNIT_REQ) {
    if (!u.verifyRepeat(EV.EGS_CREATE_NEW_UNIT_REQ, EV.EGS_CREATE_UNIT_ACK, GS.SERVER_SELECT)) return;
    const fail = (iOK: number, enableDate = '') =>
      u.send(EV.EGS_CREATE_UNIT_ACK, make('KEGS_CREATE_UNIT_ACK', { m_iOK: iOK, m_kUnitInfo: make<KUnitInfo>('KUnitInfo', { m_iPcBangType: -1, m_iNewYearMissionStepID: -1 }), m_wstrEnableDate: enableDate }));
    const nick = req.m_wstrNickName, cls = req.m_iClass;
    if (!this.gd.unitTemplets.has(cls)) return fail(ERR.ERR_CREATE_UNIT_03);
    if (!isInitNormalJob(cls)) return fail(ERR.ERR_CREATE_UNIT_11);
    if (!this.nickLengthOK(nick)) return fail(ERR.ERR_CREATE_UNIT_04);
    if (!this.nickFilterOK(u, nick)) return fail(ERR.ERR_CREATE_UNIT_08);
    if (this.gd.pvpNpcNames.has(nick)) return fail(ERR.ERR_CREATE_UNIT_01);
    if (isInvalidMarkIn(nick)) return fail(ERR.ERR_ODBC_00);
    if (!this.groupRoutable(req.m_iServerGroup)) return fail(ERR.ERR_CREATE_UNIT_03);

    // ---- GameDB: gup_create_unit + gup_get_unit_info_by_unituid + P_GUnitPVP_Season2_GET + set_promotion ----
    const pi = this.cfg.pvp.initial;
    let r: { iOK: number; unitUid: number; enableDate: number | null };
    try {
      const skills = this.gd.unitClassDefaultSkills(cls) ?? []; // class 9 has no AddDefaultSkill in HK → none
      r = this.game.createUnit({
        userUid: u.userUid, nick, unitClass: cls, perDay: this.cfg.gameplay.createUnitPerDay, startSpirit: this.cfg.gameplay.startSpirit,
        pvp: { rating: pi.rating, kfactor: pi.kfactor, rank: computeNewPvpRank(PVPRANK.E, pi.rating) },
        defaultSkills: skills, equipSlotA: skills.slice(0, 4),
      });
    } catch (e) {
      u.s.log.error('gup_create_unit:', e);
      return fail(ERR.ERR_ODBC_01);
    }
    if (r.iOK !== 0) {
      // the SP row always carries EnableDate = ISNULL(NickDate, '2000-01-01 00:00') (09 §12.2)
      const enable = r.enableDate === null ? NO_DATE : fmtLocal(r.enableDate);
      switch (r.iOK) {
        case -1: return fail(ERR.ERR_CREATE_UNIT_00, enable);
        case -2: return fail(ERR.ERR_CREATE_UNIT_01, enable);
        case -3: return fail(ERR.ERR_CREATE_UNIT_05, enable);
        case -10: return fail(ERR.ERR_CREATE_UNIT_02, enable);
        case -222: return fail(ERR.ERR_CREATE_UNIT_06, enable);
        case -23: return fail(ERR.ERR_CREATE_UNIT_09, enable);
        default: u.s.log.error(`gup_create_unit: undefined result ${r.iOK}`); return fail(ERR.ERR_CREATE_UNIT_02, enable); // 13 §4.2 (U1)
      }
    }
    const info = this.game.gup_get_unit_info_by_unituid(r.unitUid);
    if (!info) return fail(ERR.ERR_CREATE_UNIT_03);
    const pvp = this.game.P_GUnitPVP_Season2_GET(r.unitUid);
    if (!pvp) return fail(ERR.ERR_CREATE_UNIT_03);

    // ---- GS: DBE_GAME_CREATE_UNIT_ACK / DBE_ACCOUNT_CREATE_UNIT_ACK (MessengerSN: not used, 09 §12.8) ----
    if (!this.gd.unitTemplets.has(info.unit_class)) return fail(ERR.ERR_CREATE_UNIT_03); // A12: no second ACK
    const level = this.gd.checkLevelUp(1, info.exp);
    const st = this.gd.unitStat(info.unit_class, level);
    const unitInfo = make<KUnitInfo>('KUnitInfo', ({
      m_nUnitUID: BigInt(info.unit_uid), m_cUnitClass: info.unit_class, m_iEXP: info.exp, m_ucLevel: level, m_iED: info.ed,
      m_kStat: { m_iBaseHP: info.base_hp + st.hp, m_iAtkPhysic: info.atk_p + st.atkP, m_iAtkMagic: info.atk_m + st.atkM, m_iDefPhysic: info.def_p + st.defP, m_iDefMagic: info.def_m + st.defM },
      m_iSPoint: info.spoint, m_wstrNickName: info.nick, m_iSpirit: info.spirit,
      m_iOfficialMatchCnt: pvp.official_match, m_iRating: pvp.rating, m_iMaxRating: pvp.max_rating, m_iRPoint: pvp.rpoint, m_iAPoint: pvp.apoint,
      m_bIsWinBeforeMatch: !!pvp.win_before, m_cRank: pvpRankForClient(pvp.official_match, pvp.rank), m_iWin: pvp.win, m_iLose: pvp.lose,
      m_fKFactor: pvp.kfactor, m_bIsRedistributionUser: !!pvp.redistribution, m_iPastSeasonWin: pvp.past_season_win,
      m_nNowBaseLevelEXP: this.gd.requireTotalExp(level), m_nNextBaseLevelEXP: this.gd.requireTotalExp(level + 1),
      m_iPcBangType: -1, m_iNewYearMissionStepID: -1,
    }) satisfies Partial<KUnitInfo>);
    u.send(EV.EGS_CREATE_UNIT_ACK, { m_iOK: ERR.NET_OK, m_kUnitInfo: unitInfo, m_vecSkillSlot: [], m_wstrEnableDate: r.enableDate === null ? NO_DATE : fmtLocal(r.enableDate) });
    u.s.log.info(`unit created: ${info.unit_uid} '${info.nick}' class ${info.unit_class}`);
  }

  /** UGC L6576 EGS_ENTRY_POINT_DELETE_UNIT_REQ → GDB L5519 → UGC L448 → ADB L694 */
  private onDeleteUnit(u: GSUser, req: KEGS_ENTRY_POINT_DELETE_UNIT_REQ) {
    if (!u.verifyRepeat(EV.EGS_ENTRY_POINT_DELETE_UNIT_REQ, EV.EGS_DELETE_UNIT_ACK, GS.LOGINED, GS.SERVER_SELECT)) return;
    const ack = (iOK: number, extra: Record<string, unknown> = {}) => u.send(EV.EGS_DELETE_UNIT_ACK, make('KEGS_DELETE_UNIT_ACK', { m_iOK: iOK, ...extra }));
    // IsUseSecurity && !GetSuccessSecondSecurity → ACK{ERR_VERIFY_21, UnitUID, GuildUID 0}: while the second password
    // is pending the state is CHECK_SECOND_PW, which the state filter above already rejects (99 U6: off by default).
    // RelationshipType != RT_SOLO → ERR_DELETE_UNIT_06: no couples in v1.
    if (!this.groupRoutable(req.m_iServerGroup)) return ack(ERR.ERR_DELETE_UNIT_05); // §12.0 (U1)
    const uid = Number(req.m_iUnitUID);
    let res: { iOK: number; extra: Record<string, unknown> };
    try {
      const info = Number.isSafeInteger(uid) && uid > 0 ? this.game.gup_get_unit_info_by_unituid(uid) : null;
      if (!info) return ack(ERR.ERR_SELECT_UNIT_00, { m_iUnitUID: req.m_iUnitUID });
      // another account's unit: gup_delete_unit returns -1; do not echo that unit's data
      if (info.user_uid !== u.userUid) return ack(ERR.ERR_DELETE_UNIT_00, { m_iUnitUID: req.m_iUnitUID });
      const extra = { m_iUnitUID: req.m_iUnitUID, m_uiKNMSerialNum: 0, m_iGuildUID: 0, m_wstrNickName: info.nick, m_ucLevel: info.level, m_cUnitClass: info.unit_class };
      // gup_get_my_guild_info: no guilds in v1
      const rc = this.game.gup_delete_unit(u.userUid, uid);
      res = { iOK: rc === 0 ? ERR.NET_OK : rc === -1 ? ERR.ERR_DELETE_UNIT_00 : rc === -2 ? ERR.ERR_DELETE_UNIT_06 : ERR.ERR_DELETE_UNIT_05, extra };
    } catch (e) {
      u.s.log.error('gup_delete_unit:', e);
      return ack(ERR.ERR_ODBC_01, { m_iUnitUID: req.m_iUnitUID });
    }
    if (res.iOK === ERR.NET_OK) u.s.log.info(`unit deleted: ${uid}`);
    ack(res.iOK, res.extra);
  }

  /** UGC L6655 (no state check, no repeat filter) → GDB L14683 */
  private onCheckNickName(u: GSUser, req: KEGS_ENTRY_POINT_CHECK_NICK_NAME_REQ) {
    const ack = (iOK: number, nick = '') => u.send(EV.EGS_ENTRY_POINT_CHECK_NICK_NAME_ACK, { m_iOK: iOK, m_iUnitUID: 0n, m_wstrNickName: nick });
    const nick = req.m_wstrNickName;
    if (!this.nickLengthOK(nick)) return ack(ERR.ERR_RESTORE_NICK_NAME_06);
    if (!this.nickFilterOK(u, nick)) return ack(ERR.ERR_RESTORE_NICK_NAME_05);
    if (isInvalidMarkIn(nick)) return ack(ERR.ERR_RESTORE_NICK_NAME_05);
    if (!this.groupRoutable(req.m_iServerGroup)) {
      // GS group neither SOLES nor GAIA → the original's default branch (ERR_HERO_PVP_USER_LIST_01);
      // otherwise no branch matched and nothing was sent → 09 §12.0 / U1: ERR_RESTORE_NICK_NAME_04
      const g = this.cfg.server.serverGroupID;
      return ack(g === 0 || g === 1 ? ERR.ERR_RESTORE_NICK_NAME_04 : ERR.ERR_HERO_PVP_USER_LIST_01);
    }
    let rc: number;
    try { rc = this.game.gup_check_nickname(nick); } catch (e) { u.s.log.error('gup_check_nickname:', e); return ack(ERR.ERR_ODBC_01, nick); }
    // unknown values were passed through unchanged in the original; 13 §4.4 / U1 → _04
    ack(rc === 0 ? ERR.NET_OK : rc === -1 ? ERR.ERR_RESTORE_NICK_NAME_02 : rc === -2 ? ERR.ERR_RESTORE_NICK_NAME_03 : ERR.ERR_RESTORE_NICK_NAME_04, nick);
  }

  /** UGC L6776 (SERVER_SELECT, repeat filter on EGS_CHANGE_NICK_NAME_ACK) → GDB L7052 → UGC L2407 */
  private onChangeNickName(u: GSUser, req: KEGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ) {
    if (!u.verifyRepeat(EV.EGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ, EV.EGS_CHANGE_NICK_NAME_ACK, GS.SERVER_SELECT)) return;
    const ackErr = (iOK: number) => u.send(EV.EGS_CHANGE_NICK_NAME_ACK, { m_iOK: iOK, m_iUnitUID: 0n, m_wstrNickName: '', m_bCheckOnly: false });
    const nick = req.m_wstrNickName;
    if (!this.nickLengthOK(nick)) return ackErr(ERR.ERR_RESTORE_NICK_NAME_06);
    if (!this.nickFilterOK(u, nick)) return ackErr(ERR.ERR_RESTORE_NICK_NAME_05);
    if (isInvalidMarkIn(nick)) return ackErr(ERR.ERR_RESTORE_NICK_NAME_05);
    if (this.gd.pvpNpcNames.has(nick)) return ackErr(ERR.ERR_CREATE_UNIT_01);
    if (!this.groupRoutable(req.m_iServerGroup)) return ackErr(ERR.ERR_RESTORE_NICK_NAME_04); // §12.0 (U1)
    // GameDB: the reply echoes UnitUID / bCheckOnly; the name only on success
    let iOK: number;
    try {
      if (req.m_bCheckOnly) {
        const rc = this.game.gup_check_nickname(nick);
        iOK = rc === 0 ? ERR.NET_OK : rc === -1 ? ERR.ERR_RESTORE_NICK_NAME_02 : rc === -2 ? ERR.ERR_RESTORE_NICK_NAME_03 : ERR.ERR_RESTORE_NICK_NAME_04;
      } else {
        const uid = Number(req.m_iUnitUID);
        // the original has no owner check here; v1 only lets the account rename its own units
        const own = Number.isSafeInteger(uid) && uid > 0 ? this.game.gup_get_unit_info_by_unituid(uid) : null;
        const rc = !own || own.user_uid !== u.userUid ? -1 : this.game.gup_restore_nickname(uid, nick);
        iOK = rc === 0 ? ERR.NET_OK : rc === -1 ? ERR.ERR_RESTORE_NICK_NAME_00 : rc === -2 ? ERR.ERR_RESTORE_NICK_NAME_01
          : rc === -3 ? ERR.ERR_RESTORE_NICK_NAME_02 : rc === -4 ? ERR.ERR_RESTORE_NICK_NAME_03 : ERR.ERR_RESTORE_NICK_NAME_04;
      }
    } catch (e) {
      u.s.log.error('change nickname DB error:', e);
      iOK = ERR.ERR_ODBC_01;
    }
    u.send(EV.EGS_CHANGE_NICK_NAME_ACK, { m_iOK: iOK, m_iUnitUID: req.m_iUnitUID, m_wstrNickName: iOK === ERR.NET_OK ? nick : '', m_bCheckOnly: req.m_bCheckOnly });
  }

  // ---- §7.1 / §13.1–§13.3 select unit ---------------------------------------------------------

  /** UGC L541 EGS_SELECT_UNIT_REQ → Query_SelectUnit → L592 → L669 → SendSelectUnitACK → OnSelectUnitSuccess */
  private onSelectUnit(u: GSUser, req: KEGS_SELECT_UNIT_REQ) {
    if (!u.verifyRepeat(EV.EGS_SELECT_UNIT_REQ, EV.EGS_SELECT_UNIT_ACK, GS.SERVER_SELECT)) return;
    // IsUseSecurity && !GetSuccessSecondSecurity → ERR_VERIFY_21 + HCT_SECOND_SECURITY_NOT_AUTH: the state is
    // CHECK_SECOND_PW in that case, which the state filter above already rejects (second password off, 99 U6).
    let r;
    try {
      r = selectUnit({ game: this.game, gd: this.gd, userUid: u.userUid, authLevel: u.authLevel, p2p: u.p2p, guest: false, now: nowSec() }, req.m_iUnitUID);
    } catch (e) {
      u.s.log.error('select unit DB error:', e);
      r = { iOK: ERR.ERR_SELECT_UNIT_05 };
    }
    // 99 U1/A12: every failure → only the ACK, the state stays SERVER_SELECT
    if (r.iOK !== ERR.NET_OK || !r.unit) {
      if (r.iOK === ERR.ERR_SELECT_UNIT_07) u.s.log.warn(`select unit ${req.m_iUnitUID}: not a unit of this account (abuser registration not in v1)`);
      return u.send(EV.EGS_SELECT_UNIT_ACK, { m_iOK: r.iOK });
    }
    const unit = r.unit;
    try {
      if (r.posFix.size) this.game.updateItemPositions(Number(unit.uid), r.posFix); // DBE_UPDATE_INVENTORY_ITEM_POS_NOT
      if (r.lastPosChanged) this.game.updateLastPosition(Number(unit.uid), unit.lastPos.m_iMapID, unit.lastPos.m_ucLastTouchLineIndex, unit.lastPos.m_usLastPosValue);
    } catch (e) { u.s.log.error('select unit: position update:', e); }

    // SetUnitInfo + step 8 I_TO_FIELD_MAP — before 1_NOT (§7.1 ordering)
    u.unit = unit;
    u.charUid = unit.uid;
    u.mapId = unit.lastPos.m_iMapID;
    u.fieldUid = 0n;
    u.state = GS.FIELD_MAP;

    // step 15: world / global mission NOTs (no missions running in v1)
    u.send(EV.EGS_WORLD_MISSION_UPDATE_NOT, { m_bActive: false, m_iRemainTime: 0, m_iWorldCrystalCount: 0, m_iWorldMaxCrystalCount: 0, m_iMissionStartRemainTime: 0 });
    u.send(EV.EGS_GLOBAL_MISSION_UPDATE_NOT, { m_mapGlobalMissionInfo: new Map() });
    u.send(EV.EGS_SELECT_UNIT_1_NOT, r.not1);
    u.send(EV.EGS_SELECT_UNIT_2_NOT, r.not2);
    u.send(EV.EGS_SELECT_UNIT_3_NOT, r.not3);
    u.send(EV.EGS_SELECT_UNIT_4_NOT, r.not4);
    u.send(EV.EGS_SELECT_UNIT_5_NOT, r.not5);
    u.send(EV.EGS_SELECT_UNIT_ACK, { m_iOK: ERR.NET_OK });

    this.scheduleTradeBlockRelease(u);
    // SetUnitQuest → CheckEpicQuest_NewQuestByBeforeQuest( bSendAck = false ) (doc 15 §2.2)
    unit.quests.epicByBefore(this.questHost(u), false);
    // OnSelectUnitSuccess (L3579): v1 keeps only the character statistics count (CGCT_SELECT_CHAR)
    try {
      unit.selectCharCount += 1;
      this.game.gup_update_Character_Count(Number(unit.uid), CGCT_SELECT_CHAR, unit.selectCharCount);
    } catch (e) { u.s.log.error('gup_update_Character_Count:', e); }
    u.s.log.info(`unit selected: ${unit.uid} '${unit.nick}' Lv${unit.level} map ${unit.lastPos.m_iMapID}`);
  }

  /**
   * KGSUser::CheckTradeBlockUnit (GSUserFunction L11045, every Tick): once a trade-blocked new unit passes
   * m_tReleaseTradeBlockTime while in the game (state > SERVER_SELECT) → EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT
   * {"<nick>;"} and the flag is cleared. A unit blocked by the class rule is never released this way.
   */
  private scheduleTradeBlockRelease(u: GSUser) {
    const unit = u.unit;
    if (!unit?.tradeBlock) return;
    const sv = this.gd.sysVal;
    if (sv.newUnitTradeBlockUnitClass !== 0 && unit.unitClass < sv.newUnitTradeBlockUnitClass) return;
    if (sv.newUnitTradeBlockDay === 0) return; // tradeBlock implies one of the two rules
    const fire = () => {
      u.tradeBlockTimer = undefined;
      if (u.unit !== unit || u.state <= GS.SERVER_SELECT) return;
      const left = unit.releaseTradeBlock - nowSec();
      if (left > 0) { u.tradeBlockTimer = setTimeout(fire, Math.min(left * 1000, 0x7fffffff)); return; }
      u.send(EV.EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT, { m_wstrNewCharTBMsg: `${unit.nick};` });
      unit.tradeBlock = false;
    };
    u.tradeBlockTimer = setTimeout(fire, Math.min(Math.max(0, unit.releaseTradeBlock - nowSec()) * 1000, 0x7fffffff));
  }

  /** UGC L747: VERIFY_STATE(FIELD_MAP) (log only) → INVENTORY_INFO_NOT per category → ACK */
  private onGetMyInventory(u: GSUser) {
    if (!u.verify(GS.FIELD_MAP)) return;
    if (!u.unit) return; // FIELD_MAP always has a unit
    for (const n of u.unit.inventory.selectUnitInventoryInfo()) u.send(EV.EGS_SELECT_UNIT_INVENTORY_INFO_NOT, n);
    // m_bIsRecommend = IsRecommend() (no recommendations in v1); m_bSharingBank is not set here (default false)
    u.send(EV.EGS_GET_MY_INVENTORY_ACK, { m_iOK: ERR.NET_OK, m_bIsRecommend: false, m_bSharingBank: false });
  }

  // ---- §11.3 OnDeselectUnit -------------------------------------------------------------------

  /**
   * KGSUser::OnDeselectUnit (GSUserFunction L3808), v1 subset: leave the room (reason 01, 23 when the connection
   * died) and the field, WriteUnitInfoToDB (last position), drop the TR connection, ResetUnitInfo. CharUID 0 → nothing.
   */
  private deselectUnit(u: GSUser, reason: number, roomReason: number = ERR.NOT_LEAVE_ROOM_REASON_01) {
    const unit = u.unit;
    if (!unit || u.charUid === 0n) return;
    this.sendLeaveParty(u, ERR.NOT_LEAVE_PARTY_REASON_01); // SendLeaveParty (doc 16 §2.9)
    this.leaveRoomSilently(u, roomReason); // SendLeaveRoom (doc 11 §5)
    u.roomListId = 0; // SendLeavePVPLobby (GSUserFunction L3829)
    this.leaveField(u, reason);
    this.writeUnitInfoToDB(u); // WriteUnitInfoToDB( bFinal = true )
    try {
      this.game.updateLastPosition(Number(unit.uid), u.mapId, unit.lastPos.m_ucLastTouchLineIndex, unit.lastPos.m_usLastPosValue);
    } catch (e) { u.s.log.error('WriteUnitInfoToDB (last position):', e); }
    this.tr.disconnectUnit(unit.uid);
    if (u.tradeBlockTimer) { clearTimeout(u.tradeBlockTimer); u.tradeBlockTimer = undefined; }
    u.unit = undefined;
    u.charUid = 0n;
    u.mapId = 0;
    u.fieldUid = 0n;
    u.s.log.info(`unit deselected: ${unit.uid}`);
  }

  /** SendLeaveField(iReason): ERM_LEAVE_FIELD_REQ if in a field, FieldUID = 0 */
  private leaveField(u: GSUser, _reason: number) {
    if (u.fieldUid > 0n) {
      this.fields.byUid.get(u.fieldUid)?.leave(u.charUid);
      u.fieldUid = 0n;
    }
  }

  /** GSUserSession L2227: SERVER_SELECT | FIELD_MAP | CHECK_SECOND_PW (log only) */
  private onDisconnectForServerSelect(u: GSUser) {
    if (!u.verify(GS.SERVER_SELECT, GS.FIELD_MAP, GS.CHECK_SECOND_PW)) return;
    this.deselectUnit(u, LEAVE_FIELD_REASON.DESELECT);
    // SendDisconnectEvent → Login ELG_USER_DISCONNECT_REQ/ACK → m_bReportDisconnectToLogin = false, ACK, ReserveDestroy
    if (u.loginEntry) {
      this.login.unRegUser(u.userUid, u.loginEntry);
      try { this.accounts.mup_update_islogin(u.userUid, false, u.accCount); } catch (e) { log.error('mup_update_islogin:', e); }
    }
    u.reportDisconnectToLogin = false;
    u.send(EV.EGS_DISCONNECT_FOR_SERVER_SELECT_ACK);
    u.s.destroy('Channel_Change (disconnect for server select)');
  }

  // ---- §7.3 / §13.4–§13.5 village field --------------------------------------------------------

  /** GSUserField L31 EGS_STATE_CHANGE_FIELD_REQ (+ ERM_LEAVE_FIELD_ACK L207 for reason 00) */
  private onStateChangeField(u: GSUser, req: KEGS_STATE_CHANGE_FIELD_REQ) {
    if (!u.verifyRepeat(EV.EGS_STATE_CHANGE_FIELD_REQ, EV.EGS_STATE_CHANGE_FIELD_ACK, GS.SERVER_SELECT, GS.FIELD_MAP, GS.ROOM)) return;
    const ack = (iOK: number, limitLevel = 0, requireDungeon = 0) => u.send(EV.EGS_STATE_CHANGE_FIELD_ACK, { m_iOK: iOK, m_iLimitLevel: limitLevel, m_iRequireDungeonID: requireDungeon });
    const chk = canEnterVillage(this.gd, u.authLevel, req.m_iMapID, u.unit?.level ?? 0, u.unit?.dungeonClear ?? new Set());
    if (chk.iOK !== ERR.NET_OK) return ack(chk.iOK, chk.limitLevel, chk.requireDungeon);
    if (u.fieldUid > 0n) {
      // ERM_LEAVE_FIELD_REQ{reason 00, MapID} → ERM_LEAVE_FIELD_ACK: FieldUID is cleared only on success
      const f = this.fields.byUid.get(u.fieldUid);
      if (!f || !f.leave(u.charUid)) return ack(ERR.ERR_FIELD_01);
      u.mapId = req.m_iMapID;
      u.fieldUid = 0n;
      if (!this.fields.fieldUidOf(req.m_iMapID)) return ack(ERR.ERR_FIELD_00);
      return ack(ERR.NET_OK);
    }
    if (!this.fields.fieldUidOf(req.m_iMapID)) return ack(ERR.ERR_FIELD_00); // VerifyMapID
    u.mapId = req.m_iMapID;
    ack(ERR.NET_OK);
    // S_ROOM: the room is left without EGS_LEAVE_ROOM_ACK (doc 11 §3.8; the tutorial leaves the room before this)
    this.leaveRoomSilently(u, ERR.NOT_LEAVE_ROOM_REASON_01);
    u.roomListId = 0; // SendLeavePVPLobby (GSUserField L112)
    // EGS_UPDATE_BUFF_INFO_NOT (no buffs), PvP lobby / trade / personal shop: not in v1
    // CheckEpicQuest_SuccessStateChange (GSUserField L204; doc 15 §2.3)
    u.unit?.quests.epicStateChange(this.questHost(u), req.m_iMapID);
  }

  /** GSUserField L257 EGS_FIELD_LOADING_COMPLETE_REQ → Field ERM_JOIN_FIELD_REQ → L341 ERM_JOIN_FIELD_ACK */
  private onFieldLoadingComplete(u: GSUser, req: KEGS_FIELD_LOADING_COMPLETE_REQ) {
    if (!u.verifyRepeat(EV.EGS_FIELD_LOADING_COMPLETE_REQ, EV.EGS_FIELD_LOADING_COMPLETE_ACK, GS.SERVER_SELECT, GS.FIELD_MAP)) return;
    const ack = (iOK: number) => u.send(EV.EGS_FIELD_LOADING_COMPLETE_ACK, { m_iOK: iOK });
    const unit = u.unit;
    if (u.charUid === 0n || !unit) return ack(ERR.ERR_FIELD_00);
    if (u.fieldUid > 0n) return ack(ERR.ERR_FIELD_00);
    const fieldUid = this.fields.fieldUidOf(u.mapId);
    const field = fieldUid !== undefined ? this.fields.byUid.get(fieldUid) : undefined;
    if (!field || fieldUid === undefined) return ack(ERR.ERR_FIELD_00);
    const info = this.fieldUserInfo(u, unit);
    info.m_vPos = req.m_vPos;
    unit.lastPos.m_ucLastTouchLineIndex = req.m_ucLastTouchLineIndex;
    unit.lastPos.m_usLastPosValue = req.m_usLastPosValue;
    u.fieldUid = fieldUid;
    const r = field.join(fieldUid, info, u.limitOption, new Set(u.partyMembers), new Set()); // no friends in v1
    if (r.iOK === ERR.NET_OK) {
      if (u.state !== GS.FIELD_MAP) u.state = GS.FIELD_MAP;
    } else {
      u.fieldUid = 0n; // the original keeps the FieldUID after a failed join (every later attempt fails); fixed (U1)
    }
    ack(r.iOK);
    r.notify(); // ETR_CHANGE_USER_LIST_IN_SECTOR_NOT ×2 after the ACK
    // ERM_JOIN_FIELD_ACK (GSUserField L359): Handler_OnEnterTheVillage
    if (r.iOK === ERR.NET_OK) unit.quests.onEnterTheVillage(this.questHost(u));
    // the party members see the new state / field (EPM_UPDATE_PARTY_USER_INFO_NOT with bChangeField)
    if (r.iOK === ERR.NET_OK) this.updatePartyUserInfo(u, true);
  }

  /** KGSUser::GetFieldUserInfo (GSUserFunction L7762) */
  private fieldUserInfo(u: GSUser, unit: SelectedUnit): KFieldUserInfo {
    return make<KFieldUserInfo>('KFieldUserInfo', ({
      m_iUnitUID: unit.uid, m_wstrNickName: unit.nick, m_cUnitClass: unit.unitClass, m_ucLevel: unit.level, m_cRank: unit.rank,
      m_vecEquippedItem: unit.inventory.equippedSimple(), m_iTitleID: unit.titleId, m_iPartyUID: u.partyUid, m_wstrGuildName: '',
      m_iED: unit.ed, m_bInvisible: false, m_iRidingPetUID: 0n, m_usRidingPetID: 0, m_iLoverUnitUID: 0n, m_iExchangeCount: 0,
    }) satisfies Partial<KFieldUserInfo>);
  }

  /** GSUserField L492: 1.5 s gap (timer restarted before the state check), FIELD_MAP | ROOM */
  private onFieldUnitSync(u: GSUser, req: KEGS_FIELD_UNIT_SYNC_DATA_NOT) {
    const now = Date.now();
    if (now - u.lastFieldSync < FIELD_SYNC_GAP_MS) return;
    u.lastFieldSync = now;
    if (!u.verify(GS.FIELD_MAP, GS.ROOM)) return;
    if (u.state === GS.FIELD_MAP) {
      if (u.fieldUid === 0n || !u.unit) return;
      this.fields.byUid.get(u.fieldUid)?.sync(u.charUid, req.m_vPos, req.m_vecFieldFrame, req.m_bIsRight);
      u.unit.lastPos.m_ucLastTouchLineIndex = req.m_ucLastTouchLineIndex;
      u.unit.lastPos.m_usLastPosValue = req.m_usLastPosValue;
    }
    // S_ROOM: dungeon rooms synchronise over UDP (doc 10); the field position is not updated
  }

  /** GSUserField EGS_LEAVE_FIELD_NOT: FIELD_MAP (log only) → SendLeaveField(01); no ACK */
  private onLeaveFieldNot(u: GSUser) {
    if (!u.verify(GS.FIELD_MAP)) return;
    this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT);
  }

  /** GSUserField L735: no state check; 99 U2-3 LimitOption ∈ {10, 25, 35} else 35; not forwarded to the field */
  private onOptionUpdate(u: GSUser, req: KEGS_OPTION_UPDATE_REQ) {
    const v = req.m_kFieldOption.m_sLimitOption;
    u.limitOption = LIMIT_OPTIONS.has(v) ? v : LO_HIGH;
    if (u.limitOption !== v) u.s.log.warn(`EGS_OPTION_UPDATE_REQ: LimitOption ${v} → ${LO_HIGH} (U2)`);
    u.send(EV.EGS_OPTION_UPDATE_ACK, { m_iOK: ERR.NET_OK });
  }

  // ---- doc 11: 1-player tutorial dungeon (GS side; the Center room is room.ts) ---------------------

  /**
   * KGSUser::GetRoomUserInfo( RT_DUNGEON ) (GSUserFunction L6834), v1 values: no guild / party / pet / riding pet /
   * couple / quests / buffs / bonus rates; m_kGameStat = gameStat() below.
   */
  private roomUserInfo(u: GSUser, unit: SelectedUnit): KRoomUserInfo {
    return {
      ...emptyRoomUserInfo(),
      m_iGSUID: BigInt(this.gcfg.serverUID), m_iOwnerUserUID: BigInt(u.userUid), m_cAuthLevel: u.authLevel, m_sServerGroupID: this.cfg.server.serverGroupID,
      m_bMale: false, m_ucAge: 0, // m_kNexonAccountInfo (EGS_VERIFY_ACCOUNT_ACK sends m_bSex false / m_uiAge 0)
      m_nUnitUID: unit.uid, m_uiKNMSerialNum: 0, m_cUnitClass: unit.unitClass, m_ucLevel: unit.level, m_bIsGuestUser: false,
      m_iNumResurrectionStone: unit.resStone,
      m_iOfficialMatchCnt: unit.pvp.officialMatch, m_iRating: unit.pvp.rating, m_iMaxRating: unit.pvp.maxRating, m_bIsWinBeforeMatch: unit.pvp.winBeforeMatch,
      m_cRank: unit.rank, m_cRankForServer: unit.pvp.rankForServer, m_fKFactor: unit.pvp.kFactor, m_bIsRedistributionUser: unit.pvp.redistribution,
      m_wstrNickName: unit.nick, m_wstrIP: u.p2p.ip, m_usPort: u.p2p.port, m_wstrInternalIP: u.p2p.internalIP, m_usInternalPort: u.p2p.internalPort,
      m_bIsRingofpvprebirth: RING_OF_PVP_REBIRTH.some(id => unit.inventory.isEquippedItem(id)),
      m_vecBuffInfo: [], m_kGameStat: this.gameStat(unit),
      m_mapOngoingQuest: unit.quests.ongoingForRoom(id => unit.inventory.countItem(id)),
      m_mapSpecialItem: unit.inventory.specialMap(), m_mapEquippedItem: unit.inventory.equippedMap(),
      m_UnitSkillData: unit.skillData,
      m_bIsGameBang: false, m_iPcBangType: -1, m_iTitleID: unit.titleId,
    };
  }

  /**
   * CalculateDungeonUnitStat (non-revision dungeon): m_kStat + skill + guild-skill + equipped + title + pet stats.
   * v1 (doc 17 §3): m_kStat + KInventory::GetEquippedStat; passive skill / title / pet stats are not in v1. Revision
   * dungeons (henir challenge, event dungeons: Lv1 stats) are not in v1.
   */
  private gameStat(unit: SelectedUnit): KStat {
    const e = unit.inventory.equippedStat(this.unitCtx(unit), this.templ, this.gd.charStat, this.gd.enchantRate);
    const b = unit.stat;
    return {
      m_iBaseHP: b.m_iBaseHP + e.m_iBaseHP, m_iAtkPhysic: b.m_iAtkPhysic + e.m_iAtkPhysic, m_iAtkMagic: b.m_iAtkMagic + e.m_iAtkMagic,
      m_iDefPhysic: b.m_iDefPhysic + e.m_iDefPhysic, m_iDefMagic: b.m_iDefMagic + e.m_iDefMagic,
    };
  }

  private unitCtx(unit: SelectedUnit): UnitCtx { return { level: unit.level, unitClass: unit.unitClass, unitType: unitTypeOf(unit.unitClass) }; }

  /** the room of a user in S_ROOM (undefined if the Center room no longer has the unit) */
  private myRoom(u: GSUser): DungeonRoom | undefined {
    const r = u.roomUid !== 0n ? this.rooms.get(u.roomUid) : undefined;
    return r?.user(u.charUid) ? r : undefined;
  }

  /** the KGSUser handlers of the ERM_* ACK/NOTs a room sends to this user */
  private roomLink(u: GSUser): RoomLink {
    return {
      send: (id, body) => {
        // ERM_RESULT_SUCCESS_ACK (L2739): a dungeon without spirit → NOT_LEAVE_ROOM_REASON_14
        if (id === EV.EGS_RESULT_SUCCESS_ACK) {
          const b = body as { m_iOK: number; m_iDungeonID: number };
          if (b.m_iOK === ERR.NET_OK && !this.checkingSpirit(u, b.m_iDungeonID)) body = { ...b, m_iOK: ERR.NOT_LEAVE_ROOM_REASON_14 };
        }
        u.send(id, body);
      },
      // ERM_GAME_START_NOT: the GS adds the current spirit
      gameStartNot: not => u.send(EV.EGS_STATE_CHANGE_GAME_START_NOT, { ...not, m_iSpirit: u.unit?.spirit ?? 0 }),
      // ERM_PLAY_START_NOT: dungeon play count, EGS_HENIR_REWARD_COUNT_NOT, then EGS_PLAY_START_NOT (epic quest events: not in v1)
      playStartNot: not => {
        u.dungeonPlayCount++;
        u.playStartAt = Date.now();
        u.send(EV.EGS_HENIR_REWARD_COUNT_NOT, henirRewardCount(u.unit?.henirNormal ?? 0));
        u.send(EV.EGS_PLAY_START_NOT, not);
        // GSUserRoomCommon L1192: Handler_OnEnterTheDungeon (CheckEpicQuest_EnterDungeon: no such epic quests in v1 data use)
        u.unit?.quests.onEnterTheDungeon(this.questHost(u));
      },
      // ERM_UPDATE_BUFF_INFO_NOT: VERIFY_STATE(FIELD_MAP | ROOM) (log only) → SendUpdateBuffInfo
      updateBuffInfo: () => { if (u.state === GS.FIELD_MAP || u.state === GS.ROOM) this.sendUpdateBuffInfo(u); },
      // ERM_SERVER_CHECK_HACK_USER_NOT: GMs are skipped; HCT_CANT_KILL_NPC / HCT_PLAY_START do nothing in HK
      hackNot: type => {
        if (u.authLevel >= UAL.GM) return;
        if (type === HCT.CANT_KILL_NPC || type === HCT.PLAY_START) return;
        u.hackReport(type);
      },
      // ERM_GAME_LOADING_TIME_OUT_NOT: SetRoomUID(0), I_TO_FIELD_MAP, EGS_GAME_LOADING_TIME_OUT_NOT
      loadingTimeOut: () => {
        this.relay?.unbind(u.charUid);
        u.roomUid = 0n;
        if (u.state === GS.ROOM) u.state = GS.FIELD_MAP;
        u.send(EV.EGS_GAME_LOADING_TIME_OUT_NOT);
      },
      partyOpenDungeonRoomNot: not => this.onPartyOpenDungeonRoom(u, not),
      npcDieNot: n => this.onNpcDieNot(u, n),
      // ERM_GET_ITEM_NOT: m_mapGetED of this unit → m_iED (memory only)
      getItemNot: not => {
        const e = not.m_mapGetED.get(u.charUid);
        if (e && u.unit) u.unit.ed += e.m_iED + e.m_iBonusED;
        u.send(EV.EGS_GET_ITEM_NOT, not);
      },
      insertItem: itemId => this.onInsertDropItem(u, itemId),
      // ERM_END_GAME_DUNGEON_RESULT_DATA_NOT (GSUserDungeon.cpp L294): lost → crystal 0; cleared tutorial → ED 0 + ResetEXP
      resultData: not => {
        if (!not.m_bIsWin) not = { ...not, m_iProtectedSmallCrystal: 0 };
        const idd = not.m_iDungeonID + not.m_cDifficulty;
        if (isTutorialDungeon(idd) && u.unit?.dungeonClear.has(idd)) {
          not = { ...not, m_vecDungeonUnitInfo: not.m_vecDungeonUnitInfo.map(x => x.m_UnitUID !== u.charUid ? x : {
            ...x, m_nED: 0, m_nEXP: 0, m_nClearBonusEXP: 0, m_nRankBonusEXP: 0, m_nPartyBonusEXP: 0, m_nMvpBonusEXP: 0, m_nGameBangBonusEXP: 0,
            m_nPremiumBonusEXP: 0, m_nEventEXP: 0, m_nChannelBonusEXP: 0,
          }) };
        }
        u.send(EV.EGS_END_GAME_DUNGEON_RESULT_DATA_NOT, not);
        // Handler_OnDungeonClear (GSUserDungeon.cpp L417): won dungeon rooms only
        const mine = not.m_vecDungeonUnitInfo.find(x => x.m_UnitUID === u.charUid);
        if (not.m_bIsWin && mine && u.unit && roomTypeOfUid(u.roomUid) === RT.DUNGEON) {
          u.unit.quests.dungeonClear(this.questHost(u), { idAndDif: idd, mode: not.m_cDungeonMode, rank: mine.m_cTotalRank, sec: not.m_nSec, damaged: mine.m_nDamaged });
        }
      },
      updateDungeonUnitInfo: info => this.onUpdateDungeonUnitInfo(u, info),
      // ERM_RESULT_ALL_UNIT_SUCCESS_NOT (L2771): ERM_NEXT_RETURN_TO_FIELD_NOT, then EGS_RESULT_ALL_UNIT_SUCCESS_NOT
      resultAllUnitSuccess: not => {
        this.rooms.get(not.m_kReturnToFieldInfo.m_iRoomUID)?.nextReturnToField(u.charUid);
        u.send(EV.EGS_RESULT_ALL_UNIT_SUCCESS_NOT, not);
      },
      returnedToField: () => this.afterRoomLeft(u),
      clearTempInventory: () => { if (u.state === GS.ROOM) this.clearTempInventory(u); },
    };
  }

  /** KGSUser::SendUpdateBuffInfo (RT_DUNGEON): ERM_UPDATE_BUFF_INFO_IN_ROOM_NOT{UnitUID, buffs (none in v1), game stat} */
  private sendUpdateBuffInfo(u: GSUser) {
    if (u.roomUid === 0n || !u.unit || roomTypeOfUid(u.roomUid) !== RT.DUNGEON) return;
    this.rooms.get(u.roomUid)?.updateBuffInfoInRoom(u.charUid, [], this.gameStat(u.unit));
  }

  /** GSUserRoomCommon L210 EGS_CREATE_TUTORIAL_ROOM_REQ → Center ERM_OPEN_DUNGEON_ROOM_REQ → GS ERM_OPEN_ROOM_ACK */
  private onCreateTutorialRoom(u: GSUser, req: KEGS_CREATE_TUTORIAL_ROOM_REQ) {
    if (!u.verifyRepeat(EV.EGS_CREATE_TUTORIAL_ROOM_REQ, EV.EGS_CREATE_TUTORIAL_ROOM_ACK, GS.SERVER_SELECT, GS.FIELD_MAP)) return;
    const ack = (a: Partial<KEGS_CREATE_TUTORIAL_ROOM_ACK>) => u.send(EV.EGS_CREATE_TUTORIAL_ROOM_ACK, make<KEGS_CREATE_TUTORIAL_ROOM_ACK>('KEGS_CREATE_TUTORIAL_ROOM_ACK', { m_RoomInfo: defaultRoomInfo(), ...a }));
    const ri = req.m_RoomInfo;
    ri.m_uiRoomListID = 0; // GetRoomListID(): not in a PvP room list
    // guest account above the level limit → ERR_GUEST_USER_02: the TS server has no guest accounts
    if (!isSinglePlayDungeon(ri.m_iDungeonID)) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    if (ri.m_RoomType !== RT.DUNGEON) return ack({ m_iOK: ERR.ERR_ROOM_00 });
    const unit = u.unit;
    // U1: without a selected unit the original would open a room for UnitUID 0 (S_SERVER_SELECT has no unit in the TS server)
    if (!unit || u.charUid === 0n) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    u.dungeonGame = { id: ri.m_iDungeonID, difficulty: ri.m_DifficultyLevel, mode: ri.m_cDungeonMode };
    if (u.state === GS.SERVER_SELECT) u.state = GS.FIELD_MAP; // I_TO_FIELD_MAP before SendToCnRoom
    const room = this.rooms.createDungeonRoom();
    const r = room.open(ri, this.roomUserInfo(u, unit), this.roomLink(u));
    if (r.iOK !== ERR.NET_OK) {
      this.rooms.rooms.delete(room.uid);
      u.s.log.warn(`open tutorial room ${ri.m_iDungeonID} failed: ${r.iOK}`);
      return ack({ m_iOK: r.iOK });
    }
    // ERM_OPEN_ROOM_ACK (S_FIELD_MAP): SetRoomUID, I_TO_ROOM, SendLeaveField(01); no party / guild in v1
    u.roomUid = room.uid;
    u.state = GS.ROOM;
    this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT);
    ack({ m_iOK: ERR.NET_OK, m_RoomInfo: room.roomInfo(), m_vecSlot: room.slotInfo(), m_wstrCNIP: r.cnIP }); // ERM_OPEN_ROOM_ACK's observer slots are not copied
    u.s.log.info(`tutorial room ${room.uid} opened: dungeon ${ri.m_iDungeonID} unit ${unit.uid}`);
  }

  /**
   * VERIFY_STATE_REPEAT_FILTER(S_ROOM) + SendToCnRoom for the REQs that the GS forwards unchanged
   * (GSUserDungeon L52–200). RoomUID 0 → SendToCnRoom only logs (no ACK); a vanished room → ERR_ROOM_09 (U1).
   */
  private onRoomForward(u: GSUser, reqId: number, ackId: number, fn: (r: DungeonRoom) => void) {
    if (!u.verifyRepeat(reqId, ackId, GS.ROOM)) return;
    if (u.roomUid === 0n) { u.s.log.warn(`event ${reqId} without a room`); return; }
    const room = this.myRoom(u);
    if (!room) return u.sendAckOK(ackId, ERR.ERR_ROOM_09);
    fn(room);
  }

  /** GSUserRoomCommon L939: VERIFY_STATE_REPEAT_FILTER(S_ROOM); dungeon rooms force m_sWorldID 0 → ERM_GAME_START_REQ */
  private onGameStart(u: GSUser, _req: KEGS_STATE_CHANGE_GAME_START_REQ) {
    this.onRoomForward(u, EV.EGS_STATE_CHANGE_GAME_START_REQ, EV.EGS_STATE_CHANGE_GAME_START_ACK, r => r.gameStart(u.charUid));
  }

  /** EGS_GAME_LOADING_REQ: VERIFY_STATE(S_ROOM); ≥ 100 → m_iUnitLevel + SendUpdateBuffInfo; → ERM_GAME_LOADING_REQ */
  private onGameLoading(u: GSUser, req: KEGS_GAME_LOADING_REQ) {
    if (!u.verify(GS.ROOM)) return;
    if (u.roomUid === 0n) return;
    const room = this.myRoom(u);
    if (!room) return u.sendAckOK(EV.EGS_GAME_LOADING_ACK, ERR.ERR_ROOM_09);
    if (req.m_iLoadingProgress >= 100) {
      req.m_iUnitLevel = u.unit?.level ?? 0;
      this.sendUpdateBuffInfo(u);
    }
    room.gameLoading(u.charUid, req.m_iLoadingProgress);
  }

  /** GSUserDungeon L52: repeat filter, m_sPartyFever = 0 (no parties) */
  private onDungeonStageLoad(u: GSUser, req: KEGS_DUNGEON_STAGE_LOAD_REQ) {
    req.m_sPartyFever = 0;
    this.onRoomForward(u, EV.EGS_DUNGEON_STAGE_LOAD_REQ, EV.EGS_DUNGEON_STAGE_LOAD_ACK, r => r.stageLoad(u.charUid, req.m_iStageID));
  }

  /** EGS_NPC_UNIT_CREATE_REQ: VERIFY_STATE(S_ROOM) → ERM_NPC_UNIT_CREATE_REQ */
  private onNpcUnitCreate(u: GSUser, req: KEGS_NPC_UNIT_CREATE_REQ) {
    if (!u.verify(GS.ROOM)) return;
    if (u.roomUid === 0n) return;
    const room = this.myRoom(u);
    if (!room) return u.sendAckOK(EV.EGS_NPC_UNIT_CREATE_ACK, ERR.ERR_ROOM_09);
    room.npcUnitCreate(u.charUid, req.m_vecNPCUnitReq);
  }

  /** EGS_NPC_UNIT_DIE_REQ: m_nDieNPCUID −1 or no room → ignored */
  private onNpcUnitDie(u: GSUser, req: KEGS_NPC_UNIT_DIE_REQ) {
    if (!u.verify(GS.ROOM)) return;
    if (req.m_nDieNPCUID === -1 || u.roomUid === 0n) return;
    const room = this.myRoom(u);
    if (!room) return u.sendAckOK(EV.EGS_NPC_UNIT_DIE_ACK, ERR.ERR_ROOM_09);
    room.npcUnitDie(u.charUid, req);
  }

  /** GSUserRoomCommon L706 EGS_LEAVE_ROOM_REQ → ERM_LEAVE_ROOM_REQ → L756 ERM_LEAVE_ROOM_ACK */
  private onLeaveRoom(u: GSUser, req: KEGS_LEAVE_ROOM_REQ) {
    if (!u.verifyRepeat(EV.EGS_LEAVE_ROOM_REQ, EV.EGS_LEAVE_ROOM_ACK, GS.ROOM)) return;
    if (u.roomUid === 0n) { u.s.log.warn('EGS_LEAVE_ROOM_REQ without a room'); return; }
    const room = this.myRoom(u);
    const ack: KEGS_LEAVE_ROOM_ACK = room ? room.leave(u.charUid, req.m_iReason) : make<KEGS_LEAVE_ROOM_ACK>('KEGS_LEAVE_ROOM_ACK', { m_iOK: ERR.ERR_ROOM_09 });
    // RT_DUNGEON: NOT_LEAVE_ROOM_REASON_34 marks a bad-attitude user for the buff manager and becomes NET_OK
    if (ack.m_iReason === ERR.NOT_LEAVE_ROOM_REASON_34) ack.m_iReason = ERR.NET_OK;
    if (ack.m_iOK === ERR.NET_OK) this.afterRoomLeft(u);
    u.send(EV.EGS_LEAVE_ROOM_ACK, ack);
    if (ack.m_iOK === ERR.NET_OK) u.s.log.info(`left room (reason ${req.m_iReason})`);
    // ERM_LEAVE_ROOM_ACK: leaving a dungeon game (not WAIT / RETURN_TO_FIELD) also leaves the party (doc 16 §2.9)
    if (ack.m_iOK === ERR.NET_OK && !ack.m_bNotLeaveParty) this.sendLeaveParty(u, ERR.NOT_LEAVE_PARTY_REASON_02);
  }

  /** ERM_LEAVE_ROOM_ACK success: SetRoomUID(0), SetDungeonGameInfo(0,0,0), I_TO_FIELD_MAP (no trade / party in v1) */
  private afterRoomLeft(u: GSUser) {
    this.writeUnitInfoToDB(u);
    this.relay?.unbind(u.charUid);
    u.roomUid = 0n;
    u.dungeonGame = { id: 0, difficulty: 0, mode: 0 };
    if (u.state === GS.ROOM) u.state = GS.FIELD_MAP;
    // EPM_END_GAME_NOT (the party ignores it unless it comes from the host)
    if (u.partyUid !== 0n) this.parties.endGame(u.partyUid, u.charUid);
  }

  /**
   * Leaving the room without EGS_LEAVE_ROOM_ACK: OnDeselectUnit / disconnect / server select / field change from
   * S_ROOM (the original sends ERM_LEAVE_ROOM_REQ and its ACK handler does not reach the client in these states).
   */
  private leaveRoomSilently(u: GSUser, reason: number) {
    if (u.countdownRoomUid !== 0n) { // U14: leave the counting room
      this.rooms.get(u.countdownRoomUid)?.leave(u.charUid, reason);
      u.countdownRoomUid = 0n;
      u.dungeonGame = { id: 0, difficulty: 0, mode: 0 };
    }
    if (u.roomUid === 0n) return;
    if (this.isPvp(u)) this.myPvpRoom(u)?.leave(u.charUid, reason);
    else this.myRoom(u)?.leave(u.charUid, reason);
    this.afterRoomLeft(u);
  }

  // ---- milestone 6: PvP (doc 18; the Center room is pvproom.ts) --------------------------------------

  private isPvp(u: GSUser) { return u.roomUid !== 0n && roomTypeOfUid(u.roomUid) === RT.PVP; }

  /** the PvP room of a user (undefined if the Center room no longer has the unit) */
  private myPvpRoom(u: GSUser): PvpRoom | undefined {
    const r = this.isPvp(u) ? this.pvp.get(u.roomUid) : undefined;
    return r?.user(u.charUid) ? r : undefined;
  }

  /** VERIFY_STATE(S_ROOM) or VERIFY_STATE_REPEAT_FILTER(S_ROOM) + SendToCnRoom; a vanished room → ERR_ROOM_09 (U1) */
  private pvpForward(u: GSUser, reqId: number, ackId: number, repeat: boolean, fn: (r: PvpRoom) => void) {
    if (repeat ? !u.verifyRepeat(reqId, ackId, GS.ROOM) : !u.verify(GS.ROOM)) return;
    if (u.roomUid === 0n) { u.s.log.warn(`event ${reqId} without a room`); return; }
    const room = this.myPvpRoom(u);
    if (!room) return u.sendAckOK(ackId, ERR.ERR_ROOM_09);
    fn(room);
  }

  /** the room REQs PvP and dungeon rooms share: the PvP version for a user in a PvP room (true = handled) */
  private onPvpRoomEvent(u: GSUser, ev: KEvent): boolean {
    switch (ev.id) {
      case EV.EGS_STATE_CHANGE_GAME_START_REQ: {
        const req = decodeEvent<KEGS_STATE_CHANGE_GAME_START_REQ>(ev);
        this.pvpForward(u, ev.id, EV.EGS_STATE_CHANGE_GAME_START_ACK, true, r => r.gameStart(u.charUid, req.m_sWorldID));
        return true;
      }
      case EV.EGS_GAME_LOADING_REQ: {
        const req = decodeEvent<KEGS_GAME_LOADING_REQ>(ev);
        this.pvpForward(u, ev.id, EV.EGS_GAME_LOADING_ACK, false, r => r.gameLoading(u.charUid, req.m_iLoadingProgress));
        return true;
      }
      case EV.EGS_LEAVE_ROOM_REQ: this.onLeavePvpRoom(u, decodeEvent<KEGS_LEAVE_ROOM_REQ>(ev)); return true;
      case EV.EGS_USER_UNIT_DIE_REQ: {
        const req = decodeEvent<KEGS_USER_UNIT_DIE_REQ>(ev);
        this.pvpForward(u, ev.id, EV.EGS_USER_UNIT_DIE_ACK, false, r => r.userUnitDie(u.charUid, req));
        return true;
      }
      case EV.EGS_USER_UNIT_DIE_COMPLETE_REQ: this.pvpForward(u, ev.id, EV.EGS_USER_UNIT_DIE_COMPLETE_ACK, false, r => r.userUnitDieComplete(u.charUid)); return true;
      case EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ: {
        const req = decodeEvent<KEGS_MY_USER_UNIT_INFO_TO_SERVER_REQ>(ev);
        this.pvpForward(u, ev.id, EV.EGS_MY_USER_UNIT_INFO_TO_SERVER_ACK, true, r => r.myUserUnitInfo(u.charUid, this.roomUserInfo(u, u.unit!), req.m_kMyPlayResult.m_fHP));
        return true;
      }
      case EV.EGS_STATE_CHANGE_RESULT_REQ: this.pvpForward(u, ev.id, EV.EGS_STATE_CHANGE_RESULT_ACK, true, r => r.stateChangeResult(u.charUid)); return true;
      case EV.EGS_RESULT_SUCCESS_REQ: this.pvpForward(u, ev.id, EV.EGS_RESULT_SUCCESS_ACK, false, r => r.resultSuccess(u.charUid)); return true;
    }
    return false;
  }

  /** the KGSUser handlers of the ERM_* ACK/NOTs a PvP room sends to this user */
  private pvpLink(u: GSUser): PvpLink {
    return {
      send: (id, body) => u.send(id, body),
      gameStartNot: not => u.send(EV.EGS_STATE_CHANGE_GAME_START_NOT, { ...not, m_iSpirit: u.unit?.spirit ?? 0 }),
      // ERM_PLAY_START_NOT: RT_PVP → EGS_PLAY_START_NOT only (quest hooks: M6-12)
      playStartNot: not => { u.playStartAt = Date.now(); u.send(EV.EGS_PLAY_START_NOT, not); },
      loadingTimeOut: () => {
        this.relay?.unbind(u.charUid);
        u.roomUid = 0n;
        if (u.state === GS.ROOM) u.state = GS.FIELD_MAP;
        u.send(EV.EGS_GAME_LOADING_TIME_OUT_NOT);
      },
      // ERM_BAN_USER_NOT (GSUserRoomCommon L912): SetRoomUID(0), I_TO_FIELD_MAP, EGS_BAN_USER_NOT
      banned: () => {
        this.relay?.unbind(u.charUid);
        this.writeUnitInfoToDB(u);
        u.roomUid = 0n;
        if (u.state === GS.ROOM) u.state = GS.FIELD_MAP;
        u.send(EV.EGS_BAN_USER_NOT);
      },
      updatePvpUnitInfo: info => this.onUpdatePvpUnitInfo(u, info),
    };
  }

  /** GSUserPvp L31 EGS_OPEN_PVP_ROOM_LIST_REQ (S_FIELD_MAP): the lobby; success → leave the field and the party */
  private onOpenPvpRoomList(u: GSUser) {
    if (!u.verify(GS.FIELD_MAP) || !u.unit) return;
    const r = openPvpRoomList(u.unit.level, u.authLevel);
    if (r.iOK === ERR.NET_OK) u.roomListId = r.connectChannelId;
    u.send(EV.EGS_OPEN_PVP_ROOM_LIST_ACK, { m_iOK: r.iOK, m_iConnectChannelID: r.connectChannelId, m_vecChannel: r.channels } satisfies KEGS_OPEN_PVP_ROOM_LIST_ACK);
    if (r.iOK !== ERR.NET_OK) return;
    this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT); // the user stays in S_FIELD_MAP
    this.sendLeaveParty(u, ERR.NOT_LEAVE_PARTY_REASON_01);
  }

  /** GSUserPvp L71 EGS_CHANGE_PVP_ROOM_LIST_REQ (S_FIELD_MAP) */
  private onChangePvpRoomList(u: GSUser, target: number) {
    if (!u.verify(GS.FIELD_MAP)) return;
    const iOK = changePvpRoomList(u.roomListId, target);
    if (iOK === ERR.NET_OK) u.roomListId = target;
    u.send(EV.EGS_CHANGE_PVP_ROOM_LIST_ACK, { m_iOK: iOK });
  }

  /** GSUserRoomCommon L1320 EGS_ROOM_LIST_REQ (VERIFY_STATE_ACK S_FIELD_MAP) */
  private onRoomList(u: GSUser, req: KEGS_ROOM_LIST_REQ) {
    const ack = (a: Partial<KEGS_ROOM_LIST_ACK>) => u.send(EV.EGS_ROOM_LIST_ACK, make<KEGS_ROOM_LIST_ACK>('KEGS_ROOM_LIST_ACK', a));
    if (u.state !== GS.FIELD_MAP) { u.s.log.warn(`wrong state ${u.state} for EGS_ROOM_LIST_REQ`); return ack({ m_iOK: ERR.ERR_WRONG_STATE_00 }); }
    if (u.roomListId === PVP_OFFICIAL_LIST_ID) return ack({ m_iOK: ERR.ERR_UNKNOWN });
    if (u.roomListId > 0) {
      if (!roomListTemplet(u.roomListId)) return ack({ m_iOK: ERR.ERR_UNKNOWN });
      return u.send(EV.EGS_ROOM_LIST_ACK, roomInfoPage(this.pvp.listed(u.roomListId, req.m_cPVPGameType), req));
    }
    ack({ m_iOK: ERR.NET_OK });
  }

  /** GSUserRoomCommon L37 EGS_CREATE_ROOM_REQ → Center ERM_OPEN_PVP_ROOM_REQ → GS ERM_OPEN_ROOM_ACK */
  private onCreateRoom(u: GSUser, req: KEGS_CREATE_ROOM_REQ) {
    if (!u.verifyRepeat(EV.EGS_CREATE_ROOM_REQ, EV.EGS_CREATE_ROOM_ACK, GS.FIELD_MAP)) return;
    const ack = (a: Partial<KEGS_CREATE_ROOM_ACK>) => u.send(EV.EGS_CREATE_ROOM_ACK, make<KEGS_CREATE_ROOM_ACK>('KEGS_CREATE_ROOM_ACK', { m_RoomInfo: defaultRoomInfo(), ...a }));
    const ri = req.m_RoomInfo;
    ri.m_uiRoomListID = u.roomListId;
    if (isSinglePlayDungeon(ri.m_iDungeonID)) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    if (ri.m_RoomType === RT.DUNGEON) return ack({ m_iOK: ERR.ERR_ROOM_46 });
    if (ri.m_RoomType !== RT.PVP) return ack({ m_iOK: ERR.ERR_ROOM_00 });
    ri.m_iPVPChannelClass = roomListTemplet(u.roomListId)?.cls ?? PCC.NONE; // GetPVPChannelClass
    if (ri.m_iPVPChannelClass === PCC.NONE) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    if (ri.m_iPVPChannelClass !== PCC.PLAY) {
      if (!isValidWinKillNum(ri.m_PVPGameType, ri.m_WinKillNum)) return ack({ m_iOK: ERR.ERR_ROOM_47 });
      if (!isValidPvpPlayTime(ri.m_PVPGameType, Math.trunc(ri.m_fPlayTime))) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    }
    const unit = u.unit;
    if (!unit) return ack({ m_iOK: ERR.ERR_ROOM_30 });
    // observers (UAL_SUPERIOR and up) are not in v1 (M6-11): every observer request gets ERR_ROOM_35
    if (req.m_bObserver) return ack({ m_iOK: ERR.ERR_ROOM_35 });
    const room = this.pvp.create();
    const r = room.open(ri, this.roomUserInfo(u, unit), this.pvpLink(u));
    if (r.iOK !== ERR.NET_OK) {
      this.pvp.rooms.delete(room.uid);
      return ack({ m_iOK: r.iOK });
    }
    // ERM_OPEN_ROOM_ACK (S_FIELD_MAP): SetRoomUID, I_TO_ROOM, SendLeaveField(01)
    u.roomUid = room.uid;
    u.state = GS.ROOM;
    this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT);
    ack({ m_iOK: ERR.NET_OK, m_RoomInfo: room.roomInfo(), m_vecSlot: room.slotInfo(), m_vecObserverSlot: room.observerSlotInfo(), m_wstrCNIP: r.cnIP });
    u.s.log.info(`pvp room ${room.uid} opened: list ${ri.m_uiRoomListID} type ${ri.m_PVPGameType} unit ${unit.uid}`);
  }

  /** GSUserRoomCommon L387 EGS_JOIN_ROOM_REQ: the room must be in the user's room list */
  private onJoinRoom(u: GSUser, req: KEGS_JOIN_ROOM_REQ) {
    if (!u.verifyRepeat(EV.EGS_JOIN_ROOM_REQ, EV.EGS_JOIN_ROOM_ACK, GS.FIELD_MAP)) return;
    const room = this.pvp.get(req.m_iRoomUID);
    const listed = room && room.state !== RS.INIT && room.state !== RS.CLOSE ? room : undefined;
    if (!listed || listed.roomListId !== u.roomListId) return this.sendJoinAck(u, EV.EGS_JOIN_ROOM_ACK, ERR.ERR_ROOM_16);
    if (u.roomListId === PVP_OFFICIAL_LIST_ID) return this.sendJoinAck(u, EV.EGS_JOIN_ROOM_ACK, ERR.ERR_ROOM_53);
    // M6-11: observer joins (GM observer mode) are not in v1; m_bIsObserver is ignored
    this.joinPvpRoom(u, listed, req.m_wstrPassword, req.m_bInvitation, EV.EGS_JOIN_ROOM_ACK);
  }

  /** GSUserRoomCommon L562 EGS_QUICK_JOIN_REQ: KPVPList::GetWaitingRoomUID; ACK = KEGS_JOIN_ROOM_ACK */
  private onQuickJoin(u: GSUser, req: KEGS_QUICK_JOIN_REQ) {
    if (!u.verifyRepeat(EV.EGS_QUICK_JOIN_REQ, EV.EGS_QUICK_JOIN_ACK, GS.FIELD_MAP)) return;
    const room = roomListTemplet(u.roomListId)
      ? waitingRoom(this.pvp.listed(u.roomListId, req.m_iOption), req.m_iOption, req.m_bIsItemMode, () => this.rng.rand())
      : undefined;
    if (!room) return this.sendJoinAck(u, EV.EGS_QUICK_JOIN_ACK, ERR.ERR_ROOM_07);
    if (u.roomListId === PVP_OFFICIAL_LIST_ID) return this.sendJoinAck(u, EV.EGS_QUICK_JOIN_ACK, ERR.ERR_ROOM_53);
    this.joinPvpRoom(u, room, '', false, EV.EGS_QUICK_JOIN_ACK);
  }

  private sendJoinAck(u: GSUser, ackId: number, iOK: number) {
    u.send(ackId, make<KEGS_JOIN_ROOM_ACK>('KEGS_JOIN_ROOM_ACK', { m_iOK: iOK, m_RoomInfo: defaultRoomInfo() }));
  }

  /** ERM_JOIN_ROOM_REQ (Room.cpp L899) → GS ERM_JOIN_ROOM_ACK / ERM_QUICK_JOIN_ACK (L495) → ERM_JOIN_ROOM_NOT */
  private joinPvpRoom(u: GSUser, room: PvpRoom, password: string, invitation: boolean, ackId: number) {
    const unit = u.unit;
    if (!unit) return this.sendJoinAck(u, ackId, ERR.ERR_ROOM_30);
    const iOK = room.join(this.roomUserInfo(u, unit), this.pvpLink(u), password, invitation);
    if (iOK !== ERR.NET_OK) return this.sendJoinAck(u, ackId, iOK);
    u.roomUid = room.uid;
    u.state = GS.ROOM;
    this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT);
    u.send(ackId, make<KEGS_JOIN_ROOM_ACK>('KEGS_JOIN_ROOM_ACK', {
      m_iOK: ERR.NET_OK, m_RoomInfo: room.roomInfo(), m_vecSlot: room.slotInfo(), m_vecObserverSlot: room.observerSlotInfo(),
      m_wstrCNIP: u.authLevel >= UAL.GM ? this.cfg.server.publicIP : '', // m_cAuthLevel ≥ UAL_GM → the Center IP
    }));
    room.joinNot(u.charUid);
    u.s.log.info(`joined pvp room ${room.uid}`);
  }

  /** EGS_LEAVE_ROOM_REQ in a PvP room → ERM_LEAVE_ROOM_ACK (no party in the PvP lobby; the user returns to the lobby) */
  private onLeavePvpRoom(u: GSUser, req: KEGS_LEAVE_ROOM_REQ) {
    if (!u.verifyRepeat(EV.EGS_LEAVE_ROOM_REQ, EV.EGS_LEAVE_ROOM_ACK, GS.ROOM)) return;
    const room = this.myPvpRoom(u);
    const ack: KEGS_LEAVE_ROOM_ACK = room ? room.leave(u.charUid, req.m_iReason) : make<KEGS_LEAVE_ROOM_ACK>('KEGS_LEAVE_ROOM_ACK', { m_iOK: ERR.ERR_ROOM_09 });
    if (ack.m_iOK === ERR.NET_OK) this.afterRoomLeft(u);
    u.send(EV.EGS_LEAVE_ROOM_ACK, ack);
    if (ack.m_iOK === ERR.NET_OK) u.s.log.info(`left pvp room (reason ${req.m_iReason})`);
  }

  /** the KUserPvpManager values of a unit */
  private pvpState(unit: SelectedUnit): PvpState {
    const p = unit.pvp;
    return {
      officialMatch: p.officialMatch, rating: p.rating, maxRating: p.maxRating, rpoint: p.rpoint, apoint: unit.apoint, winBeforeMatch: p.winBeforeMatch,
      rankForServer: p.rankForServer, kFactor: p.kFactor, win: p.win, lose: p.lose,
    };
  }

  /**
   * ERM_UPDATE_PVP_UNIT_INFO_NOT (GSUserPvp.cpp L676): AddExp → UpdatePvpResult → CheckCharLevelUp → (not out of the
   * room) ERM_SET_UNIT_INFO_NOT → EGS_UPDATE_UNIT_INFO_NOT. The GUnitPVP row is written at once (doc 18 §5.4).
   */
  private onUpdatePvpUnitInfo(u: GSUser, info: UpdatePvpUnitInfo) {
    const unit = u.unit;
    if (!unit || !u.verify(GS.ROOM)) return;
    this.addExp(u, info.exp);
    const st = this.pvpState(unit);
    updatePvpResult(st, info);
    const p = unit.pvp;
    Object.assign(p, {
      officialMatch: st.officialMatch, rating: st.rating, maxRating: st.maxRating, rpoint: st.rpoint, winBeforeMatch: st.winBeforeMatch,
      rankForServer: st.rankForServer, kFactor: st.kFactor, win: st.win, lose: st.lose,
    });
    unit.apoint = st.apoint;
    unit.rank = pvpRankForClient(st.officialMatch, st.rankForServer);
    const i = unit.info;
    i.m_iOfficialMatchCnt = st.officialMatch; i.m_iRating = st.rating; i.m_iMaxRating = st.maxRating; i.m_iRPoint = st.rpoint; i.m_iAPoint = st.apoint;
    i.m_bIsWinBeforeMatch = st.winBeforeMatch; i.m_cRank = unit.rank; i.m_fKFactor = st.kFactor; i.m_iWin = st.win; i.m_iLose = st.lose;
    try {
      this.game.updatePvp(Number(unit.uid), {
        officialMatch: st.officialMatch, rating: st.rating, maxRating: st.maxRating, rpoint: st.rpoint, apoint: st.apoint, winBefore: st.winBeforeMatch,
        rank: st.rankForServer, win: st.win, lose: st.lose, kfactor: st.kFactor,
      });
    } catch (e) { u.s.log.error('updatePvp:', e); }
    this.checkCharLevelUp(u);
    if (!info.outRoom) this.myPvpRoom(u)?.setUnitInfo(u.charUid, this.roomUserInfo(u, unit)); // ERM_SET_UNIT_INFO_NOT
    this.sendUpdateUnitInfo(u);
    this.writeUnitInfoToDB(u);
  }

  // ---- milestone 2: normal dungeon solo play (doc 14) -------------------------------------------

  private templ = (id: number) => this.gd.items.get(id);

  /** KUserSpiritManager::CheckingSpirit (UserSpiritManager.cpp L55) */
  checkingSpirit(u: GSUser, idAndDif: number): boolean {
    if (idAndDif === 0) return false;
    if (isTutorialDungeon(idAndDif - idAndDif % 10) || isEventDungeon(idAndDif, id => this.gd.dungeon.isEventFlagged(id)) || this.gd.dungeon.dungeonType(idAndDif) === DT.HENIR) return true;
    return (u.unit?.spirit ?? 0) > 0;
  }

  /** KUserSpiritManager::DecreaseSpirit (L148) + CalculateDecreaseSpirit (L102); always "true" */
  private decreaseSpirit(u: GSUser, idAndDif: number, userCount: number, npcCount: number) {
    const unit = u.unit!;
    if (idAndDif === 0 || isTutorialDungeon(idAndDif - idAndDif % 10) || isEventDungeon(idAndDif, id => this.gd.dungeon.isEventFlagged(id))) return;
    if (this.gd.dungeon.dungeonType(idAndDif) === DT.HENIR || npcCount <= 0) return;
    let d = (42 - 2 * userCount) / npcCount;
    if (d > 0 && d < 1) d = 1; else if (d < 0 && d > -1) d = -1;
    unit.spirit -= Math.trunc(d);
    if (unit.spirit <= 0) { unit.spirit = 0; unit.spiritUpdated = true; }
    if (unit.spirit > this.gd.spiritMax) unit.spirit = this.gd.spiritMax;
  }

  /** KUserExp::AddExp (GSUserFunction.cpp L7977): negative rejected; at most the total EXP of the level limit */
  private addExp(u: GSUser, n: number) {
    const unit = u.unit;
    if (!unit || n < 0) return;
    unit.exp = Math.min(unit.exp + n, this.gd.requireTotalExp(this.gd.sysVal.limitsLevel));
  }

  /** GetUnitInfo: refresh the kept KUnitInfo */
  private unitInfo(u: GSUser): KUnitInfo {
    const unit = u.unit!;
    const i = unit.info;
    i.m_iED = unit.ed; i.m_ucLevel = unit.level; i.m_iEXP = unit.exp; i.m_kStat = { ...unit.stat };
    i.m_nNowBaseLevelEXP = this.gd.requireTotalExp(unit.level); i.m_nNextBaseLevelEXP = this.gd.requireTotalExp(unit.level + 1);
    i.m_iSpirit = unit.spirit; i.m_iSpiritMax = this.gd.spiritMax;
    i.m_mapDungeonClear = unit.dungeonClearInfo; i.m_mapDungeonPlay = unit.dungeonPlay;
    i.m_mapEquippedItem = unit.inventory.equippedMap();
    return i;
  }

  private sendUpdateUnitInfo(u: GSUser, gameEnd = false, obtained = new Map<number, number>()) {
    const not: KEGS_UPDATE_UNIT_INFO_NOT = { m_kUnitInfo: this.unitInfo(u), m_vecKInventorySlotInfo: [], m_mapItemObtained: obtained, m_bGameEnd: gameEnd };
    u.send(EV.EGS_UPDATE_UNIT_INFO_NOT, not);
  }

  /** KGSUser::CheckCharLevelUp (L4202; doc 14 §2.4 / M2-2) */
  private checkCharLevelUp(u: GSUser) {
    const unit = u.unit;
    if (!unit) return;
    const lv = this.gd.checkLevelUp(unit.level, unit.exp);
    if (lv <= unit.level) return;
    const st = this.gd.unitStat(unit.unitClass, lv);
    if (st.hp <= 0) { u.s.log.warn(`no stat for class ${unit.unitClass} level ${lv}`); return; }
    const old = this.gd.unitStat(unit.unitClass, unit.level);
    const s = unit.stat;
    // M2-2: DB bonus (stat − table of the old level) + table of the new level
    unit.stat = {
      m_iBaseHP: s.m_iBaseHP - old.hp + st.hp, m_iAtkPhysic: s.m_iAtkPhysic - old.atkP + st.atkP, m_iAtkMagic: s.m_iAtkMagic - old.atkM + st.atkM,
      m_iDefPhysic: s.m_iDefPhysic - old.defP + st.defP, m_iDefMagic: s.m_iDefMagic - old.defM + st.defM,
    };
    addSPointEveryPage(unit.skill, this.gd.initSkillPoint(lv) - this.gd.initSkillPoint(unit.level)); // AddSPointEveryPage
    this.refreshSkill(unit);
    u.s.log.info(`level up ${unit.level} → ${lv}`);
    unit.level = lv;
    this.sendUpdateUnitInfo(u);
    const room = this.myRoom(u);
    if (room) room.charLevelUp(this.roomUserInfo(u, unit), { ...unit.stat });
    else u.send(EV.EGS_CHAR_LEVEL_UP_NOT, make<KEGS_CHAR_LEVEL_UP_NOT>('KEGS_CHAR_LEVEL_UP_NOT', { m_iUnitUID: unit.uid, m_ucLevel: lv, m_kBaseStat: { ...unit.stat } }));
    this.updatePartyUserInfo(u, false);
    this.writeUnitInfoToDB(u);
  }

  /** WriteUnitInfoToDB: EXP / ED change values, level, spirit, changed item endurance / quantity */
  writeUnitInfoToDB(u: GSUser) {
    const unit = u.unit;
    if (!unit) return;
    const sv = unit.saved;
    try {
      if (unit.exp !== sv.exp || unit.ed !== sv.ed || unit.level !== sv.level || unit.spirit !== sv.spirit) {
        this.game.P_GUnit_UPD_UI(Number(unit.uid), { expDelta: unit.exp - sv.exp, edDelta: unit.ed - sv.ed, level: unit.level, spirit: unit.spirit, spiritUpdated: unit.spiritUpdated });
        unit.saved = { exp: unit.exp, ed: unit.ed, level: unit.level, spirit: unit.spirit };
      }
      if (u.dirtyItems.size > 0) {
        const rows: { uid: bigint; quantity: number; endurance: number }[] = [];
        for (const uid of u.dirtyItems) {
          const it = unit.inventory.items.get(uid);
          if (it) rows.push({ uid, quantity: it.m_kItemInfo.m_iQuantity, endurance: it.m_kItemInfo.m_sEndurance });
        }
        this.game.updateItemStates(Number(unit.uid), rows);
        u.dirtyItems.clear();
      }
    } catch (e) { u.s.log.error('WriteUnitInfoToDB:', e); }
  }

  /** ERM_NPC_UNIT_DIE_NOT (GSUserRoomCommon.cpp L1568; doc 14 §2.4) */
  private onNpcDieNot(u: GSUser, n: RoomNpcDieNot) {
    if (!u.verify(GS.ROOM)) return;
    // Handler_ERM_NPC_UNIT_DIE_NOT (GSUserRoomCommon L1600): hunt sub quests, before the drop / EXP handling
    u.unit?.quests.npcUnitDie(this.questHost(u), n.dungeonIdAndDif, n.dungeonMode, n.not.m_iNPCID);
    if (n.noDrop) return u.send(EV.EGS_NPC_UNIT_DIE_NOT, n.not);
    const mine = n.not.m_EXPList.get(u.charUid);
    u.send(EV.EGS_NPC_UNIT_DIE_NOT, n.not);
    if (mine) {
      this.addExp(u, mine.m_iEXP + mine.m_iPartyEXP + mine.m_iSocketOptEXP);
      this.checkCharLevelUp(u);
    }
    const unit = u.unit;
    if (!unit) return;
    if (n.subStageExpNpcNum > 0 && n.decreaseEndurance) {
      // KInventory::DecreaseEquippedItemEnduranceInDungeon (doc 14 §5.4)
      const r = unit.inventory.decreaseEquippedEndurance(this.templ, t => {
        const max = t.enduranceDamageMax, min = t.enduranceDamageMin;
        if (max < 0 || min < 0 || max < min) return null;
        let d = this.rng.rand() % (max - min + 1) + min;
        if (n.subStageExpNpcNum > 0) d = Math.trunc(d / n.subStageExpNpcNum);
        if (n.userCount > 0) d = Math.trunc(d / n.userCount);
        return Math.max(1, d);
      });
      if (r.updates.length > 0) {
        for (const x of r.updates) u.dirtyItems.add(x.m_iItemUID);
        u.send(EV.EGS_DECREASE_ENDURANCE_NOT, { m_vecEnduranceUpdate: r.updates });
        if (r.zero.length > 0) this.myRoom(u)?.zeroEnduranceItem(this.roomUserInfo(u, unit), r.zero);
      }
    }
    if (n.decreaseEndurance) {
      this.decreaseSpirit(u, n.dungeonIdAndDif, n.userCount, n.subStageExpNpcNum);
      u.send(EV.EGS_DECREASE_SPIRIT_NOT, { m_iSpirit: unit.spirit, m_iHonorPoint: 0 });
    }
  }

  /**
   * PrepareInsert + DBE_INSERT_ITEM + InsertItem. Returns undefined when nothing could be placed, else the changed
   * slots (stacked + new) and the received item ids.
   */
  private insertRewards(u: GSUser, reward: Map<number, KItemInfo>): { slots: KInventoryItemInfo[]; ids: number[] } | undefined {
    const unit = u.unit!;
    const inv = unit.inventory;
    const p = inv.prepareInsert(reward, this.templ);
    if (p.received.size === 0) return undefined;
    const slots = [...p.updated];
    for (const it of p.updated) u.dirtyItems.add(it.m_iItemUID);
    for (const info of p.newItems) {
      const cat = suitableCategory(this.templ(info.m_iItemID));
      const slot = inv.slotsOf(cat).indexOf(0n);
      if (slot < 0) continue;
      const uid = this.game.insertItem(Number(unit.uid), {
        itemId: info.m_iItemID, usage: info.m_cUsageType, quantity: info.m_iQuantity, endurance: info.m_sEndurance, period: info.m_sPeriod,
        enchant: info.m_cEnchantLevel, seal: info.m_ucSealData, category: cat, slotId: slot,
      });
      const placed = inv.insertItem(uid, info, this.templ);
      if (placed) slots.push(placed);
      else u.s.log.error(`InsertItem failed for item ${info.m_iItemID} (uid ${uid})`);
    }
    this.writeUnitInfoToDB(u);
    return { slots, ids: [...p.received.keys()] };
  }

  /** ERM_GET_ITEM_INSERT_TO_INVENTORY_NOT (GSUserRoomCommon.cpp L2134 → EGB_TIME_ENCHANT_EVENT_DROP_NOT L3573) */
  private onInsertDropItem(u: GSUser, itemId: number) {
    const unit = u.unit;
    const t = this.templ(itemId);
    if (!unit || !t) return;
    // RandomEnchant: non-fashion weapon / armour on hand, body, leg, hand, foot
    const enchant = !t.fashion && (t.type === IT.WEAPON || t.type === IT.DEFENCE) && [2, 8, 9, 10, 11].includes(t.eqipPosition) ? this.gd.drops.drawRandomEnchant(this.rng) : 0;
    // ItemSealProcess: period 0, MaxSealCount > 0, ELITE / UNIQUE, weapon / armour / accessory → SealData 100
    const seal = t.maxSealCount > 0 && (t.grade === IG.ELITE || t.grade === IG.UNIQUE) && (t.type === IT.WEAPON || t.type === IT.DEFENCE || t.type === IT.ACCESSORY) ? 100 : 0;
    const info = newItemInfo({ m_iItemID: itemId, m_cUsageType: t.periodType, m_iQuantity: 1, m_sEndurance: t.periodType === PT.ENDURANCE ? t.endurance : 0, m_cEnchantLevel: enchant, m_ucSealData: seal });
    const r = this.insertRewards(u, new Map([[itemId, info]]));
    if (!r) { this.addTempInventoryItem(u, itemId, seal, enchant); return; }
    this.myRoom(u)?.getItemComplete(u.charUid, r.ids);
    u.send(EV.EGS_GET_ITEM_REALTIME_NOT, { m_vecKInventorySlotInfo: r.slots });
  }

  /** KGSUser::AddTempInventoryItem (GSUserFunction.cpp L10748; doc 14 §5.7) */
  private addTempInventoryItem(u: GSUser, itemId: number, seal: number, enchant: number) {
    const t = this.templ(itemId);
    if (!t) return;
    let it: KTempInventoryItemInfo | undefined;
    if (t.periodType === PT.QUANTITY) it = [...u.tempInv.items.values()].find(x => x.m_iItemID === itemId && x.m_iQuantity < t.quantity);
    if (it) it.m_iQuantity++;
    else {
      it = { m_iTempItemUID: u.tempInv.seq++, m_iItemID: itemId, m_iQuantity: 1, m_ucSealData: t.periodType === PT.QUANTITY ? 0 : seal, m_cEnchantLevel: enchant };
      u.tempInv.items.set(it.m_iTempItemUID, it);
    }
    u.send(EV.EGS_GET_ITEM_TEMP_INVENTORY_NOT, { m_kTempInvenItem: { ...it } });
  }

  /** ClearTempInventory: only when not empty, then EGS_CLEAR_TEMP_INVENTORY_NOT */
  private clearTempInventory(u: GSUser) {
    if (u.tempInv.items.size === 0) return;
    u.tempInv.items.clear();
    u.send(EV.EGS_CLEAR_TEMP_INVENTORY_NOT);
  }

  /** EGS_GET_TEMP_ITEM_REQ (GSUserRoomCommon.cpp L2256) */
  private onGetTempItem(u: GSUser, req: KEGS_GET_TEMP_ITEM_REQ) {
    if (!u.verifyRepeat(EV.EGS_GET_TEMP_ITEM_REQ, EV.EGS_GET_TEMP_ITEM_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const ack = (a: Partial<KEGS_GET_TEMP_ITEM_ACK>) => u.send(EV.EGS_GET_TEMP_ITEM_ACK, { m_iOK: ERR.NET_OK, m_iItemID: 0, m_iTempItemUID: req.m_iTempItemUID, m_vecInventorySlotInfo: [], ...a });
    const it = u.tempInv.items.get(req.m_iTempItemUID);
    const t = it ? this.templ(it.m_iItemID) : undefined;
    if (!u.unit || !it || !t) return ack({ m_iOK: ERR.ERR_ITEM_11 });
    const info = newItemInfo({
      m_iItemID: it.m_iItemID, m_cUsageType: t.periodType, m_iQuantity: it.m_iQuantity, m_sEndurance: t.periodType === PT.ENDURANCE ? t.endurance : 0,
      m_ucSealData: t.periodType === PT.QUANTITY ? 0 : it.m_ucSealData, m_cEnchantLevel: it.m_cEnchantLevel,
    });
    const r = this.insertRewards(u, new Map([[it.m_iItemID, info]]));
    if (!r) return ack({ m_iOK: ERR.ERR_ITEM_12 });
    u.tempInv.items.delete(req.m_iTempItemUID);
    this.myRoom(u)?.getItemComplete(u.charUid, r.ids);
    ack({ m_iItemID: it.m_iItemID, m_vecInventorySlotInfo: r.slots });
  }

  /** ERM_UPDATE_DUNGEON_UNIT_INFO_NOT (GSUserDungeon.cpp L466; doc 14 §4.3 / §7.4) */
  private onUpdateDungeonUnitInfo(u: GSUser, info: UpdateDungeonUnitInfo) {
    const unit = u.unit;
    if (!unit) return;
    const id = info.dungeonIdAndDif;
    let { exp, ed } = info;
    if (isTutorialDungeon(id) && unit.dungeonClear.has(id)) { exp = 0; ed = 0; }
    unit.ed = Math.max(0, unit.ed + ed); // M2-7
    this.addExp(u, exp);
    this.checkCharLevelUp(u);
    const play = unit.dungeonPlay.get(id) ?? { m_iDungeonID: id, m_iPlayTimes: 0, m_iClearTimes: 0, m_bNew: true };
    if (info.clear) play.m_iClearTimes++;
    unit.dungeonPlay.set(id, play);
    try { this.game.setDungeonPlay(Number(unit.uid), id, play.m_iPlayTimes, play.m_iClearTimes); } catch (e) { u.s.log.error('setDungeonPlay:', e); }
    if (info.clear) this.registerDungeonClear(u, id, info.maxScore, info.maxTotalRank);
    if (info.leaveEnduranceDamage > 0) {
      const r = unit.inventory.decreaseEquippedEndurance(this.templ, () => info.leaveEnduranceDamage);
      if (r.updates.length > 0) {
        for (const x of r.updates) u.dirtyItems.add(x.m_iItemUID);
        u.send(EV.EGS_DECREASE_ENDURANCE_NOT, { m_vecEnduranceUpdate: r.updates });
      }
    }
    this.sendUpdateUnitInfo(u, true, info.getItems);
    this.writeUnitInfoToDB(u);
  }

  /** m_mapDungeonClear update (doc 14 §4.3 step 4, M2-6) */
  private registerDungeonClear(u: GSUser, id: number, score: number, rank: number) {
    const unit = u.unit!;
    const map = unit.dungeonClearInfo;
    const now = nowSec();
    const put = (d: number) => {
      map.set(d, { m_iDungeonID: d, m_iMaxScore: score, m_cMaxTotalRank: rank, m_wstrClearTime: fmtLocal(now), m_bNew: true });
      unit.dungeonClear.add(d);
      try { this.game.setDungeonClear(Number(unit.uid), d, score, rank, now); } catch (e) { u.s.log.error('setDungeonClear:', e); }
    };
    const cur = map.get(id);
    if (cur) {
      if (score <= cur.m_iMaxScore && rank <= cur.m_cMaxTotalRank) return;
      cur.m_iMaxScore = Math.max(cur.m_iMaxScore, score);
      cur.m_cMaxTotalRank = Math.max(cur.m_cMaxTotalRank, rank);
      try { this.game.setDungeonClear(Number(unit.uid), id, cur.m_iMaxScore, cur.m_cMaxTotalRank, now); } catch (e) { u.s.log.error('setDungeonClear:', e); }
      return;
    }
    if (isTutorialDungeon(id)) return put(id);
    const baseId = id - id % 10;
    const req = this.gd.dungeon.requireDungeonID(baseId);
    if (req > 0 && !unit.dungeonClear.has(req)) return;
    // EXPERT → HARD → NORMAL (switch fall-through), only the missing ones
    for (let d = id % 10; d >= 0; d--) if (!map.has(baseId + d)) put(baseId + d);
  }

  /** CheckForDungeonGameStart (GSUserFunction.cpp L6219; doc 14 §1.3, §7.5) — the parts that exist in v1 */
  private checkForDungeonGameStart(u: GSUser, mode: number, id: number, dif: number): number {
    const idd = id + dif;
    if (!this.checkingSpirit(u, idd)) return ERR.ERR_ROOM_27;
    const di = this.gd.dungeon.data.get(idd);
    if (di?.switchingWithEventInfo) return ERR.ERR_PARTY_22; // IsEnableDungeon: no running events in v1
    // CheckRequiredItemToEnterDungeonRoom
    const popup = (item: number, qty: number) => {
      u.send(EV.EGS_ERROR_POPUP_NOT, { m_iOK: ERR.ERR_DUNGEON_REQUIRE_ITEM_00, m_iErrorData1: item, m_iErrorData2: qty, m_bPartyMember: false });
      return ERR.ERR_DUNGEON_REQUIRE_ITEM_00;
    };
    if (idd <= 0 || mode < DM.INVALID || mode > DM.SECRET_HELL) return popup(0, 0);
    if (di && di.requireItemID > 0) {
      const qty = di.requireItemCount > 0 ? di.requireItemCount : 1;
      if ((u.unit?.inventory.countItem(di.requireItemID) ?? 0) < qty) return popup(di.requireItemID, qty);
      u.requiredItem = { id: di.requireItemID, qty: di.requireItemCount };
    }
    return ERR.NET_OK;
  }

  /** EGS_QUICK_START_DUNGEON_GAME_REQ (GSUserNewParty.cpp L930; doc 14 §1) */
  private onQuickStartDungeon(u: GSUser, req: KEGS_QUICK_START_DUNGEON_GAME_REQ) {
    if (!u.verifyRepeat(EV.EGS_QUICK_START_DUNGEON_GAME_REQ, EV.EGS_QUICK_START_DUNGEON_GAME_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    const ack = (iOK: number, fail = true) => u.send(EV.EGS_QUICK_START_DUNGEON_GAME_ACK, make<KEGS_QUICK_START_DUNGEON_GAME_ACK>('KEGS_QUICK_START_DUNGEON_GAME_ACK', {
      m_iOK: iOK, m_iFailUnitUID: fail ? u.charUid : 0n, m_wstrFailUserNickName: fail ? (unit?.nick ?? '') : '',
    }));
    if (!unit) return ack(ERR.ERR_ROOM_30);
    u.requiredItem = { id: 0, qty: 0 };
    if (u.partyUid !== 0n) return this.partyQuickStart(u, req, iOK => ack(iOK));
    const iOK = this.checkForDungeonGameStart(u, req.m_cDungeonMode, req.m_iDungeonID, req.m_DifficultyLevel);
    if (iOK !== ERR.NET_OK) return ack(iOK);
    if (u.roomUid !== 0n || u.countdownRoomUid !== 0n) return ack(ERR.ERR_BATTLEFIELD_08); // only from the village in v1
    // DungeonGameStart_SingleOpenDungeonRoom (L1256)
    const idd = req.m_iDungeonID + req.m_DifficultyLevel;
    const limit = this.gd.dungeon.playTimeLimit(idd);
    const ri = make<KRoomInfo>('KRoomInfo', {
      ...defaultRoomInfo(), m_RoomType: RT.DUNGEON, m_uiRoomListID: 0, m_RoomName: '혼자 하는 던전', m_bPublic: false, m_cDungeonMode: req.m_cDungeonMode,
      m_iDungeonID: req.m_iDungeonID, m_DifficultyLevel: req.m_DifficultyLevel, m_cGetItemType: req.m_cGetItemType,
      m_fPlayTime: limit > 0 ? limit : DUNGEON_DEFAULT_LIMIT_PLAY_TIME, m_bStartedByAutoParty: false,
    });
    u.dungeonGame = { id: req.m_iDungeonID, difficulty: req.m_DifficultyLevel, mode: req.m_cDungeonMode };
    const room = this.rooms.createDungeonRoom();
    const r = room.singleOpen(ri, this.roomUserInfo(u, unit), this.roomLink(u), unit.exp, unit.ed);
    if (r !== ERR.NET_OK) {
      this.rooms.rooms.delete(room.uid);
      u.dungeonGame = { id: 0, difficulty: 0, mode: 0 };
      return ack(r, false);
    }
    u.countdownRoomUid = room.uid; // U14
    ack(ERR.NET_OK, false);
    u.s.log.info(`single dungeon room ${room.uid} opened: dungeon ${idd} unit ${unit.uid}`);
  }

  /** ERM_PARTY_OPEN_DUNGEON_ROOM_NOT (GSUserNewParty.cpp L1193) */
  private onPartyOpenDungeonRoom(u: GSUser, not: KEGS_PARTY_GAME_START_NOT) {
    u.countdownRoomUid = 0n;
    if (!u.verify(GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit!;
    u.roomUid = not.m_RoomInfo.m_RoomUID;
    u.dungeonGame = { id: not.m_RoomInfo.m_iDungeonID, difficulty: not.m_RoomInfo.m_DifficultyLevel, mode: not.m_RoomInfo.m_cDungeonMode };
    if (u.state === GS.FIELD_MAP) { u.state = GS.ROOM; this.leaveField(u, LEAVE_FIELD_REASON.LEAVE_NOT); }
    const idd = u.dungeonGame.id + u.dungeonGame.difficulty;
    const play = unit.dungeonPlay.get(idd) ?? { m_iDungeonID: idd, m_iPlayTimes: 0, m_iClearTimes: 0, m_bNew: true };
    play.m_iPlayTimes++;
    unit.dungeonPlay.set(idd, play);
    try { this.game.setDungeonPlay(Number(unit.uid), idd, play.m_iPlayTimes, play.m_iClearTimes); } catch (e) { u.s.log.error('setDungeonPlay:', e); }
    // DeleteRequiredItemToEnterDungeonRoom
    const inv: KInventoryItemInfo[] = [];
    if (u.requiredItem.id > 0) {
      const qty = u.requiredItem.qty;
      if (qty <= 0) {
        if (unit.inventory.countItem(u.requiredItem.id) <= 0) u.s.log.warn(`required item ${u.requiredItem.id} missing (reserve kick)`);
      } else {
        const r = unit.inventory.deleteItemQuantity(u.requiredItem.id, qty);
        if (!r) u.s.log.warn(`required item ${u.requiredItem.id} ×${qty} missing (reserve kick)`);
        else {
          try { this.game.deleteOrUpdateQuantity(Number(unit.uid), r.map(x => ({ uid: x.uid, quantity: x.quantity }))); } catch (e) { u.s.log.error('delete required item:', e); }
          inv.push(...r.map(x => x.info));
        }
      }
      u.requiredItem = { id: 0, qty: 0 };
    }
    u.send(EV.EGS_PARTY_GAME_START_NOT, { ...not, m_vecInventorySlotInfo: inv });
    this.clearTempInventory(u);
    this.updatePartyUserInfo(u, false);
  }

  // ---- milestone 4: party (doc 16; GSUserNewParty.cpp + the EPM_* handlers of the GS) ---------------

  /** the GS user of a selected unit (the Center reaches users by UnitUID) */
  private userByUnit(unitUid: bigint): GSUser | undefined {
    for (const u of this.users) if (u.unit && u.charUid === unitUid) return u;
    return undefined;
  }

  /** KGSUser::GetPartyUserInfo (doc 16 §2.2) */
  partyUserInfo(u: GSUser): KPartyUserInfo {
    const unit = u.unit!;
    const inRoom = u.roomUid !== 0n || u.countdownRoomUid !== 0n;
    return make<KPartyUserInfo>('KPartyUserInfo', {
      m_iGSUID: BigInt(this.gcfg.serverUID), m_iChannelID: this.gcfg.channelID, m_iFieldUID: u.fieldUid, m_iUnitUID: unit.uid,
      m_cUnitClass: unit.unitClass, m_wstrNickName: unit.nick, m_ucLevel: unit.level, m_bIsGuestUser: false,
      m_cState: inRoom ? PUS.DUNGEON_PLAY : PUS.FIELD_MAP, m_iStateCode: inRoom ? u.dungeonGame.id + u.dungeonGame.difficulty : u.mapId,
      m_cRank: unit.rank, m_iOfficialMatchCnt: unit.pvp.officialMatch, m_iRating: unit.pvp.rating,
      m_wstrIP: u.p2p.ip, m_usPort: u.p2p.port, m_wstrInternalIP: u.p2p.internalIP, m_usInternalPort: u.p2p.internalPort,
    });
  }

  /** EPM_UPDATE_PARTY_USER_INFO_NOT (field join with bChangeField, level up, dungeon entry) */
  private updatePartyUserInfo(u: GSUser, changeField: boolean) {
    if (u.partyUid === 0n || !u.unit) return;
    const i = this.partyUserInfo(u);
    this.parties.updateUserInfo(u.partyUid, { unitUid: i.m_iUnitUID, unitClass: i.m_cUnitClass, level: i.m_ucLevel, state: i.m_cState, stateCode: i.m_iStateCode }, changeField);
  }

  /** KGSUser::SendLeaveParty: EPM_LEAVE_PARTY_REQ for the party or the candidate party */
  private sendLeaveParty(u: GSUser, reason: number) {
    const pid = u.partyUid !== 0n ? u.partyUid : u.candidatePartyUid;
    if (pid !== 0n) this.parties.leave(pid, u.charUid, reason);
  }

  /** EPM_SEND_UPDATE_PARTY_MEMBER_LIST_NOT → ERM_UPDATE_PARTY_NOT to the field (KField::SetParty) */
  private setFieldParty(u: GSUser, members: bigint[]) {
    u.partyMembers = members;
    if (u.fieldUid > 0n) this.fields.byUid.get(u.fieldUid)?.setParty(u.charUid, u.partyUid, members);
  }

  private clearParty(u: GSUser) {
    u.partyUid = 0n;
    u.candidatePartyUid = 0n;
    this.setFieldParty(u, []);
  }

  /** users whose EPM_LEAVE_PARTY_REQ came from EGS_LEAVE_PARTY_REQ (the ACK then also leaves a dungeon room) */
  private readonly clientPartyLeave = new Set<GSUser>();

  /** the GS handlers of the EPM_* the Center party sends (doc 16 §2.1) */
  private partyGS(): PartyGS {
    const user = (uid: bigint) => this.userByUnit(uid);
    return {
      send: (uid, id, body) => user(uid)?.send(id, body),
      inviteNot: (uid, partyUid, body) => {
        const u = user(uid);
        if (!u) return;
        u.candidatePartyUid = partyUid;
        u.send(EV.EGS_INVITE_PARTY_NOT, body);
      },
      leaveCandidate: uid => { const u = user(uid); if (u) u.candidatePartyUid = 0n; },
      createdByInvite: (hostUid, partyUid, receiverUid) => {
        const u = user(hostUid);
        if (!u) return;
        u.partyUid = partyUid;
        u.send(EV.EGS_INVITE_PARTY_ACK, { m_iOK: ERR.NET_OK, m_iReceiverUID: receiverUid, m_wstrUDPRelayIP: this.parties.relay.ip, m_usUDPRelayPort: this.parties.relay.port });
      },
      joinNot: (uid, not) => {
        const u = user(uid);
        if (!u) return;
        const pid = not.m_vecPartyInfo[0]?.m_iPartyUID ?? 0n;
        if (not.m_iOK === ERR.NET_OK && pid !== 0n) {
          if (u.partyUid !== 0n && u.partyUid !== pid) { this.parties.leave(pid, uid, ERR.NOT_LEAVE_PARTY_REASON_05); return; } // already in another party
          u.candidatePartyUid = 0n;
          u.partyUid = pid;
        } else if (not.m_iOK !== ERR.NET_OK) u.candidatePartyUid = 0n;
        u.send(EV.EGS_JOIN_PARTY_NOT, not);
      },
      leaveNot: (uid, not) => {
        const u = user(uid);
        if (!u || not.m_iPartyUID !== u.partyUid) return; // a different party (e.g. NOT_LEAVE_PARTY_REASON_05 / banned)
        u.send(EV.EGS_LEAVE_PARTY_NOT, not);
      },
      leaveAck: (uid, a) => {
        const u = user(uid);
        if (!u) return;
        const fromClient = this.clientPartyLeave.has(u);
        if (a.iOK === ERR.NET_OK || a.iOK === ERR.ERR_PARTY_01) this.clearParty(u);
        u.send(EV.EGS_LEAVE_PARTY_ACK, { m_iOK: a.iOK });
        // in a dungeon room: SendLeaveRoom( NOT_LEAVE_ROOM_REASON_00 ) → back to the field
        if (fromClient && a.iOK === ERR.NET_OK && u.state === GS.ROOM && roomTypeOfUid(u.roomUid) === RT.DUNGEON) {
          const room = this.myRoom(u);
          if (room) {
            const ack = room.leave(u.charUid, ERR.NOT_LEAVE_ROOM_REASON_00);
            if (ack.m_iOK === ERR.NET_OK) { this.afterRoomLeft(u); u.send(EV.EGS_LEAVE_ROOM_ACK, ack); }
          }
        }
      },
      closeNot: (uid, partyUid, reason) => {
        const u = user(uid);
        if (!u || (u.partyUid !== partyUid && u.candidatePartyUid !== partyUid)) return;
        this.clearParty(u);
        u.send(EV.EGS_CLOSE_PARTY_NOT, { m_iPartyUID: partyUid, m_iReason: reason });
      },
      banNot: (uid, partyUid) => {
        const u = user(uid);
        if (!u || u.partyUid !== partyUid) return;
        u.partyUid = 0n;
        this.setFieldParty(u, []);
        // a dungeon room in S_WAIT (between games) is left; while playing the user stays (ERR_SLOT_05)
        if (u.roomUid !== 0n && this.myRoom(u)?.state === RS.WAIT) {
          this.leaveRoomSilently(u, ERR.NOT_LEAVE_ROOM_REASON_00);
          this.clearTempInventory(u);
        }
        u.send(EV.EGS_PARTY_BAN_USER_NOT);
      },
      memberList: (uid, partyUid, members) => {
        const u = user(uid);
        if (u && u.partyUid === partyUid) this.setFieldParty(u, members);
      },
      gameStartAck: (hostUid, a) => {
        user(hostUid)?.send(EV.EGS_QUICK_START_DUNGEON_GAME_ACK, make<KEGS_QUICK_START_DUNGEON_GAME_ACK>('KEGS_QUICK_START_DUNGEON_GAME_ACK', {
          m_iOK: a.iOK, m_iFailUnitUID: a.failUid, m_wstrFailUserNickName: a.failNick,
        }));
      },
      // EPM_CHECK_DUNGEON_GAME_PLAY_CONDITION_REQ: KGSUser::CheckForDungeonGameStart
      checkPlayCondition: (uid, g) => {
        const u = user(uid);
        if (!u || !u.unit) return { iOK: ERR.ERR_UNKNOWN, nick: '' };
        if (u.roomUid !== 0n || u.countdownRoomUid !== 0n) return { iOK: ERR.ERR_BATTLEFIELD_08, nick: u.unit.nick };
        u.requiredItem = { id: 0, qty: 0 };
        return { iOK: this.checkForDungeonGameStart(u, g.mode, g.dungeonId, g.difficulty), nick: u.unit.nick };
      },
      // EPM_CHECK_FOR_PARTY_GAME_START_REQ: the member must be in the village field
      checkForPartyGameStart: (uid, partyUid, g) => {
        const u = user(uid);
        if (!u || !u.unit || u.partyUid !== partyUid || u.state !== GS.FIELD_MAP || u.roomUid !== 0n || u.countdownRoomUid !== 0n) return ERR.ERR_UNKNOWN;
        u.dungeonGame = { id: g.dungeonId, difficulty: g.difficulty, mode: g.mode };
        return ERR.NET_OK;
      },
      // EPM_CHECK_PARTY_CHANGE_HOST_REQ: spirit / required item of the party dungeon → ERR_PARTY_31
      checkChangeHost: (uid, _type, g) => {
        const u = user(uid);
        if (!u || !u.unit || u.partyUid === 0n) return ERR.ERR_UNKNOWN;
        const idd = g.dungeonId + g.difficulty;
        if (idd <= 0) return ERR.NET_OK;
        if (!this.checkingSpirit(u, idd)) return ERR.ERR_PARTY_31;
        const di = this.gd.dungeon.data.get(idd);
        if (di && di.requireItemID > 0 && u.unit.inventory.countItem(di.requireItemID) < Math.max(1, di.requireItemCount)) return ERR.ERR_PARTY_31;
        return ERR.NET_OK;
      },
      openDungeonRoom: (hostUid, party, uids) => this.partyOpenDungeonRoom(hostUid, party, uids),
    };
  }

  /** EGS_INVITE_PARTY_REQ (GSUserNewParty.cpp L30; doc 16 §2.3) */
  private onInviteParty(u: GSUser, req: KEGS_INVITE_PARTY_REQ) {
    if (!u.verifyRepeat(EV.EGS_INVITE_PARTY_REQ, EV.EGS_INVITE_PARTY_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const ack = (iOK: number) => u.send(EV.EGS_INVITE_PARTY_ACK, { m_iOK: iOK, m_iReceiverUID: req.m_iReceiverUID, m_wstrUDPRelayIP: '', m_usUDPRelayPort: 0 });
    if (!u.unit) return ack(ERR.ERR_PARTY_07);
    if (u.roomUid !== 0n || u.countdownRoomUid !== 0n) return ack(ERR.ERR_PARTY_48); // dungeon room (PvP / training rooms: not in v1)
    let p: Party | undefined;
    if (u.partyUid === 0n) {
      if (u.candidatePartyUid !== 0n) return ack(ERR.ERR_PARTY_60);
    } else {
      p = this.parties.get(u.partyUid);
      if (!p) return ack(ERR.ERR_BATTLEFIELD_12);
      if (p.numTotal() >= p.maxMember) return ack(ERR.ERR_PARTY_52);
    }
    // ELG_FIND_RECEIVER: by UnitUID, else by nickname (one GS in v1)
    const nick = req.m_wstrNickName.toLowerCase();
    const r = req.m_iReceiverUID !== 0n ? this.userByUnit(req.m_iReceiverUID) : [...this.users].find(x => x.unit && x.unit.nick.toLowerCase() === nick);
    if (!r || !r.unit) {
      if (req.m_iReceiverUID !== 0n) return ack(ERR.ERR_PARTY_07);
      let exists = false;
      try { exists = this.game.unitUidByNick(req.m_wstrNickName) !== undefined; } catch (e) { u.s.log.error('unitUidByNick:', e); }
      return ack(exists ? ERR.ERR_SEARCH_UNIT_03 : ERR.ERR_SEARCH_UNIT_04);
    }
    if (r === u) return ack(ERR.ERR_PARTY_12); // U1: inviting oneself
    if (r.authLevel >= UAL.GM && u.authLevel < UAL.GM) return ack(ERR.ERR_GM_CHAR_DENY_00);
    if (r.unit.denyParty) return ack(ERR.ERR_PARTY_19);
    if (r.candidatePartyUid !== 0n) return ack(ERR.ERR_PARTY_60);
    if (r.partyUid !== 0n) return ack(ERR.ERR_PARTY_54);
    if (r.roomUid !== 0n || r.countdownRoomUid !== 0n) return ack(ERR.ERR_PARTY_50);
    const recv = this.partyUserInfo(r);
    const iOK = p
      ? this.parties.invite(p.uid, u.charUid, recv)
      : this.parties.createByInvite(this.partyUserInfo(u), recv, { ...req.m_kCreatePartyInfo, m_cPartyType: PARTY_TYPE.DUNGEON }); // U18: dungeon parties only
    if (iOK !== ERR.NET_OK) ack(iOK);
  }

  /** EGS_INVITE_PARTY_REPLY_NOT (L363) */
  private onInvitePartyReply(u: GSUser, req: KEGS_INVITE_PARTY_REPLY_NOT) {
    if (!u.verify(GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    if (u.candidatePartyUid === 0n || u.candidatePartyUid !== req.m_iPartyUID) {
      if (req.m_cReplyReason === RR.ACCEPT) u.send(EV.EGS_JOIN_PARTY_NOT, make('KEGS_JOIN_PARTY_NOT', { m_iOK: ERR.ERR_PARTY_18 }));
      return;
    }
    this.parties.inviteReply(req.m_iPartyUID, this.partyUserInfo(u), req.m_cReplyReason);
  }

  /** EGS_LEAVE_PARTY_REQ (L393) */
  private onLeaveParty(u: GSUser, req: KEGS_LEAVE_PARTY_REQ) {
    if (!u.verifyRepeat(EV.EGS_LEAVE_PARTY_REQ, EV.EGS_LEAVE_PARTY_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const pid = u.partyUid !== 0n ? u.partyUid : u.candidatePartyUid;
    if (pid === 0n) return u.sendAckOK(EV.EGS_LEAVE_PARTY_ACK, ERR.ERR_PARTY_01);
    // U1: NOT_LEAVE_PARTY_REASON_05 is server-internal (no ACK) — a client sending it would never get an answer
    const reason = req.m_iReason === ERR.NOT_LEAVE_PARTY_REASON_05 ? ERR.NOT_LEAVE_PARTY_REASON_01 : req.m_iReason;
    this.clientPartyLeave.add(u);
    try { this.parties.leave(pid, u.charUid, reason); } finally { this.clientPartyLeave.delete(u); }
  }

  /** the party option REQs: no party → ERR_PARTY_03; the Center errors come back as the ACK */
  private onPartyOption(u: GSUser, reqId: number, ackId: number, fn: (partyUid: bigint) => number) {
    if (!u.verifyRepeat(reqId, ackId, GS.FIELD_MAP, GS.ROOM)) return;
    if (u.partyUid === 0n || !u.unit) return u.sendAckOK(ackId, ERR.ERR_PARTY_03);
    const r = fn(u.partyUid);
    if (r !== ERR.NET_OK) u.sendAckOK(ackId, r);
  }

  /** EGS_PARTY_CHANGE_READY_REQ: ready needs the dungeon conditions (spirit, required item, event dungeon) */
  private onPartyChangeReady(u: GSUser, req: KEGS_PARTY_CHANGE_READY_REQ) {
    this.onPartyOption(u, EV.EGS_PARTY_CHANGE_READY_REQ, EV.EGS_PARTY_CHANGE_READY_ACK, pid => {
      const p = this.parties.get(pid);
      if (req.m_bReady && p && p.dungeonId > 0) {
        u.requiredItem = { id: 0, qty: 0 };
        const r = this.checkForDungeonGameStart(u, p.mode, p.dungeonId, p.difficulty);
        if (r !== ERR.NET_OK) return r;
      }
      return this.parties.changeReady(pid, u.charUid, req.m_bReady);
    });
  }

  /** EGS_PARTY_CHANGE_DUNGEON_REQ: valid dungeon / mode, spirit, the required dungeon cleared (GMs skip it) */
  private onPartyChangeDungeon(u: GSUser, req: KEGS_PARTY_CHANGE_DUNGEON_REQ) {
    this.onPartyOption(u, EV.EGS_PARTY_CHANGE_DUNGEON_REQ, EV.EGS_PARTY_CHANGE_DUNGEON_ACK, pid => {
      const idd = req.m_iDungeonID + req.m_DifficultyLevel;
      if (!this.gd.dungeon.data.has(idd) || req.m_cDungeonMode < DM.INVALID || req.m_cDungeonMode > DM.SECRET_HELL) return ERR.ERR_PARTY_22;
      if (!this.checkingSpirit(u, idd)) return ERR.ERR_ROOM_27;
      const need = this.gd.dungeon.requireDungeonID(idd);
      if (need > 0 && u.authLevel < UAL.GM && !u.unit!.dungeonClear.has(need)) return ERR.ERR_ROOM_06;
      return this.parties.changeDungeon(pid, u.charUid, { dungeonId: req.m_iDungeonID, difficulty: req.m_DifficultyLevel, mode: req.m_cDungeonMode });
    });
  }

  /** EGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT */
  private onPartyOpinionReply(u: GSUser, req: KEGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT) {
    if (!u.verify(GS.FIELD_MAP, GS.ROOM) || u.partyUid === 0n) return;
    this.parties.opinionReply(u.partyUid, u.charUid, req.m_bAccept);
  }

  /** EGS_QUICK_START_DUNGEON_GAME_REQ in a party (GSUserNewParty.cpp L930 → EPM_PARTY_GAME_START_REQ): the party dungeon */
  private partyQuickStart(u: GSUser, _req: KEGS_QUICK_START_DUNGEON_GAME_REQ, ack: (iOK: number) => void) {
    if (!this.parties.get(u.partyUid)) return ack(ERR.ERR_PARTY_03);
    if (u.roomUid !== 0n || u.countdownRoomUid !== 0n) return ack(ERR.ERR_BATTLEFIELD_08);
    const r = this.parties.gameStart(u.partyUid, u.charUid);
    if (r !== ERR.NET_OK) ack(r); // NET_OK: the ACK comes with EPM_PARTY_GAME_START_ACK
  }

  /** EPM_PARTY_OPEN_DUNGEON_ROOM_NOT on the host's GS → ERM_PARTY_OPEN_DUNGEON_ROOM_REQ (doc 16 §2.6) */
  private partyOpenDungeonRoom(hostUid: bigint, party: Party, uids: bigint[]) {
    const order = [hostUid, ...uids.filter(x => x !== hostUid)];
    const users = order.map(x => this.userByUnit(x));
    const fail = () => {
      this.parties.roomOpenFailed(party.uid);
      for (const x of users) x?.send(EV.EGS_PARTY_GAME_START_FAILED_NOT, { m_iReason: ERR.ERR_PARTY_23, m_iFailUnitUID: 0n });
    };
    if (users.some(x => !x || !x.unit)) return fail();
    const list = users as GSUser[];
    const idd = party.dungeonId + party.difficulty;
    const limit = this.gd.dungeon.playTimeLimit(idd);
    const ri = make<KRoomInfo>('KRoomInfo', {
      ...defaultRoomInfo(), m_RoomType: RT.DUNGEON, m_uiRoomListID: 0, m_RoomName: party.name, m_bPublic: false, m_cDungeonMode: party.mode,
      m_iDungeonID: party.dungeonId, m_DifficultyLevel: party.difficulty, m_cGetItemType: party.roomItemType(), m_MaxSlot: party.maxMember,
      m_fPlayTime: limit > 0 ? limit : DUNGEON_DEFAULT_LIMIT_PLAY_TIME, m_bStartedByAutoParty: false, m_iPartyUID: party.uid,
    });
    const room = this.rooms.createDungeonRoom();
    const r = room.partyOpen(ri, list.map(x => ({ info: this.roomUserInfo(x, x.unit!), link: this.roomLink(x), oldExp: x.unit!.exp, oldED: x.unit!.ed })));
    if (r !== ERR.NET_OK) { this.rooms.rooms.delete(room.uid); return fail(); }
    for (const x of list) {
      x.dungeonGame = { id: party.dungeonId, difficulty: party.difficulty, mode: party.mode };
      x.countdownRoomUid = room.uid; // U14
    }
    log.info(`party dungeon room ${room.uid} opened: party ${party.uid} dungeon ${idd} members ${order.join(',')}`);
  }


  // ---- milestone 3: quests / skills (doc 15) ------------------------------------------------------

  /** KUserQuestManager's view of the GS user (doc 15 §2.1) */
  private questHost(u: GSUser): QuestHost {
    const unit = u.unit!;
    return {
      unitUid: unit.uid, db: this.game,
      level: () => unit.level, unitClass: () => unit.unitClass, unitType: () => unitTypeOf(unit.unitClass), mapId: () => u.mapId,
      roomDungeon: () => (u.roomUid !== 0n && roomTypeOfUid(u.roomUid) === RT.DUNGEON && u.state === GS.ROOM
        ? { idAndDif: u.dungeonGame.id + u.dungeonGame.difficulty, mode: u.dungeonGame.mode } : null),
      countItem: id => unit.inventory.countItem(id),
      hasItem: id => unit.inventory.countItem(id) > 0, // no bank in v1
      enoughSpace: items => unit.inventory.enoughSpace(items, this.templ),
      insertAcceptItems: items => {
        const m = new Map<number, KItemInfo>();
        for (const [id, q] of items) { const t = this.templ(id); if (t) m.set(id, this.questItemInfo(id, q, 0)); }
        return this.insertRewards(u, m)?.slots;
      },
      completeQuest: plan => this.completeQuest(u, plan),
      send: (id, body) => u.send(id, body),
      questItemInfoChanged: () => {
        const room = this.myRoom(u);
        if (room && roomTypeOfUid(u.roomUid) === RT.DUNGEON) room.setQuestItemInfo(unit.uid, unit.quests.ongoingForRoom(id => unit.inventory.countItem(id)));
      },
      now: () => nowSec(),
      log: msg => u.s.log.warn(msg),
    };
  }

  /** a quest reward item: templet usage type, endurance, period only for PT_INFINITY (socket options: not in v1) */
  private questItemInfo(itemId: number, quantity: number, period: number): KItemInfo {
    const t = this.templ(itemId)!;
    return newItemInfo({
      m_iItemID: itemId, m_cUsageType: t.periodType, m_iQuantity: quantity, m_sEndurance: t.periodType === PT.ENDURANCE ? t.endurance : 0,
      m_sPeriod: t.periodType === PT.INFINITY && period > 0 ? period : 0,
    });
  }

  /**
   * DBE_QUEST_COMPLETE_REQ (GSGameDBThread L6000) + Handler_DBE_QUEST_COMPLETE_ACK (UserQuestManager L3066) + the job
   * change of KGSUser (doc 15 §2.4): items checked → DB → class / stat → ED / EXP / AP → level up → items.
   */
  private completeQuest(u: GSUser, plan: CompletePlan): { iOK: number; update?: KEGS_UPDATE_UNIT_INFO_NOT; date?: number; after?: () => void } {
    const unit = u.unit!;
    const inv = unit.inventory;
    const t = plan.templet;
    const rewards = new Map<number, KItemInfo>();
    for (const it of plan.rewards) if (!rewards.has(it.itemId) && this.templ(it.itemId)) rewards.set(it.itemId, this.questItemInfo(it.itemId, it.quantity, it.period));
    let ds: [number, number] | null = null;
    if (plan.changeClass !== null) {
      ds = jobChangeDefaultSkills(this.gd, plan.changeClass);
      if (!ds) return { iOK: ERR.ERR_QUEST_18 };
    }
    if (rewards.size > 0 || plan.conditionItems.size > 0) {
      for (const [id, n] of plan.conditionItems) if (inv.countItem(id) < n) return { iOK: ERR.ERR_QUEST_13 };
      if (!inv.enoughSpace(new Map([...rewards].map(([id, it]) => [id, it.m_iQuantity])), this.templ)) return { iOK: ERR.ERR_QUEST_13 };
    }
    const now = nowSec();
    const uid = Number(unit.uid);
    try {
      if (this.game.gup_complete_quest(uid, t.id, plan.repeat, now) !== 0) return { iOK: ERR.ERR_QUEST_02 };
      if (ds) for (let page = 1; page <= unit.skill.available; page++) this.game.P_GUnit_UPD_UnitClass(uid, plan.changeClass!, ds[0], ds[1], page);
    } catch (e) { u.s.log.error('gup_complete_quest:', e); return { iOK: ERR.ERR_QUEST_13 }; }
    const slots: KInventoryItemInfo[] = [];
    for (const [id, n] of plan.conditionItems) {
      const r = inv.deleteItemQuantity(id, n);
      if (!r) continue;
      try { this.game.deleteOrUpdateQuantity(uid, r.map(x => ({ uid: x.uid, quantity: x.quantity }))); } catch (e) { u.s.log.error('quest condition items:', e); }
      slots.push(...r.map(x => x.info));
    }
    if (ds) this.changeUnitClass(unit, plan.changeClass!);
    unit.ed += t.reward.ed;
    if (unit.level < this.gd.sysVal.limitsLevel) this.addExp(u, t.reward.exp);
    if (t.reward.sp > 0) { // AddAPoint
      unit.apoint += t.reward.sp;
      unit.info.m_iAPoint = unit.apoint;
      try { this.game.addAPoint(uid, t.reward.sp); } catch (e) { u.s.log.error('addAPoint:', e); }
    }
    this.checkCharLevelUp(u);
    const obtained = new Map<number, number>();
    if (rewards.size > 0) {
      const r = this.insertRewards(u, rewards);
      if (r) slots.push(...r.slots);
      for (const [id, it] of rewards) obtained.set(id, it.m_iQuantity);
    }
    this.writeUnitInfoToDB(u);
    const update: KEGS_UPDATE_UNIT_INFO_NOT = { m_kUnitInfo: structuredClone(this.unitInfo(u)), m_vecKInventorySlotInfo: slots, m_mapItemObtained: obtained, m_bGameEnd: false };
    const after = ds ? () => this.afterJobChange(u, ds!) : undefined;
    return { iOK: ERR.NET_OK, update, date: now, after };
  }

  /** SetUnitClass + ResetStat: the DB bonus stays, the class table changes (doc 15 D4) */
  private changeUnitClass(unit: SelectedUnit, newClass: number) {
    const old = this.gd.unitStat(unit.unitClass, unit.level), st = this.gd.unitStat(newClass, unit.level);
    if (st.hp > 0) {
      const s = unit.stat;
      unit.stat = {
        m_iBaseHP: s.m_iBaseHP - old.hp + st.hp, m_iAtkPhysic: s.m_iAtkPhysic - old.atkP + st.atkP, m_iAtkMagic: s.m_iAtkMagic - old.atkM + st.atkM,
        m_iDefPhysic: s.m_iDefPhysic - old.defP + st.defP, m_iDefMagic: s.m_iDefMagic - old.defM + st.defM,
      };
    }
    unit.unitClass = newClass;
    unit.info.m_cUnitClass = newClass;
    unit.info.m_kStat = { ...unit.stat };
  }

  /** after EGS_QUEST_COMPLETE_ACK of a job change: default skills on every page, EGS_CHANGE_MY_UNIT_INFO_NOT, the room */
  private afterJobChange(u: GSUser, ds: [number, number]) {
    const unit = u.unit;
    if (!unit) return;
    addDefaultSkillsEveryPage(unit.skill, ds);
    this.refreshSkill(unit);
    u.send(EV.EGS_CHANGE_MY_UNIT_INFO_NOT, { m_cUnitClass: unit.unitClass, m_iNewDefaultSkill_1: ds[0], m_iNewDefaultSkill_2: ds[1] } satisfies KEGS_CHANGE_MY_UNIT_INFO_NOT);
    const room = this.myRoom(u);
    if (room) {
      room.updateUserInfo(unit.uid, this.roomUserInfo(u, unit));
      room.broadcast(EV.EGS_CHANGE_USER_INFO_NOT, { m_iUnitUID: unit.uid, m_cUnitClass: unit.unitClass, m_wstrGuildName: '' });
    }
  }

  /** the KUnitSkillData / SP values of the unit info after a skill change */
  private refreshSkill(unit: SelectedUnit) {
    unit.skillData = unitSkillData(unit.skill);
    unit.info.m_UnitSkillData = unit.skillData;
    const p = activePage(unit.skill);
    unit.info.m_iSPoint = p?.m_usSkillPoint ?? 0;
    unit.info.m_iCSPoint = p?.m_usCashSkillPoint ?? 0;
  }

  /** ERM_CHANGE_SKILL_INFO_IN_ROOM_NOT → EGS_CHANGE_SKILL_INFO_IN_ROOM_NOT to the room */
  private sendSkillInfoToRoom(u: GSUser) {
    const unit = u.unit, room = this.myRoom(u);
    if (!unit || !room) return;
    room.updateUserInfo(unit.uid, { m_UnitSkillData: unit.skillData });
    room.broadcast(EV.EGS_CHANGE_SKILL_INFO_IN_ROOM_NOT, { m_iUnitUID: unit.uid, m_ucMemberShipGrade: 0, m_kGameStat: this.gameStat(unit), m_UnitSkillData: unit.skillData } satisfies KEGS_CHANGE_SKILL_INFO_IN_ROOM_NOT);
  }

  /** EGS_NEW_QUEST_REQ (GSUserGameCommon L1069): FIELD_MAP | ROOM; no repeat filter (EPIC quests get no ACK) */
  private onNewQuest(u: GSUser, req: KEGS_NEW_QUEST_REQ) {
    if (!u.verify(GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    u.unit.quests.newQuest(this.questHost(u), req, { sendAck: true });
  }

  /** EGS_GIVE_UP_QUEST_REQ */
  private onGiveUpQuest(u: GSUser, req: KEGS_GIVE_UP_QUEST_REQ) {
    if (!u.verifyRepeat(EV.EGS_GIVE_UP_QUEST_REQ, EV.EGS_GIVE_UP_QUEST_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    u.unit.quests.giveUp(this.questHost(u), req.m_iQuestID);
  }

  /** EGS_TALK_WITH_NPC_REQ: Handler_EGS_TALK_WITH_NPC_REQ, then KQuestAck{OK} */
  private onTalkWithNpc(u: GSUser, req: KEGS_TALK_WITH_NPC_REQ) {
    if (!u.verifyRepeat(EV.EGS_TALK_WITH_NPC_REQ, EV.EGS_TALK_WITH_NPC_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    u.unit.quests.talkWithNpc(this.questHost(u), req.m_iNPCID);
    u.send(EV.EGS_TALK_WITH_NPC_ACK, make<KQuestAck>('KQuestAck', { m_iOK: ERR.NET_OK }));
  }

  /** EGS_QUEST_COMPLETE_REQ */
  private onQuestComplete(u: GSUser, req: KEGS_QUEST_COMPLETE_REQ) {
    if (!u.verifyRepeat(EV.EGS_QUEST_COMPLETE_REQ, EV.EGS_QUEST_COMPLETE_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    u.unit.quests.complete(this.questHost(u), { ...req, m_bAutoComplete: false });
  }

  /** EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ */
  private onAllCompletedQuestComplete(u: GSUser, req: KEGS_ALL_COMPLETED_QUEST_COMPLETE_REQ) {
    if (!u.verifyRepeat(EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ, EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    if (req.m_vecQuestCompleteReq.length === 0) return u.send(EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK, { m_iOK: ERR.ERR_QUEST_03, m_vecQuestCompleteAck: [] });
    u.unit.quests.completeAll(this.questHost(u), req.m_vecQuestCompleteReq);
  }

  /** EGS_GET_SKILL_REQ (GSUserGameCommon L3153): FIELD_MAP | ROOM */
  private onGetSkill(u: GSUser, req: KEGS_GET_SKILL_REQ) {
    if (!u.verifyRepeat(EV.EGS_GET_SKILL_REQ, EV.EGS_GET_SKILL_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    const unit = u.unit;
    const r = getSkill(this.gd, unit, req, this.game);
    if (r.ack.m_iOK === ERR.NET_OK) {
      this.refreshSkill(unit);
      const h = this.questHost(u);
      unit.quests.onLearnNewSkill(h, r.newSkills);
      unit.quests.onUseSkillPoint(h, r.levelsBought);
    }
    u.send(EV.EGS_GET_SKILL_ACK, r.ack);
    if (r.ack.m_iOK === ERR.NET_OK) this.sendSkillInfoToRoom(u);
  }

  /** EGS_CHANGE_SKILL_SLOT_REQ (GSUserGameCommon L2012): FIELD_MAP | ROOM; within 3 s of the play start → ERR_SKILL_28 */
  private onChangeSkillSlot(u: GSUser, req: KEGS_CHANGE_SKILL_SLOT_REQ) {
    if (!u.verifyRepeat(EV.EGS_CHANGE_SKILL_SLOT_REQ, EV.EGS_CHANGE_SKILL_SLOT_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    const unit = u.unit;
    if (u.state === GS.ROOM && u.playStartAt > 0 && Date.now() - u.playStartAt < 3000) {
      return u.send(EV.EGS_CHANGE_SKILL_SLOT_ACK, { m_iOK: ERR.ERR_SKILL_28, m_iSlotID: req.m_iSlotID, m_iSkillID: req.m_iSkillID, m_iSlotID2: -1, m_iSkillID2: 0 });
    }
    const ack = changeSkillSlot(unit, req, nowSec(), this.game);
    if (ack.m_iOK === ERR.NET_OK) this.refreshSkill(unit);
    u.send(EV.EGS_CHANGE_SKILL_SLOT_ACK, ack);
    if (ack.m_iOK !== ERR.NET_OK) return;
    const room = this.myRoom(u);
    if (room) {
      room.updateUserInfo(unit.uid, { m_UnitSkillData: unit.skillData });
      room.broadcast(EV.EGS_CHANGE_SKILL_SLOT_NOT, { m_iSlotID: ack.m_iSlotID, m_iSkillID: ack.m_iSkillID, m_iSlotID2: ack.m_iSlotID2, m_iSkillID2: ack.m_iSkillID2, m_iUnitUID: unit.uid });
    }
  }

  /** EGS_RESET_SKILL_REQ (GSUserGameCommon L3399): FIELD_MAP | ROOM; one reset item is used (60008069 is kept) */
  private onResetSkill(u: GSUser, req: KEGS_RESET_SKILL_REQ) {
    if (!u.verifyRepeat(EV.EGS_RESET_SKILL_REQ, EV.EGS_RESET_SKILL_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    const unit = u.unit;
    const ack = (a: Partial<KEGS_RESET_SKILL_ACK>) => u.send(EV.EGS_RESET_SKILL_ACK, {
      m_iOK: ERR.NET_OK, m_iActiveSkillPageNumber: unit.skill.active, m_iDelSkillID: req.m_iSkillID, m_iSPoint: activePage(unit.skill)?.m_usSkillPoint ?? 0,
      m_iCSPoint: activePage(unit.skill)?.m_usCashSkillPoint ?? 0, m_vecInventorySlotInfo: [], ...a,
    } satisfies KEGS_RESET_SKILL_ACK);
    const plan = planResetSkill(this.gd, unit, req, id => unit.inventory.countItem(id));
    if (plan.iOK !== ERR.NET_OK) return ack({ m_iOK: plan.iOK });
    if (!applyResetSkill(unit, plan, this.game)) return ack({ m_iOK: ERR.ERR_RESET_SKILL_00 });
    const slots: KInventoryItemInfo[] = [];
    if (plan.itemId !== RESET_SKILL_ITEM_UNLIMITED) {
      const r = unit.inventory.deleteItemQuantity(plan.itemId, 1);
      if (r) {
        try { this.game.deleteOrUpdateQuantity(Number(unit.uid), r.map(x => ({ uid: x.uid, quantity: x.quantity }))); } catch (e) { u.s.log.error('reset skill item:', e); }
        slots.push(...r.map(x => x.info));
      }
    }
    this.refreshSkill(unit);
    ack({ m_vecInventorySlotInfo: slots });
    this.sendSkillInfoToRoom(u);
  }

  /** EGS_GET_NEXT_SKILL_PAGE_ED_REQ → KEGS_GET_NEXT_BANK_ED_ACK{OK, ED} */
  private onGetNextSkillPageED(u: GSUser) {
    if (!u.verifyRepeat(EV.EGS_GET_NEXT_SKILL_PAGE_ED_REQ, EV.EGS_GET_NEXT_SKILL_PAGE_ED_ACK, GS.FIELD_MAP, GS.ROOM) || !u.unit) return;
    u.send(EV.EGS_GET_NEXT_SKILL_PAGE_ED_ACK, nextSkillPageED(u.unit.skill));
  }

  /** EGS_EXPAND_SKILL_PAGE_REQ (FIELD_MAP): ED 50,000,000 → one more page */
  private onExpandSkillPage(u: GSUser) {
    if (!u.verifyRepeat(EV.EGS_EXPAND_SKILL_PAGE_REQ, EV.EGS_EXPAND_SKILL_PAGE_ACK, GS.FIELD_MAP) || !u.unit) return;
    const unit = u.unit;
    const ack = expandSkillPage(this.gd, unit, unit.ed, this.game);
    if (ack.m_iOK === ERR.NET_OK) {
      unit.ed -= SKILL_PAGE_ED;
      this.writeUnitInfoToDB(u);
      this.refreshSkill(unit);
    }
    u.send(EV.EGS_EXPAND_SKILL_PAGE_ACK, ack);
  }

  /** EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ (FIELD_MAP) */
  private onDecideSkillPage(u: GSUser, req: KEGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ) {
    if (!u.verifyRepeat(EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ, EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK, GS.FIELD_MAP) || !u.unit) return;
    const ack = decideSkillPage(u.unit, req.m_iSkillPagesNumberDecidedToUse, this.game);
    if (ack.m_iOK === ERR.NET_OK) this.refreshSkill(u.unit);
    u.send(EV.EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_ACK, ack);
  }

  /** the room of a unit in S_ROOM for the forwarded room REQs without a repeat filter */
  private roomOf(u: GSUser, ackId: number): DungeonRoom | undefined {
    if (!u.verify(GS.ROOM) || u.roomUid === 0n) return undefined;
    const room = this.myRoom(u);
    if (!room) u.sendAckOK(ackId, ERR.ERR_ROOM_09);
    return room;
  }

  // ---- misc -----------------------------------------------------------------------------------

  /** U4/A17: reason ERR_CLIENT_QUIT_03 → log only; others: ACK + disconnect (original) */
  private onClientQuit(u: GSUser, req: KEGS_CLIENT_QUIT_REQ) {
    if (req.m_iReason === ERR.ERR_CLIENT_QUIT_03) { u.s.log.info('EGS_CLIENT_QUIT_REQ(ERR_CLIENT_QUIT_03) ignored (U4)'); return; }
    this.deselectUnit(u, LEAVE_FIELD_REASON.DESELECT); // OnDeselectUnit(EGS_CLIENT_QUIT_REQ, true) (09 §11.1)
    u.send(EV.EGS_CLIENT_QUIT_ACK);
    u.s.destroy(`client quit ${req.m_iReason}`);
  }

  /** E_CHECK_SEQUENCE_COUNT_NOT: first time only → hack check request (doc 02 §2) */
  private onCheckSequenceCount(u: GSUser) {
    if (u.sentSeqCountHack) return;
    u.sentSeqCountHack = true;
    u.hackReport(HCT.CHECK_SEQUENCE_COUNT);
  }

  /** OnDestroy → SendDisconnectEvent (doc 09 §11.1) */
  private onDestroy(u: GSUser, reason: string) {
    try { this.deselectUnit(u, LEAVE_FIELD_REASON.DESELECT, ERR.NOT_LEAVE_ROOM_REASON_23); } catch (e) { log.error('deselect on destroy:', e); } // OnDeselectUnit(…, bOnDestroy)
    this.users.delete(u);
    if (this.actors.get(u.userUid) === u) this.actors.delete(u.userUid);
    if (u.state >= GS.UID_UPDATED && u.reportDisconnectToLogin && u.loginEntry) {
      this.login.unRegUser(u.userUid, u.loginEntry);
      try { this.accounts.mup_update_islogin(u.userUid, false, u.accCount); } catch (e) { log.error('mup_update_islogin:', e); }
    }
    u.state = GS.EXIT;
    u.s.log.info(`closed (${reason})`);
  }

  // ---- milestone 5: items and shop (doc 17) -------------------------------------------------------

  /** VERIFY_STATE_ACK: wrong state → ACK{ERR_WRONG_STATE_00} */
  private verifyAck(u: GSUser, ackId: number, ...states: GS[]): boolean {
    if (states.includes(u.state)) return true;
    u.s.log.warn(`wrong state ${u.state}, ack ${ackId}`);
    u.sendAckOK(ackId, ERR.ERR_WRONG_STATE_00);
    return false;
  }

  /**
   * the DB side of an inventory change (DBE_UPDATE_INVENTORY_ITEM_POS / QUANTITY / DELETE): positions of the changed
   * items, quantities / endurance through WriteUnitInfoToDB, deleted items marked (doc 17 M5-2: written at once)
   */
  private persistItems(u: GSUser, changed: readonly KInventoryItemInfo[], deleted: readonly bigint[] = []) {
    const unit = u.unit!;
    const pos = new Map<bigint, { category: number; slotId: number }>();
    for (const c of changed) {
      const it = c.m_iItemUID !== 0n ? unit.inventory.items.get(c.m_iItemUID) : undefined;
      if (!it) continue;
      pos.set(it.m_iItemUID, { category: it.m_cSlotCategory, slotId: it.m_sSlotID });
      u.dirtyItems.add(it.m_iItemUID);
    }
    try {
      if (pos.size) this.game.updateItemPositions(Number(unit.uid), pos);
      if (deleted.length) this.game.deleteOrUpdateQuantity(Number(unit.uid), deleted.map(uid => ({ uid, quantity: 0 })));
    } catch (e) { u.s.log.error('item update:', e); }
    this.writeUnitInfoToDB(u);
  }

  /** KGSUser::SendUpdateChangeEquippedItem( vec ) (GSUserFunction L5373): the E_EQUIP slots to the field or the room */
  private sendUpdateChangeEquippedItem(u: GSUser, slots: readonly KInventoryItemInfo[]) {
    const unit = u.unit;
    if (!unit) return;
    const eq = slots.filter(x => x.m_cSlotCategory === ST.E_EQUIP);
    if (eq.length === 0) return;
    if (u.state === GS.FIELD_MAP) {
      if (u.fieldUid <= 0n) return;
      this.fields.byUid.get(u.fieldUid)?.changeEquipped(u.charUid, unit.inventory.equippedSimple(), eq, unit.titleId);
    } else if (u.state === GS.ROOM) {
      this.myRoom(u)?.changeEquipped(this.roomUserInfo(u, unit), eq);
    }
  }

  /** GSUserInventory.cpp L589 EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ + DBE_CHANGE_INVENTORY_SLOT_ITEM_ACK (L739) */
  private onChangeInventorySlot(u: GSUser, req: KEGS_CHANGE_INVENTORY_SLOT_ITEM_REQ) {
    if (!u.verify(GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    const fail = () => u.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK, { m_vecInventorySlotInfo: [] });
    if (!unit) return fail();
    // IsInventoryOnly: no such item in v1; the share bank is not in v1 (doc 17 M5-10)
    if (req.m_cFromSlotType === ST.SHARE_BANK || req.m_cToSlotType === ST.SHARE_BANK) return fail();
    const coolTimeCheck = u.state === GS.ROOM && this.myRoom(u)?.state === RS.PLAY; // GetUnitState() == CUS_DUNGEON_PLAY
    const r = unit.inventory.moveItem(req.m_cFromSlotType, req.m_iFromSlotID, req.m_cToSlotType, req.m_iToSlotID, this.unitCtx(unit), this.templ, coolTimeCheck, Date.now());
    if (!r.ok) return fail();
    this.persistItems(u, r.changed, r.deleted);
    u.send(EV.EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK, { m_vecInventorySlotInfo: r.changed });
    this.sendUpdateChangeEquippedItem(u, r.changed);
  }

  /** GSUserInventory.cpp L51 EGS_BUY_ED_ITEM_REQ + DBE_BUY_ED_ITEM_ACK (L259) */
  private onBuyEDItem(u: GSUser, req: KEGS_BUY_ED_ITEM_REQ) {
    if (!u.verifyRepeat(EV.EGS_BUY_ED_ITEM_REQ, EV.EGS_BUY_ED_ITEM_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    const ack = (iOK: number) => u.sendAckOK(EV.EGS_BUY_ED_ITEM_ACK, iOK);
    if (!unit) return ack(ERR.ERR_BUY_ED_ITEM_05);
    if (req.m_bDebug && u.authLevel < UAL.GM) return ack(ERR.ERR_VERIFY_12);
    for (const id of req.m_mapItem.keys()) if (BUY_BLOCKED_ITEMS.has(id)) return ack(ERR.ERR_BUY_ED_ITEM_06);
    const inv = unit.inventory;
    const r = inv.prepareBuy(req.m_mapItem, req.m_bDebug, req.m_sPeriod,
      { ed: unit.ed, apoint: unit.apoint, pvpRank: unit.rank, isNpcSellItem: id => this.gd.npcSellItems.has(id) }, this.templ);
    if ('err' in r) {
      u.s.log.warn(`EGS_BUY_ED_ITEM_REQ failed: ${r.err}`);
      return ack(r.err);
    }
    unit.ed -= r.totalED;
    if (r.totalPvP !== 0) {
      unit.apoint -= r.totalPvP; unit.info.m_iAPoint = unit.apoint;
      try { this.game.addAPoint(Number(unit.uid), -r.totalPvP); } catch (e) { u.s.log.error('AddAPoint:', e); }
    }
    for (const it of r.updated) u.dirtyItems.add(it.m_iItemUID);
    const inserted: KInventoryItemInfo[] = [];
    for (const info of r.newItems) {
      const cat = suitableCategory(this.templ(info.m_iItemID));
      const slot = inv.slotsOf(cat).indexOf(0n);
      if (slot < 0) { u.s.log.error(`no slot for bought item ${info.m_iItemID}`); continue; }
      try {
        const uid = this.game.insertItem(Number(unit.uid), {
          itemId: info.m_iItemID, usage: info.m_cUsageType, quantity: info.m_iQuantity, endurance: info.m_sEndurance, period: info.m_sPeriod,
          enchant: 0, seal: 0, category: cat, slotId: slot,
        });
        const placed = inv.insertItemAt(uid, info, cat, slot);
        if (placed) inserted.push(placed);
      } catch (e) { u.s.log.error('DBE_BUY_ED_ITEM_REQ:', e); }
    }
    this.writeUnitInfoToDB(u);
    u.send(EV.EGS_BUY_ED_ITEM_ACK, { m_iOK: ERR.NET_OK, m_iED: unit.ed, m_iAPoint: unit.apoint, m_vecInventorySlotInfo: [...r.updated, ...inserted] } satisfies KEGS_BUY_ED_ITEM_ACK);
  }

  /** GSUserInventory.cpp L304 EGS_SELL_ED_ITEM_REQ (+ ERM_CHECK_SELL_ED_ITEM inlined, M5-9) + ProcessSell (L5121) */
  private onSellEDItem(u: GSUser, req: KEGS_SELL_ED_ITEM_REQ) {
    if (!u.verifyRepeat(EV.EGS_SELL_ED_ITEM_REQ, EV.EGS_SELL_ED_ITEM_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    const ack = (iOK: number) => u.send(EV.EGS_SELL_ED_ITEM_ACK, { m_iOK: iOK, m_iED: unit?.ed ?? 0, m_kInventorySlotInfo: emptySlotInfo(0, 0) } satisfies KEGS_SELL_ED_ITEM_ACK);
    if (!unit) return ack(ERR.ERR_SELL_ED_ITEM_05);
    // GetTradeUID / GetPersonalShopUID: no trade / personal shop in v1
    if (req.m_iQuantity < 0) return ack(ERR.ERR_SELL_ED_ITEM_05);
    const it = unit.inventory.items.get(req.m_iItemUID);
    const t = it ? this.templ(it.m_kItemInfo.m_iItemID) : undefined;
    if (it && t) {
      if (t.shopPriceType === SPT.NONE) {
        ack(ERR.ERR_SELL_ED_ITEM_05);
        u.hackReport(HCT.IMPOSSIBLE_SELL_ITEM); // HackUserRegRejectedUser: log only (doc 17 M5-9)
        u.s.log.warn(`HCT_IMPOSSIBLE_SELL_ITEM: item ${t.id}`);
        return;
      }
      if (t.shopPriceType === SPT.GP && t.type === IT.ACCESSORY && it.m_kItemInfo.m_sPeriod !== 0) return ack(ERR.ERR_SELL_ED_ITEM_05);
    }
    if (u.state === GS.ROOM && u.roomUid !== 0n && roomTypeOfUid(u.roomUid) === RT.DUNGEON) {
      const room = this.myRoom(u);
      if (!room || !room.isWaiting) return ack(ERR.ERR_ROOM_09);
    }
    const r = unit.inventory.processSell(req.m_iItemUID, req.m_iQuantity, unit.ed, this.templ);
    if (!r) return ack(ERR.ERR_SELL_ED_ITEM_05);
    unit.ed += r.ed;
    if (r.deleted) this.persistItems(u, [], [req.m_iItemUID]);
    else this.persistItems(u, [r.info]);
    u.send(EV.EGS_SELL_ED_ITEM_ACK, { m_iOK: ERR.NET_OK, m_iED: unit.ed, m_kInventorySlotInfo: r.info } satisfies KEGS_SELL_ED_ITEM_ACK);
    if (r.info.m_cSlotCategory === ST.E_EQUIP) this.sendUpdateChangeEquippedItem(u, [r.info]);
  }

  /** GSUserInventory.cpp L884 EGS_DELETE_ITEM_REQ + KInventory::DiscardItem (L4151) */
  private onDeleteItem(u: GSUser, req: KEGS_DELETE_ITEM_REQ) {
    if (!u.verify(GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    if (!unit) return u.sendAckOK(EV.EGS_DELETE_ITEM_ACK, ERR.ERR_ITEM_04);
    const r = unit.inventory.discard(req.m_iItemUID, req.m_iQuantity, u.authLevel >= UAL.GM, this.templ);
    if ('err' in r) return u.send(EV.EGS_DELETE_ITEM_ACK, { m_iOK: r.err, m_kInventoryItemInfo: emptySlotInfo(0, 0) } satisfies KEGS_DELETE_ITEM_ACK);
    if (r.deleted) this.persistItems(u, [], [req.m_iItemUID]);
    else this.persistItems(u, [r.info]);
    u.send(EV.EGS_DELETE_ITEM_ACK, { m_iOK: ERR.NET_OK, m_kInventoryItemInfo: r.info } satisfies KEGS_DELETE_ITEM_ACK);
    this.questHost(u).questItemInfoChanged(); // SendUpdateDropQuestItemByIngQuest
    if (r.info.m_cSlotCategory === ST.E_EQUIP) this.sendUpdateChangeEquippedItem(u, [r.info]);
  }

  /** GSUserInventory.cpp L961 EGS_USE_QUICK_SLOT_REQ + KInventory::UseQuickSlotItem (L4309) */
  private onUseQuickSlot(u: GSUser, req: KEGS_USE_QUICK_SLOT_REQ) {
    if (!u.verify(GS.ROOM)) return;
    const unit = u.unit;
    const r = unit?.inventory.useQuickSlot(req.m_sSlotID, this.templ, Date.now());
    if (!unit || !r) return u.send(EV.EGS_USE_QUICK_SLOT_ACK, { m_iOK: ERR.ERR_ITEM_08, m_InventorySlotInfo: emptySlotInfo(0, 0), m_ItemID: 0 } satisfies KEGS_USE_QUICK_SLOT_ACK);
    if (r.deleted !== null) this.persistItems(u, [], [r.deleted]);
    else this.persistItems(u, [r.info]);
    u.send(EV.EGS_USE_QUICK_SLOT_ACK, { m_iOK: ERR.NET_OK, m_InventorySlotInfo: r.info, m_ItemID: r.itemId } satisfies KEGS_USE_QUICK_SLOT_ACK);
    if (u.roomUid === 0n) return;
    unit.quests.countUseItem(this.questHost(u), u.dungeonGame.id + u.dungeonGame.difficulty, r.itemId);
    this.myRoom(u)?.useQuickSlotNot(unit.uid, r.itemId);
  }

  /** GSUserInventory.cpp L4760 EGS_SORT_CATEGORY_ITEM_REQ + KInventory::SortCategory (L13296) */
  private onSortCategory(u: GSUser, req: KEGS_SORT_CATEGORY_ITEM_REQ) {
    if (!this.verifyAck(u, EV.EGS_SORT_CATEGORY_ITEM_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    const now = Date.now();
    const ack = (a: KEGS_SORT_CATEGORY_ITEM_ACK) => u.send(EV.EGS_SORT_CATEGORY_ITEM_ACK, a);
    if (!unit) return ack({ m_iCategoryType: req.m_iCategoryType, m_vecUpdatedInventorySlot: [], m_iOK: ERR.ERR_UNKNOWN });
    if (now - u.lastSort < 3000) return ack({ m_iCategoryType: 0, m_vecUpdatedInventorySlot: [], m_iOK: ERR.ERR_SORT_CATEGORY_01 });
    u.lastSort = now;
    const r = unit.inventory.sortCategory(req.m_iCategoryType, this.unitCtx(unit), this.templ);
    if (r.slots.length > 0) this.persistItems(u, r.slots.filter(x => x !== 0n).map(x => unit.inventory.items.get(x)!));
    ack({ m_iCategoryType: req.m_iCategoryType, m_vecUpdatedInventorySlot: r.slots, m_iOK: r.iOK });
  }

  /** GetNextUpgradeInventoryED: the ED of expansion step n (EDInventoryExpand.lua), −1 = none */
  private inventoryExpandCost(unit: SelectedUnit): { iOK: number; ed: number } {
    if (!unit.inventory.isAbleToExpandSlot(SLOT_COUNT_ONE_LINE)) return { iOK: ERR.ERR_EXPAND_INVENTORY_ED_02, ed: 0 };
    const times = Math.trunc(unit.inventory.expandedSlotSize(ST.EQUIP) / SLOT_COUNT_ONE_LINE);
    const ed = this.gd.inventoryGradeED.get(times + 1) ?? -1;
    if (ed <= 0) return { iOK: ERR.ERR_EXPAND_INVENTORY_ED_03, ed: 0 };
    return { iOK: ERR.NET_OK, ed };
  }

  /** GSUserInventory.cpp L6128 EGS_GET_NEXT_INVENTORY_ED_REQ */
  private onGetNextInventoryED(u: GSUser) {
    if (!this.verifyAck(u, EV.EGS_GET_NEXT_INVENTORY_ED_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    if (!u.unit) return u.sendAckOK(EV.EGS_GET_NEXT_INVENTORY_ED_ACK, ERR.ERR_UNKNOWN);
    const c = this.inventoryExpandCost(u.unit);
    u.send(EV.EGS_GET_NEXT_INVENTORY_ED_ACK, { m_iOK: c.iOK, m_iED: c.ed } satisfies KEGS_GET_NEXT_BANK_ED_ACK);
  }

  /** GSUserInventory.cpp L6162 EGS_EXPAND_INVENTORY_ED_REQ + DBE_EXPAND_BANK_INVENTORY_ACK (L6023) */
  private onExpandInventoryED(u: GSUser) {
    if (!this.verifyAck(u, EV.EGS_EXPAND_INVENTORY_ED_ACK, GS.FIELD_MAP, GS.ROOM)) return;
    const unit = u.unit;
    if (!unit) return u.sendAckOK(EV.EGS_EXPAND_INVENTORY_ED_ACK, ERR.ERR_UNKNOWN);
    const c = this.inventoryExpandCost(unit);
    if (c.iOK !== ERR.NET_OK) return u.sendAckOK(EV.EGS_EXPAND_INVENTORY_ED_ACK, c.iOK);
    if (unit.ed < c.ed) return u.sendAckOK(EV.EGS_EXPAND_INVENTORY_ED_ACK, ERR.ERR_EXPAND_INVENTORY_ED_01);
    const inv = unit.inventory;
    const total = new Map<number, number>(EXPAND_CATEGORIES.map(cat => [cat, SLOT_COUNT_ONE_LINE + inv.expandedSlotSize(cat)]));
    try { this.game.setInventorySize(Number(unit.uid), total); } catch (e) {
      u.s.log.error('DBE_EXPAND_BANK_INVENTORY_REQ:', e);
      return u.sendAckOK(EV.EGS_EXPAND_INVENTORY_ED_ACK, ERR.ERR_ODBC_01);
    }
    unit.ed -= c.ed;
    const expanded = new Map<number, number>();
    for (const [cat, n] of total) expanded.set(cat, inv.expandSlot(cat, n - inv.expandedSlotSize(cat)));
    this.writeUnitInfoToDB(u);
    u.send(EV.EGS_EXPAND_INVENTORY_ED_ACK, { m_iOK: ERR.NET_OK, m_iED: unit.ed, m_mapExpandedCategorySlot: expanded } satisfies KEGS_EXPAND_BANK_SLOT_ED_ACK);
  }

  /** GSUserInventory.cpp L1183 EGS_REPAIR_ITEM_REQ + KInventory::RepairItem (L6539) */
  private onRepairItem(u: GSUser, req: KEGS_REPAIR_ITEM_REQ) {
    if (!u.verify(GS.ROOM, GS.FIELD_MAP)) return;
    const unit = u.unit;
    const fail = () => u.sendAckOK(EV.EGS_REPAIR_ITEM_ACK, ERR.ERR_ITEM_07);
    if (!unit) return fail();
    const inv = unit.inventory;
    const zero = inv.zeroEnduranceEquipped(req.m_vecItemUID);
    const cost = inv.repairCost(req.m_vecItemUID, this.templ);
    if (cost === undefined || unit.ed < cost) return fail();
    unit.ed -= cost;
    const slots = inv.repair(req.m_vecItemUID, this.templ);
    this.persistItems(u, slots);
    u.send(EV.EGS_REPAIR_ITEM_ACK, { m_iOK: ERR.NET_OK, m_iED: unit.ed, m_iAPoint: unit.apoint, m_vecInventorySlotInfo: slots } satisfies KEGS_REPAIR_ITEM_ACK);
    // L1262: in a dungeon room the room user info is refreshed and repaired zero-endurance equipment is announced
    if (u.state !== GS.ROOM || roomTypeOfUid(u.roomUid) !== RT.DUNGEON) return;
    const room = this.myRoom(u);
    if (!room) return;
    const info = this.roomUserInfo(u, unit);
    room.setUnitInfo(info);
    const fixed = slots.filter(x => zero.includes(x.m_iItemUID));
    if (fixed.length > 0) room.repairItemNot(unit.uid, fixed, info.m_kGameStat); // M5-8: the real game stat
  }
}
