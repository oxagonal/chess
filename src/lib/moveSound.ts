/**
 * Which sound a board makes when its position changes (src/services/boardSound.ts plays it). Read off the two positions,
 * so every board has sounds without its page saying anything: a move on makes that move's sound, a step back a plain one,
 * and anything else (another puzzle, a jump along the game) is silent.
 */
import type { Position } from 'chessops/chess';
import { fenOf, playUci } from './chess';

export type SoundKind = 'move' | 'capture' | 'castle';

/** What a move sounds like: castling is its own, then a capture (a promotion or a check sounds like the move it is). */
export const kindOfSan = (san: string): SoundKind => (san.startsWith('O-O') ? 'castle' : san.includes('x') ? 'capture' : 'move');

/** The pieces and whose move it is: positions from different places can count moves differently. */
export const soundKey = (pos: Position) => fenOf(pos).split(' ').slice(0, 2).join(' ');
const same = (a: Position, b: Position) => soundKey(a) === soundKey(b);

export interface BoardState {
  pos: Position;
  lastMove?: string;
}

export function soundBetween(from: BoardState, to: BoardState): { kind: SoundKind; back?: true } | undefined {
  const on = to.lastMove ? playUci(from.pos, to.lastMove) : undefined;
  if (on && same(on.pos, to.pos)) return { kind: kindOfSan(on.san) };
  const back = from.lastMove ? playUci(to.pos, from.lastMove) : undefined;
  if (back && same(back.pos, from.pos)) return { kind: 'move', back: true };
  return undefined;
}

/** One of `n` recordings, never the one played last (the same one twice sounds like a machine). */
export function pickOther(n: number, last: number | undefined, random = Math.random): number {
  if (n < 2) return 0;
  const i = Math.floor(random() * (last === undefined ? n : n - 1));
  return last !== undefined && i >= last ? i + 1 : i;
}
