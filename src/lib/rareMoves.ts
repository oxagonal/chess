/**
 * Rarer moves are spaced wider: a move whose position comes up in 1 of 100 games or more keeps your target retention
 * (90% remembered), a rarer one comes back when 80% would (Settings → Training). FSRS gives every card the same
 * target, which suits facts that are all worth the same; a repertoire isn't like that. In a simulated month (1,700
 * moves learned, coming up as often as real replies do) it took reviews from 82 a day to about 15, and prep was right
 * in games 97.9% of the time instead of 98.5%.
 *
 * How often comes from the color's coverage run. Where that isn't known (no run yet, a move added since), a move keeps
 * the usual target: only what's known to be rare waits longer.
 */
import { State, waitDays, type SrsSettings } from './srs';
import type { CoverageResult, ReviewCard } from './types';

/** Rarer than this (of your games with the color) counts as rare. */
export const RARE = 0.01;

type Run = Pick<CoverageResult, 'probs' | 'threshold' | 'computedAt'> & Partial<Pick<CoverageResult, 'source'>>;

/** Whether a move's position is known to come up less than RARE. */
export function isRare(card: Pick<ReviewCard, 'fromKey' | 'createdAt'>, run: Run | undefined): boolean {
  if (!run) return false;
  const p = run.probs[card.fromKey];
  if (p !== undefined) return p < RARE;
  // The run didn't get there: rarer than its goal, unless the move was added after it. (Counted from your own games it
  // says only that you haven't met it yet, which a few games can't make rare.)
  if (run.source === 'mygames') return false;
  return run.threshold <= RARE && card.createdAt <= run.computedAt;
}

/** How a move is spaced: your settings, with the lower target for a rare one (never a higher one than yours). */
export const srsAt = (srs: SrsSettings, rareRetention: number, rare: boolean): SrsSettings =>
  rare && rareRetention < srs.requestRetention ? { ...srs, requestRetention: rareRetention } : srs;

const DAY = 86_400_000;

/** From a move's id, always the same: where in ±10% its new wait falls, so moves learned together don't come back together. */
function spread(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return 0.9 + ((h >>> 0) / 2 ** 32) * 0.2;
}

/**
 * A learned move's next review as if its last answer had been spaced by `srs`: the card with its new day, or undefined
 * when that isn't later (or the move is still being learned, or learned again). Doing it twice changes nothing more.
 */
export function laterAt(card: ReviewCard, srs: SrsSettings): ReviewCard | undefined {
  if (card.state !== State.Review || !card.lastReview) return undefined;
  const days = Math.min(srs.maximumIntervalDays, Math.round(waitDays(card, srs) * spread(card.id)));
  const due = card.lastReview + days * DAY;
  return due > card.due ? { ...card, due, scheduledDays: days } : undefined;
}
