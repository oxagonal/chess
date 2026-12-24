/**
 * Playing a model game through, the thinking way (Noël Studer: think first, write it down, then compare): a guess
 * is scored by Stockfish against the game's move, so a move about as good counts too; and at 3 to 5 key moments
 * the game stops for your evaluation and plan in a line (and, if you like, the opponent's idea) before you see
 * what was played and Stockfish's line beside your words. Pure.
 */
import type { Position } from 'chessops/chess';
import { parseSquare } from 'chessops/util';
import { playSan, startPos, type Color } from './chess';
import { winChanceOf, type Score } from './review';

/**
 * A guess counts as good when Stockfish rates it within this much win chance (0–100, for the side moving) of the
 * game's move, or better: less than Lichess's inaccuracy (5 points). Around level that's about half a pawn; in a
 * position already clearly better for one side, a little more.
 */
export const GOOD_GUESS = 5;

/** How a guess compares with the game's move, from Stockfish's evaluations after each (White's view). */
export function judgeGuess(game: Score | undefined, guess: Score | undefined, mover: Color): { good: boolean; loss: number } | undefined {
  if (!game || !guess) return undefined;
  const win = (s: Score) => (mover === 'white' ? winChanceOf(s) : 100 - winChanceOf(s));
  const loss = win(game) - win(guess);
  return { good: loss <= GOOD_GUESS, loss };
}

/* ------------------------------------------------------------------ stops */

/**
 * Why the game stops. `threat`: the opponent threatens mate in one (a moment that's anything but quiet); `step` and
 * `moment`: your moves spread over the game when it has too few key moments, `step` only when it really is quiet
 * (not in check, no capture or check just played, no threat), else `moment`.
 */
export type StopKind = 'start' | 'break' | 'their-break' | 'reroute' | 'swing' | 'threat' | 'step' | 'moment';

export interface Stop {
  /** The ply of your move it stops before. */
  ply: number;
  kind: StopKind;
}

/** At least this many, at most this many stops a game (fewer only when the game is short). */
export const MIN_STOPS = 3;
export const MAX_STOPS = 5;
/** Stops are at least this many plies apart (three moves each). */
export const STOP_GAP = 6;
/** The opponent's move swung the evaluation this much (win chance): a moment to make use of. */
export const STOP_SWING = 10;

const WEIGHT: Record<StopKind, number> = { threat: 3.5, break: 3, swing: 2.5, 'their-break': 2, reroute: 2, start: 1, step: 0, moment: 0 };

/**
 * The side not to move could mate in one if it were its turn: its threat, the move you must meet. (Not while the
 * side to move is in check: then there's no passing the move to see it, and the check is what's in the air.)
 */
export function threatensMate(pos: Position): boolean {
  if (pos.isCheck()) return false;
  const them = pos.clone();
  them.turn = pos.turn === 'white' ? 'black' : 'white';
  them.epSquare = undefined;
  for (const [from, dests] of them.allDests()) {
    for (const to of dests) {
      const promotes = them.board.get(from)?.role === 'pawn' && (to >> 3 === 0 || to >> 3 === 7);
      const after = them.clone();
      after.play({ from, to, ...(promotes ? { promotion: 'queen' as const } : {}) });
      // (A check first: cheap, and most moves aren't one.)
      if (after.isCheck() && after.isCheckmate()) return true;
    }
  }
  return false;
}

/** A spread-out stop that's quiet: not in check, no threat, and the move just played wasn't a capture or a check. */
function isQuiet(pos: Position, justPlayed: string | undefined): boolean {
  return !pos.isCheck() && !(justPlayed && /[x+#]/.test(justPlayed)) && !threatensMate(pos);
}

/** A pawn break: a pawn capture, or a pawn move that then attacks an enemy pawn (a lever). */
export function isPawnBreak(before: Position, san: string): boolean {
  if (!/^[a-h]/.test(san)) return false;
  if (san.includes('x')) return true;
  const r = playSan(before, san);
  if (!r) return false;
  const to = parseSquare(r.uci.slice(2, 4));
  if (to === undefined) return false;
  const mover = before.turn;
  const dir = mover === 'white' ? 8 : -8;
  const file = to & 7;
  for (const df of [-1, 1]) {
    if (file + df < 0 || file + df > 7) continue;
    const sq = to + dir + df;
    if (sq < 0 || sq > 63) continue;
    const p = r.pos.board.get(sq);
    if (p && p.role === 'pawn' && p.color !== mover) return true;
  }
  return false;
}

/** A piece move as the position search counts it: its letter and destination ("Nd5", "Re1"). */
export function pieceTarget(san: string): string | undefined {
  const s = san.replace(/[+#!?]/g, '');
  if (!/^[NBRQK]/.test(s)) return undefined;
  return `${s[0]}${s.slice(-2)}`;
}

/**
 * The game's stops: before 3 to 5 of your moves, at the key moments. In order of weight: your pawn breaks, an
 * evaluation swing on the opponent's move just before (when the game has engine evaluations), the opponent's
 * break you now answer, and a piece going where strong players' pieces go with these pawns (`targets`, from the
 * position search's next-8-moves counts: "Nd5"). At least STOP_GAP plies apart; when the game has fewer key
 * moments, the start (where guessing begins) and evenly spaced moves of yours make up the three.
 */
export function pickStops(g: { sans: readonly string[]; start: number; color: Color; targets?: ReadonlySet<string>; evals?: readonly (Score | null | undefined)[] }): Stop[] {
  const { sans, start, color } = g;
  const mine = (p: number) => (p % 2 === 0) === (color === 'white');
  const cands: Stop[] = [];
  let pos: Position = startPos();
  const positions: Position[] = [pos];
  for (let i = 0; i < sans.length; i++) {
    const r = playSan(pos, sans[i]);
    if (!r) break;
    pos = r.pos;
    positions.push(pos);
  }
  const last = positions.length - 1;
  for (let p = start; p < last; p++) {
    if (!mine(p)) continue;
    const kinds: StopKind[] = [];
    if (isPawnBreak(positions[p], sans[p])) kinds.push('break');
    const ev = g.evals;
    const a = ev?.[p - 1];
    const b = ev?.[p];
    if (a && b && Math.abs(winChanceOf(b) - winChanceOf(a)) >= STOP_SWING) kinds.push('swing');
    if (p - 1 >= start && isPawnBreak(positions[p - 1], sans[p - 1])) kinds.push('their-break');
    const t = pieceTarget(sans[p]);
    if (t && g.targets?.has(t)) kinds.push('reroute');
    if (threatensMate(positions[p])) kinds.push('threat');
    if (kinds.length) cands.push({ ply: p, kind: kinds.sort((x, y) => WEIGHT[y] - WEIGHT[x])[0] });
  }
  const chosen: Stop[] = [];
  const fits = (p: number) => chosen.every((c) => Math.abs(c.ply - p) >= STOP_GAP);
  for (const c of [...cands].sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind] || x.ply - y.ply)) {
    if (chosen.length >= MAX_STOPS) break;
    if (fits(c.ply)) chosen.push(c);
  }
  // Too few key moments: the start, then your moves spread over the rest.
  const yours: number[] = [];
  for (let p = start; p < last; p++) if (mine(p)) yours.push(p);
  if (chosen.length < MIN_STOPS && yours.length && fits(yours[0])) chosen.push({ ply: yours[0], kind: 'start' });
  for (let k = 1; chosen.length < MIN_STOPS && k < 8; k++) {
    for (let j = 1; j <= k && chosen.length < MIN_STOPS; j++) {
      const p = yours[Math.round((j * (yours.length - 1)) / (k + 1))];
      if (p !== undefined && fits(p)) chosen.push({ ply: p, kind: isQuiet(positions[p], sans[p - 1]) ? 'step' : 'moment' });
    }
  }
  return chosen.sort((x, y) => x.ply - y.ply);
}

/** What a stop asks about, in a few words. */
export const STOP_WHY: Record<StopKind, string> = {
  start: 'where the game is yours to guess',
  break: 'a pawn break is in the air',
  'their-break': 'they just broke with a pawn',
  reroute: 'a piece is about to find its square',
  swing: 'their last move changed the evaluation',
  threat: 'they threaten mate',
  step: 'a quiet moment',
  moment: 'a moment to take stock',
};

/** Your evaluation at a stop (always from White's side, like every evaluation in the app). */
export type EvalGuess = 'white+' | 'white' | 'level' | 'black' | 'black+';
export const EVAL_GUESSES: { key: EvalGuess; label: string; symbol: string }[] = [
  { key: 'white+', label: 'White clearly better', symbol: '+−' },
  { key: 'white', label: 'White slightly better', symbol: '±' },
  { key: 'level', label: 'About level', symbol: '=' },
  { key: 'black', label: 'Black slightly better', symbol: '∓' },
  { key: 'black+', label: 'Black clearly better', symbol: '−+' },
];

/** Stockfish's evaluation in the same five words (White's side): level within 0.5, clearly from 1.5. */
export function evalWords(s: Score): EvalGuess {
  if (s.mate !== undefined) return s.mate > 0 ? 'white+' : 'black+';
  const cp = s.cp ?? 0;
  if (cp >= 150) return 'white+';
  if (cp >= 50) return 'white';
  if (cp <= -150) return 'black+';
  if (cp <= -50) return 'black';
  return 'level';
}

/** What you wrote at a stop (kept with the model game, by the ply of the move it stopped before). */
export interface StopNote {
  kind: StopKind;
  eval?: EvalGuess;
  plan?: string;
  /** The opponent's idea, if you guessed it. */
  theirs?: string;
  /** Stockfish there (White's view) and its line's first moves (SAN). */
  engine?: Score;
  line?: string[];
  at: number;
}
