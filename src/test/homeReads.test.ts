/**
 * What Home reads, made cheaper (see db/live and the Home benchmark, scripts/bench-home.cjs): the same answers
 * as the reads they replace.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { liveQuery } from 'dexie';
import { anyRows, db } from '../db/db';
import { keepFor, sharedRead } from '../db/live';
import { addLine, createRepertoire } from '../db/repertoire';
import { loadDueCount, loadTrainCounts, loadTrainingData, trainCountsAt } from '../db/training';
import { buildOpeningIndex } from '../lib/openingNames';
import { playSan, START_KEY, startPos } from '../lib/chess';
import openings from '../data/openings.json';
import type { StoredGame } from '../lib/types';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const game = (id: string, playedAt: number, reviewedAt?: number): StoredGame => ({
  id,
  source: 'lichess',
  account: 'me',
  url: '',
  white: 'me',
  black: 'them',
  userColor: 'white',
  result: '1-0',
  timeClass: 'blitz',
  rated: true,
  playedAt,
  sans: ['e4', 'e5'],
  ...(reviewedAt !== undefined ? { reviewedAt } : {}),
});

describe('the games reviewed today', () => {
  it('are found by when they were marked reviewed, as reading every game found them', async () => {
    const today = new Date(2026, 11, 22).getTime();
    await db.games.bulkPut([game('a', today - 9 * 86_400_000, today + 3_600_000), game('b', today - 86_400_000, today - 1), game('c', today), game('d', today - 2 * 86_400_000, today)]);
    const byIndex = await db.games.where('reviewedAt').aboveOrEqual(today).count();
    const byScan = await db.games.filter((g) => (g.reviewedAt ?? 0) >= today).count();
    expect(byIndex).toBe(2);
    expect(byIndex).toBe(byScan);
  });
});

describe('whether a table has rows', () => {
  it('says 0 or 1 from one key', async () => {
    expect(await anyRows(db.games)).toBe(0);
    await db.games.bulkPut([game('a', 1), game('b', 2), game('c', 3)]);
    expect(await anyRows(db.games)).toBe(1);
  });

  it('follows the table in a live query', async () => {
    const seen: number[] = [];
    const sub = liveQuery(() => anyRows(db.games)).subscribe((n) => seen.push(n));
    await new Promise((r) => setTimeout(r, 50));
    await db.games.put(game('a', 1));
    await new Promise((r) => setTimeout(r, 50));
    await db.games.delete('a');
    await new Promise((r) => setTimeout(r, 50));
    sub.unsubscribe();
    // (What it said, as it changed: a live query can run again with nothing new.)
    expect(seen.filter((n, i) => i === 0 || n !== seen[i - 1])).toEqual([0, 1, 0]);
  });
});

describe('what is worked out from shared reads', () => {
  it('is kept while its inputs are the same objects', () => {
    let runs = 0;
    const f = keepFor((a: number[], b: number) => {
      runs++;
      return a.length + b;
    });
    const a = [1, 2];
    expect(f(a, 1)).toBe(3);
    expect(f(a, 1)).toBe(3);
    expect(runs).toBe(1);
    // Another array with the same numbers is another input.
    expect(f([1, 2], 1)).toBe(3);
    expect(runs).toBe(2);
    expect(f([1, 2], 2)).toBe(4);
    expect(runs).toBe(3);
  });
});

describe('a shared read', () => {
  const tick = () => new Promise((r) => setTimeout(r, 50));

  it('reads once for everyone, follows writes, and is dropped a while after the last one goes', async () => {
    let reads = 0;
    const shared = sharedRead(async () => {
      reads++;
      return db.games.count();
    }, 100);
    const a: (number | undefined)[] = [];
    const b: (number | undefined)[] = [];
    const offA = shared.subscribe(() => a.push(shared.get()));
    const offB = shared.subscribe(() => b.push(shared.get()));
    const changes = (xs: (number | undefined)[]) => xs.filter((n, i) => i === 0 || n !== xs[i - 1]);
    await tick();
    await db.games.put(game('a', 1));
    await tick();
    // One read for both, each time (a live query can run again with nothing new).
    expect(reads).toBe(a.length);
    expect(b).toEqual(a);
    expect(changes(a)).toEqual([0, 1]);
    offA();
    offB();
    // Kept a moment (the next page takes it up at once)…
    expect(shared.get()).toBe(1);
    await new Promise((r) => setTimeout(r, 200));
    // …then dropped: nothing kept, nothing read on a write.
    expect(shared.get()).toBeUndefined();
    const done = reads;
    await db.games.put(game('b', 2));
    await tick();
    expect(reads).toBe(done);
  });
});

describe('the train counts on screen', () => {
  it('are the counts the live queries had, from the same data', async () => {
    const rep = await createRepertoire('Sicilian', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']);
    const w = await createRepertoire('Italian', 'white');
    await addLine(w.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    const now = Date.now();
    await db.cards.where('color').equals('black').modify({ state: 2, due: now - 60_000 });
    const counts = trainCountsAt(await loadTrainingData(), now);
    expect(counts).toEqual(await loadTrainCounts(now));
    expect(counts.all.due).toBe(await loadDueCount(now));
    expect(counts.black).toEqual({ due: 3, fresh: 0 });
    expect(counts.white).toEqual({ due: 0, fresh: 3 });
  });
});

describe('the opening names', () => {
  it('name each position as replaying the lines with playSan does', () => {
    const entries = openings as unknown as [string, string, string][];
    const index = buildOpeningIndex(entries);
    const expected = new Map<string, string>();
    const eco = new Map<string, string>();
    for (const [name, sans, code] of entries) {
      let at: { pos: ReturnType<typeof startPos>; key: string } | undefined = { pos: startPos(), key: START_KEY };
      for (const san of sans.split(' ')) {
        const r: ReturnType<typeof playSan> = playSan(at.pos, san);
        at = r && { pos: r.pos, key: r.key };
        if (!at) break;
      }
      if (at && !expected.has(at.key)) {
        expected.set(at.key, name);
        if (code) eco.set(at.key, code);
      }
    }
    expect(index.size).toBeGreaterThan(3000);
    expect([...index]).toEqual([...expected]);
    expect([...index.eco]).toEqual([...eco]);
  });
});
