/**
 * Time helpers. DB stores UTC epoch seconds; the wire uses HK local time (UTC+8) strings
 * "YYYY-MM-DD HH:MM:SS" and time_t = real UTC epoch (doc 07 §4.1-5, doc 13 §8). No fake time (99 U7).
 */
export const HK_OFFSET_SEC = 8 * 3600;

export function nowSec(): number { return Math.floor(Date.now() / 1000); }

/** epoch seconds -> "YYYY-MM-DD HH:MM:SS" in UTC+8 */
export function fmtLocal(epochSec: number): string {
  const d = new Date((epochSec + HK_OFFSET_SEC) * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

/** "YYYY-MM-DD HH:MM[:SS]" (UTC+8) -> epoch seconds, or null */
export function parseLocal(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)) / 1000 - HK_OFFSET_SEC;
}

/** epoch seconds of local (UTC+8) midnight of the day containing `epochSec` */
export function localDayStart(epochSec: number): number {
  return Math.floor((epochSec + HK_OFFSET_SEC) / 86400) * 86400 - HK_OFFSET_SEC;
}

/** '2000-01-01 00:00:00' local, the original "no date" default */
export const NO_DATE = '2000-01-01 00:00:00';
