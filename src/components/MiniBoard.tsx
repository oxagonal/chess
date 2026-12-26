import { createElement } from 'react';
import type { Position } from 'chessops/chess';
import { uciSquares, type Color } from '../lib/chess';

/**
 * A small board that only shows a position (a preview of a move in a line, like Lichess's): the
 * board's own colors and pieces, without a chessground instance behind it. `size` in pixels, or
 * 'fill' for the square box it's in.
 */
export function MiniBoard({ pos, orientation, lastMove, size = 200 }: { pos: Position; orientation: Color; lastMove?: string; size?: number | 'fill' }) {
  const at = (sq: number) => {
    const file = sq & 7;
    const rank = sq >> 3;
    const x = orientation === 'white' ? file : 7 - file;
    const y = orientation === 'white' ? 7 - rank : rank;
    return { transform: `translate(${x * 100}%, ${y * 100}%)` };
  };
  const last = lastMove ? uciSquares(lastMove) : undefined;
  const squareOf = (name: string) => (name.charCodeAt(0) - 97) + (Number(name[1]) - 1) * 8;
  const children = [
    ...(last ?? []).map((s, i) => createElement('square', { key: `l${s}`, className: `last-move ${i ? '' : 'lm-from'}`, style: at(squareOf(s)) })),
    ...[...pos.board].map(([sq, p]) => createElement('piece', { key: sq, className: `${p.role} ${p.color}`, style: at(sq) })),
  ];
  return (
    <div className={`cg-wrap mini-board ${pos.turn === orientation ? 'your-turn' : ''}`} style={size === 'fill' ? { width: '100%', height: '100%' } : { width: size, height: size }} aria-hidden>
      {createElement('cg-board', null, children)}
    </div>
  );
}
