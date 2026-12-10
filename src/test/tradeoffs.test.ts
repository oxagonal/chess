import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { edgesForLine, movesFromLines } from '../lib/lines';
import { endsBelowBar, lossOf, moveScore, recallRate, scoreFor, shrink, weighFrom, yourCommonEnds, yourCommonMoves } from '../lib/tradeoffs';
import type { PositionStats } from '../lib/types';

const k = (line: string) => edgesForLine(line.split(' '))!.at(-1)!.toKey;
/** A position's games: each move with its White wins, draws, Black wins. */
const st = (moves: [string, number, number, number][]): PositionStats => {
  const sum = (i: 1 | 2 | 3) => moves.reduce((a, m) => a + m[i], 0);
  return { total: sum(1) + sum(2) + sum(3), white: sum(1), draws: sum(2), black: sum(3), moves: moves.map(([san, white, draws, black]) => ({ san, uci: '', white, draws, black })) };
};

describe('a score at your level', () => {
  it('is wins plus half the draws, for your side', () => {
    expect(scoreFor({ white: 6, draws: 2, black: 2 }, 'white')).toBeCloseTo(0.7);
    expect(scoreFor({ white: 6, draws: 2, black: 2 }, 'black')).toBeCloseTo(0.3);
    expect(scoreFor({ white: 0, draws: 0, black: 0 }, 'white')).toBeUndefined();
  });

  it('pulls a score from few games toward the one around it', () => {
    // Four wins out of four tells little; four hundred out of four hundred, a lot.
    expect(shrink(1, 4, 0.5)).toBeLessThan(0.6);
    expect(shrink(1, 400, 0.5)).toBeGreaterThan(0.95);
    expect(shrink(undefined, 0, 0.42)).toBe(0.42);
    const here = st([
      ['e5', 30, 10, 20],
      ['Na6', 3, 0, 0],
    ]);
    expect(moveScore(here, 'Na6', 'white')!).toBeLessThan(0.7);
    expect(moveScore(here, 'Kf7', 'white')).toBeUndefined();
  });
});

describe('weighing a move through your lines', () => {
  // White: 1.e4, answering 1...e5 with 2.Nf3 and 1...c5 with 2.c3.
  const graph = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3', 'e4 c5 c3']));
  const stats: Record<string, PositionStats> = {
    [k('e4')]: st([
      ['e5', 30, 10, 20],
      ['c5', 10, 10, 20],
    ]),
    [k('e4 e5 Nf3')]: st([['Nc6', 30, 10, 10]]),
    [k('e4 c5 c3')]: st([['d5', 20, 10, 10]]),
  };
  const lookup = async (key: string) => stats[key];

  it('follows your answers, and counts what there is to know', async () => {
    const w = await weighFrom(graph, k('e4'), lookup, { color: 'white', reach: 1, threshold: 1 / 100, prior: 0.5 });
    // Your answers score better than the database's average after 1.e4 (50%).
    expect(w.score).toBeGreaterThan(0.6);
    expect(w.score).toBeLessThan(0.7);
    expect(w.know).toBe(2);
    expect(w.replies).toBe(2);
    // Their next moves (2...Nc6, 2...d5) still need an answer.
    expect(w.open).toBe(2);
  });

  it("leaves what's rarer than your goal to the database", async () => {
    // 1...c5 comes up in 40% of games: rarer than a 1-in-2 goal, so its line isn't followed.
    const w = await weighFrom(graph, k('e4'), lookup, { color: 'white', reach: 1, threshold: 0.5, prior: 0.5 });
    expect(w.know).toBe(1);
    expect(w.replies).toBe(1);
    const deep = await weighFrom(graph, k('e4'), lookup, { color: 'white', reach: 1, threshold: 1 / 100, prior: 0.5 });
    expect(w.score).not.toBeCloseTo(deep.score, 3);
  });

  it('counts what you have learned', async () => {
    const w = await weighFrom(graph, k('e4'), lookup, { color: 'white', reach: 1, threshold: 1 / 100, prior: 0.5, isLearned: (m) => m.san === 'Nf3' });
    expect(w.learned).toBe(1);
  });

  it('falls back on the result so far where nothing is known', async () => {
    const w = await weighFrom(graph, k('e4'), async () => undefined, { color: 'white', reach: 1, threshold: 1 / 100, prior: 0.55 });
    expect(w.score).toBeCloseTo(0.55);
  });
});

describe('evaluation given up', () => {
  it("compares a move with the engine's best, after its allowance", () => {
    const lines = [
      { uci: 'e2e4', cp: 30 },
      { uci: 'd2d4', cp: 10 },
    ];
    expect(lossOf(lines, 'e2e4', 'white')).toBe(0);
    // 0.2 worse, less the 0.1 allowance.
    expect(lossOf(lines, 'd2d4', 'white')).toBe(10);
    // Not among the lines: the best reply after it.
    expect(lossOf(lines, 'g2g4', 'white', [{ cp: -50 }, { cp: -20 }])).toBe(70);
    expect(lossOf(lines, 'g2g4', 'white')).toBeUndefined();
    // Black's point of view: White's evaluations turned round.
    expect(lossOf([{ uci: 'a', cp: -30 }, { uci: 'b', cp: 20 }], 'b', 'black')).toBe(40);
    // +7 or +5: no difference to a game.
    expect(lossOf([{ uci: 'a', cp: 700 }, { uci: 'b', cp: 520 }], 'b', 'white')).toBe(0);
    expect(lossOf([{ uci: 'a', mate: 3 }, { uci: 'b', cp: 900 }], 'b', 'white')).toBe(0);
  });

  it('checks where your lines end against the bar: level with White, within +1 with Black', () => {
    const graph = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3', 'e4 c5 c3', 'e4 c5 Nf3 d6']));
    const probs = { [k('e4 e5 Nf3')]: 0.5, [k('e4 c5 c3')]: 0.3, [k('e4 c5 Nf3 d6')]: 0.2 };
    // Line ends after your move only (1.e4 c5 2.Nf3 d6 waits for an answer: a gap, not an end).
    const ends = yourCommonEnds(graph, probs, 1 / 100);
    expect(ends.map((e) => e.path.join(' '))).toEqual(['e4 e5 Nf3', 'e4 c5 c3']);
    expect(yourCommonEnds(graph, probs, 0.4).map((e) => e.last.san)).toEqual(['Nf3']);
    // With White, −0.3 for you is below the bar; with Black, −1.0 for you (+1 for White) is.
    const at = (cp: number | null | undefined, purpose = false) => ({ ...ends[0], cp, purpose: purpose ? ends[0].last : undefined });
    expect(endsBelowBar([at(20), at(-20), at(-40), at(-90, true), at(null), at(undefined)], 'white')).toEqual({
      below: 1,
      worst: -40,
      onPurpose: 1,
      checked: 4,
      unknown: 1,
      total: 6,
    });
    expect(endsBelowBar([at(-40), at(-90), at(-120)], 'black')).toMatchObject({ below: 1, worst: -120, checked: 3 });
  });

  it('counts a line through a move you play on purpose as on purpose', () => {
    const moves = movesFromLines('w', 'white', ['e4 e5 f4 exf4 Nf3']).map((m) => (m.san === 'f4' ? { ...m, onPurpose: true } : m));
    const graph = new RepGraph('white', moves);
    const [end] = yourCommonEnds(graph, { [k('e4 e5 f4 exf4 Nf3')]: 0.1 }, 1 / 100);
    expect(end.purpose?.san).toBe('f4');
  });

  it('lists your moves where they come up often enough, likeliest first', () => {
    const graph = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3', 'e4 c5 c3']));
    const probs = { [graph.root]: 1, [k('e4 e5')]: 0.6, [k('e4 c5')]: 0.004 };
    const moves = yourCommonMoves(graph, probs, 1 / 100);
    expect(moves.map((m) => m.move.san)).toEqual(['e4', 'Nf3']);
    expect(yourCommonMoves(graph, probs, 1 / 100, k('e4 e5')).map((m) => m.move.san)).toEqual(['Nf3']);
  });
});

describe('recall', () => {
  it('is the share of reviews you got right', () => {
    expect(recallRate([])).toBeUndefined();
    expect(recallRate([{ rating: 3 }, { rating: 1 }, { rating: 4 }, { rating: 2 }])).toBeCloseTo(0.75);
  });
});
