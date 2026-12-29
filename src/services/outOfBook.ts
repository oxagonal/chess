/**
 * Out of book (lib/outOfBook): the engine's best moves for a position — Lichess's cloud analysis when
 * it has one, else a quick Stockfish search in the browser — and positions for the exercise: from your
 * lines, an opponent's rare reply (Lichess games at your rating) that takes you out of them.
 */
import { db } from '../db/db';
import { getSettings, repTarget } from '../db/settings';
import { COLORS } from '../db/scopes';
import { trainable, unionGraph } from '../lib/chapters';
import { keyOf, playUci, posFromFen, type Color } from '../lib/chess';
import { forYou, pickWeighted, rareReplies, verdictOf, type RareReply, type Verdict } from '../lib/outOfBook';
import type { Score } from '../lib/review';
import { analyseOnce, cloudLines, evalScore, type EngineLine } from './engine';
import { fetchExplorer } from './explorer';
import { lichessParams } from './coverage';
import { sideBySide } from './tactics';

/** Depth of the Stockfish search when the cloud has nothing: quick, still enough to tell a sound move from a bad one. */
const LOCAL_DEPTH = 16;

/** The engine's best moves in a position (White's point of view), best first: at most `n`. */
export async function bestMoves(key: string, n = 3, signal?: AbortSignal): Promise<EngineLine[]> {
  const cloud = await cloudLines(key, signal).catch(() => undefined);
  if (cloud?.length) return cloud.slice(0, n);
  return analyseOnce(key, LOCAL_DEPTH, n);
}

/** What a move is worth (White's point of view, mates as big scores): from `lines` when it's there, else a search of just it. */
export async function moveScore(key: string, uci: string, lines: readonly EngineLine[]): Promise<number | undefined> {
  const known = lines.find((l) => l.moves[0] === uci);
  if (known) return evalScore(known.eval);
  const own = await analyseOnce(key, LOCAL_DEPTH - 2, 1, [uci]);
  return own[0] ? evalScore(own[0].eval) : undefined;
}

/** Your move where a game left your lines, next to Stockfish's: both evaluations (White's view), and how it does. */
export interface Judged {
  mine: Score;
  best: { uci: string; score: Score };
  verdict: Verdict;
}

/**
 * How `uci` does at `key` for `you`. From the game's review where it has the answer (`review`: its best move there, and
 * the game's own with what came of it), else both moves looked at together. Undefined when nothing can say.
 */
export async function judgeMove(
  key: string,
  uci: string,
  you: Color,
  review: { best?: { uci: string; score: Score }; played?: { uci: string; score: Score } },
): Promise<Judged | undefined> {
  const judged = (mine: Score, best: Judged['best']): Judged => {
    const behind = forYou(evalScore(best.score), you) - forYou(evalScore(mine), you);
    // (Yours comes out ahead, looked at together deeper than the review went: it's the best move, not second to a worse one.)
    return { mine, best: behind < 0 ? { uci, score: mine } : best, verdict: best.uci === uci ? 'good' : verdictOf(behind) };
  };
  if (review.best?.uci === uci) return judged(review.best.score, review.best);
  if (review.best && review.played?.uci === uci) return judged(review.played.score, review.best);
  const lines = review.best ? undefined : await bestMoves(key, 3);
  const top = review.best?.uci ?? lines?.[0]?.moves[0];
  if (!top) return undefined;
  const known = lines?.find((l) => l.moves[0] === uci);
  if (known) return judged(known.eval, { uci: top, score: lines![0].eval });
  const both = await sideBySide(key, uci, top);
  return both && judged(both.mine, { uci: top, score: both.best });
}

/** A position for the exercise: your lines up to it, their rare reply, and how often it comes up. */
export interface OutOfBookPosition {
  color: Color;
  /** The moves to the position (your lines, then their rare reply), and the position after them (your move). */
  sans: string[];
  key: string;
  reply: RareReply;
  /** Your goal (1 in N) for that color. */
  goal: number;
}

/** Positions of your lines this common or more are where the rare replies are looked for. */
const MIN_REACH = 1 / 3000;
/** Tries at finding one before giving up (each is a question to the explorer, unless it's cached). */
const TRIES = 12;

/** One position for the exercise, from either color (undefined: none found — no lines, or the explorer can't be reached). */
export async function findOutOfBook(signal?: AbortSignal, rnd: () => number = Math.random): Promise<OutOfBookPosition | undefined> {
  const settings = await getSettings();
  const [reps, moves, runs] = await Promise.all([db.repertoires.toArray(), db.moves.toArray(), db.coverage.toArray()]);
  const colorOf = new Map(reps.map((r) => [r.id, r.color]));
  const sides = COLORS.flatMap((color) => {
    const graph = unionGraph(color, trainable(color, moves.filter((m) => colorOf.get(m.repId) === color)));
    const run = runs.find((r) => r.repId === color);
    if (!graph.size || !run) return [];
    // Their turn, in your lines, common enough: where a rare reply would take you out of book.
    const spots = [...graph.reachableKeys()].filter((k) => !graph.isMyTurn(k) && (k === graph.root || (run.probs[k] ?? 0) >= MIN_REACH));
    const goal = settings.scopeTargets[color] ?? repTarget(undefined, settings);
    return spots.length ? [{ color, graph, run, spots, goal }] : [];
  });
  if (!sides.length) return undefined;
  const params = lichessParams(settings);
  for (let t = 0; t < TRIES; t++) {
    if (signal?.aborted) return undefined;
    const side = sides[Math.floor(rnd() * sides.length)];
    const reachOf = (k: string) => (k === side.graph.root ? 1 : (side.run.probs[k] ?? 0));
    const key = pickWeighted(side.spots, (k) => Math.sqrt(reachOf(k)), rnd());
    if (!key) continue;
    const path = side.graph.pathTo(key);
    if (!path) continue;
    const stats = await fetchExplorer(params, key, signal, 'low').catch(() => undefined);
    if (!stats) continue;
    const pos = posFromFen(key);
    if (!pos) continue;
    const keyAfter = (uci: string) => {
      const r = playUci(pos, uci);
      return r ? keyOf(r.pos) : undefined;
    };
    const replies = rareReplies(stats, side.graph, key, reachOf(key), side.goal, keyAfter);
    const reply = pickWeighted(replies, (x) => x.share, rnd());
    if (!reply) continue;
    const after = keyAfter(reply.move.uci);
    if (!after) continue;
    return { color: side.color, sans: [...path.map((m) => m.san), reply.move.san], key: after, reply, goal: side.goal };
  }
  return undefined;
}

