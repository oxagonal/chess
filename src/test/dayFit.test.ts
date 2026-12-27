import { describe, expect, it } from 'vitest';
import { fitTo, type DayWant } from '../lib/dayParts';

const full: DayWant = { puzzles: 10, mistakes: 12, gameEndgames: 0, games: 1, fixes: 0, reviews: 40, learn: 10, endgames: 0, recalls: 0 };

describe('a day fitted to the time you have', () => {
  it('keeps every part, smaller, a third of the time each', () => {
    const f = fitTo(30, full);
    expect(f.puzzles).toBeGreaterThan(0);
    expect(f.mistakes).toBeGreaterThan(0);
    expect(f.reviews).toBeGreaterThan(0);
    // 30 minutes: no room for a game's review beside the mistakes; it waits for a longer day.
    expect(f.games).toBe(0);
    expect(f.puzzles).toBeLessThan(full.puzzles);
  });

  it('takes the game once there is room for it, and never more than is due', () => {
    const f = fitTo(60, full);
    expect(f.games).toBe(1);
    const big = fitTo(600, full);
    expect(big).toEqual(full);
  });

  it("gives one part's spare time to the others", () => {
    const fewPuzzles = { ...full, puzzles: 2 };
    const a = fitTo(30, fewPuzzles), b = fitTo(30, full);
    expect(a.learn + a.mistakes).toBeGreaterThan(b.learn + b.mistakes);
  });

  it('does reviews before new moves, and mistakes with what the game leaves', () => {
    const f = fitTo(15, full);
    expect(f.learn).toBe(0);
    expect(f.reviews).toBeGreaterThan(0);
    expect(f.mistakes).toBeGreaterThan(0);
  });

  it("fits your games' endgames after the mistakes, into the games' third", () => {
    const want = { ...full, mistakes: 4, gameEndgames: 3 };
    // 30 minutes: 10 for your games, the 4 mistakes (a minute each), then 2 endgames (3 minutes each).
    const f = fitTo(30, want);
    expect(f.mistakes).toBe(4);
    expect(f.gameEndgames).toBeGreaterThanOrEqual(2);
    expect(f.gameEndgames).toBeLessThanOrEqual(3);
    // Mistakes come first: with a dozen due, the short day has no room for an endgame.
    expect(fitTo(15, { ...full, gameEndgames: 3 }).gameEndgames).toBe(0);
    // A long day takes them all.
    expect(fitTo(600, want).gameEndgames).toBe(3);
  });

  it('gives spare time only to the parts that still have something to do', () => {
    const none: DayWant = { puzzles: 0, mistakes: 0, gameEndgames: 0, games: 0, fixes: 0, reviews: 0, learn: 0, endgames: 0, recalls: 0 };
    // Only reviews due: the whole hour is theirs (0.25 min each).
    expect(fitTo(60, { ...none, reviews: 1000 }).reviews).toBe(240);
    // Only a game to review: half an hour has room for it.
    expect(fitTo(30, { ...none, games: 1 }).games).toBe(1);
    // Nothing is ever more than what's due.
    expect(fitTo(60, { ...none, puzzles: 3, reviews: 10 })).toEqual({ ...none, puzzles: 3, reviews: 10 });
  });

  it('fits openings to fix after the reviews, before new moves', () => {
    const want = { ...full, reviews: 20, learn: 10, fixes: 3 };
    // Half an hour, ten minutes of it study's: 20 reviews (5 min), one opening to fix (3 min), then new moves.
    expect(fitTo(30, want)).toMatchObject({ reviews: 20, fixes: 1 });
    // A short day: the reviews take it all, and the openings wait.
    expect(fitTo(15, want)).toMatchObject({ reviews: 20, fixes: 0 });
    expect(fitTo(600, want)).toEqual(want);
  });

  it('with another study focus, its endgames or plans come before the opening moves', () => {
    const want: DayWant = { ...full, puzzles: 100, mistakes: 100, reviews: 20, learn: 0, endgames: 3 };
    // Five minutes of study: one endgame, then the opening moves that fit.
    expect(fitTo(15, want, true)).toMatchObject({ endgames: 1, reviews: 8 });
    expect(fitTo(15, want)).toMatchObject({ endgames: 0, reviews: 20 });
  });
});
