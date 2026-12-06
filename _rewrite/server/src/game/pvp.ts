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
