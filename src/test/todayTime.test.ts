import { beforeAll, describe, expect, it } from 'vitest';
import { keepGoing, keepTodayCaps, setTodayMinutes, todayCaps, todayExtra, todayMinutes, type TodayCaps } from '../services/todayTime';

const caps: TodayCaps = { puzzles: 6, mistakes: 5, reviews: 40, learn: 0, endgames: 0, recalls: 0, gameWaits: true };

describe('Time today', () => {
  beforeAll(() => {
    // (The tests run without a browser: a page's localStorage, in memory.)
    const m = new Map<string, string>();
    globalThis.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
  });
  it('keeps the caps it fitted for the time picked, until another time is picked', () => {
    setTodayMinutes(30);
    expect(todayCaps()).toBeUndefined();
    keepTodayCaps(caps);
    expect(todayCaps()).toEqual(caps);
    // Picking another time fits the day again.
    setTodayMinutes(45);
    expect(todayCaps()).toBeUndefined();
    // The whole list: no caps.
    keepTodayCaps(caps);
    setTodayMinutes(undefined);
    keepTodayCaps(caps);
    expect(todayCaps()).toBeUndefined();
  });

  it('keeps going after the session: a round fitted afresh, kept through a new time, ended by All', () => {
    setTodayMinutes(undefined);
    keepGoing(37);
    expect([todayMinutes(), todayExtra(), todayCaps()]).toEqual([37, true, undefined]);
    // Another time picked during the round: still the round, fitted again.
    keepTodayCaps(caps);
    setTodayMinutes(15);
    expect([todayMinutes(), todayExtra(), todayCaps()]).toEqual([15, true, undefined]);
    // The whole list: back to the day's plan.
    setTodayMinutes(undefined);
    expect(todayExtra()).toBe(false);
  });
});
