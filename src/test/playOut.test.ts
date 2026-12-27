import { describe, expect, it } from 'vitest';
import { decided, fromTo, opponentPicks, pickHuman, standing, whereItSlipped } from '../lib/playOut';

const cp = (n: number) => ({ cp: n });

describe('playing a position out', () => {
  it('offers your rating, one easier and one harder, within what Maia knows', () => {
    const known = [600, 1500, 2600];
    expect(opponentPicks(2100, known)).toEqual([1900, 2100, 2300]);
    expect(opponentPicks(2600, known)).toEqual([2200, 2400, 2600]);
    expect(opponentPicks(600, known)).toEqual([600, 800, 1000]);
  });

  it('plays what people play, as often as they do, but never a rare move', () => {
    const moves = [
      { san: 'Nf3', share: 0.6 },
      { san: 'd4', share: 0.3 },
      { san: 'g4', share: 0.07 },
      { san: 'Ke2', share: 0.03 },
    ];
    const picked = Array.from({ length: 1000 }, (_, i) => pickHuman(moves, i / 1000)!.san);
    expect(picked.filter((s) => s === 'Nf3').length / 1000).toBeCloseTo(0.667, 1);
    expect(new Set(picked)).toEqual(new Set(['Nf3', 'd4']));
    expect(pickHuman([{ san: 'Kh1', share: 1 }], 0.99)?.san).toBe('Kh1');
    // (Forty moves, none likely: the likeliest.)
    expect(pickHuman(Array.from({ length: 40 }, (_, i) => ({ san: `m${i}`, share: i === 7 ? 0.04 : 0.0246 })), 0.5)?.san).toBe('m7');
    expect(pickHuman([], 0.5)).toBeUndefined();
  });

  it('says how you stand, from your side', () => {
    expect(standing(cp(30), 'white')).toBe('about level');
    expect(standing(cp(80), 'white')).toBe('a little better');
    expect(standing(cp(80), 'black')).toBe('a little worse');
    expect(standing(cp(-200), 'black')).toBe('clearly better');
    expect(standing({ mate: -3 }, 'white')).toBe('losing');
  });

  it('is decided once two turns running say so', () => {
    expect(decided(cp(30), [cp(20), cp(750)], 'white')).toBeUndefined();
    expect(decided(cp(30), [cp(720), cp(750)], 'white')).toBe('won');
    expect(decided(cp(30), [cp(720), cp(750)], 'black')).toBe('lost');
    expect(decided(cp(30), [cp(-800), { mate: -4 }], 'white')).toBe('lost');
    expect(decided(undefined, [cp(20)], 'white')).toBeUndefined();
  });

  it('a won position still has to be won', () => {
    expect(decided(cp(600), [cp(720), cp(750)], 'white')).toBeUndefined();
    expect(decided(cp(600), [cp(920), cp(950)], 'white')).toBe('won');
    // (A forced mate isn't mate yet.)
    expect(decided(cp(600), [{ mate: 6 }, { mate: 5 }], 'white')).toBeUndefined();
    expect(decided({ mate: 12 }, [{ mate: 9 }, { mate: 8 }], 'white')).toBeUndefined();
    // Losing it from there is said at once.
    expect(decided(cp(600), [cp(-720), cp(-750)], 'white')).toBe('lost');
  });

  it('names the move that cost the most, and the other mistakes', () => {
    const moves = [
      { at: 0, uci: 'a2a3', before: cp(140), after: cp(130), best: 'b2b3' },
      { at: 2, uci: 'a1c1', before: cp(300), after: cp(20), best: 'd1b3' },
      { at: 4, uci: 'g2g4', before: cp(150), after: cp(-10), best: 'g2g3' },
      // (The best move costs nothing, whatever a deeper look says after it.)
      { at: 6, uci: 'h2h3', before: cp(100), after: cp(-300), best: 'h2h3' },
    ];
    const r = whereItSlipped(moves, 'white');
    expect(r.slip?.uci).toBe('a1c1');
    expect(fromTo(r.slip!)).toBe('+3.0 → +0.2');
    expect(r.more.map((m) => m.uci)).toEqual(['g2g4']);
  });

  it('with no mistake: the costliest when it drifted, nothing when it held', () => {
    expect(whereItSlipped([{ at: 0, uci: 'a2a3', before: cp(140), after: cp(70), best: 'b2b3' }], 'white')).toMatchObject({ drift: { uci: 'a2a3' }, more: [] });
    expect(whereItSlipped([{ at: 0, uci: 'a2a3', before: cp(-140), after: cp(-150), best: 'b2b3' }], 'black')).toEqual({ more: [] });
    expect(whereItSlipped([], 'white')).toEqual({ more: [] });
  });
});
