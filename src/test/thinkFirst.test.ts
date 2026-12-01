import { describe, expect, it } from 'vitest';
import { moments, reasonTally, verdictOf, whereItParts } from '../lib/thinkFirst';
import { mergeGame } from '../lib/syncMerge';
import type { GameReview } from '../lib/review';

describe('think first', () => {
  // White's moves at 0, 2, 4…: 2 is a blunder (+0.3 → −3), 4 a small slip; Black's 3 is a mistake.
  const review: GameReview = {
    depth: 18,
    analyzedAt: 1,
    evals: [{ cp: 20 }, { cp: 25 }, { cp: 30 }, { cp: -300 }, { cp: 100 }, { cp: 60 }, { cp: 50 }],
    best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', null],
  };

  it('picks your mistakes and blunders, in game order', () => {
    const ms = moments(review, 'white');
    expect(ms.map((m) => [m.ply, m.judgement])).toEqual([[2, 'blunder']]);
    expect(moments(review, 'black').map((m) => m.ply)).toEqual([3]);
    expect(moments(undefined, 'white')).toEqual([]);
  });

  it('judges a candidate against Stockfish’s move from your side', () => {
    expect(verdictOf({ cp: 40 }, { cp: 45 }, 'white').verdict).toBe('best');
    expect(verdictOf({ cp: -130 }, { cp: -50 }, 'white').verdict).toBe('playable');
    expect(verdictOf({ cp: -300 }, { cp: 30 }, 'white').verdict).toBe('bad');
    // Black: lower is better.
    expect(verdictOf({ cp: -300 }, { cp: 30 }, 'black').verdict).toBe('best');
  });

  it('finds where your line parts from Stockfish’s: their reply, or your next move', () => {
    expect(whereItParts(['Nxe5', 'dxe5', 'Qxd8'], ['Nxe5', 'Bxf2+', 'Kxf2'])).toEqual({ index: 1, whose: 'them', yours: 'dxe5', engine: 'Bxf2+' });
    expect(whereItParts(['Nxe5', 'dxe5', 'Qxd8'], ['Nxe5', 'dxe5', 'Bxf7+'])).toMatchObject({ whose: 'you', yours: 'Qxd8', engine: 'Bxf7+' });
    expect(whereItParts(['Nxe5', 'dxe5'], ['Nxe5', 'dxe5', 'Qxd8'])).toBeUndefined();
    expect(whereItParts(['Nxe5'], [])).toBeUndefined();
  });

  it('adds up your reasons, most common first', () => {
    expect(reasonTally([{ reason: 'defence' }, { reason: 'calc' }, { reason: 'defence' }, {}])).toEqual([
      { reason: 'defence', count: 2 },
      { reason: 'calc', count: 1 },
    ]);
  });

  it('keeps what you wrote on either device when they sync', () => {
    const merged = mergeGame({ id: 'g', thinking: { '12': { reason: 'calc' } }, modifiedAt: 9 }, { id: 'g', thinking: { '4': { note: 'saw it, feared Bb5' } }, engineShown: 3, modifiedAt: 5 });
    expect(Object.keys(merged.thinking).sort()).toEqual(['12', '4']);
    expect(merged.engineShown).toBe(3);
  });
});
