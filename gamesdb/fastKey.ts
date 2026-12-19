/**
 * `hashParts(keyOf(pos))` without building the key: the position's fingerprint (src/lib/otbExplorer.ts) worked
 * out straight from the board's bitboards, character by character, with no FEN string and no copy of the
 * position. The Lichess export (gamesdb/lichess.ts) fingerprints a month's 2.7 billion positions; through
 * `keyOf` (a FEN for each, then the string cut to its first four fields) that took three quarters of its time.
 *
 * It must give exactly the app's fingerprints (the app looks positions up by `positionFile(keyOf(pos))`), so
 * it writes what `makeFen` would: the board, the side to move, the castling rights (as `makeCastlingFen`), and
 * the en passant square only when a capture there is legal (as `toSetup`). src/test/lichessIndex.test.ts
 * checks it against `hashParts(keyOf(pos))` over whole games.
 */
import type { Position } from 'chessops/chess';
import { makeCastlingFen } from 'chessops/fen';
import { pawnAttacks } from 'chessops/attacks';
import type { SquareSet } from 'chessops/squareSet';

/** The board's squares as FEN characters (0: empty), a8 first: reused, one position at a time. */
const cells = new Uint8Array(64);
const place = (set: SquareSet, white: SquareSet, upper: number) => {
  // Squares 0..63 are a1..h8; a FEN reads a8..h1, so square s goes to index (7 - rank) * 8 + file.
  let lo = set.lo;
  while (lo) {
    const s = 31 - Math.clz32(lo & -lo);
    cells[((7 - (s >> 3)) << 3) | (s & 7)] = white.lo & (1 << s) ? upper : upper + 32;
    lo &= lo - 1;
  }
  let hi = set.hi;
  while (hi) {
    const b = 31 - Math.clz32(hi & -hi);
    const s = b + 32;
    cells[((7 - (s >> 3)) << 3) | (s & 7)] = white.hi & (1 << b) ? upper : upper + 32;
    hi &= hi - 1;
  }
};

/** The en passant square `makeFen(pos.toSetup())` writes: only when one of the side to move's pawns can legally take there. */
function legalEp(pos: Position): number | undefined {
  const ep = pos.epSquare;
  if (ep === undefined) return undefined;
  const candidates = pos.board.pieces(pos.turn, 'pawn').intersect(pawnAttacks(pos.turn === 'white' ? 'black' : 'white', ep));
  if (candidates.isEmpty()) return undefined;
  const ctx = pos.ctx();
  for (const c of candidates) if (pos.dests(c, ctx).has(ep)) return ep;
  return undefined;
}

/** The key's characters, written here and then hashed in one go. */
const key = new Uint8Array(96);
/** a1, h1, a8, h8 and what makeCastlingFen writes for each, in its order (White's from h to a, then Black's). */
const CORNERS = [
  [7, 75],
  [0, 81],
  [63, 107],
  [56, 113],
] as const;
const has = (set: SquareSet, s: number) => (s < 32 ? set.lo & (1 << s) : set.hi & (1 << (s - 32))) !== 0;

/** `hashParts(keyOf(pos))`, for standard chess. */
export function keyHash(pos: Position): [number, number] {
  const b = pos.board;
  if (b.promoted.nonEmpty()) throw new Error('keyHash: promoted pieces (crazyhouse) are not handled');
  cells.fill(0);
  place(b.pawn, b.white, 80);
  place(b.knight, b.white, 78);
  place(b.bishop, b.white, 66);
  place(b.rook, b.white, 82);
  place(b.queen, b.white, 81);
  place(b.king, b.white, 75);
  let n = 0;
  for (let rank = 0; rank < 8; rank++) {
    let empty = 0;
    for (let i = rank << 3, end = i + 8; i < end; i++) {
      const c = cells[i];
      if (!c) empty++;
      else {
        if (empty) key[n++] = 48 + empty;
        empty = 0;
        key[n++] = c;
      }
    }
    if (empty) key[n++] = 48 + empty;
    key[n++] = rank < 7 ? 47 : 32; // '/', then ' '
  }
  key[n++] = pos.turn === 'white' ? 119 : 98;
  key[n++] = 32;
  const rights = pos.castles.castlingRights;
  if (rights.isEmpty()) key[n++] = 45;
  else if (standardCastling(pos)) {
    for (let i = 0; i < 4; i++) if (has(rights, CORNERS[i][0])) key[n++] = CORNERS[i][1];
  } else {
    const fen = makeCastlingFen(b, rights);
    for (let i = 0; i < fen.length; i++) key[n++] = fen.charCodeAt(i);
  }
  key[n++] = 32;
  const ep = legalEp(pos);
  if (ep === undefined) key[n++] = 45;
  else {
    key[n++] = 97 + (ep & 7);
    key[n++] = 49 + (ep >> 3);
  }
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < n; i++) {
    const c = key[i];
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x01000193) >>> 0;
  }
  return [h1, h2];
}

/**
 * Rights only on the corners, each with its own rook there and the king on its first square: then
 * makeCastlingFen writes K, Q, k, q (the rook is the outermost on its side of the king). Anything else
 * (Chess960-like setups) goes through makeCastlingFen itself.
 */
function standardCastling(pos: Position): boolean {
  const b = pos.board;
  const r = pos.castles.castlingRights;
  if ((r.lo & ~0x81) !== 0 || (r.hi & ~0x81000000) !== 0) return false;
  for (const [s] of CORNERS) {
    if (!has(r, s)) continue;
    const white = s < 32;
    if (!has(b.rook, s) || has(b.white, s) !== white) return false;
    const king = white ? 4 : 60;
    if (!has(b.king, king) || has(b.white, king) !== white) return false;
  }
  return true;
}
