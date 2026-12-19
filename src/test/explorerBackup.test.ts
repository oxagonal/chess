import { afterEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

// Our own export of Lichess's games: one answer for any position, marked as ours.
const own = vi.fn(async () => ({ total: 7, white: 3, draws: 1, black: 3, moves: [], sample: { month: '2026-11', every: 1 } }));
vi.mock('../services/lichessIndex', () => ({ lichessIndexStats: own }));
let token: string | undefined = 'tok';
vi.mock('../db/settings', async (orig) => ({ ...(await orig<typeof import('../db/settings')>()), getSettings: async () => ({ lichessToken: token }) }));

const { fetchExplorer, explorerWaitLeft } = await import('../services/explorer');
const P = { db: 'lichess' as const, speeds: ['blitz'], ratings: [1800] };
const KEY = (n: number) => `rnbqkbnr/pppppppp/8/8/${n}P${7 - n}/8/PPPPPPPP/RNBQKBNR b KQkq -`.replace('/0P7/', '/P7/');
const answer = { white: 50, draws: 10, black: 40, moves: [{ uci: 'e7e5', san: 'e5', white: 50, draws: 10, black: 40 }] };

afterEach(() => {
  vi.unstubAllGlobals();
  own.mockClear();
});

describe('Lichess first, our export only when Lichess can’t answer', () => {
  it('Lichess answers: its counts, and our export isn’t asked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 })));
    const d = await fetchExplorer(P, KEY(4));
    expect(d.total).toBe(100);
    expect(d.sample).toBeUndefined();
    expect(own).not.toHaveBeenCalled();
  });
  it('no Lichess login: our export', async () => {
    token = undefined;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const d = await fetchExplorer(P, KEY(3));
    expect(d.sample?.month).toBe('2026-11');
    expect(fetch).not.toHaveBeenCalled();
    token = 'tok';
  });
  it('a 429: our export at once (not after the minute), and so while the wait lasts', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const t0 = Date.now();
    const d = await fetchExplorer(P, KEY(2));
    expect(d.sample).toBeDefined();
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(explorerWaitLeft()).toBeGreaterThan(50_000);
    // While Lichess makes us wait, a new position isn't even asked of Lichess.
    const calls = fetch.mock.calls.length;
    expect((await fetchExplorer(P, KEY(1))).sample).toBeDefined();
    expect(fetch.mock.calls.length).toBe(calls);
  }, 20_000);
});
