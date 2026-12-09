import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { addLine, createRepertoire, setShare } from '../db/repertoire';
import { RepGraph } from '../lib/graph';
import { edgesForLine, movesFromLines } from '../lib/lines';
import { computeCoverage, myShareOf, myShares } from '../lib/coverage';
import { GameStatsIndex } from '../lib/mygames';
import { fillFromGames } from '../lib/fillFromGames';
import type { PositionStats, StoredGame } from '../lib/types';

const k = (line: string) => edgesForLine(line.split(' '))!.at(-1)!.toKey;
const st = (moves: [string, number][]): PositionStats => ({
  total: moves.reduce((a, [, n]) => a + n, 0),
  white: 0,
  draws: 0,
  black: 0,
  moves: moves.map(([san, n]) => ({ san, uci: '', white: n, draws: 0, black: 0 })),
});

describe('how often you play each of your moves', () => {
  it('splits evenly unless you say, the rest going to the others', () => {
    expect(myShares([{}])).toEqual([1]);
    expect(myShares([{}, {}])).toEqual([0.5, 0.5]);
    expect(myShares([{}, { share: 0.1 }])).toEqual([0.9, 0.1]);
    const three = myShares([{}, {}, { share: 0.2 }]);
    expect(three[0]).toBeCloseTo(0.4);
    expect(three[2]).toBeCloseTo(0.2);
    // Every move with a share, or shares leaving nothing for the rest: in proportion.
    expect(myShares([{ share: 0.1 }, { share: 0.1 }])).toEqual([0.5, 0.5]);
    const over = myShares([{ share: 0.5 }, { share: 0.5 }, {}]);
    expect(over.reduce((a, x) => a + x, 0)).toBeCloseTo(1);
    expect(over[2]).toBeCloseTo(1 / 3);
  });

  // White: 1.e4 (the Modern after 1...g6) and a surprise 1.d4, whose 1...Nf6 2.Nc3 g6 3.e4 transposes into it.
  const lines = ['e4 g6 d4 Nf6 Nc3', 'e4 e5 Nf3', 'd4 Nf6 Nc3 g6 e4', 'd4 Nf6 Nc3 d5 Bf4'];
  const stats: Record<string, PositionStats> = {
    [k('e4')]: st([['g6', 50], ['e5', 50]]),
    [k('e4 g6 d4')]: st([['Nf6', 100]]),
    [k('d4')]: st([['Nf6', 100]]),
    [k('d4 Nf6 Nc3')]: st([['g6', 20], ['d5', 80]]),
  };
  const modern = k('e4 g6 d4 Nf6 Nc3');

  it('counts a surprise weapon, and what it transposes into, as often as you play it', async () => {
    const even = await computeCoverage(new RepGraph('white', movesFromLines('w', 'white', lines)), async (key) => stats[key], { repId: 'w', threshold: 1 / 20, source: 'lichess', paramsLabel: 't' });
    expect(even.probs[k('d4')]).toBeCloseTo(0.5);
    expect(even.probs[modern]).toBeCloseTo(0.5 * 0.5 + 0.5 * 0.2);
    const moves = movesFromLines('w', 'white', lines).map((m) => (m.san === 'd4' && m.fromKey === new RepGraph('white', []).root ? { ...m, share: 0.1 } : m));
    const g = new RepGraph('white', moves);
    expect(myShareOf(g, g.root, 'e4')).toBeCloseTo(0.9);
    const weighted = await computeCoverage(g, async (key) => stats[key], { repId: 'w', threshold: 1 / 20, source: 'lichess', paramsLabel: 't' });
    expect(weighted.probs[k('d4')]).toBeCloseTo(0.1);
    expect(weighted.probs[k('e4')]).toBeCloseTo(0.9);
    expect(weighted.probs[modern]).toBeCloseTo(0.9 * 0.5 + 0.1 * 0.2);
    // Fully prepared either way.
    expect(weighted.coverage?.[g.root]).toBeCloseTo(1);
  });
});

describe('setting how often you play a move', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('sets it in every chapter that has the move, and clears it', async () => {
    const a = await createRepertoire('Jobava', 'white');
    const b = await createRepertoire('Jobava 2', 'white');
    await addLine(a.id, ['d4', 'd5', 'Nc3']);
    await addLine(b.id, ['d4', 'Nf6', 'Nc3']);
    const before = (await db.repertoires.get(a.id))!.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await setShare({ fromKey: new RepGraph('white', []).root, san: 'd4' }, 0.1);
    const d4s = (await db.moves.toArray()).filter((m) => m.san === 'd4');
    expect(d4s.map((m) => m.share)).toEqual([0.1, 0.1]);
    expect((await db.repertoires.get(a.id))!.updatedAt).toBeGreaterThan(before);
    await setShare({ fromKey: new RepGraph('white', []).root, san: 'd4' }, undefined);
    expect((await db.moves.toArray()).filter((m) => m.san === 'd4').every((m) => !('share' in m))).toBe(true);
  });
});

describe('filling a chapter that parts on the opponent’s first move', () => {
  let n = 0;
  const games = (moves: string, count: number): StoredGame[] =>
    Array.from({ length: count }, () => ({
      id: `j${n++}`, source: 'lichess', account: 'x', url: '', white: 'x', black: 'o', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: 1, sans: moves.split(' '),
    }));
  const his = new GameStatsIndex([...games('d4 d5 Nc3 Nf6 Bf4', 5), ...games('d4 Nf6 Nc3 d5 Bf4', 5), ...games('d4 e6 c4 Nf6', 5), ...games('d4 f5 g3', 4)], { color: 'white' });
  const chapter = new RepGraph('white', movesFromLines('j', 'white', ['d4 d5 Nc3', 'd4 Nf6 Nc3']));
  const opts = {
    startKey: k('d4'),
    color: 'white' as const,
    moves: { index: his, min: 1 },
    replies: { index: his, min: 3 },
    mineAt: (key: string) => chapter.childrenOf(key).filter((m) => m.mine),
    has: (from: string, san: string) => !!chapter.edge(from, san),
  };

  it('keeps to the replies the chapter is for there, and fills everything after them', () => {
    const all = fillFromGames(opts);
    expect(all.lines.map((l) => l.sans[0]).sort()).toEqual(['Nf6', 'd5', 'e6', 'f5']);
    const leaves = (from: string, to: string) => from === k('d4') && to !== k('d4 d5') && to !== k('d4 Nf6');
    const kept = fillFromGames({ ...opts, leaves });
    // (1...Nf6 2.Nc3 d5 is the 1...d5 line's position: it stops there.)
    expect(kept.lines.map((l) => l.sans.join(' ')).sort()).toEqual(['Nf6 Nc3 d5', 'd5 Nc3 Nf6 Bf4']);
    expect(kept.gaps).toEqual([]);
  });
});

describe('filling a chapter next to your other chapters', () => {
  let n = 0;
  const games = (moves: string, count: number): StoredGame[] =>
    Array.from({ length: count }, () => ({
      id: `o${n++}`, source: 'lichess', account: 'x', url: '', white: 'x', black: 'o', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: 1, sans: moves.split(' '),
    }));
  // The player: 1.d4 Nf6 2.Nc3 g6 3.e4 (into your Modern: 1.e4 g6 2.d4 Nf6 3.Nc3), and 1.d4 Nf6 2.Nc3 e6 3.e4 d5 4.e5 where your
  // French chapter has 4.Bg5 (1.e4 e6 2.Nc3 Nf6 3.d4 d5 is the same position).
  const his = new GameStatsIndex([...games('d4 Nf6 Nc3 g6 e4 d6 f4', 5), ...games('d4 Nf6 Nc3 e6 e4 d5 e5 Nfd7 f4', 5), ...games('d4 Nf6 Nc3 c5 d5 e6', 5)], { color: 'white' });
  const jobava = new RepGraph('white', movesFromLines('j', 'white', ['d4 Nf6 Nc3']));
  const french = new RepGraph('white', movesFromLines('f', 'white', ['e4 e6 Nc3 Nf6 d4 d5 Bg5']));
  const modern = new RepGraph('white', movesFromLines('m', 'white', ['e4 g6 d4 Nf6 Nc3 d6 Be3']));
  const others = [french, modern];
  const mineAt = (key: string) => [jobava, ...others].flatMap((g) => g.childrenOf(key).filter((m) => m.mine));
  const has = (from: string, san: string) => !!jobava.edge(from, san);
  const base = { startKey: k('d4 Nf6 Nc3'), color: 'white' as const, moves: { index: his, min: 1 }, replies: { index: his, min: 3 }, has };

  it('plays your move where another chapter has one, not the player’s', () => {
    const r = fillFromGames({ ...base, mineAt });
    const sans = r.lines.map((l) => l.sans.join(' '));
    expect(sans).toContain('e6 e4 d5 Bg5');
    expect(sans.some((l) => l.startsWith('e6 e4 d5 e5'))).toBe(false);
    // Your 4.Bg5 comes in to hold the line together, but it isn't new to you.
    expect(r.edges.some((e) => e.san === 'Bg5')).toBe(true);
  });

  it('stops where a line gets into another chapter’s lines', () => {
    const into = (key: string) => (modern.childrenOf(key).length ? 'Modern' : french.childrenOf(key).length ? 'French' : undefined);
    const r = fillFromGames({ ...base, mineAt, elsewhere: into });
    const lines = Object.fromEntries(r.lines.map((l) => [l.sans.join(' '), l.into]));
    // The player's 3.e4 is the Modern's position: the line ends there, nothing of the Modern's is added.
    expect(lines['g6 e4']).toBe('Modern');
    expect(r.edges.some((e) => e.san === 'Be3' || e.san === 'd6')).toBe(false);
    // 3...d5 gets to the French chapter's position: not added at all (it's that chapter's).
    expect(Object.keys(lines).some((l) => l.startsWith('e6 e4 d5'))).toBe(false);
    expect(lines['c5 d5 e6']).toBeUndefined();
    expect(Object.keys(lines)).toContain('c5 d5');
  });
});
