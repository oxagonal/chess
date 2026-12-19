import type { Color } from './chess';

/**
 * Each color's list as one, likeliest first (`prob`), each item with its color: the All chapters
 * scope's gaps and line ends. Ties go by `tie`, then White's before Black's.
 */
export function likeliestAcross<T extends { prob: number }>(
  parts: readonly { color: Color; items: readonly T[] }[],
  tie?: (a: T, b: T) => number,
): (T & { color: Color })[] {
  return parts.flatMap((p) => p.items.map((x) => ({ ...x, color: p.color }))).sort((a, b) => b.prob - a.prob || (tie ? tie(a, b) : 0));
}
