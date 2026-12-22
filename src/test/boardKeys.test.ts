import { describe, expect, it } from 'vitest';
import { BOARD_KEYS, keyScreen } from '../lib/boardKeys';

describe('the board screens’ keys', () => {
  it('knows which board screen an address is', () => {
    expect(keyScreen('#/train?mode=review&rep=all&t=1')).toBe('train');
    expect(keyScreen('#/repertoire/abc')).toBe('builder');
    expect(keyScreen('#/repertoire')).toBeUndefined();
    expect(keyScreen('#/games/g1')).toBe('review');
    expect(keyScreen('#/games')).toBeUndefined();
    expect(keyScreen('#/puzzles?go=all&as=run')).toBe('puzzle');
    expect(keyScreen('#/puzzles')).toBeUndefined();
    expect(keyScreen('#/mistakes?start=1&size=5')).toBe('puzzle');
    expect(keyScreen('#/endgames?drill=next')).toBe('endgame');
    expect(keyScreen('')).toBeUndefined();
  });
  it('gives the same keys the same job on every screen', () => {
    for (const s of BOARD_KEYS) expect(s.rows[0].keys).toEqual(['←', '→']);
    const jobs = new Map<string, Set<string>>();
    for (const s of BOARD_KEYS) for (const r of s.rows) for (const k of r.keys) jobs.set(k, (jobs.get(k) ?? new Set()).add(s.screen));
    // Every screen steps with the arrows and goes to the ends with Home and End.
    for (const k of ['←', '→', 'Home', 'End']) expect(jobs.get(k)?.size).toBe(BOARD_KEYS.length);
  });
});
