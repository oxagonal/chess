import { describe, expect, it } from 'vitest';
import { weakestAcross, weakestMoves } from '../lib/insights';
import { likeliestAcross } from '../lib/byColor';
import { ALL_SCOPE, colorsWithChapters, scopeIdsFor } from '../db/scopes';

type M = Parameters<typeof weakestMoves>[0][number];
const mk = (san: string, color: 'white' | 'black', card: { state: number; scheduledDays: number }, mastery: number | undefined, misses = 0) =>
  ({ move: { id: san, san }, card: { ...card, color }, path: [], mastery, misses, gameSlips: 0, attempts: 4 }) as unknown as M;

describe('All chapters: both colors together', () => {
  it('is training everything: both colors', () => {
    expect(scopeIdsFor(ALL_SCOPE)).toEqual(['white', 'black']);
    expect(scopeIdsFor('white')).toEqual(['white']);
  });

  it('shows the colors that have chapters, White first', () => {
    expect(colorsWithChapters([{ color: 'black' }, { color: 'white' }, { color: 'black' }])).toEqual(['white', 'black']);
    expect(colorsWithChapters([{ color: 'black' }])).toEqual(['black']);
    expect(colorsWithChapters([])).toEqual([]);
  });

  it("ranks both colors' weakest moves as one scope's: by band, then mastery", () => {
    // Each color's list as computeInsights sorts it: by mastery.
    const white = [mk('wGrowing', 'white', { state: 2, scheduledDays: 12 }, 30), mk('wLapsed', 'white', { state: 3, scheduledDays: 0 }, 70, 1)];
    const black = [
      mk('bGrowing', 'black', { state: 2, scheduledDays: 12 }, 20),
      mk('bLapsed', 'black', { state: 3, scheduledDays: 0 }, 50, 1),
      mk('bSolid', 'black', { state: 2, scheduledDays: 90 }, 10),
    ];
    expect(weakestAcross([white, black]).map((m) => m.move.san)).toEqual(['bLapsed', 'wLapsed', 'bGrowing', 'wGrowing']);
    // One list: the same as that scope's own ranking.
    expect(weakestAcross([black]).map((m) => m.move.san)).toEqual(weakestMoves(black).map((m) => m.move.san));
    expect(weakestAcross([])).toEqual([]);
  });

  it("lists both colors' gaps likeliest first, each with its color", () => {
    const merged = likeliestAcross([
      { color: 'white', items: [{ key: 'w1', prob: 0.05 }, { key: 'w2', prob: 0.01 }] },
      { color: 'black', items: [{ key: 'b1', prob: 0.03 }] },
    ]);
    expect(merged.map((g) => [g.key, g.color])).toEqual([
      ['w1', 'white'],
      ['b1', 'black'],
      ['w2', 'white'],
    ]);
  });

  it('breaks ties by the given order, then White before Black', () => {
    const merged = likeliestAcross(
      [
        { color: 'white', items: [{ key: 'w-long', prob: 0.02, plies: 9 }, { key: 'w-short', prob: 0.02, plies: 3 }] },
        { color: 'black', items: [{ key: 'b-short', prob: 0.02, plies: 3 }] },
      ],
      (a, b) => a.plies - b.plies,
    );
    expect(merged.map((x) => x.key)).toEqual(['w-short', 'b-short', 'w-long']);
  });
});
