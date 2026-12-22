import { describe, expect, it } from 'vitest';
import { addCounts, buttonRows, buttonText, buttonWords, dayKey, pageOf, type ButtonCounts } from '../lib/buttonUsage';

const DAY = 86_400_000;
const now = new Date(2026, 11, 22, 12).getTime();

describe('counting buttons', () => {
  it("knows a page by its address's first part", () => {
    expect(pageOf('#/')).toBe('home');
    expect(pageOf('#/puzzles?go=all&as=run')).toBe('puzzles');
    expect(pageOf('#/games/lichess%3Aabc')).toBe('games/…');
    expect(pageOf('#/repertoire/white?line=e4')).toBe('repertoire/…');
  });

  it('folds numbers, cuts opponents, and leaves out what has no words', () => {
    expect(buttonWords('Review 7')).toBe('Review #');
    expect(buttonWords('  Start today’s session →  ')).toBe('Start today’s session');
    expect(buttonWords('Next game to review: vs SomeOpponent, Lost →')).toBe('Next game to review: vs …');
    expect(buttonWords('1:25 / 5:00')).toBe('');
    expect(buttonWords('‹')).toBe('‹');
    expect(buttonWords('x'.repeat(60))).toHaveLength(40);
  });

  it('adds up days and devices, and forgets old days', () => {
    const a: ButtonCounts = {};
    addCounts(a, dayKey(now - 70 * DAY), { 'home|Old': [1, 1] }, now - 70 * DAY);
    addCounts(a, dayKey(now), { 'home|Start': [3, 2], 'puzzles|Run': [5, 0] }, now);
    expect(Object.keys(a)).toEqual([dayKey(now)]);
    const b: ButtonCounts = {};
    addCounts(b, dayKey(now - DAY), { 'home|Start': [1, 1] }, now);
    const rows = buttonRows([a, b], now);
    expect(rows[0]).toEqual({ page: 'home', words: 'Start', seen: 4, pressed: 3 });
    expect(rows.find((r) => r.words === 'Run')).toEqual({ page: 'puzzles', words: 'Run', seen: 5, pressed: 0 });
  });

  it('copies the most pressed and the never pressed', () => {
    const t = buttonText(
      [
        { page: 'home', words: 'Start', seen: 30, pressed: 25 },
        { page: 'puzzles', words: 'Run', seen: 12, pressed: 0 },
        { page: 'plan', words: 'Log', seen: 3, pressed: 0 },
      ],
      now - 5 * DAY,
    );
    expect(t).toContain('Home: Start · pressed 25 of 30 shown');
    expect(t).toContain('Tactics: Run · pressed 0 of 12 shown');
    // (Shown too few times to say.)
    expect(t).not.toContain('Log');
  });
});
