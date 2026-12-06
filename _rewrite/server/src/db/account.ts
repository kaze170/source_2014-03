/**
 * account.db (doc 13 §8.1) and the Account-DSN SPs used by the login flow (doc 13 §2.2, §3.1, §6).
 * One function per SP (doc 07 §4.1-1). SP-level errors throw; handlers map them to their failure code
 * (doc 13 §9 #13: a DB error never turns into success).
 */
import { Database } from 'bun:sqlite';
import { randomInt } from 'node:crypto';
import { nowSec } from '../util/time';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS MUser (
  user_uid      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash       TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  auth_level    INTEGER NOT NULL DEFAULT 0,
  block_end     INTEGER,
  block_reason  TEXT,
  internal_user INTEGER NOT NULL DEFAULT 0,
  play_guide    INTEGER NOT NULL DEFAULT 1,
  is_recommend  INTEGER NOT NULL DEFAULT 0,
  guest_user    INTEGER NOT NULL DEFAULT 0,
  otp           TEXT,
  is_login      INTEGER NOT NULL DEFAULT 0,
  reg_date      INTEGER NOT NULL,
  last_login    INTEGER
);
CREATE TABLE IF NOT EXISTS MUserCount   (user_uid INTEGER, log_type INTEGER, value INTEGER, PRIMARY KEY(user_uid, log_type));
CREATE TABLE IF NOT EXISTS MSecondPW    (user_uid INTEGER PRIMARY KEY, use INTEGER NOT NULL DEFAULT 0, pw TEXT, failed INTEGER NOT NULL DEFAULT 0, last_auth INTEGER);
CREATE TABLE IF NOT EXISTS MChatOption  (user_uid INTEGER, idx INTEGER, value INTEGER, PRIMARY KEY(user_uid, idx));
CREATE TABLE IF NOT EXISTS MUserKeyBoard(user_uid INTEGER, key INTEGER, value INTEGER, PRIMARY KEY(user_uid, key));
CREATE TABLE IF NOT EXISTS MQuests      (user_uid INTEGER, quest_id INTEGER, c0 INTEGER, c1 INTEGER, c2 INTEGER, c3 INTEGER, c4 INTEGER, PRIMARY KEY(user_uid, quest_id));
CREATE TABLE IF NOT EXISTS MQuestsComplete(user_uid INTEGER, quest_id INTEGER, complete_date INTEGER, repeat INTEGER NOT NULL, PRIMARY KEY(user_uid, quest_id));
CREATE TABLE IF NOT EXISTS MWishList    (user_uid INTEGER, slot INTEGER, item_id INTEGER, PRIMARY KEY(user_uid, slot));
CREATE TABLE IF NOT EXISTS account_block(user_uid INTEGER, type INTEGER, PRIMARY KEY(user_uid, type));
CREATE TABLE IF NOT EXISTS machine_block(machine_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS release_tick (type INTEGER PRIMARY KEY, tick INTEGER NOT NULL);
`;

export const BLOCK_TYPE = { REJECTED: 1, TRADE: 2 } as const;

export interface MUserRow {
  user_uid: number; user_id: string; pw_hash: string; name: string; auth_level: number;
  block_end: number | null; block_reason: string | null; internal_user: number; play_guide: number;
  is_recommend: number; guest_user: number; otp: string | null; is_login: number; reg_date: number; last_login: number | null;
}

/** OTP = decimal string of [0, INT_MAX] (doc 09 §9.2; C3: normal PRNG). */
export function makeOTP(): string { return String(randomInt(0, 0x80000000)); }

export class AccountDB {
  readonly db: Database;
  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }
  close() { this.db.close(); }

  getUser(userId: string): MUserRow | null {
    return this.db.query<MUserRow, [string]>('SELECT * FROM MUser WHERE user_id = ?').get(userId);
  }
  getUserByUID(uid: number): MUserRow | null {
    return this.db.query<MUserRow, [number]>('SELECT * FROM MUser WHERE user_uid = ?').get(uid);
  }

  /** Local replacement of GASH (99 A1-a): password check. */
  verifyPassword(row: MUserRow, password: string): boolean {
    try { return Bun.password.verifySync(password, row.pw_hash); } catch { return false; }
  }

  /** admin / tests */
  setPassword(userUid: number, password: string) {
    this.db.query('UPDATE MUser SET pw_hash = ? WHERE user_uid = ?').run(Bun.password.hashSync(password), userUid);
  }

  // ---- Channel (CADB) ------------------------------------------------------------------------

  /** mup_auth_global_user(AccountID) → (iOK, UserUID). -1 = no account, -5 = blocked (→ ERR_VERIFY_11). */
  mup_auth_global_user(userId: string): { iOK: number; userUid: number } {
    const u = this.getUser(userId);
    if (!u) return { iOK: -1, userUid: 0 };
    if (u.auth_level <= -2 && (u.block_end === null || u.block_end > nowSec())) return { iOK: -5, userUid: u.user_uid };
    return { iOK: 0, userUid: u.user_uid };
  }

  /** mup_create_global_user → (iOK, UserUID, bPlayGuide, bInternalUser, bGuestUser). Password = argv password (A1-a). */
  mup_create_global_user(userId: string, password: string): { iOK: number; userUid: number; playGuide: boolean; internalUser: boolean; guestUser: boolean } {
    const r = this.db.query('INSERT INTO MUser (user_id, pw_hash, name, reg_date) VALUES (?, ?, ?, ?)')
      .run(userId, Bun.password.hashSync(password), userId, nowSec());
    return { iOK: 0, userUid: Number(r.lastInsertRowid), playGuide: true, internalUser: false, guestUser: false };
  }

  /** mup_update_user_otp(UserUID, OTP) → iOK. Throws on failure (13 §9 #11). */
  mup_update_user_otp(userUid: number, otp: string): number {
    const r = this.db.query('UPDATE MUser SET otp = ? WHERE user_uid = ?').run(otp, userUid);
    if (r.changes !== 1) throw new Error(`mup_update_user_otp: no row for ${userUid}`);
    return 0;
  }

  /** mup_verify_user_otp(UserUID, OTP) → true only on an explicit match (13 §9 #10, no fail-open). */
  mup_verify_user_otp(userUid: number, otp: string): boolean {
    const r = this.db.query<{ otp: string | null }, [number]>('SELECT otp FROM MUser WHERE user_uid = ?').get(userUid);
    return !!r && r.otp !== null && r.otp !== '' && r.otp === otp;
  }

  // ---- Login (LDB) --------------------------------------------------------------------------

  /**
   * mup_auth_user(bDebugAuth=0, UserID, Password, Age, NexonSN) → 12 columns (09 §5.2).
   * Password is not compared here (bDebugAuth = 0, old SQL); OTP is verified separately.
   * Expired blocks are lifted (AuthLevel < 0 and EndDate passed → 0).
   */
  mup_auth_user(userId: string): null | {
    iOK: number; userUid: number; name: string; authLevel: number; playGuide: boolean; internalUser: boolean;
    blockEnd: number | null; blockReason: string; isRecommend: boolean; regDate: number; lastLogin: number | null; nexonSN: number;
  } {
    const u = this.getUser(userId);
    if (!u) return { iOK: -1, userUid: 0, name: '', authLevel: 0, playGuide: false, internalUser: false, blockEnd: null, blockReason: '', isRecommend: false, regDate: 0, lastLogin: null, nexonSN: 0 };
    let authLevel = u.auth_level;
    if (authLevel < 0 && u.block_end !== null && u.block_end <= nowSec()) {
      this.db.query('UPDATE MUser SET auth_level = 0, block_end = NULL, block_reason = NULL WHERE user_uid = ?').run(u.user_uid);
      authLevel = 0;
    }
    return {
      iOK: 0, userUid: u.user_uid, name: u.name || u.user_id, authLevel, playGuide: !!u.play_guide, internalUser: !!u.internal_user,
      blockEnd: authLevel < 0 ? u.block_end : null, blockReason: authLevel < 0 ? (u.block_reason ?? '') : '',
      isRecommend: !!u.is_recommend, regDate: u.reg_date, lastLogin: u.last_login, nexonSN: 0,
    };
  }

  /** mup_get_hackerlist → HUT_NORMAL (doc 13 §3.1: TS fixed 0) */
  mup_get_hackerlist(_userUid: number): number { return 0; }

  /** mup_get_UserUID_Count → map LogType → Count */
  mup_get_UserUID_Count(userUid: number): Map<number, number> {
    const rows = this.db.query<{ log_type: number; value: number }, [number]>('SELECT log_type, value FROM MUserCount WHERE user_uid = ?').all(userUid);
    return new Map(rows.map(r => [r.log_type, r.value]));
  }

  /** mup_update_islogin + mup_update_UserUID_Count (DBE_UPDATE_IS_LOGIN_NOT) */
  mup_update_islogin(userUid: number, isLogin: boolean, counts?: Map<number, number>) {
    this.db.transaction(() => {
      this.db.query('UPDATE MUser SET is_login = ? WHERE user_uid = ?').run(isLogin ? 1 : 0, userUid);
      for (const [t, v] of counts ?? []) {
        this.db.query('INSERT INTO MUserCount (user_uid, log_type, value) VALUES (?, ?, ?) ON CONFLICT(user_uid, log_type) DO UPDATE SET value = excluded.value').run(userUid, t, v);
      }
    })();
  }

  /** mup_update_login_time */
  mup_update_login_time(userUid: number) {
    this.db.query('UPDATE MUser SET last_login = ? WHERE user_uid = ?').run(nowSec(), userUid);
  }

  isAccountBlocked(userUid: number, type: number): boolean {
    return !!this.db.query('SELECT 1 FROM account_block WHERE user_uid = ? AND type = ?').get(userUid, type);
  }

  isBlockedMachineID(mid: string): boolean {
    return !!this.db.query('SELECT 1 FROM machine_block WHERE machine_id = ?').get(mid);
  }
  addMachineBlock(mid: string) { this.db.query('INSERT OR IGNORE INTO machine_block (machine_id) VALUES (?)').run(mid); }
  removeMachineBlock(mid: string) { this.db.query('DELETE FROM machine_block WHERE machine_id = ?').run(mid); }

  // ---- GS AccountDB (doc 13 §6.2) ------------------------------------------------------------

  /** P_MUserKeyBoard_GET → map key → value (iResult -1 rows = none) */
  P_MUserKeyBoard_GET(userUid: number): Map<number, number> {
    const rows = this.db.query<{ key: number; value: number }, [number]>('SELECT key, value FROM MUserKeyBoard WHERE user_uid = ?').all(userUid);
    return new Map(rows.map(r => [r.key, r.value]));
  }
  /** P_MChatOption_GET → map idx → bool */
  P_MChatOption_GET(userUid: number): Map<number, boolean> {
    const rows = this.db.query<{ idx: number; value: number }, [number]>('SELECT idx, value FROM MChatOption WHERE user_uid = ?').all(userUid);
    return new Map(rows.map(r => [r.idx, !!r.value]));
  }
  /** mup_get_second_pw_Info → (bUse, PW, FailedCount, LastAuthDate); default off (99 U6) */
  mup_get_second_pw_Info(userUid: number): { use: boolean; pw: string; failed: number; lastAuth: number | null } {
    const r = this.db.query<{ use: number; pw: string | null; failed: number; last_auth: number | null }, [number]>('SELECT use, pw, failed, last_auth FROM MSecondPW WHERE user_uid = ?').get(userUid);
    return r ? { use: !!r.use, pw: r.pw ?? '', failed: r.failed, lastAuth: r.last_auth } : { use: false, pw: '', failed: 0, lastAuth: null };
  }
}
