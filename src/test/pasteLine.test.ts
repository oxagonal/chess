import { describe, expect, it } from 'vitest';
import { mergeGlyphs, mergeNote, readPastedLine } from '../lib/pasteLine';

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
