/**
 * Login server KUserList (UserList.cpp RegUser/UnRegUser; doc 09 §11.1), single process (99 U3).
 * MachineIDDuplicateCheck is False in HK, so that branch is not implemented.
 */
import { ERR } from '../proto/gen/errors';

export interface LoginEntry {
  userUid: number;
  userId: string;
  gsUid: number;
  channelId: number;
  machineId: string;
  /** called with ERR_VERIFY_01 to kick the old connection (E_KICK_USER_NOT) */
  kick: (code: number) => void;
}

export class LoginUserList {
  private byUid = new Map<number, LoginEntry>();
  private byId = new Map<string, LoginEntry>();

  get size() { return this.byUid.size; }

  /** RegUser(iUserUID, iGSUID, kInfo). Returns NetError. */
  regUser(e: LoginEntry, gsConnected: (gsUid: number) => boolean): number {
    if (e.userUid <= 0) return ERR.ERR_USER_REGISTRATION_01;
    if (!e.userId) return ERR.ERR_USER_REGISTRATION_02;
    if (e.gsUid <= 0) return ERR.ERR_USER_REGISTRATION_05;
    const old = this.byUid.get(e.userUid);
    if (old) {
      if (old.gsUid !== e.gsUid) {
        if (gsConnected(old.gsUid)) {
          old.kick(ERR.ERR_VERIFY_01);
          return ERR.ERR_USER_REGISTRATION_00;
        }
        if (!gsConnected(e.gsUid)) return ERR.ERR_USER_REGISTRATION_07;
      }
      // replace (same GS reconnect, or stale entry of a dead GS)
    }
    const sameName = this.byId.get(e.userId.toLowerCase());
    if (sameName && sameName !== old) this.byUid.delete(sameName.userUid);
    this.byUid.set(e.userUid, e);
    this.byId.set(e.userId.toLowerCase(), e);
    return ERR.NET_OK;
  }

  /** UnRegUser — only removes the entry if it still belongs to `owner` */
  unRegUser(userUid: number, owner?: LoginEntry) {
    const cur = this.byUid.get(userUid);
    if (!cur || (owner && cur !== owner)) return false;
    this.byUid.delete(userUid);
    if (this.byId.get(cur.userId.toLowerCase()) === cur) this.byId.delete(cur.userId.toLowerCase());
    return true;
  }

  get(userUid: number) { return this.byUid.get(userUid); }
}
