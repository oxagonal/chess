import { describe, expect, it } from 'vitest';
import { gameStructure, pawnsOnly, structureOf, yourPlans } from '../lib/structures';
import { playSan, startPos } from '../lib/chess';

const after = (line: string) => {
  let pos = startPos();
  for (const san of line.split(' ')) pos = playSan(pos, san)!.pos;
  return pos;
};

describe('pawn structures', () => {
  it('reads the named structures from the central pawns', () => {
    // Caro-Kann Panov: White's isolated d-pawn.
    expect(structureOf(after('e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7 cxd5 Nxd5'))).toEqual({ id: 'iqp', holder: 'white' });
    // Both sides with an isolated d-pawn: symmetrical.
    expect(structureOf(after('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 e3 c5 Nf3 cxd4 exd4'))).toEqual({ id: 'symmetrical' });
    // Exchange QGD: Carlsbad.
    expect(structureOf(after('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3'))).toEqual({ id: 'carlsbad', holder: 'white' });
    // French Advance chain.
    expect(structureOf(after('e4 e6 d4 d5 e5'))).toEqual({ id: 'french-chain', holder: 'white' });
    // King's Indian, closed center.
    expect(structureOf(after('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5'))).toEqual({ id: 'closed-center', holder: 'white' });
    // Najdorf with ...e5: the d5 hole.
    expect(structureOf(after('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5'))).toEqual({ id: 'boleslavsky', holder: 'white' });
    // Dragon.
    expect(structureOf(after('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'))).toEqual({ id: 'dragon', holder: 'white' });
    // The start: nothing named.
    expect(structureOf(startPos())).toBeUndefined();
  });

  it('takes a game’s structure from the one that holds most between moves 8 and 20', () => {
    const sans = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 O-O Qc2 Nbd7 Nge2 Re8 O-O Nf8 f3 Be6 Rad1 Rc8 Kh1 N6d7'.split(' ');
    const s = gameStructure(sans);
    expect(s?.id).toBe('carlsbad');
    expect(s?.ply).toBeGreaterThanOrEqual(14);
  });

  it('gives your plans for the side you are, and a pawns-only diagram', () => {
    expect(yourPlans({ id: 'iqp', holder: 'white' }, 'white').yours[0]).toMatch(/actively/);
    expect(yourPlans({ id: 'iqp', holder: 'white' }, 'black').yours[0]).toMatch(/Blockade/);
    const p = pawnsOnly(after('e4 e5 Nf3 Nc6'));
    expect([...p.board].every(([, piece]) => piece.role === 'pawn' || piece.role === 'king')).toBe(true);
  });
});

describe('marking a line’s moves', () => {
  it('marks the moves that give up winning chances, from the mover’s side', async () => {
    const { judgeLine } = await import('../lib/judgeLine');
    // Start 0.0; White's move keeps it; Black's move drops to +3.0 (a blunder for Black); White then drops to 0.0 (a blunder for White).
    const evals = [{ cp: 0, best: 'e2e4' }, { cp: 20, best: 'e7e5' }, { cp: 300 }, { cp: 0 }];
    const marks = judgeLine(evals, ['e2e4', 'f7f6', 'd2d4'], true);
    expect(marks[0]).toBeUndefined();
    expect(marks[1]?.judgement).toBe('blunder');
    expect(marks[2]?.judgement).toBe('blunder');
    // The engine's own move is never marked.
    expect(judgeLine([{ cp: 50, best: 'g1f3' }, { cp: -60 }], ['g1f3'], true)[0]).toBeUndefined();
    // Unknown positions: no mark.
    expect(judgeLine([undefined, { cp: 0 }], ['e2e4'], true)[0]).toBeUndefined();
  });
});
