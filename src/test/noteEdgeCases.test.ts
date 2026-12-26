/**
 * The note reader against every case it once got wrong (scripts/notation/edge-cases.json) and the hand-labeled squares
 * and pawn moves of a free book (scripts/notation/labels.json); scripts/notation/notation.py checks it on two whole books.
 */
import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { playSan, startPos } from '../lib/chess';
import { noteSegments, spaceNote, typedSegments, type NoteContext, type NoteSegment } from '../lib/noteMoves';
import edgeCases from '../../scripts/notation/edge-cases.json';
import answers from '../../scripts/notation/labels.json';

function after(sans: string[]): NoteContext {
  const game: Position[] = [startPos()];
  for (const san of sans) game.push(playSan(game[game.length - 1], san)!.pos);
  const n = sans.length;
  return n ? { bases: [game[n], game[n - 1]], basePlies: [n, n - 1], game } : { bases: [game[0]], basePlies: [0], game };
}
/** As the cases write it: a link in [ ], a plan for later with ~. */
const shown = (segs: NoteSegment[]) => segs.map((s) => (s.move ? `[${s.text}${s.move.later ? '~' : ''}]` : s.text)).join('');

describe('notes the app once read wrong', () => {
  it.each(edgeCases.cases.map((c) => [c.about, c] as const))('%s', (_, c) => {
    const ctx = after(c.moves.split(' '));
    expect(shown(noteSegments(c.note, ctx))).toBe(c.reads);
    // While it's typed: the same moves, in the text as it was typed; and so with what was looked up before.
    const reading = { ...ctx, memo: new WeakMap() };
    for (const note of [c.note.slice(0, -5), c.note]) {
      const typed = typedSegments(note, reading);
      expect(typed.map((s) => s.text).join('')).toBe(note);
      expect(typed.filter((s) => s.move).map((s) => s.move!.san)).toEqual(noteSegments(note, ctx).filter((s) => s.move).map((s) => s.move!.san));
    }
  });
});

describe('a square or a pawn’s move', () => {
  it('leaves nearly every square in the answer key as a word, and finds most of the moves', () => {
    const right = { square: 0, move: 0 };
    const all = { square: 0, move: 0 };
    for (const x of answers.labels) {
      const sans = x.page.split('/').flatMap((p) => p.replace(/\d+\.+/g, '').split(/\s+/)).map((s) => s.replace(/[!?]+$/, '')).filter(Boolean);
      let at = 0;
      const linked = typedSegments(x.text, after(sans)).some((s) => {
        at += s.text.length;
        return !!s.move && at > x.at && at - s.text.length <= x.at;
      });
      const is = x.is as 'square' | 'move';
      all[is]++;
      if (linked === (is === 'move')) right[is]++;
    }
    expect(all).toEqual({ square: 262, move: 96 });
    expect(right.square / all.square).toBeGreaterThan(0.94);
    // (The rest are moves that can't be played from there, or were missed.)
    expect(right.move / all.move).toBeGreaterThan(0.8);
  });
});

describe('spaceNote', () => {
  it('spaces out words and moves that ran together', () => {
    expect(spaceNote('to h6 or e7.One game')).toBe('to h6 or e7. One game');
    expect(spaceNote('1.Nf3Nf62.g3g6')).toBe('1.Nf3 Nf6 2.g3 g6');
    // (Nc3 then d5, as the rest runs together; on its own it could be one move.)
    expect(spaceNote('1.d4Nf62.Nc3d5')).toBe('1.d4 Nf6 2.Nc3 d5');
    expect(spaceNote('18.Ne1b5 19.Nc2')).toBe('18.Ne1 b5 19.Nc2');
    expect(spaceNote('met with3.Nc3,when')).toBe('met with 3.Nc3, when');
    expect(spaceNote('9...Nxe2(10.Be2)')).toBe('9...Nxe2 (10.Be2)');
  });

  it('leaves a move that names its square, and ordinary words, as they are', () => {
    for (const t of ['18.Nb1d2 and R1e2', 'Qh4e1 is a move', 'e.g. 3.Nc3 (or 3.d4), i.e. the U.S. line', 'https://example.com/a.b', 'It scored 2.5 of 3.', 'e8=Q+ wins']) expect(spaceNote(t)).toBe(t);
  });
});
