import { describe, expect, it } from 'vitest';
import { dayName, fixId, fixItems, holeAt, nextFix, pickFixes, SKIP_DAYS, skipFix, type FixDay, type FixNow, type Hole } from '../lib/fixToday';
import { START_KEY } from '../lib/chess';

const hole = (color: Hole['color'], line: string, prob: number): Hole => {
  const path = line.split(' ');
  return { color, path, san: path.at(-1), prob };
};
const HOLES = [hole('white', 'e4 c5 Nf3 a6', 0.05), hole('black', 'd4', 0.04), hole('white', 'e4 e5 Nf3 d6', 0.03), hole('white', 'e4 c5 Nf3 g6', 0.02), hole('black', 'e4 c5 b4', 0.01)];
const all = async () => true;
const DAY = 86_400_000;

describe("today's openings to fix", () => {
  it('takes the likeliest ones still without an answer, and counts the rest', async () => {
    const { items, more } = await pickFixes(HOLES, 3, all);
    expect(items.map((f) => f.path.join(' '))).toEqual(['e4 c5 Nf3 a6', 'd4', 'e4 e5 Nf3 d6']);
    expect(more).toBe(2);
    // Answered since the run: not one of them, nor waiting.
    const later = await pickFixes(HOLES, 3, async (f) => f.path.join(' ') !== 'd4');
    expect(later.items.map((f) => f.prob)).toEqual([0.05, 0.03, 0.02]);
    expect(later.more).toBe(1);
  });

  it('takes a position once, whatever the move order', async () => {
    const twice = [hole('black', 'd4 Nf6 c4 e6 Nf3 d5 Nc3', 0.04), hole('black', 'Nf3 d5 d4 Nf6 c4 e6 Nc3', 0.03), HOLES[4]];
    expect((await pickFixes(twice, 3, all)).items).toHaveLength(2);
  });

  it('knows the position, and your last move on the way there', () => {
    const at = holeAt(['e4', 'c5', 'Nf3', 'a6'], 'white')!;
    expect(at.key.split(' ')[1]).toBe('w');
    expect(at.after!.san).toBe('Nf3');
    expect(at.after!.fromKey.split(' ')[1]).toBe('w');
    // Their first move has no answer: nothing of yours before it. An illegal line is no hole.
    expect(holeAt(['d4'], 'black')!.after).toBeUndefined();
    expect(holeAt([], 'white')).toEqual({ key: START_KEY });
    expect(holeAt(['e5'], 'white')).toBeUndefined();
  });

  const now = (i: number, more: Partial<FixNow> = {}): FixNow => ({ color: 'white', path: [], key: `k${i}`, prob: 0.1, done: false, ...more });

  it('counts the ones left, without those you skipped', () => {
    expect(fixItems([now(1, { done: true }), now(2), now(3)])).toEqual({ done: 1, total: 3 });
    expect(fixItems([now(1, { done: true }), now(2, { skipped: true }), now(3)])).toEqual({ done: 1, total: 2 });
    // Fitted to a short day: one of them, and none lost that's done.
    expect(fixItems([now(1), now(2), now(3)], 1)).toEqual({ done: 0, total: 1 });
    expect(fixItems([now(1, { done: true }), now(2, { done: true }), now(3)], 1)).toEqual({ done: 2, total: 2 });
    expect(fixItems(null)).toEqual({ done: 0, total: 0 });
  });

  it('goes on to the next one open, round to the ones before', () => {
    const f = [now(1), now(2, { done: true }), now(3), now(4, { skipped: true })];
    expect(nextFix(f)!.key).toBe('k1');
    expect(nextFix(f, fixId(f[0]))!.key).toBe('k3');
    expect(nextFix(f, fixId(f[2]))!.key).toBe('k1');
    expect(nextFix([f[1], f[3]])).toBeUndefined();
    // The last one open: nothing after it.
    expect(nextFix([f[1], f[2]], fixId(f[2]))).toBeUndefined();
  });

  it('leaves a skipped one for a week', async () => {
    const t = Date.UTC(2026, 11, 27, 20);
    const { items, more } = await pickFixes(HOLES, 3, all, {}, t);
    const day: FixDay = { day: dayName(t), items, more, later: { gone: t - 1 } };
    const after = skipFix(day, fixId(items[0]), t);
    expect(after.items.map((f) => !!f.skipped)).toEqual([true, false, false]);
    expect(Object.keys(after.later!)).toEqual([fixId(items[0])]);
    const next = async (days: number) => (await pickFixes(HOLES, 3, all, after.later, t + days * DAY)).items[0].prob;
    expect(await next(1)).toBe(0.04);
    expect(await next(SKIP_DAYS + 1)).toBe(0.05);
    // It still counts among the ones that wait.
    expect((await pickFixes(HOLES, 5, all, after.later, t + DAY)).more).toBe(1);
  });
});
