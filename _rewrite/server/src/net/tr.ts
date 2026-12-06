/**
 * TCP relay (TR) server, doc 09 §13.6 (TRServer.cpp / TRUser.cpp / TRWorkerThread.cpp) with the 99 U2 fixes.
 *
 * Framing: u16 LE total length (including the 2 length bytes, minimum 3) + KEvent, no encryption.
 * A 3-byte frame is the client heartbeat. Client → TR accepted: heartbeat, ETR_REG_UID (i64 UnitUID),
 * ETR_UNIT_DISCONNECT; everything else is dropped (U2-2; the original fed it to the relay worker).
 * Server → client: KEvent{performer 0, no UIDs, trace -1/-1, EGS_* id, uncompressed} per recipient.
 */
import { createServer, type Server, type Socket } from 'node:net';
import { EV } from '../proto/gen/events';
import { readKEvent, writeKEvent, encodePayload } from '../proto/kevent';
import { Reader } from '../proto/codec';
import { logger } from '../util/log';

const log = logger('tr');

const MINIMUM_PACKET_SIZE = 3;
/** client KTRUser::SendID limit; valid client frames are far smaller (09 §13.6 → drop the connection) */
const MAX_CLIENT_FRAME = 512;
const REGISTER_TIMEOUT_MS = 15_000;

export interface TRAuth {
  /** U2-1: the UnitUID must be selected on this GS by a connection from the same IP */
  canRegister(unitUid: bigint, remoteIP: string): boolean;
}

class TRUser {
  uid = -1n;
  private buf: Buffer = Buffer.alloc(0);
  private lastRecv = Date.now();
  private regTimer?: ReturnType<typeof setTimeout>;
  closed = false;
  constructor(readonly sock: Socket, private readonly srv: TRServer) {
    sock.setNoDelay(true);
    this.regTimer = setTimeout(() => { if (this.uid < 0n) this.close('no ETR_REG_UID within 15 s'); }, REGISTER_TIMEOUT_MS);
    sock.on('data', (d: Buffer) => this.onData(d));
    sock.on('close', () => this.onClose());
    sock.on('error', e => log.debug(`socket error: ${e.message}`));
  }
  get remoteIP(): string { return (this.sock.remoteAddress ?? '').replace(/^::ffff:/, ''); }
  get idleMs() { return Date.now() - this.lastRecv; }

  private onData(d: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.buf.length >= 2 && !this.closed) {
      const len = this.buf.readUInt16LE(0);
      if (len < MINIMUM_PACKET_SIZE) return this.close(`bad frame length ${len}`);
      if (len > MAX_CLIENT_FRAME) return this.close(`client frame too large (${len})`);
      if (this.buf.length < len) return;
      const frame = this.buf.subarray(2, len);
      this.buf = this.buf.subarray(len);
      this.lastRecv = Date.now();
      if (len === MINIMUM_PACKET_SIZE) continue; // heartbeat "03 00 00"
      let ev;
      try { ev = readKEvent(new Uint8Array(frame)); } catch (e) { log.debug(`undecodable TR frame: ${(e as Error).message}`); continue; }
      switch (ev.id) {
        case EV.E_HEART_BEAT: break;
        case EV.ETR_REG_UID: {
          let unitUid: bigint;
          try { unitUid = new Reader(ev.payload).i64(); } catch { log.debug('bad ETR_REG_UID payload'); break; }
          this.srv.register(this, unitUid);
          break;
        }
        case EV.ETR_UNIT_DISCONNECT: this.close('ETR_UNIT_DISCONNECT'); return;
        default: log.debug(`dropped client TR event ${ev.id} (U2)`);
      }
    }
  }

  setRegistered(uid: bigint) { this.uid = uid; if (this.regTimer) { clearTimeout(this.regTimer); this.regTimer = undefined; } }

  sendFrame(frame: Uint8Array) {
    if (this.closed) return;
    const out = Buffer.allocUnsafe(2 + frame.length);
    out.writeUInt16LE(2 + frame.length, 0);
    out.set(frame, 2);
    this.sock.write(out);
  }

  close(reason: string) {
    if (this.closed) return;
    this.closed = true;
    log.debug(`TR ${this.uid} closed: ${reason}`);
    this.sock.destroy();
    this.onClose();
  }
  private onClose() {
    this.closed = true;
    if (this.regTimer) { clearTimeout(this.regTimer); this.regTimer = undefined; }
    this.srv.unregister(this);
  }
}

export class TRServer {
  private srv?: Server;
  private readonly users = new Set<TRUser>();
  private readonly byUid = new Map<bigint, TRUser>();
  private sweep?: ReturnType<typeof setInterval>;

  constructor(private readonly auth: TRAuth, private readonly timeoutSec: number) {}

  async start(host: string, port: number) {
    this.srv = createServer(sock => { const u = new TRUser(sock, this); this.users.add(u); });
    await new Promise<void>((res, rej) => {
      this.srv!.once('error', rej);
      this.srv!.listen(port, host, () => { this.srv!.off('error', rej); res(); });
    });
    // registered connection: no packet for timeoutSec (U6-5: 600 s) → close
    this.sweep = setInterval(() => {
      for (const u of this.users) if (u.uid >= 0n && u.idleMs > this.timeoutSec * 1000) u.close('heartbeat timeout');
    }, 5000);
    log.info(`TR listening on ${host}:${port}`);
  }

  stop() {
    if (this.sweep) clearInterval(this.sweep);
    this.srv?.close();
    for (const u of [...this.users]) u.close('server stop');
  }

  /** ETR_REG_UID with U2-1: verified, and a new registration replaces the old one */
  register(u: TRUser, unitUid: bigint) {
    if (u.uid >= 0n || unitUid <= -1n) return; // already registered / invalid → ignored (original)
    if (!this.auth.canRegister(unitUid, u.remoteIP)) { log.warn(`ETR_REG_UID ${unitUid} from ${u.remoteIP} rejected (U2)`); u.close('REG_UID rejected'); return; }
    const old = this.byUid.get(unitUid);
    u.setRegistered(unitUid);
    this.byUid.set(unitUid, u);
    if (old && old !== u) old.close('replaced by a new registration');
    log.debug(`TR registered ${unitUid}`);
  }

  unregister(u: TRUser) {
    this.users.delete(u);
    if (u.uid >= 0n && this.byUid.get(u.uid) === u) this.byUid.delete(u.uid);
  }

  /** drop the TR connection of a unit (deselect / disconnect) */
  disconnectUnit(unitUid: bigint) { this.byUid.get(unitUid)?.close('unit deselected'); }

  isRegistered(unitUid: bigint) { return this.byUid.has(unitUid); }

  /** ETR_* relay: send the EGS event to every recipient that has a TR connection (TRWorkerThread) */
  deliver(uids: bigint[], eventId: number, body: unknown) {
    if (!uids.length) return;
    const frame = writeKEvent({ performer: 0, uids: [], trace: [-1n, -1n], id: eventId, payload: encodePayload(eventId, body) });
    if (2 + frame.length > 0xffff) { log.error(`TR frame for event ${eventId} too large (${frame.length})`); return; }
    for (const uid of uids) this.byUid.get(uid)?.sendFrame(frame);
  }
}
