import { describe, expect, it } from 'vitest';
import { pickReason, pickStream, recentPicks, reviewQueue, sessionPicks, sessionsOf } from '../lib/gamePicks';
import { planTotals } from '../lib/plan';
import type { Score } from '../lib/review';
import type { StoredGame } from '../lib/types';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = 100 * DAY;

/** A white game with the given evaluations (White's view) after each move. */
function game(id: string, playedAt: number, userScore: 0 | 0.5 | 1, cps: (number | null)[] = [], extra: Partial<StoredGame> = {}): StoredGame {
  const evals: (Score | null)[] = cps.map((cp) => (cp === null ? null : { cp }));
  return {
    id,
    source: 'lichess',
    playedAt,
    timeClass: 'blitz',
    userColor: 'white',
    white: 'me',
    black: `opp-${id}`,
    userScore,
    sans: cps.slice(1).map(() => 'e4'),
    review: cps.length ? { depth: 10, analyzedAt: playedAt, evals, best: evals.map(() => null) } : undefined,
    ...extra,
  } as unknown as StoredGame;
}

describe('picking the games worth reviewing', () => {
  it('a loss after being clearly better counts most', () => {
    const r = pickReason(game('a', 0, 0, [20, 30, 250, 260, -400, -420]));
    expect(r?.why).toBe('You were clearly better (+2.6) and lost');
    // Written from White's side: as Black, better is minus.
    const black = { ...game('b', 0, 0, [-20, -30, -250, -260, 400, 420]), userColor: 'black' as const };
    expect(pickReason(black)?.why).toBe('You were clearly better (−2.6) and lost');
    expect(r!.score).toBeGreaterThan(100);
  });
  it('a loss on time, a draw from a win, a won game despite a big swing', () => {
    expect(pickReason(game('t', 0, 0, [], { termination: 'outoftime' } as Partial<StoredGame>))?.why).toBe('Lost on time');
    expect(pickReason(game('d', 0, 0.5, [0, 400, 420, 0, 0]))?.why).toBe('You were winning (+4.2) and drew');
    // White blunders on move 2 (ply 2) and wins anyway.
    const won = pickReason(game('w', 0, 1, [0, 10, 600, -300, -280, 900]));
    expect(won?.why).toMatch(/^Won despite a big swing at 2\./);
  });
  it('nothing to learn from a smooth game, or one not analyzed yet', () => {
    expect(pickReason(game('s', 0, 1, [20, 30, 60, 80, 150, 300]))).toBeUndefined();
    expect(pickReason(game('n', 0, 0))).toBeUndefined();
  });
  it('a session gives its three most worth it, the rest count as looked at', () => {
    const games = [
      game('lost-winning', 0, 0, [0, 500, 520, -800, -820]),
      game('on-time', 1, 0, [], { termination: 'outoftime' } as Partial<StoredGame>),
      game('drew-winning', 2, 0.5, [0, 450, 460, 0]),
      game('won-swing', 3, 1, [0, 10, 600, -300, -280, 900]),
      game('smooth', 4, 1, [20, 30, 60, 80]),
    ];
    expect(sessionPicks(games).map((p) => p.game.id)).toEqual(['lost-winning', 'drew-winning', 'on-time']);
  });
  it('sessions: games less than 45 minutes apart, newest session first; over the board games left out', () => {
    const games = [game('a', 0, 1), game('b', 10 * MIN, 1), game('c', 90 * MIN, 1), game('otb', 95 * MIN, 1, [], { source: 'otb' } as Partial<StoredGame>)];
    expect(sessionsOf(games, ['blitz']).map((s) => s.map((g) => g.id))).toEqual([['c'], ['a', 'b']]);
    expect(sessionsOf(games, ['rapid'])).toEqual([]);
  });
  it('the stream picks the same as whole sessions, one session at a time', () => {
    const games = [
      game('a', NOW - 2 * DAY, 0, [0, 500, 520, -800, -820]),
      game('b', NOW - 2 * DAY + 5 * MIN, 1, [20, 30, 60, 80]),
      game('c', NOW - DAY, 0, [], { termination: 'outoftime' } as Partial<StoredGame>),
    ];
    const streamed: string[] = [];
    const s = pickStream(['blitz'], (p) => streamed.push(p.game.id));
    games.forEach(s.add);
    s.done();
    const whole = recentPicks(games, ['blitz'], NOW).flatMap((x) => x.picks.map((p) => p.game.id));
    expect(streamed.sort()).toEqual(whole.sort());
    expect(streamed.sort()).toEqual(['a', 'c']);
  });
  it('to review: the picks not reviewed yet and over the board games, newest first', () => {
    const games = [
      game('old-pick', NOW - 10 * DAY, 0, [0, 500, 520, -800]),
      game('pick', NOW - DAY, 0, [0, 500, 520, -800]),
      game('reviewed-pick', NOW - DAY + 5 * MIN, 0, [0, 500, 520, -800], { reviewedAt: NOW } as Partial<StoredGame>),
      game('not-picked', NOW - DAY + 10 * MIN, 1, [20, 30, 60, 80]),
      game('otb', NOW - 3 * DAY, 0.5, [], { source: 'otb' } as Partial<StoredGame>),
    ];
    expect(reviewQueue(games, ['blitz'], 0, NOW).map((g) => g.id)).toEqual(['pick', 'otb']);
    expect(reviewQueue(games, ['blitz'], 0, NOW, 'pick').map((g) => g.id)).toEqual(['otb']);
  });
  it("the Plan tab's totals count the picks, not every game", () => {
    const games = [
      game('pick', 10 * MIN, 0, [0, 500, 520, -800]),
      game('reviewed-pick', 20 * MIN, 0, [0, 500, 520, -800], { reviewedAt: NOW } as Partial<StoredGame>),
      game('not-picked', 30 * MIN, 1, [20, 30, 60, 80]),
    ];
    const t = planTotals([], games, 0, DAY, ['blitz']);
    expect([t.gamesPlayed, t.gamesReviewed, t.picked, t.toReview]).toEqual([3, 1, 2, ['pick']]);
  });
});
