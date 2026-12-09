import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { addLine, createRepertoire, setShare } from '../db/repertoire';
import { RepGraph } from '../lib/graph';
import { edgesForLine, movesFromLines } from '../lib/lines';
import { computeCoverage, myShareOf, myShares } from '../lib/coverage';
import type { PositionStats } from '../lib/types';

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
