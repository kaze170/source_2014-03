/**
 * Original dungeon rank + reward pipeline.
 * Sources: ResultData_new.lua (TW), ExpTable.lua (data036), NpcExpTable.lua,
 * DropTable.lua DungeonID=30000 (DI_RUBEN_EL_TREE_NORMAL), DungeonData m_NPCLevel=2,
 * X2ComboManager.cpp (DUNGEON_RANK_NEW), Handlers_Room.cpp clear/rank EXP.
 */

// ---- RANK_TYPE (ResultData_new.lua) ----
export const RT = {
  NONE: 0, F: 1, E: 2, D: 3, C: 4, B: 5, A: 6, S: 7, SS: 8,
} as const;
export type RankType = (typeof RT)[keyof typeof RT];

export const RANK_NAME: Record<number, string> = {
  0: "NONE", 1: "F", 2: "E", 3: "D", 4: "C", 5: "B", 6: "A", 7: "S", 8: "SS",
};

/** DI_RUBEN_EL_TREE_NORMAL + DL_NORMAL(0) = 30000. WEIGHT_BY_DUNGEONID → 1.0 */
export const EL_TREE_DUNGEON_ID = 30000;
export const EL_TREE_NPC_LEVEL = 2; // DungeonData.lua m_NPCLevel

// ---- ExpTable.lua (level → [needExp, totalExp]) ----
const EXP_TABLE: Record<number, [number, number]> = {
  1: [0, 0],
  2: [600, 600],
  3: [1300, 1900],
  4: [2000, 3900],
  5: [2800, 6700],
  6: [3800, 10500],
  7: [4900, 15400],
  8: [6200, 21600],
  9: [7700, 29300],
  10: [9700, 39000],
  11: [11800, 50800],
  12: [14600, 65400],
  13: [17700, 83100],
  14: [21300, 104400],
  15: [25700, 130100],
  16: [30800, 160900],
  17: [36700, 197600],
  18: [43400, 241000],
  19: [50900, 291900],
  20: [60300, 352200],
  21: [71100, 423300],
  22: [83300, 506600],
  23: [97400, 604000],
  24: [113500, 717500],
  25: [132000, 849500],
  26: [152500, 1002000],
  27: [175800, 1177800],
  28: [202000, 1379800],
  29: [231300, 1611100],
  30: [264600, 1875700],
  31: [303200, 2178900],
  32: [346400, 2525300],
  33: [396100, 2921400],
  34: [451300, 3372700],
  35: [513100, 3885800],
  36: [583300, 4469100],
  37: [661500, 5130600],
  38: [747200, 5877800],
  39: [843200, 6721000],
  40: [954000, 7675000],
  41: [1077600, 8752600],
  42: [1218300, 9970900],
  43: [1377300, 11348200],
  44: [1554800, 12903000],
  45: [1752300, 14655300],
  46: [1972900, 16628200],
  47: [2218900, 18847100],
  48: [2490000, 21337100],
  49: [2790200, 24127300],
  50: [3132600, 27259900],
  51: [3519900, 30779800],
  52: [3959200, 34739000],
  53: [4448600, 39187600],
  54: [4995400, 44183000],
  55: [5607500, 49790500],
  56: [6287200, 56077700],
  57: [7043000, 63120700],
  58: [7876700, 70997400],
  59: [8798800, 79796200],
  60: [9841800, 89638000],
  61: [11025700, 100663700],
  62: [12357700, 113021400],
  63: [13842500, 126863900],
  64: [15506400, 142370300],
  65: [17364200, 159734500],
  66: [19423000, 179157500],
  67: [21697600, 200855100],
  68: [24223900, 225079000],
  69: [26999200, 252078200],
  70: [30146800, 282225000],
  71: [33707500, 315932500],
  72: [37715800, 353648300],
  73: [42182800, 395831100],
  74: [47185300, 443016400],
  75: [52752600, 495769000],
  76: [58926800, 554695800],
  77: [65756100, 620451900],
  78: [73303500, 693755400],
  79: [81625800, 775381200],
  80: [91056800, 866438000],
};

// ---- NpcExpTable.lua (npc level → exp) ----
const NPC_EXP_TABLE: Record<number, number> = {
  1: 9,
  2: 18,
  3: 27,
  4: 36,
  5: 46,
  6: 57,
  7: 67,
  8: 78,
  9: 90,
  10: 101,
  11: 114,
  12: 126,
  13: 139,
  14: 153,
  15: 167,
  16: 182,
  17: 197,
  18: 212,
  19: 229,
  20: 246,
  21: 263,
  22: 281,
  23: 300,
  24: 320,
  25: 340,
  26: 361,
  27: 383,
  28: 406,
  29: 429,
  30: 454,
  31: 479,
  32: 506,
  33: 533,
  34: 561,
  35: 591,
  36: 622,
  37: 653,
  38: 686,
  39: 721,
  40: 756,
  41: 793,
  42: 832,
  43: 872,
  44: 913,
  45: 956,
  46: 1001,
  47: 1047,
  48: 1095,
  49: 1145,
  50: 1197,
  51: 1252,
  52: 1308,
  53: 1366,
  54: 1427,
  55: 1490,
  56: 1556,
  57: 1624,
  58: 1695,
  59: 1768,
  60: 1845,
  61: 1925,
  62: 2007,
  63: 2093,
  64: 2183,
  65: 2276,
  66: 2372,
  67: 2473,
  68: 2577,
  69: 2685,
  70: 2798,
  71: 2916,
  72: 3037,
  73: 3164,
  74: 3296,
  75: 3433,
  76: 3575,
  77: 3723,
  78: 3877,
  79: 4037,
  80: 4203,
};

/**
 * DropTable.lua AddMonsterDropInfo for DungeonID=30000.
 * Exp>0 is a gate (amount = NpcExpTable[level]); ED is ED-per-level.
 * Rows missing → monster grants nothing (gates 625/626, chest 20).
 */
const EL_TREE_DROP: Record<number, { expGate: number; edPerLevel: number; edProperty: number }> = {
  5: { expGate: 1, edPerLevel: 16, edProperty: 100 },    // Benders (boss)
  20: { expGate: 0, edPerLevel: 16, edProperty: 100 },   // chest proxy
  21: { expGate: 0, edPerLevel: 16, edProperty: 100 },
  134: { expGate: 1, edPerLevel: 16, edProperty: 100 },  // Giant Pporu
  201: { expGate: 1, edPerLevel: 16, edProperty: 100 },  // Thief Thin Zero
  618: { expGate: 1, edPerLevel: 16, edProperty: 100 },  // Chicken
  // 632 chicken_female: no row in TW DropTable for 30000 → nothing
};

/** XSLUnitManager monster type factor: normal 1, middle boss 4, boss 12. */
export function monsterTypeFactor(grade: 0 | 1 | 2): number {
  return grade === 1 ? 12 : grade === 2 ? 4 : 1;
}

export interface NpcKillReward {
  exp: number;
  ed: number; // offered floor ED (pre-roll amount when property < 100; 0 if roll fails)
  edDrops: boolean;
}

/** GetNpcReward + dungeon type factor (Handlers_Room.cpp:3239+). */
export function getNpcKillReward(npcId: number, npcLevel: number, grade: 0 | 1 | 2 = 0): NpcKillReward {
  const row = EL_TREE_DROP[npcId];
  if (!row) return { exp: 0, ed: 0, edDrops: false };
  const level = npcLevel > 0 ? npcLevel : 1;
  let exp = 0;
  if (row.expGate > 0) exp = NPC_EXP_TABLE[level] ?? NPC_EXP_TABLE[80] ?? 0;
  let edDrops = true;
  let ed = 0;
  if (row.edPerLevel > 0) {
    if (row.edProperty < 100) {
      edDrops = Math.random() * 100 < row.edProperty;
    }
    if (edDrops) ed = 10 + row.edPerLevel * level;
  }
  const f = monsterTypeFactor(grade);
  return { exp: exp * f, ed: ed * f, edDrops };
}

// ---- Player EXP / level-up (CX2EXPTable::GetLevel) ----
export function needExpForLevel(level: number): number {
  return EXP_TABLE[level]?.[0] ?? 0;
}
export function totalExpForLevel(level: number): number {
  return EXP_TABLE[level]?.[1] ?? 0;
}
/** Highest level whose totalExp <= exp (level 1 always). */
export function levelFromExp(exp: number): number {
  let lv = 1;
  for (let i = 2; i <= 80; i++) {
    const total = EXP_TABLE[i]?.[1] ?? Number.MAX_SAFE_INTEGER;
    if (exp >= total) lv = i;
    else break;
  }
  return lv;
}
export const MAX_LEVEL = 80;

// ---- Combo score (X2ComboManager, DUNGEON_RANK_NEW) ----
/** Bank a finished combo chain into ComboScoreFull: ceil(n/5)*n. */
export function bankComboScore(comboNum: number): number {
  if (comboNum < 1) return 0;
  return Math.ceil(comboNum / 5) * comboNum;
}

// ---- Result ranks (ResultData_new.lua) ----
export interface RankKillWeights {
  normal: number;
  lowElite: number;
  highElite: number;
  middleBoss: number;
  boss: number;
}

export function monsterWeight(w: RankKillWeights): number {
  return w.normal * 1 + w.lowElite * 2 + w.highElite * 3 + w.middleBoss * 4 + w.boss * 12;
}

export interface RankAxisInput {
  dungeonIdAndDiff: number; // 30000
  playSec: number;
  comboScore: number;
  techScore: number;
  skillsUsed: number; // unique skill kinds
  totalGivenDamage: number;
  totalAttackedDamage: number;
  totalRecoveryHP: number;
  baseHP: number;
  kills: RankKillWeights;
  endNumMember?: number; // 1 solo
  partyTotalGivenDamage?: number;
}

export interface DungeonRanks {
  combo: number;
  technical: number;
  damaged: number;
  time: number;
  total: number;
  /** Sum of axis bonus percents, capped 0.15 (ResultProcess :2046). */
  rankBonusRate: number;
  comboRaw: number;
  techRaw: number;
  damageRaw: number;
  timeRaw: number;
}

export function computeDungeonRanks(input: RankAxisInput): DungeonRanks {
  const member = input.endNumMember ?? 1;
  const partyDmg = input.partyTotalGivenDamage ?? input.totalGivenDamage;
  const w = monsterWeight(input.kills);
  const weight = Math.max(w, 1);
  const fConst = 1.0; // WEIGHT_BY_DUNGEONID(30000)

  // COMBO: fComboResult = comboScore / (weight * const) * sqrt(member)
  const comboRaw = (input.comboScore / (weight * fConst)) * Math.sqrt(member);
  let combo: number = RT.F;
  let comboBonus = 0;
  if (comboRaw > 65) { combo = RT.SS; comboBonus = 0.05; }
  else if (comboRaw >= 45) { combo = RT.S; comboBonus = 0.03; }
  else if (comboRaw >= 30) { combo = RT.A; comboBonus = 0.01; }
  else if (comboRaw >= 15) combo = RT.B;
  else if (comboRaw >= 2) combo = RT.C;

  // TECHNICAL: skill kind bonus then / weight
  let nSkillBonus = 1.0;
  const su = input.skillsUsed;
  if (su > 7) nSkillBonus = 1.21;
  else if (su === 7) nSkillBonus = 1.18;
  else if (su === 6) nSkillBonus = 1.15;
  else if (su === 5) nSkillBonus = 1.12;
  else if (su === 4) nSkillBonus = 1.07;
  else if (su === 3) nSkillBonus = 1.04;
  else if (su === 2) nSkillBonus = 1.02;
  const techRaw = ((input.techScore * nSkillBonus) / (weight * fConst)) * Math.sqrt(member);
  let technical: number = RT.F;
  let techBonus = 0;
  if (techRaw > 750) { technical = RT.SS; techBonus = 0.05; }
  else if (techRaw >= 500) { technical = RT.S; techBonus = 0.03; }
  else if (techRaw >= 350) { technical = RT.A; techBonus = 0.01; }
  else if (techRaw >= 250) technical = RT.B;
  else if (techRaw >= 50) technical = RT.C;

  // DAMAGE: (attacked - 0.5*recovery) / baseHP * 100
  const damageRaw =
    ((input.totalAttackedDamage - input.totalRecoveryHP * 0.5) / Math.max(input.baseHP, 1)) * 100;
  let damaged: number = RT.F;
  let damageBonus = 0;
  if (damageRaw <= 20) { damaged = RT.SS; damageBonus = 0.03; }
  else if (damageRaw <= 50) { damaged = RT.S; damageBonus = 0.02; }
  else if (damageRaw <= 90) { damaged = RT.A; damageBonus = 0.01; }
  else if (damageRaw <= 150) damaged = RT.B;
  else if (damageRaw <= 900) damaged = RT.C;

  // TIME: playSec / (const * weight)
  const timeRaw = input.playSec / (fConst * weight);
  let time: number = RT.F;
  let timeBonus = 0;
  if (timeRaw <= 3.5) { time = RT.SS; timeBonus = 0.03; }
  else if (timeRaw <= 4.2) { time = RT.S; timeBonus = 0.02; }
  else if (timeRaw <= 5.0) { time = RT.A; timeBonus = 0.01; }
  else if (timeRaw <= 6.0) time = RT.B;
  else if (timeRaw <= 10) time = RT.C;

  // TOTAL: sum thresholds (DUNGEON_TOTAL_RANK_RESULT)
  const sum = combo + technical + damaged + time;
  let total: number = RT.F;
  if (sum >= 29) total = RT.SS;
  else if (sum >= 27) total = RT.S;
  else if (sum >= 20) total = RT.A;
  else if (sum >= 14) total = RT.B;
  else if (sum >= 10) total = RT.C;
  else if (sum >= 4) total = RT.D;

  let rankBonusRate = comboBonus + techBonus + damageBonus + timeBonus;
  if (rankBonusRate > 0.15) rankBonusRate = 0.15;

  return { combo, technical, damaged, time, total, rankBonusRate, comboRaw, techRaw, damageRaw, timeRaw };
}

/** Clear bonus EXP = 30% of run EXP (Handlers_Room.cpp:4587). */
export function clearBonusExp(runExp: number): number {
  return Math.floor(runExp * 0.3);
}

/** Apply total EXP; returns new level (may level multiple times). */
export function applyExp(exp: number, addExp: number): { exp: number; level: number; leveled: boolean } {
  const next = Math.max(0, exp + addExp);
  const before = levelFromExp(exp);
  const after = Math.min(levelFromExp(next), MAX_LEVEL);
  return { exp: next, level: after, leveled: after > before };
}
