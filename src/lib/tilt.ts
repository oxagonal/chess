/**
 * Tilt: signs from your latest games that it's time for a break (Noël Studer: play only when you're
 * fresh, decide how many games before you start, and stop after a big blunder or losing on time).
 * Pure — the games come from the database (imported from Lichess / Chess.com).
 */
import type { StoredGame } from './types';
import { DEFAULT_STOP_RULE, SESSION_GAP, samePool, sessionIndexes, stopCheck, stopWords, type SessionGame, type StopRule } from './stopRule';

export { SESSION_GAP, STILL_PLAYING } from './stopRule';

export interface Tilt {
  /** The session's games, newest first (empty: not playing now, but the rule still says stop). */
  session: StoredGame[];
  /** Why it's time for a break, in words. */
  reasons: string[];
  /** All of it as sentences: why, the games since the rule said stop, and for how much longer. */
  words: string;
  /** Your latest game (a note closed stays closed until the next one). */
  latest: StoredGame;
}

/** Lost on time (Lichess "outoftime", Chess.com "timeout"). */
export function lostOnTime(g: StoredGame): boolean {
  return g.userScore === 0 && (g.termination === 'outoftime' || g.termination === 'timeout');
}

/** A game played in one sitting online (not over the board, not a daily / correspondence game): what sessions are made of. */
export function liveOnline(g: Pick<StoredGame, 'source' | 'timeClass'>): boolean {
  return g.source !== 'otb' && g.timeClass !== 'daily' && g.timeClass !== 'correspondence';
}

/** A game as the stop rule sees it. */
export function asSessionGame(g: StoredGame): SessionGame {
  const rating = g.userColor === 'white' ? g.whiteElo : g.blackElo;
  return { at: g.playedAt, score: g.userScore ?? 0.5, lostOnTime: lostOnTime(g), rating, speed: g.timeClass, site: g.source };
}

/** Your current session's warning signs by your stop rule, if you've played recently and there are any. */
export function tiltCheck(games: readonly StoredGame[], now = Date.now(), rule: StopRule = DEFAULT_STOP_RULE): Tilt | undefined {
  const online = games.filter(liveOnline);
  const check = stopCheck(online.map(asSessionGame), rule, now);
  if (!check.reasons.length) return undefined;
  const idx = sessionIndexes(online.map((g) => ({ at: g.playedAt })), now);
  const latest = online.reduce((a, b) => (b.playedAt > a.playedAt ? b : a));
  return { session: idx.map((i) => online[i]), reasons: check.reasons, words: stopWords(check, now), latest };
}

/** Puzzles: misses in a row that call for a breather. */
export const PUZZLE_MISS_STREAK = 3;
/** A miss this quick, right after another miss, is rushing to win it back. */
export const PUZZLE_RUSH_MS = 15_000;

/**
 * Puzzles: the sign, in words, that it's time for a breather — three misses in a row, or a quick miss
 * straight after a miss (the "one more, quickly" urge Studer warns about in games).
 */
export function puzzleTilt(attempts: readonly { win: boolean; ms: number }[]): string | undefined {
  let streak = 0;
  for (let i = attempts.length - 1; i >= 0 && !attempts[i].win; i--) streak++;
  if (streak >= PUZZLE_MISS_STREAK) return `${streak} misses in a row`;
  const n = attempts.length;
  if (streak >= 2 && attempts[n - 1].ms < PUZZLE_RUSH_MS) return `a quick miss (${Math.round(attempts[n - 1].ms / 1000)} s) right after a miss — rushing to win it back`;
  return undefined;
}

/** A playing session gone by (games less than SESSION_GAP apart), oldest game first. */
export interface PastSession {
  games: StoredGame[];
  /** Your stop rule said stop after this game (its index), and why; more games followed it. */
  stopAfter?: number;
  reasons?: string[];
  /** The speed most of its games were, and your rating at it from the first of them to the last, on the site you played most of them on (as stored). */
  speed: string;
  ratingFrom?: number;
  ratingTo?: number;
}

/** Your online games' sessions, oldest first, each with where your stop rule would have said stop. */
export function pastSessions(games: readonly StoredGame[], rule: StopRule): PastSession[] {
  const online = games.filter(liveOnline).sort((a, b) => a.playedAt - b.playedAt);
  const groups: StoredGame[][] = [];
  for (const g of online) {
    const last = groups.at(-1);
    if (last && g.playedAt - last[last.length - 1].playedAt < SESSION_GAP) last.push(g);
    else groups.push([g]);
  }
  return groups.map((list) => {
    const counts = new Map<string, number>();
    for (const g of list) counts.set(g.timeClass, (counts.get(g.timeClass) ?? 0) + 1);
    const speed = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const atSpeed = list.map(asSessionGame).filter((g) => g.speed === speed && g.rating !== undefined);
    const pools = atSpeed.map((g) => atSpeed.filter((x) => samePool(x, g)));
    const rated = pools.reduce((a, b) => (b.length > a.length ? b : a), []);
    const out: PastSession = { games: list, speed };
    if (rated.length >= 2) {
      out.ratingFrom = rated[0].rating;
      out.ratingTo = rated[rated.length - 1].rating;
    }
    // The rule as it would have stood after each game (the session so far), up to the second-to-last.
    for (let i = 0; i < list.length - 1; i++) {
      const check = stopCheck(list.slice(0, i + 1).map(asSessionGame), rule, list[i].playedAt);
      if (check.reasons.length) return { ...out, stopAfter: i, reasons: check.reasons };
    }
    return out;
  });
}
