import { describe, expect, it } from 'vitest';
import { pageName, summarizeUsage, usageText, type UsageActivity } from '../lib/usage';

const DAY = 86_400_000;
const MIN = 60_000;
// Noon today, so an hour either way stays on the same day.
const now = new Date().setHours(12, 0, 0, 0);

describe('What you use', () => {
  const activity: (UsageActivity & { note?: string; refId?: string })[] = [
    { third: 'tactics', what: 'puzzles', start: now - MIN * 30, ms: 20 * MIN },
    { third: 'tactics', what: 'puzzles', start: now - DAY, ms: 10 * MIN },
    { third: 'games', what: 'review', start: now - 2 * DAY, ms: 15 * MIN, refId: 'lichess:secretGameId' },
    { third: 'study', topic: 'openings', what: 'train-review', start: now - 3 * DAY, ms: 5 * MIN },
    { third: 'study', topic: 'other', what: 'log', start: now - 3 * DAY, ms: 30 * MIN, note: 'Read my private notes book' },
    // Before the period: left out.
    { third: 'study', topic: 'endgames', what: 'endgames', start: now - 40 * DAY, ms: 60 * MIN },
  ];
  const s = summarizeUsage({
    activity,
    reviews: [
      { reviewedAt: now - DAY, rating: 3 },
      { reviewedAt: now - DAY, rating: 1 },
    ],
    puzzles: [
      { startedAt: now - 2 * DAY, win: true },
      { startedAt: now - 5 * DAY, win: false, review: true },
      { startedAt: now - 5 * DAY, win: true, level: 'easier' },
    ],
    gamesReviewed: 2,
    now,
  });

  it('adds up time per page, the most first, and the days used', () => {
    expect(s.places.map((p) => [p.name, p.ms / MIN, p.visits])).toEqual([
      ['Puzzles', 30, 2],
      ['Logged by hand', 30, 1],
      ['Game review', 15, 1],
      ['Opening training: review', 5, 1],
    ]);
    expect(s.totalMs).toBe(80 * MIN);
    expect(s.byThird[0]).toEqual({ third: 'study', ms: 35 * MIN });
    // Today, yesterday, 2, 3 and 5 days ago.
    expect(s.daysUsed).toBe(5);
    expect(s.reviews).toEqual({ n: 2, missed: 1 });
    expect(s.puzzles).toEqual({ n: 3, right: 2, again: 1, inRuns: 1 });
  });

  it('puts nothing personal in the text: no notes, no games', () => {
    const text = usageText(s);
    expect(text).toContain('Puzzles (tactics): 30 min, 2 visits');
    expect(text).toContain('Days used: 5 of 30');
    expect(text).not.toMatch(/secret|private|notes book/i);
  });

  it('names a page it doesn’t know by its code only', () => {
    expect(pageName('train-missed')).toBe('Opening training: missed');
    expect(pageName('new page!')).toBe('newpage');
  });
});
