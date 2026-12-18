import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { figurine, PieceIcon } from '../components/PieceIcon';

type Part = ReactElement<{ role?: string; filled?: boolean; children?: string }>;
const parts = (san: string, white: boolean) => figurine(san, white) as Part[];
const describeParts = (san: string, white: boolean) =>
  parts(san, white).map((p) => (p.type === PieceIcon ? `[${p.props.role}${p.props.filled ? '' : ' outline'}]` : p.props.children));

describe('figurine', () => {
  it('writes the piece letter as an icon, solid for White and an outline for Black', () => {
    expect(describeParts('Nf3', true)).toEqual(['[knight]', 'f3']);
    expect(describeParts('Bxe7+', false)).toEqual(['[bishop outline]', 'xe7+']);
  });
  it('leaves pawn moves and castling as they are', () => {
    expect(describeParts('e4', true)).toEqual(['e4']);
    expect(describeParts('O-O', false)).toEqual(['O-O']);
  });
  it('writes a promotion piece as an icon too, keeping what follows', () => {
    expect(describeParts('exd8=Q+', true)).toEqual(['exd8=', '[queen]', '+']);
    expect(describeParts('b1=N', false)).toEqual(['b1=', '[knight outline]']);
  });
});
