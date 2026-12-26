import type { Score } from './review';
import { toLichessRating, type RatingPool } from './ratings';
import { onLichessScale } from './slipKinds';
import type { StoredGame } from './types';

/**
 * How White scores from a position at your level: out of 100 games, the points (a draw is half). The computer
 * review's own win chance (lib/review winChanceOf) is Lichess's one curve for everybody, and stays what judges a move;
 * this is what you're told beside it, because the same +2 is worth less at 1200 than at 2200.
 *
 * 100 / (1 + exp(−k · pawns)), with k by the two players' average Lichess rating. Fitted on 68,229 rated blitz and rapid
 * Lichess games of June 2026 and tested on 71,954 positions from 36,044 other ones: at 1400–1600 it's off by 1.6 points
 * on average where the one curve is off by 3.3, and at 600–800 by 2.5 where that is off by 11.9.
 */
const K: readonly [rating: number, k: number][] = [
  [700, 0.1964],
  [900, 0.2274],
  [1100, 0.2438],
  [1300, 0.269],
  [1500, 0.3118],
  [1700, 0.3256],
  [1900, 0.3389],
  [2100, 0.3851],
  [2300, 0.4281],
];

/** The curve's steepness at a Lichess rating: between the middles of the bands it was fitted in, and level past the ends. */
function steepness(rating: number): number {
  const i = K.findIndex(([r]) => r >= rating);
  if (i === 0) return K[0][1];
  if (i < 0) return K[K.length - 1][1];
  const [[r0, k0], [r1, k1]] = [K[i - 1], K[i]];
  return k0 + ((k1 - k0) * (rating - r0)) / (r1 - r0);
}

/** White's points out of 100 games from `s`, between players rated `rating` (Lichess). A mate counts as ten pawns. */
export function levelChance(s: Score, rating: number): number {
  const cp = s.mate !== undefined ? Math.sign(s.mate) * 1000 : Math.max(-1000, Math.min(1000, s.cp ?? 0));
  return 100 / (1 + Math.exp((-steepness(rating) * cp) / 100));
}

/** The level of a game as a Lichess rating: its players' average, or yours in Settings when the game says neither. */
export function levelOf(g: Pick<StoredGame, 'source' | 'whiteElo' | 'blackElo'> | undefined, you: { rating: number; ratingPool: RatingPool }): number {
  const mine = toLichessRating(you.rating, you.ratingPool);
  if (!g || g.source === 'otb') return mine;
  const known = [g.whiteElo, g.blackElo].filter((r): r is number => !!r && r > 0);
  return known.length ? known.reduce((sum, r) => sum + onLichessScale(r, g.source), 0) / known.length : mine;
}
