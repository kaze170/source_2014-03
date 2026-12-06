/**
 * Single Bun process: Channel + one GS (+ in-process Login) (99 U3).
 *   bun run src/main.ts            (reads ./config.toml or $ELS_CONFIG; all keys have defaults)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config';
import { AccountDB } from './db/account';
import { GameDB } from './db/game';
import { ChannelServer } from './channel/channel';
import { GameServer } from './game/gameserver';
import { LoginUserList } from './login/userlist';
import { desBackend } from './net/des';
import { logger } from './util/log';

const log = logger('main');

export async function startAll(cfgPath?: string, override?: unknown) {
  const cfg = loadConfig(cfgPath, override);
  mkdirSync(cfg.server.dataDir, { recursive: true });
  const accounts = new AccountDB(join(cfg.server.dataDir, 'account.db'));
  const game = new GameDB(join(cfg.server.dataDir, 'game.db'));
  const login = new LoginUserList();
  const gs = new GameServer(cfg, cfg.game[0]!, accounts, game, login);
  const ch = new ChannelServer(cfg, accounts, {
    channels: () => [{ cfg: gs.gcfg, currentUser: gs.currentUser, partyCount: 0, playGamePartyCount: 0 }],
  });
  await gs.start();
  await ch.start();
  log.info(`ready — publicIP ${cfg.server.publicIP}, client version ${cfg.server.clientVersion}, SPI0 key ${cfg.server.spi0Key}, DES ${desBackend()}`);
  return {
    cfg, accounts, game, login, gs, ch,
    stop() { ch.stop(); gs.stop(); accounts.close(); game.close(); },
  };
}

if (import.meta.main) {
  const app = await startAll();
  const bye = () => { log.info('shutting down'); app.stop(); process.exit(0); };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}
