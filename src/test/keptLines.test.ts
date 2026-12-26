import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, openDb } from '../db/db';
import { addKept, fromKept, KEPT_PLIES, meetsDepth, pickKept, toKept, type KeptSet } from '../lib/keptLines';
import { SYNC_TABLES } from '../lib/syncMerge';
import { posFromFen, playUci } from '../lib/chess';
import { exportBackup, wipeEverything } from '../services/backup';
import { analyseOnce, analysePosition, engineLinesFor, keptAnalysis, type AnalysisStatus, type EngineLine } from '../services/engine';
import { forgetKept, keepLines, keptFor, keptNow, leaveKept, saveKept, takeLeft, trimKept } from '../services/keptLines';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const FIRST = ['e2e4', 'd2d4', 'g1f3', 'c2c4', 'b1c3'];
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const set = (depth: number, n: number, cloud = false): KeptSet => ({
  depth,
  ...(cloud ? { cloud: true as const } : {}),
  lines: FIRST.slice(0, n).map((m, i) => ({ cp: 30 - i, moves: m })),
});
const line = (first: string, depth: number, cp = 30): EngineLine => ({ eval: { cp, depth, source: 'local' }, moves: [first] });

/* A stand-in for Stockfish's worker: `deepen` plays the search on to a depth; told to stop, it says its lines once
 * more a depth further than it got, as Stockfish does. */
class FakeStockfish {
  static all: FakeStockfish[] = [];
  onmessage?: (e: { data: string }) => void;
  onerror?: unknown;
  sent: string[] = [];
  multi = 1;
  depth = 0;
  limit = 0;
  searching = false;
  key = '';
  constructor() {
    FakeStockfish.all.push(this);
  }
  terminate() {}
  say(data: string) {
    this.onmessage?.({ data });
  }
  postMessage(m: string) {
    this.sent.push(m);
    if (m === 'uci') setTimeout(() => this.say('uciok'));
    if (m === 'isready') setTimeout(() => this.say('readyok'));
    if (m.startsWith('setoption name MultiPV')) this.multi = Number(m.split(' ').at(-1));
    if (m.startsWith('position fen')) this.key = m.slice(13).split(' ').slice(0, 4).join(' ');
    if (m.startsWith('go')) {
      this.depth = 0;
      this.limit = Number(/depth (\d+)/.exec(m)?.[1] ?? 0);
      this.searching = true;
    }
    if (m === 'stop' && this.searching) setTimeout(() => (this.lines(this.depth + 1), this.done()));
  }
  lines(depth: number, only = this.multi) {
    const black = this.key.split(' ')[1] === 'b';
    const firsts = this.key === START ? FIRST : black ? ['e7e5', 'c7c5', 'e7e6', 'c7c6', 'd7d5'] : FIRST;
    for (let i = 0; i < only; i++) this.say(`info depth ${depth} seldepth 9 multipv ${i + 1} score cp ${depth * 2 - i} nodes 9 pv ${firsts[i]}`);
  }
  done() {
    this.searching = false;
    this.say('bestmove e2e4');
  }
  deepen(to: number) {
    while (this.searching && this.depth < to) {
      this.lines(++this.depth);
      if (this.depth === this.limit) this.done();
    }
  }
  static get now() {
    return FakeStockfish.all.at(-1)!;
  }
  /** Searches asked for since `from` messages. */
  static searches() {
    return FakeStockfish.all.flatMap((f) => f.sent).filter((m) => m.startsWith('go')).length;
  }
}

let cloud: { depth: number; pvs: { moves: string; cp?: number; mate?: number }[] } | undefined;
vi.stubGlobal('Worker', FakeStockfish);
vi.stubGlobal('fetch', async () => (cloud ? new Response(JSON.stringify(cloud)) : new Response('', { status: 404 })));
afterAll(() => vi.unstubAllGlobals());

/** The box on a position: everything it was told, and its last. */
function box(key: string, depth: number, lines: number) {
  const said: { lines: EngineLine[]; status: AnalysisStatus }[] = [];
  const stop = analysePosition(key, depth, lines, (l, s) => said.push({ lines: l, status: s }));
  return { said, stop, last: () => said.at(-1) };
}
/** Long enough for the engine to start and the device to answer. */
const settle = () => wait(30);

// Each test has a position of its own: the cloud's answers and the engine's results are remembered for the session.
let n = 0;
const keys = [...posFromFen(START)!.allDests()].flatMap(([from, tos]) =>
  [...tos].flatMap((to) => {
    const sq = (s: number) => 'abcdefgh'[s & 7] + ((s >> 3) + 1);
    const r = playUci(posFromFen(START)!, sq(from) + sq(to));
    return r ? [r.key] : [];
  }),
);
let KEY = '';

beforeEach(async () => {
  cloud = undefined;
  KEY = keys[n++ % keys.length];
  await forgetKept();
});

describe('kept lines: which to keep and which to show', () => {
  it('replaces only when deeper with as many lines, or as deep with more', () => {
    const a = [set(20, 3)];
    expect(addKept(a, set(20, 3))).toBe(a);
    expect(addKept(a, set(18, 3))).toBe(a);
    expect(addKept(a, set(20, 2))).toBe(a);
    expect(addKept(a, set(24, 3))).toEqual([set(24, 3)]);
    expect(addKept(a, set(20, 5))).toEqual([set(20, 5)]);
    // Deeper with fewer lines, and more lines less deep: both stay.
    expect(addKept(a, set(30, 1))).toEqual([set(30, 1), set(20, 3)]);
    expect(addKept([set(30, 1), set(20, 3)], set(32, 5))).toEqual([set(32, 5)]);
  });

  it('shows the deepest with enough lines, else the one with the most', () => {
    const sets = [set(30, 1), set(24, 3), set(16, 5)];
    expect(pickKept(sets, 1)).toEqual({ set: set(30, 1), enough: true });
    expect(pickKept(sets, 2)).toEqual({ set: set(24, 3), enough: true });
    expect(pickKept(sets, 5)).toEqual({ set: set(16, 5), enough: true });
    expect(pickKept([set(30, 1), set(24, 3)], 4)).toEqual({ set: set(24, 3), enough: false });
    expect(pickKept([], 1)).toBeUndefined();
  });

  it('knows when there is nothing left to search: never when unlimited', () => {
    expect(meetsDepth(18, 18)).toBe(true);
    expect(meetsDepth(32, 18)).toBe(true);
    expect(meetsDepth(17, 18)).toBe(false);
    expect(meetsDepth(90, 0)).toBe(false);
  });

  it('brings mates, evaluations and moves back exactly, at the depth of the shallowest line', () => {
    const moves = ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7'];
    const lines: EngineLine[] = [
      { eval: { mate: 4, depth: 30, source: 'local' }, moves },
      { eval: { mate: -2, depth: 30, source: 'local' }, moves: ['a7a8q'] },
      { eval: { cp: -145, depth: 29, source: 'local' }, moves: ['e1g1'] },
      { eval: { cp: 0, depth: 29, source: 'local' }, moves: ['h2h4'] },
    ];
    const kept = JSON.parse(JSON.stringify(toKept(lines))) as KeptSet;
    expect(kept.depth).toBe(29);
    expect(fromKept(kept)).toEqual(lines.map((l) => ({ ...l, eval: { ...l.eval, depth: 29 } })));
    expect(fromKept(kept, 2)).toHaveLength(2);
    expect(toKept([{ eval: { cp: 1, depth: 20, source: 'cloud' }, moves: Array(40).fill('e2e4') }])!.lines[0].moves.split(' ')).toHaveLength(KEPT_PLIES);
    expect(fromKept(toKept([{ eval: { cp: 1, depth: 20, source: 'cloud' }, moves: ['e2e4'] }])!)[0].eval.source).toBe('cloud');
  });

  it("doesn't keep lines caught halfway through an update (the same move twice), or none", () => {
    expect(toKept([line('e2e4', 21), line('e2e4', 20)])).toBeUndefined();
    expect(toKept([])).toBeUndefined();
  });
});

describe('kept lines: on this device', () => {
  it('are there after a reload, from depth 12 on', async () => {
    keepLines(KEY, set(32, 3));
    keepLines(START, set(11, 3));
    await saveKept();
    expect((await db.keptLines.toArray()).map((r) => [r.key, r.sets])).toEqual([[KEY, [set(32, 3)]]]);
    // (Shallow ones are still there for this visit.)
    expect(keptNow(START).sets).toEqual([set(11, 3)]);
  });

  it("join what another tab wrote, the deeper one staying", async () => {
    await db.keptLines.put({ key: KEY, at: 1, sets: [set(32, 3)] });
    keepLines(KEY, set(20, 3));
    keepLines(KEY, set(14, 5));
    await saveKept();
    expect((await db.keptLines.get(KEY))!.sets).toEqual([set(32, 3), set(14, 5)]);
    expect(await keptFor(KEY)).toEqual([set(32, 3), set(14, 5)]);
  });

  it('left by a page as it closed are written by the next one, never over deeper ones', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    await db.keptLines.put({ key: START, at: 1, sets: [set(32, 3)] });
    keepLines(KEY, set(23, 3));
    keepLines(START, set(14, 3));
    leaveKept();
    const left = new Map(store);
    // The page is gone before it writes anything; the next one starts with nothing in memory.
    await forgetKept();
    await db.keptLines.put({ key: START, at: 1, sets: [set(32, 3)] });
    for (const [k, v] of left) store.set(k, v);
    takeLeft();
    expect(store.size).toBe(0);
    expect(keptNow(KEY).sets).toEqual([set(23, 3)]);
    await saveKept();
    expect((await db.keptLines.get(KEY))!.sets).toEqual([set(23, 3)]);
    expect((await db.keptLines.get(START))!.sets).toEqual([set(32, 3)]);
    // Something else under its name is passed over.
    store.set('tabiya:keptLines', '{"a":');
    takeLeft();
    store.set('tabiya:keptLines', '[null,{"key":3}]');
    takeLeft();
  });

  it('drop the oldest past the cap', async () => {
    await db.keptLines.bulkPut(Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, at: 100 - i, sets: [set(20, 1)] })));
    await trimKept(10);
    expect((await db.keptLines.orderBy('at').primaryKeys()).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `k${i}`));
    await trimKept(10);
    expect(await db.keptLines.count()).toBe(10);
  });

  it('count as new for the cap when looked at again', async () => {
    await db.keptLines.put({ key: KEY, at: 1, sets: [set(20, 1)] });
    await keptFor(KEY);
    await saveKept();
    const row = (await db.keptLines.get(KEY))!;
    expect(row.at).toBeGreaterThan(1);
    expect(row.sets).toEqual([set(20, 1)]);
  });

  it('are neither synced nor in backups, and go with Delete all data', async () => {
    expect(SYNC_TABLES as readonly string[]).not.toContain('keptLines');
    keepLines(KEY, set(32, 3));
    await saveKept();
    expect(await exportBackup()).not.toContain('keptLines');
    await wipeEverything();
    expect(await db.keptLines.count()).toBe(0);
    expect(keptNow(KEY).sets).toEqual([]);
  });

  it('come as a new table: a database from before keeps everything it had', async () => {
    const name = 'before-kept-lines';
    const now = openDb(name);
    const stores = Object.fromEntries(now.tables.filter((t) => t.name !== 'keptLines').map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(',')]));
    now.close();
    const old = new Dexie(name);
    old.version(18).stores(stores);
    await old.table('repertoires').put({ id: 'r', name: 'Mine', color: 'white', modifiedAt: 5 });
    await old.table('engineCache').put({ key: 'k', fetchedAt: 1, lines: [], depth: 0 });
    // Another tab still open on the old version gives way, as it did for earlier versions.
    const next = openDb(name);
    await next.open();
    expect(next.verno).toBe(now.verno);
    expect(await next.repertoires.toArray()).toEqual([{ id: 'r', name: 'Mine', color: 'white', modifiedAt: 5 }]);
    expect(await next.engineCache.count()).toBe(1);
    await next.keptLines.put({ key: 'k', at: 1, sets: [] });
    expect(await next.keptLines.count()).toBe(1);
    old.close();
    next.close();
  });
});

describe('the Stockfish box: coming back to a position', () => {
  it('keeps a search dropped partway, and shows it at once at its real depth', async () => {
    const a = box(KEY, 0, 3);
    await settle();
    FakeStockfish.now.deepen(32);
    expect(a.last()!.status).toEqual({ depth: 32, done: false, source: 'local' });
    const lines = a.last()!.lines;
    a.stop();
    await settle(); // (Stockfish, told to stop, says "depth 33": it hadn't got there.)

    expect(keptAnalysis(KEY, 0, 3)).toEqual({ lines, status: { depth: 32, done: false, source: 'local', kept: { now: 0 } } });
    const b = box(KEY, 0, 3);
    expect(b.said).toHaveLength(1); // At once, before anything else.
    expect(b.last()!.lines).toEqual(lines);
    expect(engineLinesFor(KEY)).toEqual(lines); // the explorer's column too
    b.stop();
    await saveKept();
    expect((await db.keptLines.get(KEY))!.sets.map((s) => s.depth)).toEqual([32]);
  });

  it('unlimited searches again, its lines taking over only once deeper', async () => {
    keepLines(KEY, set(20, 2));
    const b = box(KEY, 0, 2);
    await settle();
    const before = engineLinesFor(KEY);
    FakeStockfish.now.deepen(20);
    expect(new Set(b.said.map((s) => s.status.depth))).toEqual(new Set([20]));
    expect(b.last()!.status.kept).toEqual({ now: 20 });
    expect(b.last()!.lines).toEqual(fromKept(set(20, 2)));
    expect(engineLinesFor(KEY)).toBe(before);
    FakeStockfish.now.deepen(21);
    expect(b.last()!.status).toEqual({ depth: 21, done: false, source: 'local' });
    expect(b.last()!.lines.map((l) => l.eval.depth)).toEqual([21, 21]);
    b.stop();
    expect(keptNow(KEY).sets.map((s) => s.depth)).toEqual([21]);
  });

  it("left before it got as deep as last time, the deeper lines stay", async () => {
    keepLines(KEY, set(32, 3));
    const b = box(KEY, 0, 3);
    await settle();
    FakeStockfish.now.deepen(15);
    b.stop();
    expect(keptNow(KEY).sets).toEqual([set(32, 3)]);
    await saveKept();
    expect((await db.keptLines.get(KEY))!.sets).toEqual([set(32, 3)]);
  });

  it("doesn't search again when what's kept is as deep as the setting", async () => {
    keepLines(KEY, set(18, 5));
    const before = FakeStockfish.searches();
    const b = box(KEY, 18, 3);
    expect(b.said).toEqual([{ lines: fromKept(set(18, 5), 3), status: { depth: 18, done: true, source: 'local' } }]);
    await settle();
    expect(FakeStockfish.searches()).toBe(before);
    expect(b.said).toHaveLength(1);
    b.stop();
  });

  it('after a reload: read from this device, never a shallower depth first, and the search let go', async () => {
    await db.keptLines.put({ key: KEY, at: Date.now(), sets: [set(24, 3)] });
    const b = box(KEY, 18, 3);
    await settle();
    expect(b.said).toEqual([{ lines: fromKept(set(24, 3)), status: { depth: 24, done: true, source: 'local' } }]);
    await settle();
    expect(FakeStockfish.now.searching).toBe(false);
    b.stop();
    await saveKept();
    expect((await db.keptLines.get(KEY))!.sets).toEqual([set(24, 3)]);
  });

  it('with a deeper setting, the search goes on past what was kept', async () => {
    keepLines(KEY, set(15, 2));
    const b = box(KEY, 18, 2);
    await settle();
    FakeStockfish.now.deepen(18);
    await settle();
    expect(b.last()!.status).toEqual({ depth: 18, done: true, source: 'local' });
    expect(Math.min(...b.said.map((s) => s.status.depth))).toBe(15);
    b.stop();
    // And again: nothing to search.
    expect(box(KEY, 18, 2).last()!.status.done).toBe(true);
  });

  it('with more lines asked for, the kept ones fill in until the search has them all', async () => {
    keepLines(KEY, set(30, 2));
    const b = box(KEY, 18, 4);
    expect(b.last()!.lines).toHaveLength(2);
    await settle();
    FakeStockfish.now.deepen(11);
    expect(b.last()!.lines).toHaveLength(2);
    FakeStockfish.now.deepen(18);
    await settle();
    expect(b.last()!.status).toEqual({ depth: 18, done: true, source: 'local' });
    expect(b.last()!.lines).toHaveLength(4);
    b.stop();
    // Both are kept: two lines show the deep ones, four the others, neither searched again.
    expect(box(KEY, 18, 2).last()!.status).toMatchObject({ depth: 30, done: true });
    expect(box(KEY, 18, 4).last()!.status).toMatchObject({ depth: 18, done: true });
  });

  it("the cloud's lines follow the same rule, and are kept", async () => {
    cloud = { depth: 40, pvs: [{ moves: KEY.includes(' b ') ? 'e7e5 g1f3' : 'e2e4 e7e5', cp: 21 }] };
    const b = box(KEY, 0, 1);
    await settle();
    expect(b.last()!.status).toMatchObject({ depth: 40, done: false, source: 'cloud' });
    FakeStockfish.now.deepen(18);
    expect(b.last()!.status).toMatchObject({ depth: 40, source: 'cloud' });
    b.stop();
    // As deep as the setting: nothing to search, now or when the cloud first says so.
    expect(box(KEY, 18, 1).said).toEqual([{ lines: b.last()!.lines, status: { depth: 40, done: true, source: 'cloud' } }]);
    // A deeper kept one isn't replaced by it.
    keepLines(KEY, set(45, 1));
    const c = box(KEY, 0, 1);
    await settle();
    expect(c.said.every((s) => s.status.depth === 45)).toBe(true);
    c.stop();
    const other = keys[n++ % keys.length];
    const d = box(other, 18, 1);
    await settle();
    expect(d.last()!.status).toEqual({ depth: 40, done: true, source: 'cloud' });
    expect(FakeStockfish.now.searching).toBe(false);
    d.stop();
  });

  it('fewer legal moves than lines asked for: all of them is enough', () => {
    const only = 'k7/7R/8/8/8/8/8/K7 b - -'; // one move, Kb8
    keepLines(only, { depth: 20, lines: [{ cp: 500, moves: 'a8b8' }] });
    const b = box(only, 18, 3);
    expect(b.last()!.status).toEqual({ depth: 20, done: true, source: 'local' });
    b.stop();
  });

  it('a move being judged never uses a kept result', async () => {
    keepLines(KEY, set(40, 3));
    const before = FakeStockfish.searches();
    const p = analyseOnce(KEY, 14, 2);
    await settle();
    expect(FakeStockfish.searches()).toBe(before + 1);
    FakeStockfish.now.deepen(14);
    const got = await p;
    expect(got.map((l) => l.eval.depth)).toEqual([14, 14]);
    // Nor does the box keep what was judged.
    expect(keptNow(KEY).sets).toEqual([set(40, 3)]);
  });
});
