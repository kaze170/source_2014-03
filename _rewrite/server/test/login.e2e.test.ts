import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestServer } from './helpers';
import { loginToCharacterList, TestConn } from '../src/testkit/client';
import { EV } from '../src/proto/gen/events';
import { ERR } from '../src/proto/gen/errors';
import { makeMachineID } from '../src/util/strfilter';

const MID = makeMachineID(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]));
let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(() => srv?.cleanup());

describe('login → character list (doc 09)', () => {
  test('auto-created account reaches the empty character list', async () => {
    const r = await loginToCharacterList('127.0.0.1', srv.channelPort, 'tester1', 'pw1', MID);
    expect(r.userUid).toBeGreaterThan(0n);
    expect(r.otp.length).toBeGreaterThan(0);
    expect(r.verifyAck.m_kAccountInfo.m_wstrID).toBe('tester1');
    expect(r.characterList.m_iOK).toBe(0);
    expect(r.myUnits.m_iOK ?? 0).toBe(0);
    r.gs.close();
  });

  test('wrong password → ERR_GASH_03 (U5)', async () => {
    await expect(loginToCharacterList('127.0.0.1', srv.channelPort, 'tester1', 'nope', MID)).rejects.toMatchObject({ ack: { m_iOK: ERR.ERR_GASH_03 } });
  });

  test('wrong client version → ERR_CONNECT_00 (09 §5.2)', async () => {
    await expect(loginToCharacterList('127.0.0.1', srv.channelPort, 'tester2', 'pw', MID, 'cp949', 'V9.9')).rejects.toMatchObject({ ack: { m_iOK: ERR.ERR_CONNECT_00 } });
  });

  test('invalid machine ID → kicked', async () => {
    const r = await loginToCharacterList('127.0.0.1', srv.channelPort, 'tester3', 'pw', MID);
    r.gs.close();
    // a second login with a bad machine ID: verify passes at the GS, CHECK_MACHINE_ID kicks
    const g = await loginToCharacterList('127.0.0.1', srv.channelPort, 'tester3', 'pw', "bad'id").catch(e => e);
    expect(g).toBeInstanceOf(Error);
  });

  test('duplicate login kicks the first session', async () => {
    const a = await loginToCharacterList('127.0.0.1', srv.channelPort, 'dup', 'pw', MID);
    const b = await loginToCharacterList('127.0.0.1', srv.channelPort, 'dup', 'pw', MID).catch(e => e);
    await a.gs.waitClosed(3000).catch(() => {});
    expect(a.gs.closed).toBe(true);
    if (!(b instanceof Error)) b.gs.close();
  });

  test('state filter: CHARACTER_LIST before login → ERR_WRONG_STATE_00 ACK (REPEAT_FILTER)', async () => {
    const c = new TestConn(); await c.connect('127.0.0.1', srv.gsPort);
    c.send(EV.EGS_CHARACTER_LIST_REQ);
    expect((await c.wait(EV.EGS_CHARACTER_LIST_ACK)).body.m_iOK).toBe(ERR.ERR_WRONG_STATE_00);
    c.close();
  });
});
