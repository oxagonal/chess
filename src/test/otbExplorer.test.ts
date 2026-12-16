import { describe, expect, it } from 'vitest';
import { START_KEY } from '../lib/chess';
import { cellOf, cellParts, positionHash, ratingBand, RATING_BANDS, shardOf, SHARDS, statsOf, timeClassIndex, yearBand, YEAR_BANDS, type StoredMove } from '../lib/otbExplorer';

describe('the over-the-board explorer format', () => {
  it('fingerprints positions the same way every time, and spreads them over the files', () => {
    const h = positionHash(START_KEY);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(positionHash(START_KEY)).toBe(h);
    expect(positionHash(START_KEY.replace(' w ', ' b '))).not.toBe(h);
    const s = shardOf(h);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(SHARDS);
  });

  it('puts each game in a rating band, a year band and a time control', () => {
    expect(ratingBand(2450, 2390)).toBe(4);
    expect(ratingBand(0, 2300)).toBe(RATING_BANDS.length - 1);
    expect(ratingBand(1500, 1700)).toBe(0);
    expect(yearBand(2017)).toBe(2);
    expect(yearBand(0)).toBe(YEAR_BANDS.length - 1);
    expect(timeClassIndex('bullet')).toBe(2);
    const c = cellOf(3, 4, 1);
    expect(cellParts(c)).toEqual({ rating: 3, year: 4, time: 1 });
  });

  it('counts a position’s moves with the filters', () => {
    // 1.e4: 2200s classical since 2023 (5 wins, 3 draws, 2 losses) and 2600+ blitz (1 win). 1.d4: unrated rapid.
    const moves: StoredMove[] = [
      ['e2e4', [cellOf(3, 4, 0), 5, 3, 2, cellOf(5, 4, 2), 1, 0, 0]],
      ['d2d4', [cellOf(6, 1, 1), 0, 1, 0]],
    ];
    const all = statsOf(START_KEY, moves, { ratings: [], years: [], times: [] });
    expect(all.total).toBe(12);
    expect(all.moves.map((m) => m.san)).toEqual(['e4', 'd4']);
    const classical2200 = statsOf(START_KEY, moves, { ratings: [3], years: [], times: ['classical'] });
    expect(classical2200.moves).toEqual([{ san: 'e4', uci: 'e2e4', white: 5, draws: 3, black: 2 }]);
    expect(statsOf(START_KEY, undefined, { ratings: [], years: [], times: [] }).total).toBe(0);
  });
});
