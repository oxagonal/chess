import { describe, expect, it } from 'vitest';
import { posFromFen, playSan } from '../lib/chess';
import { kindOfSan, pickOther, soundBetween, type BoardState } from '../lib/moveSound';

/** The boards along a line, from the start: each position with the move that led to it. */
const along = (line: string, fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'): BoardState[] => {
  const out: BoardState[] = [{ pos: posFromFen(fen)! }];
  for (const san of line.split(' ')) {
    const m = playSan(out[out.length - 1].pos, san)!;
    out.push({ pos: m.pos, lastMove: m.uci });
  }
  return out;
};

describe('board sounds: which one', () => {
  it('a move, a capture and castling each have their own; a check or a promotion sounds like the move it is', () => {
    expect(['Nf3', 'exd5', 'O-O', 'O-O-O+', 'Qh5+', 'e8=Q#', 'dxe8=N'].map(kindOfSan)).toEqual(['move', 'capture', 'castle', 'castle', 'move', 'move', 'capture']);
  });
  it('one move on makes that move’s sound; one back, a plain one', () => {
    const [a, b, c, d] = along('e4 d5 exd5');
    expect(soundBetween(a, b)).toEqual({ kind: 'move' });
    expect(soundBetween(c, d)).toEqual({ kind: 'capture' });
    expect(soundBetween(d, c)).toEqual({ kind: 'move', back: true });
  });
  it('castling, written either way', () => {
    const boards = along('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O');
    const [before, after] = boards.slice(-2);
    expect(soundBetween(before, after)).toEqual({ kind: 'castle' });
    expect(soundBetween(before, { ...after, lastMove: 'e1h1' })).toEqual({ kind: 'castle' });
  });
  it('a jump, another puzzle or the same position again is silent', () => {
    const line = along('e4 e5 Nf3 Nc6');
    expect(soundBetween(line[0], line[4])).toBeUndefined();
    expect(soundBetween(line[4], line[0])).toBeUndefined();
    expect(soundBetween(line[2], line[2])).toBeUndefined();
    const other = along('Kb2', '7k/8/8/8/8/8/8/K7 w - - 0 1');
    expect(soundBetween(line[3], other[1])).toBeUndefined();
  });
  it('counts of moves don’t matter (the same position from another place)', () => {
    const [a, b] = along('Kb2', '7k/8/8/8/8/8/8/K7 w - - 0 1');
    const [, c] = along('Kb2', '7k/8/8/8/8/8/8/K7 w - - 12 40');
    expect(soundBetween(a, { pos: c.pos, lastMove: b.lastMove })).toEqual({ kind: 'move' });
  });
  it('never the same recording twice in a row, and every one gets its turn', () => {
    let last: number | undefined;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const next = pickOther(4, last, () => ((i * 37) % 100) / 100);
      expect(next).not.toBe(last);
      expect(next).toBeLessThan(4);
      seen.add((last = next));
    }
    expect(seen.size).toBe(4);
    expect(pickOther(1, 0)).toBe(0);
  });
});
