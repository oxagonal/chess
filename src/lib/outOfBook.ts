/**
 * Out of book: what to do when a game leaves your lines by a move you don't know. Not theory: a read
 * of the position by five factors (Advice Cabinet, "The Problem With Opening Theory"): material,
 * king safety, piece activity, the center and pawn structure — define who has what, then attack your
 * opponent's advantages and build on your own. Used by game review's "Work it out" and the Out of
 * book exercise. Pure: no DOM, no database, no network.
 */
import type { Color } from './chess';
import type { RepGraph } from './graph';
import type { MoveStat, PositionStats } from './types';

export const FACTORS = ['Material', 'King safety', 'Piece activity', 'Center', 'Pawn structure'] as const;
export type Factor = (typeof FACTORS)[number];
/** Who a factor favors: you, neither, or them. */
export type Side = 'you' | 'even' | 'them';
export type Read = Partial<Record<Factor, Side>>;

const SIDE_WORD: Record<Side, string> = { you: 'you', even: 'even', them: 'them' };

/** "Material even · Center them. Plan: hit the center with ...c5" (what's set of the read, and the plan). */
export function readText(read: Read, plan: string): string {
  const parts = FACTORS.filter((f) => read[f]).map((f) => `${f} ${SIDE_WORD[read[f]!]}`);
  const p = plan.trim();
  return [parts.length ? `${parts.join(' · ')}.` : '', p ? `Plan: ${p}` : ''].filter(Boolean).join(' ');
}

/**
 * How good your move is next to the engine's best, from the centipawns you gave up (your point of
 * view, mates as big scores): within half a pawn is good — a sound move out of book, not the one
 * move — within 1.2 pawns playable, more a mistake.
 */
export type Verdict = 'good' | 'playable' | 'mistake';
export const GOOD_CP = 50;
export const PLAYABLE_CP = 120;
export function verdictOf(lostCp: number): Verdict {
  return lostCp <= GOOD_CP ? 'good' : lostCp <= PLAYABLE_CP ? 'playable' : 'mistake';
}

/** A rare reply: an opponent move not in your lines, played in enough games to be a real human move. */
export interface RareReply {
  move: MoveStat;
  /** Its share of the games in the position, and of all games (with how often the position comes up). */
  share: number;
  reach: number;
}

/** At least this many games: a move people actually play, not a one-off. */
export const MIN_GAMES = 20;
/** At most this share of the position's games: a rare move, not one of the main replies. */
export const MAX_SHARE = 0.06;

/**
 * The opponent's rare replies in a position of your lines (their turn): moves your lines don't have
 * (and that don't transpose into them), in at least MIN_GAMES games, at most MAX_SHARE of the position's
 * games, and rarer overall than your goal (`reachHere`: how often the position comes up; `goal`: 1 in N).
 */
export function rareReplies(stats: PositionStats, graph: RepGraph, key: string, reachHere: number, goal: number, keyAfter: (uci: string) => string | undefined): RareReply[] {
  const total = stats.total || stats.moves.reduce((n, m) => n + m.white + m.draws + m.black, 0);
  if (!total) return [];
  const out: RareReply[] = [];
  for (const m of stats.moves) {
    const games = m.white + m.draws + m.black;
    const share = games / total;
    if (games < MIN_GAMES || share > MAX_SHARE) continue;
    if (graph.edge(key, m.san)) continue;
    const after = keyAfter(m.uci);
    if (!after || graph.has(after)) continue;
    const reach = reachHere * share;
    if (reach * goal >= 1) continue;
    out.push({ move: m, share, reach });
  }
  return out;
}

/** Pick one of `items`, the chance of each in proportion to its weight (`rnd`: 0 ≤ x < 1). */
export function pickWeighted<T>(items: readonly T[], weight: (x: T) => number, rnd: number): T | undefined {
  const total = items.reduce((t, x) => t + Math.max(0, weight(x)), 0);
  if (total <= 0) return items[0];
  let at = rnd * total;
  for (const x of items) {
    at -= Math.max(0, weight(x));
    if (at < 0) return x;
  }
  return items[items.length - 1];
}

/** The engine's evaluation (White's point of view, mates as big scores) from your side's. */
export const forYou = (score: number, color: Color) => (color === 'white' ? score : -score);
