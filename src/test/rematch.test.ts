import { describe, expect, it } from 'vitest';
import { rematchOf, rematchTitle, theirMaiaRating } from '../lib/rematch';
import type { GameReview } from '../lib/review';

const game = (cps: (number | null)[], over: object = {}) => ({
  userColor: 'white' as const,
  userScore: 0,
  review: { depth: 10, analyzedAt: 1, complete: true, best: [], evals: cps.map((cp) => (cp === null ? null : { cp })) } as unknown as GameReview,
  ...over,
});

describe('a rematch', () => {
  it('starts at the last move of yours that let a clear advantage go', () => {
    // Better after 1...?, let go with 3.? (ply 4), better again, and let go for good with 5.? (ply 8).
    expect(rematchOf(game([20, 20, 300, 310, 320, 50, 60, 40, 420, -100, -150]))).toEqual({ ply: 8, stood: 'winning' });
    expect(rematchOf(game([20, 20, 250, 0, 0]))).toEqual({ ply: 2, stood: 'clearly better' });
  });
  it('is only for a loss that was better, and only once the review is whole', () => {
    expect(rematchOf(game([20, 20, 300, 0], { userScore: 1 }))).toBeUndefined();
    expect(rematchOf(game([20, 20, 300, 0], { userScore: 0.5 }))).toBeUndefined();
    expect(rematchOf(game([20, 20, 100, 0]))).toBeUndefined();
    // Still ahead at the end: lost on the clock.
    expect(rematchOf(game([20, 20, 300, 320, 350]))).toBeUndefined();
    // …also when it had dipped on the way, and come back.
    expect(rematchOf(game([300, 100, 100, 100, 400, 400, 400]))).toBeUndefined();
    const g = game([20, 20, 300, 0]);
    expect(rematchOf({ ...g, review: { ...g.review, complete: false } })).toBeUndefined();
    expect(rematchOf({ ...g, review: undefined })).toBeUndefined();
  });
  it('goes by your side of the board', () => {
    expect(rematchOf(game([0, -300, -310, -320, 0], { userColor: 'black' }))).toEqual({ ply: 3, stood: 'winning' });
    // (Their move can't let your advantage go: an evaluation that wasn't deep enough.)
    expect(rematchOf(game([0, -300, 0, 0], { userColor: 'black' }))).toEqual({ ply: 1, stood: 'winning' });
    expect(rematchOf(game([0, 0, -300, 0], { userColor: 'black' }))).toBeUndefined();
  });
  it('is against their rating, as far as Maia goes', () => {
    const g = { userColor: 'white' as const, source: 'lichess' as const, whiteElo: 2100, blackElo: 1540 };
    expect(theirMaiaRating(g)).toBe(1500);
    expect(theirMaiaRating({ ...g, userColor: 'black' })).toBe(2100);
    expect(theirMaiaRating({ ...g, blackElo: 3100 })).toBe(2600);
    expect(theirMaiaRating({ ...g, blackElo: undefined })).toBeUndefined();
    expect(rematchTitle({ at: 1, ply: 30, against: 1500 })).toBe('You won the rematch from move 16, against Maia 1500');
  });
});
