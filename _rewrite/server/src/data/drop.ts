/**
 * Center-side drop tables and the drop / EXP formulas of a normal dungeon (doc 14 §2, §5.1–§5.3).
 *
 *   - KLottery (Common/Lottery.cpp): std::map cases in ascending id order, Decision = uniform(0, 100) roulette.
 *   - KDropTable (CenterServer/KDropTable.cpp): AddToGroup / AddMonsterDropInfo / AddStaticDropInfo / AddNpcExpTable
 *     load rules, NormalNpcDropItem → NpcDropItem, NpcSpecialDropItem, StaticDropItem / EventDropItem, IsExpDropNpc.
 *   - EnchantTable.lua AddDropRandomEnchantInfo (GS RandomEnchant at insert time).
 *   - NPCTemplet.lua (client): only NPC_ID / IS_NPC are used by the Center.
 * Random numbers go through DungeonRng (U13): `rand()` = MSVC rand() range 0..32767, `roulette()` = uniform(0, 100).
 */
import type { DungeonRng } from './dungeon';
import { luaInt, luaBool } from './gamedata';

type Call = [string, ...unknown[]];
type Tbl = Record<string, unknown>;

/** MSVC RAND_MAX */
export const RAND_MAX = 32767;
/** KLottery::CASE_BLANK */
export const CASE_BLANK = -1;
/** KDropTable::DROP_CASE_PARAM */
export const DCP = { UNARY_ITEM: 0, ITEM_GROUP: 1 } as const;
/** CXSLItem ED item ids (GetEDItemID) */
export const EDI = { BRONZE: 127000, SILVER: 127010, GOLD: 127020, GOLD_BAR: 127041 } as const;
/** CXSLUnitManager::MONSTER_GRADE */
export const MG = { NORMAL_NPC: 0, BOSS_NPC: 1, MIDDLE_BOSS_NPC: 2, DEFINITELY_DROP_HP_BALL: 3, EVENT_BOSS_NPC: 4 } as const;
/** CXSLUnitManager::MONSTER_TYPE_FACTOR */
export const MTF = { NORMAL: 1, LOW_ELITE: 2, HIGH_ELITE: 3, MIDDLE_BOSS: 4, EVENT_BOSS: 5, BOSS: 12 } as const;
/** KEGS_NPC_UNIT_DIE_REQ::NPC_DIE_STATE */
export const NDS = { NONE: 0, KILL_BY_USER: 1, KILL_SELF: 2, KILL_BY_TRAP: 3, BONUS_DROP: 4 } as const;
/** KDungeonRoom::IsDropDieState */
export const isDropDieState = (s: number) => s === NDS.KILL_BY_USER || s === NDS.KILL_SELF || s === NDS.BONUS_DROP;

/** lua_tinker::read<float> / read<int> on method arguments */
const argNum = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && Number.isFinite(Number(v)) ? Number(v) : 0);

interface Case { prob: number; param1: number }

/** KLottery (Common/Lottery.cpp) */
export class Lottery {
  /** std::map<int, KCaseUnit>: kept sorted by id */
  private cases = new Map<number, Case>();
  total = 0;

  clone(): Lottery {
    const l = new Lottery();
    for (const [id, c] of this.cases) l.cases.set(id, { ...c });
    l.total = this.total;
    return l;
  }
  get size() { return this.cases.size; }
  caseIds(): number[] { return [...this.cases.keys()].sort((a, b) => a - b); }
  prob(id: number) { return this.cases.get(id)?.prob ?? 0; }

  private add(id: number, p: number, param1: number) {
    const c = this.cases.get(id);
    if (c) { c.prob += p; c.param1 = param1; } else this.cases.set(id, { prob: p, param1 });
    this.total += p;
  }
  /** AddCase: total + p > 100.000001 → rejected; the same id accumulates */
  addCase(id: number, p: number, param1 = -1): boolean {
    if (this.total + p > 100.000001) return false;
    this.add(id, p, param1);
    return true;
  }
  /** AddCaseIntegerCast: (int)(total + p) > 100 → rejected */
  addCaseIntegerCast(id: number, p: number, param1 = -1): boolean {
    if (Math.trunc(this.total + p) > 100) return false;
    this.add(id, p, param1);
    return true;
  }
  /** AddMultiProbRate: rate ≤ 0 → false; total × rate > 100 → rate = 100 / total */
  addMultiProbRate(rate: number): boolean {
    if (!(rate > 0)) return false;
    if (this.total * rate > 100) rate = 100 / this.total;
    this.total = 0;
    for (const c of this.cases.values()) { c.prob *= rate; this.total += c.prob; }
    return true;
  }
  /** Decision: r = uniform(0, 100); ascending id; first case with r ≤ accumulated, else CASE_BLANK */
  decision(rng: DungeonRng): number {
    const r = rng.roulette();
    let acc = 0;
    for (const id of this.caseIds()) {
      acc += this.cases.get(id)!.prob;
      if (r <= acc) return id;
    }
    return CASE_BLANK;
  }
  param1(id: number): number { return this.cases.get(id)?.param1 ?? -1; }
}

export interface MonsterDropInfo { dungeonId: number; monsterId: number; exp: number; ed: number; edProperty: number; lottery: Lottery }

/** KDropTable::DROP_DATA */
export interface DropData { exp: number; ed: number; gpNum: number; gpItemId: number; items: number[] }
export const emptyDropData = (): DropData => ({ exp: 0, ed: -1, gpNum: -1, gpItemId: -1, items: [] });

/** SEnum dungeon ids used by the predicates below (DungeonEnum.lua) */
const DI_EL_FOREST_GATE_NORMAL = 30040;
/** SEnum::DI_TRAINING_FREE .. DI_END (IsTCDungeon) */
const DI_TRAINING_FREE = 39000, DI_END = 41311;
export const isTCDungeon = (id: number) => id >= DI_TRAINING_FREE && id < DI_END;
/** CXSLDungeon::IsEventDungeon switch list (XSLDungeon.cpp L859): kid day / tree day / halloween / defence / valentine */
const EVENT_DUNGEON_IDS = new Set<number>([
  32910, 32920, 32930, 32940, // DI_EVENT_KIDDAY_*
  39500, 39510, 39520, 39530, 39540, 39550, // DI_EVENT_TREE_DAY_*
  32500, 32501, 32502, // DI_ELDER_HALLOWEEN_*
  38300, 38301, 38302, // CASE_DEFENCE_DUNGEON
]);
/** CXSLDungeon::IsEventDungeon: the DungeonData flag or the fixed list */
export function isEventDungeon(id: number, flagged: (id: number) => boolean = () => false): boolean {
  return flagged(id) || EVENT_DUNGEON_IDS.has(id);
}
/** CXSLDungeon::IsItemDropDungeon (L935): 91620 / 91630 never drop in 30040, tutorials, TC */
export function isItemDropDungeon(itemId: number, dungeonId: number, isTutorial: (id: number) => boolean): boolean {
  if (itemId === 91620 || itemId === 91630) {
    if (dungeonId === DI_EL_FOREST_GATE_NORMAL || isTutorial(dungeonId) || isTCDungeon(dungeonId)) return false;
  }
  return true;
}
/** EventDropItem is skipped in 30040 / tutorials / TC (DungeonRoom.cpp L4383) */
export function canEventDrop(dungeonId: number, isTutorial: (id: number) => boolean): boolean {
  return dungeonId !== DI_EL_FOREST_GATE_NORMAL && !isTutorial(dungeonId) && !isTCDungeon(dungeonId);
}

/** CXSLUnitManager::GetMonsterTypeFactor (attribute monsters are not in v1) */
export function monsterTypeFactor(grade: number, isAttribNpc = false, difficulty = 0): number {
  if (isAttribNpc) return difficulty === 2 ? MTF.HIGH_ELITE : difficulty === 0 || difficulty === 1 ? MTF.LOW_ELITE : MTF.NORMAL;
  if (grade === MG.MIDDLE_BOSS_NPC) return MTF.MIDDLE_BOSS;
  if (grade === MG.BOSS_NPC) return MTF.BOSS;
  return MTF.NORMAL;
}

/** CXSLDungeon::GetMonsterLevelBalanceRate (L1087): |d| ≤ 3 → 1, else (10 − d) / 10, at least 0 (float) */
export function levelBalanceRate(unitLevel: number, npcLevel: number): number {
  const d = Math.abs(npcLevel - unitLevel);
  if (d <= 3) return 1;
  const r = Math.fround((10 - d) / 10);
  return r < 0 ? 0 : r;
}

/** KDropTable::GetEDItemID */
export function edItemId(ed: number): number {
  let id = 0;
  if (ed > 0) id = EDI.BRONZE;
  if (ed > 50) id = EDI.SILVER;
  if (ed > 150) id = EDI.GOLD;
  if (ed > 1999) id = EDI.GOLD_BAR;
  return id;
}

/** NUI_MANA_EATER family / NUI_BLOOD_EATER family (NpcSpecialDropItem) */
const MANA_EATERS = new Set([425, 671, 820, 5059]);
const BLOOD_EATERS = new Set([474, 821, 5058]);

export class DropTable {
  readonly groups = new Map<number, Lottery>();
  readonly monsterDrop = new Map<string, MonsterDropInfo>();
  readonly staticDrop = new Map<number, Lottery>();
  readonly npcExp = new Map<number, number>();
  /** EnchantTable.lua: enchant level lottery (GS RandomEnchant) */
  readonly randomEnchant = new Lottery();
  /** NPCTemplet.lua: npc id → IS_NPC */
  readonly npcTemplets = new Map<number, boolean>();
  readonly warnings: string[] = [];

  private static key(d: number, m: number) { return `${d}/${m}`; }

  /** DropTable.lua: AddToGroup / AddMonsterDropInfo (KDropTable.cpp L400 / L422) */
  loadDropTable(calls: Call[]) {
    for (const [m, ...a] of calls) {
      if (m === 'AddToGroup') {
        const g = Math.trunc(argNum(a[0])), item = Math.trunc(argNum(a[1])), p = Math.fround(argNum(a[2]));
        let l = this.groups.get(g);
        if (!l) { l = new Lottery(); this.groups.set(g, l); }
        if (!l.addCaseIntegerCast(item, p)) this.warnings.push(`group ${g}: item ${item} over 100`);
      } else if (m === 'AddMonsterDropInfo') {
        const t = a[0] as Tbl;
        const info: MonsterDropInfo = {
          dungeonId: luaInt(t, 'DungeonID', -1), monsterId: luaInt(t, 'MonsterID', -1), exp: luaInt(t, 'Exp', -1), ed: luaInt(t, 'ED', -1),
          edProperty: Math.fround(typeof t.EDProperty === 'number' ? t.EDProperty : 0), lottery: new Lottery(),
        };
        const k = DropTable.key(info.dungeonId, info.monsterId);
        if (info.dungeonId === 0 && info.monsterId === 0 && this.monsterDrop.has(k)) continue;
        for (const e of Array.isArray(t.DropItemList) ? t.DropItemList : []) {
          if (!Array.isArray(e)) break;
          const id = typeof e[0] === 'number' ? Math.trunc(e[0]) : -1, p = Math.fround(typeof e[1] === 'number' ? e[1] : 0);
          if (!info.lottery.addCase(id, p, DCP.UNARY_ITEM)) this.warnings.push(`monster ${k}: item ${id} over 100`);
        }
        for (const e of Array.isArray(t.DropGroupList) ? t.DropGroupList : []) {
          if (!Array.isArray(e)) break;
          const id = typeof e[0] === 'number' ? Math.trunc(e[0]) : -1, p = Math.fround(typeof e[1] === 'number' ? e[1] : 0);
          if (!info.lottery.addCase(id, p, DCP.ITEM_GROUP)) this.warnings.push(`monster ${k}: group ${id} over 100`);
        }
        this.monsterDrop.set(k, info); // operator[]: the later entry overwrites
      }
    }
  }

  /** StaticDropTable.lua: AddStaticDropInfo (L770): Enable false / DungeonID −1 → skipped; the first entry wins */
  loadStaticDrop(calls: Call[]) {
    for (const [m, t] of calls) {
      if (m !== 'AddStaticDropInfo') continue;
      const tb = t as Tbl;
      if (!luaBool(tb, 'Enable', true)) continue;
      const id = luaInt(tb, 'DungeonID', -1);
      if (id === -1 || this.staticDrop.has(id)) continue;
      const l = new Lottery();
      for (const e of Array.isArray(tb.DropItemList) ? tb.DropItemList : []) {
        if (!Array.isArray(e)) break;
        const item = typeof e[0] === 'number' ? Math.trunc(e[0]) : -1, p = Math.fround(typeof e[1] === 'number' ? e[1] : 0);
        if (!l.addCase(item, p, DCP.UNARY_ITEM)) this.warnings.push(`static ${id}: item ${item} over 100`);
      }
      this.staticDrop.set(id, l);
    }
  }

  /** NpcExpTable.lua: AddNpcExpTable (L1055): ≤ 0 rejected; insert keeps the first */
  loadNpcExp(calls: Call[]) {
    for (const [m, lv, exp] of calls) {
      if (m !== 'AddNpcExpTable') continue;
      const l = Math.trunc(argNum(lv)), e = Math.trunc(argNum(exp));
      if (l <= 0 || e <= 0 || this.npcExp.has(l)) continue;
      this.npcExp.set(l, e);
    }
  }

  /** EnchantTable.lua: AddDropRandomEnchantInfo( level, prob ) → KLottery::AddCase */
  loadEnchant(calls: Call[]) {
    for (const [m, lv, p] of calls) {
      if (m !== 'AddDropRandomEnchantInfo') continue;
      if (!this.randomEnchant.addCase(Math.trunc(argNum(lv)), Math.fround(argNum(p)))) this.warnings.push(`enchant ${lv} over 100`);
    }
  }

  /** NPCTemplet.lua AddNPCTemplet (XSLUnitManager.cpp L152): IS_NPC required; the first entry per id wins */
  loadNpcTemplets(calls: Call[]) {
    for (const [m, t] of calls) {
      if (m !== 'AddNPCTemplet') continue;
      const tb = t as Tbl;
      const id = luaInt(tb, 'NPC_ID', 0);
      const v = tb.IS_NPC;
      if (typeof v !== 'number' && typeof v !== 'boolean') continue; // LUA_GET_VALUE_RETURN
      if (!this.npcTemplets.has(id)) this.npcTemplets.set(id, typeof v === 'boolean' ? v : v !== 0);
    }
  }

  /** KDropTable::GetNpcExp */
  npcExpOf(level: number): number { return this.npcExp.get(level) ?? 0; }

  private findMonster(dungeonIdAndDif: number, npcId: number): MonsterDropInfo | undefined {
    return this.monsterDrop.get(DropTable.key(dungeonIdAndDif, npcId)) ?? this.monsterDrop.get(DropTable.key(0, npcId));
  }

  /** KDropTable::IsExpDropNpc */
  isExpDropNpc(dungeonIdAndDif: number, npcId: number): boolean {
    const m = this.findMonster(dungeonIdAndDif, npcId);
    return !!m && m.exp > 0;
  }

  /**
   * KDropTable::NormalNpcDropItem (L1286) → NpcDropItem (L1117).
   * Returns the drop data and bDecreaseEndurance (the table entry has EXP).
   */
  normalNpcDrop(a: {
    dungeonIdAndDif: number; npcId: number; npcLevel: number; levelFactor: number; dungeonFactor: number; contribution: number;
    partyUserCount: number; dropRate: number; isBoss: boolean; eventDungeon: boolean; rng: DungeonRng;
  }): { drop: DropData; decreaseEndurance: boolean } {
    const drop = emptyDropData();
    const m = this.findMonster(a.dungeonIdAndDif, a.npcId);
    if (!m) return { drop, decreaseEndurance: false };
    let exp = m.exp, ed = m.ed, decreaseEndurance = false;
    if (exp > 0) { exp = this.npcExpOf(a.npcLevel); decreaseEndurance = true; }
    if (ed > 0) ed = 10 + ed * a.npcLevel;
    const lf = a.eventDungeon ? 1 : a.levelFactor;
    this.npcDropItem(drop, exp, m.edProperty, ed, m.lottery, lf, a.dungeonFactor, a.contribution, a.partyUserCount, a.dropRate, a.isBoss, a.rng);
    return { drop, decreaseEndurance };
  }

  /** KDropTable::NpcDropItem (L1117); float arithmetic as in the C++ */
  private npcDropItem(d: DropData, exp: number, edProperty: number, ed: number, lot: Lottery, lf: number, df: number, c: number,
    partyUserCount: number, dropRate: number, isBoss: boolean, rng: DungeonRng) {
    const f = Math.fround;
    d.exp = Math.trunc(f(f(f(exp * c) * df) * lf));
    const totalED = Math.trunc(f(f(f(f(ed * c) * df) * lf) * dropRate));
    if (f(rng.rand() / RAND_MAX) < edProperty) {
      d.gpNum = isBoss ? rng.rand() % 11 + 10 : rng.rand() % 2 + 2;
      d.ed = d.gpNum > 0 ? Math.trunc(totalED / d.gpNum) : 0;
      d.gpItemId = edItemId(d.ed);
      // ManyEDDropNpc: TW SetManyEDDropNpcEvent(false) without a list → never applies
    }
    if (c <= 0) return;
    const copy = lot.clone();
    copy.addMultiProbRate(c * partyUserCount);
    let rate = dropRate;
    while (rate > 0) {
      if (rate < 1) { copy.addMultiProbRate(rate); rate = 0; } else rate -= 1;
      const id = copy.decision(rng);
      if (id === CASE_BLANK) continue;
      switch (copy.param1(id)) {
        case DCP.UNARY_ITEM: d.items.push(id); break;
        case DCP.ITEM_GROUP: {
          const g = this.groups.get(id);
          if (!g) continue;
          const item = g.decision(rng);
          if (item !== CASE_BLANK) d.items.push(item);
          break;
        }
        default: continue;
      }
    }
  }

  /** KDropTable::NpcSpecialDropItem (L1469) */
  npcSpecialDrop(npcId: number, grade: number, dieState: number, items: number[], rng: DungeonRng) {
    if (dieState === NDS.BONUS_DROP) {
      if (MANA_EATERS.has(npcId)) items.push(70055);
      else if (BLOOD_EATERS.has(npcId)) items.push(70056);
    }
    switch (grade) {
      case MG.MIDDLE_BOSS_NPC: if (rng.rand() % 100 < 50) items.push(70057); break;
      case MG.BOSS_NPC: items.push(70058); break;
      case MG.DEFINITELY_DROP_HP_BALL: items.push(70057); break;
    }
  }

  /** KDropTable::StaticDropItem (L1564): one draw from a copy scaled by the contribution */
  staticDropItem(dungeonId: number, contribution: number, rng: DungeonRng): number[] {
    const l = this.staticDrop.get(dungeonId);
    if (!l || contribution <= 0) return [];
    const copy = l.clone();
    copy.addMultiProbRate(contribution);
    const id = copy.decision(rng);
    return id === CASE_BLANK ? [] : [id];
  }

  /** KDropTable::EventDropItem = StaticDropItem( 0 ) */
  eventDropItem(contribution: number, rng: DungeonRng): number[] { return this.staticDropItem(0, contribution, rng); }

  /** GS RandomEnchant (EnchantTable lottery): CASE_BLANK → 0 */
  drawRandomEnchant(rng: DungeonRng): number {
    const r = this.randomEnchant.decision(rng);
    return r === CASE_BLANK ? 0 : r;
  }
}
