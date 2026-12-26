import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { keyOf, playSan, startPos } from '../lib/chess';
import { insteadContext, noteSegments, type NoteContext } from '../lib/noteMoves';
import { thoughtText } from '../lib/threeWhys';

const sans = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4'.split(' ');
const positions: Position[] = [startPos()];
for (const s of sans) positions.push(playSan(positions[positions.length - 1], s)!.pos);
const moves = (text: string, ctx: NoteContext) => noteSegments(text, ctx).flatMap((s) => (s.move ? [s.move] : []));
// 3...a6 in the game (move index 5); 3...Nf6 sealed instead.
const usual: NoteContext = { bases: [positions[6], positions[5]], basePlies: [6, 5], game: positions };
const sealed = insteadContext(positions[5], 'g8f6', 5, positions)!;
const after = playSan(positions[5], 'Nf6')!.pos;

describe('words about a better move than the game’s', () => {
  it('read their moves from after that move, not the game’s', () => {
    const [oo, takes] = moves('O-O Nxe4 and the pawn is gone', sealed);
    expect(keyOf(oo.before)).toBe(keyOf(after));
    expect(takes.line).toEqual(['O-O', 'Nxe4']);
    // (From the game's own move, as the box did before: castling after 3...a6, and no knight on f6 to take with.)
    expect(moves('O-O Nxe4', usual).map((m) => m.san)).toEqual(['O-O']);
  });

  it('go by move number there too, and not into what the game went on with', () => {
    expect(moves('4.O-O Nxe4 5.Re1', sealed).map((m) => m.san)).toEqual(['O-O', 'Nxe4', 'Re1']);
    expect(moves('4.Ba4', sealed)[0].from).not.toBe(positions[6]);
  });

  it('can still name the move itself, or another try instead', () => {
    expect(moves('3...Nf6 4.O-O', sealed)[0].line).toEqual(['Nf6']);
    expect(moves('better than 3...d6', sealed).map((m) => m.san)).toEqual(['d6']);
  });

  it('read the same under the move, where the label names the better move', () => {
    const text = thoughtText({ works: 'O-O Nxe4 wins a pawn' }, 'a6', 'Nf6')!;
    expect(moves(text, usual).pop()!.line).toEqual(['Nf6', 'O-O', 'Nxe4']);
  });

  it('is nothing without a move that can be played there', () => {
    expect(insteadContext(positions[5], undefined, 5, positions)).toBeUndefined();
    expect(insteadContext(positions[5], 'e1e8', 5, positions)).toBeUndefined();
  });
});
