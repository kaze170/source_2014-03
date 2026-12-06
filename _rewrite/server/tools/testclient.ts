/**
 * bun run tools/testclient.ts [host] [channelPort] [id] [pw]
 * Runs the x2.exe login sequence (doc 09 §2–§6) against a running server and prints what came back.
 */
import { loginToCharacterList } from '../src/testkit/client';
import { makeMachineID } from '../src/util/strfilter';

const [host = '127.0.0.1', port = '9400', id = 'test', pw = 'test'] = process.argv.slice(2);
const mid = makeMachineID(crypto.getRandomValues(new Uint8Array(14)));
const t0 = performance.now();
try {
  const r = await loginToCharacterList(host, Number(port), id, pw, mid);
  console.log(`OK in ${(performance.now() - t0).toFixed(0)} ms — UserUID ${r.userUid}, OTP ${r.otp}`);
  const slots = r.characterList.m_mapServerGroupUnitSlot as Map<number, number>;
  const units = r.characterList.m_mapServerGroupUnitInfo as Map<number, any[]>;
  for (const [g, n] of slots) console.log(`server group ${g}: ${n} slots, ${(units.get(g) ?? []).length} units`);
  for (const u of [...units.values()].flat()) console.log(`  ${u.m_nUnitUID} ${u.m_wstrNickName} class ${u.m_cUnitClass} Lv ${u.m_ucLevel}`);
  console.log('events:', r.gs.log.map(e => e.name).join(' '));
  r.gs.close();
} catch (e: any) {
  console.error('FAILED:', e.message, e.ack ?? '');
  process.exit(1);
}
