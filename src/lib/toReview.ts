/**
 * Your games still to review: played within the Games tab's period, at a speed you train with (the
 * Plan tab's, so a bullet game for fun doesn't nag) or over the board, and without "Done reviewing"
 * yet. The newest is the next one to review. Pure.
 */
import type { StoredGame } from './types';

type Reviewable = Pick<StoredGame, 'id' | 'source' | 'timeClass' | 'playedAt' | 'reviewedAt'>;

/** Not reviewed yet, and a game that counts: one of your training speeds, or over the board. */
export function needsReview(g: Reviewable, speeds: readonly string[]): boolean {
  return !g.reviewedAt && (g.source === 'otb' || speeds.includes(g.timeClass));
}

/** The games still to review, newest first (played at `cutoff` or later; `except`: the one you're on). */
export function gamesToReview<T extends Reviewable>(games: readonly T[], speeds: readonly string[], cutoff: number, except?: string): T[] {
  return games.filter((g) => g.playedAt >= cutoff && g.id !== except && needsReview(g, speeds)).sort((a, b) => b.playedAt - a.playedAt);
}
