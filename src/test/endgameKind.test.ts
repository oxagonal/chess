import { describe, expect, it } from 'vitest';
import { ENDGAME_DRILLS } from '../data/endgames';
import { ENDGAME_FAMILIES, familyOf } from '../lib/endgameKind';

describe('the kind of ending a position is', () => {
  it.each([
    ['8/8/2k5/8/1PK5/8/8/8 w - - 0 1', 'Pawn endings'],
    ['3r4/8/4k3/8/4P3/4K3/8/2R5 w - - 0 1', 'Rook endings'],
    // (A rook against a pawn is one too.)
    ['8/8/8/8/3k4/3p4/8/3K3R w - - 0 1', 'Rook endings'],
    ['8/5kp1/8/3N1P2/6K1/8/2b5/8 w - - 0 1', 'Bishops and knights'],
    ['8/8/8/8/8/1K6/3p4/3k1Q2 w - - 0 1', 'Queen endings'],
    ['3r4/3bk3/8/4p3/4P3/4K3/3R4/2B5 w - - 0 1', 'Mixed pieces'],
    ['8/8/8/3k4/8/8/4K3/7R w - - 0 1', 'Basic mates'],
    ['8/8/8/3k4/8/8/3BKB2/8 w - - 0 1', 'Basic mates'],
    // Both with a piece: not a basic mate.
    ['8/8/8/3kr3/8/8/3QK3/8 w - - 0 1', 'Mixed pieces'],
    ['not a position', 'Mixed pieces'],
  ])('%s: %s', (fen, kind) => {
    expect(familyOf(fen)).toBe(kind);
  });

  it('puts every classic in one, the mates with the mates', () => {
    for (const d of ENDGAME_DRILLS) expect(ENDGAME_FAMILIES).toContain(familyOf(d.fen));
    expect(ENDGAME_DRILLS.filter((d) => d.group === 'Mates').every((d) => familyOf(d.fen) === 'Basic mates')).toBe(true);
    expect(ENDGAME_DRILLS.filter((d) => d.group === 'King and pawn').every((d) => familyOf(d.fen) === 'Pawn endings')).toBe(true);
  });
});
