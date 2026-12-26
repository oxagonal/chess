/**
 * What Maia's net reads and says (services/maia runs it): a position as numbers, and which of its answers is which
 * move. Maia-3 (CSSLab, University of Toronto) says how likely each move is for a human of a given rating. It sees
 * the board as the side to move does: for Black everything is turned over and the colors swap. With the position it
 * gets the seven before it, which is worth 2 or 3 moves in 100 (measured on Lichess games); without them the
 * position itself stands in, as at the start of a game.
 *
 * The order of all this is the net's own and has to be exact: a mistake here doesn't fail, it gives believable
 * nonsense. src/test/maia.test.ts holds it to positions checked against the authors' net.
 */
import { toLichessRating, type RatingPool } from './ratings';

/** Positions the net reads: the one asked about and the seven before it. */
export const MAIA_POSITIONS = 8;
/** What the net answers with: a score for each from-square and to-square, then the promotions. */
export const MAIA_SCORES = 64 * 64 + 256;

/** The browser cache the net is kept in on this device. */
export const MAIA_CACHE = 'tabiya-maia';

const PIECES = 'pnbrqk';
const PROMOTIONS = 'qrbn';

/**
 * The positions as the net reads them, oldest first: 64 squares each (a1, b1 … h8, from the side to move's point of
 * view), 0 for an empty one, 1–6 for its own pawn, knight, bishop, rook, queen, king and 7–12 for the other side's.
 * `before`: the positions on the way here (keys or FENs, the nearest last); fewer than seven and the first fills in.
 */
export function maiaBoards(key: string, before: readonly string[] = []): Uint8Array {
  const known = [...before.slice(-(MAIA_POSITIONS - 1)), key];
  const out = new Uint8Array(MAIA_POSITIONS * 64);
  const missing = MAIA_POSITIONS - known.length;
  for (let i = 0; i < MAIA_POSITIONS; i++) {
    if (i > 0 && i <= missing) out.copyWithin(i * 64, 0, 64);
    else fillBoard(out.subarray(i * 64, (i + 1) * 64), known[Math.max(0, i - missing)]);
  }
  return out;
}

function fillBoard(out: Uint8Array, key: string) {
  const [placement, turn] = key.split(' ');
  // (Each position from the side to move in it, so they alternate.)
  const black = turn === 'b';
  placement.split('/').forEach((row, down) => {
    let file = 0;
    for (const c of row) {
      if (c >= '1' && c <= '8') {
        file += Number(c);
        continue;
      }
      const lower = c.toLowerCase();
      const own = (c === lower) === black;
      out[(black ? down : 7 - down) * 8 + file++] = PIECES.indexOf(lower) + (own ? 1 : 7);
    }
  });
}

/** Where a move's score is in the net's answer. `uci`: standard (castling is the king's move, e1g1). */
export function maiaIndex(uci: string, black: boolean): number {
  const file = (i: number) => uci.charCodeAt(i) - 97;
  const rank = (i: number) => (black ? 56 - uci.charCodeAt(i) : uci.charCodeAt(i) - 49);
  const promotion = PROMOTIONS.indexOf(uci[4] ?? ' ');
  if (promotion >= 0) return 64 * 64 + (file(0) * 8 + file(2)) * 4 + promotion;
  return (rank(1) * 8 + file(0)) * 64 + rank(3) * 8 + file(2);
}

/** The scores of the legal moves as shares of 1 (the net scores moves that aren't legal too: those are left out). */
export function maiaShares(scores: ArrayLike<number>): number[] {
  const top = Math.max(...Array.from(scores));
  const e = Array.from(scores, (v) => Math.exp(v - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

/** "46%", "3%", "<1%". */
export const shareText = (share: number): string => (share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);

/** The ratings to choose from: Lichess ones (blitz: the games Maia learned from), as far as it had games enough. */
export const MAIA_RATINGS: readonly number[] = Array.from({ length: 21 }, (_, i) => 600 + i * 100);

/** Your own rating as one of Maia's, from the settings the explorer's rating bands come from. */
export function yourMaiaRating(s: { rating: number; ratingPool: RatingPool }): number {
  const r = Math.round(toLichessRating(s.rating, s.ratingPool) / 100) * 100;
  return Math.min(MAIA_RATINGS[MAIA_RATINGS.length - 1], Math.max(MAIA_RATINGS[0], r || 1500));
}
