import { beforeEach, describe, expect, it } from 'vitest';
import { leftFromToday, noteFromToday, openedFromToday } from '../services/fromToday';

beforeEach(() => {
  const m = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
});

describe('a page opened from Today', () => {
  it("is Today's while you're on it (a step within it too), and not once you've gone on to another page", () => {
    noteFromToday('#/games/g1');
    leftFromToday('#/games/g1?ply=12');
    expect(openedFromToday('#/games/g1')).toBe(true);
    // Back to Home, then the Games tab back to the same review: its way back is to your games now.
    leftFromToday('#/');
    expect(openedFromToday('#/games/g1')).toBe(false);
  });
});
