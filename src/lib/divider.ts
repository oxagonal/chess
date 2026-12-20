/**
 * Where a game's middlegame and endgame start, the way Lichess divides a game for its review (scalachess's
 * Divider, ported): the middlegame at the first position with 10 or fewer pieces besides kings and pawns, a
 * sparse back rank (a side with fewer than 4 of its men on its first rank: its pieces are out), or the armies
 * mixed (pieces of both sides near each other in the other half); the endgame at the first with 6 or fewer.
 * Indices are into the list of positions given (0: the start). Pure.
 */
import type { Board } from 'chessops/board';
import { SquareSet } from 'chessops/squareSet';

export interface Division {
  /** The first position of the middlegame, if the game got there (before the endgame). */
  middle?: number;
  /** The first position of the endgame, if the game got there. */
  end?: number;
}

const majorsAndMinors = (b: Board) => b.occupied.diff(b.king.union(b.pawn)).size();

// Developed: a side with fewer than 4 of its men on its first rank.
const backrankSparse = (b: Board) => SquareSet.fromRank(0).intersect(b.white).size() < 4 || SquareSet.fromRank(7).intersect(b.black).size() < 4;

function score(y: number, white: number, black: number): number {
  switch (white) {
    case 0:
      return black === 1 ? 1 + y : black === 2 ? (y < 6 ? 2 + (6 - y) : 0) : black === 3 || black === 4 ? (y < 7 ? 3 + (7 - y) : 0) : 0;
    case 1:
      return black === 0 ? 1 + (8 - y) : black === 1 ? 5 + Math.abs(4 - y) : black === 2 ? 4 + (7 - y) : black === 3 ? 5 + (7 - y) : 0;
    case 2:
      return black === 0 ? (y > 2 ? 2 + (y - 2) : 0) : black === 1 ? 4 + (y - 1) : black === 2 ? 7 : 0;
    case 3:
      return black === 0 ? (y > 1 ? 3 + (y - 1) : 0) : black === 1 ? 5 + (y - 1) : 0;
    case 4:
      return black === 0 ? (y > 1 ? 3 + (y - 1) : 0) : 0;
    default:
      return 0;
  }
}

// The 49 overlapping 2×2 squares of the board, bottom row first.
const REGIONS: { set: SquareSet; y: number }[] = [];
for (let y = 0; y < 7; y++)
  for (let x = 0; x < 7; x++) {
    const s = x + 8 * y;
    REGIONS.push({ set: SquareSet.empty().with(s).with(s + 1).with(s + 8).with(s + 9), y: y + 1 });
  }

function mixedness(b: Board): number {
  let acc = 0;
  for (const r of REGIONS) acc += score(r.y, r.set.intersect(b.white).size(), r.set.intersect(b.black).size());
  return acc;
}

export function divide(boards: readonly Board[]): Division {
  const middle = boards.findIndex((b) => majorsAndMinors(b) <= 10 || backrankSparse(b) || mixedness(b) > 150);
  const end = middle >= 0 ? boards.findIndex((b) => majorsAndMinors(b) <= 6) : -1;
  return {
    ...(middle >= 0 && (end < 0 || middle < end) ? { middle } : {}),
    ...(end >= 0 ? { end } : {}),
  };
}
