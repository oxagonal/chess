import { describe, expect, it } from 'vitest';
import { dayTargets, minutesADay, weekCatchUp } from '../lib/plan';

const MIN = 60_000;

describe('your plan', () => {
  it('splits the week over your training days, nothing on the others', () => {
    const days = [0, 1, 2, 4, 5];
    expect(dayTargets([], 375, 0, days).total).toBe(75 * MIN);
    expect(dayTargets([], 375, 3, days).total).toBe(0);
    // Unset: every day, a seventh, as before.
    expect(dayTargets([], 420, 3).total).toBe(60 * MIN);
    // A day's own slots still come first.
    expect(dayTargets([{ day: 3, third: 'tactics', minutes: 20 }], 375, 3, days).total).toBe(20 * MIN);
    expect(minutesADay(375, days)).toBe(75);
  });

  it('moves a missed day onto the rest of the week, at most half again a day', () => {
    // Thursday (3) with nothing done yet, training Mon–Fri plus Sat at 60 min: 6 h planned.
    const w = weekCatchUp(0, 360, 3, [0, 1, 2, 3, 4, 5]);
    expect(w.daysLeft).toBe(3);
    expect(w.perDayMs).toBe(90 * MIN);
    // On plan: nothing to catch up.
    expect(weekCatchUp(360 * MIN, 360, 3, [0, 1, 2, 3, 4, 5]).perDayMs).toBe(0);
  });
});
