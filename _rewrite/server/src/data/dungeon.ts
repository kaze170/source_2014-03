/**
 * Dungeon data (doc 11 §1): DungeonData.lua (`CXSLDungeonManager::AddDungeonData_LUA`, XSLDungeonManager.cpp L87)
 * + the per-dungeon STAGE_LIST scripts (`CXSLDungeon::OpenScriptFile`, XSLDungeon.cpp L51;
 * XSLDungeonStage.cpp; XSLDungeonSubStage.cpp), both produced by tools/extract_gamedata.ts.
 *
 * Load rules copied from the C++ (06 §3.1 conversions through luaInt / luaBool):
 *   - AddDungeonData: dungeonID and dataFileName are required; std::map::insert keeps the first entry per id.
 *   - A dungeon whose script cannot be run (DoFile failure = `error` in DungeonScripts.json) is removed from the
 *     playable map (XSLDungeonManager.cpp L69–77); its DungeonData stays (GetDungeonNpcLevel still finds it).
 *   - STAGE%d / SUB_STAGE%d / CLEAR_COND%d / NEXT_STAGE%d / NPC_GROUP_RATE%d / NPC_GROUP%d / SUB_NPC%d loops start
 *     at 0 and stop at the first missing index. A stage or sub stage whose load "fails" is still pushed (only logged).
 *   - DT_NORMAL: NPC LEVEL <= 0 → the dungeon's m_NPCLevel (after all stages are loaded).
 * Random draws use the MSVC `rand() % n` pattern and boost uniform_real(0, 100) for KLottery; both go through
 * `DungeonRng` so tests can make them deterministic.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { luaInt, luaBool } from './gamedata';
import { make } from '../proto/codec';
import type { KNPCUnitReq } from '../proto/gen/types';

type Tbl = Record<string, unknown>;

export interface DungeonRng {
  /** MSVC rand(): 0..32767 */
  rand(): number;
  /** boost::uniform_real<>(0, 100) used by KLottery::Decision */
  roulette(): number;
}
export const defaultRng: DungeonRng = {
  rand: () => Math.floor(Math.random() * 32768),
  roulette: () => Math.random() * 100,
};

/** CXSLDungeon::DUNGEON_TYPE */
export const DT = { NORMAL: 1, HENIR: 2, SECRET: 3, DEFENCE: 4 } as const;
/** CXSLDungeonSubStage::CLEAR_TYPE */
export const CT = { SUB_STAGE: 0, STAGE: 1, STAGE_FORCE: 2, STAGE_SECRET: 3, GAME: 4, FAILURE: 5 } as const;
/** CXSLUnitManager::MONSTER_GRADE */
export const MG = { NORMAL_NPC: 0, BOSS_NPC: 1, MIDDLE_BOSS_NPC: 2, DEFINITELY_DROP_HP_BALL: 3, EVENT_BOSS_NPC: 4 } as const;
/** CXSLUnitManager::NUI_DUNGEON_CHECKER1..5 (Enum.lua L2351): invisible anti-hack NPCs added to every sub stage */
export const NUI_DUNGEON_CHECKER1 = 638;
export const isDungeonChecker = (npcId: number) => npcId >= NUI_DUNGEON_CHECKER1 && npcId < NUI_DUNGEON_CHECKER1 + 5;

/** SEnum::DUNGEON_ID values used by the predicates below (DungeonEnum.lua) */
export const DI = {
  EL_FOREST_GATE_NORMAL: 30040,
  TUTORIAL_ELSWORD: 30030, TUTORIAL_ARME: 30031, TUTORIAL_LIRE: 30032, TUTORIAL_RAVEN: 30033, TUTORIAL_EVE: 30034, TUTORIAL_CHUNG: 30035,
  BATTLE_FIELD_TUTORIAL_ELSWORD: 39600, BATTLE_FIELD_TUTORIAL_AISHA: 39601, BATTLE_FIELD_TUTORIAL_LENA: 39602,
  BATTLE_FIELD_TUTORIAL_RAVEN: 39603, BATTLE_FIELD_TUTORIAL_EVE: 39604, BATTLE_FIELD_TUTORIAL_CHUNG: 39605,
  BATTLE_FIELD_TUTORIAL_ARA: 39606, BATTLE_FIELD_TUTORIAL_EL: 39607, BATTLE_FIELD_TUTORIAL_ADD: 39608,
} as const;
const TUTORIAL_IDS = new Set<number>([
  DI.TUTORIAL_ELSWORD, DI.TUTORIAL_ARME, DI.TUTORIAL_LIRE, DI.TUTORIAL_RAVEN, DI.TUTORIAL_EVE, DI.TUTORIAL_CHUNG,
  DI.BATTLE_FIELD_TUTORIAL_ELSWORD, DI.BATTLE_FIELD_TUTORIAL_AISHA, DI.BATTLE_FIELD_TUTORIAL_LENA, DI.BATTLE_FIELD_TUTORIAL_RAVEN,
  DI.BATTLE_FIELD_TUTORIAL_EVE, DI.BATTLE_FIELD_TUTORIAL_CHUNG, DI.BATTLE_FIELD_TUTORIAL_ARA, DI.BATTLE_FIELD_TUTORIAL_EL,
  DI.BATTLE_FIELD_TUTORIAL_ADD,
]);
/** CXSLDungeon::IsTutorialDungeon (XSLDungeon.cpp L598) */
export const isTutorialDungeon = (id: number) => TUTORIAL_IDS.has(id);
/** CXSLDungeon::IsSinglePlayDungeon (XSLDungeon.cpp L908): the tutorials + EL_FOREST_GATE_NORMAL */
export const isSinglePlayDungeon = (id: number) => id === DI.EL_FOREST_GATE_NORMAL || TUTORIAL_IDS.has(id);

export interface DungeonNpc {
  npcId: number; keyCode: number; focusCamera: boolean; startPos: number[]; active: boolean; showGage: boolean;
  addPos: { x: number; y: number; z: number }; rate: number; level: number; hasBossGage: boolean; showBossName: boolean;
  showSubBossName: boolean; siegeMode: boolean; isRight: boolean; noDrop: boolean; unitScale: number; monsterGrade: number;
  bossGaugeHPLines: number; allyNpc: boolean; showBossNameDelay: number; stopAtStartState: boolean;
  subNpc: boolean; subNpcIndex: number; subNpcRate: number;
}
export interface NextStage { clearType: number; stage: number; sub: number; rate: number; speech: number }
export interface SubStage {
  mainLine: number; startLine: number; endLine: number; goType: number; extraNpcStartPos: number; extraNpcIsLeft: boolean;
  dropTimes: Map<number, number>; expRate: Map<number, number>;
  /** CLEAR_COND%d → NEXT_STAGE%d list */
  clearConds: NextStage[][];
  /** KLottery m_kNpcGroupRate: [groupID, prob] in std::map (ascending id) order */
  groupRate: [number, number][];
  groups: Map<number, DungeonNpc[]>;
}
export interface Stage { worldId: number; stageType: number; subStages: SubStage[] }
export interface DungeonInfo {
  id: number; dataFileName: string; minLevel: number; maxLevel: number; npcLevel: number; requireDungeonID: number;
  requireSpirit: number; difficulty: number; normalOnly: boolean; timeLimit: number; dungeonType: number;
  relativeMonsterLevel: boolean; eventDungeon: boolean;
  /** entry ticket (CheckRequiredItemToEnterDungeonRoom, doc 14 §7.5) */
  requireItemID: number; requireItemCount: number;
  /** m_bSwitchingWithEventInfo (KGameEventManager::IsEnableDungeon) */
  switchingWithEventInfo: boolean;
}
export interface Dungeon { info: DungeonInfo; stages: Stage[] }

/** KLuaManager::BeginTable(i) / GetValue(i) loops over 1..n: the extractor writes pure arrays as JSON arrays and
 *  mixed tables as objects with "1", "2", … keys */
function arrayPart(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== 'object') return [];
  const o = v as Tbl, out: unknown[] = [];
  for (let i = 1; o[String(i)] !== undefined; i++) out.push(o[String(i)]);
  return out;
}
const asTbl = (v: unknown): Tbl | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Tbl : undefined);
/** BeginTable(name) succeeds for any table value, including arrays */
const isTable = (v: unknown) => v !== null && typeof v === 'object';
/** KLuaManager::GetValue(int index, int&) on an array element */
const numOf = (v: unknown): number | undefined =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined;
const toI8 = (n: number) => ((Math.trunc(n) << 24) >> 24);
const toU16 = (n: number) => Math.trunc(n) & 0xffff;
const toF32 = (n: number) => Math.fround(n);

/** CXSLDungeonSubStage::SubStageData::FetchNPCData (XSLDungeonSubStage.cpp L98); null = NPC_ID missing */
function fetchNpc(t: Tbl): DungeonNpc | null {
  const npcId = luaInt(t, 'NPC_ID', 0);
  if (npcId === 0) return null; // NUI_NONE → load failure (no HK script has one)
  const startPos: number[] = [];
  const sp = t.START_POS;
  if (isTable(sp)) for (const v of arrayPart(sp)) { const n = numOf(v); if (n === undefined) break; if (Math.trunc(n) >= 0) startPos.push(Math.trunc(n)); }
  const f = (k: string, d: number) => toF32(numOf(t[k]) ?? d);
  const delay = f('SHOW_BOSS_NAME_DELAY_TIME', -1);
  return {
    npcId, keyCode: luaInt(t, 'KEY_CODE', 0), focusCamera: luaBool(t, 'FOCUS_CAMERA', false), startPos,
    active: luaBool(t, 'ACTIVE', true), showGage: luaBool(t, 'GAGE_BAR', true),
    addPos: { x: f('ADD_POS_X', 0), y: f('ADD_POS_Y', 0), z: f('ADD_POS_Z', 0) },
    rate: luaInt(t, 'RATE', 100), level: luaInt(t, 'LEVEL', 0), hasBossGage: luaBool(t, 'HAVE_BOSS_GAGE', false),
    showBossName: luaBool(t, 'SHOW_BOSS_NAME', false) || delay !== -1, showSubBossName: luaBool(t, 'SHOW_SUB_BOSS_NAME', false),
    siegeMode: luaBool(t, 'SIEGE_MODE', false), isRight: luaBool(t, 'IS_RIGHT', false), noDrop: luaBool(t, 'NO_DROP', false),
    unitScale: f('UNIT_SCALE', -1), monsterGrade: luaInt(t, 'MONSTER_GRADE', MG.NORMAL_NPC),
    bossGaugeHPLines: luaInt(t, 'BOSS_GAUGE_HP_LINES', 1), allyNpc: luaBool(t, 'ALLY_NPC', false), showBossNameDelay: delay,
    stopAtStartState: luaBool(t, 'STOP_AT_START_STATE', false), subNpc: false, subNpcIndex: 0, subNpcRate: 0,
  };
}

/** one NPC_GROUP / NPC_GROUP%d table: entries with SUB_NPC%d children become sub NPCs (index = entry index, 1-based) */
function loadGroup(g: unknown, warn: (m: string) => void): DungeonNpc[] {
  const out: DungeonNpc[] = [];
  arrayPart(g).forEach((e, idx) => {
    const t = asTbl(e);
    if (!t) return; // BeginTable(i) on a non-table fails → the loop stops (never happens in HK data)
    let sub = false;
    for (let j = 0; ; j++) {
      const s = asTbl(t[`SUB_NPC${j}`]);
      if (!s) break;
      sub = true;
      const n = fetchNpc(s);
      if (!n) { warn(`SUB_NPC${j} without NPC_ID`); continue; }
      n.subNpc = true; n.subNpcIndex = idx + 1; n.subNpcRate = luaInt(s, 'SUB_NPC_RATE', 0);
      out.push(n);
    }
    if (!sub) { const n = fetchNpc(t); if (n) out.push(n); else warn('NPC without NPC_ID'); }
  });
  return out;
}

/** CXSLDungeonSubStage::SubStageData::LoadData */
function loadSubStage(t: Tbl, warn: (m: string) => void): SubStage {
  const ss: SubStage = {
    mainLine: luaInt(t, 'MAIN_LINE_SET', 0), startLine: luaInt(t, 'START_LINE_SET', -1), endLine: luaInt(t, 'END_LINE_SET', -1),
    goType: luaInt(t, 'GO_TYPE', 0), extraNpcStartPos: luaInt(t, 'EXTRA_NPC_START_POS', -1), extraNpcIsLeft: luaBool(t, 'EXTRA_NPC_IS_LEFT', false),
    dropTimes: new Map(), expRate: new Map(), clearConds: [], groupRate: [], groups: new Map(),
  };
  for (const e of arrayPart(t.CREATED_NPC_DROP_TIMES)) {
    const d = asTbl(e); if (!d) break;
    const id = luaInt(d, 'NPC_ID', 0), n = luaInt(d, 'DROP_TIMES', 0);
    if (id !== 0 && n > 0 && !ss.dropTimes.has(id)) ss.dropTimes.set(id, n); // GetNpcDropTimes returns the first match
  }
  for (let c = 0; ; c++) {
    const cc = asTbl(t[`CLEAR_COND${c}`]);
    if (!cc) break;
    const list: NextStage[] = [];
    for (let n = 0; ; n++) {
      const ns = cc[`NEXT_STAGE${n}`];
      if (!isTable(ns)) break;
      const a = arrayPart(ns).map(numOf);
      const at = (i: number, d: number) => { const v = a[i]; return v === undefined ? d : Math.trunc(v); };
      // GetValue(1) into iValue = 0; failures leave the preset values
      list.push({ clearType: at(0, 0), stage: at(1, -1), sub: at(2, -1), rate: at(3, 100), speech: at(4, 0) });
    }
    ss.clearConds.push(list);
  }
  for (const e of arrayPart(t.NPC_EXP_RATE)) {
    const d = asTbl(e); if (!d) break;
    const id = luaInt(d, 'NPC_ID', 0);
    const r = Math.fround(numOf(d.EXP_RATE) ?? 1);
    if (id !== 0 && r >= 0 && !ss.expRate.has(id)) ss.expRate.set(id, r);
  }
  // New_LoadNPCData (L271): NPC_GROUP_RATE → NPC_GROUP%d, otherwise LoadNPCData: NPC_GROUP as group 0 at 100 %
  const rates = asTbl(t.NPC_GROUP_RATE) ?? (Array.isArray(t.NPC_GROUP_RATE) ? {} : undefined);
  if (!rates) {
    ss.groupRate.push([0, 100]);
    ss.groups.set(0, isTable(t.NPC_GROUP) ? loadGroup(t.NPC_GROUP, warn) : []);
    return ss;
  }
  let total = 0, leaked = false;
  for (let i = 0; ; i++) {
    const r = rates[`NPC_GROUP_RATE${i}`];
    if (!isTable(r)) break;
    const v = numOf(arrayPart(r)[0]);
    if (v === undefined) { warn(`NPC_GROUP_RATE${i}[1] is not a number`); return ss; } // `return false` with the table stack open
    // `break` without EndTable: the following lookups run inside NPC_GROUP_RATE, so no NPC_GROUP%d is found
    if (Math.fround(v) <= 0) { leaked = true; break; }
    if (total + v > 100.000001) { warn(`NPC_GROUP_RATE${i} over 100`); continue; } // KLottery::AddCase rejects
    total += v;
    const ex = ss.groupRate.find(x => x[0] === i);
    if (ex) ex[1] += v; else ss.groupRate.push([i, v]);
  }
  if (total < 100) warn(`NPC_GROUP_RATE total ${total} < 100`);
  if (leaked) { warn('NPC_GROUP_RATE entry <= 0: groups not loaded'); return ss; }
  for (let g = 0; ; g++) {
    const grp = t[`NPC_GROUP${g}`];
    if (!isTable(grp)) break;
    ss.groups.set(g, loadGroup(grp, warn));
  }
  return ss;
}

/** CXSLDungeonStage::StageData::LoadData */
function loadStage(t: Tbl, warn: (m: string) => void): Stage {
  const st: Stage = { worldId: luaInt(t, 'WORLD_ID', -1), stageType: 0, subStages: [] };
  // LUA_GET_VALUE_RETURN: no WORLD_ID → return false before STAGE_TYPE and the sub stages (the stage is still pushed)
  if (numOf(t.WORLD_ID) === undefined) { warn('WORLD_ID missing'); return st; }
  st.stageType = luaInt(t, 'STAGE_TYPE', 0);
  for (let i = 0; ; i++) {
    const s = asTbl(t[`SUB_STAGE${i}`]);
    if (!s) break;
    st.subStages.push(loadSubStage(s, m => warn(`SUB_STAGE${i}: ${m}`)));
  }
  return st;
}

export class DungeonManager {
  /** m_mapDungeonData: every AddDungeonData entry (first per id) */
  readonly data = new Map<number, DungeonInfo>();
  /** m_mapDungeon: dungeons whose script loaded */
  readonly dungeons = new Map<number, Dungeon>();
  readonly warnings: string[] = [];

  static load(dir: string, expected?: { DungeonData?: { calls: number }; DungeonScripts?: { calls: number } }): DungeonManager {
    const m = new DungeonManager();
    const ddPath = join(dir, 'DungeonData.json'), dsPath = join(dir, 'DungeonScripts.json');
    if (!existsSync(ddPath) || !existsSync(dsPath)) throw new Error(`gamedata: missing ${ddPath} or ${dsPath} (run tools/extract_gamedata.ts)`);
    const calls = (JSON.parse(readFileSync(ddPath, 'utf8')) as { calls: [string, ...unknown[]][] }).calls;
    if (expected?.DungeonData && expected.DungeonData.calls !== calls.length) throw new Error(`gamedata: DungeonData.json has ${calls.length} calls, index.json says ${expected.DungeonData.calls}`);
    const files = (JSON.parse(readFileSync(dsPath, 'utf8')) as { files: Record<string, { STAGE_LIST?: unknown; error?: string }> }).files;
    if (expected?.DungeonScripts && expected.DungeonScripts.calls !== Object.keys(files).length) throw new Error('gamedata: DungeonScripts.json file count differs from index.json');
    for (const [name, t] of calls) {
      if (name !== 'AddDungeonData') continue;
      m.addDungeonData(t as Tbl);
    }
    // XSLDungeonManager.cpp L63: std::map order; a script failure removes the dungeon
    for (const info of [...m.data.values()].sort((a, b) => a.id - b.id)) {
      const f = files[info.dataFileName];
      if (!f || f.error) { m.warnings.push(`dungeon ${info.id}: ${info.dataFileName}: ${f?.error ?? 'not extracted'}`); continue; }
      m.dungeons.set(info.id, { info, stages: m.openScript(info, f.STAGE_LIST) });
    }
    return m;
  }

  private addDungeonData(t: Tbl) {
    const id = luaInt(t, 'dungeonID', -1);
    const file = t.dataFileName;
    if (id === -1 || typeof file !== 'string') return; // LUA_GET_VALUE_RETURN(_ENUM) → return false
    if (this.data.has(id)) return; // std::map::insert keeps the first
    const f = (k: string, d: number) => toF32(numOf(t[k]) ?? d);
    this.data.set(id, {
      id, dataFileName: file, minLevel: luaInt(t, 'm_MinLevel', 0), maxLevel: luaInt(t, 'm_MaxLevel', 0), npcLevel: luaInt(t, 'm_NPCLevel', 0),
      requireDungeonID: luaInt(t, 'requireDungeonID', 0), requireSpirit: luaInt(t, 'requireSpirit', 0), difficulty: luaInt(t, 'difficulty', 0),
      normalOnly: luaBool(t, 'normalOnly', false), timeLimit: f('m_fTimeLimit', -1), dungeonType: luaInt(t, 'm_eDungeonType', DT.NORMAL),
      relativeMonsterLevel: luaBool(t, 'm_bRelativeMonsterLevel', false), eventDungeon: luaBool(t, 'm_bEventDungeon', false),
      requireItemID: luaInt(t, 'requireItemID', 0), requireItemCount: luaInt(t, 'requireItemCount', 0),
      switchingWithEventInfo: luaBool(t, 'm_bSwitchingWithEventInfo', false),
    });
  }

  /** CXSLDungeon::OpenScriptFile after the DoFile calls */
  private openScript(info: DungeonInfo, sl: unknown): Stage[] {
    const stages: Stage[] = [];
    const list = asTbl(sl);
    if (list) {
      for (let i = 0; ; i++) {
        const s = asTbl(list[`STAGE${i}`]);
        if (!s) break;
        stages.push(loadStage(s, msg => this.warnings.push(`dungeon ${info.id} STAGE${i}: ${msg}`)));
      }
    }
    if (info.dungeonType === DT.NORMAL) {
      for (const st of stages) for (const ss of st.subStages) for (const g of ss.groups.values()) for (const n of g) if (n.level <= 0) n.level = info.npcLevel;
    }
    return stages;
  }

  private subStage(id: number, stage: number, sub: number): SubStage | undefined {
    return this.dungeons.get(id)?.stages[stage]?.subStages[sub];
  }

  /** KLottery::Decision over m_kNpcGroupRate; GetRandomNpcGruopID maps CASE_BLANK to 0 */
  private randomGroup(ss: SubStage, rng: DungeonRng): number {
    const r = rng.roulette();
    let acc = 0;
    for (const [id, p] of ss.groupRate) { acc += p; if (r <= acc) return id; }
    return 0;
  }

  /** CXSLDungeonManager::GetNPCData (XSLDungeon.cpp L227): null = false (ERR_ROOM_22) */
  getNPCData(id: number, stage: number, relativeLevel: number, rng: DungeonRng = defaultRng): { npcData: Map<number, KNPCUnitReq[]>; bossStage: boolean } | null {
    const d = this.dungeons.get(id);
    if (!d || stage < 0 || stage >= d.stages.length) return null;
    const npcData = new Map<number, KNPCUnitReq[]>();
    let bossStage = false;
    const subs = d.stages[stage]!.subStages;
    for (let i = 0; i < subs.length; i++) {
      const ss = subs[i]!;
      const list: KNPCUnitReq[] = [];
      let subIndex = -1, subAcc = 0, subPicked = false;
      const group = ss.groups.get(this.randomGroup(ss, rng));
      if (!group) return null;
      for (const n of group) {
        if (!n.subNpc) {
          if (n.rate < rng.rand() % 100) continue;
        } else {
          if (subIndex !== n.subNpcIndex) { subPicked = false; subAcc = 0; subIndex = n.subNpcIndex; }
          if (subPicked) continue;
          const r = rng.rand() % 100;
          subAcc += n.subNpcRate;
          if (r >= subAcc || r >= n.rate) continue;
          subPicked = true;
        }
        const req = initNPCUnitReq();
        req.m_NPCID = n.npcId;
        req.m_KeyCode = toI8(n.keyCode);
        req.m_bFocusCamera = n.focusCamera;
        req.m_nStartPos = n.startPos.length === 0 ? 0 : n.startPos[rng.rand() % n.startPos.length]!;
        req.m_bActive = n.active;
        req.m_bShowGage = n.showGage;
        req.m_AddPos = { ...n.addPos };
        req.m_Level = toI8(d.info.relativeMonsterLevel ? relativeLevel + n.level : n.level);
        req.m_bHasBossGage = n.hasBossGage;
        req.m_bShowBossName = n.showBossName;
        req.m_bShowSubBossName = n.showSubBossName;
        req.m_bSiegeMode = n.siegeMode;
        req.m_bIsRight = n.isRight;
        req.m_bNoDrop = n.noDrop;
        req.m_fUnitScale = n.unitScale;
        req.m_cMonsterGrade = toI8(n.monsterGrade);
        req.m_usBossGaugeHPLines = toU16(n.bossGaugeHPLines);
        req.m_bAllyNpc = n.allyNpc;
        req.m_fShowBossNameDelayTime = n.showBossNameDelay;
        req.m_bStopAtStartState = n.stopAtStartState;
        if (req.m_cMonsterGrade === MG.BOSS_NPC) bossStage = true;
        list.push(req);
      }
      npcData.set(i, list);
    }
    return { npcData, bossStage };
  }

  /** CXSLDungeon::GetStartPosByRandom (XSLDungeon.cpp L389) */
  getStartPosByRandom(id: number, stage: number, sub: number, rng: DungeonRng = defaultRng): number {
    const ss = this.subStage(id, stage, sub);
    if (!ss) return -1;
    const group = ss.groups.get(this.randomGroup(ss, rng));
    if (!group) return -1;
    let pos = -1;
    for (const n of group) {
      if (!n.active || n.noDrop || n.startPos.length === 0) continue;
      pos = n.startPos[0]!;
      if (rng.rand() % 2) break;
    }
    return pos;
  }

  /** CXSLDungeonSubStage::SubStageData::GetNextStage (XSLDungeonSubStage.cpp L333) */
  getNextStage(id: number, stage: number, sub: number, clearCond: number, secretPad = 0, rng: DungeonRng = defaultRng): NextStage | null {
    const ss = this.subStage(id, stage, sub);
    if (!ss || clearCond < 0 || clearCond >= ss.clearConds.length) return null;
    const list = ss.clearConds[clearCond]!;
    if (list.length === 3 && list[0]!.clearType === CT.STAGE_SECRET) {
      // SECRET_STAGE_PAD: SSP_SECRET 1 → [1], SSP_ELITE 2 → [2], otherwise [0]
      return { ...list[secretPad === 1 ? 1 : secretPad === 2 ? 2 : 0]! };
    }
    const r = rng.rand() % 100;
    let acc = 0;
    for (const n of list) { acc += n.rate; if (r < acc) return { ...n }; }
    return null;
  }

  /** CXSLDungeon::GetNPCDropTime */
  npcDropTime(id: number, stage: number, sub: number, npcId: number): number {
    return this.subStage(id, stage, sub)?.dropTimes.get(npcId) ?? 0;
  }

  /** CXSLDungeon::GetStageType (ST_NONE 0 when out of range) */
  stageType(id: number, stage: number): number {
    return this.dungeons.get(id)?.stages[stage]?.stageType ?? 0;
  }

  /** CXSLDungeonManager::GetNPCExpRate → SubStageData::GetNpcExpRate: first NPC_EXP_RATE match, else 1 */
  npcExpRate(id: number, stage: number, sub: number, npcId: number): number {
    return this.subStage(id, stage, sub)?.expRate.get(npcId) ?? 1;
  }

  /** CXSLDungeonManager::IsEventDungeon (m_bEventDungeon of DungeonData) */
  isEventFlagged(id: number): boolean { return this.data.get(id)?.eventDungeon ?? false; }

  /** CXSLDungeonManager::GetDungeonType (DT_NORMAL when unknown) */
  dungeonType(id: number): number { return this.data.get(id)?.dungeonType ?? DT.NORMAL; }

  /** CXSLDungeonManager::GetPlayTimeLimit (−1 when unknown) */
  playTimeLimit(id: number): number { return this.data.get(id)?.timeLimit ?? -1; }

  /** CXSLDungeonManager::GetRequireDungeonID */
  requireDungeonID(id: number): number { return this.data.get(id)?.requireDungeonID ?? 0; }

  /**
   * KDungeonRoom::GetSubStageExpNpcNum input (DungeonRoom.cpp L3120–3146): per sub stage of the loaded NPC lists, the
   * number of NPCs (NO_DROP included, the checker excluded) for which `isExpNpc(npcId)` holds.
   */
  static countExpNpcs(npcData: Map<number, KNPCUnitReq[]>, isExpNpc: (npcId: number) => boolean): Map<number, number> {
    const m = new Map<number, number>();
    for (const [sub, list] of npcData) m.set(sub, list.filter(n => !isDungeonChecker(n.m_NPCID) && isExpNpc(n.m_NPCID)).length);
    return m;
  }

  /** CXSLDungeonManager::GetDungeonNpcLevel (m_mapDungeonData) */
  npcLevel(id: number): number { return this.data.get(id)?.npcLevel ?? 0; }
}

/** KNPCUnitReq::Init (CommonPacket.h) */
export function initNPCUnitReq(): KNPCUnitReq {
  return make<KNPCUnitReq>('KNPCUnitReq', {
    m_UID: -1, m_NPCID: -1, m_bAggressive: true, m_KeyCode: -1, m_fUnitScale: -1, m_cTeamNum: 2, m_cAllyTeam: 2,
    m_iAllyUID: -1n, m_fShowBossNameDelayTime: -1,
  });
}
