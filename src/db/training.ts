import { db } from './db';
import { getSettings, type AppSettings } from './settings';
import { rangeCutoff } from '../lib/gameRange';
import { gameKeys } from '../lib/prep';
import { COLORS, scopeIdsFor, scopeOf, trainingGraph, type Scope } from './scopes';
import { cardsOf } from '../lib/chapters';
import { trainsAt } from '../lib/trainer';
import { isDue, isNew } from '../lib/srs';
import type { Color } from '../lib/chess';
import type { RepGraph } from '../lib/graph';
import type { Chapter, Collection, CoverageResult, RepMove, ReviewCard } from '../lib/types';

/**
 * The coverage run that decides which positions are likely enough to train (Settings → only likely
 * positions): the scope's own, else its color's — a chapter rarely has a run of its own, and how
 * often a position comes up doesn't depend on which chapter it's in.
 */
export function coverageFor(scope: Pick<Scope, 'id' | 'color'>, runs: readonly CoverageResult[] | undefined): CoverageResult | undefined {
  return runs?.find((r) => r.repId === scope.id) ?? runs?.find((r) => r.repId === scope.color);
}

/**
 * The cards Learn and Review take in a scope: your moves in its training graph — so not a move left
 * out with "Don't train this move" (its card, your progress, is kept) or one only reached through
 * such a move. With "only learn new moves as common as your goal" on and a coverage run, new moves
 * only in positions common enough; moves you've
 * learned stay, however rare. Every count of what's due or new comes from here as well, so none of
 * them promises a review that the session then doesn't have.
 */
export function trainedCards(
  scope: Pick<Scope, 'id' | 'color'>,
  graph: RepGraph,
  cards: readonly ReviewCard[],
  settings: Pick<AppSettings, 'trainOnlyLikely'>,
  runs: readonly CoverageResult[] | undefined,
  met?: ReadonlySet<string>,
): ReviewCard[] {
  const mine = cardsOf(graph, cards).filter((c) => c.color === scope.color);
  const cov = settings.trainOnlyLikely ? coverageFor(scope, runs) : undefined;
  if (!cov || cov.threshold <= 0) return mine;
  const common = trainsAt(cov, met);
  return mine.filter((c) => !isNew(c) || common(c.fromKey));
}

/** How far into each game its positions count (40 plies: move 20), and how many of your newest games per color. */
export const MET_PLIES = 40;
export const MET_GAMES = 400;

let metKept: { sig: string; met: Record<Color, ReadonlySet<string>> } | undefined;

/**
 * The positions reached in your recent games (Settings > games range), by the color you had: the
 * first MET_PLIES plies of your newest MET_GAMES games of each color. Worked out again only when
 * your games change.
 */
export async function metPositions(settings: Pick<AppSettings, 'gameRange'>): Promise<Record<Color, ReadonlySet<string>>> {
  const recent = () => db.games.where('playedAt').aboveOrEqual(rangeCutoff(settings.gameRange));
  const [count, newest] = await Promise.all([recent().count(), db.games.orderBy('playedAt').last()]);
  const sig = `${JSON.stringify(settings.gameRange)}|${count}|${newest?.id ?? ''}|${newest?.sans.length ?? 0}`;
  if (metKept?.sig === sig) return metKept.met;
  const met: Record<Color, Set<string>> = { white: new Set(), black: new Set() };
  const taken: Record<Color, number> = { white: 0, black: 0 };
  for (const g of await recent().reverse().toArray()) {
    const color = g.userColor;
    if ((color !== 'white' && color !== 'black') || taken[color] >= MET_GAMES) continue;
    taken[color]++;
    for (const k of gameKeys(g, MET_PLIES).keys.slice(0, MET_PLIES + 1)) met[color].add(k);
  }
  metKept = { sig, met };
  return met;
}

export interface TrainCounts {
  due: number;
  fresh: number;
}

export interface TrainingData {
  chapters: readonly Chapter[];
  collections: readonly Collection[];
  moves: readonly RepMove[];
  cards: readonly ReviewCard[];
  settings: Pick<AppSettings, 'trainOnlyLikely' | 'scopeTargets'>;
  runs: readonly CoverageResult[] | undefined;
  /** Positions from your games (metPositions), when only likely positions are trained. */
  met?: Record<Color, ReadonlySet<string>>;
}

/** Due and new moves of a Train link's scope ('all' is both colors; `chapterIds` narrows it). */
export function trainCounts(param: string, data: TrainingData, now = Date.now(), chapterIds?: readonly string[]): TrainCounts {
  const counts = { due: 0, fresh: 0 };
  for (const id of scopeIdsFor(param)) {
    let scope = scopeOf(id, data.chapters, data.collections, data.settings);
    if (!scope) continue;
    if (chapterIds) scope = { ...scope, chapterIds: scope.chapterIds.filter((c) => chapterIds.includes(c)) };
    for (const c of trainedCards(scope, trainingGraph(scope, data.moves), data.cards, data.settings, data.runs)) {
      if (isDue(c, now)) counts.due++;
      else if (isNew(c)) counts.fresh++;
    }
  }
  return counts;
}

/** Everything the counts are worked out from (for live queries: they follow every change). */
export async function loadTrainingData(): Promise<TrainingData> {
  const [settings, chapters, collections, moves, cards, runs] = await Promise.all([
    getSettings(),
    db.repertoires.toArray(),
    db.collections.toArray(),
    db.moves.toArray(),
    db.cards.toArray(),
    db.coverage.toArray(),
  ]);
  return { settings, chapters, collections, moves, cards, runs };
}

/** Moves learned today (first answered today): what the daily new-move limit counts. */
export async function learnedTodayCount(): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const logs = await db.reviewLog.where('reviewedAt').aboveOrEqual(start.getTime()).toArray();
  return new Set(logs.filter((l) => l.state === 0).map((l) => l.cardId)).size;
}

const MONTH_MS = 30 * 86_400_000;

/** When a move of yours was last missed in the 30 days before `before` (a line's start, say: this time isn't counted). */
export async function lastMissed(cardId: string, before: number): Promise<number | undefined> {
  const missed = (await db.reviewLog.where('cardId').equals(cardId).toArray()).filter((l) => l.rating === 1 && l.reviewedAt < before && l.reviewedAt >= before - MONTH_MS);
  return missed.length ? Math.max(...missed.map((l) => l.reviewedAt)) : undefined;
}

/** What there is to train, everything and per color. */
export function trainCountsAt(data: TrainingData, now = Date.now()): Record<'all' | Color, TrainCounts> {
  const [white, black] = COLORS.map((c) => trainCounts(c, data, now));
  return { all: { due: white.due + black.due, fresh: white.fresh + black.fresh }, white, black };
}

/** What there is to train, everything and per color (for live queries; on screen, useTrainCounts shares the reads). */
export async function loadTrainCounts(now = Date.now()): Promise<Record<'all' | Color, TrainCounts>> {
  return trainCountsAt(await loadTrainingData(), now);
}

/** What there is to train in one scope (a Train link's: 'all', a color, `set:<id>` or a chapter). */
export async function loadScopeCounts(scopeId: string, now = Date.now()): Promise<TrainCounts> {
  return trainCounts(scopeId, await loadTrainingData(), now);
}

/** Moves due for review across everything (the Train tab's badge) — cheap while nothing is due at all. */
export async function loadDueCount(now = Date.now()): Promise<number> {
  const any = await db.cards.where('due').belowOrEqual(now).filter((c) => c.state !== 0).count();
  return any ? trainCounts('all', await loadTrainingData(), now).due : 0;
}
