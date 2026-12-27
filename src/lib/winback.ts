/**
 * Your points to win back: what a game cost, the way soccer counts expected goals. Three numbers a
 * game, all from the computer review's win chances (Lichess's curve, winChanceOf) and counted after the
 * opening (Lichess's division of the game):
 *
 * - points dropped: the best result you had in reach minus the result (a win in reach at 70%+ for two of
 *   your moves in a row, with 15 seconds or more on your clock; a draw at 40%+);
 * - expected points dropped: every bit of win chance your moves gave away, summed (always more than you
 *   can save: nobody plays like the engine);
 * - to win back: only the big slips (0.10 of a point or more, Lichess's mistake), not in a position
 *   already lost, not with under 10 seconds left, at most a point a game. The realistic target.
 *
 * Par is your opponents' "to win back" under the same rule in the same games: players of your level.
 * Pure.
 */
import { divide, type Division } from './divider';
import { playSan, startPos, type Color } from './chess';
import { swings, winChanceOf, withLiveEvals, type GameReview, type Judgement, type Score } from './review';
import type { Position } from 'chessops/chess';
import type { StoredGame } from './types';
import type { EndgameProgress } from './endgame';

/** A big slip: at least this much win chance (0–100) lost by one move. */
export const SLIP = 10;
/** Already lost before the move (your win chance below this): every move loses there. */
export const LOST = 30;
/** Under this many seconds on your clock: time trouble, counted apart (not a moment to solve). */
export const SCRAMBLE = 10;
/** A win in reach: your win chance at least this… */
export const WIN_IN_REACH = 70;
/** …a draw in reach: at least this… */
export const DRAW_IN_REACH = 40;
/** …for two of your moves in a row, with at least this many seconds on your clock (when the game has clocks). */
export const REACH_CLOCK = 15;
/** Par and the slips line need this many analyzed games before they mean anything. */
export const PAR_MIN_GAMES = 30;

export type Phase = 'opening' | 'middlegame' | 'endgame';
/** Where a slip's points went: its phase, or the clock when you had under 10 seconds. */
export type Bucket = Phase | 'clock';

export interface Slip {
  /** The move's index in the game. */
  ply: number;
  /** What it cost, in points (win chance / 100). */
  value: number;
  before: Score;
  after: Score;
  phase: Phase;
  /** Your clock before the move (seconds), when the game has clocks. */
  clock?: number;
  /** Under SCRAMBLE seconds. */
  scramble: boolean;
  /** Counts toward "to win back": after the opening, with time on your clock. */
  counts: boolean;
}

export interface MeasureInput {
  /** evals[i]: the position before move i (White's view). */
  evals: readonly (Score | null)[];
  best?: readonly (string | null)[];
  played?: readonly (string | null)[];
  you: Color;
  /** 1, 0.5 or 0 for you. */
  userScore?: number;
  /** Seconds left after each move. */
  clocks?: readonly number[];
  division: Division;
}

export interface GamePoints {
  /** The first move counted (the end of the opening). */
  from: number;
  /** The best result you had in reach after the opening. */
  inReach: number;
  /** Points dropped: inReach − your result (0 when you got it). */
  raw: number;
  /** Expected points dropped: every move's loss of win chance, summed (in points). */
  expected: number;
  /** Your big slips (in a position not already lost), including the opening's and the ones in time trouble. */
  slips: Slip[];
  /** The counted slips' value, at most 1. */
  toWinBack: number;
  /** The same two for your opponent. */
  oppExpected: number;
  oppToWinBack: number;
}

const sideOf = (ply: number): Color => (ply % 2 === 0 ? 'white' : 'black');
const winOf = (s: Score, side: Color) => (side === 'white' ? winChanceOf(s) : 100 - winChanceOf(s));

/** Your clock before move `ply` (from the clocks left after each move). */
export function clockBefore(clocks: readonly number[] | undefined, ply: number): number | undefined {
  return clocks?.length && ply >= 2 ? clocks[ply - 2] : undefined;
}

/** The phase a move is played in (by the position before it). */
export function phaseOf(division: Division, ply: number): Phase {
  if (division.end !== undefined && ply >= division.end) return 'endgame';
  if (division.middle !== undefined && ply >= division.middle) return 'middlegame';
  // A game the division never took out of the opening (a short one) counts as middlegame throughout.
  return division.middle === undefined && division.end === undefined ? 'middlegame' : 'opening';
}

/** Where counting starts: the middlegame, else the endgame, else the first move. */
export const countFrom = (division: Division) => division.middle ?? division.end ?? 0;

/** Win chance (0–100) a move lost for its mover (0 for the engine's own move or a gain). */
function lossAt(input: MeasureInput, ply: number): number | undefined {
  const a = input.evals[ply];
  const b = input.evals[ply + 1];
  if (!a || !b) return undefined;
  const mover = sideOf(ply);
  const drop = winOf(a, mover) - winOf(b, mover);
  if (input.best?.[ply] && input.played?.[ply] === input.best[ply]) return 0;
  return Math.max(0, drop);
}

/** The best result you had in reach after the opening: 1, 0.5 or 0. */
export function bestInReach(input: MeasureInput): number {
  const from = countFrom(input.division);
  const yourTurns: number[] = [];
  for (let ply = from; ply < input.evals.length; ply++) {
    if (sideOf(ply) !== input.you) continue;
    const s = input.evals[ply];
    const clock = clockBefore(input.clocks, ply);
    yourTurns.push(s && (clock === undefined || clock >= REACH_CLOCK) ? winOf(s, input.you) : -1);
  }
  const twoInARow = (min: number) => yourTurns.some((w, i) => w >= min && (yourTurns[i + 1] ?? -1) >= min);
  return twoInARow(WIN_IN_REACH) ? 1 : twoInARow(DRAW_IN_REACH) ? 0.5 : 0;
}

/** One side's expected points dropped and big slips. */
function sideSlips(input: MeasureInput, side: Color): { expected: number; slips: Slip[] } {
  const from = countFrom(input.division);
  let expected = 0;
  const slips: Slip[] = [];
  for (let ply = 0; ply + 1 < input.evals.length; ply++) {
    if (sideOf(ply) !== side) continue;
    const loss = lossAt(input, ply);
    if (loss === undefined) continue;
    if (ply >= from) expected += loss / 100;
    const before = input.evals[ply]!;
    if (loss < SLIP || winOf(before, side) < LOST) continue;
    const clock = clockBefore(input.clocks, ply);
    const scramble = clock !== undefined && clock < SCRAMBLE;
    slips.push({ ply, value: loss / 100, before, after: input.evals[ply + 1]!, phase: phaseOf(input.division, ply), ...(clock !== undefined ? { clock } : {}), scramble, counts: ply >= from && !scramble });
  }
  return { expected, slips };
}

const capped = (slips: readonly Slip[]) => Math.min(1, slips.filter((s) => s.counts).reduce((t, s) => t + s.value, 0));

export function measureGame(input: MeasureInput): GamePoints {
  const mine = sideSlips(input, input.you);
  const theirs = sideSlips(input, input.you === 'white' ? 'black' : 'white');
  const inReach = bestInReach(input);
  return {
    from: countFrom(input.division),
    inReach,
    raw: input.userScore === undefined ? 0 : Math.max(0, inReach - input.userScore),
    expected: mine.expected,
    slips: mine.slips,
    toWinBack: capped(mine.slips),
    oppExpected: theirs.expected,
    oppToWinBack: capped(theirs.slips),
  };
}

/** Where the points went over many games: each bucket's share of your big slips' value. */
export function whereWent(games: readonly Pick<GamePoints, 'slips'>[]): { bucket: Bucket; value: number; share: number }[] {
  const total: Record<Bucket, number> = { opening: 0, middlegame: 0, endgame: 0, clock: 0 };
  for (const g of games) for (const s of g.slips) total[s.scramble ? 'clock' : s.phase] += s.value;
  const sum = Object.values(total).reduce((a, b) => a + b, 0);
  return (Object.keys(total) as Bucket[]).map((bucket) => ({ bucket, value: total[bucket], share: sum ? total[bucket] / sum : 0 })).sort((a, b) => b.value - a.value);
}

/**
 * Big slips a game against par (your opponents, same rule, same games), oldest game first: the averages
 * and a rolling line. undefined until PAR_MIN_GAMES games.
 */
export function parLine(games: readonly Pick<GamePoints, 'toWinBack' | 'oppToWinBack'>[], window = PAR_MIN_GAMES): { you: number; par: number; games: number; line: { you: number; par: number }[] } | undefined {
  if (games.length < PAR_MIN_GAMES) return undefined;
  const avg = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const line: { you: number; par: number }[] = [];
  for (let i = window; i <= games.length; i++) {
    const part = games.slice(i - window, i);
    line.push({ you: avg(part.map((g) => g.toWinBack)), par: avg(part.map((g) => g.oppToWinBack)) });
  }
  return { you: avg(games.map((g) => g.toWinBack)), par: avg(games.map((g) => g.oppToWinBack)), games: games.length, line };
}

/** A moment's state, from its spaced card: won back after two cold solves in a row. */
export type MomentState = 'none' | 'open' | 'once' | 'won';
export function momentState(card: { streak: number; retired?: boolean; letGo?: number } | undefined): MomentState {
  // (One a clean start let go isn't coming back, and wasn't solved.)
  if (!card || card.letGo) return 'none';
  if (card.retired || card.streak >= 2) return 'won';
  return card.streak >= 1 ? 'once' : 'open';
}

/** Whether the endgame has a move of yours to win back (not one you resigned or agreed a draw in). */
export const endgameHasMove = (e: Pick<EndgameProgress, 'game'>): boolean => !!e.game && e.game.kind !== 'resigned' && e.game.kind !== 'agreed';

/**
 * What the move an endgame from your game starts from was: what the game's computer review calls it, so its mark is
 * the one in the game; with no word from it, ??, since it gave the win or the draw away.
 */
export function endgameJudgement(e: Pick<EndgameProgress, 'game'>, game: Pick<StoredGame, 'review'> | undefined): Judgement {
  const said = game?.review && endgameHasMove(e) ? swings(game.review).find((s) => s.ply === e.game!.ply)?.judgement : undefined;
  return said ?? 'blunder';
}

const RANK: Record<MomentState, number> = { none: 0, open: 1, once: 2, won: 3 };
/**
 * A move with both a card to solve and its endgame to play out: won back either way (playing it out takes finding
 * the move first), so what counts is whichever is further along. True when that's the endgame.
 */
export const endgameAhead = (card: { streak: number; retired?: boolean; letGo?: number }, endgame: { streak: number }): boolean => RANK[momentState(endgame)] > RANK[momentState(card)];

/** A game's points by state: won back, solved once, still to win back (never more than its toWinBack). */
export function tally(toWinBack: number, slips: readonly { value: number; counts: boolean; state: MomentState }[]): { won: number; once: number; left: number } {
  const sum = (st: MomentState) => slips.filter((s) => s.counts && s.state === st).reduce((t, s) => t + s.value, 0);
  const won = Math.min(toWinBack, sum('won'));
  const once = Math.min(toWinBack - won, sum('once'));
  return { won, once, left: Math.max(0, toWinBack - won - once) };
}

/* ------------------------------------------------------------- from a stored game */

export interface Replay {
  positions: Position[];
  ucis: string[];
  division: Division;
  review?: GameReview;
}

/** A game's positions, moves and division, with the review and what the Stockfish box found merged. */
export function replayOf(game: StoredGame): Replay {
  const positions: Position[] = [startPos()];
  const ucis: string[] = [];
  for (const san of game.sans) {
    const r = playSan(positions[positions.length - 1], san);
    if (!r) break;
    ucis.push(r.uci);
    positions.push(r.pos);
  }
  const review = withLiveEvals(game.review, game.liveEvals, game.sans.length + 1, ucis, game.bestLines);
  return { positions, ucis, division: divide(positions.map((p) => p.board)), review };
}

/** Your result: 1, 0.5 or 0 (undefined for a game still going). */
export function scoreOf(game: Pick<StoredGame, 'userScore' | 'result' | 'userColor'>): number | undefined {
  if (game.userScore !== undefined) return game.userScore;
  if (game.result === '1/2-1/2') return 0.5;
  if (game.result === '*') return undefined;
  return (game.result === '1-0') === (game.userColor === 'white') ? 1 : 0;
}

/** The three numbers and the slips of an analyzed game. */
export function gamePoints(game: StoredGame, replay: Replay = replayOf(game)): GamePoints | undefined {
  if (!replay.review) return undefined;
  return measureGame({ evals: replay.review.evals, best: replay.review.best, played: replay.ucis, you: game.userColor, userScore: scoreOf(game), clocks: game.clocks, division: replay.division });
}

/** "0.70", "1", "0" */
export const fmtPoints = (x: number) => (Math.abs(x - Math.round(x)) < 0.005 ? String(Math.round(x)) : x.toFixed(2));
