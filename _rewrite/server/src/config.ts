/**
 * Server configuration (TOML). Layout follows doc 07 §4.3.1 (server registry) plus the
 * settings decided in 99 (U3, U4, U6, U11, D1, D3). Every key has a default; `config.toml`
 * only needs to override what differs. Out-of-range values are startup errors (U11).
 */
import { existsSync, readFileSync } from 'node:fs';
import type { Spi0KeyKind } from './net/security';

export interface GameServerCfg {
  serverUID: number;
  channelID: number;
  name: string;
  port: number;     // m_usMasterPort
  udpPort: number;  // m_usNCUDPPort
  maxUser: number;
  rollType: number;
  bonus?: { beginLv: number; endLv: number; perExp: number; perED: number };
}

export interface Config {
  server: {
    publicIP: string;      // KChannelInfo.m_wstrIP / KServerGroupInfo.m_kServerIP / SELECT_SERVER_SET_ACK.m_wstrIP
    bindIP: string;        // listen address
    serverGroupID: number;
    serverGroupName: string;
    dataDir: string;
    clientVersion: string; // EGS_CONNECT_REQ.m_wstrVersion must match exactly (09 §1)
    spi0Key: Spi0KeyKind;  // doc 02 §3: cp949 = original 2014 client (default)
    gameDataDir: string;   // tools/extract_gamedata.ts output; '' = <repo>/_rewrite/data/gamedata (06 §2.4)
  };
  channel: { port: number; authFailLimit: number };
  game: GameServerCfg[];
  tr: { port: number; timeoutSec: number; enforceClientPort: boolean };
  net: { heartbeatSec: number; gsAuthFailLimit: number; checkSequenceNum: boolean };
  /** startSpirit = GResurrectionStoneCnt.StartSpirit of gup_create_unit (0..SpiritTable MAX_SPIRIT) */
  gameplay: { unitSlotsDefault: number; createUnitPerDay: number; machineIDBlock: boolean; startSpirit: number };
  nickname: { codepage: string };
  pvp: { initial: { rating: number; kfactor: number } };
  billing: { initialCashPoint: number };
  compat: { skillExpireBug: boolean };
  checkkom: { http: { enabled: boolean; port: number } };
  account: { autoCreate: boolean };
}

export const DEFAULT_CONFIG: Config = {
  server: {
    publicIP: '127.0.0.1',
    bindIP: '0.0.0.0',
    serverGroupID: 0,
    serverGroupName: 'Elsword HK',
    dataDir: 'data',
    clientVersion: 'V4.0313.7',
    spi0Key: 'cp949',
    gameDataDir: '',
  },
  channel: { port: 9400, authFailLimit: 10 },
  game: [{ serverUID: 1, channelID: 1, name: '頻道 1', port: 9300, udpPort: 9310, maxUser: 500, rollType: 0 }],
  tr: { port: 9301, timeoutSec: 600, enforceClientPort: true },
  net: { heartbeatSec: 60, gsAuthFailLimit: 100, checkSequenceNum: true },
  gameplay: { unitSlotsDefault: 11, createUnitPerDay: 4, machineIDBlock: true, startSpirit: 4800 },
  nickname: { codepage: 'cp950' },
  pvp: { initial: { rating: 1000, kfactor: 200 } },
  billing: { initialCashPoint: 0 },
  compat: { skillExpireBug: false },
  checkkom: { http: { enabled: false, port: 80 } },
  account: { autoCreate: true },
};

function merge<T>(base: T, over: unknown): T {
  if (over === undefined || over === null) return base;
  if (Array.isArray(base)) return over as T;
  if (typeof base === 'object' && base !== null && typeof over === 'object') {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
      if (!(k in out)) throw new Error(`config: unknown key '${k}'`);
      out[k] = merge(out[k], v);
    }
    return out as T;
  }
  if (typeof base !== typeof over) throw new Error(`config: type mismatch (${typeof base} expected, got ${typeof over})`);
  return over as T;
}

export function validate(c: Config): void {
  const err = (m: string) => { throw new Error(`config: ${m}`); };
  const r = c.pvp.initial;
  // doc 13 §4.5: rating 0..3300, kfactor 0..500 and > 0
  if (!(Number.isInteger(r.rating) && r.rating >= 0 && r.rating <= 3300)) err('pvp.initial.rating must be an integer in 0..3300');
  if (!(r.kfactor > 0 && r.kfactor <= 500)) err('pvp.initial.kfactor must be in (0, 500]');
  if (!['cp949', 'utf8'].includes(c.server.spi0Key)) err('server.spi0Key must be cp949 or utf8');
  if (c.game.length !== 1) err('exactly one [[game]] entry is supported (99 U3)');
  if (c.tr.enforceClientPort && c.tr.port !== 9301) err('tr.port is hard-coded to 9301 in the client (tr.enforceClientPort = false only for tests)');
  if (c.tr.port <= 0 || c.tr.port > 65535) err('tr.port out of range');
  if (!(c.tr.timeoutSec > 0)) err('tr.timeoutSec must be > 0');
  if (!(Number.isInteger(c.gameplay.startSpirit) && c.gameplay.startSpirit >= 0)) err('gameplay.startSpirit must be an integer >= 0');
  if (!(Number.isInteger(c.gameplay.createUnitPerDay) && c.gameplay.createUnitPerDay >= 1)) err('gameplay.createUnitPerDay must be an integer >= 1');
  if (!['cp950', 'utf8'].includes(c.nickname.codepage)) err('nickname.codepage must be cp950 or utf8');
  if (c.gameplay.unitSlotsDefault < 1 || c.gameplay.unitSlotsDefault > 11) err('gameplay.unitSlotsDefault must be 1..11 (CHAR_SLOT_MAX)');
  for (const g of c.game) {
    if (g.port <= 0 || g.port > 65535 || g.udpPort < 0 || g.udpPort > 65535) err(`game ${g.serverUID}: bad port`);
    if (g.maxUser <= 0) err(`game ${g.serverUID}: maxUser must be > 0`);
  }
}

export function loadConfig(path = process.env.ELS_CONFIG ?? 'config.toml', override?: unknown): Config {
  let over: unknown = {};
  if (existsSync(path)) over = Bun.TOML.parse(readFileSync(path, 'utf8'));
  const c = merge(merge(structuredClone(DEFAULT_CONFIG), over), override);
  c.game = c.game.map(g => ({ ...DEFAULT_CONFIG.game[0]!, ...g }));
  validate(c);
  return c;
}
