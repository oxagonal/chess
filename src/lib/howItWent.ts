/**
 * How a game went after the opening, from your side.
 *
 * Its shape (as Chess.com's Game Review once labelled games, from how the evaluation moved over the game): smooth
 * (one side took over and kept it), balanced (close all the way), sudden (close until one move decided it),
 * giveaway (a side that was winning let it go) or wild (the lead changed hands more than once).
 *
 * And were you outplayed, and how? From where the game left your prep (or the opening), down to your win chance's
 * lowest point after, what your moves cost, told apart:
 *   tactical   — a slip whose punishment (the engine's line for them after it) or the win you missed (its line
 *                for you before it) mates or wins material it keeps; or you lost material in the game within a
 *                couple of moves
 *   positional — everything else your moves gave away: a big slip with nothing to win in it (a pawn move that gave
 *                up a square, a trade into a bad ending), and the small losses that add up
 * Outplayed means your positional losses alone come to OUTPLAYED points of win chance or more (whatever tactics did
 * besides): what a model game helps with (the plans), where tactics are the puzzles' job (Win back). Pure.
 */
import type { Position } from 'chessops/chess';
import { playUci, startPos, type Color } from './chess';
import { lineWins, pointsFor } from './lineGain';
import { winFor, type GameReview } from './review';

/** What decided it: tactics, one positional mistake, or small positional losses adding up. */
export type HowItWent = 'tactic' | 'positional' | 'gradual';

export type Shape = 'smooth' | 'balanced' | 'sudden' | 'giveaway' | 'wild';

export interface GameTurn {
  /** Where it's measured from (the ply), your win chance there, its lowest after and where. */
  from: number;
  start: number;
  low: number;
  lowAt: number;
  /** start − low. */
  drop: number;
  /** What your moves gave away on the way down: tactically, and positionally (points of win chance). */
  tactical: number;
  positional: number;
  how: HowItWent;
  /** Your biggest slip on the way down (a move that lost SLIP or more), and whether it was tactical. */
  biggest?: { ply: number; loss: number; tactic: boolean };
  /** The game's shape after the opening (gameShape). */
  shape: Shape;
}

/** Your positional losses after the opening coming to at least this (points of win chance) is being outplayed. */
export const OUTPLAYED = 20;
/** One move losing this much of your win chance is a slip (less is being squeezed). */
export const SLIP = 12;
/** Material lost in the game (points) within TAKEN_BACK plies of a slip that makes it tactical, whatever the engine's line. */
const MATERIAL = 2;
const TAKEN_BACK = 4;

/** The game's positions as it was played (positions[i]: before move i), as far as its moves play. */
function positionsOf(ucis: readonly string[]): Position[] {
  const out: Position[] = [startPos()];
  for (const u of ucis) {
    const r = playUci(out[out.length - 1], u);
    if (!r) break;
    out.push(r.pos);
  }
  return out;
}

/**
 * How it went from `from` (the ply where your game left your prep, or the opening's end), or undefined where
 * the review doesn't cover it. `review.lines` (the engine's best line at each position) tells tactics; without
 * them, material lost in the game does.
 */
export function howItWent(review: Pick<GameReview, 'evals' | 'best' | 'lines'>, ucis: readonly string[], you: Color, from: number): GameTurn | undefined {
  const positions = positionsOf(ucis);
  const n = Math.min(review.evals.length, positions.length);
  if (from >= n - 1 || !review.evals[from]) return undefined;
  // Your win chance at each position (an unevaluated one carries the last on).
  let last = winFor(review.evals[from]!, you);
  const wc: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = review.evals[i];
    if (e) last = winFor(e, you);
    wc.push(i < from ? NaN : last);
  }
  const start = wc[from];
  let low = start;
  let lowAt = from;
  for (let i = from + 1; i < n; i++)
    if (wc[i] < low) {
      low = wc[i];
      lowAt = i;
    }
  // Your moves on the way down: what each lost, and the slips among them, tactical or not.
  const yours = (ply: number) => (ply % 2 === 0) === (you === 'white');
  // The tactical slips' cost; the rest of the fall is positional (small losses that add up are each within the
  // engine's noise, but not together: the fall from start to low counts them, and the other side's slips with them).
  let tactical = 0;
  let biggest: GameTurn['biggest'];
  let biggestPositional = 0;
  for (let ply = from; ply < lowAt; ply++) {
    if (!yours(ply)) continue;
    const loss = wc[ply] - wc[ply + 1];
    if (loss < SLIP) continue;
    const tactic = slipIsTactical(review, ucis, positions, ply, you);
    if (tactic) tactical += loss;
    else biggestPositional = Math.max(biggestPositional, loss);
    if (!biggest || loss > biggest.loss) biggest = { ply, loss, tactic };
  }
  tactical = Math.min(tactical, start - low);
  const positional = Math.max(0, start - low - tactical);
  const how: HowItWent = tactical > positional ? 'tactic' : biggestPositional >= positional / 2 ? 'positional' : 'gradual';
  return { from, start, low, lowAt, drop: start - low, tactical, positional, how, ...(biggest ? { biggest } : {}), shape: gameShape(wc.slice(from)) };
}

/** Outplayed: your positional losses after the opening came to OUTPLAYED or more (whatever tactics did besides). */
export const outplayed = (t: GameTurn | undefined) => !!t && t.positional >= OUTPLAYED;

/** Ahead: this much win chance or more (and behind: this much less than an even game). */
const AHEAD = 65;
/** Clearly winning. */
const WINNING = 80;
/** One move swinging the win chance this far is a game decided at a stroke. */
const STROKE = 30;

/**
 * The game's shape from your win chance after the opening (`wc`, one a position): wild when the lead changed hands
 * twice or more; a giveaway when a side was clearly winning and didn't end ahead; balanced when it stayed close
 * (no one ahead) to the end; sudden when one move took it from close to decided; else smooth (a side took over and
 * kept it).
 */
export function gameShape(wc: readonly number[]): Shape {
  if (wc.length < 2) return 'balanced';
  const side = (w: number) => (w >= AHEAD ? 1 : w <= 100 - AHEAD ? -1 : 0);
  let leader = 0;
  let changes = 0;
  for (const w of wc) {
    const s = side(w);
    if (s && s !== leader) {
      if (leader) changes++;
      leader = s;
    }
  }
  const end = wc[wc.length - 1];
  const youWon = wc.some((w) => w >= WINNING);
  const theyWon = wc.some((w) => w <= 100 - WINNING);
  if (changes >= 2) return 'wild';
  if ((youWon && end < AHEAD - 15) || (theyWon && end > 100 - AHEAD + 15)) return 'giveaway';
  if (wc.every((w) => side(w) === 0)) return 'balanced';
  // Decided at a stroke: one move from close to clearly decided.
  for (let i = 1; i < wc.length; i++) if (side(wc[i - 1]) === 0 && Math.abs(wc[i] - wc[i - 1]) >= STROKE && (wc[i] >= WINNING || wc[i] <= 100 - WINNING)) return 'sudden';
  return 'smooth';
}

/**
 * A slip of yours at `ply` was tactical: the engine's best line for them after it mates or wins material it keeps
 * (they could punish it), or its best line for you before it does (you missed a win), or you lost material in the
 * game within a couple of moves.
 */
function slipIsTactical(review: Pick<GameReview, 'best' | 'lines'>, ucis: readonly string[], positions: readonly Position[], ply: number, you: Color): boolean {
  const punish = review.lines?.[ply + 1];
  if (punish?.length && positions[ply + 1] && lineWins(positions[ply + 1], punish)) return true;
  const missed = review.lines?.[ply];
  if (missed?.length && review.best[ply] !== ucis[ply] && lineWins(positions[ply], missed)) return true;
  const before = pointsFor(positions[ply], you);
  const after = positions[Math.min(positions.length - 1, ply + 1 + TAKEN_BACK)];
  return before - pointsFor(after, you) >= MATERIAL;
}
