/**
 * KUserQuestManager (GameServer/UserQuestManager.cpp) for v1 — doc 15 §2 (U15 / U17).
 *
 * One instance per selected unit. The GS side (gameserver.ts) implements {@link QuestHost}: unit values, the
 * inventory, packets, the DB and the reward / job-change application of Handler_DBE_QUEST_COMPLETE_ACK.
 *
 * U17 (doc 15 D1): every change of a quest instance is written to GQuests at once (gup_update_quest) instead of
 * only in WriteUnitInfoToDB.
 */
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type {
  KQuestInstance, KSubQuestInstance, KCompleteQuestInfo, KEGS_NEW_QUEST_REQ, KEGS_QUEST_COMPLETE_REQ, KEGS_QUEST_COMPLETE_ACK,
  KEGS_UPDATE_UNIT_INFO_NOT, KInventoryItemInfo, KSubQuestInfo, KQuestAck, KEGS_ALL_COMPLETED_QUEST_COMPLETE_ACK,
} from '../proto/gen/types';
import { QuestData, QT, QRT, SQT, MAX_ING_QUEST_NUM, NUI_BILLBOARD, DM_INVALID, QE_DAILY_REPEAT_HOUR, isCollectionType, type QuestTemplet, type SubQuestTemplet, type QuestItem } from '../data/quest';
import { HK_OFFSET_SEC } from '../util/time';
import { isTutorialDungeon } from '../data/dungeon';

/** the DB calls of the quest manager (db/game.ts) */
export interface QuestDB {
  gup_create_quest(unitUid: number, questId: number, clear: number[]): void;
  gup_update_quest(unitUid: number, questId: number, clear: number[]): void;
  gup_delete_quest(unitUid: number, questId: number): number;
}

/** what Handler_EGS_QUEST_COMPLETE_REQ hands to the GS for the DB step + Handler_DBE_QUEST_COMPLETE_ACK */
export interface CompletePlan {
  templet: QuestTemplet;
  /** item rewards (fixed + selected), first entry per id wins (std::map insert) */
  rewards: QuestItem[];
  /** GetQuestConditionItemList: collection items taken away */
  conditionItems: Map<number, number>;
  /** the new unit class when this is a job-change quest */
  changeClass: number | null;
  repeat: boolean;
}

export interface QuestHost {
  readonly unitUid: bigint;
  readonly db: QuestDB;
  level(): number;
  unitClass(): number;
  unitType(): number;
  mapId(): number;
  /** the dungeon of the current dungeon room (id + difficulty, mode) or null */
  roomDungeon(): { idAndDif: number; mode: number } | null;
  /** IsEnoughItemExistOnlyInventory / GetQuantity */
  countItem(itemId: number): number;
  /** IsExistInventoryItemWithBank */
  hasItem(itemId: number): boolean;
  /** IsEnoughSpaceExist */
  enoughSpace(items: Map<number, number>): boolean;
  /** insert the accept-time items; returns the changed slots (undefined = failed) */
  insertAcceptItems(items: Map<number, number>): KInventoryItemInfo[] | undefined;
  /** DB step + reward / job-change application; returns the error or the update info of the ACK */
  completeQuest(plan: CompletePlan): { iOK: number; update?: KEGS_UPDATE_UNIT_INFO_NOT; date?: number; after?: () => void };
  send(id: number, body?: unknown): void;
  /** SendUpdateDropQuestItemByIngQuest (ERM_SET_QUEST_ITEM_INFO_NOT to the room) */
  questItemInfoChanged(): void;
  now(): number;
  log(msg: string): void;
}

/** a quest instance as the client sees it */
const cloneInst = (q: KQuestInstance): KQuestInstance => ({ ...q, m_vecSubQuestInstance: q.m_vecSubQuestInstance.map(s => ({ ...s })) });

export class UserQuestManager {
  /** m_mapQuesting (std::map: id order) */
  readonly questing = new Map<number, KQuestInstance>();
  /** m_mapCompleteQuest */
  readonly completed = new Map<number, KCompleteQuestInfo>();
  /** EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ in progress */
  private auto: { queue: KEGS_QUEST_COMPLETE_REQ[]; results: KEGS_QUEST_COMPLETE_ACK[] } | null = null;

  constructor(readonly data: QuestData, readonly unitUid: bigint) {}

  // ------------------------------------------------------------------------------------------------
  // SetUnitQuest (L35): DB rows → instances; success flags recomputed from the clear data

  load(rows: { quest_id: number; c0: number; c1: number; c2: number; c3: number; c4: number }[], complete: { quest_id: number; complete_date: number }[]) {
    this.questing.clear();
    this.completed.clear();
    for (const r of complete) this.completed.set(r.quest_id, { m_iQuestID: r.quest_id, m_iCompleteCount: 1, m_tCompleteDate: BigInt(r.complete_date) });
    for (const r of rows) {
      const t = this.data.quest(r.quest_id);
      if (!t || t.timeEvent) continue; // IsEnableEventQuest: no time events in v1
      const c = [r.c0, r.c1, r.c2, r.c3, r.c4];
      const subs: KSubQuestInstance[] = [];
      t.subQuests.forEach((sid, i) => {
        const s = this.data.sub(sid);
        if (!s) return;
        const clear = (c[i] ?? 0) & 0xff;
        subs.push({ m_iID: sid, m_ucClearData: clear, m_bIsSuccess: this.isSuccess(s, clear) });
      });
      this.questing.set(t.id, { m_iID: t.id, m_OwnorUnitUID: this.unitUid, m_vecSubQuestInstance: subs });
    }
    this.sortQuesting();
  }

  /** the success rule of SetUnitQuest per clear type */
  private isSuccess(s: SubQuestTemplet, clear: number): boolean {
    switch (s.clearType) {
      case SQT.DUNGEON_TIME: case SQT.NPC_TALK: case SQT.VISIT_VILLAGE: case SQT.VISIT_FIELD: case SQT.VISIT_DUNGEON: case SQT.FIND_NPC:
        return clear !== 0;
      case SQT.DUNGEON_DAMAGE: return clear !== 0 && clear <= s.damage;
      case SQT.DUNGEON_CLEAR_COUNT: case SQT.DUNGEON_RANK: case SQT.SUITABLE_LEVEL_DUNGEON_CLEAR:
        return clear !== 0 && clear >= this.clearCount(s);
      case SQT.NPC_HUNT: return clear >= s.killNum;
      case SQT.ITEM_COLLECTION: case SQT.QUEST_ITEM_COLLECTION: return clear >= s.collectionNum;
      case SQT.USE_SKILL_POINT: return clear !== 0 && clear >= Math.max(1, s.spUseCount);
      case SQT.LEARN_NEW_SKILL: return clear !== 0 && clear >= Math.max(1, s.learnNewSkillCount);
      default: return false;
    }
  }

  private clearCount(s: SubQuestTemplet) { return s.clearCount > 0 ? s.clearCount : 1; }

  private sortQuesting() {
    const v = [...this.questing.entries()].sort((a, b) => a[0] - b[0]);
    this.questing.clear();
    for (const [k, q] of v) this.questing.set(k, q);
  }

  /** EGS_SELECT_UNIT_2_NOT m_vecQuest */
  questList(): KQuestInstance[] { return [...this.questing.values()].map(cloneInst); }
  completeList(): KCompleteQuestInfo[] { return [...this.completed.values()].map(c => ({ ...c })); }

  isQuest(id: number) { return this.questing.has(id); }
  isComplete(id: number) { return this.completed.has(id); }

  /** U17: write the clear data of one instance */
  private persist(h: QuestHost, q: KQuestInstance) {
    try { h.db.gup_update_quest(Number(h.unitUid), q.m_iID, q.m_vecSubQuestInstance.map(s => s.m_ucClearData)); }
    catch (e) { h.log(`gup_update_quest ${q.m_iID}: ${String(e)}`); }
  }

  /** CheckCompletedQuestToday: completed after the last 06:00 (HK local time) */
  completedToday(id: number, now: number): boolean {
    const c = this.completed.get(id);
    if (!c) return false;
    const local = now + HK_OFFSET_SEC;
    let check = Math.floor(local / 86400) * 86400 + QE_DAILY_REPEAT_HOUR * 3600;
    if (local < check) check -= 86400;
    return check - HK_OFFSET_SEC < Number(c.m_tCompleteDate);
  }

  /** GetNormalQuestSize: quests that are neither EPIC nor EVENT */
  private normalQuestSize(): number {
    let n = 0;
    for (const q of this.questing.values()) { const t = this.data.quest(q.m_iID); if (t && t.type !== QT.EPIC && t.type !== QT.EVENT) n++; }
    return n;
  }

  // ------------------------------------------------------------------------------------------------
  // EGS_NEW_QUEST_REQ (L346)

  /**
   * Handler_EGS_NEW_QUEST_REQ. `internal` = an automatic accept (epic / after quest; NUI_NONE talk NPC); `sendAck` = the
   * caller wants EGS_NEW_QUEST_ACK (EPIC quests never get one). Returns the error code.
   */
  newQuest(h: QuestHost, req: KEGS_NEW_QUEST_REQ, opt: { sendAck: boolean } = { sendAck: true }): number {
    const iOK = this.checkNewQuest(h, req);
    const t = this.data.quest(req.m_iQuestID);
    if (iOK !== ERR.NET_OK) {
      if (opt.sendAck) h.send(EV.EGS_NEW_QUEST_ACK, { m_iOK: iOK });
      return iOK;
    }
    const q = t!;
    const inst: KQuestInstance = {
      m_iID: q.id, m_OwnorUnitUID: h.unitUid,
      m_vecSubQuestInstance: q.subQuests.filter(sid => this.data.sub(sid)).map(sid => ({ m_iID: sid, m_ucClearData: 0, m_bIsSuccess: false })),
    };
    try { h.db.gup_create_quest(Number(h.unitUid), q.id, inst.m_vecSubQuestInstance.map(() => 0)); }
    catch (e) { h.log(`gup_create_quest ${q.id}: ${String(e)}`); if (opt.sendAck) h.send(EV.EGS_NEW_QUEST_ACK, { m_iOK: ERR.ERR_QUEST_19 }); return ERR.ERR_QUEST_19; }
    if (q.type !== QT.EPIC && opt.sendAck) h.send(EV.EGS_NEW_QUEST_ACK, { m_iOK: ERR.NET_OK });
    this.questing.set(q.id, inst);
    this.sortQuesting();
    let slots: KInventoryItemInfo[] = [];
    if (q.acceptItems.size > 0) slots = h.insertAcceptItems(q.acceptItems) ?? [];
    h.send(EV.EGS_NEW_QUEST_NOT, { m_QuestInst: cloneInst(inst), m_vecUpdatedInventorySlot: slots });
    // the visit sub quests may already be fulfilled where the unit stands
    this.onEnterTheVillage(h);
    this.onEnterTheDungeon(h);
    h.questItemInfoChanged();
    return ERR.NET_OK;
  }

  private checkNewQuest(h: QuestHost, req: KEGS_NEW_QUEST_REQ): number {
    const t = this.data.quest(req.m_iQuestID);
    if (!t) return ERR.ERR_QUEST_03;
    if (t.pcBang) return ERR.ERR_QUEST_16; // no PC bang in v1
    if (t.timeEvent) return ERR.ERR_QUEST_21; // IsExistEventQuest: no time events in v1
    if (t.type !== QT.EPIC && t.type !== QT.EVENT && this.normalQuestSize() >= MAX_ING_QUEST_NUM) return ERR.ERR_QUEST_28;
    if (this.isQuest(t.id)) return ERR.ERR_QUEST_01;
    if (t.type === QT.CHANGE_JOB) {
      for (const q of this.questing.values()) if (this.data.quest(q.m_iID)?.type === QT.CHANGE_JOB) return ERR.ERR_QUEST_17;
    }
    if (t.repeatType === QRT.NORMAL && this.isComplete(t.id)) return ERR.ERR_QUEST_04;
    if (t.repeatType === QRT.DAY && this.completedToday(t.id, h.now())) return ERR.ERR_QUEST_04;
    if (t.cond.unitType !== 0 && t.cond.unitType !== h.unitType()) return ERR.ERR_QUEST_05;
    if (t.cond.unitClasses.size > 0 && !t.cond.unitClasses.has(h.unitClass())) return ERR.ERR_QUEST_05;
    for (const b of t.cond.beforeQuests) if (!this.isComplete(b)) return ERR.ERR_QUEST_06;
    for (const b of t.cond.notBeforeQuests) if (this.isComplete(b)) return ERR.ERR_QUEST_06;
    if (t.type !== QT.EPIC && req.m_iTalkNPCID !== t.startNPC && req.m_iTalkNPCID !== NUI_BILLBOARD) return ERR.ERR_QUEST_07;
    if (h.level() < t.cond.level) return ERR.ERR_QUEST_12;
    if (t.cond.limitLevel !== -1 && h.level() > t.cond.limitLevel) return ERR.ERR_QUEST_27;
    if (t.randomGroup > 0) return ERR.ERR_QUEST_26; // random quests: not in v1
    if (t.acceptItems.size > 0) {
      for (const id of t.acceptItems.keys()) if (h.hasItem(id)) return ERR.ERR_QUEST_24;
      if (!h.enoughSpace(t.acceptItems)) return ERR.ERR_QUEST_25;
    }
    return ERR.NET_OK;
  }

  // ------------------------------------------------------------------------------------------------
  // EGS_GIVE_UP_QUEST_REQ (L722) → DBE_GIVE_UP_QUEST_ACK

  giveUp(h: QuestHost, questId: number) {
    const ack = (iOK: number) => h.send(EV.EGS_GIVE_UP_QUEST_ACK, make<KQuestAck>('KQuestAck', { m_iOK: iOK, m_iQuestID: questId }));
    if (!this.isQuest(questId)) return ack(ERR.ERR_QUEST_02);
    let r = -1;
    try { r = h.db.gup_delete_quest(Number(h.unitUid), questId); } catch (e) { h.log(`gup_delete_quest: ${String(e)}`); }
    if (r !== 0) return ack(ERR.ERR_QUEST_02);
    this.questing.delete(questId);
    ack(ERR.NET_OK);
    h.questItemInfoChanged();
  }

  // ------------------------------------------------------------------------------------------------
  // progress handlers

  /**
   * CheckCompleteSubQuest_BeforGroup (L4977): every sub quest of a lower group must be done (collection sub quests:
   * enough items in the inventory). A sub quest outside every group never progresses (original rule).
   */
  private beforGroupDone(h: QuestHost, t: QuestTemplet, subId: number): boolean {
    const g = this.data.groupOf(t, subId);
    if (g === 0) return false;
    const inst = this.questing.get(t.id);
    if (!inst) return false;
    for (const [gi, v] of t.subGroups) {
      if (gi >= g) continue;
      for (const sid of v) {
        const si = inst.m_vecSubQuestInstance.find(x => x.m_iID === sid);
        if (!si || si.m_bIsSuccess) continue;
        const st = this.data.sub(sid);
        if (st && isCollectionType(st.clearType) && h.countItem(st.itemId) >= st.collectionNum) continue;
        return false;
      }
    }
    return true;
  }

  /**
   * The common loop of the progress handlers: quests in id order (EPIC above the unit's level skipped), unfinished sub
   * quests of the clear types; `step` changes the instance and returns true when it did. Then EGS_UPDATE_QUEST_NOT,
   * the DB rows (U17) and the room quest-item info.
   */
  private progress(h: QuestHost, types: number[], step: (s: SubQuestTemplet, si: KSubQuestInstance, t: QuestTemplet) => boolean) {
    if (this.questing.size === 0) return;
    const changed: KQuestInstance[] = [];
    for (const inst of this.questing.values()) {
      const t = this.data.quest(inst.m_iID);
      if (!t) continue;
      if (t.type === QT.EPIC && t.playLevel > h.level()) continue;
      let any = false;
      inst.m_vecSubQuestInstance.forEach(si => {
        const s = this.data.sub(si.m_iID);
        if (!s || !types.includes(s.clearType) || si.m_bIsSuccess) return;
        if (step(s, si, t)) any = true;
      });
      if (any) changed.push(inst);
    }
    if (changed.length === 0) return;
    for (const q of changed) this.persist(h, q);
    h.send(EV.EGS_UPDATE_QUEST_NOT, { m_vecQuestInst: changed.map(cloneInst) });
    h.questItemInfoChanged();
  }

  /**
   * KUserQuestManager::CountUseItem (L4175; doc 17 §2.6): quick-slot use of an item in m_listUseItemID raises the clear
   * data up to m_iUseItemCnt; the dungeon / battle-field sets restrict where. Only changed quests are sent (M5-12).
   */
  countUseItem(h: QuestHost, dungeonIdAndDif: number, itemId: number) {
    this.progress(h, [SQT.ITEM_USE], (s, si) => {
      if (s.dungeons.size > 0) {
        if (!this.data.isExistDungeonInSubQuest(s.id, dungeonIdAndDif, s.upperDifficulty)) return false;
      } else if (s.fields.size > 0 && !s.fields.has(h.mapId())) return false;
      let changed = false;
      for (const id of s.useItems) {
        if (id === itemId && s.useItemNum > si.m_ucClearData) { si.m_ucClearData += 1; changed = true; }
      }
      if (s.useItemNum <= si.m_ucClearData && !si.m_bIsSuccess) { si.m_bIsSuccess = true; changed = true; }
      return changed;
    });
  }

  /** Handler_EGS_TALK_WITH_NPC_REQ (L910) */
  talkWithNpc(h: QuestHost, npcId: number) {
    this.progress(h, [SQT.NPC_TALK], (s, si, t) => {
      if (s.villages.size > 0 && !s.villages.has(h.mapId())) return false;
      if (s.talkNPC !== npcId) return false;
      if (!this.beforGroupDone(h, t, s.id)) return false;
      if (si.m_ucClearData !== 0) return false;
      si.m_ucClearData = 1; si.m_bIsSuccess = true;
      return true;
    });
  }

  /** Handler_ERM_NPC_UNIT_DIE_NOT (L783): hunt sub quests in a dungeon */
  npcUnitDie(h: QuestHost, dungeonIdAndDif: number, mode: number, npcId: number) {
    this.progress(h, [SQT.NPC_HUNT], (s, si, t) => {
      if (!s.killNPCs.has(npcId)) return false;
      if (s.dungeonMode !== DM_INVALID && s.dungeonMode !== mode) return false;
      if (this.data.checkValidDungeonID(s.id) && !this.data.isExistDungeonInSubQuest(s.id, dungeonIdAndDif, s.upperDifficulty)) return false;
      if (!this.beforGroupDone(h, t, s.id)) return false;
      if (s.killNum <= si.m_ucClearData) return false;
      si.m_ucClearData++;
      if (s.killNum <= si.m_ucClearData) si.m_bIsSuccess = true;
      return true;
    });
  }

  /**
   * Handler_OnDungeonClear (L1022), the clear types v1 handles (time / rank / damage / clear count). The original never
   * reached its BeforGroup check here; v1 applies it (doc 15 D5).
   */
  dungeonClear(h: QuestHost, r: { idAndDif: number; mode: number; rank: number; sec: number; damaged: number }) {
    const match = (s: SubQuestTemplet, t: QuestTemplet): boolean => {
      if (s.dungeonMode !== DM_INVALID && s.dungeonMode !== r.mode) return false;
      if (this.data.checkValidDungeonID(s.id)) return this.data.isExistDungeonInSubQuest(s.id, r.idAndDif, s.upperDifficulty);
      // "any dungeon": tutorials never count (henir / TC / forest gate do not exist in v1)
      return t !== undefined && !isTutorialDungeon(r.idAndDif - r.idAndDif % 10);
    };
    this.progress(h, [SQT.DUNGEON_TIME, SQT.DUNGEON_RANK, SQT.DUNGEON_DAMAGE, SQT.DUNGEON_CLEAR_COUNT], (s, si, t) => {
      if (!match(s, t) || !this.beforGroupDone(h, t, s.id)) return false;
      switch (s.clearType) {
        case SQT.DUNGEON_TIME:
          if (s.clearTime < r.sec || si.m_ucClearData !== 0) return false;
          si.m_ucClearData = 1; si.m_bIsSuccess = true; return true;
        case SQT.DUNGEON_DAMAGE:
          if (s.damage < r.damaged || si.m_ucClearData !== 0) return false;
          si.m_ucClearData = 1; si.m_bIsSuccess = true; return true;
        case SQT.DUNGEON_RANK:
          if (s.rank > r.rank) return false;
        // fallthrough: a rank sub quest counts like a clear count
        case SQT.DUNGEON_CLEAR_COUNT: {
          const need = this.clearCount(s);
          if (si.m_ucClearData >= need) return false;
          si.m_ucClearData++;
          if (si.m_ucClearData >= need) si.m_bIsSuccess = true;
          return true;
        }
        default: return false;
      }
    });
  }

  /** Handler_OnEnterTheVillage (L2339) */
  onEnterTheVillage(h: QuestHost) {
    this.progress(h, [SQT.VISIT_VILLAGE], (s, si, t) => {
      if (!s.villages.has(h.mapId()) || si.m_ucClearData !== 0 || !this.beforGroupDone(h, t, s.id)) return false;
      si.m_ucClearData = 1; si.m_bIsSuccess = true; return true;
    });
  }

  /** Handler_OnEnterTheDungeon (L4746) */
  onEnterTheDungeon(h: QuestHost) {
    const d = h.roomDungeon();
    if (!d) return;
    this.progress(h, [SQT.VISIT_DUNGEON], (s, si, t) => {
      if (!this.data.isExistDungeonInSubQuest(s.id, d.idAndDif, s.upperDifficulty) || si.m_ucClearData !== 0 || !this.beforGroupDone(h, t, s.id)) return false;
      si.m_ucClearData = 1; si.m_bIsSuccess = true; return true;
    });
  }

  /** Handler_OnLearnNewSkill (L5312): one step per newly learned skill */
  onLearnNewSkill(h: QuestHost, newSkills: number[]) {
    if (newSkills.length === 0) return;
    this.progress(h, [SQT.LEARN_NEW_SKILL], (s, si, t) => {
      if (!this.beforGroupDone(h, t, s.id)) return false;
      const need = Math.max(1, s.learnNewSkillCount);
      si.m_ucClearData = Math.min(need, si.m_ucClearData + newSkills.length);
      if (si.m_ucClearData >= need) si.m_bIsSuccess = true;
      return true;
    });
  }

  /** Handler_OnUseSkillPoint (L2237): once per level bought */
  onUseSkillPoint(h: QuestHost, times: number) {
    for (let i = 0; i < times; i++) {
      this.progress(h, [SQT.USE_SKILL_POINT], (s, si, t) => {
        if (!this.beforGroupDone(h, t, s.id)) return false;
        const need = Math.max(1, s.spUseCount);
        si.m_ucClearData++;
        if (si.m_ucClearData >= need) si.m_bIsSuccess = true;
        return true;
      });
    }
  }

  // ------------------------------------------------------------------------------------------------
  // epic quests (L3809 / L3864 / L3928)

  /** CheckEpicQuest_SuccessStateChange: epic quests whose enable-village set holds the new map */
  epicStateChange(h: QuestHost, mapId: number) {
    for (const t of this.data.epicList) {
      if (this.isQuest(t.id) || this.isComplete(t.id) || t.timeEvent) continue;
      if (t.cond.enableVillage.size === 0 || !t.cond.enableVillage.has(mapId)) continue;
      this.newQuest(h, { m_iQuestID: t.id, m_iTalkNPCID: 0 }, { sendAck: false });
    }
  }

  /** CheckEpicQuest_NewQuestByBeforeQuest: epic quests whose before quests are all completed */
  epicByBefore(h: QuestHost, sendAck: boolean) {
    for (const t of this.data.epicWithBefore) {
      if (this.isComplete(t.id) || this.isQuest(t.id) || t.timeEvent) continue;
      if (t.cond.beforeQuests.some(b => b !== 0 && !this.isComplete(b))) continue;
      this.newQuest(h, { m_iQuestID: t.id, m_iTalkNPCID: 0 }, { sendAck });
    }
  }

  /** CheckEpicQuest_NewQuestByAfterQuest */
  epicByAfter(h: QuestHost, questId: number, sendAck: boolean, force: boolean) {
    const t = this.data.quest(questId);
    if (!t || t.afterQuests.length === 0 || t.timeEvent) return;
    for (const aid of t.afterQuests) {
      const a = this.data.quest(aid);
      if (!a) continue;
      if (a.repeatType !== QRT.REPEAT && a.repeatType !== QRT.DAY) {
        if (!force && a.type !== QT.EPIC && a.type !== QT.EVENT) continue;
        if (this.isComplete(aid)) continue;
      }
      if (this.isQuest(aid)) continue;
      this.newQuest(h, { m_iQuestID: aid, m_iTalkNPCID: 0 }, { sendAck });
    }
  }

  // ------------------------------------------------------------------------------------------------
  // EGS_QUEST_COMPLETE_REQ (L2545) → DBE_QUEST_COMPLETE_ACK (L3066)

  complete(h: QuestHost, req: KEGS_QUEST_COMPLETE_REQ, admin = false) {
    const fail = (iOK: number) => {
      if (req.m_bAutoComplete) {
        this.auto = null;
        h.send(EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK, { m_iOK: iOK, m_vecQuestCompleteAck: [] } satisfies KEGS_ALL_COMPLETED_QUEST_COMPLETE_ACK);
      } else {
        h.send(EV.EGS_QUEST_COMPLETE_ACK, make<KEGS_QUEST_COMPLETE_ACK>('KEGS_QUEST_COMPLETE_ACK', { m_iOK: iOK, m_kCompleteQuestInfo: { m_iQuestID: req.m_iQuestID } }));
      }
    };
    const inst = this.questing.get(req.m_iQuestID);
    if (this.questing.size === 0 || !inst) return fail(ERR.ERR_QUEST_03);
    const t = this.data.quest(req.m_iQuestID);
    if (!t) return fail(ERR.ERR_QUEST_08);
    if (t.pcBang) return fail(ERR.ERR_QUEST_20);
    if (t.timeEvent) return fail(ERR.ERR_QUEST_21);
    // EPIC above the unit's condition level: the original jumps to error_proc with NET_OK (an OK ACK, nothing done); v1
    // answers ERR_QUEST_12 (doc 15 D7)
    if (t.type === QT.EPIC && t.cond.level > h.level()) return fail(ERR.ERR_QUEST_12);
    const acceptOfAfter = new Map<number, number>();
    for (const aid of t.afterQuests) {
      const a = this.data.quest(aid);
      if (!a) return fail(ERR.ERR_QUEST_08);
      for (const [id, n] of a.acceptItems) {
        if (h.hasItem(id)) return fail(ERR.ERR_QUEST_22);
        acceptOfAfter.set(id, n);
      }
    }
    if (acceptOfAfter.size > 0 && !h.enoughSpace(acceptOfAfter)) return fail(ERR.ERR_QUEST_23);
    for (const si of inst.m_vecSubQuestInstance) {
      const s = this.data.sub(si.m_iID);
      if (!s) return fail(ERR.ERR_QUEST_08);
      if (admin) continue;
      if (isCollectionType(s.clearType)) { if (h.countItem(s.itemId) < s.collectionNum) return fail(ERR.ERR_QUEST_09); }
      else if (!si.m_bIsSuccess) return fail(ERR.ERR_QUEST_09);
    }
    // job change: CHANGE_JOB with another class
    let changeClass: number | null = null;
    if (t.type === QT.CHANGE_JOB && t.reward.changeUnitClass > 0 && t.reward.changeUnitClass !== h.unitClass()) changeClass = t.reward.changeUnitClass;
    // select rewards
    const rewards: QuestItem[] = [];
    if (req.m_mapSelectItemID.size > 0) {
      if (req.m_mapSelectItemID.size > t.select.count) return fail(ERR.ERR_QUEST_14);
      let any = false;
      for (const it of t.select.items) if (req.m_mapSelectItemID.has(it.itemId)) { any = true; rewards.push(it); }
      if (!any) return fail(ERR.ERR_QUEST_15);
    }
    rewards.push(...t.reward.items);
    const plan: CompletePlan = {
      templet: t, rewards, conditionItems: admin ? new Map() : this.data.conditionItems(t.id), changeClass, repeat: t.repeatType !== QRT.NORMAL,
    };
    const r = h.completeQuest(plan);
    if (r.iOK !== ERR.NET_OK || !r.update) return fail(r.iOK === ERR.NET_OK ? ERR.ERR_QUEST_13 : r.iOK);
    // Handler_DBE_QUEST_COMPLETE_ACK
    this.questing.delete(t.id);
    const date = BigInt(r.date ?? h.now());
    const c = this.completed.get(t.id);
    if (c) { c.m_iCompleteCount++; c.m_tCompleteDate = date; }
    else this.completed.set(t.id, { m_iQuestID: t.id, m_iCompleteCount: 1, m_tCompleteDate: date });
    const ack = make<KEGS_QUEST_COMPLETE_ACK>('KEGS_QUEST_COMPLETE_ACK', { m_iOK: ERR.NET_OK, m_kCompleteQuestInfo: { ...this.completed.get(t.id)! }, m_kUpdateUnitInfo: r.update });
    if (req.m_bAutoComplete && this.auto) this.auto.results.push(ack);
    else h.send(EV.EGS_QUEST_COMPLETE_ACK, ack);
    r.after?.(); // job change: default skills + EGS_CHANGE_MY_UNIT_INFO_NOT after the ACK
    this.epicByAfter(h, t.id, true, true);
    this.epicByBefore(h, true);
    if (t.type === QT.EVENT && t.repeatType === QRT.REPEAT) this.newQuest(h, { m_iQuestID: t.id, m_iTalkNPCID: 0 }, { sendAck: false });
    h.questItemInfoChanged();
  }

  /**
   * EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ: SetAutoCompleteQuest, then one QUEST_COMPLETE per entry (m_bAutoComplete);
   * the results are collected into one ACK. The first failure ends the run with its error (original behaviour).
   */
  completeAll(h: QuestHost, reqs: KEGS_QUEST_COMPLETE_REQ[]) {
    this.auto = { queue: reqs.map(r => ({ ...r, m_bAutoComplete: true })), results: [] };
    while (this.auto && this.auto.queue.length > 0) this.complete(h, this.auto.queue.shift()!);
    if (!this.auto) return; // failed: the error ACK was sent
    const results = this.auto.results;
    this.auto = null;
    h.send(EV.EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK, { m_iOK: ERR.NET_OK, m_vecQuestCompleteAck: results } satisfies KEGS_ALL_COMPLETED_QUEST_COMPLETE_ACK);
  }

  // ------------------------------------------------------------------------------------------------

  /**
   * GetOngoingQuestForRoom (L3444): quests with a collection sub quest → every sub quest with the inventory count of
   * its own item (the original used the item of the outer sub quest for all of them; doc 15 D6) and its success flag.
   */
  ongoingForRoom(countItem: (id: number) => number): Map<number, KSubQuestInfo> {
    const out = new Map<number, KSubQuestInfo>();
    for (const inst of this.questing.values()) {
      const t = this.data.quest(inst.m_iID);
      if (!t || t.pcBang) continue;
      if (!t.subQuests.some(sid => { const s = this.data.sub(sid); return s && isCollectionType(s.clearType); })) continue;
      const m = new Map<number, { m_iInInventoryItemCount: number; m_bSussece: boolean }>();
      for (const si of inst.m_vecSubQuestInstance) {
        const s = this.data.sub(si.m_iID);
        m.set(si.m_iID, { m_iInInventoryItemCount: s && s.itemId > 0 ? countItem(s.itemId) : 0, m_bSussece: si.m_bIsSuccess });
      }
      out.set(inst.m_iID, { m_mapSubQuestInfo: m });
    }
    return out;
  }

  /** IsChangeJobQuest */
  hasChangeJobQuest(): boolean {
    for (const q of this.questing.values()) if (this.data.quest(q.m_iID)?.type === QT.CHANGE_JOB) return true;
    return false;
  }
}
