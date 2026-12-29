import { describe, expect, it } from 'vitest';
import { checkSession, keptRule, lookBack, sessions } from '../lib/lookback';
import { weekStart } from '../lib/plan';
import type { StoredGame } from '../lib/types';

const MIN = 60_000;
let n = 0;
const game = (at: number, score: number, rating?: number, extra: Partial<StoredGame> = {}): StoredGame =>
  ({
    id: `g${++n}`,
    source: 'lichess',
    account: 'me',
    url: '',
    white: 'me',
    black: 'X',
    whiteElo: rating,
    userColor: 'white',
    result: '*',
    userScore: score,
    timeClass: 'blitz',
    rated: true,
    playedAt: at,
    sans: [],
    ...extra,
  }) as StoredGame;
const rule = { games: 5, losses: 3, drop: 0, onTime: false };

describe('look back', () => {
  const t0 = weekStart(Date.UTC(2026, 10, 25)) + 10 * 60 * MIN; // a Wednesday-ish morning

  it('splits games into sessions and finds where the rule said stop, and what came after', () => {
    const s1 = [0, 0, 0, 1, 0].map((sc, i) => game(t0 + i * 10 * MIN, sc));
    const s2 = [1, 0.5].map((sc, i) => game(t0 + 300 * MIN + i * 10 * MIN, sc));
    const ss = sessions([...s2, ...s1, game(t0, 1, undefined, { source: 'otb' })]);
    expect(ss.map((s) => s.length)).toEqual([5, 2]);
    // Three losses in a row after game 3: then two more games, 1 point.
    expect(checkSession(ss[0], rule)).toMatchObject({ stopAfter: 3, playedOn: 2, pointsAfter: 1, points: 1 });
    expect(checkSession(ss[1], rule)).toEqual({ games: ss[1], playedOn: 0, pointsAfter: 0, points: 1.5 });
  });

  it('puts it together week by week, with ratings and how keeping the rule went', () => {
    const games = [
      ...[0, 0, 0, 0].map((sc, i) => game(t0 + i * 10 * MIN, sc, 2000 - i * 8)),
      game(t0 - 7 * 1440 * MIN, 1, 2050),
      game(t0 - 7 * 1440 * MIN + 10 * MIN, 1, 2058),
    ];
    const looks = lookBack([], games, { weeks: 2, now: t0 + 60 * MIN, speeds: ['blitz'], rule });
    expect(looks.map((w) => [w.games, w.points, w.sessions.length])).toEqual([
      [4, 0, 1],
      [2, 2, 1],
    ]);
    expect(looks[0].ratings).toEqual([{ speed: 'blitz', site: 'lichess', games: 4, from: 2000, to: 1976 }]);
    // Each site has its own rating.
    const both = lookBack([], [...games, game(t0 + 45 * MIN, 1, 1700, { source: 'chesscom' }), game(t0 + 55 * MIN, 1, 1708, { source: 'chesscom' })], { weeks: 1, now: t0 + 60 * MIN, speeds: ['blitz'], rule });
    expect(both[0].ratings).toEqual([
      { speed: 'blitz', site: 'lichess', games: 4, from: 2000, to: 1976 },
      { speed: 'blitz', site: 'chesscom', games: 2, from: 1700, to: 1708 },
    ]);
    expect(looks[0].totals.by.games).toBeGreaterThan(0); // the games count as play
    expect(keptRule(looks)).toEqual({ sessions: 2, stopped: 1, playedOn: 1, gamesAfter: 1, pointsAfter: 0, gamesBefore: 5, pointsBefore: 2 });
  });
});
