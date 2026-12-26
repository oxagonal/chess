import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mergeGlyphs, mergeNote } from '../lib/mergeNotes';
import { linesInNote, readPastedLine, tidyNote } from '../lib/pasteLine';

const sans = (r: ReturnType<typeof readPastedLine>) => r.moves.map((m) => m.san);

describe('readPastedLine', () => {
  it('reads plain moves from the start', () => {
    const r = readPastedLine('1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 e5', []);
    expect(r.start).toBe(0);
    expect(sans(r)).toEqual(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5']);
    expect(r.moves.every((m) => !m.note && !m.glyphs)).toBe(true);
  });

  it('takes notes and symbols, and goes back to the moves at the next move number', () => {
    const r = readPastedLine('1.e4 c5 2.Nf3 The most flexible move. 2...d6 3.d4! Opening the center. 3...cxd4', []);
    expect(sans(r)).toEqual(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']);
    expect(r.moves[2].note).toBe('The most flexible move.');
    expect(r.moves[4].glyphs).toEqual(['!']);
    expect(r.moves[4].note).toBe('Opening the center.');
  });

  it('keeps a move number in the middle of a sentence in the note', () => {
    const r = readPastedLine('1.e4 e5 2.Nf3 Black now usually plays 2...Nc6 but 2...d6 is fine too. 2...Nc6 3.Bb5', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(r.moves[2].note).toBe('Black now usually plays 2...Nc6 but 2...d6 is fine too.');
  });

  it('starts where the first move number says, along your line', () => {
    const line = ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'e5'];
    const r = readPastedLine('5.Nb5 d6 6.c4 Be7', line);
    expect(r.start).toBe(8);
    expect(sans(r)).toEqual(['Nb5', 'd6', 'c4', 'Be7']);
    expect(r.moves[0].fromKey).not.toBe(r.moves[1].fromKey);
  });

  it("starts on Black's move, written 2... or 2. ...", () => {
    const line = ['d4', 'd5', 'c4'];
    expect(sans(readPastedLine('2...c6 3.Nf3 Nf6', line))).toEqual(['c6', 'Nf3', 'Nf6']);
    const r = readPastedLine('2. ... c6 3. Nf3 Nf6', line);
    expect(r.start).toBe(3);
    expect(sans(r)).toEqual(['c6', 'Nf3', 'Nf6']);
  });

  it('starts where you are when there are no move numbers', () => {
    const r = readPastedLine('Nf3 Nc6 Bb5', ['e4', 'e5']);
    expect(r.start).toBe(2);
    expect(sans(r)).toEqual(['Nf3', 'Nc6', 'Bb5']);
  });

  it('reads figurines and 0-0 castling', () => {
    const r = readPastedLine('1.e4 e5 2.♘f3 ♘c6 3.♗c4 ♗c5 4.0-0', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']);
  });

  it('keeps an introduction before the first move apart', () => {
    const r = readPastedLine('This is the main line, and the most popular.\n1.e4 e5', []);
    expect(sans(r)).toEqual(['e4', 'e5']);
    expect(r.lead).toBe('This is the main line, and the most popular.');
  });

  it('puts a side line in brackets into the note and carries on after it', () => {
    const r = readPastedLine('1.e4 e5 2.Nf3 (2.f4 exf4 is the King’s Gambit) 2...Nc6', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(r.moves[2].note).toBe('(2.f4 exf4 is the King’s Gambit)');
  });

  it('reads a PGN with headers, comments and $n symbols', () => {
    const r = readPastedLine('[Event "Course"]\n[Site "?"]\n\n1. e4 {Best by test} e5 $1 2. Nf3 *', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3']);
    expect(r.moves[0].note).toBe('Best by test');
    expect(r.moves[1].glyphs).toEqual(['!']);
  });

  it('reads symbols written after a space', () => {
    const r = readPastedLine('1.e4 e5 2.f4 ?! exf4 3.Nf3 +=', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'f4', 'exf4', 'Nf3']);
    expect(r.moves[2].glyphs).toEqual(['?!']);
    expect(r.moves[4].glyphs).toEqual(['⩲']);
  });

  it('finds no moves in plain text', () => {
    expect(readPastedLine('Hello there, nothing to see here.', []).moves).toEqual([]);
  });
});

describe('merging into what a move has', () => {
  it('adds a note after the one there, once', () => {
    expect(mergeNote(undefined, 'Best.')).toBe('Best.');
    expect(mergeNote('Mine.', 'Best.')).toBe('Mine.\n\nBest.');
    expect(mergeNote('Mine.\n\nBest.', 'Best.')).toBe('Mine.\n\nBest.');
    expect(mergeNote('Mine.', undefined)).toBe('Mine.');
  });

  it('keeps your symbols', () => {
    expect(mergeGlyphs(undefined, ['!', '±'])).toEqual(['!', '±']);
    expect(mergeGlyphs(['?!'], ['!', '±'])).toEqual(['?!', '±']);
    expect(mergeGlyphs(['∞'], ['±', 'N'])).toEqual(['∞', 'N']);
    expect(mergeGlyphs(undefined, undefined)).toBeUndefined();
  });
});

describe("Chessable's copy: move numbers and notes, no moves", () => {
  // (Laid out as Chessable copies a line: made-up notes, and made-up moves for the line.)
  const copy = readFileSync(new URL('./fixtures/chessableCopy.txt', import.meta.url), 'utf8');
  const line = 'd4 d5 c4 c6 Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O Ne5 Nfd7 Nc3 Nxe5 dxe5 dxc4 Qxd8 Rxd8 Bg5 Re8 Ne4 Nd7 Bf4'.split(' ');

  it('puts each note on its move, by number', () => {
    const r = readPastedLine(copy, line, 4, 'white');
    expect(r.byNumber).toEqual({ length: 25, missing: 0 });
    expect(r.start).toBe(0);
    expect(sans(r)).toEqual(line);
    const noted = r.moves.flatMap((m, i) => (m.note ? [`${i}:${m.san}`] : []));
    expect(noted).toEqual(['3:c6', '4:Nf3', '5:Nf6', '6:g3', '7:g6', '11:O-O', '12:Ne5', '13:Nfd7', '14:Nc3', '15:Nxe5', '17:dxc4', '22:Ne4', '24:Bf4']);
    expect(r.moves[3].note).toBe("Black keeps the bishop's diagonal open. A solid choice.\n\nSecond paragraph of the note.");
    expect(r.moves[5].note).toBe('The usual moves are 3...Nf6 and 3...e6 here. 3...Bf5 is a slip, and 3...Bg4 runs into 4.Ne5.');
    expect(r.moves[11].note).toBe('The same position comes from 1.Nf3 Nf6 2.g3 g6 3.Bg2 Bg7 4.O-O O-O 5.d4 d5 6.c4 c6 as well.');
    expect(r.moves[24].note).toBe('Still a small edge. A model game is linked here (https://example.com/game/1) for later.');
  });

  it("says which notes are past the end of the board's line", () => {
    const r = readPastedLine(copy, line.slice(0, 12), 12, 'white');
    expect(r.moves).toHaveLength(12);
    expect(r.byNumber).toEqual({ length: 25, missing: 7 });
  });

  it("puts the last note on Black's move in a Black line", () => {
    const r = readPastedLine('1.\n2.\nThe Slav.\n3.\nIts point.', ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6'], 6, 'black');
    expect(r.byNumber?.length).toBe(6);
    expect(r.moves[3].note).toBe('The Slav.');
    expect(r.moves[5].note).toBe('Its point.');
  });

  it('finds the side lines a note mentions', () => {
    const r = readPastedLine(copy, line, 4, 'white');
    const at = (i: number) => linesInNote(r.moves[i].note, line).map((l) => `${l.start}:${l.sans.join(' ')}`);
    expect(at(4)).toEqual(['4:Nc3']);
    expect(at(5)).toEqual(['5:e6', '5:Bf5', '5:Bg4 Ne5']);
    expect(at(7)).toEqual([]);
    expect(at(11)).toEqual(['0:Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d4 d5 c4 c6']);
    expect(at(12)).toEqual(['12:cxd5', '12:Qb3']);
    expect(at(13)).toEqual(['13:Be6', '13:dxc4']);
  });
});

describe('tidyNote', () => {
  it('spaces moves run together and keeps paragraphs', () => {
    expect(tidyNote('with3.Nc3 or\n3...e6.  Then\n\n  more')).toBe('with 3.Nc3 or 3...e6. Then\n\nmore');
    expect(tidyNote('to h6 or e7.One game went 18.Ne1b5')).toBe('to h6 or e7. One game went 18.Ne1 b5');
    expect(tidyNote('since 1999. In the 1990s, a g1-knight')).toBe('since 1999. In the 1990s, a g1-knight');
  });
});

describe("the Learn tab's copy: rows of moves without their piece letters", () => {
  // (Laid out as Chessable's Learn tab copies a line: made-up notes. The next number sticks to the move before it.)
  const copy = [
    'An idea for the whole line.',
    '1. e4 d52. exd5 xd5',
    'The queen comes out early.',
    '3. c3',
    'Gaining time on her.',
    '3... a54. d4 f6',
    'A solid setup. Black can also start with 4...c6.',
    'Second paragraph.',
    '5. f3 f56. d2!?',
    'Lining up against the queen. 6. Bc4 is quieter.',
    '6... e67. c4 b48. a3 xc39. xc3 b6',
    'She has to go.',
    '10. O-O O-O11. e5 =',
  ].join('\n');
  const line = 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5 Bd2 e6 Bc4 Bb4 a3 Bxc3 Bxc3 Qb6 O-O O-O Ne5'.split(' ');

  it('works the letters out, with nothing on the board', () => {
    const r = readPastedLine(copy, []);
    expect(r.start).toBe(0);
    expect(sans(r)).toEqual(line);
    expect(r.lead).toBe('An idea for the whole line.');
    expect(r.byNumber).toBeUndefined();
  });

  it('puts the notes and symbols on their moves', () => {
    const r = readPastedLine(copy, []);
    const noted = r.moves.flatMap((m, i) => (m.note ? [`${i}:${m.san}`] : []));
    expect(noted).toEqual(['3:Qxd5', '4:Nc3', '7:Nf6', '10:Bd2', '17:Qb6']);
    expect(r.moves[7].note).toBe('A solid setup. Black can also start with 4...c6. Second paragraph.');
    expect(r.moves[10].glyphs).toEqual(['!?']);
    expect(r.moves[10].note).toBe('Lining up against the queen. 6. Bc4 is quieter.');
    expect(r.moves[20].glyphs).toEqual(['=']);
  });

  it('reads the same rows with their letters', () => {
    const letters = '1. e4 d52. exd5 Qxd5\nThe queen comes out early.\n3. Nc3 Qa54. d4 Nf65. Nf3 Bf5\nDeveloping.\n6. Bd2 e6';
    const r = readPastedLine(letters, []);
    expect(sans(r)).toEqual(line.slice(0, 12));
    expect(r.unsure).toBeUndefined();
    expect(r.moves[9].note).toBe('Developing.');
  });

  it("takes the board's move where a piece could have been another, and yours next", () => {
    const text = '1. e4 e52. f3 c63. c3 f6';
    expect(sans(readPastedLine(text, []))[4]).toBe('Nc3');
    expect(sans(readPastedLine(text, ['e4', 'e5', 'Nf3', 'Nc6', 'c3']))[4]).toBe('c3');
    expect(sans(readPastedLine(text, [], 0, 'white', { yours: (_, san) => san === 'c3' }))[4]).toBe('c3');
  });

  it('says which moves to check, and takes your word for them', () => {
    const text = '1. e4 e52. f3 c63. c3 f6';
    const open = readPastedLine(text, []).unsure!;
    expect(open).toContainEqual({ ply: 4, or: ['c3'] });
    const r = readPastedLine(text, [], 0, 'white', { fixed: new Map([[4, 'c3']]) });
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'Nf6']);
    expect(r.unsure!.some((u) => u.ply === 4)).toBe(false);
  });

  it('lets a later move rule a piece out', () => {
    // (2.f3 can only be the knight's if a knight takes on e5 next.)
    expect(sans(readPastedLine('1. e4 e52. f3 f63. xe5 d64. f3 xe4', []))).toEqual(['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4']);
  });

  it('starts from a move of the line on the board', () => {
    const r = readPastedLine('6. d2 e67. c4 b4\nThe pin.', line.slice(0, 10));
    expect(r.start).toBe(10);
    expect(sans(r)).toEqual(['Bd2', 'e6', 'Bc4', 'Bb4']);
    expect(r.moves[3].note).toBe('The pin.');
  });

  it('reads each number and move on a line of its own', () => {
    const r = readPastedLine('1.\ne4\ne5\n2.\nf3\nc6\nThe usual.\n3.\nb5\na6', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
    expect(r.moves[3].note).toBe('The usual.');
  });

  it('keeps the Explorer tab’s copy by number, when its notes have moves on lines of their own', () => {
    const r = readPastedLine('1.\nCentral.\n1… e5\n2.\nA knight.\n2. f4 exf4\n3.\nThe bishop.', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(r.byNumber).toBeDefined();
  });

  it('does not take a move its note names for the line', () => {
    const r = readPastedLine('1.e4 e5 2.Nf3 The knight eyes e5. 2...Nc6 is the main move, 2...d6 the solid one. 2...d6 Solid. 3.d4', []);
    expect(sans(r)).toEqual(['e4', 'e5', 'Nf3', 'd6', 'd4']);
    expect(r.moves[2].note).toBe('The knight eyes e5. 2...Nc6 is the main move, 2...d6 the solid one.');
  });
});
