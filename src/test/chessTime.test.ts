import { afterEach, describe, expect, it, vi } from 'vitest';
import { chessDays, dayKey } from '../lib/chessTime';
import type { Activity, StoredGame } from '../lib/types';
import { accountDelete, accountSignIn, endChessTime, saveChessTime } from '../services/account';
import { handleTime } from '../worker/account';
import { fakeServer } from './fixtures/accountServer';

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
    const { key } = await saveChessTime(session, days, true);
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

  it('refuses anything but minutes a day', async () => {
    fakeServer();
    const { session } = await accountSignIn('lip_sampletokenone');
    for (const bad of [{ today: { play: 1, train: 1 } }, { '2026-12-28': { play: -1, train: 0 } }, { '2026-12-28': { play: 1.5, train: 0 } }, { '2026-12-28': null }])
      await expect(saveChessTime(session, bad as never, true)).rejects.toMatchObject({ status: 400 });
  });
});
