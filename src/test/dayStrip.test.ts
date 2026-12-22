import { describe, expect, it } from 'vitest';
import { dayStrip, partFill, partProgress, type StripStep } from '../lib/dayStrip';

const step = (id: StripStep['id'], over: Partial<StripStep> = {}): StripStep => ({
  id,
  title: id === 'tactics' ? 'Tactics' : id === 'games' ? 'Your games' : 'Study',
  time: { done: 0, target: 20 * 60_000 },
  done: false,
  ...over,
});

describe('dayStrip', () => {
  it('lights the part the exercise counts toward, and fills each as far as it has come', () => {
    const s = dayStrip([step('tactics', { items: { done: 4, total: 10 } }), step('games', { items: { done: 0, total: 13 } }), step('study', { items: { done: 7, total: 7 }, done: true })], 'tactics');
    expect(s.parts.map((p) => [p.id, p.here, p.done, Math.round(p.fill)])).toEqual([
      ['tactics', true, false, 40],
      ['games', false, false, 0],
      ['study', false, true, 100],
    ]);
    expect(s.done).toBe(1);
    expect(s.counted).toBe(3);
    expect(s.short).toBe('1 of 3 done');
    expect(s.label).toBe('Today: 1 of 3 parts done. Tactics 4 of 10 (this one), Your games 0 of 13, Study done.');
  });

  it('keeps a done part lit when you carry on in it (more puzzles after the day’s)', () => {
    const s = dayStrip([step('tactics', { items: { done: 10, total: 10 }, done: true }), step('games'), step('study')], 'tactics');
    expect(s.parts[0]).toMatchObject({ here: true, done: true, fill: 100 });
    expect(s.label).toContain('Tactics done (this one)');
  });

  it('leaves an idle part out of the count, and never lights it', () => {
    const s = dayStrip([step('tactics', { done: true, items: { done: 10, total: 10 } }), step('games', { idle: true }), step('study', { done: true })], 'games');
    expect(s.parts[1]).toMatchObject({ idle: true, here: false, done: false, fill: 0 });
    expect(s.counted).toBe(2);
    expect(s.done).toBe(2);
    expect(s.short).toBe('Day done');
  });

  it('draws a part Today has no row for as idle, in its place', () => {
    const s = dayStrip([step('tactics'), step('games')], 'study');
    expect(s.parts.map((p) => p.id)).toEqual(['tactics', 'games', 'study']);
    expect(s.parts[2]).toMatchObject({ idle: true, here: false });
    expect(s.counted).toBe(2);
  });

  it('measures a part with nothing to count by its time', () => {
    const t = { time: { done: 5 * 60_000, target: 20 * 60_000 } };
    expect(partFill(t)).toBe(25);
    expect(partProgress(t)).toBe('5 min of 20 min');
    expect(partFill({ time: { done: 0, target: 0 } })).toBe(0);
    expect(partFill({ items: { done: 3, total: 0 }, time: { done: 0, target: 0 } })).toBe(0);
  });
});
