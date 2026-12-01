import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { StoredGame } from '../lib/types';

vi.mock('../services/cloudSync', () => ({ syncAccount: () => ({ token: 't', gistId: 'abc123', login: 'me' }) }));
vi.mock('../services/gist', async (orig) => ({
  ...(await orig<typeof import('../services/gist')>()),
  gh: async () => [
    { version: 'v2', committed_at: new Date().toISOString() },
    { version: 'v1', committed_at: new Date(Date.now() - 3600_000).toISOString() },
  ],
}));

const now = Date.now();
const game = (extra: Partial<StoredGame> = {}): StoredGame =>
  ({ id: 'chesscom:1', source: 'chesscom', account: 'me', url: '', white: 'me', black: 'X', userColor: 'white', result: '0-1', userScore: 0, timeClass: 'blitz', rated: true, playedAt: now - 7200_000, sans: ['e4'], ...extra }) as StoredGame;
const month = new Date(now - 7200_000).toISOString().slice(0, 7);

describe('recovering game reviews the sync dropped', () => {
  it('puts back what an earlier version of the gist had, and only that', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    const { db } = await import('../db/db');
    const { recoverGameReviews, missingFrom } = await import('../services/recoverReviews');
    // v2: the computer's fresh download won; v1: the phone's review.
    const versions: Record<string, StoredGame[]> = { v2: [game()], v1: [game({ reviewedAt: now - 3600_000, takeaways: 'Saw Bc3 too late', workOn: ['Tactics'] })] };
    vi.stubGlobal('fetch', async (url: string) => {
      const m = /raw\/(v\d)\/(.+)$/.exec(url)!;
      const body = m[2] === 'chess-prep-sync.json' ? JSON.stringify({ app: 'chess-prep', format: 2, groups: { [`games.${month}`]: { enc: 'json', files: [`games.${month}.0.txt`] } } }) : JSON.stringify(versions[m[1]]);
      return new Response(body);
    });
    await db.games.put(game({ takeaways: '' }));
    expect(await recoverGameReviews()).toBe(1);
    const g = (await db.games.get('chesscom:1'))!;
    expect(g).toMatchObject({ reviewedAt: now - 3600_000, workOn: ['Tactics'] });
    expect(g.takeaways).toBe(''); // cleared here: left alone
    // Once per device.
    expect(await recoverGameReviews()).toBe(0);
    expect(missingFrom(game({ reviewedAt: 5 }), game({ reviewedAt: 3 }))).toEqual({});
    vi.unstubAllGlobals();
  });
});
