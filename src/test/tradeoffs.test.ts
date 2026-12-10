import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { edgesForLine, movesFromLines } from '../lib/lines';
import { givenUp, lossOf, moveScore, recallRate, scoreFor, shrink, weighFrom, yourCommonMoves } from '../lib/tradeoffs';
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

  it('counts the moves that give up a lot, apart from those you play on purpose', () => {
    const graph = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3', 'e4 c5 c3']));
    const at = (san: string, prob: number, loss?: number, onPurpose = false) => ({
      move: { ...[...graph.byId.values()].find((m) => m.san === san)!, onPurpose },
      prob,
      path: [],
      loss,
    });
    const g = givenUp([at('e4', 1, 0), at('Nf3', 0.5, 60), at('c3', 0.3, 80, true), at('Nf3', 0.1)]);
    expect(g.checked).toBe(3);
    expect(g.notable).toBe(1);
    expect(g.onPurpose).toBe(1);
    expect(g.worst).toBe(60);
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
