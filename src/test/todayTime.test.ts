import { beforeAll, describe, expect, it } from 'vitest';
import { keepTodayCaps, setTodayMinutes, todayCaps, type TodayCaps } from '../services/todayTime';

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
});
