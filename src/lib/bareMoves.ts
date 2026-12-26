/**
 * Moves written without their piece letters: Chessable's Learn tab draws the pieces as pictures, so a copy of
 * "5.Bd2 Bf5 6.Nc3" has "5. d2 f56. c3". A move's square, its x and + and what's legal leave a few pieces it could
 * be, and the moves after it rule most of those out (pasteRows.ts); between the rest, how such moves usually go
 * decides: which piece goes to that square this early, whether it would hang there, whether it takes back. Those
 * clues have weights in bareMoveWeights.json, learned from games by scripts/notation/letters.ts.
 */
import { attacks } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { NormalMove, Role, Square } from 'chessops/types';
import { opposite, squareFile, squareRank } from 'chessops/util';

/** A move as it's written, its letter there or not. */
export interface Written {
  castle?: 'O-O' | 'O-O-O';
  /** Its piece letter ("N"), if it has one. */
  letter?: string;
  /** The file or rank it comes from, if it says ("bd2", "1e2"; a pawn's "exd5"). */
  file?: number;
  rank?: number;
  takes: boolean;
  to: Square;
  promotion?: Role;
  /** "+" or "#" after it. */
  check: boolean;
}

/** A piece's move that could be the one written, and how well it fits (added up along a line, higher is likelier). */
export interface Reading {
  move: NormalMove;
  role: Role;
  /** Written as it should be: without a file it doesn't need, with the one it does. */
  exact: boolean;
}

const PIECES: Role[] = ['knight', 'bishop', 'rook', 'queen', 'king'];
export const LETTER: Record<Role, string> = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };

/** The moves in `pos` that lose their letter as `w` did. */
export function readings(pos: Position, w: Written): Reading[] {
  const ctx = pos.ctx();
  const us = pos.board[pos.turn];
  const takes = pos.board.occupied.has(w.to);
  const out: Reading[] = [];
  // A pawn: "d4", "exd5" (en passant too), "e8=Q".
  const last = squareRank(w.to) === 0 || squareRank(w.to) === 7;
  if (w.rank === undefined && w.takes === (w.file !== undefined) && last === !!w.promotion) {
    const file = w.file ?? squareFile(w.to);
    for (const from of us.intersect(pos.board.pawn)) {
      if (squareFile(from) !== file || (w.takes ? squareFile(w.to) === file : false)) continue;
      if (pos.dests(from, ctx).has(w.to)) out.push({ move: { from, to: w.to, ...(w.promotion ? { promotion: w.promotion } : {}) }, role: 'pawn', exact: true });
    }
  }
  if (w.promotion || w.takes !== takes || us.has(w.to)) return out;
  for (const role of PIECES) {
    const from = [...attacks({ role, color: pos.turn }, w.to, pos.board.occupied).intersect(us).intersect(pos.board[role])].filter((f) => pos.dests(f, ctx).has(w.to));
    for (const f of from) {
      if (w.file !== undefined && squareFile(f) !== w.file) continue;
      if (w.rank !== undefined && squareRank(f) !== w.rank) continue;
      const others = from.filter((x) => x !== f);
      const by = !others.length ? 'none' : others.every((x) => squareFile(x) !== squareFile(f)) ? 'file' : 'rank';
      const says = w.file !== undefined ? 'file' : w.rank !== undefined ? 'rank' : 'none';
      out.push({ move: { from: f, to: w.to }, role, exact: by === says });
    }
  }
  return out.some((r) => r.exact) ? out.filter((r) => r.exact) : out;
}

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 99 };
const least = (pos: Position, pieces: SquareSet): string => {
  for (const role of ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'] as const) if (pieces.intersects(pos.board[role])) return role === 'bishop' ? 'n' : LETTER[role].toLowerCase();
  return '-';
};

/** A position's pieces as a few characters, for what's usual in the first moves. */
function mark(pos: Position): string {
  let h = pos.turn === 'white' ? 17 : 91;
  const b = pos.board;
  for (const set of [b.white, b.pawn, b.knight, b.bishop, b.queen, b.occupied]) h = Math.imul(Math.imul(h ^ set.lo, 0x5bd1e995) ^ (h >>> 13) ^ set.hi, 0x5bd1e995) ^ (h >>> 15);
  return (h >>> 0).toString(36).slice(-5);
}

/** What a move is like, as the clues weighed (Black's squares turned round, as White's). */
export function moveClues(pos: Position, move: NormalMove, role: Role, before?: { to?: Square; mine?: Square }): string[] {
  const us = pos.turn;
  const them = opposite(us);
  const flip = (s: Square) => (us === 'white' ? s : s ^ 56);
  const R = LETTER[role];
  const n = pos.fullmoves;
  const stage = n <= 5 ? 'a' : n <= 10 ? 'b' : 'c';
  const occupied = pos.board.occupied.without(move.from);
  const hit = pos.kingAttackers(move.to, them, occupied.with(move.to)).without(move.to);
  const held = pos.kingAttackers(move.to, us, occupied).without(move.from);
  const attacked = pos.kingAttackers(move.from, them, pos.board.occupied);
  const took = pos.board.getRole(move.to);
  const out = [`${R}${flip(move.to)}`, `${stage}${R}${flip(move.to)}`, `${stage}${R}<${flip(move.from)}`, `${R}!${least(pos, hit)}${held.nonEmpty() ? '+' : ''}`];
  if (n <= 5) out.push(`#${mark(pos)}${R}${move.to}`);
  if (took) out.push(`${R}x${LETTER[took]}${hit.nonEmpty() ? '' : '0'}`);
  if (attacked.nonEmpty()) out.push(`${R}?${least(pos, attacked)}${pos.kingAttackers(move.from, us, pos.board.occupied).nonEmpty() ? '+' : ''}`);
  if (before?.to === move.to) out.push(`${R}=`);
  if (before?.mine === move.from) out.push(`${stage}${R}2`);
  // What it attacks from there that's worth more, or that nothing covers.
  if (role !== 'pawn' && role !== 'king') {
    let best = '';
    for (const s of attacks({ role, color: us }, move.to, occupied).intersect(pos.board[them])) {
      const r = pos.board.getRole(s)!;
      const loose = pos.kingAttackers(s, them, occupied).isEmpty();
      if (r !== 'king' && (VALUE[r] > VALUE[role] || loose) && (!best || VALUE[r] > VALUE[best as Role])) best = r;
    }
    if (best) out.push(`${R}>${LETTER[best as Role]}`);
  }
  return out;
}
