import { describe, expect, it } from 'vitest';
import { judgeLine, markTitle } from '../lib/judgeLine';

describe('marks along a line', () => {
  const evals = [{ cp: 30, best: 'g1f3' }, { cp: 30 }, { cp: 40 }, { cp: -400, best: 'd8d1' }, undefined];

  it('marks the moves that gave something up, on either side, and none it has no evaluation for', () => {
    const marks = judgeLine(evals, ['g1f3', 'g8f6', 'd1d8', 'e8d8'], true);
    expect(marks.map((m) => m?.judgement)).toEqual([undefined, undefined, 'blunder', undefined]);
    // (Black to move first: the same drop is a gift to Black, not Black's mistake.)
    expect(judgeLine(evals, ['g1f3', 'g8f6', 'd1d8', 'e8d8'], false)[2]).toBeUndefined();
  });

  it('says a mark in words, from White’s side', () => {
    const [, , blunder] = judgeLine(evals, ['g1f3', 'g8f6', 'd1d8', 'e8d8'], true);
    expect(markTitle(blunder!, 'Stockfish', 'Rg3')).toBe('A blunder, by Stockfish (+0.4 → −4.0; best was Rg3)');
    expect(markTitle(blunder!, 'Stockfish')).toBe('A blunder, by Stockfish (+0.4 → −4.0)');
  });
});
