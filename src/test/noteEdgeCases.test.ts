/**
 * The note reader against every case it once got wrong (scripts/notation/edge-cases.json) and the hand-labeled squares
 * and pawn moves of a free book (scripts/notation/labels.json); scripts/notation/notation.py checks it on a whole book.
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

describe('which line a numbered move goes on from', () => {
  const lines = (moves: string, note: string) => noteSegments(note, after(moves.split(' '))).filter((s) => s.move).map((s) => `${s.move!.later ? '~' : ''}${s.move!.line.join(' ')}`);

  it('is not an idea only mentioned in the sentence before', () => {
    expect(lines('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 d6', 'Including 3...a6 4.Ba4 lets Black break the pin with ...b5. White’s most direct try is 5.d4 b5.')).toEqual(['a6', 'a6 Ba4', 'a6 Ba4 b5', 'd4', 'd4 b5']);
  });

  it('is the note’s own move in a new paragraph, not the line of the one before', () => {
    expect(lines('Nf3', 'Another idea is 1.e4 c5.\n1...g6 is flexible, and 2.e4 Bg7 is a Modern.')).toEqual(['e4', 'e4 c5', 'g6', 'g6 e4', 'g6 e4 Bg7']);
  });

  it('is the main line before one in brackets', () => {
    expect(lines('e4 e5 Nf3 Nc6 Bc4 Bc5', '4.c3 (4.b4 Bxb4 is the gambit) is solid.\nAfter 4...Nf6 5.d4 the centre opens.')).toEqual(['c3', 'b4', 'b4 Bxb4', 'c3 Nf6', 'c3 Nf6 d4']);
  });

  it('is the note’s line after an aside about what comes later in it', () => {
    expect(lines('e4 e5 Nf3 Nf6 Nxe5 Nc6 Nxc6 dxc6 d3 Bc5 Be2', '6...h5 asks a question: after ...Ng4 Bxg4 hxg4 the h-file opens. White should reply 7.c3 Ng4.')).toEqual(['h5', '~Ng4', '~Ng4 Bxg4', '~Ng4 Bxg4 hxg4', 'h5 c3', 'h5 c3 Ng4']);
  });
});

describe('one side’s list of moves in a plan', () => {
  /** Each move with what's on the board when it's shown: the note's move played (or not), then its line, -- a side passing. */
  const shownAfter = (moves: string, note: string) => {
    const ctx = after(moves.split(' '));
    return noteSegments(note, ctx).filter((s) => s.move).map(({ move: m }) => `${(m!.after?.from ?? m!.from) === ctx.bases[0] ? 'after it' : 'before it'}: ${[...(m!.after ? [...m!.after.line, '--'] : []), ...m!.line].join(' ')}`);
  };
  const benko = 'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 Bxf1 Kxf1 g6 g3 Bg7 Kg2 O-O Nf3 Nbd7 a4 Qb6 Qc2 Rfb8 Nb5 Ne8 Rb1';

  it('is played after the note’s move, each pair in its order', () => {
    expect(shownAfter(benko, '15.Ra3 is fine too.\nWhite also takes the file, to follow up with either Bd2/Bc3 or b3/Bb2.')).toEqual(['before it: Ra3', 'after it: -- Bd2', 'after it: -- Bd2 -- Bc3', 'after it: -- b3', 'after it: -- b3 -- Bb2']);
    // The same without "either", and with words between.
    expect(shownAfter(benko, 'The plan is Bd2 and Bc3, or b3 followed by Bb2.')).toEqual(['after it: -- Bd2', 'after it: -- Bd2 -- Bc3', 'after it: -- b3', 'after it: -- b3 -- Bb2']);
  });

  it('is instead of the note’s move when the sentence says so', () => {
    expect(shownAfter(benko, 'White should also have a look at Bd2. Also possible is b3.')).toEqual(['before it: Bd2', 'before it: b3']);
  });

  it('takes a move from the same place when it can be played there', () => {
    expect(shownAfter('e4 e5 Nf3 Nc6 Bc4', 'White wants to play d3 and c3, then d4.')).toEqual(['after it: -- d3', 'after it: -- c3', 'after it: -- c3 -- d4']);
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
    expect(all).toEqual({ square: 400, move: 127 });
    expect(right.square / all.square).toBeGreaterThan(0.94);
    // (The rest are moves that can't be played from there, or were missed.)
    expect(right.move / all.move).toBeGreaterThan(0.95);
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
