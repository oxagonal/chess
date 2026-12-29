import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chessDays, dayKey } from '../lib/chessTime';
import type { Activity, StoredGame } from '../lib/types';
import { accountDelete, accountSignIn, endChessTime, saveChessTime } from '../services/account';
import { handleTime, type ChessPlan } from '../worker/account';
import { db } from '../db/db';
import { getSettings, updateSettings } from '../db/settings';
import { fakeServer } from './fixtures/accountServer';

let session = '';
vi.mock('../services/cloudSync', () => ({ accountSession: () => (session ? { session, id: 'sample_player' } : undefined), onSynced: () => () => {} }));

afterEach(() => vi.unstubAllGlobals());

const MIN = 60_000;
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

describe('chess time a day', () => {
  it('adds games at every speed as play and the rest as training, by local day', () => {
    const activity = [
      { id: 'a', third: 'tactics', what: 'puzzles', start: at(28, 9), ms: 30 * MIN },
      { id: 'b', third: 'games', what: 'review', start: at(28, 23), ms: 10 * MIN },
      { id: 'c', third: 'games', what: 'log', start: at(29, 9), ms: 90 * MIN, manual: true },
    ] as Activity[];
    const game = (timeClass: string, day: number, source = 'lichess') => ({ source, timeClass, playedAt: at(day, 12), sans: [] }) as unknown as StoredGame;
    // (No clocks: a typical length. Over-the-board games are logged by hand, so they aren't counted twice.)
    expect(chessDays(activity, [game('bullet', 28), game('rapid', 28), game('classical', 29, 'otb')])).toEqual({
      '2026-12-28': { play: 22, train: 40 },
      '2026-12-29': { play: 90, train: 0 },
    });
    expect(dayKey(at(3, 0))).toBe('2026-12-03');
  });
});

describe('chess time in the account', () => {
  const days = { '2026-12-28': { play: 22, train: 40 } };
  const read = (server: ReturnType<typeof fakeServer>, code: string) =>
    handleTime(new Request('https://tabiya.test/api/time', { headers: { authorization: `Bearer ${code}` } }), server.ns);

  it('is read with its code only, and only while shared', async () => {
    const server = fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    await expect(saveChessTime(session, days)).rejects.toMatchObject({ status: 404 });
    const { key } = await saveChessTime(session, days, undefined, true);
    expect(await (await read(server, `sample_player.${key}`)).json()).toMatchObject({ days, at: expect.any(Number) });
    // Not with another key, nor the device's session, nor for a name that never signed in; and the code isn't a session.
    for (const code of [`sample_player.${'x'.repeat(43)}`, session, `nobody_here.${key}`, 'nonsense']) expect((await read(server, code)).status).toBe(404);
    await expect(saveChessTime(`sample_player.${key}`, days)).rejects.toMatchObject({ status: 401 });
    // The key stays as the days change.
    expect((await saveChessTime(session, {})).key).toBe(key);
    await endChessTime(session);
    expect((await read(server, `sample_player.${key}`)).status).toBe(404);
    await expect(saveChessTime(session, days)).rejects.toMatchObject({ status: 404 });
    await accountDelete(session);
    expect((await read(server, `sample_player.${key}`)).status).toBe(404);
  });

  it('keeps the week’s hours as whoever changed them last set them', async () => {
    const server = fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    const plan: ChessPlan = { minutes: 420, at: 1000, slots: [{ id: 's1', day: 1, time: '18:30', minutes: 45, task: 'Puzzles' }] };
    const { key } = await saveChessTime(session, days, plan, true);
    const set = (code: string, body: unknown) =>
      handleTime(new Request('https://tabiya.test/api/time', { method: 'POST', headers: { authorization: `Bearer ${code}` }, body: JSON.stringify(body) }), server.ns);
    const code = `sample_player.${key}`;
    expect(await (await read(server, code)).json()).toMatchObject({ days, plan });
    // Only the hours can be changed, and only with the code.
    expect(await (await set(code, { minutes: 840, slots: [], days: {} })).json()).toMatchObject({ days, plan: { minutes: 840, slots: plan.slots } });
    expect((await set(`sample_player.${'x'.repeat(43)}`, { minutes: 1 })).status).toBe(404);
    for (const minutes of [-1, 1.5, 6001, '60', null, undefined]) expect((await set(code, { minutes })).status).toBe(400);
    // A device that hasn't heard yet is told, its set times kept; one that changed them later wins, even with its clock ahead.
    const later = await saveChessTime(session, days, { ...plan, slots: [] });
    expect(later.plan).toMatchObject({ minutes: 840, slots: [] });
    const own = await saveChessTime(session, days, { ...plan, minutes: 600, at: Date.now() + 1e9 });
    expect(own.plan!.minutes).toBe(600);
    expect(own.plan!.at).toBeLessThanOrEqual(Date.now());
    // One from before the plan was shared doesn't take it away.
    expect((await saveChessTime(session, days)).plan!.minutes).toBe(600);
  });

  it('takes the planner’s hours at the next sync, unless Plan’s were changed later', async () => {
    const server = fakeServer();
    ({ session } = await accountSignIn('lip_sampletokenone'));
    await db.kv.clear();
    const { publishChessTime, shareChessTime, chessTimeCode } = await import('../services/timeShare');
    const clock = vi.spyOn(Date, 'now');
    let t = 1_800_000_000_000;
    clock.mockImplementation(() => t);
    try {
      await shareChessTime();
      const code = chessTimeCode((await getSettings()).timeKey)!;
      const set = (minutes: number) =>
        handleTime(new Request('https://tabiya.test/api/time', { method: 'POST', headers: { authorization: `Bearer ${code}` }, body: JSON.stringify({ minutes }) }), server.ns);
      await publishChessTime();
      t += 60_000;
      await set(840);
      // Nothing new here: it asks again only after a while.
      await publishChessTime();
      expect((await getSettings()).weeklyMinutes).toBe(420);
      t += 11 * 60_000;
      await publishChessTime();
      expect((await getSettings()).weeklyMinutes).toBe(840);
      t += 60_000;
      await set(300);
      t += 60_000;
      await updateSettings({ weeklyMinutes: 700 });
      await publishChessTime();
      expect((await getSettings()).weeklyMinutes).toBe(700);
      expect(((await (await read(server, code)).json()) as { plan: ChessPlan }).plan.minutes).toBe(700);
    } finally {
      clock.mockRestore();
      session = '';
    }
  });

  it('refuses anything but minutes a day', async () => {
    fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    for (const bad of [{ today: { play: 1, train: 1 } }, { '2026-12-28': { play: -1, train: 0 } }, { '2026-12-28': { play: 1.5, train: 0 } }, { '2026-12-28': null }])
      await expect(saveChessTime(session, bad as never, undefined, true)).rejects.toMatchObject({ status: 400 });
  });
});
