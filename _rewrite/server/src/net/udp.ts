/**
 * GS NCUDP port (KLBSUdpEcho; doc 09 §5.4, doc 10 §1–§2): XPT_PORT_CHECK_REQ → XPT_PORT_CHECK_ACK, plus the
 * room relay (system packets 1–15, doc 10 §4.3 / §6; relay.ts) when a RelayPolicy is given.
 * Datagrams are raw little-endian structs prefixed by a 1-byte ID; no encryption.
 */
import { createSocket, type Socket } from 'node:dgram';
import { Relay, type RelayPolicy } from './relay';
import { logger } from '../util/log';

const log = logger('udp');
export const XPT_PORT_CHECK_REQ = 17;
export const XPT_PORT_CHECK_ACK = 18;
const PORT_CHECK_REQ_SIZE = 14; // i64 UserUID, u32 InternalIP, u16 InternalPort

export interface PortCheckInfo { userUid: bigint; ip: string; port: number; internalIP: string; internalPort: number }

export function ipToBytes(ip: string): number[] { return ip.split('.').map(x => Number(x) & 0xff).concat([0, 0, 0, 0]).slice(0, 4); }
export function bytesToIp(b: Uint8Array): string { return `${b[0]}.${b[1]}.${b[2]}.${b[3]}`; }

export interface NCUDP { sock: Socket; relay?: Relay }

export function startNCUDP(host: string, port: number, onPortCheck: (i: PortCheckInfo) => void, relayPolicy?: RelayPolicy): Promise<NCUDP> {
  const sock = createSocket({ type: 'udp4', reuseAddr: true });
  const relay = relayPolicy ? new Relay(relayPolicy, (b, p, a) => sock.send(b, p, a)) : undefined;
  const sweep = relay ? setInterval(() => relay.sweep(), 60_000) : undefined;
  sweep?.unref?.();
  sock.on('close', () => { if (sweep) clearInterval(sweep); });
  sock.on('message', (msg, rinfo) => {
    if (msg.length === 0 || msg.length > 2048) return; // RECV_BUFFER_SIZE
    try { if (relay?.handle(msg, rinfo)) return; } catch (e) { log.error('relay:', e); return; }
    if (msg[0] !== XPT_PORT_CHECK_REQ) return; // other XPT ids are peer-to-peer only
    if (msg.length - 1 !== PORT_CHECK_REQ_SIZE) return;
    const info: PortCheckInfo = {
      userUid: msg.readBigInt64LE(1),
      internalIP: bytesToIp(msg.subarray(9, 13)),
      internalPort: msg.readUInt16LE(13),
      ip: rinfo.address.replace(/^::ffff:/, ''),
      port: rinfo.port,
    };
    try { onPortCheck(info); } catch (e) { log.error('port check handler:', e); }
    // reply regardless of whether the actor exists (LBSUdpEcho.cpp L223)
    const ack = Buffer.alloc(1 + 8);
    ack[0] = XPT_PORT_CHECK_ACK;
    Buffer.from(ipToBytes(info.ip)).copy(ack, 1);
    ack.writeInt32LE(info.port, 5);
    sock.send(ack, rinfo.port, rinfo.address);
  });
  return new Promise((res, rej) => {
    sock.once('error', rej);
    sock.bind(port, host, () => { sock.off('error', rej); log.info(`NCUDP listening on ${host}:${port}${relay ? ' (with relay)' : ''}`); res({ sock, relay }); });
  });
}
