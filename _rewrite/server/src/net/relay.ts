/**
 * UDP relay (doc 10 §4.3; CKTDNUDP::ProcessRecvData, Common/Socket/KTDNUDP.cpp L1406) on the GS NCUDP socket
 * (doc 10 §6), with the security rules of 99 U2 / U10 always on:
 *   - SP_CONNECT_RELAY_REQ only for a UnitUID that is in a room on this server and whose TCP connection has the
 *     datagram's source IP (`policy.canBind`); everything else from an unbound address is dropped.
 *   - SET_UID_LIST / PRECONFIG / RELAY must come from the exact address (IP and port) the UID is bound to.
 *   - Inner packets are forwarded only to members of the sender's room (`policy.sameRoom`) and only if they are
 *     at most 508 bytes (CKTDNUDP_MTU_MAX; the client drops larger datagrams anyway).
 *   - U10: an inner XPT_UDP_PACKET_PACK (21) must start with the sender's bound UnitUID.
 * Sizes in the comments exclude the 1-byte ID, as in doc 10 §2.1. All integers are little-endian.
 */
import type { RemoteInfo } from 'node:dgram';

export const SP = {
  CONNECT_TEST_REQ: 1, CONNECT_TEST_ACK: 2, DEFENCE_PORT: 3, RETRY_INTERNAL_CONNECT_REQ: 4, RETRY_INTERNAL_CONNECT_ACK: 5,
  CONNECT_RELAY_REQ: 6, CONNECT_RELAY_ACK: 7, RELAY_SET_UID_LIST_REQ: 8, RELAY_SET_UID_LIST_ACK: 9, RELAY_PRECONFIG: 10, RELAY: 11,
  CONNECT_CHECK_REQ: 12, CONNECT_CHECK_ACK: 13, HEART_BEAT_REQ: 14, HEART_BEAT_ACK: 15, END: 16,
} as const;
export const XPT_UDP_PACKET_PACK = 21;
/** CKTDNUDP_MTU_MAX */
export const RELAY_MTU_MAX = 508;
/** peers without traffic for 350 s are removed (KTDNUDP peer timeout) */
export const RELAY_PEER_TIMEOUT_MS = 350_000;

export interface RelayPolicy {
  /** U2: the unit is in a room on this server and its TCP connection comes from `ip` */
  canBind(unitUid: bigint, ip: string): boolean;
  /** U2: both units are members of the same room */
  sameRoom(a: bigint, b: bigint): boolean;
}

interface Peer { uid: bigint; ip: string; port: number; stamp: number; uids: bigint[]; last: number }

export type RelaySend = (buf: Buffer, port: number, ip: string) => void;

export class Relay {
  readonly peers = new Map<bigint, Peer>();
  /** counters for tests / diagnostics */
  readonly stats = { forwarded: 0, dropped: 0 };
  constructor(readonly policy: RelayPolicy, private readonly send: RelaySend, private readonly now: () => number = Date.now) {}

  private peer(uid: bigint): Peer | undefined {
    const p = this.peers.get(uid);
    if (!p) return undefined;
    if (this.now() - p.last > RELAY_PEER_TIMEOUT_MS) { this.peers.delete(uid); return undefined; }
    return p;
  }

  /** a bound peer whose address matches the datagram source (U2) */
  private boundPeer(uid: bigint, ip: string, port: number): Peer | undefined {
    const p = this.peer(uid);
    if (!p || p.ip !== ip || p.port !== port) return undefined;
    return p;
  }

  /** drop peers idle for more than 350 s */
  sweep() { const t = this.now(); for (const [uid, p] of this.peers) if (t - p.last > RELAY_PEER_TIMEOUT_MS) this.peers.delete(uid); }

  /** remove a unit's binding (it left its room / disconnected) */
  unbind(uid: bigint) { this.peers.delete(uid); }

  /** returns false when the ID is not a system packet (the caller handles XPT ids) */
  handle(msg: Buffer, rinfo: Pick<RemoteInfo, 'address' | 'port'>): boolean {
    const id = msg[0]!;
    if (id === 0 || id >= SP.END) return false;
    const ip = rinfo.address.replace(/^::ffff:/, ''), port = rinfo.port;
    const len = msg.length - 1;
    switch (id) {
      case SP.CONNECT_RELAY_REQ: {
        if (len < 16) return true;
        const uid = msg.readBigInt64LE(1), stamp = msg.readUInt32LE(9), ts = msg.readUInt32LE(13);
        if (!this.policy.canBind(uid, ip)) { this.stats.dropped++; return true; }
        let p = this.peer(uid);
        if (p) {
          p.ip = ip; p.port = port;
          if (stamp !== p.stamp) { p.uids = []; p.stamp = 0; }
        } else {
          p = { uid, ip, port, stamp: 0, uids: [], last: 0 };
          this.peers.set(uid, p);
        }
        p.last = this.now();
        this.reply(SP.CONNECT_RELAY_ACK, uid, p.stamp, ts, ip, port);
        if (len > 16 && p.stamp !== 0 && p.uids.length) this.forward(p, p.uids, msg.subarray(17));
        return true;
      }
      case SP.RELAY_SET_UID_LIST_REQ: {
        if (len < 17) return true;
        const n = msg[17]!;
        if (len < 17 + 8 * n) return true;
        const uid = msg.readBigInt64LE(1), stamp = msg.readUInt32LE(9), ts = msg.readUInt32LE(13);
        const p = this.boundPeer(uid, ip, port);
        if (!p) { this.stats.dropped++; return true; }
        p.last = this.now();
        p.stamp = stamp;
        p.uids = stamp === 0 ? [] : Array.from({ length: n }, (_, i) => msg.readBigInt64LE(18 + 8 * i));
        this.reply(SP.RELAY_SET_UID_LIST_ACK, uid, stamp, ts, ip, port);
        const inner = msg.subarray(18 + 8 * n);
        if (inner.length && p.uids.length) this.forward(p, p.uids, inner);
        return true;
      }
      case SP.RELAY_PRECONFIG: {
        if (len <= 8) return true;
        const p = this.boundPeer(msg.readBigInt64LE(1), ip, port);
        if (!p) { this.stats.dropped++; return true; }
        p.last = this.now();
        if (p.stamp !== 0 && p.uids.length) this.forward(p, p.uids, msg.subarray(9));
        return true;
      }
      case SP.RELAY: {
        if (len < 9) return true;
        const n = msg[9]!;
        if (n === 0 || len <= 9 + 8 * n) return true;
        const p = this.boundPeer(msg.readBigInt64LE(1), ip, port);
        if (!p) { this.stats.dropped++; return true; }
        p.last = this.now();
        const uids = Array.from({ length: n }, (_, i) => msg.readBigInt64LE(10 + 8 * i));
        this.forward(p, uids, msg.subarray(10 + 8 * n));
        return true;
      }
      default:
        // CONNECT_CHECK_ACK / HEART_BEAT_ACK (LAN-bug monitor, doc 10 §5): not in v1; other SP ids are ignored
        return true;
    }
  }

  private reply(id: number, uid: bigint, stamp: number, ts: number, ip: string, port: number) {
    const b = Buffer.alloc(17);
    b[0] = id;
    b.writeBigInt64LE(uid, 1);
    b.writeUInt32LE(stamp >>> 0, 9);
    b.writeUInt32LE(ts >>> 0, 13);
    this.send(b, port, ip);
  }

  /** CKTDNUDP::Relay with the U2 / U10 restrictions; the inner bytes are sent unchanged */
  private forward(from: Peer, uids: bigint[], inner: Buffer) {
    if (inner.length === 0 || inner.length > RELAY_MTU_MAX) { this.stats.dropped++; return; }
    if (inner[0] === XPT_UDP_PACKET_PACK && (inner.length < 9 || inner.readBigInt64LE(1) !== from.uid)) { this.stats.dropped++; return; }
    const data = Buffer.from(inner);
    for (const uid of uids) {
      const t = this.peer(uid);
      if (!t || !this.policy.sameRoom(from.uid, uid)) continue;
      t.last = this.now();
      this.send(data, t.port, t.ip);
      this.stats.forwarded++;
    }
  }
}
