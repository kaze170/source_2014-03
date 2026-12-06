/**
 * KResultProcess::Result_DUNGEON (ResultProcess.cpp L724) for the v1 normal dungeon (doc 14 §4.2, §7.1, §7.2):
 * the four rank functions and the total rank of ResultData_new.lua (TW), rank bonus, clear bonus and ResetEXP.
 * Not in v1 (M2-5): MVP bonus (needs ≥ 3 members and is 0 for solo), PC-bang / event / channel / premium bonuses,
 * party EXP, payment items, quests, henir, defence dungeons.
 */
import { MTF } from '../data/drop';

/** CXSLDungeon::RANK_TYPE */
export const RANK = { NONE: 0, F: 1, E: 2, D: 3, C: 4, B: 5, A: 6, S: 7, SS: 8 } as const;

/** ResultData_new.lua WEIGHT_BY_DUNGEONID (doc 14 §7.1) */
export function weightByDungeonId(idAndDif: number): number {
  if (idAndDif === 38100) return 9.0; // DI_*_HENIR_SPACE (TW data: 38100 only)
  if (idAndDif === 33030 || idAndDif === 33040 || idAndDif === 33050) return 1.5; // secret normal
  if (idAndDif === 33031 || idAndDif === 33041 || idAndDif === 33051) return 3.0; // secret hell
  return 1.0;
}

/** W = N + 2·LE + 3·HE + 4·MB + 12·B (the MTF value is the factor) */
export function killWeight(dieCount: ReadonlyMap<number, number>): number {
  let w = 0;
  for (const f of [MTF.NORMAL, MTF.LOW_ELITE, MTF.HIGH_ELITE, MTF.MIDDLE_BOSS, MTF.BOSS]) w += (dieCount.get(f) ?? 0) * f;
  return w;
}

export interface RankResult { rank: number; bonus: number }

const BONUS3 = [0.03, 0.02, 0.01], BONUS5 = [0.05, 0.03, 0.01];
/** SS / S / A get the bonus; B, C, F none (the Lua sets SetResultData( bonus, rank )) */
function withBonus(rank: number, table: number[]): RankResult {
  const i = RANK.SS - rank;
  return { rank, bonus: i >= 0 && i < 3 ? table[i]! : 0 };
}

/** DUNGEON_TIME_RESULT: t = sec / (fConst · W); ≤ 3.5 SS, 4.2 S, 5 A, 6 B, 10 C, else F (NaN → F) */
export function timeRank(sec: number, w: number, fConst: number): RankResult {
  const t = sec / (fConst * w);
  const r = t <= 3.5 ? RANK.SS : t <= 4.2 ? RANK.S : t <= 5 ? RANK.A : t <= 6 ? RANK.B : t <= 10 ? RANK.C : RANK.F;
  return withBonus(r, BONUS3);
}

/** DUNGEON_DAMAGE_RESULT: (attacked − recovery × 0.5) / BaseHP × 100; ≤ 20 SS, 50 S, 90 A, 150 B, 900 C */
export function damageRank(attacked: number, recovery: number, baseHP: number): RankResult {
  const d = (attacked - recovery * 0.5) / baseHP * 100;
  const r = d <= 20 ? RANK.SS : d <= 50 ? RANK.S : d <= 90 ? RANK.A : d <= 150 ? RANK.B : d <= 900 ? RANK.C : RANK.F;
  return withBonus(r, BONUS3);
}

/** DUNGEON_COMBO_RESULT: combo / (W · fConst) × √n; > 65 SS, ≥ 45 S, 30 A, 15 B, 2 C */
export function comboRank(combo: number, w: number, fConst: number, n: number): RankResult {
  const c = combo / (w * fConst) * Math.sqrt(n);
  const r = c > 65 ? RANK.SS : c >= 45 ? RANK.S : c >= 30 ? RANK.A : c >= 15 ? RANK.B : c >= 2 ? RANK.C : RANK.F;
  return withBonus(r, BONUS5);
}

/** skill-kind bonus of DUNGEON_TECHNICAL_RESULT */
export function skillKindBonus(kinds: number): number {
  if (kinds > 7) return 1.21;
  return ({ 7: 1.18, 6: 1.15, 5: 1.12, 4: 1.07, 3: 1.04, 2: 1.02 } as Record<number, number>)[kinds] ?? 1;
}

/** DUNGEON_TECHNICAL_RESULT: tech × sb / (W · fConst) × √n; > 750 SS, ≥ 500 S, 350 A, 250 B, 50 C */
export function techRank(tech: number, kinds: number, w: number, fConst: number, n: number): RankResult {
  const t = tech * skillKindBonus(kinds) / (w * fConst) * Math.sqrt(n);
  const r = t > 750 ? RANK.SS : t >= 500 ? RANK.S : t >= 350 ? RANK.A : t >= 250 ? RANK.B : t >= 50 ? RANK.C : RANK.F;
  return withBonus(r, BONUS5);
}

/** DUNGEON_TOTAL_RANK_RESULT: sum of the four ranks; ≥ 29 SS, 27 S, 20 A, 14 B, 10 C, 4 D, else F; clamped [F, SS] */
export function totalRank(sum: number): number {
  const r = sum >= 29 ? RANK.SS : sum >= 27 ? RANK.S : sum >= 20 ? RANK.A : sum >= 14 ? RANK.B : sum >= 10 ? RANK.C : sum >= 4 ? RANK.D : RANK.F;
  return Math.min(RANK.SS, Math.max(RANK.F, r));
}

/** per-member input of Result_DUNGEON */
export interface ResultInput {
  die: boolean;
  level: number;
  totalScore: number;
  comboScore: number;
  techScore: number;
  damageCount: number;
  attackedDamage: number;
  recoveryHP: number;
  usingKindOfSkill: number;
  baseHP: number;
  /** accumulated NPC EXP / ED of this game (AddDungeonRewardEXP / AddDungeonRewardED) */
  rewardExp: number;
  rewardED: number;
  /** party bonus EXP of the NPC deaths (doc 16 §3.2; 0 when alone) */
  partyExp?: number;
  /** this member is the MVP (doc 16 §3.4) */
  mvp?: boolean;
}

export interface ResultOutput {
  combo: RankResult; tech: RankResult; damage: RankResult; time: RankResult; total: number;
  exp: number; clearBonusExp: number; rankBonusExp: number; partyBonusExp: number; mvpBonusExp: number; ed: number;
  /** what the GS still has to add (the NPC EXP / ED were added when they happened) */
  updateExp: number; updateED: number;
  clear: boolean;
}

/**
 * One member's Result_DUNGEON. `n` = number of members, `sec` = play time, `w` = kill weight, `fConst` = weight by id,
 * `isWin` = m_bIsWin, `limitsLevel` = KGameSysVal::GetLimitsLevel (ResetEXP at or above).
 */
export function dungeonResult(x: ResultInput, a: { n: number; sec: number; w: number; fConst: number; isWin: boolean; limitsLevel: number }): ResultOutput {
  const F: RankResult = { rank: RANK.F, bonus: 0 };
  const o: ResultOutput = { combo: F, tech: F, damage: F, time: F, total: RANK.F, exp: 0, clearBonusExp: 0, rankBonusExp: 0, partyBonusExp: 0, mvpBonusExp: 0, ed: 0, updateExp: 0, updateED: 0, clear: false };
  const party = x.partyExp ?? 0;
  const base = x.rewardExp + party; // NPC EXP + party EXP (both already given during the play)
  o.partyBonusExp = party;
  if (x.die) {
    o.exp = x.rewardExp;
  } else {
    o.combo = comboRank(x.comboScore, a.w, a.fConst, a.n);
    o.tech = techRank(x.techScore, x.usingKindOfSkill, a.w, a.fConst, a.n);
    o.damage = damageRank(x.attackedDamage, x.recoveryHP, x.baseHP);
    o.time = timeRank(a.sec, a.w, a.fConst);
    o.total = totalRank(o.combo.rank + o.tech.rank + o.damage.rank + o.time.rank);
    const rb = Math.min(o.combo.bonus + o.tech.bonus + o.damage.bonus + o.time.bonus, 0.15);
    o.exp = x.rewardExp;
    o.clearBonusExp = Math.trunc(Math.fround(base * 0.3)); // M2-1: also when lost
    o.rankBonusExp = Math.trunc(Math.fround(base * Math.fround(rb)));
    o.ed = x.rewardED;
    o.clear = a.isWin;
    if (x.mvp) o.mvpBonusExp = Math.trunc(Math.fround(base * 0.1)); // MVP: (EXP + party EXP) × 10 %
  }
  if (x.level >= a.limitsLevel) { o.exp = 0; o.clearBonusExp = 0; o.rankBonusExp = 0; o.partyBonusExp = 0; o.mvpBonusExp = 0; } // ResetEXP
  o.updateExp = o.exp + o.partyBonusExp + o.clearBonusExp + o.rankBonusExp + o.mvpBonusExp - (x.level >= a.limitsLevel ? 0 : base);
  if (o.updateExp < 0) o.updateExp = 0;
  o.updateED = x.die ? 0 : o.ed - x.rewardED;
  return o;
}
