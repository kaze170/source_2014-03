/** PvP rank helpers (Common/X2Data/XSLUnit.cpp L109, GSUserFunction.cpp L10797; doc 13 §4.5). */

/** CXSLUnit::PVP_RANK (XSLUnit.h L258) */
export const PVPRANK = { NONE: 0, ARRANGE: 1, E: 2, D: 3, C: 4, B: 5, A: 6, S: 7, SS: 8, SSS: 9 } as const;
/** CXSLUnit::PE_END (XSLUnit.h L253) */
const PE_END = 3300;

/** CXSLUnit::ComputeNewPVPRank: walk from the current rank until the rating is inside the band */
export function computeNewPvpRank(current: number, rating: number): number {
  let r = current;
  for (;;) {
    let lo: number, hi: number;
    switch (r) {
      case PVPRANK.E: lo = 0; hi = 250; break;
      case PVPRANK.D: lo = 150; hi = 550; break;
      case PVPRANK.C: lo = 450; hi = 950; break;
      case PVPRANK.B: lo = 850; hi = 1350; break;
      case PVPRANK.A: lo = 1250; hi = 1850; break;
      case PVPRANK.S: lo = 1750; hi = 2350; break;
      case PVPRANK.SS: lo = 2250; hi = 2950; break;
      case PVPRANK.SSS: lo = 2850; if (rating <= PE_END) { hi = PE_END + 1; break; } return PVPRANK.NONE;
      default: return PVPRANK.NONE;
    }
    if (rating < lo) r--;
    else if (hi <= rating) r++;
    else return r;
  }
}

/** KGSUser::GetPvpRankForClient(iOfficialMatchCnt, cRank) */
export function pvpRankForClient(officialMatch: number, rank: number): number {
  return officialMatch < 10 ? PVPRANK.ARRANGE : rank;
}
// ------------------------------------------------------------------------------------------------
// milestone 6 (doc 18 §5): KPvpMatchResultTable (CenterServer/PvpMatchResultTable.cpp) + TW PvpMatchResultTable.lua.
// lua_tinker::call<int> = (int)lua_tonumber (truncation toward zero), call<float> = (float) of the Lua double.

/** SEnum::MATCH_TYPE; −1 (MT_NONE) = not an official match → every table takes its "else" branch */
export const MT = { NONE: -1, TEAM_1_ON_1: 0, TEAM_2_ON_2: 1, TEAM_3_ON_3: 2, TEAM_DEATH_1_ON_1: 3, TEAM_DEATH_2_ON_2: 4, TEAM_DEATH_3_ON_3: 5 } as const;

const trunc = (x: number) => Math.trunc(x);

/** GET_EXPECT_OF_VICTORY */
export function expectOfVictory(myTeamRating: number, enemyTeamRating: number): number {
  return 1.0 / (1.0 + Math.pow(10.0, (enemyTeamRating - myTeamRating) / 400.0));
}

/** GET_K_FACTOR (6-argument version, the one defined last) → the K-factor increment (float) */
export function kFactorIncrement(playCount: number, winBeforeMatch: boolean, win: boolean, rating: number, kFactor: number, redistribution: boolean): number {
  let r = kFactor;
  if (playCount < 10 && redistribution === false) {
    if (0 < playCount && (winBeforeMatch === win) === false) r = kFactor * 0.8;
  } else if (playCount > 29 && rating < 1851) r = 32.0;
  else if (rating > 2350) r = 12.0;
  else if (rating > 1850) r = 24.0;
  else if (rating > 1350) r = 36.0;
  else if (rating > 950) r = 48.0;
  else if (rating >= 0) r = 60.0;
  else r = 32.0;
  return Math.fround(r - kFactor);
}

/** GET_RATING_PVP_RESULT (6-argument version) → the rating increment (call<int>) */
export function ratingIncrement(myTeamRating: number, enemyTeamRating: number, win: boolean, kFactor: number, arrangeTeamsMatch: boolean): number {
  let inc = kFactor * ((win ? 1.0 : 0.0) - expectOfVictory(myTeamRating, enemyTeamRating));
  if (arrangeTeamsMatch && !win) inc *= 0.5;
  return trunc(inc);
}

/** GET_RANKING_POINT_PVP_RESULT (PvpNpcType is always PNT_NONE in v1: no hero NPC ×2) */
export function rPointResult(myTeamRating: number, enemyTeamRating: number, win: boolean, kill: number, mdKill: number, death: number, matchType: number = MT.NONE): number {
  const c = matchType === MT.TEAM_DEATH_3_ON_3 ? 16
    : matchType === MT.TEAM_DEATH_2_ON_2 || matchType === MT.TEAM_DEATH_1_ON_1 || matchType === MT.TEAM_3_ON_3 || matchType === MT.TEAM_2_ON_2 ? 14 : 12;
  const winLose = Math.max(c * ((win ? 1 : 0) - expectOfVictory(myTeamRating, enemyTeamRating)), -6);
  const killDeath = Math.min(12, Math.max(-4, kill + mdKill - death));
  return trunc(winLose + killDeath);
}

/** GET_ARENA_POINT_PVP_RESULT */
export function aPointResult(rating: number, win: boolean, kill: number, mdKill: number, matchType: number = MT.NONE): number {
  const tbl: Record<number, [number, number, number]> = { // win, lose, max kill bonus
    [MT.TEAM_DEATH_3_ON_3]: [8, 2, 10], [MT.TEAM_DEATH_2_ON_2]: [6, 1.5, 10], [MT.TEAM_DEATH_1_ON_1]: [4, 1, 3],
    [MT.TEAM_3_ON_3]: [5, 1.25, 10], [MT.TEAM_2_ON_2]: [5, 1.25, 10],
  };
  const [w, l, maxKill] = tbl[matchType] ?? [2, 0.5, 0];
  const killDeath = Math.min(maxKill, kill + mdKill);
  return trunc(Math.floor(((win ? w : l) + killDeath) * (Math.floor(rating * 0.01) + 10) + 0.5));
}

/** GET_EXP_PVP_RESULT( GetExpByLevel(level), … ) */
export function expResult(expByLevel: number, win: boolean, kill: number, mdKill: number, matchType: number = MT.NONE): number {
  const bonus = matchType === MT.TEAM_DEATH_3_ON_3 || matchType === MT.TEAM_DEATH_2_ON_2 ? 2 : matchType === MT.TEAM_DEATH_1_ON_1 ? 1.5
    : matchType === MT.TEAM_3_ON_3 ? 1.25 : matchType === MT.TEAM_2_ON_2 ? 1.1 : 1;
  return trunc(expByLevel * ((win ? 1.0 : 0.2) + 0.2 * Math.min(kill + mdKill, 3)) * bonus);
}

/** GET_RANKING_POINT_PVP_PENALTY */
export const RPOINT_PENALTY = -60;
/** GET_ARENA_POINT_PVP_PENALTY: −5 × GET_ARENA_POINT_PVP_RESULT( rating, true, 0, 0 ) (match type nil → "else") */
export function aPointPenalty(rating: number): number { return -(aPointResult(rating, true, 0, 0) * 5); }

/** KGSUser::UpdatePvpResult limits (GSUser.cpp; doc 18 §5.4) */
export const PVP_LIMIT = { RATING_MAX: 3300, RPOINT_MAX: 200000, APOINT_MAX: 100000, KFACTOR_MAX: 500 } as const;
/** the RPoint a unit gets after falling one rank (doc 18 §5.4): new rank → RPoint */
export const RANK_DOWN_RPOINT: Record<number, number> = {
  [PVPRANK.E]: 67, [PVPRANK.D]: 111, [PVPRANK.C]: 156, [PVPRANK.B]: 156, [PVPRANK.A]: 200, [PVPRANK.S]: 200, [PVPRANK.SS]: 289,
};

/** the KUserPvpManager values UpdatePvpResult changes */
export interface PvpState {
  officialMatch: number; rating: number; maxRating: number; rpoint: number; apoint: number; winBeforeMatch: boolean;
  /** m_ePvpRank (GUnitPVP.rank) */
  rankForServer: number; kFactor: number; win: number; lose: number;
}
export interface PvpDelta { rating: number; rpoint: number; apoint: number; kFactorIncrement: number; win: number; lose: number; officialMatch: boolean; outRoom: boolean }

/** KUserPvpManager::AddRatingAndRankUpDownProcess (UserPvpManager.cpp L213): true when the rank changed */
function addRatingAndRankUpDown(s: PvpState, add: number): boolean {
  if (s.rating + add > PE_END) add = PE_END - s.rating;
  if (s.rating + add < 0) add = -s.rating;
  s.rating += add;
  if (s.maxRating < s.rating) s.maxRating = s.rating;
  if (add === 0) return false;
  const now = computeNewPvpRank(s.rankForServer, s.rating);
  if (now === PVPRANK.NONE) return false;
  if (s.rankForServer < now) s.rpoint = 0;
  else if (now < s.rankForServer) s.rpoint = RANK_DOWN_RPOINT[now] ?? s.rpoint;
  if (s.rankForServer !== now) { s.rankForServer = now; return true; }
  return false;
}

/** KUserPvpManager::UpdatePvpResult (UserPvpManager.cpp L397) */
export function updatePvpResult(s: PvpState, d: PvpDelta): void {
  if (!addRatingAndRankUpDown(s, d.rating)) s.rpoint = Math.max(0, Math.min(PVP_LIMIT.RPOINT_MAX, s.rpoint + d.rpoint));
  s.apoint = Math.max(0, Math.min(PVP_LIMIT.APOINT_MAX, s.apoint + d.apoint));
  s.kFactor = Math.fround(Math.max(0, Math.min(PVP_LIMIT.KFACTOR_MAX, s.kFactor + d.kFactorIncrement)));
  // UpdateWinLose: more than 1 → rejected (logged by the original)
  if (!(d.win > 1 || d.lose > 1)) {
    s.win += d.win; s.lose += d.lose;
    if (d.officialMatch) { if (d.win === 1) s.winBeforeMatch = true; else if (d.lose === 1) s.winBeforeMatch = false; }
  }
  if (d.officialMatch && !d.outRoom) s.officialMatch++;
}
