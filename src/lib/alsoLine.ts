import type { Color } from './chess';

/**
 * The Engine box's extra row: the move people play most that Stockfish doesn't list, searched on its own. Its number and
 * its place among Stockfish's lines only mean something once its search is about as deep as theirs: a move alone is
 * searched quicker, and at depth 14 a drawn endgame's sixth-best move said −0.41 beside five lines at depth 28 saying
 * −0.05 to −0.15, as if it were the best move there.
 */

/** Never shallower than this, however shallow the lines (their first few depths still change a lot). */
export const ALSO_FROM_DEPTH = 14;
/** As deep as the lines, give or take this much: from one depth to the next their numbers barely change. */
const ALSO_SLACK = 2;

export interface Scored {
  /** From White's side, in centipawns (services/engine's evalScore). */
  score: number;
  depth: number;
}

/**
 * Where the row goes among Stockfish's `lines` (best first; `lines.length` is under them all), and whether its number
 * can stand there. Deep enough, it goes by its number, as the lines do. Not yet, it stays under them, and a number that
 * says it's better than one of them isn't shown: Stockfish has looked deeper and put it below them.
 */
export function placeAlso(lines: readonly Scored[], also: Scored, turn: Color): { at: number; sure: boolean } {
  if (also.depth < ALSO_FROM_DEPTH) return { at: lines.length, sure: false };
  const sign = turn === 'white' ? 1 : -1;
  const above = lines.findIndex((l) => sign * also.score > sign * l.score);
  if (above < 0) return { at: lines.length, sure: true };
  return also.depth >= Math.min(...lines.map((l) => l.depth)) - ALSO_SLACK ? { at: above, sure: true } : { at: lines.length, sure: false };
}
