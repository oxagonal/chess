import { describe, expect, it } from 'vitest';
import { aboutMinutes, estimate, finished, gamesItems, LEARN_WAITS_OVER, leftOf, openingsItems, planned, REVIEW_CAP, solveAgainDone, tacticsItems, weekDays } from '../lib/dayParts';

describe("Today's parts as positions", () => {
  it('holds a part’s size still as you go: one solved moves from left to done', () => {
    expect(planned(0, 7, 10)).toEqual({ done: 0, total: 7 });
    expect(planned(3, 4, 10)).toEqual({ done: 3, total: 7 });
    expect(finished(planned(7, 0, 10))).toBe(true);
    // A backlog waits for tomorrow.
    expect(planned(0, 134, 10)).toEqual({ done: 0, total: 10 });
    expect(finished(planned(10, 124, 10))).toBe(true);
    // Nothing to count: not finished (the part is measured by its time then).
    expect(finished(planned(0, 0, 10))).toBe(false);
  });

  it('counts a block of puzzles, runs included', () => {
    expect(tacticsItems(10, 4)).toEqual({ done: 4, total: 10 });
    expect(finished(tacticsItems(10, 14))).toBe(true);
    expect(tacticsItems(0, 0).total).toBe(1);
  });

  it('puts your game mistakes before the game to review', () => {
    const g = gamesItems({ mistakesToday: 0, mistakesDue: 12, cap: 10, reviewedToday: 0, games: 2, perDay: 1 });
    expect([g.mistakes.total, g.reviews.total, g.total]).toEqual([10, 1, 11]);
    const later = gamesItems({ mistakesToday: 10, mistakesDue: 2, cap: 10, reviewedToday: 1, games: 1, perDay: 1 });
    expect(finished(later)).toBe(true);
  });

  it("solves again your games' endgames after the mistakes, before the game", () => {
    const g = gamesItems({ mistakesToday: 0, mistakesDue: 12, cap: 10, endgamesToday: 0, endgamesDue: 5, endgameCap: 3, reviewedToday: 0, games: 1, perDay: 1 });
    expect([g.mistakes.total, g.endgames.total, g.solve.total, g.reviews.total, g.total]).toEqual([10, 3, 13, 1, 14]);
    // Played one today: it holds still, two to go.
    const later = gamesItems({ mistakesToday: 10, mistakesDue: 0, cap: 10, endgamesToday: 1, endgamesDue: 2, endgameCap: 3, reviewedToday: 0, games: 1, perDay: 1 });
    expect([later.endgames.done, later.endgames.total, finished(later.solve)]).toEqual([1, 3, false]);
  });

  it('reviews first, then new moves, none new while the reviews pile up', () => {
    const o = openingsItems({ reviewedToday: 0, due: 7, learnedToday: 0, fresh: 20, newPerDay: 3 });
    expect([o.reviews.total, o.learn.total]).toEqual([7, 3]);
    const piled = openingsItems({ reviewedToday: 0, due: LEARN_WAITS_OVER + 1, learnedToday: 0, fresh: 20, newPerDay: 3 });
    expect([piled.reviews.total, piled.learn.total]).toEqual([REVIEW_CAP, 0]);
    // Learned more than a day's worth (another batch): all of it counts.
    expect(openingsItems({ reviewedToday: 0, due: 0, learnedToday: 13, fresh: 5, newPerDay: 10 }).learn).toEqual({ done: 13, total: 13 });
  });

  it("opens another block of Win back when Time today holds more mistakes than its session took", () => {
    // The session (a block of 10) is over; Keep going's round (or a longer time picked) fits 5 more of the 30 due.
    const round = gamesItems({ mistakesToday: 10, mistakesDue: 30, cap: 15, endgamesToday: 0, endgamesDue: 1, reviewedToday: 0, games: 0, perDay: 1 });
    expect(solveAgainDone({ sessionOver: true, fitted: true, mistakesDue: 30, mistakes: round.mistakes, solve: round.solve })).toEqual({ done: false, another: true });
    // Without a time picked, the session's end closes it (what it passed over waits for another day).
    const plain = gamesItems({ mistakesToday: 10, mistakesDue: 30, cap: 10, endgamesToday: 0, endgamesDue: 1, reviewedToday: 0, games: 0, perDay: 1 });
    expect(solveAgainDone({ sessionOver: true, fitted: false, mistakesDue: 30, mistakes: round.mistakes, solve: round.solve })).toEqual({ done: true, another: false });
    // The round's block done: closed, though an endgame it passed over is still due.
    const after = gamesItems({ mistakesToday: 15, mistakesDue: 25, cap: 15, endgamesToday: 0, endgamesDue: 1, reviewedToday: 0, games: 0, perDay: 1 });
    expect(solveAgainDone({ sessionOver: true, fitted: true, mistakesDue: 25, mistakes: after.mistakes, solve: after.solve })).toEqual({ done: true, another: false });
    // No session over: done once its mistakes and endgames are.
    expect(solveAgainDone({ sessionOver: false, fitted: false, mistakesDue: 30, mistakes: plain.mistakes, solve: plain.solve }).done).toBe(false);
    expect(solveAgainDone({ sessionOver: false, fitted: false, mistakesDue: 0, mistakes: { done: 0, total: 0 }, solve: { done: 0, total: 0 } }).done).toBe(true);
  });

  it('estimates the time and lays out the week', () => {
    expect(estimate({ puzzle: 10, mistake: 10, game: 1, review: 7, learn: 3 })).toBe(36);
    expect(aboutMinutes(36)).toBe('about 36 min');
    expect(aboutMinutes(70)).toBe('about 1 h 10 min');
    const monday = new Date(2026, 11, 21).getTime();
    const wednesday = new Date(2026, 11, 23).getTime();
    const days = weekDays(new Set([monday, wednesday]), monday, wednesday);
    expect(days.map((d) => d.trained)).toEqual([true, false, true, false, false, false, false]);
    expect(days.findIndex((d) => d.today)).toBe(2);
    expect(days.filter((d) => d.future).length).toBe(4);
  });
});

describe('what is left of today (the orange number)', () => {
  const day = [
    { id: 'tactics' as const, left: 6, done: false },
    { id: 'games' as const, left: 4, done: false },
    { id: 'study' as const, left: 23, done: false, topics: { endgames: 3, openings: 20 } },
  ];
  it('adds up the parts, and study by topic', () => {
    expect(leftOf(day)).toEqual({ all: 33, tactics: 6, games: 4, study: 23, openings: 20, positional: 0, endgames: 3 });
  });
  it('counts nothing for a part that is done or has nothing to do yet, and reaches zero with today', () => {
    // (A session of Win back that's over passes over what's left of it: the part is done all the same.)
    expect(leftOf([day[0], { ...day[1], done: true }, day[2]]).all).toBe(29);
    expect(leftOf([day[0], { ...day[1], idle: true }]).all).toBe(6);
    expect(leftOf(day.map((p) => ({ ...p, done: true })))).toEqual({ all: 0, tactics: 0, games: 0, study: 0, openings: 0, positional: 0, endgames: 0 });
  });
});
