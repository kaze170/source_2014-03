/**
 * Channel server (doc 09 §2–§4; doc 13 §2). Local accounts replace GASH (99 A1-a, U5).
 */
import type { Server } from 'node:net';
import { listen, decodeEvent, type Session } from '../net/session';
import { EV } from '../proto/gen/events';
import { ERR } from '../proto/gen/errors';
import { make } from '../proto/codec';
import type { KECH_VERIFY_ACCOUNT_REQ, KChannelInfo, KServerGroupInfo, KChannelBonusInfo } from '../proto/gen/types';
import { AccountDB, makeOTP } from '../db/account';
import type { Config } from '../config';
import { fmtLocal, nowSec } from '../util/time';
import { isInvalidMarkIn } from '../util/strfilter';
import { logger } from '../util/log';

const log = logger('channel');

/** KCHFSM (doc 09 §0) */
export const enum CHS { INIT = 1, LOGINED = 2, WAIT_QUEUE = 3, EXIT = 4 }

/** What the channel needs to know about game servers (filled by the GS in the same process, 99 U3). */
export interface ChannelDirectory {
  channels(): { cfg: Config['game'][number]; currentUser: number; partyCount: number; playGamePartyCount: number }[];
}

class ChannelUser {
  state = CHS.INIT;
  verifying = false; // RepeatEventFilter for ECH_VERIFY_ACCOUNT_REQ
  userUid = 0;
  constructor(readonly s: Session) {}
}

export class ChannelServer {
  private srv?: Server;
  readonly users = new Set<ChannelUser>();

  constructor(readonly cfg: Config, readonly accounts: AccountDB, readonly dir: ChannelDirectory) {}

  async start() {
    const { cfg } = this;
    this.srv = await listen(cfg.server.bindIP, cfg.channel.port, {
      name: 'channel', authFailLimit: cfg.channel.authFailLimit, checkSequenceNum: cfg.net.checkSequenceNum,
      heartbeatMs: cfg.net.heartbeatSec * 1000, spi0Key: cfg.server.spi0Key,
    }, s => this.accept(s));
    log.info(`listening on ${cfg.server.bindIP}:${cfg.channel.port}`);
  }

  stop() { this.srv?.close(); for (const u of this.users) u.s.destroy('server stop'); }

  private accept(s: Session) {
    const u = new ChannelUser(s);
    this.users.add(u);
    s.onClose = () => { u.state = CHS.EXIT; this.users.delete(u); };
    s.onEvent = ev => {
      switch (ev.id) {
        case EV.ECH_VERIFY_ACCOUNT_REQ: return this.onVerifyAccount(u, decodeEvent<KECH_VERIFY_ACCOUNT_REQ>(ev));
        case EV.ECH_GET_SERVERGROUP_LIST_REQ: return this.onServerGroupList(u);
        case EV.ECH_GET_CHANNEL_LIST_REQ: return this.onChannelList(u);
        case EV.ECH_DISCONNECT_REQ: return this.onDisconnect(u);
        default: s.log.warn(`unhandled event ${ev.id}`);
      }
    };
  }

  private verifyAck(u: ChannelUser, ack: Partial<{ m_iOK: number; m_iUserUID: bigint; m_wstrPassport: string; m_iChannelingCode: number; m_wstrCurrentTime: string; m_wstrUserID: string; m_wstrPurchaseTok: string }>) {
    u.verifying = false;
    u.s.send(EV.ECH_VERIFY_ACCOUNT_ACK, make('KECH_VERIFY_ACCOUNT_ACK', ack));
  }

  /** ChannelUser.cpp L413 + ChannelUserAuth_TW + ChannelAccountDBThread (GENERAL / KOGOTP). */
  private onVerifyAccount(u: ChannelUser, req: KECH_VERIFY_ACCOUNT_REQ) {
    if (u.verifying) { u.s.log.warn('repeat ECH_VERIFY_ACCOUNT_REQ filtered'); return; }
    if (u.state !== CHS.INIT) { u.s.log.warn(`ECH_VERIFY_ACCOUNT_REQ in state ${u.state}`); return; }
    u.verifying = true;
    if (isInvalidMarkIn(req.m_wstrID)) return this.verifyAck(u, { m_iOK: ERR.ERR_ODBC_00 });

    const fail = (iOK: number, extra = {}) => { this.verifyAck(u, { m_iOK: iOK, ...extra }); u.s.destroy(`verify failed ${iOK}`); };
    try {
      if (!req.m_bIDVerified) {
        // ---- first login: local password auth instead of GASH, then DBE_CH_USER_GENERAL_LOGIN_REQ ----
        const row = this.accounts.getUser(req.m_wstrID);
        if (row && !this.accounts.verifyPassword(row, req.m_wstrPassword)) return fail(ERR.ERR_GASH_03); // U5
        let a = this.accounts.mup_auth_global_user(req.m_wstrID);
        if (a.iOK === -1) {
          if (!this.cfg.account.autoCreate) return fail(ERR.ERR_VERIFY_04);
          const c = this.accounts.mup_create_global_user(req.m_wstrID, req.m_wstrPassword);
          if (c.iOK !== 0) return fail(ERR.ERR_UNKNOWN); // 13 §9 #12
          log.info(`account created: ${req.m_wstrID} uid=${c.userUid}`);
          a = { iOK: 0, userUid: c.userUid };
        }
        const mapped = mapGlobalAuth(a.iOK, true);
        if (mapped !== ERR.NET_OK) return fail(mapped);
        const otp = makeOTP();
        this.accounts.mup_update_user_otp(a.userUid, otp); // throws on failure (13 §9 #11)
        u.userUid = a.userUid;
        this.verifyAck(u, {
          m_iOK: ERR.NET_OK, m_iUserUID: BigInt(a.userUid), m_wstrPassport: otp, m_iChannelingCode: req.m_iChannelingCode,
          m_wstrCurrentTime: fmtLocal(nowSec()), m_wstrUserID: req.m_wstrID, m_wstrPurchaseTok: '',
        });
      } else {
        // ---- DBE_CH_USER_KOGOTP_LOGIN_REQ (CADB L231) ----
        if (isInvalidMarkIn(req.m_wstrPassword)) return fail(ERR.ERR_UNKNOWN);
        const a = this.accounts.mup_auth_global_user(req.m_wstrID);
        const mapped = mapGlobalAuth(a.iOK, false);
        if (mapped !== ERR.NET_OK) return fail(mapped);
        if (!this.accounts.mup_verify_user_otp(a.userUid, req.m_wstrPassword)) return fail(ERR.ERR_UNKNOWN); // 13 §9 #10
        const otp = makeOTP();
        this.accounts.mup_update_user_otp(a.userUid, otp);
        u.userUid = a.userUid;
        // m_wstrCurrentTime = "" and m_iChannelingCode = 0 on this path (09 §3, 99 U6)
        this.verifyAck(u, { m_iOK: ERR.NET_OK, m_iUserUID: BigInt(a.userUid), m_wstrPassport: otp, m_wstrUserID: req.m_wstrID, m_wstrPurchaseTok: '' });
      }
      u.state = CHS.LOGINED; // I_TO_AUTHENTICATED
    } catch (e) {
      u.s.log.error('verify account DB error:', e);
      fail(ERR.ERR_UNKNOWN); // 13 §9 #13
    }
  }

  /** ChannelUser.cpp L1011 */
  private onServerGroupList(u: ChannelUser) {
    if (u.state !== CHS.LOGINED) return;
    const { server, channel } = this.cfg;
    u.s.send(EV.ECH_GET_SERVERGROUP_LIST_ACK, { m_iOK: ERR.NET_OK });
    const g: KServerGroupInfo = {
      m_iOrder: 1, m_iServerGroupUID: server.serverGroupID, m_wstrServerGroupName: server.serverGroupName,
      m_kServerIP: server.publicIP, m_usMasterPort: channel.port, m_usNCUDPPort: 0, m_bEnable: true,
    };
    u.s.send(EV.ECH_GET_SERVERGROUP_LIST_NOT, { m_mapServerGroupList: new Map([[g.m_iServerGroupUID, g]]) });
  }

  /** ChannelUser.cpp L552. WQ_NONE only; WAIT_QUEUE sends the ACK once (U1). */
  private onChannelList(u: ChannelUser) {
    if (u.state !== CHS.LOGINED && u.state !== CHS.WAIT_QUEUE) return;
    u.s.send(EV.ECH_GET_CHANNEL_LIST_ACK, { m_iOK: ERR.NET_OK });
    if (u.state === CHS.WAIT_QUEUE) u.state = CHS.LOGINED;
    this.sendChannelList(u);
  }

  /** SendChannelList (L831) */
  private sendChannelList(u: ChannelUser) {
    const list = new Map<number, KChannelInfo>();
    const bonus = new Map<number, KChannelBonusInfo>();
    for (const c of this.dir.channels()) {
      list.set(c.cfg.channelID, {
        m_iServerUID: c.cfg.serverUID, m_iChannelID: c.cfg.channelID, m_wstrChannelName: c.cfg.name,
        m_iServerGroupID: this.cfg.server.serverGroupID, m_wstrIP: this.cfg.server.publicIP,
        m_usMasterPort: c.cfg.port, m_usNCUDPPort: c.cfg.udpPort, m_iMaxUser: c.cfg.maxUser,
        m_iCurrentUser: c.currentUser, m_iCurPartyCount: c.partyCount, m_iPlayGamePartyCount: c.playGamePartyCount,
      });
      const b = c.cfg.bonus;
      if (b) bonus.set(c.cfg.channelID, { m_bEnable: true, m_iBeginLv: b.beginLv, m_iEndLv: b.endLv, m_iPerExp: b.perExp, m_iPerED: b.perED });
    }
    u.s.send(EV.ECH_GET_CHANNEL_LIST_NOT, { m_iServerGroupID: this.cfg.server.serverGroupID, m_mapChannelList: list, m_mapChannelBonusList: bonus });
  }

  /** ChannelUser.cpp L657 */
  private onDisconnect(u: ChannelUser) {
    if (u.state !== CHS.INIT && u.state !== CHS.LOGINED && u.state !== CHS.WAIT_QUEUE) return;
    u.s.send(EV.ECH_DISCONNECT_ACK);
    u.s.destroy('ECH_DISCONNECT_REQ');
  }
}

/** mup_auth_global_user iOK → NetError (13 §2.2). -7 only on the GENERAL path. */
export function mapGlobalAuth(iOK: number, general: boolean): number {
  switch (iOK) {
    case 0: return ERR.NET_OK;
    case -1: return ERR.ERR_VERIFY_04;
    case -2: return ERR.ERR_VERIFY_18;
    case -3: return ERR.ERR_VERIFY_19;
    case -5: return ERR.ERR_VERIFY_11;
    case -7: return general ? ERR.ERR_VERIFY_06 : ERR.ERR_UNKNOWN;
    default: return ERR.ERR_UNKNOWN;
  }
}
