import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { gradeCard, markKnown } from '../db/repertoire';
import { getSettings, updateSettings } from '../db/settings';
import { spacingFor } from '../db/spacing';
import { creditFor, yourMoves } from '../lib/gameCredit';
import { strengthOf } from '../lib/map';
import { isRare, laterAt, srsAt } from '../lib/rareMoves';
import { grade, isMature, newCard, Rating, State, waitDays } from '../lib/srs';
import { RARE_SPACING_KEY, spaceRareMoves } from '../services/rareSpacing';
import type { CoverageResult, ReviewCard, StoredGame } from '../lib/types';

const DAY = 86_400_000;
const NOW = Date.now();
const usual = { requestRetention: 0.9, maximumIntervalDays: 365 };
const wide = srsAt(usual, 0.8, true);

/** A move in regular reviews, last answered `ago` days ago with a memory of `days` days. */
const known = (key: string, ago: number, days = 10, color: 'white' | 'black' = 'white'): ReviewCard => ({
  ...newCard({ id: `${key}|e4`, color, fromKey: key, san: 'e4' }, NOW - 90 * DAY),
  state: State.Review, stability: days, difficulty: 5, scheduledDays: days, elapsedDays: days, reps: 4, lastReview: NOW - ago * DAY, due: NOW + (days - ago) * DAY,
});
const run = (over: Partial<CoverageResult> = {}): CoverageResult =>
  ({ repId: 'white', computedAt: NOW - DAY, threshold: 1 / 200, probs: { common: 0.2, edge: 0.01, rare: 0.006 }, ...over }) as CoverageResult;

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('which moves are rare', () => {
  it('goes by how often the position comes up: 1 in 100 is still common', () => {
    expect(['common', 'edge', 'rare', 'deeper than the run went'].map((k) => isRare(known(k, 1), run()))).toEqual([false, false, true, true]);
  });

  it('only calls a move rare when that is known', () => {
    expect(isRare(known('rare', 1), undefined)).toBe(false);
    // Added after the run: it hasn't been looked at.
    expect(isRare({ fromKey: 'new', createdAt: NOW }, run())).toBe(false);
    // A run that stopped at 1 in 50 can't tell 1 in 60 from 1 in 1,000.
    expect(isRare(known('unseen', 1), run({ threshold: 1 / 50 }))).toBe(false);
    // Counted from your own games: one you haven't met yet isn't known to be rare.
    expect(isRare(known('unseen', 1), run({ source: 'mygames' }))).toBe(false);
    expect(isRare(known('rare', 1), run({ source: 'mygames' }))).toBe(true);
  });
});

describe('a rare move waits longer', () => {
  it('at least twice as long at 80% as at 90%, and never at a higher target than yours', () => {
    expect(waitDays({ stability: 10 }, usual)).toBe(10);
    expect(waitDays({ stability: 10 }, wide)).toBeGreaterThan(20);
    expect(srsAt(usual, 0.8, false)).toBe(usual);
    expect(srsAt({ ...usual, requestRetention: 0.8 }, 0.85, true).requestRetention).toBe(0.8);
  });

  it('is not better known for it: its strength goes by its memory', () => {
    const c = grade(known('rare', 12), Rating.Good, wide, NOW);
    expect(c.scheduledDays).toBeGreaterThan(60);
    expect(c.stability).toBeLessThan(45);
    expect(strengthOf({ ...c, stability: 12 })).toBe('growing');
    expect(isMature({ ...c, stability: 12 })).toBe(false);
    // At the usual target the wait itself counts, its few days of chance included.
    expect(strengthOf({ state: State.Review, scheduledDays: 31, stability: 28 })).toBe('solid');
  });

  it('gets its later day once: the same again changes nothing, and nothing comes sooner', () => {
    const c = known('rare', 15);
    const later = laterAt(c, wide)!;
    expect(later.due).toBeGreaterThan(NOW);
    expect(later).toMatchObject({ stability: c.stability, lastReview: c.lastReview, reps: c.reps });
    expect(later.due - c.lastReview!).toBe(later.scheduledDays * DAY);
    expect(laterAt(later, wide)).toBeUndefined();
    expect(laterAt({ ...c, due: NOW + 300 * DAY }, wide)).toBeUndefined();
    expect(laterAt({ ...c, state: State.Relearning }, wide)).toBeUndefined();
    expect(laterAt({ ...c, stability: 5000 }, wide)!.scheduledDays).toBeLessThanOrEqual(365);
  });

  it('spreads moves learned together over several days', () => {
    const days = new Set(Array.from({ length: 40 }, (_, i) => laterAt(known(`rare ${i}`, 15), wide)!.scheduledDays));
    expect(days.size).toBeGreaterThan(4);
  });
});

describe('grading', () => {
  const wait = (c: ReviewCard) => c.due - c.lastReview!;
  it('uses it for every answer: a review, a game, a move marked as known', async () => {
    await db.coverage.put(run());
    await db.cards.bulkPut([known('common', 10), known('rare', 10), newCard({ id: 'c|a', color: 'white', fromKey: 'common', san: 'a' }, NOW - 9 * DAY), newCard({ id: 'r|a', color: 'white', fromKey: 'rare', san: 'a' }, NOW - 9 * DAY)]);
    const common = await gradeCard('common|e4', Rating.Good, 'review');
    const rare = await gradeCard('rare|e4', Rating.Good, 'review');
    expect(wait(rare!)).toBeGreaterThan(2 * wait(common!));
    // The memory is the same: only the day asked differs.
    expect(rare!.stability).toBeCloseTo(common!.stability, 6);
    await markKnown(['c|a', 'r|a']);
    const [c, r] = (await db.cards.bulkGet(['c|a', 'r|a'])) as ReviewCard[];
    expect(wait(r)).toBeGreaterThan(2 * wait(c));

    const g = { id: 'lichess:a', sans: ['e4', 'c5'], playedAt: NOW - DAY / 2, userColor: 'white', timeClass: 'blitz' } as StoredGame;
    const [id] = yourMoves(g);
    const card = { ...known(id.split('|')[0], 20), id };
    const after = (srs: Parameters<typeof creditFor>[2]) => wait(creditFor([{ game: g, ids: [id] }], new Map([[id, card]]), srs, NOW).cards[0]);
    expect(after(() => wide)).toBeGreaterThan(2 * after(usual));
  });

  it('notices a new run, and the setting that switches it off', async () => {
    const card = known('rare', 10);
    const target = async () => (await spacingFor(await getSettings()))(card).requestRetention;
    expect(await target()).toBe(0.9);
    await db.coverage.put(run());
    expect(await target()).toBe(0.8);
    await updateSettings({ rareRetention: 1 });
    expect(await target()).toBe(0.9);
  });
});

describe('the moves already learned', () => {
  it('moves the rare ones later, once', async () => {
    await db.coverage.put(run());
    await db.cards.bulkPut([known('common', 20), known('rare', 20), known('gone', 60, 5)]);
    expect(await spaceRareMoves()).toBe(2);
    const [common, rare, gone] = (await db.cards.bulkGet(['common|e4', 'rare|e4', 'gone|e4'])) as ReviewCard[];
    expect(common.due).toBeLessThan(NOW);
    expect(rare.due).toBeGreaterThan(NOW);
    // Known for 5 days and last seen 60 days ago: due at 80% too.
    expect(gone.due).toBeLessThan(NOW);
    expect(await spaceRareMoves()).toBeUndefined();
  });

  it('waits until both colors you train have a run, and leaves them alone with the setting off', async () => {
    await db.coverage.put(run());
    await db.cards.bulkPut([known('rare', 20), known('rare in black', 20, 10, 'black')]);
    expect(await spaceRareMoves()).toBeUndefined();
    expect(await db.kv.get(RARE_SPACING_KEY)).toBeUndefined();
    await db.coverage.put(run({ repId: 'black', probs: {} }));
    await updateSettings({ rareRetention: 1 });
    expect(await spaceRareMoves()).toBe(0);
  });
});
