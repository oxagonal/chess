import { describe, expect, it } from 'vitest';
import { focusAt, startTurns, turnAt, withPicked } from '../lib/studyTurns';
import { mergeSettings, patchSettings } from '../lib/settingsMerge';

/** Noon on a day of January 2026 (the 5th is a Monday). */
const jan = (d: number, h = 12) => new Date(2026, 0, d, h).getTime();

describe('study turns', () => {
  it('starts on the nearest Monday, so the first turn is never cut to a few days', () => {
    expect(startTurns(2, 'endgames', jan(5, 0)).from).toBe('2026-01-05');
    expect(startTurns(2, 'endgames', jan(7)).from).toBe('2026-01-05');
    expect(startTurns(2, 'endgames', jan(8)).from).toBe('2026-01-12');
    expect(startTurns(2, 'endgames', jan(11, 23)).from).toBe('2026-01-12');
    expect(startTurns(2, 'other', jan(5)).first).toBe('openings');
  });

  it('goes openings, endgames, positional and round, changing at midnight before a Monday', () => {
    const turns = startTurns(2, 'endgames', jan(5));
    expect(turnAt(turns, jan(5))).toEqual({ topic: 'endgames', next: 'positional', until: jan(19, 0) });
    expect(turnAt(turns, jan(18, 23)).topic).toBe('endgames');
    expect(turnAt(turns, jan(19, 0))).toEqual({ topic: 'positional', next: 'openings', until: new Date(2026, 1, 2).getTime() });
    expect(turnAt(turns, new Date(2026, 1, 2).getTime()).topic).toBe('openings');
    expect(turnAt(turns, new Date(2026, 1, 16).getTime()).topic).toBe('endgames');
  });

  it('is the picked topic already before the first Monday', () => {
    const turns = startTurns(1, 'positional', jan(9));
    expect(turnAt(turns, jan(9))).toEqual({ topic: 'positional', next: 'openings', until: jan(19, 0) });
  });

  it('changes on Mondays right through a clock change', () => {
    const turns = startTurns(1, 'openings', new Date(2026, 2, 2, 12).getTime());
    for (let w = 0; w < 40; w++) {
      const monday = new Date(2026, 2, 2 + 7 * w);
      const topic = ['openings', 'endgames', 'positional'][w % 3];
      expect(turnAt(turns, monday.getTime()).topic).toBe(topic);
      expect(turnAt(turns, monday.getTime() - 1).topic).toBe(['openings', 'endgames', 'positional'][Math.max(0, w - 1) % 3]);
      expect(new Date(turnAt(turns, monday.getTime()).until).getDay()).toBe(1);
    }
  });

  it('leaves the focus alone when they don’t take turns', () => {
    expect(focusAt({ studyFocus: 'positional' }, jan(5))).toBe('positional');
    expect(focusAt({ studyFocus: 'positional', studyTurns: startTurns(1, 'openings', jan(5)) }, jan(13))).toBe('endgames');
  });

  it('a focus picked by hand starts its turn; Other ends the turns', () => {
    const stored = { studyTurns: startTurns(4, 'openings', jan(5)) };
    expect(withPicked({ studyFocus: 'positional' }, stored, jan(20))).toEqual({ studyFocus: 'positional', studyTurns: { weeks: 4, from: '2026-01-19', first: 'positional' } });
    expect(withPicked({ studyFocus: 'other' }, stored, jan(20))).toEqual({ studyFocus: 'other', studyTurns: undefined });
    expect(withPicked({ studyFocus: 'positional' }, {}, jan(20))).toEqual({ studyFocus: 'positional' });
    const other: { weeklyMinutes: number; studyFocus?: 'openings' } = { weeklyMinutes: 60 };
    expect(withPicked(other, stored, jan(20))).toBe(other);
  });
});

describe('a setting put back to unset', () => {
  // (Through sync a row is JSON: what's undefined is gone from it.)
  const synced = (v: Record<string, unknown>) => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
  const old = synced(patchSettings(undefined, 1, { trainDays: [0, 2], studyTurns: { weeks: 2 } }, 100));
  const off = synced(patchSettings(old, 100, { trainDays: undefined, studyTurns: undefined }, 200));

  it('stays unset on the other device too, whichever side it comes from', () => {
    expect(mergeSettings(old, 100, off, 200)).not.toHaveProperty('trainDays');
    expect(mergeSettings(off, 200, old, 100)).not.toHaveProperty('studyTurns');
  });

  it('is not brought back by a third device, and a later change still wins', () => {
    const both = synced(mergeSettings(off, 200, off, 200));
    expect(mergeSettings(old, 100, both, 200)).not.toHaveProperty('trainDays');
    const later = synced(patchSettings(old, 100, { trainDays: [1] }, 300));
    expect(mergeSettings(off, 200, later, 300).trainDays).toEqual([1]);
    expect(mergeSettings(later, 300, off, 200).trainDays).toEqual([1]);
  });
});
