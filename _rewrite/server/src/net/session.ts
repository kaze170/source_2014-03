/**
 * Encrypted TCP session (doc 02): framing, SA handshake (E_ACCEPT_CONNECTION_NOT with SPI 0),
 * ICV/sequence checks with auth-fail limit, 60 s heartbeat, KEvent dispatch.
 */
import { createServer, type Server, type Socket } from 'node:net';
import { randomInt } from 'node:crypto';
import { Writer, DecodeError } from '../proto/codec';
import { readKEvent, writeKEvent, encodePayload, decodePayload, PI_GS_PROXY, type KEvent } from '../proto/kevent';
import { EV, EVENT_NAME } from '../proto/gen/events';
import { defaultSA, newSA, open, seal, writeSA, MAX_FRAME, type SA, type Spi0KeyKind } from './security';
import { logger } from '../util/log';

export interface SessionOptions {
  name: string;               // 'channel' | 'game'
  authFailLimit: number;      // GS 100 / Channel 10 (doc 02 §2)
  checkSequenceNum: boolean;  // true for GS and Channel in HK
  heartbeatMs: number;        // 60000
  spi0Key: Spi0KeyKind;
}

const usedSPI = new Set<number>();
function allocSPI(): number {
  for (;;) { const s = randomInt(1, 65536); if (!usedSPI.has(s)) { usedSPI.add(s); return s; } }
}

let tempUidCounter = 0n;
/** KncUid temp UID: bit 62 set (doc 03 §4) */
export function newTempUID(): bigint { tempUidCounter += 1n; return (1n << 62n) | tempUidCounter; }

export class Session {
  readonly log;
  readonly remoteIP: string;
  readonly remotePort: number;
  uid: bigint = newTempUID();
  private sa: SA;
  private spi: number;
  private rbuf: Buffer = Buffer.alloc(0);
  private authFail = 0;
  private lastRecv = Date.now();
  private hbTimer: ReturnType<typeof setInterval>;
  closed = false;
  closeReason = '';
  /** called for every decoded event except E_HEART_BEAT */
  onEvent: (ev: KEvent) => void = () => {};
  onClose: (reason: string) => void = () => {};

  constructor(readonly socket: Socket, readonly opts: SessionOptions) {
    this.remoteIP = (socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    this.remotePort = socket.remotePort ?? 0;
    this.log = logger(`${opts.name}:${this.remoteIP}:${this.remotePort}`);
    socket.setNoDelay(true);
    this.sa = newSA();
    this.spi = allocSPI();
    socket.on('data', (d: Buffer) => this.onData(d));
    socket.on('close', () => this.finish(this.closeReason || 'socket closed'));
    socket.on('error', e => { this.closeReason ||= `socket error: ${e.message}`; });
    this.hbTimer = setInterval(() => {
      if (Date.now() - this.lastRecv > opts.heartbeatMs) this.destroy('heartbeat timeout');
    }, Math.min(5000, opts.heartbeatMs));
    this.sendAccept();
  }

  /** E_ACCEPT_CONNECTION_NOT: SPI 0 default SA, performer 0, no UIDs, payload = u16 spi + SA (doc 02 §5, 03 §3.2). */
  private sendAccept() {
    const w = new Writer();
    w.u16(this.spi);
    writeSA(w, this.sa);
    const ev = writeKEvent({ performer: 0, uids: [], trace: [-1n, -1n], id: EV.E_ACCEPT_CONNECTION_NOT, payload: w.finish() });
    this.write(seal(defaultSA(this.opts.spi0Key), 0, ev, 'server'));
  }

  private write(frame: Uint8Array) {
    if (!this.closed && !this.socket.destroyed) this.socket.write(frame);
  }

  private onData(chunk: Buffer) {
    this.rbuf = this.rbuf.length ? Buffer.concat([this.rbuf, chunk]) : chunk;
    while (!this.closed && this.rbuf.length >= 2) {
      const len = this.rbuf.readUInt16LE(0);
      if (len > MAX_FRAME || len < 2) { this.destroy(`bad frame length ${len}`); return; }
      if (this.rbuf.length < len) return;
      const sec = new Uint8Array(this.rbuf.subarray(2, len));
      this.rbuf = this.rbuf.subarray(len);
      this.onFrame(sec);
    }
  }

  private onFrame(sec: Uint8Array) {
    const payload = open(this.sa, sec, this.opts.checkSequenceNum);
    if (!payload) {
      this.authFail++;
      this.log.warn(`packet auth failed (${this.authFail}/${this.opts.authFailLimit})`);
      if (this.authFail > this.opts.authFailLimit) this.destroy('packet auth fail limit');
      return;
    }
    this.lastRecv = Date.now();
    let ev: KEvent;
    try {
      ev = readKEvent(payload);
    } catch (e) {
      this.log.warn('KEvent decode failed:', (e as Error).message);
      return;
    }
    if (ev.id === EV.E_HEART_BEAT) return;
    this.log.debug(`<- ${EVENT_NAME[ev.id] ?? ev.id} (${ev.payload.length} B)`);
    try {
      this.onEvent(ev);
    } catch (e) {
      if (e instanceof DecodeError) this.log.warn(`payload decode failed for ${EVENT_NAME[ev.id] ?? ev.id}: ${e.message}`);
      else this.log.error(`handler error for ${EVENT_NAME[ev.id] ?? ev.id}:`, e);
    }
  }

  /** KSession::SendPacket(PI_GS_PROXY, GetUID(), ...) — uncompressed (doc 03 §2). */
  send(id: number, value?: unknown) {
    if (this.closed) return;
    const payload = encodePayload(id, value);
    const ev = writeKEvent({ performer: PI_GS_PROXY, uids: [this.uid], trace: [-1n, -1n], id, payload });
    this.log.debug(`-> ${EVENT_NAME[id] ?? id} (${payload.length} B)`);
    this.write(seal(this.sa, this.spi, ev, 'server'));
  }

  /** ReserveDestroy: flush pending writes then close. */
  destroy(reason: string) {
    if (this.closed) return;
    this.closeReason = reason;
    this.log.info(`destroy: ${reason}`);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 2000).unref?.();
    this.finish(reason);
  }

  private finish(reason: string) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.hbTimer);
    usedSPI.delete(this.spi);
    this.onClose(reason);
  }
}

export function decodeEvent<T>(ev: KEvent): T { return decodePayload(ev.id, ev.payload) as T; }

export function listen(host: string, port: number, opts: SessionOptions, onSession: (s: Session) => void): Promise<Server> {
  const srv = createServer(sock => onSession(new Session(sock, opts)));
  return new Promise((res, rej) => {
    srv.once('error', rej);
    srv.listen(port, host, () => { srv.off('error', rej); res(srv); });
  });
}
