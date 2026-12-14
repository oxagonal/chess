/**
 * The games worth reviewing from a playing session, not all of them: at blitz volume (85 games in a
 * day) reviewing every game doesn't happen, and a pile of 85 only makes you review none. From the
 * computer review's evaluations: a loss after being clearly better, a draw from a win, the biggest
 * swing on one of your moves, a loss on time. Up to PICKS_PER_SESSION a session; the rest count as
 * looked at. Pure.
 */
import type { Color } from './chess';
import { biggestSwingsFor, winChanceOf, type Score } from './review';
import { SESSION_GAP } from './stopRule';
import { liveOnline, lostOnTime } from './tilt';
import type { StoredGame } from './types';

/** Games picked from one session, at most. */
export const PICKS_PER_SESSION = 3;
/** Sessions this recent give picks to review (older ones have had their chance). */
export const PICK_DAYS = 7;
/** A pick needs at least this much reason (see pickReason). */
const MIN_SCORE = 30;
const DAY = 86_400_000;

export interface GamePick {
  game: StoredGame;
  /** Why it's worth reviewing, in a few words ("You were +2.4 and lost"). */
  why: string;
  score: number;
}

/** Your win chance (0–100) in a position, from the engine's evaluation (White's view). */
const yourChance = (s: Score, color: Color) => (color === 'white' ? winChanceOf(s) : 100 - winChanceOf(s));

/** "+2.4", or "winning" for a mate. */
function evalText(s: Score, color: Color): string {
  if (s.mate !== undefined) return 'winning';
  const cp = (color === 'white' ? 1 : -1) * (s.cp ?? 0);
  return `${cp >= 0 ? '+' : '−'}${(Math.abs(cp) / 100).toFixed(1)}`;
}

const moveLabel = (game: StoredGame, ply: number) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}${game.sans[ply] ?? ''}`;

/**
 * Why a game is worth reviewing, if it is: the strongest of its reasons (a loss after being clearly
 * better counts most, then a big swing on one of your moves, a loss on time, a draw from a win; a win
 * despite a big swing counts half). Undefined: nothing much to learn there (or not analyzed yet).
 */
export function pickReason(game: StoredGame): { score: number; why: string } | undefined {
  const color = game.userColor;
  const result = game.userScore;
  const reasons: { score: number; why: string }[] = [];
  if (lostOnTime(game)) reasons.push({ score: 40, why: 'Lost on time' });
  const r = game.review;
  if (r?.evals?.length) {
    let peak = -1;
    let peakAt = -1;
    r.evals.forEach((e, i) => {
      if (!e) return;
      const c = yourChance(e, color);
      if (c > peak) {
        peak = c;
        peakAt = i;
      }
    });
    if (peakAt >= 0 && result === 0 && peak >= 70) reasons.push({ score: 60 + peak, why: `You were ${evalText(r.evals[peakAt]!, color)} and lost` });
    if (peakAt >= 0 && result === 0.5 && peak >= 80) reasons.push({ score: 30 + peak / 2, why: `You were ${evalText(r.evals[peakAt]!, color)} and drew` });
    const swing = biggestSwingsFor(r, color, 1)[0];
    if (swing && swing.loss >= 20) {
      const won = result === 1;
      reasons.push({ score: swing.loss * (won ? 0.5 : 1) + (result === 0 ? 20 : 0), why: `${won ? 'Won despite a' : 'A'} big swing at ${moveLabel(game, swing.ply)}` });
    }
  }
  const best = reasons.sort((a, b) => b.score - a.score)[0];
  return best && best.score >= MIN_SCORE ? best : undefined;
}

/** A session's picks, most worth it first. */
export function sessionPicks(games: readonly StoredGame[], max = PICKS_PER_SESSION): GamePick[] {
  return games
    .flatMap((game) => {
      const r = pickReason(game);
      return r ? [{ game, ...r }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

/** A computer review that's done (the background check, or opening the game). */
export const analyzed = (g: StoredGame) => !!g.review && g.review.complete !== false;

export interface SessionPicks {
  /** The session's games, oldest first. */
  games: StoredGame[];
  picks: GamePick[];
  /** How many of its games the computer has looked at. */
  analyzedCount: number;
}

/** Your online games at the speeds you train at, in sessions (games less than SESSION_GAP apart), newest session first. */
export function sessionsOf(games: readonly StoredGame[], speeds: readonly string[]): StoredGame[][] {
  const online = games.filter((g) => liveOnline(g) && speeds.includes(g.timeClass)).sort((a, b) => a.playedAt - b.playedAt);
  const out: StoredGame[][] = [];
  for (const g of online) {
    const last = out[out.length - 1];
    if (last && g.playedAt - last[last.length - 1].playedAt < SESSION_GAP) last.push(g);
    else out.push([g]);
  }
  return out.reverse();
}

/**
 * Picks for games coming in one by one, oldest first, holding one session at a time (a year of games
 * isn't held in memory). `onPick` gets each session's picks, oldest game first; call done() at the end.
 */
export function pickStream(speeds: readonly string[], onPick: (p: GamePick) => void): { add: (g: StoredGame) => void; done: () => void } {
  let cur: StoredGame[] = [];
  const flush = () => {
    for (const p of sessionPicks(cur).sort((a, b) => a.game.playedAt - b.game.playedAt)) onPick(p);
    cur = [];
  };
  return {
    add(g) {
      if (!liveOnline(g) || !speeds.includes(g.timeClass)) return;
      const last = cur[cur.length - 1];
      if (last && g.playedAt - last.playedAt >= SESSION_GAP) flush();
      cur.push(g);
    },
    done: flush,
  };
}

/** The last PICK_DAYS' sessions with their picks, newest first. */
export function recentPicks(games: readonly StoredGame[], speeds: readonly string[], now: number, days = PICK_DAYS): SessionPicks[] {
  return sessionsOf(
    games.filter((g) => now - g.playedAt < days * DAY),
    speeds,
  ).map((s) => ({ games: s, picks: sessionPicks(s), analyzedCount: s.filter(analyzed).length }));
}

/**
 * What's left to review, newest first: the recent sessions' picks you haven't reviewed, and your
 * over-the-board games (you enter those on purpose: each one counts). `except`: the game you're on.
 */
export function reviewQueue(games: readonly StoredGame[], speeds: readonly string[], cutoff: number, now: number, except?: string): StoredGame[] {
  const inRange = games.filter((g) => g.playedAt >= cutoff);
  const picked = recentPicks(inRange, speeds, now).flatMap((s) => s.picks.map((p) => p.game));
  const otb = inRange.filter((g) => g.source === 'otb');
  return [...picked, ...otb].filter((g) => !g.reviewedAt && g.id !== except).sort((a, b) => b.playedAt - a.playedAt);
}
