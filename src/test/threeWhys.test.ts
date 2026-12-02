import { describe, expect, it } from 'vitest';
import { isDone, pickMoments, thoughtText } from '../lib/threeWhys';
import { mergeGame } from '../lib/syncMerge';
import type { GameReview } from '../lib/review';

describe('3×3 review', () => {
  // White's moves (0, 2, 4, 6) each give away more; Black hands it back every time.
  const review: GameReview = {
    depth: 18,
    analyzedAt: 1,
    evals: [{ cp: 0 }, { cp: -150 }, { cp: 0 }, { cp: -160 }, { cp: 0 }, { cp: -220 }, { cp: 0 }, { cp: -300 }, { cp: 0 }],
    best: ['d2d4', null, 'g1f3', null, 'b1c3', null, 'f1c4', null],
  };

  it('picks your three biggest swings, in game order — or the ones you pick or keep', () => {
    expect(pickMoments(review, 'white').map((m) => m.ply)).toEqual([2, 4, 6]);
    expect(pickMoments(review, 'white')[0].best).toBe('g1f3');
    // Take one out: the next biggest comes in.
    expect(pickMoments(review, 'white', { '6': { dropped: true } }).map((m) => m.ply)).toEqual([0, 2, 4]);
    // Pick one yourself (a move the engine says little about): it joins.
    expect(pickMoments(review, 'white', { '1': { picked: true } }).map((m) => m.ply)).toEqual([1, 4, 6]);
    // One you've written about stays, even when it isn't among the biggest.
    expect(pickMoments(review, 'white', { '0': { note: 'wanted the center' } }).map((m) => m.ply)).toEqual([0, 4, 6]);
    expect(pickMoments(undefined, 'white')).toEqual([]);
  });

  it('is done with all three whys, or skipped', () => {
    expect(isDone({ note: 'a', wrong: 'b' })).toBe(false);
    expect(isDone({ note: 'a', wrong: 'b', works: 'c' })).toBe(true);
    expect(isDone({ skipped: true })).toBe(true);
  });

  it('puts the whys under the move, with next time', () => {
    expect(thoughtText({ note: 'defend b4', wrong: 'too passive', works: 'wins b2 by force', next: 'look for attacking moves first' }, 'Rb8', 'Ra2')).toBe(
      "Why I played Rb8: defend b4\nWhy it's not ideal: too passive\nWhy Ra2 is better: wins b2 by force\nNext time: look for attacking moves first",
    );
    expect(thoughtText({ dropped: true }, 'Rb8')).toBeUndefined();
  });

  it('keeps what you wrote on either device when they sync', () => {
    const merged = mergeGame({ id: 'g', thinking: { '12': { note: 'x' } }, modifiedAt: 9 }, { id: 'g', thinking: { '4': { wrong: 'y' } }, modifiedAt: 5 });
    expect(Object.keys(merged.thinking).sort()).toEqual(['12', '4']);
  });
});
