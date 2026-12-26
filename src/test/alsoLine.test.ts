import { describe, expect, it } from 'vitest';
import { placeAlso } from '../lib/alsoLine';

const lines = (depth: number, ...scores: number[]) => scores.map((score) => ({ score, depth }));

describe("the Engine box's extra row", () => {
  // Black to move in a drawn rook endgame: the sixth-best move said −0.41 at depth 14, beside lines at depth 28.
  const black = lines(28, -15, -12, -9, -7, -5);

  it('keeps a shallow number out when it says better than a line searched deeper', () => {
    expect(placeAlso(black, { score: -41, depth: 14 }, 'black')).toEqual({ at: 5, sure: false });
    expect(placeAlso(lines(24, 30, 20), { score: 25, depth: 18 }, 'white')).toEqual({ at: 2, sure: false });
  });

  it('shows one that agrees with the lines, however deep it is', () => {
    expect(placeAlso(black, { score: 0, depth: 16 }, 'black')).toEqual({ at: 5, sure: true });
    expect(placeAlso(black, { score: -5, depth: 16 }, 'black')).toEqual({ at: 5, sure: true });
    expect(placeAlso(lines(24, 30, 20), { score: -150, depth: 14 }, 'white')).toEqual({ at: 2, sure: true });
  });

  it('puts it among them by its evaluation once it is about as deep', () => {
    expect(placeAlso(black, { score: -10, depth: 28 }, 'black')).toEqual({ at: 2, sure: true });
    expect(placeAlso(black, { score: -41, depth: 26 }, 'black')).toEqual({ at: 0, sure: true });
    expect(placeAlso(black, { score: -41, depth: 25 }, 'black')).toEqual({ at: 5, sure: false });
    expect(placeAlso(lines(18, 30, 20), { score: 25, depth: 18 }, 'white')).toEqual({ at: 1, sure: true });
  });

  it('waits for depth 14, even beside shallow lines', () => {
    expect(placeAlso(lines(12, 30), { score: -80, depth: 9 }, 'white')).toEqual({ at: 1, sure: false });
    expect(placeAlso(lines(12, 30), { score: 50, depth: 14 }, 'white')).toEqual({ at: 0, sure: true });
  });
});
