/**
 * EGS_SELECT_UNIT: Query_SelectUnit (GSGameDBThread L421) + the GameDB/AccountDB ACK handlers
 * (GSUserGameCommon L592/L669) + OnAccountSelectUnitAck (GSUserFunction L2867) → the packets of
 * SendSelectUnitACK (L10866). Doc 09 §7.1 / §13.1–§13.3, doc 13 §5.
 *
 * The function is synchronous and does not touch the session: the caller performs the 6→7 state
 * transition and sends WORLD/GLOBAL_MISSION, 1..5_NOT and the ACK in that order (09 §13.8).
 *
 * v1 scope (documented in 09 §13.3 "TS v1"): no quest/mission templets (2_NOT m_vecQuest and 3_NOT
 * m_vecMission are sent empty, completed quests and titles are sent), no pets, guilds, couples,
 * friends, PC-bang, events, personal shops or buffs; equipment/skill stat bonuses are not added to
 * the play-status MaxHP (the base stat is used).
 */
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type {
  KUnitInfo, KLastPositionInfo, KSkillData, KUserSkillPageData, KInventoryItemInfo, KEGS_SELECT_UNIT_1_NOT, KEGS_SELECT_UNIT_2_NOT,
  KEGS_SELECT_UNIT_3_NOT, KEGS_SELECT_UNIT_4_NOT, KEGS_SELECT_UNIT_5_NOT, KGamePlayStatus, KStat, KUnitSkillData, KTitleInfo, KCompleteQuestInfo, KDungeonClearInfo, KTCClearInfo, KDungeonPlayInfo,
} from '../proto/gen/types';
import type { GameDB } from '../db/game';
import { type GameData, VMI, isBattleFieldID, isVillageMapID, isRestFieldID } from '../data/gamedata';
import { UserQuestManager } from './quest';
import type { UnitSkills } from './skill';
import { Inventory, itemInfoFromRow, ST, type ItemPosition } from './inventory';
import { pvpRankForClient } from './pvp';
import { fmtLocal, parseLocal, NO_DATE } from '../util/time';

/** SEnum::USER_AUTH_LEVEL::UAL_GM */
const UAL_GM = 2;
/** CXSLSkillTree::SI_ETC_WS_COMMON_LOVE */
export const SI_ETC_WS_COMMON_LOVE = 900;
/** KUserSkillTree::SKILL_SLOT_B_EXPIRATION_STATE */
export const SSBES = { EXPIRED: 0, NOT_EXPIRED: 1, PERMANENT: 2 } as const;
/** KUserStatistics::CGCT_SELECT_CHAR */
export const CGCT_SELECT_CHAR = 6;
/** KUserDungeonManager::HRLC_NORMAL */
const HRLC_NORMAL = 3;
/**
 * CXSLUnit::GetUnitClassToUnitType (XSLUnit.cpp L400) in the HK tree: every UNIT_CLASS maps to the
 * UNIT_TYPE of its name prefix, except the three UC_ADD_* classes, which are missing from the switch
 * (→ UT_NONE; HK 2014-03 has no Add yet).
 */
const UT_BY_CLASS = new Map<number, number>([
  // UT_ELSWORD 1, UT_ARME 2, UT_LIRE 3, UT_RAVEN 4, UT_EVE 5, UT_CHUNG 6, UT_ARA 7, UT_ELESIS 8
  [1, 1], [10, 1], [11, 1], [22, 1], [100, 1], [101, 1], [112, 1],
  [2, 2], [14, 2], [15, 2], [23, 2], [104, 2], [105, 2], [113, 2],
  [3, 3], [12, 3], [13, 3], [24, 3], [102, 3], [103, 3], [114, 3],
  [4, 4], [16, 4], [17, 4], [25, 4], [106, 4], [107, 4], [115, 4],
  [5, 5], [18, 5], [19, 5], [26, 5], [108, 5], [109, 5], [116, 5],
  [6, 6], [20, 6], [21, 6], [27, 6], [110, 6], [111, 6], [117, 6],
  [7, 7], [28, 7], [31, 7], [118, 7], [119, 7],
  [8, 8], [29, 8], [30, 8], [120, 8], [121, 8],
]);
export function unitTypeOf(unitClass: number): number { return UT_BY_CLASS.get(unitClass) ?? 0; }

/** P_GUnitPlayInfo_SEL: KGamePlayStatus::SetCharAbilType by unit type (GDB L627) */
export function charAbilType(unitClass: number): number {
  switch (unitTypeOf(unitClass)) {
    case 1: case 8: return 1; // UT_ELSWORD / UT_ELESIS → CAC_WSP
    case 6: return 2;         // UT_CHUNG → CAC_CANNON_BALL_COUNT
    case 7: return 3;         // UT_ARA → CAC_FORCE_POWER
    case 9: return 4;         // UT_ADD → CAC_NP_AND_MUTATION_AND_FORMATION_MODE (unreachable in HK)
    default: return 0;
  }
}

/** what the GS keeps about the selected unit (KGSUser members used by later handlers) */
export interface SelectedUnit {
  uid: bigint;
  unitClass: number;
  nick: string;
  level: number;
  exp: number;
  ed: number;
  /** GetPvpRankForClient */
  rank: number;
  titleId: number;
  lastPos: KLastPositionInfo;
  dungeonClear: Set<number>;
  inventory: Inventory;
  relationshipType: number;
  /** KUserAbuserManager::IsTradeBlockUnit + m_tReleaseTradeBlockTime (UGC L684–L698) */
  tradeBlock: boolean;
  releaseTradeBlock: number;
  /** KUserStatistics CGCT_SELECT_CHAR as read by Query_SelectUnit (incremented on success) */
  selectCharCount: number;
  // ---- used by GetRoomUserInfo / the room handlers (doc 11 §3.1) ----
  /** m_kStat (base stat of the unit class/level + DB bonus stat) */
  stat: KStat;
  /** KUnitInfo.m_UnitSkillData as sent in SELECT_UNIT_1_NOT (GetUnitInfo and GetRoomUserInfo fill it the same way) */
  skillData: KUnitSkillData;
  /** KUserPvpManager values (GetRoomUserInfo) */
  pvp: {
    officialMatch: number; rating: number; maxRating: number; winBeforeMatch: boolean; rankForServer: number; kFactor: number; redistribution: boolean;
    /** milestone 6 (doc 18 §5.4): KUserPvpManager m_iRPoint / m_iWin / m_iLose */
    rpoint: number; win: number; lose: number;
  };
  /** m_iNumResurrectionStone */
  resStone: number;
  /** GetSpirit() (EGS_STATE_CHANGE_GAME_START_NOT.m_iSpirit) */
  spirit: number;
  /** KUserDungeonManager henir reward count (normal) used by EGS_HENIR_REWARD_COUNT_NOT */
  henirNormal: number;
  // ---- milestone 2 (doc 14) ----
  /** the KUnitInfo of SELECT_UNIT_1_NOT, kept up to date for EGS_UPDATE_UNIT_INFO_NOT (GetUnitInfo) */
  info: KUnitInfo;
  /** KUserSpiritManager::IsSpiritUpdated */
  spiritUpdated: boolean;
  /** m_mapDungeonPlay (GDungeonPlay) */
  dungeonPlay: Map<number, KDungeonPlayInfo>;
  /** m_mapDungeonClear with the details (GDungeonClear) */
  dungeonClearInfo: Map<number, KDungeonClearInfo>;
  /** EXP / ED / level as last written to the DB (WriteUnitInfoToDB change values) */
  saved: { exp: number; ed: number; level: number; spirit: number };
  // ---- milestone 3 (doc 15) ----
  /** KUserSkillTree: pages, active page, slot B, unsealed skills */
  skill: UnitSkills;
  /** KUserQuestManager */
  quests: UserQuestManager;
  /** m_iAPoint (quest reward m_iSP) */
  apoint: number;
  // ---- milestone 4 (doc 16) ----
  /** KUserGameOption::IsDenyParty: m_cDenyParty == KDenyOptions::DOS_ON (0) */
  denyParty: boolean;
}

/** KUserDungeonManager::GetHenirRewardCountInfo (EGS_SELECT_UNIT_5_NOT / EGS_HENIR_REWARD_COUNT_NOT) */
export function henirRewardCount(normalUsed: number) {
  return { m_bUnLimited: false, m_iNormal: Math.max(0, HRLC_NORMAL - normalUsed), m_iPremium: 0, m_iEvent: 0, m_iPremiumMAX: 0, m_iEventMAX: 0 };
}

export interface SelectUnitContext {
  game: GameDB;
  gd: GameData;
  userUid: number;
  authLevel: number;
  p2p: { ip: string; port: number };
  /** guest accounts (m_bIsGuestUser) are not created by the TS server */
  guest: boolean;
  now: number;
}

export type SelectUnitResult =
  | { iOK: number; unit?: undefined }
  | {
      iOK: 0; unit: SelectedUnit; posFix: Map<bigint, ItemPosition>; lastPosChanged: boolean;
      not1: KEGS_SELECT_UNIT_1_NOT; not2: KEGS_SELECT_UNIT_2_NOT; not3: KEGS_SELECT_UNIT_3_NOT; not4: KEGS_SELECT_UNIT_4_NOT; not5: KEGS_SELECT_UNIT_5_NOT;
    };

/** CheckEnterTheVillage (GSUserFunction): GM always passes, otherwise CXSLMapData::CheckRequireData */
export function canEnterVillage(gd: GameData, authLevel: number, mapId: number, level: number, dungeonClear: ReadonlySet<number>) {
  if (authLevel >= UAL_GM) return { iOK: ERR.NET_OK as number, limitLevel: 0, requireDungeon: 0 };
  return gd.checkRequireData(mapId, level, dungeonClear);
}

const skill = (id = 0, lv = 0): KSkillData => ({ m_iSkillID: id, m_cSkillLevel: lv });

export function selectUnit(ctx: SelectUnitContext, unitUid: bigint): SelectUnitResult {
  const { game, gd, now } = ctx;
  const uid = Number(unitUid);
  if (!Number.isSafeInteger(uid) || uid <= 0) return { iOK: ERR.ERR_SELECT_UNIT_00 };

  // ---------------- GameDB: Query_SelectUnit (13 §5) ----------------
  const sel = game.gup_select_unit_new(uid, ctx.userUid);
  if (!sel) return { iOK: ERR.ERR_SELECT_UNIT_05 };
  if (sel.iOK === -10) return { iOK: ERR.ERR_SELECT_UNIT_07 };
  if (sel.iOK !== 0) return { iOK: ERR.ERR_SELECT_UNIT_00 };
  const info = game.gup_get_unit_info_by_unituid(uid);
  if (!info) return { iOK: ERR.ERR_SELECT_UNIT_00 };
  const ex = game.unitExtra(uid);
  if (!ex) return { iOK: ERR.ERR_SELECT_UNIT_05 };
  const pvp = game.P_GUnitPVP_Season2_GET(uid);
  if (!pvp) return { iOK: ERR.ERR_SELECT_UNIT_05 };
  const henir = game.gup_get_henir_reward_cnt(uid, now);
  if (!henir) return { iOK: ERR.ERR_SELECT_UNIT_05 };

  const pagesAvailable = Math.max(1, Math.min(255, ex.skill_pages));
  const activePage = Math.max(0, Math.min(255, ex.active_skill_page));

  const dungeonRows = game.gup_get_dungeon_clear(uid);
  const mapDungeonClear = new Map<number, KDungeonClearInfo>(dungeonRows.map(r => [r.dungeon_id, {
    m_iDungeonID: r.dungeon_id, m_iMaxScore: r.max_score, m_cMaxTotalRank: r.max_rank, m_wstrClearTime: fmtLocal(r.clear_time), m_bNew: false,
  }]));
  const dungeonClear = new Set(mapDungeonClear.keys());
  const mapDungeonPlay = new Map<number, KDungeonPlayInfo>(game.dungeonPlayList(uid).map(r => [r.dungeon_id, {
    m_iDungeonID: r.dungeon_id, m_iPlayTimes: r.play_times, m_iClearTimes: r.clear_times, m_bNew: false,
  }]));
  const mapTCClear = new Map<number, KTCClearInfo>(game.gup_get_tc_clear(uid).map(r => [r.tc_id, { m_iTCID: r.tc_id, m_wstrClearTime: fmtLocal(r.clear_time), m_bNew: false }]));

  // titles: several equipped → take all off, equip the first (gup_update_title_hang)
  let titleId = 0, resetTitle = false;
  const titleRows = game.gup_get_title_list(uid);
  for (const t of titleRows) {
    if (!t.equipped) continue;
    if (titleId !== 0) { resetTitle = true; continue; }
    titleId = t.title_id;
  }
  if (resetTitle) { game.gup_update_title_hang(uid, 0); game.gup_update_title_hang(uid, titleId); }
  // KUserTitleManager::InitTitle: end date → CTime; > 2040-01-01 = permanent. NULL end date = permanent.
  const INFINITY_TIME = parseLocal('2040-01-01 00:00:00')!;
  const PERMANENT_END = parseLocal('2050-01-01 00:00:00')!;
  const vecTitle: KTitleInfo[] = titleRows.map(t => {
    const end = t.end_date ?? PERMANENT_END;
    return { m_iTitleID: t.title_id, m_wstrEndDate: fmtLocal(end), m_kCTime: BigInt(end), m_bInfinity: INFINITY_TIME < end };
  });

  const vecSkillUnsealed = game.gup_get_unsealed_skill_info(uid);

  // skill pages (P_GSkill_New_SEL): a page number above the current count appends a page (original quirk)
  const pages: KUserSkillPageData[] = [];
  const newPage = (): KUserSkillPageData => ({
    m_aEquippedSkill: [skill(), skill(), skill(), skill()], m_aEquippedSkillSlotB: [skill(), skill(), skill(), skill()],
    m_usSkillPoint: 0, m_usCashSkillPoint: 0, m_vecUserSkillData: [],
  });
  for (const r of game.P_GSkill_New_SEL(uid)) {
    if (!(r.skill_id > 0 && r.level > 0)) continue;
    const d = { m_iSkillID: r.skill_id, m_cSkillLevel: r.level & 0xff, m_cSkillCSPoint: r.cs_point & 0xff };
    if (r.page > pages.length) { const p = newPage(); p.m_vecUserSkillData.push(d); pages.push(p); }
    else if (r.page > 0) pages[r.page - 1]!.m_vecUserSkillData.push(d);
  }
  while (pages.length < pagesAvailable) pages.push(newPage());

  // equipped slots A (P_GSkillSlot_New_SEL) / B (P_GSkillSlot2_New_SEL)
  const slotA = [0, 0, 0, 0], slotB = [0, 0, 0, 0];
  let slotBEnd = '';
  let any = false;
  for (const r of game.P_GSkillSlot_SEL(uid, 0)) {
    if (r.page < 1 || r.page > pages.length) continue;
    any = true;
    const ids = [r.s0, r.s1, r.s2, r.s3];
    ids.forEach((id, i) => { pages[r.page - 1]!.m_aEquippedSkill[i]!.m_iSkillID = id; if (r.page === activePage) slotA[i] = id; });
  }
  if (!any) {
    slotA.fill(0);
    for (let p = 1; p <= pages.length; p++) if (game.P_GSkillSlot_New_INS(uid, p) !== 0) return { iOK: ERR.ERR_SELECT_UNIT_05 };
  }
  any = false;
  for (const r of game.P_GSkillSlot_SEL(uid, 1)) {
    slotBEnd = r.end_date === null ? '' : fmtLocal(r.end_date); // FETCH into the same variable for every row
    if (r.page < 1 || r.page > pages.length) continue;
    any = true;
    const ids = [r.s0, r.s1, r.s2, r.s3];
    ids.forEach((id, i) => { pages[r.page - 1]!.m_aEquippedSkillSlotB[i]!.m_iSkillID = id; if (r.page === activePage) slotB[i] = id; });
  }
  if (!any) { slotB.fill(0); slotBEnd = NO_DATE; }

  const noteRows = game.gup_get_note(uid);
  const mapSkillNote = new Map<number, number>(noteRows.map(r => [r.page, r.memo_id]));
  const blacklist = game.gup_select_blacklist(uid).map(r => ({ m_iUnitUID: BigInt(r.target_uid), m_wstrNickName: r.nick }));
  // gup_get_Character_Count: m_mapCharGameCount is cleared before sending; only CGCT_SELECT_CHAR is used in v1
  const charCount = new Map<number, number>(game.gup_get_Character_Count(uid).map(r => [r.log_type, r.value]));
  // SetUnitQuest (doc 15 §2.2): GQuests → instances (unknown templets dropped), GQuestsComplete → completed list
  const quests = new UserQuestManager(gd.quests, unitUid);
  quests.load(game.gup_get_quest_list(uid), game.gup_get_quest_complete_lists(uid));
  const completeQuests: KCompleteQuestInfo[] = quests.completeList();

  // play status (P_GUnitPlayInfo_SEL; the row always exists) + cool times (P_GCoolTime_SEL)
  const status: KGamePlayStatus = make<KGamePlayStatus>('KGamePlayStatus', {
    m_iMaxHP: ex.max_hp, m_iCurHP: ex.cur_hp, m_iMaxMP: ex.max_mp, m_iCurMP: ex.cur_mp, m_iCurHyperGage: ex.hyper,
    m_cCharAbilType: charAbilType(info.unit_class), m_iCharAbilCount: ex.char_abil,
  });
  for (const c of game.P_GCoolTime_SEL(uid)) {
    if (c.type === 0) status.m_mapSkillCoolTime.set(c.slot, c.cooltime);
    else if (c.type === 1) status.m_mapQuickSlotCoolTime.set(c.slot, c.cooltime);
    else if (c.type === 2) status.m_mapRidingPetCoolTime.set(c.slot, c.cooltime);
  }

  // Query_GetInventory
  const sizeMap = new Map<number, number>(game.gup_get_inventory_size(uid).map(r => [r.category, r.slots]));
  const dbItems = new Map<bigint, KInventoryItemInfo>();
  for (const r of game.P_GItem_ItemList_SEL(uid)) {
    if (r.slot_category === ST.PET) continue; // pet inventories: no pets in v1 (items of unknown pets are dropped, 09 §13.2)
    const it = itemInfoFromRow(r);
    dbItems.set(it.m_iItemUID, it);
  }

  // ---------------- GS: DBE_GAME_SELECT_UNIT_ACK (UGC L592) ----------------
  if (info.nick === '__DELETED__') return { iOK: ERR.ERR_SELECT_UNIT_06 };
  const lastPos: KLastPositionInfo = { m_iMapID: ex.map_id, m_ucLastTouchLineIndex: ex.last_touch_line & 0xff, m_usLastPosValue: ex.last_pos_value & 0xffff, m_bIgnoreLastTouch: false };
  if (gd.isBossFieldID(lastPos.m_iMapID)) {
    lastPos.m_iMapID = gd.possibleEnterVillageMapID(info.level, dungeonClear); // DB level, before the recompute
    lastPos.m_bIgnoreLastTouch = true;
  }

  // ---------------- GS: DBE_ACCOUNT_SELECT_UNIT_ACK (UGC L669) ----------------
  const sv = gd.sysVal;
  const releaseTradeBlock = sel.createDate + sv.newUnitTradeBlockDay * 86400;
  const tradeBlock = sv.newUnitTradeBlock
    && ((sv.newUnitTradeBlockDay !== 0 && now < releaseTradeBlock) || (sv.newUnitTradeBlockUnitClass !== 0 && info.unit_class < sv.newUnitTradeBlockUnitClass));

  // ---------------- OnAccountSelectUnitAck (GSUserFunction L2867) ----------------
  if (!gd.unitTemplets.has(info.unit_class)) return { iOK: ERR.ERR_SELECT_UNIT_01 };
  const level = gd.checkLevelUp(1, info.exp);
  const st = gd.unitStat(info.unit_class, level);
  const stat = { m_iBaseHP: info.base_hp + st.hp, m_iAtkPhysic: info.atk_p + st.atkP, m_iAtkMagic: info.atk_m + st.atkM, m_iDefPhysic: info.def_p + st.defP, m_iDefMagic: info.def_m + st.defM };
  // ED < 0 → abuser registration (log only in v1); m_iRealDataED is the same column here, so no mismatch kick

  // last position (step 6)
  const origPos = { ...lastPos };
  const enter = (m: number) => canEnterVillage(gd, ctx.authLevel, m, level, dungeonClear).iOK === ERR.NET_OK;
  const fallback = (): KLastPositionInfo => {
    let m = gd.possibleEnterVillageMapID(level, dungeonClear);
    if (!enter(m)) m = gd.defaultMapID;
    return { m_iMapID: m, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0, m_bIgnoreLastTouch: false };
  };
  let pos = lastPos;
  if (pos.m_iMapID === VMI.TUTORIAL) {
    // kept
  } else if (isBattleFieldID(pos.m_iMapID)) {
    // 99 U8: no battle fields in v1 → RETURN_VILLAGE_ID (BattleFieldData.lua), then the village rules
    const rv = gd.battleFields.get(pos.m_iMapID)?.returnVillage ?? 0;
    pos = rv > 0 && enter(rv) ? { m_iMapID: rv, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0, m_bIgnoreLastTouch: false } : fallback();
  } else if (isVillageMapID(pos.m_iMapID) || isRestFieldID(pos.m_iMapID)) {
    if (!enter(pos.m_iMapID)) pos = fallback();
  } else {
    pos = { m_iMapID: gd.defaultMapID, m_ucLastTouchLineIndex: 0, m_usLastPosValue: 0, m_bIgnoreLastTouch: false };
  }
  const lastPosChanged = pos.m_iMapID !== origPos.m_iMapID || pos.m_ucLastTouchLineIndex !== origPos.m_ucLastTouchLineIndex || pos.m_usLastPosValue !== origPos.m_usLastPosValue;

  // inventory Init (step 7)
  const inventory = new Inventory();
  const posFix = inventory.init(sizeMap, dbItems);
  const equippedMap = inventory.equippedMap();
  const equippedByUid = new Map<bigint, KInventoryItemInfo>([...equippedMap.values()].map(it => [it.m_iItemUID, it]));

  // skill tree (step 9): SP/CSP per page, the active page's values go to KUnitInfo
  const initSP = gd.initSkillPoint(level);
  const maxCS = Math.max(0, ex.max_cs_point);
  pages.forEach(p => {
    const used = gd.usedSkillPoints(p.m_vecUserSkillData.map(s => ({ id: s.m_iSkillID, level: s.m_cSkillLevel, cs: s.m_cSkillCSPoint })), maxCS);
    p.m_usSkillPoint = Math.max(0, initSP - used.sp) & 0xffff;
    p.m_usCashSkillPoint = Math.max(0, maxCS - used.cs) & 0xffff;
  });
  const active = activePage >= 1 && activePage <= pages.length ? pages[activePage - 1]! : undefined;
  const learned = new Map<number, number>((active?.m_vecUserSkillData ?? []).map(s => [s.m_iSkillID, s.m_cSkillLevel]));
  const relationshipType = 0; // RT_SOLO: no couples in v1
  const equipped = (ids: number[]) => ids.map(id => skill(id, id === SI_ETC_WS_COMMON_LOVE ? relationshipType : (learned.get(id) ?? 0)));
  const slotBEndTime = parseLocal(slotBEnd) ?? parseLocal(NO_DATE)!;
  const slotBState = now >= slotBEndTime ? SSBES.EXPIRED : slotBEndTime - now > 365 * 86400 ? SSBES.PERMANENT : SSBES.NOT_EXPIRED;

  const rank = pvpRankForClient(pvp.official_match, pvp.rank);
  const kUnitInfo = make<KUnitInfo>('KUnitInfo', {
    m_iOwnerUserUID: BigInt(ctx.userUid), m_nUnitUID: unitUid, m_uiKNMSerialNum: 0, m_cUnitClass: info.unit_class, m_wstrNickName: info.nick,
    m_wstrIP: ctx.p2p.ip, m_usPort: ctx.p2p.port, m_iED: info.ed, m_ucLevel: level, m_iEXP: info.exp,
    m_iOfficialMatchCnt: pvp.official_match, m_iRating: pvp.rating, m_iMaxRating: pvp.max_rating, m_iRPoint: pvp.rpoint, m_iAPoint: pvp.apoint,
    m_bIsWinBeforeMatch: !!pvp.win_before, m_cRank: rank, m_fKFactor: pvp.kfactor, m_bIsRedistributionUser: !!pvp.redistribution, m_iPastSeasonWin: pvp.past_season_win,
    m_iSPoint: active?.m_usSkillPoint ?? 0, m_iCSPoint: active?.m_usCashSkillPoint ?? 0, m_iMaxCSPoint: maxCS,
    m_wstrCSPointEndDate: ex.cs_end === null ? NO_DATE : fmtLocal(ex.cs_end),
    m_nNowBaseLevelEXP: gd.requireTotalExp(level), m_nNextBaseLevelEXP: gd.requireTotalExp(level + 1), m_nStraightVictories: 0,
    m_kStat: stat, m_kLastPos: pos, m_iWin: pvp.win, m_iLose: pvp.lose,
    m_mapDungeonClear: mapDungeonClear, m_mapDungeonPlay: mapDungeonPlay, m_mapTCClear: mapTCClear, m_mapEquippedItem: equippedMap,
    m_UnitSkillData: {
      m_aEquippedSkill: equipped(slotA), m_aEquippedSkillSlotB: equipped(slotB),
      m_wstrSkillSlotBEndDate: slotBEnd === '' ? NO_DATE : fmtLocal(slotBEndTime), m_cSkillSlotBExpirationState: slotBState,
      m_vecPassiveSkill: [...learned.entries()].sort((a, b) => a[0] - b[0]).map(([id, lv]) => skill(id, lv)),
      m_vecGuildPassiveSkill: [], m_vecSkillNote: [...mapSkillNote.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]),
      m_nActiveSkillPagesNumber: activePage, m_nTheNumberOfSkillPagesAvailable: pagesAvailable,
    },
    m_iSpiritMax: gd.spiritMax, m_iSpirit: info.spirit, m_bIsGameBang: false, m_iPcBangType: -1, m_iTitleID: titleId,
    m_wstrLastLoginTime: sel.lastLogin === null ? '' : fmtLocal(sel.lastLogin),
    m_iNewYearMissionStepID: -1,
  });

  // play status Init (KUserUnitManager::Init with m_kGameStat ≈ m_kStat in v1)
  if (status.m_iMaxHP <= 0) { status.m_iMaxMP = 300; status.m_iCurMP = 300; status.m_iMaxHP = stat.m_iBaseHP; status.m_iCurHP = stat.m_iBaseHP; }
  else status.m_iMaxHP = stat.m_iBaseHP;

  // step 13: guest account above the level limit (the TS server has no guest accounts)
  if (ctx.guest && level > sv.guestUserLimitLevel) return { iOK: ERR.ERR_GUEST_USER_02 };

  const unit: SelectedUnit = {
    uid: unitUid, unitClass: info.unit_class, nick: info.nick, level, exp: info.exp, ed: info.ed, rank, titleId,
    lastPos: pos, dungeonClear, inventory, relationshipType, tradeBlock, releaseTradeBlock,
    selectCharCount: charCount.get(CGCT_SELECT_CHAR) ?? 0,
    stat, skillData: kUnitInfo.m_UnitSkillData,
    pvp: {
      officialMatch: pvp.official_match, rating: pvp.rating, maxRating: pvp.max_rating, winBeforeMatch: !!pvp.win_before,
      rankForServer: pvp.rank, kFactor: pvp.kfactor, redistribution: !!pvp.redistribution, rpoint: pvp.rpoint, win: pvp.win, lose: pvp.lose,
    },
    resStone: ex.res_stone, spirit: info.spirit, henirNormal: henir.normal,
    info: kUnitInfo, spiritUpdated: !!info.spirit_updated, dungeonPlay: mapDungeonPlay, dungeonClearInfo: mapDungeonClear,
    saved: { exp: info.exp, ed: info.ed, level, spirit: info.spirit },
    skill: {
      pages, active: activePage, available: pagesAvailable, maxCS, unsealed: new Set(vecSkillUnsealed), slotBEnd: slotBEndTime,
      slotBEndText: kUnitInfo.m_UnitSkillData.m_wstrSkillSlotBEndDate, slotBState, notes: mapSkillNote,
    },
    quests, apoint: pvp.apoint,
    denyParty: (ex.deny_opt ?? new Uint8Array([1, 1, 1, 1, 0, 0]))[2] === 0,
  };

  const not1 = make<KEGS_SELECT_UNIT_1_NOT>('KEGS_SELECT_UNIT_1_NOT', {
    m_iOK: ERR.NET_OK, m_kUnitInfo: kUnitInfo, m_wstrUnitCreateDate: fmtLocal(sel.createDate), m_iRealDataED: info.ed,
    m_wstrUnitLastLoginDate: sel.lastLogin === null ? '' : fmtLocal(sel.lastLogin),
    m_mapInventorySlotSize: inventory.slotSizeMap(), m_mapItem: equippedByUid,
    m_iNumResurrectionStone: ex.res_stone, m_iNumAutoPaymentResStone: ex.res_autopay,
    m_wstrAutoPayResStoneLastDate: ex.res_autopay_date === null ? '' : fmtLocal(ex.res_autopay_date),
    m_vecUserSkillPageData: pages, m_vecSkillUnsealed: vecSkillUnsealed,
    m_cSkillNoteMaxPageNum: ex.note_max_page, m_mapSkillNote: mapSkillNote,
    // SendSelectUnitACK copies the system values (KGameSysVal), not the unit's own state
    m_bIsNewUnitTradeBlock: sv.newUnitTradeBlock, m_iNewUnitTradeBlockDay: sv.newUnitTradeBlockDay, m_iNewUnitTradeBlockUnitClass: sv.newUnitTradeBlockUnitClass,
  });
  const not2 = make<KEGS_SELECT_UNIT_2_NOT>('KEGS_SELECT_UNIT_2_NOT', { m_iOK: ERR.NET_OK, m_vecQuest: quests.questList(), m_vecCompletQuest: completeQuests });
  const not3 = make<KEGS_SELECT_UNIT_3_NOT>('KEGS_SELECT_UNIT_3_NOT', { m_iOK: ERR.NET_OK, m_vecMission: [], m_vecTitle: vecTitle });
  const deny = ex.deny_opt ?? new Uint8Array(6);
  const not4 = make<KEGS_SELECT_UNIT_4_NOT>('KEGS_SELECT_UNIT_4_NOT', {
    m_iOK: ERR.NET_OK, m_vecChatBlackList: blacklist,
    m_kDenyOptions: {
      m_cDenyFriendShip: deny[0] ?? 1, m_cDenyInviteGuild: deny[1] ?? 1, m_cDenyParty: deny[2] ?? 1, m_cDenyPersonalTrade: deny[3] ?? 1,
      m_cDenyRequestCouple: deny[4] ?? 0, m_cDenyInvitePracticePVP: deny[5] ?? 0,
    },
    m_bIsRecommend: false, m_iRecommendUnitUID: BigInt(info.recommend_unit_uid),
    m_kGamePlayStatus: { m_vecGamePlayStatus: [status] },
  });
  const not5 = make<KEGS_SELECT_UNIT_5_NOT>('KEGS_SELECT_UNIT_5_NOT', {
    m_iOK: ERR.NET_OK, m_bIsSpiritUpdated: !!info.spirit_updated, m_mapCharGameCount: new Map(),
    m_PacketHenirRewardCount: henirRewardCount(henir.normal),
    // GSContentManager:SetEnableCashShop( True ) (ServerResource/TW/ContentData.lua)
    m_bCashShopOpen: true, m_bFirstSelect: (charCount.get(CGCT_SELECT_CHAR) ?? 0) === 0,
  });
  return { iOK: 0, unit, posFix, lastPosChanged, not1, not2, not3, not4, not5 };
}
