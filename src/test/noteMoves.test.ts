import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { playSan, startPos } from '../lib/chess';
import { noteSegments } from '../lib/noteMoves';

const after = (sans: string) => {
  const ps: Position[] = [startPos()];
  for (const s of sans.split(' ')) ps.push(playSan(ps[ps.length - 1], s)!.pos);
  return ps;
};
// A note on 3...a6 of a Ruy Lopez.
const game = after('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6');
const ctx = { bases: [game[6], game[5]], game };
const moves = (text: string) => noteSegments(text, ctx).filter((s) => s.move).map((s) => s.move!.san);

describe('moves in a note', () => {
  it('finds a line written in a sentence, and leaves the words alone', () => {
    const segs = noteSegments('I expected Bxc6 dxc6 O-O and then f6 holds.', ctx);
    expect(segs.map((s) => s.text).join('')).toBe('I expected Bxc6 dxc6 O-O and then f6 holds.');
    expect(segs.filter((s) => s.move).map((s) => s.move!.san)).toEqual(['Bxc6', 'dxc6', 'O-O', 'f6']);
    // f6 goes on from where the line left off (after O-O, Black's move).
    const f6 = segs.find((s) => s.move?.san === 'f6')!.move!;
    expect(f6.line).toEqual(['Bxc6', 'dxc6', 'O-O', 'f6']);
  });

  it('tries the position before the note’s move too, and takes only the legal part of a run', () => {
    // 3...a6 was the note's move; "Nf6" is Black's other try there (the Berlin), from before it.
    expect(moves('Better was Nf6 instead.')).toEqual(['Nf6']);
    // Qh5 isn't legal after Ba4: it stays a word.
    expect(moves('After Ba4 Qh5 nothing.')).toEqual(['Ba4']);
  });

  it('uses move numbers for the game’s own moves, ends a run at a comma, and starts again on a new line', () => {
    expect(noteSegments('Here 4...Nf6 was the move.', ctx).find((s) => s.move)?.move?.before).toBe(game[7]);
    // A list: each its own idea from the note's position.
    expect(moves('Simple moves: Ba4, Bxc6, d4.')).toEqual(['Ba4', 'Bxc6', 'd4']);
    const two = noteSegments('Bxc6 dxc6\nO-O', ctx).filter((s) => s.move);
    expect(two[2].move!.line).toEqual(['O-O']);
  });

  it('keeps the punctuation and marks around a move outside the link', () => {
    const segs = noteSegments('(Bxc6!?) and Ba4.', ctx);
    expect(segs.map((s) => (s.move ? `[${s.text}]` : s.text)).join('')).toBe('([Bxc6!?]) and [Ba4].');
    expect(moves('in 1990, a year')).toEqual([]);
  });
});

describe('variations in brackets', () => {
  it('reads ( … ) as instead of the last move, and goes back to the line after it', () => {
    const segs = noteSegments('Bxc6 dxc6 (bxc6 d4 exd4) O-O and Black is fine.', ctx).filter((s) => s.move);
    expect(segs.map((s) => s.move!.san)).toEqual(['Bxc6', 'dxc6', 'bxc6', 'd4', 'exd4', 'O-O']);
    expect(segs[2].move!.line).toEqual(['Bxc6', 'bxc6']);
    expect(segs[4].move!.line).toEqual(['Bxc6', 'bxc6', 'd4', 'exd4']);
    expect(segs[5].move!.line).toEqual(['Bxc6', 'dxc6', 'O-O']);
  });

  it('nests, and leaves brackets around words alone', () => {
    const segs = noteSegments('Bxc6 dxc6 (bxc6 d4 (O-O Nf6) exd4) O-O', ctx).filter((s) => s.move);
    expect(segs.map((s) => s.move!.line.join(' '))).toEqual(['Bxc6', 'Bxc6 dxc6', 'Bxc6 bxc6', 'Bxc6 bxc6 d4', 'Bxc6 bxc6 O-O', 'Bxc6 bxc6 O-O Nf6', 'Bxc6 bxc6 d4 exd4', 'Bxc6 dxc6 O-O']);
    // "(a quiet move)" isn't a variation: O-O goes on after Ba4.
    const plain = noteSegments('Ba4 (a quiet move) Be7', ctx).filter((s) => s.move);
    expect(plain.map((s) => s.move!.line.join(' '))).toEqual(['Ba4', 'Ba4 Be7']);
    // Words in brackets inside a variation don't close it.
    const inside = noteSegments('Bxc6 dxc6 (bxc6 (a mistake) d4) O-O', ctx).filter((s) => s.move);
    expect(inside.map((s) => s.move!.line.join(' '))).toEqual(['Bxc6', 'Bxc6 dxc6', 'Bxc6 bxc6', 'Bxc6 bxc6 d4', 'Bxc6 dxc6 O-O']);
  });
});
