/**
 * Finish it: after a puzzle that ends in a clear edge, play on against Stockfish for up to 15 of your
 * moves and convert it. Judged by the result: done once it's overwhelming (+15 for two of its replies
 * running, or a forced mate), or with the edge kept for all 15 moves; slipped once the edge is gone. The
 * move where it slipped (the biggest drop) comes back as a missed puzzle: find the move that kept it. Pure.
 */
import type { Chess } from 'chessops/chess';
import { puzzleStart, type LichessPuzzle } from './puzzle';
import { whiteSide, type PracticalVerdict } from './endgame';
import { playUci, type Color } from './chess';
import { tokenizeMoveText } from './pgn';

/** Centipawns, yours: a clear edge to finish, overwhelming, kept, gone; and the least drop that's a slip worth a card. */
export const FINISH = { MOVES: 15, CLEAR: 200, CRUSH: 1500, KEEP: 150, GONE: 50, SLIP: 100, WON: 600 } as const;

/** Is there a clear edge to finish (yours, centipawns; a mate ±10000)? */
export const worthFinishing = (cp: number | undefined) => cp !== undefined && cp >= FINISH.CLEAR;

/** Where a puzzle's solution ends, and the moves there from its game's start (SAN). */
export function puzzleEnd(p: LichessPuzzle): { pos: Chess; sans: string[] } | undefined {
  const st = puzzleStart(p);
  if (!st) return undefined;
  const sans = tokenizeMoveText(p.game.pgn).slice(0, p.puzzle.initialPly + 1);
  let pos = st.pos;
  for (const uci of p.puzzle.solution) {
    const played = playUci(pos, uci);
    if (!played) return undefined;
    pos = played.pos;
    sans.push(played.san);
  }
  return { pos, sans };
}

/**
 * The verdict after one of Stockfish's replies: `evals` its evaluations of the positions you left it
 * (yours), `yourMoves` how many you've played.
 */
export function finishVerdict(evals: readonly number[], yourMoves: number, you: Color): PracticalVerdict | undefined {
  if (!evals.length) return undefined;
  const last = evals[evals.length - 1];
  const prev = evals.length > 1 ? evals[evals.length - 2] : undefined;
  const pawns = (cp: number) => (Math.abs(cp) >= 10_000 ? 'a forced mate' : whiteSide(you === 'white' ? cp : -cp));
  if (last >= 10_000) return { result: 'done', why: `Finished: there's a forced mate now.` };
  if (last >= FINISH.CRUSH && prev !== undefined && prev >= FINISH.CRUSH) return { result: 'done', why: `Finished: it's overwhelming now (${pawns(last)}).` };
  if (last < FINISH.GONE || (last < FINISH.KEEP && prev !== undefined && prev < FINISH.KEEP)) return { result: 'slipped', why: `The edge is gone (${pawns(last)}).` };
  if (yourMoves >= FINISH.MOVES) return { result: 'done', why: `${FINISH.MOVES} moves and still clearly better (${pawns(last)}): finished.` };
  return undefined;
}

/**
 * Which of your moves let it slip: the biggest drop from the evaluation before it (the one after your
 * last move, or the start's) to the one after it, if one dropped at least FINISH.SLIP. Above FINISH.WON
 * it's won either way: +9 to +8 is no slip. An index into your moves.
 */
export function slipIndex(start: number, evals: readonly number[]): number | undefined {
  let worst: number | undefined;
  let drop = FINISH.SLIP - 1;
  evals.forEach((e, k) => {
    const before = k === 0 ? start : evals[k - 1];
    const d = Math.min(before, FINISH.WON) - Math.min(e, FINISH.WON);
    if (d > drop) {
      drop = d;
      worst = k;
    }
  });
  return worst;
}

/**
 * The slip as a puzzle to solve again: its game's moves on to the position before your move (`sans`,
 * from the start), Stockfish's move there the answer.
 */
export function slipPuzzle(from: LichessPuzzle, sans: readonly string[], best: string, k: number): LichessPuzzle {
  return {
    game: { id: from.game.id, pgn: sans.join(' '), ...(from.game.players ? { players: from.game.players } : {}) },
    puzzle: { id: `${FINISH_PREFIX}${from.puzzle.id}-${k}`, rating: from.puzzle.rating, solution: [best], themes: [], initialPly: sans.length - 1 },
  };
}

export const FINISH_PREFIX = 'finish-';
export const isFinishPuzzle = (p: LichessPuzzle) => p.puzzle.id.startsWith(FINISH_PREFIX);
