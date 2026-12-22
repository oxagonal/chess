import { describe, expect, it } from 'vitest';
import { gameShape, howItWent, outplayed } from '../lib/howItWent';
import { gameUcis } from '../lib/modelGames';

const split = (s: string) => s.split(' ');
// A game where nothing is taken: the knights go out and back (the evaluations say how it went).
const shuffle = Array.from({ length: 10 }, () => split('Nf3 Nf6 Ng1 Ng8')).flat();
const review = (sans: string[], cp: (i: number) => number) => ({ evals: Array.from({ length: sans.length + 1 }, (_, i) => ({ cp: cp(i) })), best: sans.map(() => null) });

describe('how a game went after the opening', () => {
  it('outplayed bit by bit: no slip of any size, the small losses add up', () => {
    // White loses 20 centipawns with every move, from level to −4.
    const t = howItWent(review(shuffle, (i) => -20 * Math.ceil(i / 2)), gameUcis(shuffle), 'white', 0)!;
    expect([t.how, t.tactical, t.biggest, t.shape]).toEqual(['gradual', 0, undefined, 'smooth']);
    expect(t.positional).toBeGreaterThan(25);
    expect(outplayed(t)).toBe(true);
  });

  it('a tactic: the queen given away decides it, and isn’t being outplayed', () => {
    const sans = split('e4 e5 Qh5 Nc6 Qxf7+ Kxf7 d3 d6 Nc3 Nf6');
    const t = howItWent(review(sans, (i) => (i <= 4 ? 20 : -850)), gameUcis(sans), 'white', 2)!;
    expect([t.how, t.positional, t.biggest?.ply, t.biggest?.tactic, t.shape]).toEqual(['tactic', 0, 4, true, 'sudden']);
    expect(outplayed(t)).toBe(false);
  });

  it('one positional mistake: a big slip with nothing taken, and nothing to win in the engine’s line', () => {
    // White's 6th move (ply 10) drops to −2.5 for good; the engine's line after it takes nothing.
    const r = { ...review(shuffle, (i) => (i <= 10 ? 0 : -250)), lines: shuffle.map((_, i) => (i === 11 ? ['g8f6', 'f3g1', 'f6g8'] : null)) };
    const t = howItWent(r, gameUcis(shuffle), 'white', 0)!;
    expect([t.how, t.biggest?.ply, t.biggest?.tactic]).toEqual(['positional', 10, false]);
    expect(outplayed(t)).toBe(true);
    // Outplayed first, then a tactic as well: still outplayed (the tactic only finished it).
    const both = howItWent(review(shuffle, (i) => (i <= 10 ? 0 : i <= 20 ? -250 : -900)), gameUcis(shuffle), 'white', 0)!;
    expect(both.positional).toBeGreaterThanOrEqual(20);
  });

  it('its shape: wild, balanced, a giveaway, sudden or smooth', () => {
    expect(gameShape([50, 70, 30, 70])).toBe('wild');
    expect(gameShape([50, 55, 45, 60, 40])).toBe('balanced');
    expect(gameShape([50, 85, 90, 40])).toBe('giveaway');
    expect(gameShape([50, 52, 48, 10, 5])).toBe('sudden');
    expect(gameShape([50, 45, 38, 30, 22, 15])).toBe('smooth');
  });
});
