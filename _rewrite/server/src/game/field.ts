/**
 * Village fields (doc 09 §13.4–§13.5): one KField per FieldData.lua entry, sector grid (SectorID.cpp),
 * visibility lists (FieldUserManager.cpp / FieldUser.h) and the ERM_* handlers of Field.cpp L266–L460.
 * Everything a field sends to clients goes through the TCP relay (`deliver` = SendToTR with m_vecUID).
 */
import type { FieldInfo } from '../data/gamedata';
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import type { KFieldUserInfo, KFieldFrameInfo, VECTOR3, KInventoryItemInfo, KInventoryItemSimpleInfo } from '../proto/gen/types';

export type Deliver = (uids: bigint[], eventId: number, body: unknown) => void;

// ---- KSectorID (SectorID.cpp / SectorID.h) -------------------------------------------------------

export const INVALID_SECTOR = 0xffffffff;
const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
/** KSectorID::SetIndex: x<<16 | y<<8 | z, each clamped to 0..255 */
export function sectorId(x: number, y: number, z: number): number { return ((clamp8(x) << 16) | (clamp8(y) << 8) | clamp8(z)) >>> 0; }
export const sectorX = (s: number) => (s >>> 16) & 0xff;
export const sectorY = (s: number) => (s >>> 8) & 0xff;
export const sectorZ = (s: number) => s & 0xff;

/** KSectorID::ExtractAdjacentSector: the 3×3×3 cube inside [0, Num), ascending (x, y, z loops) */
export function adjacentSectors(s: number, numX: number, numY: number, numZ: number): number[] {
  const out: number[] = [];
  if (s === INVALID_SECTOR) return out;
  const ix = sectorX(s), iy = sectorY(s), iz = sectorZ(s);
  for (let x = ix - 1; x <= ix + 1; x++) {
    if (x < 0) continue; else if (x >= numX) break;
    for (let y = iy - 1; y <= iy + 1; y++) {
      if (y < 0) continue; else if (y >= numY) break;
      for (let z = iz - 1; z <= iz + 1; z++) {
        if (z < 0) continue; else if (z >= numZ) break;
        out.push(sectorId(x, y, z));
      }
    }
  }
  return out;
}

/** KSectorID::FindRemainder on two ascending lists: (only in a, only in b) */
function remainder(a: number[], b: number[]): [number[], number[]] {
  const ra: number[] = [], rb: number[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i >= a.length) rb.push(b[j++]!);
    else if (j >= b.length) ra.push(a[i++]!);
    else if (a[i]! < b[j]!) ra.push(a[i++]!);
    else if (a[i]! > b[j]!) rb.push(b[j++]!);
    else { i++; j++; }
  }
  return [ra, rb];
}

/** static_cast<short>(float) as compiled by MSVC (cvttss2si → low 16 bits) */
function toShort(f: number): number { const i = Number.isFinite(f) ? Math.trunc(f) | 0 : 0; return (i << 16) >> 16; }

// ---- KFieldUser (FieldUser.h) ---------------------------------------------------------------------

export class FieldUser {
  sector = INVALID_SECTOR;
  readonly recv = new Set<bigint>();   // m_setEventRecvUIDList: whom I see
  readonly send = new Set<bigint>();   // m_setEventSendUIDList: who sees me
  constructor(readonly uid: bigint, public info: KFieldUserInfo, public limitOption: number, readonly party: Set<bigint>, readonly friends: Set<bigint>) {}
  addRecv(u: bigint): boolean {
    if (this.recv.size >= (this.limitOption >>> 0)) return false; // IsMaxEventRecvUser (u_int compare)
    if (u === this.uid) return false;
    if (this.recv.has(u)) return false;
    this.recv.add(u); return true;
  }
  delRecv(u: bigint) { return this.recv.delete(u); }
  addSend(u: bigint) { if (this.send.has(u)) return false; this.send.add(u); return true; }
  delSend(u: bigint) { return this.send.delete(u); }
  isParty(u: bigint) { return this.party.has(u); }
  isFriend(u: bigint) { return this.friends.has(u); }
  /** KFieldUser::GetBroadcastDestination: sorted union of party, friends and the send list */
  broadcastDestination(): bigint[] {
    return [...new Set([...this.party, ...this.friends, ...this.send])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

interface MoveResult { infoOfThis: KFieldUserInfo; addedThis: bigint[]; removedThis: bigint[]; addedToThis: KFieldUserInfo[]; removedFromThis: bigint[] }

// ---- KField + KFieldUserManager -------------------------------------------------------------------

export class Field {
  readonly users = new Map<bigint, FieldUser>();
  private readonly sectorUsers = new Map<number, Map<bigint, FieldUser>>();
  private readonly adjCache = new Map<number, number[]>();

  constructor(readonly fieldUid: bigint, readonly info: FieldInfo, readonly maxUser: number, private readonly deliver: Deliver) {}

  get mapId() { return this.info.id; }

  private adjacent(s: number): number[] {
    let v = this.adjCache.get(s);
    if (!v) { v = adjacentSectors(s, this.info.tile.numX, this.info.tile.numY, this.info.tile.numZ); this.adjCache.set(s, v); }
    return v;
  }

  /** KFieldUserManager::GetDestSectorID */
  destSector(p: VECTOR3): number {
    const { tile: t, map: m } = this.info;
    const idx = (v: number, min: number, size: number, num: number) => {
      if (size <= 0) return 0;
      let i = Math.trunc((toShort(v) - min) / size);
      if (i < 0) i = 0; else if (i >= num) i = num - 1;
      return i;
    };
    return sectorId(idx(p.x, m.minX, t.sizeX, t.numX), idx(p.y, m.minY, t.sizeY, t.numY), idx(p.z, m.minZ, t.sizeZ, t.numZ));
  }

  private removeFromSector(s: number, uid: bigint): boolean {
    if (s === INVALID_SECTOR) return true;
    const m = this.sectorUsers.get(s);
    if (!m || !m.delete(uid)) return false;
    return true;
  }
  private addToSector(s: number, u: FieldUser): boolean {
    if (s === INVALID_SECTOR) return true;
    let m = this.sectorUsers.get(s);
    if (!m) { m = new Map(); this.sectorUsers.set(s, m); }
    if (m.has(u.uid)) return false;
    m.set(u.uid, u); return true;
  }
  private sectorUnits(sectors: number[]): FieldUser[] {
    const out = new Map<bigint, FieldUser>();
    for (const s of sectors) for (const [k, v] of this.sectorUsers.get(s) ?? []) out.set(k, v);
    return [...out.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(e => e[1]); // std::map order
  }

  /** KFieldUserManager::MoveUser(spFieldUser, iDestSectorID, …) */
  private moveToSector(u: FieldUser, dest: number): MoveResult | null {
    const r: MoveResult = { infoOfThis: u.info, addedThis: [], removedThis: [], addedToThis: [], removedFromThis: [] };
    const src = u.sector;
    if (dest === src) { r.infoOfThis = structuredClone(u.info); return r; }
    const srcAdj = this.adjacent(src), destAdj = this.adjacent(dest);
    if (!this.removeFromSector(src, u.uid)) return null;
    if (!this.addToSector(dest, u)) return null;
    u.sector = dest;
    r.infoOfThis = structuredClone(u.info);
    const [srcRem, destRem] = remainder(srcAdj, destAdj);
    for (const o of this.sectorUnits(srcRem)) {
      const delFromOther = o.delRecv(u.uid);
      if (delFromOther) u.delSend(o.uid);
      if (delFromOther || o.isParty(u.uid) || o.isFriend(u.uid)) r.removedThis.push(o.uid);
      const delFromThis = u.delRecv(o.uid);
      if (delFromThis) o.delSend(u.uid);
      if (delFromThis || u.isParty(o.uid) || u.isFriend(o.uid)) r.removedFromThis.push(o.uid);
    }
    for (const o of this.sectorUnits(destRem)) {
      const addFromOther = o.addRecv(u.uid);
      if (addFromOther) u.addSend(o.uid);
      if (addFromOther || o.isParty(u.uid) || o.isFriend(u.uid)) r.addedThis.push(o.uid);
      const addFromThis = u.addRecv(o.uid);
      if (addFromThis) o.addSend(u.uid);
      if (addFromThis || u.isParty(o.uid) || u.isFriend(o.uid)) r.addedToThis.push(structuredClone(o.info));
    }
    return r;
  }

  private sectorNot(to: bigint[], newList: KFieldUserInfo[], delList: bigint[]) {
    this.deliver(to, EV.EGS_CHANGE_USER_LIST_IN_SECTOR_NOT, { m_vecNewUserList: newList, m_vecDelUserList: delList });
  }

  /**
   * CheckZombieUser + EnterField (Field.cpp L266). Returns the ERM_JOIN_FIELD_ACK iOK and, on success, the
   * function that sends the two ETR_CHANGE_USER_LIST_IN_SECTOR_NOT — the original sends them right after
   * the ACK, so the caller runs it after handling the ACK.
   */
  join(fieldUid: bigint, info: KFieldUserInfo, limitOption: number, party: Set<bigint>, friends: Set<bigint>): { iOK: number; notify: () => void } {
    const fail = { iOK: ERR.ERR_FIELD_00 as number, notify: () => {} };
    if (fieldUid !== this.fieldUid) return fail;
    const uid = info.m_iUnitUID;
    if (this.users.has(uid)) this.leave(uid); // CheckZombieUser (Field.cpp L78)
    if (this.users.size >= this.maxUser) return fail; // MakeUser
    const p = new Set(party); p.delete(uid);
    const f = new Set(friends); f.delete(uid);
    const u = new FieldUser(uid, structuredClone(info), limitOption, p, f);
    this.users.set(uid, u); // AddUser: m_mapUserList / m_vecUserList
    const r = this.moveToSector(u, this.destSector(info.m_vPos));
    if (!r) { this.users.delete(uid); return fail; }
    return {
      iOK: ERR.NET_OK,
      notify: () => {
        if (r.addedToThis.length) this.sectorNot([uid], r.addedToThis, []);
        if (r.addedThis.length) this.sectorNot(r.addedThis, [info], []);
      },
    };
  }

  /** ERM_LEAVE_FIELD_REQ (Field.cpp L340): false = ERR_FIELD_01 */
  leave(uid: bigint): boolean {
    const u = this.users.get(uid);
    if (!u) return false;
    const r = this.moveToSector(u, INVALID_SECTOR);
    this.users.delete(uid);
    if (r && r.removedThis.length) this.sectorNot(r.removedThis, [], [uid]);
    return true;
  }

  /** ERM_FIELD_UNIT_SYNC_DATA_NOT (Field.cpp L401) */
  sync(uid: bigint, pos: VECTOR3, frames: KFieldFrameInfo[], isRight: boolean) {
    const u = this.users.get(uid);
    if (!u) return; // MoveUser fails → no notifications; GetBroadcastDestination fails → nothing sent
    const r = this.moveToSector(u, this.destSector(pos));
    if (!r) return;
    u.info.m_vPos = pos; // UpdateUserPos after MoveUser (infoOfThis carries the previous position)
    if (r.addedToThis.length || r.removedFromThis.length) this.sectorNot([uid], r.addedToThis, r.removedFromThis);
    if (r.addedThis.length) this.sectorNot(r.addedThis, [r.infoOfThis], []);
    if (r.removedThis.length) this.sectorNot(r.removedThis, [], [uid]);
    const dest = u.broadcastDestination();
    if (dest.length) this.deliver(dest, EV.EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT, { m_UnitUID: uid, m_vPos: pos, m_vecFieldFrame: frames, m_bIsRight: isRight });
  }

  /**
   * ERM_UPDATE_PARTY_NOT → KField::SetParty (doc 16 §2.8): the party set of the field user is replaced; party members
   * that this user does not see through the sectors appear (new list) / disappear (del list) in
   * EGS_CHANGE_USER_LIST_IN_SECTOR_NOT, and EGS_UPDATE_PARTY_UID_NOT goes to the user and its broadcast destination.
   */
  setParty(uid: bigint, partyUid: bigint, members: Iterable<bigint>) {
    const u = this.users.get(uid);
    if (!u) return;
    const next = new Set(members); next.delete(uid);
    const added: KFieldUserInfo[] = [];
    const removed: bigint[] = [];
    for (const o of next) {
      if (u.party.has(o) || u.recv.has(o)) continue;
      const ou = this.users.get(o);
      if (ou) added.push(structuredClone(ou.info));
    }
    for (const o of u.party) if (!next.has(o) && !u.recv.has(o) && this.users.has(o)) removed.push(o);
    u.party.clear();
    for (const o of next) u.party.add(o);
    u.info.m_iPartyUID = partyUid;
    if (added.length || removed.length) this.sectorNot([uid], added, removed);
    const dest = [...new Set([uid, ...u.broadcastDestination()])].filter(x => this.users.has(x));
    this.deliver(dest, EV.EGS_UPDATE_PARTY_UID_NOT, { m_iUnitUID: uid, m_iPartyUID: partyUid });
  }

  /**
   * ERM_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT (Field.cpp L442; doc 17 §2.7): the field user's equipped list / title are
   * replaced and ETR_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT goes to the broadcast destination + the sender
   */
  changeEquipped(uid: bigint, equipped: KInventoryItemSimpleInfo[], slots: KInventoryItemInfo[], titleId: number) {
    const u = this.users.get(uid);
    if (!u) return;
    u.info.m_iTitleID = titleId;
    u.info.m_vecEquippedItem = equipped;
    const dest = [...u.broadcastDestination().filter(x => this.users.has(x)), uid];
    this.deliver(dest, EV.EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT, { m_iUnitUID: uid, m_vecInventorySlotInfo: slots, m_iEquippedTitleID: titleId });
  }

  /** ERM_OPTION_UPDATE_NOT (not sent by the GS in this version: OPTION_UPDATE is GS-local, 09 §13.4) */
  setLimitOption(uid: bigint, v: number) { const u = this.users.get(uid); if (u) u.limitOption = v; }
}

/** KFieldManager: one field per FieldData entry; FieldUID = index (pure) — internal only */
export class FieldManager {
  readonly byMap = new Map<number, Field>();
  readonly byUid = new Map<bigint, Field>();
  constructor(infos: Iterable<FieldInfo>, deliver: Deliver, maxUser = 3000) {
    let i = 1n;
    for (const info of infos) {
      const f = new Field(i++, info, maxUser, deliver);
      this.byMap.set(info.id, f);
      this.byUid.set(f.fieldUid, f);
    }
  }
  /** CXSLMapData::GetFieldUID / VerifyMapID */
  fieldUidOf(mapId: number): bigint | undefined { return this.byMap.get(mapId)?.fieldUid; }
}
