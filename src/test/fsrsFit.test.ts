import { createEmptyCard, default_w, fsrs, Rating, State, type Card } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { FIT_LEAST, fitDue, fitMemory, histories, lossOf, STANDARD } from '../lib/fsrsFit';
import { grade, newCard, retrievability, spacing, srsOf } from '../lib/srs';

const DAY = 86_400_000;
const T0 = new Date(2026, 7, 1, 20).getTime();

type Row = Parameters<typeof histories>[0][number];
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A made-up player whose memory follows `truth`, scheduled with the standard numbers; on day `bad` three answers in four are wrong. */
function played({ truth = default_w as readonly number[], cards = 500, perDay = 12, days = 60, seed = 1, bad = -1 } = {}): Row[] {
  const R = rng(seed);
  const app = fsrs({ enable_fuzz: false });
  const mind = fsrs({ w: [...truth], enable_fuzz: false });
  const rows: Row[] = [];
  const all: { id: string; app: Card; mind: Card }[] = [];
  for (let d = 0; d < days; d++) {
    const start = T0 + d * DAY;
    let k = 0;
    const answer = (c: (typeof all)[number], right: number, known = false) => {
      const at = new Date(start + k++ * 6000);
      const g = R() < right ? Rating.Good : Rating.Again;
      rows.push({ cardId: c.id, rating: g, state: c.app.state, reviewedAt: at.getTime(), source: 'review' } as Row);
      c.app = app.next(c.app, at, g).card;
      c.mind = mind.next(c.mind, at, known ? Rating.Good : g).card;
      return g === Rating.Good;
    };
    for (const c of all.filter((x) => x.app.due.getTime() <= start + DAY / 4)) {
      const t = Math.floor(start / DAY) - Math.floor(c.mind.last_review!.getTime() / DAY);
      const p = t ? mind.forgetting_curve(t, c.mind.stability) : 0.97;
      if (!answer(c, d === bad && t ? 0.25 : p, d === bad)) answer(c, 0.97);
    }
    for (let i = 0; i < perDay && all.length < cards; i++) {
      const c = { id: `c${all.length}`, app: createEmptyCard(new Date(start)), mind: createEmptyCard(new Date(start)) };
      all.push(c);
      answer(c, 1);
      answer(c, 0.95);
    }
  }
  return rows;
}

/** Someone who forgets much faster than most: what they learn lasts a third as long, and grows less with each answer. */
const FORGETS = default_w.map((x, i) => (i < 4 ? x * 0.35 : i === 8 ? x * 0.75 : x));

describe('fitting the spacing to your answers', () => {
  it('starts from the numbers ts-fsrs has, and its gradient is exact', () => {
    expect(STANDARD).toEqual(default_w);
    const h = histories(played({ cards: 60, days: 40 }));
    const w = default_w.map((x, i) => x * (i % 2 ? 1.05 : 0.96));
    const { grad } = lossOf(h, w);
    for (let i = 0; i < w.length; i++) {
      const e = Math.max(1e-5, Math.abs(w[i]) * 1e-5);
      const at = (d: number) => lossOf(h, w.map((x, j) => (j === i ? x + d : x))).loss;
      expect(grad[i]).toBeCloseTo((at(e) - at(-e)) / (2 * e), 3);
    }
  });

  it("fits someone who forgets faster, and their reviews come sooner", () => {
    const fit = fitMemory(played({ truth: FORGETS }), T0 + 60 * DAY);
    expect(fit.w).toHaveLength(21);
    expect(fit.yours!).toBeLessThan(fit.standard!);
    const mine = spacing(srsOf({ requestRetention: 0.9, maxIntervalDays: 365, fitMemory: true, srsFit: fit }));
    const usual = spacing(srsOf({ requestRetention: 0.9, maxIntervalDays: 365, fitMemory: false, srsFit: fit }));
    expect(mine[1]).toBeLessThan(usual[1]);
    expect(mine[3]).toBeLessThan(usual[3] / 2);
  });

  it('keeps the standard numbers for someone they fit', () => {
    const fit = fitMemory(played({ seed: 3 }));
    expect(fit.answers).toBeGreaterThan(FIT_LEAST);
    expect(fit.w).toBeUndefined();
  });

  it("leaves out one very bad day, and isn't skewed by it", () => {
    const usual = played({ seed: 5 });
    const tilted = played({ seed: 5, bad: 45 });
    const fit = fitMemory(tilted);
    expect(fit.odd).toEqual([new Date(T0 + 45 * DAY).setHours(0, 0, 0, 0)]);
    expect(fitMemory(usual).odd).toEqual([]);
    expect(fit.w).toBeUndefined();
  });

  it('waits for enough answers, and never counts a game', () => {
    const rows = played({ cards: 40, days: 20 });
    const few = fitMemory(rows);
    expect(few.answers).toBeLessThan(FIT_LEAST);
    expect(few.standard).toBeUndefined();
    const games = rows.map((r) => ({ ...r, source: 'game' as const }));
    expect(fitMemory(games).answers).toBe(0);
  });

  it('is due with enough logged, then monthly or once half as much again is answered', () => {
    const last = { at: T0, rows: 1000, answers: 600, odd: [] };
    expect(fitDue(undefined, FIT_LEAST - 1)).toBe(false);
    expect(fitDue(undefined, FIT_LEAST)).toBe(true);
    expect(fitDue(last, 1100, T0 + 5 * DAY)).toBe(false);
    expect(fitDue(last, 1500, T0 + 5 * DAY)).toBe(true);
    expect(fitDue(last, 1100, T0 + 30 * DAY)).toBe(true);
  });
});

describe('your own numbers in use', () => {
  const card = { ...newCard({ id: 'c', color: 'white', fromKey: 'k', san: 'e4' }, T0), state: State.Review, stability: 10, difficulty: 5, lastReview: T0, due: T0 + 10 * DAY, reps: 3 };
  const fit = { w: FORGETS, since: T0 + 20 * DAY };
  const s = { requestRetention: 0.9, maxIntervalDays: 365, srsFit: fit };

  it('counts from the day they came in, and only while the setting is on', () => {
    const on = srsOf({ ...s, fitMemory: true });
    const off = srsOf({ ...s, fitMemory: false });
    expect(off.w).toBeUndefined();
    const before = T0 + 12 * DAY;
    const after = T0 + 22 * DAY;
    expect(grade(card, Rating.Good, on, before).stability).toBe(grade(card, Rating.Good, off, before).stability);
    expect(grade(card, Rating.Good, on, after).stability).toBeLessThan(grade(card, Rating.Good, off, after).stability);
    expect(retrievability(card, before, on)).toBe(retrievability(card, before, off));
  });
});
