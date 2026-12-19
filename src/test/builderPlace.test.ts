import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keptLine } from '../lib/builderPlace';

describe('keptLine: a builder opened from another keeps your position', () => {
  const qgd = new RepGraph('white', movesFromLines('q', 'white', ['d4 d5 c4 e6 Nc3 Nf6 Bg5', 'd4 d5 c4 c6 Nf3']));
  const nimzo = new RepGraph('white', movesFromLines('n', 'white', ['d4 Nf6 c4 e6 Nc3 Bb4']));

  it('keeps the line where the target has every move of it, and the rest it has', () => {
    expect(keptLine(qgd, 'white', { id: 'white', line: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 h6', at: '4', color: 'white' })).toEqual({
      sans: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5'],
      at: 4,
    });
    expect(keptLine(qgd, 'white', { id: 'white', line: 'd4 d5 c4 e6' })).toEqual({ sans: ['d4', 'd5', 'c4', 'e6'], at: 4 });
  });

  it("takes the target's own way to a position it reaches by another move order", () => {
    // 1.c4 e6 2.d4 d5 3.Nc3 is the QGD's 1.d4 d5 2.c4 e6 3.Nc3.
    expect(keptLine(qgd, 'white', { id: 'english', line: 'c4 e6 d4 d5 Nc3' })).toEqual({ sans: ['d4', 'd5', 'c4', 'e6', 'Nc3'], at: 5 });
  });

  it("keeps nothing at the start, in the other color, or where the target doesn't have the position", () => {
    expect(keptLine(qgd, 'white', { id: 'white', line: 'd4 d5', at: '0' })).toBeUndefined();
    expect(keptLine(qgd, 'white', { id: 'white', line: '' })).toBeUndefined();
    expect(keptLine(qgd, 'white', { id: 'black', line: 'd4 d5 c4', color: 'black' })).toBeUndefined();
    expect(keptLine(nimzo, 'white', { id: 'q', line: 'd4 d5 c4 e6' })).toBeUndefined();
    expect(keptLine(qgd, 'white', undefined)).toBeUndefined();
  });
});
