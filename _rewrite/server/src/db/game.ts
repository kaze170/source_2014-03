/**
 * game.db (doc 13 §8.2) and the GameDB SPs of login batch 1. One function per SP (doc 07 §4.1-1, 13 §10).
 * Milestone 1a: character list. Milestone 1b: create / delete / nickname (13 §4.2–§4.4, §8.3) and
 * Query_SelectUnit + Query_GetInventory (13 §5). SPs that return 0 rows in v1 (13 §8.2 last paragraph) are
 * not listed one by one; the select-unit builder uses their documented defaults.
 */
import { Database } from 'bun:sqlite';
import { localDayStart, nowSec } from '../util/time';

export const DAY = 86400;
/** CXSLInventory::ST_E_EQUIP (inventory.ts ST.E_EQUIP; not imported to keep the DB layer free of game modules) */
const ST_E_EQUIP = 9;
/** GDeletedNickNameHistory keep period (gup_create_unit -222 / gup_check_nickname -2), 09 §12.2 */
export const NICK_KEEP_SEC = 14 * DAY;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS GUser (user_uid INTEGER PRIMARY KEY, user_id TEXT, unit_slot INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, reg_date INTEGER);
CREATE TABLE IF NOT EXISTS GUnit (
  unit_uid INTEGER PRIMARY KEY AUTOINCREMENT,
  user_uid INTEGER NOT NULL, unit_class INTEGER NOT NULL,
  exp INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1, ed INTEGER NOT NULL DEFAULT 0,
  base_hp INTEGER, atk_p INTEGER, atk_m INTEGER, def_p INTEGER, def_m INTEGER,
  spoint INTEGER NOT NULL DEFAULT 1, spirit INTEGER NOT NULL, spirit_updated INTEGER NOT NULL DEFAULT 0,
  recommend_unit_uid INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 20000, last_touch_line INTEGER NOT NULL DEFAULT 0, last_pos_value INTEGER NOT NULL DEFAULT 0,
  max_hp INTEGER NOT NULL DEFAULT 0, cur_hp INTEGER NOT NULL DEFAULT 0, max_mp INTEGER NOT NULL DEFAULT 0,
  cur_mp INTEGER NOT NULL DEFAULT 0, hyper INTEGER NOT NULL DEFAULT 0, char_abil INTEGER NOT NULL DEFAULT 0,
  skill_pages INTEGER NOT NULL DEFAULT 1, active_skill_page INTEGER NOT NULL DEFAULT 1,
  cs_point INTEGER NOT NULL DEFAULT 0, max_cs_point INTEGER NOT NULL DEFAULT 0, cs_end INTEGER,
  note_max_page INTEGER NOT NULL DEFAULT 0,
  res_stone INTEGER NOT NULL DEFAULT 0, res_autopay INTEGER NOT NULL DEFAULT 0, res_autopay_date INTEGER, res_supply_date INTEGER,
  deny_opt BLOB NOT NULL DEFAULT x'010101010000',
  reg_date INTEGER NOT NULL, last_login INTEGER, deleted INTEGER NOT NULL DEFAULT 0, del_date INTEGER
);
CREATE TABLE IF NOT EXISTS GUnitNickName (unit_uid INTEGER PRIMARY KEY, nick TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS GDeletedNickNameHistory (nick TEXT, unit_uid INTEGER, reg_date INTEGER);
CREATE TABLE IF NOT EXISTS GUnitPVP (unit_uid INTEGER PRIMARY KEY, official_match INTEGER DEFAULT 0, rating INTEGER, max_rating INTEGER,
  rpoint INTEGER DEFAULT 0, apoint INTEGER DEFAULT 0, win_before INTEGER DEFAULT 0, rank INTEGER, win INTEGER DEFAULT 0,
  lose INTEGER DEFAULT 0, kfactor REAL, redistribution INTEGER DEFAULT 0, past_season_win INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS GSkill     (unit_uid INTEGER, page INTEGER, skill_id INTEGER, level INTEGER, cs_point INTEGER, PRIMARY KEY(unit_uid, page, skill_id));
CREATE TABLE IF NOT EXISTS GSkillSlot (unit_uid INTEGER, page INTEGER, b INTEGER, s0 INTEGER, s1 INTEGER, s2 INTEGER, s3 INTEGER, end_date INTEGER, PRIMARY KEY(unit_uid, page, b));
CREATE TABLE IF NOT EXISTS GSkillUnsealed(unit_uid INTEGER, skill_id INTEGER, PRIMARY KEY(unit_uid, skill_id));
CREATE TABLE IF NOT EXISTS GSkillNote (unit_uid INTEGER, page INTEGER, memo_id INTEGER, PRIMARY KEY(unit_uid, page));
CREATE TABLE IF NOT EXISTS GCoolTime  (unit_uid INTEGER, type INTEGER, slot INTEGER, cooltime INTEGER, PRIMARY KEY(unit_uid, type, slot));
CREATE TABLE IF NOT EXISTS GHenirReward(unit_uid INTEGER PRIMARY KEY, normal INTEGER DEFAULT 0, premium INTEGER DEFAULT 0, event INTEGER DEFAULT 0, reset_date INTEGER);
CREATE TABLE IF NOT EXISTS GQuests    (unit_uid INTEGER, quest_id INTEGER, c0 INTEGER, c1 INTEGER, c2 INTEGER, c3 INTEGER, c4 INTEGER, PRIMARY KEY(unit_uid, quest_id));
CREATE TABLE IF NOT EXISTS GQuestsComplete(unit_uid INTEGER, quest_id INTEGER, complete_date INTEGER, repeat INTEGER NOT NULL, PRIMARY KEY(unit_uid, quest_id));
CREATE TABLE IF NOT EXISTS GTitle     (unit_uid INTEGER, title_id INTEGER, end_date INTEGER, equipped INTEGER DEFAULT 0, PRIMARY KEY(unit_uid, title_id));
CREATE TABLE IF NOT EXISTS GTitleMission(unit_uid INTEGER, mission_id INTEGER, s0 INTEGER, s1 INTEGER, s2 INTEGER, s3 INTEGER, s4 INTEGER, PRIMARY KEY(unit_uid, mission_id));
CREATE TABLE IF NOT EXISTS GDungeonClear(unit_uid INTEGER, dungeon_id INTEGER, max_score INTEGER, max_rank INTEGER, clear_time INTEGER, PRIMARY KEY(unit_uid, dungeon_id));
CREATE TABLE IF NOT EXISTS GDungeonPlay(unit_uid INTEGER, dungeon_id INTEGER, play_times INTEGER NOT NULL DEFAULT 0, clear_times INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(unit_uid, dungeon_id));
CREATE TABLE IF NOT EXISTS GTCClear   (unit_uid INTEGER, tc_id INTEGER, clear_time INTEGER, PRIMARY KEY(unit_uid, tc_id));
CREATE TABLE IF NOT EXISTS GInventorySize(unit_uid INTEGER, category INTEGER, slots INTEGER, PRIMARY KEY(unit_uid, category));
CREATE TABLE IF NOT EXISTS GItem (
  item_uid INTEGER PRIMARY KEY AUTOINCREMENT, unit_uid INTEGER NOT NULL, item_id INTEGER NOT NULL,
  usage_type INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 1, endurance INTEGER NOT NULL DEFAULT 0,
  period INTEGER NOT NULL DEFAULT 0, expire INTEGER, enchant INTEGER NOT NULL DEFAULT 0,
  sock0 INTEGER DEFAULT 0, sock1 INTEGER DEFAULT 0, sock2 INTEGER DEFAULT 0, sock3 INTEGER DEFAULT 0, sock4 INTEGER DEFAULT 0,
  rsock0 INTEGER DEFAULT 0, rsock1 INTEGER DEFAULT 0, rsock2 INTEGER DEFAULT 0, rsock3 INTEGER DEFAULT 0, rsock4 INTEGER DEFAULT 0,
  expanded_socket INTEGER DEFAULT 0, attr1 INTEGER DEFAULT 0, attr2 INTEGER DEFAULT 0, attr3 INTEGER DEFAULT 0,
  seal INTEGER DEFAULT 0, pet_uid INTEGER, slot_category INTEGER NOT NULL, slot_id INTEGER NOT NULL, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS GItem_unit ON GItem(unit_uid, deleted);
CREATE TABLE IF NOT EXISTS GChatBlackList(unit_uid INTEGER, target_uid INTEGER, PRIMARY KEY(unit_uid, target_uid));
CREATE TABLE IF NOT EXISTS GCharCount (unit_uid INTEGER, log_type INTEGER, value INTEGER, PRIMARY KEY(unit_uid, log_type));
`;

/** P_GUnit_Userinfo_GET row (15 columns, ref_sp_login #81) */
export interface UnitListRow {
  unit_uid: number; unit_class: number; exp: number; level: number; ed: number; official_match: number; rank: number;
  base_hp: number; atk_p: number; atk_m: number; def_p: number; def_m: number; spoint: number; nick: string; map_id: number;
  /** P_GUnitLastPosition_GET (joined here) */
  last_touch_line: number; last_pos_value: number;
}

export class GameDB {
  readonly db: Database;
  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }
  close() { this.db.close(); }

  /** gup_get_user_info(UserUID, UserID) → nUnitSlot; creates GUser on first call (doc 13 §4.1-1). */
  gup_get_user_info(userUid: number, userId: string, defaultSlots: number): number {
    const r = this.db.query<{ unit_slot: number }, [number]>('SELECT unit_slot FROM GUser WHERE user_uid = ?').get(userUid);
    if (r) return r.unit_slot;
    this.db.query('INSERT INTO GUser (user_uid, user_id, unit_slot, reg_date) VALUES (?, ?, ?, ?)').run(userUid, userId, defaultSlots, nowSec());
    return defaultSlots;
  }

  /** P_GUnit_Userinfo_GET(UserUID) → alive units (15 columns) */
  P_GUnit_Userinfo_GET(userUid: number): UnitListRow[] {
    return this.db.query<UnitListRow, [number]>(`
      SELECT u.unit_uid, u.unit_class, u.exp, u.level, u.ed, IFNULL(p.official_match, 0) AS official_match, IFNULL(p.rank, 0) AS rank,
             IFNULL(u.base_hp, 0) AS base_hp, IFNULL(u.atk_p, 0) AS atk_p, IFNULL(u.atk_m, 0) AS atk_m, IFNULL(u.def_p, 0) AS def_p, IFNULL(u.def_m, 0) AS def_m,
             u.spoint, IFNULL(n.nick, '') AS nick, u.map_id, u.last_touch_line, u.last_pos_value
        FROM GUnit u LEFT JOIN GUnitPVP p ON p.unit_uid = u.unit_uid LEFT JOIN GUnitNickName n ON n.unit_uid = u.unit_uid
       WHERE u.user_uid = ? AND u.deleted = 0 ORDER BY u.unit_uid`).all(userUid);
  }

  /** P_GUnit_CreateCNT_GET(UserUID) → units created today (UTC+8 calendar day), deleted ones included (13 §4.4). */
  P_GUnit_CreateCNT_GET(userUid: number): number {
    const r = this.db.query<{ n: number }, [number, number]>('SELECT COUNT(*) AS n FROM GUnit WHERE user_uid = ? AND reg_date >= ?').get(userUid, localDayStart(nowSec()));
    return r?.n ?? 0;
  }

  /** P_GBankShare_CHK(UserUID) → iOK; bank sharing not in v1 → -1 (13 §4.1-4) */
  P_GBankShare_CHK(_userUid: number): number { return -1; }

  // ---- 13 §4.2 / §8.3 create unit ---------------------------------------------------------------

  /** the unit with this nickname (party invite by nick: ERR_SEARCH_UNIT_03 / 04) */
  unitUidByNick(nick: string): number | undefined {
    const r = this.db.query('SELECT unit_uid FROM GUnitNickName WHERE nick = ? COLLATE NOCASE').get(nick) as { unit_uid: number } | null;
    return r?.unit_uid;
  }

  /** nickname compare: MSSQL default collation is case-insensitive (ASCII letters only matter here) */
  private nickInUse(nick: string): boolean {
    return !!this.db.query('SELECT 1 FROM GUnitNickName WHERE nick = ? COLLATE NOCASE').get(nick);
  }
  /** newest GDeletedNickNameHistory entry for the name inside the keep period → its reg_date */
  private deletedNickWithin(nick: string, now: number): number | null {
    const r = this.db.query<{ d: number | null }, [string, number]>('SELECT MAX(reg_date) AS d FROM GDeletedNickNameHistory WHERE nick = ? COLLATE NOCASE AND reg_date > ?').get(nick, now - NICK_KEEP_SEC);
    return r?.d ?? null;
  }

  /**
   * gup_create_unit + gup_create_unit_set_promotion as one transaction (13 §8.3). iOK: 0, -1 deleted / no GUser,
   * -3 slots full, -2 name in use, -222 name deleted < 14 days (enableDate), -23 daily limit.
   * Base stats are stored as 0 (the original inserts 0; the GS adds the StatTable values, 09 §6/§13.3).
   */
  createUnit(a: {
    userUid: number; nick: string; unitClass: number; perDay: number; startSpirit: number;
    pvp: { rating: number; kfactor: number; rank: number }; defaultSkills: number[]; equipSlotA: number[];
  }): { iOK: number; unitUid: number; enableDate: number | null } {
    return this.db.transaction(() => {
      const now = nowSec();
      const u = this.db.query<{ unit_slot: number; deleted: number }, [number]>('SELECT unit_slot, deleted FROM GUser WHERE user_uid = ?').get(a.userUid);
      if (!u || u.deleted) return { iOK: -1, unitUid: 0, enableDate: null };
      const alive = this.db.query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM GUnit WHERE user_uid = ? AND deleted = 0').get(a.userUid)!.n;
      if (alive >= u.unit_slot) return { iOK: -3, unitUid: 0, enableDate: null };
      if (this.nickInUse(a.nick)) return { iOK: -2, unitUid: 0, enableDate: null };
      const del = this.deletedNickWithin(a.nick, now);
      if (del !== null) return { iOK: -222, unitUid: 0, enableDate: del + NICK_KEEP_SEC };
      if (this.P_GUnit_CreateCNT_GET(a.userUid) >= a.perDay) return { iOK: -23, unitUid: 0, enableDate: null };
      const res = this.db.query(`INSERT INTO GUnit (user_uid, unit_class, exp, level, ed, base_hp, atk_p, atk_m, def_p, def_m, spoint, spirit, map_id, reg_date)
        VALUES (?, ?, 0, 1, 0, 0, 0, 0, 0, 0, 1, ?, 20000, ?)`).run(a.userUid, a.unitClass, a.startSpirit, now);
      const uid = Number(res.lastInsertRowid);
      this.db.query('INSERT INTO GUnitNickName (unit_uid, nick) VALUES (?, ?)').run(uid, a.nick);
      this.db.query(`INSERT INTO GUnitPVP (unit_uid, official_match, rating, max_rating, rpoint, apoint, win_before, rank, win, lose, kfactor, redistribution, past_season_win)
        VALUES (?, 0, ?, ?, 0, 0, 0, ?, 0, 0, ?, 0, 0)`).run(uid, a.pvp.rating, a.pvp.rating, a.pvp.rank, a.pvp.kfactor);
      this.db.query('INSERT INTO GHenirReward (unit_uid, reset_date) VALUES (?, ?)').run(uid, now);
      this.db.query('INSERT INTO GQuests (unit_uid, quest_id, c0, c1, c2, c3, c4) VALUES (?, 13, 1, 0, 0, 0, 0)').run(uid);
      for (const id of a.defaultSkills) this.db.query('INSERT INTO GSkill (unit_uid, page, skill_id, level, cs_point) VALUES (?, 1, ?, 1, 0)').run(uid, id);
      const sl = [0, 1, 2, 3].map(i => a.equipSlotA[i] ?? 0);
      this.db.query('INSERT INTO GSkillSlot (unit_uid, page, b, s0, s1, s2, s3, end_date) VALUES (?, 1, 0, ?, ?, ?, ?, NULL)').run(uid, sl[0]!, sl[1]!, sl[2]!, sl[3]!);
      return { iOK: 0, unitUid: uid, enableDate: null };
    })();
  }

  /** gup_get_unit_info_by_unituid → 16 columns (09 §12.2-2); deleted units are not returned */
  gup_get_unit_info_by_unituid(unitUid: number): UnitInfoRow | null {
    return this.db.query<UnitInfoRow, [number]>(`
      SELECT u.unit_uid, u.unit_class, u.exp, u.level, u.ed, IFNULL(u.base_hp, 0) AS base_hp, IFNULL(u.atk_p, 0) AS atk_p, IFNULL(u.atk_m, 0) AS atk_m,
             IFNULL(u.def_p, 0) AS def_p, IFNULL(u.def_m, 0) AS def_m, u.spoint, IFNULL(n.nick, '') AS nick, u.map_id, u.spirit, u.spirit_updated, u.recommend_unit_uid,
             u.user_uid
        FROM GUnit u LEFT JOIN GUnitNickName n ON n.unit_uid = u.unit_uid
       WHERE u.unit_uid = ? AND u.deleted = 0`).get(unitUid) ?? null;
  }

  /** P_GUnitPVP_Season2_GET → 12 columns (required row) */
  P_GUnitPVP_Season2_GET(unitUid: number): PvpRow | null {
    return this.db.query<PvpRow, [number]>(`SELECT official_match, rating, max_rating, rpoint, apoint, win_before, rank, win, lose, kfactor, redistribution, past_season_win
      FROM GUnitPVP WHERE unit_uid = ?`).get(unitUid) ?? null;
  }

  // ---- 13 §4.3 delete unit ----------------------------------------------------------------------

  /**
   * gup_delete_unit(UserUID, UnitUID): -1 not found / not owned / already deleted, -2 couple (no couples in v1),
   * 0 OK. Soft delete (13 §4.3-3): GUnit.deleted, GUnitNickName row removed and the name written to
   * GDeletedNickNameHistory (the 14-day rule), the unit's items marked deleted.
   */
  gup_delete_unit(userUid: number, unitUid: number): number {
    return this.db.transaction(() => {
      const now = nowSec();
      const u = this.db.query<{ user_uid: number }, [number]>('SELECT user_uid FROM GUnit WHERE unit_uid = ? AND deleted = 0').get(unitUid);
      if (!u || u.user_uid !== userUid) return -1;
      this.db.query('UPDATE GUnit SET deleted = 1, del_date = ? WHERE unit_uid = ?').run(now, unitUid);
      const n = this.db.query<{ nick: string }, [number]>('SELECT nick FROM GUnitNickName WHERE unit_uid = ?').get(unitUid);
      if (n) {
        this.db.query('INSERT INTO GDeletedNickNameHistory (nick, unit_uid, reg_date) VALUES (?, ?, ?)').run(n.nick, unitUid, now);
        this.db.query('DELETE FROM GUnitNickName WHERE unit_uid = ?').run(unitUid);
      }
      this.db.query('UPDATE GItem SET deleted = 1 WHERE unit_uid = ?').run(unitUid);
      return 0;
    })();
  }

  // ---- 13 §4.4 nicknames ------------------------------------------------------------------------

  /** gup_check_nickname(Nick): 0 free, -1 in use, -2 deleted less than 14 days ago */
  gup_check_nickname(nick: string): number {
    if (this.nickInUse(nick)) return -1;
    if (this.deletedNickWithin(nick, nowSec()) !== null) return -2;
    return 0;
  }

  /**
   * gup_restore_nickname(UnitUID, Nick) for `__DELETED__` units (09 §12.6): -1 unit missing, -2 not
   * `__DELETED__`, -3 name in use, -4 name in the deleted-name history, 0 OK.
   */
  gup_restore_nickname(unitUid: number, nick: string): number {
    return this.db.transaction(() => {
      const r = this.gup_get_unit_info_by_unituid(unitUid);
      if (!r) return -1;
      if (r.nick !== '__DELETED__') return -2;
      if (this.nickInUse(nick)) return -3;
      if (this.deletedNickWithin(nick, nowSec()) !== null) return -4;
      this.db.query('UPDATE GUnitNickName SET nick = ? WHERE unit_uid = ?').run(nick, unitUid);
      return 0;
    })();
  }

  // ---- 13 §5 Query_SelectUnit --------------------------------------------------------------------

  /**
   * gup_select_unit_new(UnitUID, UserUID) → (iOK, CreateDate, LastLoginDate, SupplyCnt, Quantity).
   * -1 unit missing/deleted, -10 unit of another account. Side effect: last login = now (the returned
   * LastLoginDate is the previous value). The daily resurrection-stone supply is not in v1 (SupplyCnt 0).
   */
  gup_select_unit_new(unitUid: number, userUid: number): { iOK: number; createDate: number; lastLogin: number | null; supplyCnt: number; quantity: number } | null {
    return this.db.transaction(() => {
      const u = this.db.query<{ user_uid: number; reg_date: number; last_login: number | null; res_stone: number }, [number]>(
        'SELECT user_uid, reg_date, last_login, res_stone FROM GUnit WHERE unit_uid = ? AND deleted = 0').get(unitUid);
      if (!u) return { iOK: -1, createDate: 0, lastLogin: null, supplyCnt: 0, quantity: 0 };
      if (u.user_uid !== userUid) return { iOK: -10, createDate: 0, lastLogin: null, supplyCnt: 0, quantity: 0 };
      this.db.query('UPDATE GUnit SET last_login = ? WHERE unit_uid = ?').run(nowSec(), unitUid);
      return { iOK: 0, createDate: u.reg_date, lastLogin: u.last_login, supplyCnt: 0, quantity: u.res_stone };
    })();
  }

  /** the GUnit columns read by SPs #3–#5, #8, #12, #13, #19, #24, #25 of 13 §5 */
  unitExtra(unitUid: number): UnitExtraRow | null {
    return this.db.query<UnitExtraRow, [number]>(`SELECT skill_pages, active_skill_page, map_id, last_touch_line, last_pos_value,
      max_hp, cur_hp, max_mp, cur_mp, hyper, char_abil, ed, res_stone, res_autopay, res_autopay_date, cs_point, max_cs_point, cs_end,
      note_max_page, deny_opt FROM GUnit WHERE unit_uid = ?`).get(unitUid) ?? null;
  }

  P_GCoolTime_SEL(unitUid: number) { return this.db.query<{ type: number; slot: number; cooltime: number }, [number]>('SELECT type, slot, cooltime FROM GCoolTime WHERE unit_uid = ?').all(unitUid); }
  gup_get_dungeon_clear(unitUid: number) { return this.db.query<{ dungeon_id: number; max_score: number; max_rank: number; clear_time: number }, [number]>('SELECT dungeon_id, max_score, max_rank, clear_time FROM GDungeonClear WHERE unit_uid = ? ORDER BY dungeon_id').all(unitUid); }
  gup_get_tc_clear(unitUid: number) { return this.db.query<{ tc_id: number; clear_time: number }, [number]>('SELECT tc_id, clear_time FROM GTCClear WHERE unit_uid = ? ORDER BY tc_id').all(unitUid); }
  gup_get_quest_list(unitUid: number) { return this.db.query<{ quest_id: number; c0: number; c1: number; c2: number; c3: number; c4: number }, [number]>('SELECT quest_id, c0, c1, c2, c3, c4 FROM GQuests WHERE unit_uid = ? ORDER BY quest_id').all(unitUid); }
  /** gup_get_quest_complete_list + gup_get_quest_Repeat_complete_list (concatenated in this order) */
  gup_get_quest_complete_lists(unitUid: number) { return this.db.query<{ quest_id: number; complete_date: number }, [number]>('SELECT quest_id, complete_date FROM GQuestsComplete WHERE unit_uid = ? ORDER BY repeat, quest_id').all(unitUid); }
  gup_get_title_list(unitUid: number) { return this.db.query<{ title_id: number; end_date: number | null; equipped: number }, [number]>('SELECT title_id, end_date, equipped FROM GTitle WHERE unit_uid = ? ORDER BY title_id').all(unitUid); }
  /** gup_update_title_hang(Unit, 0, TitleID): 0 = take every title off, else equip that one */
  gup_update_title_hang(unitUid: number, titleId: number) {
    if (titleId === 0) this.db.query('UPDATE GTitle SET equipped = 0 WHERE unit_uid = ?').run(unitUid);
    else this.db.query('UPDATE GTitle SET equipped = 1 WHERE unit_uid = ? AND title_id = ?').run(unitUid, titleId);
  }
  gup_get_title_mission_list(unitUid: number) { return this.db.query<{ mission_id: number; s0: number; s1: number; s2: number; s3: number; s4: number }, [number]>('SELECT mission_id, s0, s1, s2, s3, s4 FROM GTitleMission WHERE unit_uid = ? ORDER BY mission_id').all(unitUid); }
  gup_get_unsealed_skill_info(unitUid: number) { return this.db.query<{ skill_id: number }, [number]>('SELECT skill_id FROM GSkillUnsealed WHERE unit_uid = ? ORDER BY skill_id').all(unitUid).map(r => r.skill_id); }
  /** P_GSkill_New_SEL: ORDER BY page, skill_id (13 §9 #5) */
  P_GSkill_New_SEL(unitUid: number) { return this.db.query<{ skill_id: number; level: number; cs_point: number; page: number }, [number]>('SELECT skill_id, level, cs_point, page FROM GSkill WHERE unit_uid = ? ORDER BY page, skill_id').all(unitUid); }
  /** P_GSkillSlot_New_SEL (b = 0) / P_GSkillSlot2_New_SEL (b = 1) */
  P_GSkillSlot_SEL(unitUid: number, b: 0 | 1) { return this.db.query<{ page: number; s0: number; s1: number; s2: number; s3: number; end_date: number | null }, [number, number]>('SELECT page, s0, s1, s2, s3, end_date FROM GSkillSlot WHERE unit_uid = ? AND b = ? ORDER BY page').all(unitUid, b); }
  /** P_GSkillSlot_New_INS(Unit, 0, 0, 0, 0, Page): upsert → iOK */
  P_GSkillSlot_New_INS(unitUid: number, page: number): number {
    this.db.query('INSERT INTO GSkillSlot (unit_uid, page, b, s0, s1, s2, s3) VALUES (?, ?, 0, 0, 0, 0, 0) ON CONFLICT(unit_uid, page, b) DO UPDATE SET s0 = 0, s1 = 0, s2 = 0, s3 = 0').run(unitUid, page);
    return 0;
  }
  gup_get_note(unitUid: number) { return this.db.query<{ page: number; memo_id: number }, [number]>('SELECT page, memo_id FROM GSkillNote WHERE unit_uid = ? ORDER BY page').all(unitUid); }
  gup_select_blacklist(unitUid: number) {
    return this.db.query<{ target_uid: number; nick: string }, [number]>(`SELECT b.target_uid, IFNULL(n.nick, '') AS nick FROM GChatBlackList b LEFT JOIN GUnitNickName n ON n.unit_uid = b.target_uid
      WHERE b.unit_uid = ? ORDER BY b.target_uid`).all(unitUid);
  }
  gup_get_Character_Count(unitUid: number) { return this.db.query<{ log_type: number; value: number }, [number]>('SELECT log_type, value FROM GCharCount WHERE unit_uid = ? ORDER BY log_type').all(unitUid); }
  /** gup_update_Character_Count(Unit, LogType, Value) (WriteUnitInfoToDB; v1 writes the select count right away) */
  gup_update_Character_Count(unitUid: number, logType: number, value: number) {
    this.db.query('INSERT INTO GCharCount (unit_uid, log_type, value) VALUES (?, ?, ?) ON CONFLICT(unit_uid, log_type) DO UPDATE SET value = excluded.value').run(unitUid, logType, value);
  }
  /** gup_get_henir_reward_cnt(Unit, Now) → (iOK, Normal, Premium, Event); the daily reset is applied inside */
  gup_get_henir_reward_cnt(unitUid: number, now: number): { iOK: number; normal: number; premium: number; event: number } | null {
    const r = this.db.query<{ normal: number; premium: number; event: number; reset_date: number | null }, [number]>('SELECT normal, premium, event, reset_date FROM GHenirReward WHERE unit_uid = ?').get(unitUid);
    if (!r) return null;
    if (r.reset_date === null || r.reset_date < localDayStart(now)) {
      this.db.query('UPDATE GHenirReward SET normal = 0, premium = 0, event = 0, reset_date = ? WHERE unit_uid = ?').run(now, unitUid);
      return { iOK: 0, normal: 0, premium: 0, event: 0 };
    }
    return { iOK: 0, normal: r.normal, premium: r.premium, event: r.event };
  }

  // ---- Query_GetInventory (13 §5 last row) --------------------------------------------------------

  /** P_GItem_Equipped_Item_SEL(UnitUID): items in ST_E_EQUIP (character list, 13 §4.1-3) */
  P_GItem_Equipped_Item_SEL(unitUid: number) { return this.db.query<ItemRow, [number, number]>('SELECT * FROM GItem WHERE unit_uid = ? AND deleted = 0 AND slot_category = ? ORDER BY item_uid').all(unitUid, ST_E_EQUIP); }
  gup_get_inventory_size(unitUid: number) { return this.db.query<{ category: number; slots: number }, [number]>('SELECT category, slots FROM GInventorySize WHERE unit_uid = ? ORDER BY category').all(unitUid); }
  /** P_GItem_ItemList_SEL + attribute / seal / random socket / pet projections of GItem (13 §8.2) */
  P_GItem_ItemList_SEL(unitUid: number) { return this.db.query<ItemRow, [number]>('SELECT * FROM GItem WHERE unit_uid = ? AND deleted = 0 ORDER BY item_uid').all(unitUid); }
  /** gup_insert_inventory_size (DBE_EXPAND_BANK_INVENTORY_REQ): category → total expanded slots */
  setInventorySize(unitUid: number, sizes: ReadonlyMap<number, number>) {
    const q = this.db.query('INSERT INTO GInventorySize (unit_uid, category, slots) VALUES (?, ?, ?) ON CONFLICT(unit_uid, category) DO UPDATE SET slots = excluded.slots');
    this.db.transaction(() => { for (const [c, n] of sizes) q.run(unitUid, c, n); })();
  }
  /** DBE_UPDATE_INVENTORY_ITEM_POS_NOT */
  updateItemPositions(unitUid: number, pos: Map<bigint, { category: number; slotId: number }>) {
    const q = this.db.query('UPDATE GItem SET slot_category = ?, slot_id = ? WHERE item_uid = ? AND unit_uid = ?');
    this.db.transaction(() => { for (const [uid, p] of pos) q.run(p.category, p.slotId, Number(uid), unitUid); })();
  }

  // ---- WriteUnitInfoToDB (GSUserFunction L767; 1b subset: last position) ------------------------

  updateLastPosition(unitUid: number, mapId: number, line: number, posValue: number) {
    this.db.query('UPDATE GUnit SET map_id = ?, last_touch_line = ?, last_pos_value = ? WHERE unit_uid = ?').run(mapId, line, posValue, unitUid);
  }

  // ---- milestone 2 (doc 14) ---------------------------------------------------------------------

  /** P_GUnit_UPD_UI: EXP / ED change values (added, as the original), level, spirit */
  P_GUnit_UPD_UI(unitUid: number, a: { expDelta: number; edDelta: number; level: number; spirit: number; spiritUpdated: boolean }) {
    this.db.query('UPDATE GUnit SET exp = exp + ?, ed = MAX(0, ed + ?), level = ?, spirit = ?, spirit_updated = ? WHERE unit_uid = ?')
      .run(a.expDelta, a.edDelta, a.level, a.spirit, a.spiritUpdated ? 1 : 0, unitUid);
  }
  /** item endurance / quantity changes (WriteUnitInfoToDB: DBE_UPDATE_ITEM_ENDURANCE / QUANTITY) */
  updateItemStates(unitUid: number, items: { uid: bigint; quantity: number; endurance: number }[]) {
    const q = this.db.query('UPDATE GItem SET quantity = ?, endurance = ? WHERE item_uid = ? AND unit_uid = ?');
    this.db.transaction(() => { for (const it of items) q.run(it.quantity, it.endurance, Number(it.uid), unitUid); })();
  }
  /** DBE_INSERT_ITEM_REQ: returns the new item UID */
  insertItem(unitUid: number, it: { itemId: number; usage: number; quantity: number; endurance: number; period: number; enchant: number; seal: number; category: number; slotId: number }): bigint {
    const r = this.db.query(`INSERT INTO GItem (unit_uid, item_id, usage_type, quantity, endurance, period, enchant, seal, slot_category, slot_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(unitUid, it.itemId, it.usage, it.quantity, it.endurance, it.period, it.enchant, it.seal, it.category, it.slotId);
    return BigInt(r.lastInsertRowid);
  }
  /** delete (quantity 0) or set the quantity of items (DeleteRequiredItemToEnterDungeonRoom) */
  deleteOrUpdateQuantity(unitUid: number, items: { uid: bigint; quantity: number }[]) {
    const del = this.db.query('UPDATE GItem SET deleted = 1 WHERE item_uid = ? AND unit_uid = ?');
    const upd = this.db.query('UPDATE GItem SET quantity = ? WHERE item_uid = ? AND unit_uid = ?');
    this.db.transaction(() => { for (const it of items) it.quantity <= 0 ? del.run(Number(it.uid), unitUid) : upd.run(it.quantity, Number(it.uid), unitUid); })();
  }
  // ---- milestone 3: quests / skills (doc 15 §5) ---------------------------------------------------

  /** gup_create_quest: a new quest row with the clear data (U17: every change is written at once) */
  gup_create_quest(unitUid: number, questId: number, clear: number[]) {
    const c = [0, 1, 2, 3, 4].map(i => clear[i] ?? 0);
    this.db.query('INSERT INTO GQuests (unit_uid, quest_id, c0, c1, c2, c3, c4) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(unit_uid, quest_id) DO UPDATE SET c0 = excluded.c0, c1 = excluded.c1, c2 = excluded.c2, c3 = excluded.c3, c4 = excluded.c4')
      .run(unitUid, questId, c[0]!, c[1]!, c[2]!, c[3]!, c[4]!);
  }
  /** gup_update_quest */
  gup_update_quest(unitUid: number, questId: number, clear: number[]) {
    const c = [0, 1, 2, 3, 4].map(i => clear[i] ?? 0);
    this.db.query('UPDATE GQuests SET c0 = ?, c1 = ?, c2 = ?, c3 = ?, c4 = ? WHERE unit_uid = ? AND quest_id = ?').run(c[0]!, c[1]!, c[2]!, c[3]!, c[4]!, unitUid, questId);
  }
  /** gup_delete_quest (give up) */
  gup_delete_quest(unitUid: number, questId: number): number {
    return this.db.query('DELETE FROM GQuests WHERE unit_uid = ? AND quest_id = ?').run(unitUid, questId).changes > 0 ? 0 : -1;
  }
  /** gup_complete_quest: GQuests → GQuestsComplete (repeat quests keep one row with the latest date) */
  gup_complete_quest(unitUid: number, questId: number, repeat: boolean, now: number): number {
    return this.db.transaction(() => {
      if (this.db.query('DELETE FROM GQuests WHERE unit_uid = ? AND quest_id = ?').run(unitUid, questId).changes === 0) return -1;
      this.db.query('INSERT INTO GQuestsComplete (unit_uid, quest_id, complete_date, repeat) VALUES (?, ?, ?, ?) ON CONFLICT(unit_uid, quest_id) DO UPDATE SET complete_date = excluded.complete_date')
        .run(unitUid, questId, now, repeat ? 1 : 0);
      return 0;
    })();
  }
  /** P_GUnit_UPD_UnitClass_20131212(unit, class, ds1, ds2, page): new class + the two new default skills (level 1) on a page */
  P_GUnit_UPD_UnitClass(unitUid: number, unitClass: number, ds1: number, ds2: number, page: number) {
    this.db.query('UPDATE GUnit SET unit_class = ? WHERE unit_uid = ?').run(unitClass, unitUid);
    const ins = this.db.query('INSERT INTO GSkill (unit_uid, page, skill_id, level, cs_point) VALUES (?, ?, ?, 1, 0) ON CONFLICT(unit_uid, page, skill_id) DO NOTHING');
    for (const id of [ds1, ds2]) if (id > 0) ins.run(unitUid, page, id);
  }
  /** KUserPvpManager::GetDBUpdateInfo → the GUnitPVP row after a PvP result (doc 18 §5.4; absolute values) */
  updatePvp(unitUid: number, v: { officialMatch: number; rating: number; maxRating: number; rpoint: number; apoint: number; winBefore: boolean; rank: number; win: number; lose: number; kfactor: number }) {
    this.db.query(`UPDATE GUnitPVP SET official_match = ?, rating = ?, max_rating = ?, rpoint = ?, apoint = ?, win_before = ?, rank = ?, win = ?, lose = ?, kfactor = ?
      WHERE unit_uid = ?`).run(v.officialMatch, v.rating, v.maxRating, v.rpoint, v.apoint, v.winBefore ? 1 : 0, v.rank, v.win, v.lose, v.kfactor, unitUid);
  }
  /** AddAPoint (quest reward m_iSP) */
  addAPoint(unitUid: number, n: number) { this.db.query('UPDATE GUnitPVP SET apoint = apoint + ? WHERE unit_uid = ?').run(n, unitUid); }
  /** P_GSkill_New_UPD: skill level / CSP of one page (level 0 = removed, P_GSkill_New_DEL) */
  P_GSkill_New_UPD(unitUid: number, page: number, skills: { id: number; level: number; cs: number }[]) {
    const up = this.db.query('INSERT INTO GSkill (unit_uid, page, skill_id, level, cs_point) VALUES (?, ?, ?, ?, ?) ON CONFLICT(unit_uid, page, skill_id) DO UPDATE SET level = excluded.level, cs_point = excluded.cs_point');
    const del = this.db.query('DELETE FROM GSkill WHERE unit_uid = ? AND page = ? AND skill_id = ?');
    this.db.transaction(() => { for (const s of skills) s.level > 0 ? up.run(unitUid, page, s.id, s.level, s.cs) : del.run(unitUid, page, s.id); })();
  }
  /** P_GSkillSlot_New_INS / P_GSkillSlot2_New_INS with the 4 ids (b = 1: slot B, keeps its end date) */
  updateSkillSlot(unitUid: number, page: number, b: 0 | 1, ids: number[]) {
    const s = [0, 1, 2, 3].map(i => ids[i] ?? 0);
    this.db.query('INSERT INTO GSkillSlot (unit_uid, page, b, s0, s1, s2, s3) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(unit_uid, page, b) DO UPDATE SET s0 = excluded.s0, s1 = excluded.s1, s2 = excluded.s2, s3 = excluded.s3')
      .run(unitUid, page, b, s[0]!, s[1]!, s[2]!, s[3]!);
  }
  /** P_GSkill_Expand_INS: one more page (default skills level 1, empty slot A row); the ED goes through WriteUnitInfoToDB */
  P_GSkill_Expand_INS(unitUid: number, page: number, skills: number[]): number {
    return this.db.transaction(() => {
      const r = this.db.query('UPDATE GUnit SET skill_pages = ? WHERE unit_uid = ? AND skill_pages = ?').run(page, unitUid, page - 1);
      if (r.changes === 0) return -1;
      const ins = this.db.query('INSERT INTO GSkill (unit_uid, page, skill_id, level, cs_point) VALUES (?, ?, ?, 1, 0) ON CONFLICT(unit_uid, page, skill_id) DO NOTHING');
      for (const id of skills) if (id > 0) ins.run(unitUid, page, id);
      this.P_GSkillSlot_New_INS(unitUid, page);
      return 0;
    })();
  }
  /** P_GSkill_Expand_UPD: the active page */
  setActiveSkillPage(unitUid: number, page: number) { this.db.query('UPDATE GUnit SET active_skill_page = ? WHERE unit_uid = ?').run(page, unitUid); }

  dungeonPlayList(unitUid: number) {
    return this.db.query<{ dungeon_id: number; play_times: number; clear_times: number }, [number]>('SELECT dungeon_id, play_times, clear_times FROM GDungeonPlay WHERE unit_uid = ? ORDER BY dungeon_id').all(unitUid);
  }
  setDungeonPlay(unitUid: number, dungeonId: number, play: number, clear: number) {
    this.db.query('INSERT INTO GDungeonPlay (unit_uid, dungeon_id, play_times, clear_times) VALUES (?, ?, ?, ?) ON CONFLICT(unit_uid, dungeon_id) DO UPDATE SET play_times = excluded.play_times, clear_times = excluded.clear_times')
      .run(unitUid, dungeonId, play, clear);
  }
  /** GDungeonClear insert / update (max score and rank only grow; the caller decides) */
  setDungeonClear(unitUid: number, dungeonId: number, maxScore: number, maxRank: number, clearTime: number) {
    this.db.query('INSERT INTO GDungeonClear (unit_uid, dungeon_id, max_score, max_rank, clear_time) VALUES (?, ?, ?, ?, ?) ON CONFLICT(unit_uid, dungeon_id) DO UPDATE SET max_score = excluded.max_score, max_rank = excluded.max_rank')
      .run(unitUid, dungeonId, maxScore, maxRank, clearTime);
  }
}

/** gup_get_unit_info_by_unituid (16 columns + owner) */
export interface UnitInfoRow {
  unit_uid: number; unit_class: number; exp: number; level: number; ed: number; base_hp: number; atk_p: number; atk_m: number;
  def_p: number; def_m: number; spoint: number; nick: string; map_id: number; spirit: number; spirit_updated: number; recommend_unit_uid: number;
  user_uid: number;
}
export interface PvpRow {
  official_match: number; rating: number; max_rating: number; rpoint: number; apoint: number; win_before: number; rank: number;
  win: number; lose: number; kfactor: number; redistribution: number; past_season_win: number;
}
export interface UnitExtraRow {
  skill_pages: number; active_skill_page: number; map_id: number; last_touch_line: number; last_pos_value: number;
  max_hp: number; cur_hp: number; max_mp: number; cur_mp: number; hyper: number; char_abil: number; ed: number;
  res_stone: number; res_autopay: number; res_autopay_date: number | null; cs_point: number; max_cs_point: number; cs_end: number | null;
  note_max_page: number; deny_opt: Uint8Array;
}
export interface ItemRow {
  item_uid: number; unit_uid: number; item_id: number; usage_type: number; quantity: number; endurance: number; period: number; expire: number | null;
  enchant: number; sock0: number; sock1: number; sock2: number; sock3: number; sock4: number; rsock0: number; rsock1: number; rsock2: number;
  rsock3: number; rsock4: number; expanded_socket: number; attr1: number; attr2: number; attr3: number; seal: number; pet_uid: number | null;
  slot_category: number; slot_id: number;
}
