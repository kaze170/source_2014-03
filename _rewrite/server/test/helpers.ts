import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAll } from '../src/main';
import { setLogLevel } from '../src/util/log';
import { setStrictEncode } from '../src/proto/codec';

let nextPort = 21000 + Math.floor(Math.random() * 20000);

export async function startTestServer(over: Record<string, any> = {}) {
  setLogLevel((process.env.LOG_LEVEL as any) ?? 'error');
  setStrictEncode(true); // misspelled packet field names throw in tests
  const dir = mkdtempSync(join(tmpdir(), 'els-'));
  const base = nextPort; nextPort += 4;
  const app = await startAll('/nonexistent.toml', {
    server: { dataDir: dir, bindIP: '127.0.0.1', publicIP: '127.0.0.1', ...(over.server ?? {}) },
    channel: { port: base, ...(over.channel ?? {}) },
    game: [{ serverUID: 1, channelID: 1, name: 'test', port: base + 1, udpPort: base + 2, maxUser: 10, rollType: 0, ...((over.game ?? [])[0] ?? {}) }],
    // TCP relay on its own port; the original's client-port rule needs 9301 (99 U2), so it is off in tests
    tr: { port: base + 3, enforceClientPort: false, ...(over.tr ?? {}) },
    ...Object.fromEntries(Object.entries(over).filter(([k]) => !['server', 'channel', 'game', 'tr'].includes(k))),
  });
  return { ...app, channelPort: base, gsPort: base + 1, udpPort: base + 2, trPort: base + 3, cleanup() { app.stop(); rmSync(dir, { recursive: true, force: true }); } };
}
