import { describe, expect, it } from 'vitest';
import { beforeAfter, costTrend, knowledgeOrSkill, projectProgress, rankByCost, slippedIn, TESTS_GOAL, yourRating } from '../lib/positionalProject';
import type { Slip } from '../lib/winback';

const slip = (ply: number, value: number, scramble = false): Slip => ({ ply, value, before: { cp: 0 }, after: { cp: -100 }, phase: 'middlegame', scramble, counts: !scramble });

describe("Positional's project: what a structure costs you", () => {
  it('counts the big slips made while the structure was on the board, not in time trouble, at most a point', () => {
    const points = { slips: [slip(10, 0.3), slip(20, 0.2), slip(24, 0.4, true), slip(50, 0.5), slip(8, 0.6)] };
    // From ply 16: 20 counts, 24 is time trouble, 50 is past the 30 plies, 8 came before it appeared.
    expect(slippedIn(points, 16)).toBeCloseTo(0.2);
    expect(slippedIn(points, 0)).toBeCloseTo(1); // 0.6 + 0.3 + 0.2, capped
    expect(slippedIn({ slips: [] }, 12)).toBe(0);
  });

  it('ranks by points slipped a game times how often you reach it', () => {
    const ranked = rankByCost(
      [
        // Common and cheap: 15 games, little slipped.
        { key: 'italian', you: 'white', games: 15, costs: [0, 0, 0.1, 0, 0, 0.12, 0, 0] },
        // Less common but costly.
        { key: 'caro', you: 'black', games: 12, costs: [0.4, 0.5, 0.3, 0.45, 0.2, 0.5] },
        { key: 'rare', you: 'black', games: 3, costs: [0.3] },
      ],
      40,
    );
    expect(ranked.map((r) => r.key)).toEqual(['caro', 'italian', 'rare']);
    expect(ranked[0].share).toBeCloseTo(12 / 40);
    expect(ranked[0].cost).toBeCloseTo(ranked[0].perGame * ranked[0].share);
  });

  it("doesn't let one bad game make a project: few reviewed games are pulled toward the average", () => {
    const ranked = rankByCost(
      [
        { key: 'one-bad', you: 'white', games: 10, costs: [1] },
        { key: 'steady', you: 'white', games: 10, costs: [0.3, 0.35, 0.3, 0.32, 0.31, 0.3] },
      ],
      20,
    );
    const one = ranked.find((r) => r.key === 'one-bad')!;
    const steady = ranked.find((r) => r.key === 'steady')!;
    // One game that slipped a whole point counts for a little over half of that; six steady ones keep their figure.
    expect(one.perGame).toBeLessThan(0.6);
    expect(steady.perGame).toBeGreaterThan(0.3);
    expect(steady.perGame).toBeLessThan(0.4);
    // No reviews at all: the average, and the commoner structure first.
    const none = rankByCost(
      [
        { key: 'a', you: 'white', games: 3, costs: [] },
        { key: 'b', you: 'black', games: 5, costs: [] },
      ],
      8,
    );
    expect(none.map((r) => r.key)).toEqual(['b', 'a']);
    expect(none[0].perGame).toBe(0);
  });
});

describe("the project's finish line", () => {
  it('goes games, then tests, then the plan', () => {
    expect(projectProgress({ played: 0, tests: { answered: 0, good: 0 }, plan: false }).next).toBe('games');
    expect(projectProgress({ played: 3, tests: { answered: 4, good: 4 }, plan: true }).next).toBe('tests');
    expect(projectProgress({ played: 3, tests: { answered: TESTS_GOAL, good: 7 }, plan: false }).next).toBe('plan');
    const done = projectProgress({ played: 4, tests: { answered: TESTS_GOAL, good: 8 }, plan: true });
    expect(done.finished).toBe(true);
    expect(done.next).toBeUndefined();
  });

  it('asks only for the strong games there are, so a rare structure can still finish', () => {
    // None in the database: straight on to the test, and done once the test and the plan are.
    const none = projectProgress({ played: 0, gamesAvailable: 0, tests: { answered: 0, good: 0 }, plan: false });
    expect(none.next).toBe('tests');
    expect(none.steps[0].detail).toBe('none in the database');
    expect(projectProgress({ played: 0, gamesAvailable: 0, tests: { answered: TESTS_GOAL, good: 8 }, plan: true }).finished).toBe(true);
    // Two there, both played.
    expect(projectProgress({ played: 2, gamesAvailable: 2, tests: { answered: 0, good: 0 }, plan: false }).next).toBe('tests');
    expect(projectProgress({ played: 1, gamesAvailable: 2, tests: { answered: 0, good: 0 }, plan: false }).next).toBe('games');
    // Plenty, or not known yet (still looking, offline): three.
    expect(projectProgress({ played: 2, gamesAvailable: 40, tests: { answered: 0, good: 0 }, plan: false }).next).toBe('games');
    expect(projectProgress({ played: 2, tests: { answered: 0, good: 0 }, plan: false }).next).toBe('games');
  });

  it('passes the test at 70% on ten positions', () => {
    expect(projectProgress({ played: 3, tests: { answered: 10, good: 6 }, plan: true }).finished).toBe(false);
    expect(projectProgress({ played: 3, tests: { answered: 10, good: 7 }, plan: true }).finished).toBe(true);
    expect(projectProgress({ played: 3, tests: { answered: 9, good: 9 }, plan: true }).finished).toBe(false);
  });
});

describe('the trend', () => {
  it('averages a few games at a time, oldest first', () => {
    const t = costTrend(
      [
        { playedAt: 3, cost: 0.3 },
        { playedAt: 1, cost: 0.6 },
        { playedAt: 2, cost: 0 },
      ],
      2,
    );
    expect(t.map((p) => p.at)).toEqual([1, 2, 3]);
    expect(t.map((p) => p.value)).toEqual([0.6, 0.3, 0.15]);
  });

  it('splits at the project start', () => {
    const g = [
      { playedAt: 1, cost: 0.4 },
      { playedAt: 2, cost: 0.2 },
      { playedAt: 5, cost: 0.1 },
    ];
    expect(beforeAfter(g, 4)).toEqual({ before: expect.closeTo(0.3), after: 0.1, afterGames: 1 });
    expect(beforeAfter(g, 10).after).toBeUndefined();
  });
});

describe('knowledge or skill?', () => {
  it('reads the 3×3 answers of your last reviewed losses', () => {
    const skill = knowledgeOrSkill([
      { thinking: { 20: { works: 'It stops ...c5', reason: 'unseen' }, 30: { works: 'Wins the d5 square', reason: 'calc' } } },
      { thinking: { 24: { works: 'Keeps the knight out', reason: 'unseen' }, 40: { skipped: true, reason: 'eval' } } },
    ])!;
    expect(skill.verdict).toBe('skill');
    expect(skill.moments).toBe(4);
    expect(skill.explained).toBe(3);
    expect(skill.text).toMatch(/^Mostly skill: .* 3 of 4 moments \(didn't see it 2/);
    const knowledge = knowledgeOrSkill([{ thinking: { 20: { skipped: true, reason: 'eval' }, 22: { reason: 'eval' }, 30: { works: 'x' }, 31: { dropped: true, works: 'y' } } }])!;
    expect(knowledge.verdict).toBe('knowledge');
    expect(knowledge.moments).toBe(3);
    expect(knowledge.text).toMatch(/couldn't say why the better move was better at 2 of 3 moments \(misjudged it 2\)/);
    // Too few answers: nothing said.
    expect(knowledgeOrSkill([{ thinking: { 20: { works: 'x' } } }])).toBeUndefined();
    expect(knowledgeOrSkill([])).toBeUndefined();
  });

  it('only reads the last ten losses', () => {
    const lots = Array.from({ length: 12 }, (_, i) => ({ thinking: { 20: i < 10 ? { works: 'yes' } : { skipped: true } } }));
    expect(knowledgeOrSkill(lots)!.moments).toBe(10);
  });
});

describe('your rating', () => {
  const g = (elo: number, source = 'lichess', playedAt = 0) => ({ userColor: 'white' as const, whiteElo: elo, rated: true, source, timeClass: 'blitz', playedAt });
  it('takes the middle of your last rated online games, Chess.com turned into Lichess', () => {
    expect(yourRating([g(1800, 'lichess', 1), g(1900, 'lichess', 2), g(2400, 'lichess', 3)], (r) => r)).toBe(1900);
    expect(yourRating([g(1500, 'chesscom')], (r) => r + 100)).toBe(1600);
    expect(yourRating([{ ...g(2000, 'otb'), rated: true }], (r) => r)).toBeUndefined();
    expect(yourRating([], (r) => r)).toBeUndefined();
  });
});
