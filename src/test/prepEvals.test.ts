import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { knownEval, requestEvals } from '../services/prepEvals';
import { cachedEval } from '../services/sharpness';

const A = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -';
const B = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -';
const C = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';
const DAY = 86400_000;

/** Until `f` holds (the lookups run in the background). */
async function until(f: () => boolean) {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
}

describe('what the engine cache says a position is worth', () => {
  const now = 1_000 * DAY;
  it('takes the best line, else the cloud’s one evaluation, else “the cloud has nothing” for a while', () => {
    expect(cachedEval(undefined, now)).toBeUndefined();
    const lines = [{ uci: 'e2e4', cp: 30 }, { uci: 'd2d4', cp: 20 }];
    expect(cachedEval({ key: A, fetchedAt: now - DAY, lines, depth: 30 }, now)).toEqual({ cp: 30, mate: undefined });
    expect(cachedEval({ key: A, fetchedAt: now - DAY, lines: [], depth: 0, top: { cp: -40 } }, now)).toEqual({ cp: -40 });
    expect(cachedEval({ key: A, fetchedAt: now - DAY, lines: [], depth: 0, top: null }, now)).toBeNull();
    // Kept before evaluations were: asked again. So is "nothing" after two weeks (the cloud learns).
    expect(cachedEval({ key: A, fetchedAt: now - DAY, lines: [], depth: 0 }, now)).toBeUndefined();
    expect(cachedEval({ key: A, fetchedAt: now - 15 * DAY, lines: [], depth: 0, top: null }, now)).toBeUndefined();
    expect(cachedEval({ key: A, fetchedAt: now - 15 * DAY, lines: [], depth: 0, top: { cp: 5 } }, now)).toEqual({ cp: 5 });
  });
});

describe('evaluations where your games leave your prep', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('are looked up once and kept on this device, then read back without asking Lichess', async () => {
    await db.engineCache.clear();
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const fen = new URL(url).searchParams.get('fen')!;
      asked.push(fen);
      // The cloud knows A with one line (too few for a sharpness check) and doesn't know B.
      if (fen.startsWith(A)) return new Response(JSON.stringify({ depth: 40, pvs: [{ moves: 'b8c6', cp: 25 }] }));
      return new Response('{}', { status: 404 });
    });
    requestEvals([A, B]);
    await until(() => knownEval(A) !== undefined && knownEval(B) !== undefined);
    expect(knownEval(A)).toEqual({ cp: 25, mate: undefined });
    expect(knownEval(B)).toBeNull();
    expect((await db.engineCache.get(A))?.top).toEqual({ cp: 25, mate: undefined });
    expect((await db.engineCache.get(B))?.top).toBeNull();

    // Kept from before (another page load): read at once, no request.
    await db.engineCache.put({ key: C, fetchedAt: Date.now(), lines: [], depth: 0, top: { cp: 12 } });
    const before = asked.length;
    requestEvals([C]);
    await until(() => knownEval(C) !== undefined);
    expect(knownEval(C)).toEqual({ cp: 12 });
    expect(asked.length).toBe(before);
  });
});
