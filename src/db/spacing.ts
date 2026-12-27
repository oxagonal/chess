/** How each of your moves is spaced (lib/rareMoves), from your settings and how often its position comes up. */
import { db } from './db';
import type { AppSettings } from './settings';
import { isRare, srsAt } from '../lib/rareMoves';
import { srsOf, type SrsSettings } from '../lib/srs';
import type { CoverageResult, ReviewCard } from '../lib/types';

type Runs = Record<ReviewCard['color'], CoverageResult | undefined>;

/** The colors' runs, kept between answers: a big repertoire's take a few milliseconds each to read. */
let kept: { at: number; runs: Promise<Runs> } | undefined;
/** Another tab may have a new run by then (this one's writes are noticed at once). */
const KEEP_MS = 10 * 60_000;
const forget = () => {
  kept = undefined;
};
db.coverage.hook('creating', forget);
db.coverage.hook('updating', forget);
db.coverage.hook('deleting', forget);

export function colorRuns(): Promise<Runs> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.runs;
  const runs = db.coverage.bulkGet(['white', 'black']).then(([white, black]) => ({ white, black }));
  kept = { at: Date.now(), runs };
  runs.catch(forget);
  return runs;
}

/** Each move's spacing. (Read before a transaction on other tables: this reads the coverage runs.) */
export async function spacingFor(s: AppSettings): Promise<(card: ReviewCard) => SrsSettings> {
  const usual = srsOf(s);
  if (s.rareRetention >= usual.requestRetention) return () => usual;
  const runs = await colorRuns();
  const wide = srsAt(usual, s.rareRetention, true);
  return (card) => (isRare(card, runs[card.color]) ? wide : usual);
}
