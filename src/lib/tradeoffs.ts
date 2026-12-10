/**
 * Weighing your moves against each other, the way you choose them: how you'd score with a move at your
 * level (following your own lines after it, and the database's results where they end), how much the
 * engine says it gives up, and what it costs to learn (the moves you'd need to know under it, to your
 * coverage goal). Chessbook rolls these into three 1–99 scores for a whole repertoire; here they stay
 * side by side, as tradeoffs: a gambit can score well at your level and give up a pawn, a sound line
 * can take twice the moves to know, and a move you play on purpose for practical chances is fine.
 * Pure: the database results and the engine's evaluations come from outside.
 */
import { playUci, posFromFen, turnOfKey, type Color } from './chess';
import type { RepGraph } from './graph';
import { breather, myShares } from './coverage';
import type { PositionStats, RepMove } from './types';

export interface Results {
  white: number;
  draws: number;
  black: number;
}

/** A score from few games is pulled toward the one around it as if it had this many more games. */
export const PRIOR_GAMES = 30;
/** Moves within this many centipawns of the engine's best count as just as good (its own noise). */
export const NOISE_CP = 10;
/** A move giving up at least this much (centipawns) is pointed out: you may want to know why you play it. */
export const NOTABLE_LOSS = 40;
/** Evaluations are capped at this before they're compared: +7 or +5 makes no difference to a game. */
const CAP_CP = 500;

export const gamesOf = (r: Results) => r.white + r.draws + r.black;

/** Your score (0–1) from these results, as `color`: wins plus half the draws. */
export function scoreFor(r: Results, color: Color): number | undefined {
  const n = gamesOf(r);
  if (n <= 0) return undefined;
  return ((color === 'white' ? r.white : r.black) + r.draws / 2) / n;
}

/** `score` from `n` games, pulled toward `prior` (see PRIOR_GAMES): a move tried 4 times tells little. */
export function shrink(score: number | undefined, n: number, prior: number, k = PRIOR_GAMES): number {
  if (score === undefined || n <= 0) return prior;
  return (score * n + prior * k) / (n + k);
}

/** A move's result at your level, as `color`, pulled toward the position's own result. */
export function moveScore(stats: PositionStats | undefined, san: string, color: Color, around = 0.5): number | undefined {
  if (!stats || stats.total <= 0) return undefined;
  const here = shrink(scoreFor(stats, color), stats.total, around);
  const ms = stats.moves.find((m) => m.san === san);
  return ms ? shrink(scoreFor(ms, color), gamesOf(ms), here) : undefined;
}

export interface Weighed {
  /** Your expected score (0–1) at your level: your moves where you have them, the database's results where your lines end. */
  score: number;
  /** Your moves under it that come up at least as often as your goal (as if you always played it). */
  know: number;
  /** Of those, the ones you've learned. */
  learned: number;
  /** Different replies of theirs you've answered that come up that often. */
  replies: number;
  /** Replies that come up that often with no answer of yours yet, and line ends that still need a move. */
  open: number;
}

export interface WeighOptions {
  color: Color;
  /** How often the start position comes up (0–1): with `threshold`, how deep to follow. */
  reach: number;
  /** Your coverage goal (1 in N games): positions rarer than this are left to the database's result. */
  threshold: number;
  /** The result to fall back on where nothing's known (the move's own database result, say). */
  prior: number;
  isLearned?: (m: RepMove) => boolean;
  signal?: AbortSignal;
}

export type StatsLookup = (key: string) => Promise<PositionStats | undefined>;

/**
 * Follow your lines from `key`: at your moves as often as you play each (myShares), at theirs as often
 * as the database has each reply — into your answer where you have one, else the reply's own result.
 * Positions rarer than your goal aren't followed (their result in the database stands for what's
 * after). Counts what there is to know on the way.
 */
export async function weighFrom(graph: RepGraph, key: string, stats: StatsLookup, opts: WeighOptions): Promise<Weighed> {
  const know = new Set<string>();
  const learned = new Set<string>();
  const replies = new Set<string>();
  const open = new Set<string>();
  const onPath = new Set<string>();
  const common = (w: number) => opts.reach * w >= opts.threshold * (1 - 1e-9);
  // A walk from the start goes through all your lines: let the page answer in between.
  const breathe = breather();

  const mine = (k: string) => graph.childrenOf(k).filter((m) => m.mine && !m.noTrain);

  const yourTurn = async (k: string, w: number, prior: number): Promise<number> => {
    const kids = mine(k);
    if (!kids.length) {
      if (common(w) && !isOver(k)) open.add(k);
      return prior;
    }
    if (common(w)) {
      for (const m of kids) {
        know.add(`${k}|${m.san}`);
        if (opts.isLearned?.(m)) learned.add(`${k}|${m.san}`);
      }
    }
    const shares = myShares(kids);
    let s = 0;
    for (let i = 0; i < kids.length; i++) s += shares[i] * (await visit(kids[i].toKey, w * shares[i], prior));
    return s;
  };

  const theirTurn = async (k: string, w: number, prior: number): Promise<number> => {
    const st = await stats(k);
    if (!st || st.total <= 0) {
      // Nothing known here: your answers (if any) evenly, else the result so far.
      const kids = graph.childrenOf(k);
      if (!kids.length) return prior;
      let s = 0;
      for (const m of kids) s += (await visit(m.toKey, w / kids.length, prior)) / kids.length;
      return s;
    }
    const here = shrink(scoreFor(st, opts.color), st.total, prior);
    if (!common(w)) return here;
    let s = 0;
    let mass = 0;
    for (const ms of st.moves) {
      const n = gamesOf(ms);
      if (!n) continue;
      const f = n / st.total;
      const theirs = shrink(scoreFor(ms, opts.color), n, here);
      const edge = graph.edge(k, ms.san);
      // A reply you haven't saved that lands in your lines (a transposition) counts as answered.
      const toKey = edge?.toKey ?? (common(w * f) ? landsIn(graph, k, ms.uci) : undefined);
      if (common(w * f)) {
        if (toKey) replies.add(`${k}|${ms.san}`);
        else open.add(`${k}|${ms.san}`);
      }
      s += f * (toKey ? await visit(toKey, w * f, theirs) : theirs);
      mass += f;
    }
    // Games that end here, or go on with moves too rare to be listed.
    return s + Math.max(0, 1 - mass) * here;
  };

  const visit = async (k: string, w: number, prior: number): Promise<number> => {
    await breathe();
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (onPath.has(k)) return prior;
    onPath.add(k);
    try {
      return turnOfKey(k) === opts.color ? await yourTurn(k, w, prior) : await theirTurn(k, w, prior);
    } finally {
      onPath.delete(k);
    }
  };

  const score = await visit(key, 1, opts.prior);
  return { score, know: know.size, learned: learned.size, replies: replies.size, open: open.size };
}

/** The position after `uci`, if your lines have it (else undefined). */
function landsIn(graph: RepGraph, key: string, uci: string): string | undefined {
  const pos = posFromFen(key);
  const r = pos ? playUci(pos, uci) : undefined;
  return r && graph.has(r.key) && graph.childrenOf(r.key).length ? r.key : undefined;
}

function isOver(key: string): boolean {
  const pos = posFromFen(key);
  return !pos || pos.isEnd();
}

/* ------------------------------------------------------------ the engine */

export interface EngineEval {
  /** Centipawns, White's point of view. */
  cp?: number;
  /** Mate in N (positive: White mates). */
  mate?: number;
}

/** An evaluation for the side `mover`, capped (see CAP_CP); a mate counts as the cap. */
export function capped(e: EngineEval, mover: Color): number {
  const white = e.mate !== undefined ? (e.mate > 0 ? CAP_CP : -CAP_CP) : Math.max(-CAP_CP, Math.min(CAP_CP, e.cp ?? 0));
  return mover === 'white' ? white : -white;
}

/**
 * How much a move gives up (centipawns, ≥ 0, after the NOISE_CP allowance): the best line's evaluation
 * in the position against the move's own — from the position's lines when the move is among them, else
 * the best of the lines in the position after it (`after`, the opponent to move).
 */
export function lossOf(lines: readonly (EngineEval & { uci: string })[], uci: string, mover: Color, after?: readonly EngineEval[]): number | undefined {
  if (!lines.length) return undefined;
  const best = Math.max(...lines.map((l) => capped(l, mover)));
  const own = lines.find((l) => l.uci === uci);
  // After your move it's their turn: their best reply is the worst for you.
  const mine = own ? capped(own, mover) : after?.length ? Math.min(...after.map((l) => capped(l, mover))) : undefined;
  if (mine === undefined) return undefined;
  return Math.max(0, best - mine - NOISE_CP);
}

/** "best", "gives up 0.4" — what a loss reads as. */
export function lossLabel(loss: number): string {
  return loss <= 0 ? 'as good as the best' : `gives up ${(loss / 100).toFixed(1)}`;
}

/* -------------------------------------------------------- your positions */

export interface YourMoveAt {
  move: RepMove;
  /** How often the position comes up (the coverage run's). */
  prob: number;
  /** The way there. */
  path: string[];
}

/**
 * Your moves in a graph at positions that come up at least as often as `threshold`, likeliest first
 * (the ones worth checking with the engine). Under `from` only, when given.
 */
export function yourCommonMoves(graph: RepGraph, probs: Readonly<Record<string, number>>, threshold: number, from?: string): YourMoveAt[] {
  const under = from ? reachableFrom(graph, from) : undefined;
  const out: YourMoveAt[] = [];
  for (const [key, kids] of graph.children) {
    if (!graph.isMyTurn(key) || (under && !under.has(key))) continue;
    const p = probs[key] ?? 0;
    if (p < threshold * (1 - 1e-9)) continue;
    const path = graph.pathTo(key);
    if (!path) continue;
    for (const m of kids) if (m.mine && !m.noTrain) out.push({ move: m, prob: p, path: path.map((x) => x.san) });
  }
  return out.sort((a, b) => b.prob - a.prob || a.path.length - b.path.length);
}

function reachableFrom(graph: RepGraph, from: string): Set<string> {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) for (const m of graph.childrenOf(stack.pop()!)) if (!seen.has(m.toKey)) seen.add(m.toKey), stack.push(m.toKey);
  return seen;
}

/**
 * The engine's bar for where your lines end, an FM's rule of thumb: with White a line should end at
 * least level (not below −0.3 for you); with Black, no worse than about +1 for White. Your centipawns.
 */
export const END_BAR: Record<Color, number> = { white: -30, black: -100 };

/** The end of one of your lines (after your move: their turn, nothing of theirs after it). */
export interface LineEndAt {
  key: string;
  /** How often it comes up (the coverage run's). */
  prob: number;
  /** The way there. */
  path: string[];
  /** Your move into it. */
  last: RepMove;
  /** Your move on the way marked as played on purpose (a gambit, practical chances), the last one if several. */
  purpose?: RepMove;
}

/**
 * Where your lines end (after your move), under `from` when given, at positions that come up at least as
 * often as `threshold`: likeliest first. Ends on your move are gaps, not ends (counted as open).
 */
export function yourCommonEnds(graph: RepGraph, probs: Readonly<Record<string, number>>, threshold: number, from?: string): LineEndAt[] {
  const keys = from ? reachableFrom(graph, from) : graph.reachableKeys();
  const out: LineEndAt[] = [];
  for (const key of keys) {
    if (graph.isMyTurn(key) || graph.childrenOf(key).length) continue;
    const p = probs[key] ?? 0;
    if (p < threshold * (1 - 1e-9)) continue;
    const path = graph.pathTo(key);
    const last = path?.at(-1);
    if (!path || !last?.mine) continue;
    out.push({ key, prob: p, path: path.map((m) => m.san), last, purpose: [...path].reverse().find((m) => m.mine && m.onPurpose) });
  }
  return out.sort((a, b) => b.prob - a.prob || a.path.length - b.path.length);
}

/** A line end checked against END_BAR: `cp` your centipawns there (undefined: not looked up yet; null: no evaluation). */
export const belowBar = (cp: number | null | undefined, color: Color): cp is number => cp !== undefined && cp !== null && cp < END_BAR[color];

/**
 * Line ends against the bar (END_BAR): how many there are and were checked, how many fall below it
 * (the lowest for you: `worst`), how many of those you play on purpose (counted apart, not in
 * `below`), and how many have no evaluation to check.
 */
export function endsBelowBar(
  ends: readonly (LineEndAt & { cp?: number | null })[],
  color: Color,
): { below: number; worst: number; onPurpose: number; checked: number; unknown: number; total: number } {
  let below = 0;
  let worst = 0;
  let onPurpose = 0;
  let checked = 0;
  let unknown = 0;
  for (const e of ends) {
    if (e.cp === null) unknown++;
    if (e.cp === undefined || e.cp === null) continue;
    checked++;
    if (!belowBar(e.cp, color)) continue;
    if (e.purpose) onPurpose++;
    else {
      below++;
      worst = Math.min(worst, e.cp);
    }
  }
  return { below, worst, onPurpose, checked, unknown, total: ends.length };
}

/** Share of answers right (anything but Again) among reviews, from a review log. */
export function recallRate(log: readonly { rating: number }[]): number | undefined {
  if (!log.length) return undefined;
  return log.filter((l) => l.rating > 1).length / log.length;
}
