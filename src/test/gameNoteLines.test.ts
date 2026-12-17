import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { playSan, startPos } from '../lib/chess';
import { gameNoteLines } from '../lib/gameNoteLines';
import { lineTree, type SavedLine } from '../lib/annotations';

const sans = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7'.split(' ');
const positions: Position[] = [startPos()];
for (const s of sans) positions.push(playSan(positions[positions.length - 1], s)!.pos);
// The note on move i (sans[i]): read from after it, then before it, and by move number in the game.
const ctx = (i: number) => ({ bases: [positions[i + 1], positions[i]], game: positions });
let n = 0;
const newId = () => `l${++n}`;

describe('turning a review note into tried lines', () => {
  it('makes the note’s moves a line off the game, with the words after each move', () => {
    // A note on 3...a6 (index 5): Black's other try there, from before the move.
    const r = gameNoteLines({ positions, sans, ply: 5, lines: [], newId }, [{ text: 'I thought about 3...Nf6 4.O-O Nxe4 when the knight is active.', ctx: ctx(5), words: true }])!;
    expect(r.added).toBe(1);
    expect(r.lines[0]).toMatchObject({ from: 5, sans: ['Nf6', 'O-O', 'Nxe4'], notes: { '2': { comment: 'when the knight is active.' } } });
    expect(r.lead).toBe('I thought about');
  });

  it('starts the line where it leaves the game', () => {
    // On 4.Ba4 (index 6): "4...Nf6 5.d3" — Nf6 is the game's own move, so the line is 5.d3 instead of 5.O-O.
    const r = gameNoteLines({ positions, sans, ply: 6, lines: [], newId }, [{ text: 'Then 4...Nf6 the usual, 5.d3 quieter.', ctx: ctx(6), words: true }])!;
    expect(r.lines).toEqual([expect.objectContaining({ from: 8, sans: ['d3'], notes: { '0': { comment: 'quieter.' } } })]);
    // The words after the game's own move stay with the note.
    expect(r.lead).toBe('Then 4...Nf6 the usual,');
  });

  it('adds nothing a tried line already has, but its words still go on the moves', () => {
    const had: SavedLine[] = [{ id: 'old', from: 5, sans: ['Nf6', 'O-O', 'Nxe4', 'd4'] }];
    const r = gameNoteLines({ positions, sans, ply: 5, lines: had, newId }, [{ text: 'Or 3...Nf6 4.O-O Nxe4 grabbing a pawn.', ctx: ctx(5), words: true }])!;
    expect(r.added).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].notes).toEqual({ '2': { comment: 'grabbing a pawn.' } });
  });

  it('branches off a line with a variation in brackets, merged where they share moves', () => {
    const r = gameNoteLines({ positions, sans, ply: 5, lines: [], newId }, [{ text: '3...Nf6 4.O-O (4.d3 is slower) Nxe4', ctx: ctx(5), words: true }])!;
    expect(r.added).toBe(2);
    const tree = lineTree(r.lines.filter((l) => l.from === 5));
    expect(tree.map((t) => t.san)).toEqual(['Nf6']);
    expect(tree[0].next.map((t) => t.san)).toEqual(['O-O', 'd3']);
    expect(tree[0].next[1].line.notes?.['1']).toEqual({ comment: 'is slower' });
  });

  it('gives the words after a variation’s bracket to the line it branched off', () => {
    const r = gameNoteLines({ positions, sans, ply: 5, lines: [], newId }, [
      { text: 'I thought about 3...Nf6 4.O-O Nxe4 grabbing the pawn (4...Bc5 is calmer) but a6 felt safer.', ctx: ctx(5), words: true },
    ])!;
    const tree = lineTree(r.lines.filter((l) => l.from === 5));
    const [oo] = tree[0].next;
    expect(oo.next.map((x) => [x.san, x.line.notes?.['2']?.comment])).toEqual([
      ['Nxe4', 'grabbing the pawn but'],
      ['Bc5', 'is calmer'],
    ]);
    // a6 is the game's own move: it stays in the note, with its words.
    expect(r.lead).toBe('I thought about a6 felt safer.');
  });

  it('takes moves from your answers without their words, leaving the answers alone', () => {
    const r = gameNoteLines({ positions, sans, ply: 5, lines: [], newId }, [{ text: 'Why I played a6: I wanted 3...Nf6 4.O-O Nxe4 but got scared.', ctx: ctx(5), words: false }])!;
    expect(r.lines[0]).toEqual({ id: expect.any(String), from: 5, sans: ['Nf6', 'O-O', 'Nxe4'] });
    expect(r.lead).toBeUndefined();
  });

  it('reads a note on a move of a tried line from that line', () => {
    const tried: SavedLine = { id: 't', from: 5, sans: ['Nf6', 'O-O'] };
    // On 4.O-O of the tried line: "4...Be7" goes on from there; "4...Nxe4" is already... another try.
    const r = gameNoteLines(
      { positions, sans, ply: 6, line: tried, lines: [tried], newId },
      [{ text: 'Safer is 4...Be7 keeping it closed.', ctx: { bases: [] as Position[] }, words: true }].map((s) => {
        const p0 = positions[5];
        const p1 = playSan(p0, 'Nf6')!.pos;
        const p2 = playSan(p1, 'O-O')!.pos;
        return { ...s, ctx: { bases: [p2, p1] } };
      }),
    )!;
    expect(r.lines.find((l) => l.id !== 't')).toMatchObject({ from: 5, sans: ['Nf6', 'O-O', 'Be7'], notes: { '2': { comment: 'keeping it closed.' } } });
  });

  it('keeps the whole note when there are no moves in it', () => {
    expect(gameNoteLines({ positions, sans, ply: 5, lines: [], newId }, [{ text: 'Just a feeling.', ctx: ctx(5), words: true }])).toBeUndefined();
  });
});
