import { afterEach, describe, expect, it } from 'vitest';
import { START_KEY } from '../lib/chess';
import { GameStatsIndex } from '../lib/mygames';
import { clearGrowingIndexes, growingIndex, GrowingIndex, KEEP_INDEXES } from '../lib/growingIndex';
import type { StoredGame } from '../lib/types';

const LINES = ['e4 e5 Nf3 Nc6', 'e4 c5 Nf3 d6', 'd4 d5 c4 e6', 'e4 c5 c3 d5', 'Nf3 d5 g3 Nf6'];
function games(n: number, from = 0): StoredGame[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `g${from + i}`,
    source: 'lichess',
    account: 'x',
    url: '',
    white: 'a',
    black: 'b',
    userColor: (from + i) % 2 ? 'white' : 'black',
    result: (['1-0', '0-1', '1/2-1/2'] as const)[(from + i) % 3],
    timeClass: 'blitz',
    rated: true,
    playedAt: 1_700_000_000_000 + (from + i) * 1000,
    sans: LINES[(from + i) % LINES.length].split(' '),
  }));
}

/** Waits until the index has counted everything it was given (a result other than `before`). */
function settled(g: GrowingIndex, before?: GrowingIndex['state']['ready']): Promise<NonNullable<GrowingIndex['state']['ready']>> {
  return new Promise((resolve) => {
    const check = () => {
      if (g.state.ready && g.state.ready !== before && !g.state.counting) {
        stop();
        resolve(g.state.ready);
      }
    };
    const stop = g.subscribe(check);
    check();
  });
}

afterEach(clearGrowingIndexes);

describe('growing index (a scouted player\'s games, counted once)', () => {
  it('counts what a plain index counts, showing progress for a big batch', async () => {
    const all = games(1500);
    const g = new GrowingIndex('white');
    const seen: number[] = [];
    g.subscribe(() => g.state.counting && seen.push(g.state.counting.done));
    g.feed(all);
    const ready = await settled(g);
    expect(ready.games).toBe(1500);
    expect(ready.index.get(START_KEY)).toEqual(new GameStatsIndex(all, { color: 'white' }).get(START_KEY));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.at(-1)).toBe(1500);
  });

  it('the same games again change nothing; new ones are counted in on top', async () => {
    const g = new GrowingIndex('black');
    g.feed(games(300));
    const first = await settled(g);
    g.feed(games(300));
    expect(g.state.ready).toBe(first);
    g.feed(games(320));
    const more = await settled(g, first);
    expect(more.index).toBe(first.index);
    expect(more.games).toBe(320);
    expect(more.index.get(START_KEY)).toEqual(new GameStatsIndex(games(320), { color: 'black' }).get(START_KEY));
  });

  it('starts over when games go (a narrower period)', async () => {
    const g = new GrowingIndex('white');
    g.feed(games(300));
    const first = await settled(g);
    g.feed(games(200));
    expect(g.state.ready).toBeUndefined();
    const again = await settled(g, first);
    expect(again.index).not.toBe(first.index);
    expect(again.index.get(START_KEY)).toEqual(new GameStatsIndex(games(200), { color: 'white' }).get(START_KEY));
  });

  it('starting over mid-count leaves no games from the old count', async () => {
    const g = new GrowingIndex('white');
    g.feed(games(2000));
    g.feed(games(100, 5000));
    const ready = await settled(g);
    expect(ready.games).toBe(100);
    expect(ready.index.get(START_KEY)).toEqual(new GameStatsIndex(games(100, 5000), { color: 'white' }).get(START_KEY));
  });

  it('counts the games from their other accounts apart, and starts over when those change', async () => {
    const all = games(300).map((g, i) => (i % 3 ? g : { ...g, account: 'speed' }));
    const alts = { key: 'lichess:speed', isAlt: (g: StoredGame) => g.account === 'speed' };
    const g = new GrowingIndex('white');
    g.feed(all, alts);
    const first = await settled(g);
    const at = first.index.get(START_KEY)!;
    const white = all.filter((x) => x.userColor === 'white');
    expect(at.total).toBe(white.length);
    expect(at.alt).toBe(white.filter((x) => x.account === 'speed').length);
    const e4 = at.moves.find((m) => m.san === 'e4')!;
    expect(e4.alt).toBe(white.filter((x) => x.account === 'speed' && x.sans[0] === 'e4').length);
    // Without other accounts: counted again, with none apart.
    g.feed(all);
    const again = await settled(g, first);
    expect(again.index.get(START_KEY)!.alt).toBeUndefined();
  });

  it('is shared by key, and keeps the ones in use when it drops the oldest', () => {
    const a = growingIndex('p1|all|white', 'white');
    expect(growingIndex('p1|all|white', 'white')).toBe(a);
    const unsubscribe = a.subscribe(() => undefined);
    for (let i = 0; i < KEEP_INDEXES + 2; i++) growingIndex(`other${i}`, 'white');
    expect(growingIndex('p1|all|white', 'white')).toBe(a);
    unsubscribe();
    const b = growingIndex('p2|all|white', 'white');
    for (let i = 0; i < KEEP_INDEXES + 2; i++) growingIndex(`more${i}`, 'white');
    expect(growingIndex('p2|all|white', 'white')).not.toBe(b);
  });
});
