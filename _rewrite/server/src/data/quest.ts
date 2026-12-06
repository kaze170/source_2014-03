/**
 * Quest templets (Common/X2Data/XSLQuestManager.cpp; client scripts FieldQuest.lua / FieldSubQuest.lua extracted to
 * `_rewrite/data/gamedata/FieldQuest.json` / `FieldSubQuest.json`). Doc 15 §2.
 *
 * Loader rules kept from the C++ (AddQuestTemplet_LUA / AddSubQuestTemplet_LUA):
 *   - the id lists (m_eDungeonID, m_eKillNPCID, m_eVillageID, m_eFieldID, m_iEnable*) keep only values > 0;
 *   - m_vecAcceptRewardItem keeps entries with id ≠ 0 and quantity ≠ 0;
 *   - m_vecSubQuest_Group: group index (1-based) → sub-quest ids > 0;
 *   - a quest without sub quests is not registered (doc 15 D2), a duplicate id keeps the first.
 */

type Tbl = Record<string, unknown>;
type Call = [string, ...unknown[]];

/** CXSLQuestManager::QUEST_TYPE */
export const QT = { NORMAL: 0, EVENT: 1, CHANGE_JOB: 2, SKILL: 3, PCBANG: 4, EPIC: 5 } as const;
/** CXSLQuestManager::QUEST_REPEAT_TYPE */
export const QRT = { NORMAL: 0, DAY: 1, REPEAT: 2 } as const;
/** CXSLQuestManager::SUB_QUEST_TYPE (the ones v1 handles; others never progress) */
export const SQT = {
  NPC_TALK: 1, NPC_HUNT: 2, ITEM_COLLECTION: 3, QUEST_ITEM_COLLECTION: 4, DUNGEON_TIME: 5, DUNGEON_RANK: 6, DUNGEON_DAMAGE: 7,
  DUNGEON_CLEAR_COUNT: 8, PVP_PLAY: 9, PVP_WIN: 10, PVP_KILL: 11, USE_SKILL_POINT: 18, ITEM_USE: 22, VISIT_VILLAGE: 24, VISIT_FIELD: 25,
  VISIT_DUNGEON: 26, FIND_NPC: 27, SUITABLE_LEVEL_DUNGEON_CLEAR: 32, LEARN_NEW_SKILL: 36,
} as const;
/** CXSLQuestManager::QE_DAILY_REPEAT_HOUR */
export const QE_DAILY_REPEAT_HOUR = 6;
/** KUserQuestManager::MAX_ING_QUEST_NUM */
export const MAX_ING_QUEST_NUM = 30;
/** CXSLUnitManager::NUI_BILLBOARD */
export const NUI_BILLBOARD = 10025;
/** CXSLDungeon::DM_INVALID */
export const DM_INVALID = 0;

export interface QuestItem { itemId: number; quantity: number; period: number; socket: number }

export interface QuestTemplet {
  id: number;
  type: number;
  repeatType: number;
  startNPC: number;
  endNPC: number;
  pcBang: boolean;
  timeEvent: boolean;
  playLevel: number;
  randomGroup: number;
  afterQuests: number[];
  subQuests: number[];
  /** m_mapSubQuestGroup: group (1..) → sub-quest ids */
  subGroups: Map<number, number[]>;
  acceptItems: Map<number, number>;
  cond: {
    unitType: number; unitClasses: Set<number>; level: number; limitLevel: number; beforeQuests: number[]; notBeforeQuests: number[];
    enableVillage: Set<number>; enableDungeon: Set<number>; enableField: Set<number>;
  };
  reward: { ed: number; exp: number; sp: number; changeUnitClass: number; items: QuestItem[] };
  select: { count: number; items: QuestItem[] };
}

export interface SubQuestTemplet {
  id: number;
  clearType: number;
  talkNPC: number;
  villages: Set<number>;
  killNPCs: Set<number>;
  killNum: number;
  dungeons: Set<number>;
  fields: Set<number>;
  upperDifficulty: boolean;
  dungeonMode: number;
  itemId: number;
  collectionNum: number;
  dropRate: number;
  clearTime: number;
  rank: number;
  damage: number;
  clearCount: number;
  learnNewSkillCount: number;
  spUseCount: number;
  /** SQT_ITEM_USE (XSLQuestManager.cpp L1342): m_listUseItemID (ids > 0) / m_iUseItemCnt */
  useItems: number[];
  useItemNum: number;
}

const num = (t: Tbl | undefined, k: string, d: number): number => {
  const v = t?.[k];
  return typeof v === 'number' ? Math.trunc(v) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d;
};
const flt = (t: Tbl | undefined, k: string, d: number): number => { const v = t?.[k]; return typeof v === 'number' ? v : d; };
const bool = (t: Tbl | undefined, k: string): boolean => num(t, k, 0) !== 0;
/** Lua array (an empty Lua table is extracted as {}) */
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const ids = (v: unknown): number[] => {
  if (typeof v === 'number') return v > 0 ? [Math.trunc(v)] : [];
  return arr(v).map(x => (typeof x === 'number' ? Math.trunc(x) : 0)).filter(x => x > 0);
};
const items = (v: unknown): QuestItem[] => arr(v).map(x => x as Tbl).map(x => ({
  itemId: num(x, 'm_iItemID', 0), quantity: num(x, 'm_iQuantity', 0), period: num(x, 'm_iPeriod', 0), socket: num(x, 'm_sSocketOption', 0),
})).filter(x => x.itemId > 0);

export class QuestData {
  readonly quests = new Map<number, QuestTemplet>();
  readonly subQuests = new Map<number, SubQuestTemplet>();
  /** GetEpicQuestTempletList (id order) */
  epicList: QuestTemplet[] = [];
  /** GetExistBeforeEpicQuestTempletList: epic quests with at least one before-quest */
  epicWithBefore: QuestTemplet[] = [];

  load(questCalls: Call[], subCalls: Call[]) {
    for (const [m, t0] of subCalls) {
      if (m !== 'AddSubQuestTemplet_LUA') continue;
      const t = t0 as Tbl;
      const id = num(t, 'm_iID', 0);
      if (id <= 0 || this.subQuests.has(id)) continue;
      const c = (t['m_ClearCondition'] ?? {}) as Tbl;
      this.subQuests.set(id, {
        id, clearType: num(t, 'm_eClearType', 0), talkNPC: num(c, 'm_eTalkNPCID', 0), villages: new Set(ids(c['m_eVillageID'])),
        killNPCs: new Set(ids(c['m_eKillNPCID'])), killNum: num(c, 'm_iKillNum', 0), dungeons: new Set(ids(c['m_eDungeonID'])),
        fields: new Set(ids(c['m_eFieldID'])), upperDifficulty: bool(c, 'm_bUpperDifficulty'), dungeonMode: num(c, 'm_eDungeonMode', DM_INVALID),
        itemId: num(c, 'm_iCollectionItemID', 0), collectionNum: num(c, 'm_iCollectionItemNum', 0), dropRate: flt(c, 'm_fQuestItemDropRate', 0),
        clearTime: num(c, 'm_iDungeonClearTime', 0), rank: num(c, 'm_eDungeonRank', 0), damage: num(c, 'm_iDungeonDamage', 0),
        clearCount: num(c, 'm_iDungeonClearCount', -1), learnNewSkillCount: num(c, 'm_iLearnNewSkillCount', 0), spUseCount: num(c, 'm_iSpUseCount', 0),
        useItems: ids(c['m_listUseItemID']), useItemNum: num(c, 'm_iUseItemCnt', 0),
      });
    }
    for (const [m, t0] of questCalls) {
      if (m !== 'AddQuestTemplet_LUA') continue;
      const t = t0 as Tbl;
      const id = num(t, 'm_iID', 0);
      if (id <= 0 || this.quests.has(id)) continue;
      const subQuests = ids(t['m_vecSubQuest']);
      if (subQuests.length === 0) continue;
      const qc = (t['QuestCondition'] ?? {}) as Tbl, rw = (t['Reward'] ?? {}) as Tbl, sr = (t['SelectReward'] ?? {}) as Tbl;
      const subGroups = new Map<number, number[]>();
      arr(t['m_vecSubQuest_Group']).forEach((g, i) => { const v = ids(g); if (v.length) subGroups.set(i + 1, v); });
      const acceptItems = new Map<number, number>();
      for (const x of arr(t['m_vecAcceptRewardItem'])) {
        const iid = num(x as Tbl, 'm_iItemID', 0), q = num(x as Tbl, 'm_iQuantity', 0);
        if (iid !== 0 && q !== 0 && !acceptItems.has(iid)) acceptItems.set(iid, q);
      }
      this.quests.set(id, {
        id, type: num(t, 'm_eQuestType', 0), repeatType: num(t, 'm_eRepeatType', 0), startNPC: num(t, 'm_eStartNPCID', 0), endNPC: num(t, 'm_eEndNPCID', 0),
        pcBang: bool(t, 'm_bIsPcBang'), timeEvent: bool(t, 'm_bIsTimeEvent'), playLevel: num(t, 'm_iPlayLevel', 0), randomGroup: num(t, 'm_iRandomGroupID', 0),
        afterQuests: ids(t['m_iAfterQuestID']), subQuests, subGroups, acceptItems,
        cond: {
          unitType: num(qc, 'm_eUnitType', 0), unitClasses: new Set(ids(qc['m_eUnitClass'])), level: num(qc, 'm_iLevel', 0), limitLevel: num(qc, 'm_iLimitLevel', -1),
          beforeQuests: ids(qc['m_vecBeforeQuestID']), notBeforeQuests: ids(qc['m_iNotBeforeQuestID']),
          enableVillage: new Set(ids(qc['m_iEnableVillage'])), enableDungeon: new Set(ids(qc['m_iEnableDungeon'])), enableField: new Set(ids(qc['m_iEnableField'])),
        },
        reward: { ed: num(rw, 'm_iED', 0), exp: num(rw, 'm_iEXP', 0), sp: num(rw, 'm_iSP', 0), changeUnitClass: num(rw, 'm_eChangeUnitClass', 0), items: items(rw['m_vecItem']) },
        select: { count: num(sr, 'm_iSelectionCount', 0), items: items(sr['m_vecSelectItem']) },
      });
    }
    const sorted = [...this.quests.values()].sort((a, b) => a.id - b.id);
    this.epicList = sorted.filter(q => q.type === QT.EPIC);
    this.epicWithBefore = this.epicList.filter(q => q.cond.beforeQuests.length > 0);
  }

  quest(id: number) { return this.quests.get(id); }
  sub(id: number) { return this.subQuests.get(id); }

  /** CheckValidDungeonID: the sub quest names at least one dungeon */
  checkValidDungeonID(subId: number): boolean { return (this.subQuests.get(subId)?.dungeons.size ?? 0) > 0; }

  /** IsExistDungeonInSubQuest (L1566): upper difficulty = same dungeon (id / 10) and script difficulty ≤ the played one */
  isExistDungeonInSubQuest(subId: number, dungeonIdAndDif: number, upper: boolean): boolean {
    const s = this.subQuests.get(subId);
    if (!s) return false;
    if (!upper) return s.dungeons.has(dungeonIdAndDif);
    const ud = Math.trunc(dungeonIdAndDif / 10), uf = dungeonIdAndDif % 10;
    for (const d of s.dungeons) if (Math.trunc(d / 10) === ud && d % 10 <= uf) return true;
    return false;
  }

  /** GetQuestConditionItemList: the items the ITEM / QUEST_ITEM collection sub quests take away on completion */
  conditionItems(questId: number): Map<number, number> {
    const out = new Map<number, number>();
    const q = this.quests.get(questId);
    if (!q) return out;
    for (const sid of q.subQuests) {
      const s = this.subQuests.get(sid);
      if (!s || (s.clearType !== SQT.ITEM_COLLECTION && s.clearType !== SQT.QUEST_ITEM_COLLECTION) || s.itemId <= 0 || s.collectionNum <= 0) continue;
      out.set(s.itemId, (out.get(s.itemId) ?? 0) + s.collectionNum);
    }
    return out;
  }

  /** the group of a sub quest in its quest (0 = none) */
  groupOf(q: QuestTemplet, subId: number): number {
    for (const [g, v] of q.subGroups) if (v.includes(subId)) return g;
    return 0;
  }
}

export const isCollectionType = (t: number) => t === SQT.ITEM_COLLECTION || t === SQT.QUEST_ITEM_COLLECTION;
