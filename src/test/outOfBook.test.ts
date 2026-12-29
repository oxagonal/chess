import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keyOf, playUci, posFromFen } from '../lib/chess';
import { pickWeighted, rareReplies, readText, verdictOf } from '../lib/outOfBook';
import type { MoveStat, PositionStats } from '../lib/types';
import { judgeMove } from '../services/outOfBook';

describe('out of book', () => {
  it('writes the five-factor read and the plan as a note', () => {
    expect(readText({ Material: 'even', Center: 'them', 'King safety': 'you' }, ' hit the center with ...c5 ')).toBe(
      'Material even · King safety you · Center them. Plan: hit the center with ...c5',
    );
    expect(readText({}, '')).toBe('');
  });

  it('a move within half a pawn of the best is good; within 1.2 playable; more a mistake', () => {
    expect([verdictOf(0), verdictOf(50), verdictOf(51), verdictOf(120), verdictOf(300)]).toEqual(['good', 'good', 'playable', 'playable', 'mistake']);
  });

  it('finds the rare replies your lines have no answer to, rarer than your goal', () => {
    // Your Sicilian: 1.e4 c5 2.Nf3 d6. After 1.e4 c5, what else White plays at your rating.
    const graph = new RepGraph('black', movesFromLines('r', 'black', ['e4 c5 Nf3 d6', 'e4 c5 c3 Nf6']));
    // The position after 1.e4 c5 (White to move).
    const key = graph.childrenOf(graph.childrenOf(graph.root)[0].toKey)[0].toKey;
    const m = (san: string, uci: string, games: number): MoveStat => ({ san, uci, white: games, draws: 0, black: 0 });
    const stats: PositionStats = {
      total: 10_000,
      white: 10_000,
      draws: 0,
      black: 0,
      moves: [m('Nf3', 'g1f3', 6000), m('c3', 'c2c3', 1500), m('Nc3', 'b1c3', 1200), m('b4', 'b2b4', 300), m('Qh5', 'd1h5', 40), m('a4', 'a2a4', 5)],
    };
    const pos = posFromFen(key)!;
    const after = (uci: string) => {
      const r = playUci(pos, uci);
      return r ? keyOf(r.pos) : undefined;
    };
    // The position comes up in 40% of games; goal 1 in 200.
    const found = rareReplies(stats, graph, key, 0.4, 200, after).map((x) => x.move.san);
    // Nf3 and c3 are yours; Nc3 is a main reply (12%); a4 is too rare to be a real move; b4 (3%) and
    // Qh5 (0.4%) are rare replies: 1 in 83 and 1 in 625 overall — only Qh5 is rarer than your goal.
    expect(found).toEqual(['Qh5']);
    expect(rareReplies(stats, graph, key, 0.1, 200, after).map((x) => x.move.san)).toEqual(['b4', 'Qh5']);
  });

  it('picks in proportion to weight', () => {
    const items = ['a', 'b', 'c'];
    const w = (x: string) => ({ a: 1, b: 2, c: 1 })[x]!;
    expect([pickWeighted(items, w, 0), pickWeighted(items, w, 0.3), pickWeighted(items, w, 0.6), pickWeighted(items, w, 0.99)]).toEqual(['a', 'b', 'b', 'c']);
  });
});

describe('your move where a game left your lines, next to Stockfish’s', () => {
  const best = { uci: 'd4e5', score: { cp: 45 } };
  it('the best move, and the game’s own, are judged by the review without asking the engine', async () => {
    expect(await judgeMove('any', 'd4e5', 'white', { best })).toMatchObject({ verdict: 'good', mine: { cp: 45 } });
    expect(await judgeMove('any', 'e2e4', 'white', { best, played: { uci: 'e2e4', score: { cp: -260 } } })).toMatchObject({ verdict: 'mistake', best });
    // A move that scores better than the review's best is the best one: nothing worse is named beside it, for either side.
    expect(await judgeMove('any', 'e2e4', 'white', { best, played: { uci: 'e2e4', score: { cp: 180 } } })).toMatchObject({ verdict: 'good', best: { uci: 'e2e4', score: { cp: 180 } } });
    expect(await judgeMove('any', 'g8f6', 'black', { best: { uci: 'd7d5', score: { cp: 10 } }, played: { uci: 'g8f6', score: { cp: -40 } } })).toMatchObject({ verdict: 'good', best: { uci: 'g8f6' } });
    // (Black's side: a lower number is better for Black.)
    expect(await judgeMove('any', 'g8f6', 'black', { best: { uci: 'd7d5', score: { cp: 10 } }, played: { uci: 'g8f6', score: { cp: 90 } } })).toMatchObject({ verdict: 'playable' });
  });
});
