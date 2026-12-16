/**
 * The classic endgame drills set up differently each time after the first, so you learn the idea and
 * not one position: mirrored, moved along the files, played with the colors swapped, with a piece
 * elsewhere on its line, or (the mates) with the pieces anywhere. Each drill says what it allows
 * (EndgameDrill.vary); services/endgames checks a candidate with the tablebase before it's used.
 * Pure: no tablebase here.
 */
import { Board } from 'chessops/board';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { SquareSet } from 'chessops/squareSet';
import { makeSquare, parseSquare } from 'chessops/util';
import type { Piece, Square } from 'chessops/types';

/** How a drill may be set up differently. */
export interface Vary {
  /** Mirrored left to right (a-file ↔ h-file). */
  mirror?: boolean;
  /** Moved this many files left (negative) or right, at most. */
  shift?: [number, number];
  /** With the colors swapped: you play the other side, the board turned round. */
  flip?: boolean;
  /** A piece in the textbook position may stand on one of these squares instead. */
  slide?: Record<string, string[]>;
  /**
   * The pieces anywhere (the mates): the defending king near the middle and the kings apart, at least
   * `minDtm` plies from mate with best play.
   */
  random?: { minDtm: number };
}

/** A way of turning a position (and the squares a hint names). */
export interface Transform {
  shift: number;
  mirror: boolean;
  flip: boolean;
}
export const SAME: Transform = { shift: 0, mirror: false, flip: false };

/** Where a square goes: moved along the files, then mirrored, then (colors swapped) turned. */
export function mapSquare(sq: Square, t: Transform): Square | undefined {
  let file = (sq & 7) + t.shift;
  if (file < 0 || file > 7) return undefined;
  if (t.mirror) file = 7 - file;
  const rank = t.flip ? 7 - (sq >> 3) : sq >> 3;
  return rank * 8 + file;
}

/**
 * A drill's text with the squares and files it names in braces (`{c4}`, `{a}-file`) moved like the
 * position; undefined if one would fall off the board.
 */
export function mapText(text: string, t: Transform): string | undefined {
  let off = false;
  const out = text.replace(/\{([a-h])([1-8])?\}/g, (_, f: string, r?: string) => {
    const sq = mapSquare(parseSquare(`${f}${r ?? '1'}`)!, t);
    if (sq === undefined) {
      off = true;
      return '';
    }
    return r ? makeSquare(sq) : makeSquare(sq)[0];
  });
  return off ? undefined : out;
}

const opposite = (c: 'white' | 'black') => (c === 'white' ? 'black' : 'white');

/** A legal position (not over) from pieces and the side to move, as a FEN; undefined if it isn't one. */
function fenOf(pieces: [Square, Piece][], turn: 'white' | 'black'): string | undefined {
  const board = Board.empty();
  for (const [sq, p] of pieces) {
    if (board.get(sq)) return undefined;
    board.set(sq, p);
  }
  const pos = Chess.fromSetup({ board, pockets: undefined, turn, castlingRights: SquareSet.empty(), epSquare: undefined, remainingChecks: undefined, halfmoves: 0, fullmoves: 1 });
  if (pos.isErr || pos.value.isEnd()) return undefined;
  return makeFen(pos.value.toSetup());
}

/** The textbook position turned by `t`, with pieces moved as `slides` say (textbook square → square). */
export function transformFen(fen: string, t: Transform, slides: Record<string, string> = {}): string | undefined {
  const setup = parseFen(fen);
  if (setup.isErr) return undefined;
  const pieces: [Square, Piece][] = [];
  for (const [sq, piece] of setup.value.board) {
    const from = slides[makeSquare(sq)] ? parseSquare(slides[makeSquare(sq)])! : sq;
    const to = mapSquare(from, t);
    if (to === undefined) return undefined;
    pieces.push([to, t.flip ? { ...piece, color: opposite(piece.color) } : piece]);
  }
  return fenOf(pieces, t.flip ? opposite(setup.value.turn) : setup.value.turn);
}

export interface Variant {
  fen: string;
  title: string;
  hint: string;
  /** For the mates: how far from mate it must be (checked with the tablebase). */
  minDtm?: number;
}

type Rnd = () => number;
const pick = <T>(xs: readonly T[], rnd: Rnd): T => xs[Math.floor(rnd() * xs.length)];
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** A drill's text as shown (the braces around squares dropped). */
export const plainText = (text: string) => mapText(text, SAME) ?? text;

/**
 * One way of setting the drill up differently, at random (not yet checked with the tablebase), or
 * undefined if the one drawn doesn't work (off the board, or not a legal position): just draw again.
 */
export function randomVariant(drill: { fen: string; title: string; hint: string; vary?: Vary }, rnd: Rnd = Math.random): Variant | undefined {
  const v = drill.vary;
  if (!v) return undefined;
  if (v.random) {
    const fen = randomPlacement(drill.fen, rnd);
    return fen ? { fen, title: plainText(drill.title), hint: plainText(drill.hint), minDtm: v.random.minDtm } : undefined;
  }
  const t: Transform = {
    shift: v.shift ? pick(range(v.shift[0], v.shift[1]), rnd) : 0,
    mirror: !!v.mirror && rnd() < 0.5,
    flip: !!v.flip && rnd() < 0.5,
  };
  const slides: Record<string, string> = {};
  for (const [from, to] of Object.entries(v.slide ?? {})) {
    const at = pick([from, ...to], rnd);
    if (at !== from) slides[from] = at;
  }
  const fen = transformFen(drill.fen, t, slides);
  const title = mapText(drill.title, t);
  const hint = mapText(drill.hint, t);
  return fen && title !== undefined && hint !== undefined ? { fen, title, hint } : undefined;
}

/**
 * The textbook mate's pieces put anywhere: the defending king near the middle, the other king not next
 * to it, bishops of a pair on squares of both colors; the colors swapped half the time.
 */
export function randomPlacement(fen: string, rnd: Rnd = Math.random): string | undefined {
  const setup = parseFen(fen);
  if (setup.isErr) return undefined;
  const us = setup.value.turn;
  const ours: Piece[] = [];
  for (const [, p] of setup.value.board) if (p.color === us && p.role !== 'king') ours.push(p);
  const flip = rnd() < 0.5;
  const side = flip ? opposite(us) : us;
  const free = new Set(range(0, 63));
  const take = (ok: (sq: Square) => boolean): Square | undefined => {
    const options = [...free].filter(ok);
    if (!options.length) return undefined;
    const sq = pick(options, rnd);
    free.delete(sq);
    return sq;
  };
  // Near the middle, so there's a king to drive (on the edge it's mostly done).
  const inner = (sq: Square) => (sq & 7) >= 2 && (sq & 7) <= 5 && sq >> 3 >= 2 && sq >> 3 <= 5;
  const theirKing = take(inner)!;
  const apart = (sq: Square) => Math.max(Math.abs((sq & 7) - (theirKing & 7)), Math.abs((sq >> 3) - (theirKing >> 3))) >= 2;
  const ourKing = take(apart);
  if (ourKing === undefined) return undefined;
  const pieces: [Square, Piece][] = [
    [theirKing, { role: 'king', color: opposite(side) }],
    [ourKing, { role: 'king', color: side }],
  ];
  const light = (sq: Square) => ((sq & 7) + (sq >> 3)) % 2 === 1;
  let bishopOn: boolean | undefined;
  for (const p of ours) {
    const sq = take((s) => p.role !== 'bishop' || bishopOn === undefined || light(s) !== bishopOn);
    if (sq === undefined) return undefined;
    if (p.role === 'bishop') bishopOn = light(sq);
    pieces.push([sq, { ...p, color: side }]);
  }
  return fenOf(pieces, side);
}

/**
 * How many pieces (not kings or pawns) stand where an enemy piece attacks them. A setup with more of
 * these than the textbook position is no test: the rooks on one rank with nothing between them, and
 * the side to move just takes one (a Lucena that's won by Rxg6, not by building a bridge).
 */
export function attackedPieces(fen: string): number {
  const setup = parseFen(fen);
  if (setup.isErr) return 0;
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return 0;
  const p = pos.value;
  let n = 0;
  for (const [sq, piece] of p.board) {
    if (piece.role === 'king' || piece.role === 'pawn') continue;
    const enemy = piece.color === 'white' ? 'black' : 'white';
    if (p.kingAttackers(sq, enemy, p.board.occupied).nonEmpty()) n++;
  }
  return n;
}

/** A setup that leaves no piece hanging the textbook position doesn't. */
export const noNewTargets = (fen: string, textbook: string) => attackedPieces(fen) <= attackedPieces(textbook);
