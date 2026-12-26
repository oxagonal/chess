import { describe, expect, it } from 'vitest';
import { levelChance, levelOf } from '../lib/levelChance';

const at = (rating: number, cp: number) => Math.round(levelChance({ cp }, rating));

describe('how White scores at your level', () => {
  it('is even at 0.0, and as far for Black as for White', () => {
    expect(at(1500, 0)).toBe(50);
    expect(levelChance({ cp: 200 }, 1500) + levelChance({ cp: -200 }, 1500)).toBeCloseTo(100);
  });
  it('gives the same lead more the stronger the players', () => {
    expect([700, 1300, 1500, 2100, 2300].map((r) => at(r, 200))).toEqual([60, 63, 65, 68, 70]);
    expect(at(1400, 200)).toBeGreaterThanOrEqual(at(1300, 200));
  });
  it('stays level past the ratings it was fitted on, and past ten pawns', () => {
    expect([at(300, 300), at(2900, 300)]).toEqual([at(700, 300), at(2300, 300)]);
    expect(levelChance({ cp: 2500 }, 1500)).toBe(levelChance({ cp: 1000 }, 1500));
    expect(levelChance({ mate: 2 }, 1500)).toBe(levelChance({ cp: 1000 }, 1500));
    expect(levelChance({ mate: -2 }, 1500)).toBe(levelChance({ cp: -1000 }, 1500));
  });
  it("goes by the game's ratings, as Lichess ones, or yours where it has none", () => {
    const you = { rating: 1500, ratingPool: 'lichess' as const };
    const g = { source: 'lichess' as const, whiteElo: 1800, blackElo: 1900 };
    expect(levelOf(g, you)).toBe(1850);
    expect(levelOf({ ...g, source: 'chesscom', whiteElo: 2000, blackElo: 2000 }, you)).toBe(2080);
    expect(levelOf({ ...g, source: 'chesscom', whiteElo: 1500, blackElo: undefined }, you)).toBe(1755);
    expect(levelOf({ ...g, whiteElo: undefined, blackElo: undefined }, you)).toBe(1500);
    expect(levelOf({ ...g, source: 'otb' }, { rating: 1600, ratingPool: 'chesscom-blitz' })).toBe(1850);
    expect(levelOf(undefined, you)).toBe(1500);
  });
});
