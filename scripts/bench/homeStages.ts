/**
 * The Home benchmark's stages (scripts/bench-home.cjs stages): each read and each piece of work Home's
 * queries do, timed alone, `runs` times each, in the dev server's page. Medians in ms.
 */
import { db } from '../../src/db/db';
import { getSettings } from '../../src/db/settings';
import { loadDueCount, loadTrainCounts, loadTrainingData, trainCounts } from '../../src/db/training';
import { COLORS, loadScopeGraph } from '../../src/db/scopes';
import { rangeCutoff } from '../../src/lib/gameRange';
import { endgameDue } from '../../src/services/exercises';
import { unionGraph, trainable } from '../../src/lib/chapters';
import { analyzeAsPlayed, summarize } from '../../src/lib/prep';
import { RepGraph } from '../../src/lib/graph';
import { weekStart } from '../../src/lib/plan';
import type { RepMove } from '../../src/lib/types';

type Stage = [string, () => unknown];

export async function stages(runs: number): Promise<{ name: string; med: number; p90: number }[]> {
  const now = Date.now();
  const today = new Date(now).setHours(0, 0, 0, 0);
  const s = await getSettings();
  const cutoff = rangeCutoff(s.gameRange);
  const moves = await db.moves.toArray();
  const reps = await db.repertoires.toArray();
  const data = await loadTrainingData();
  const colorOf = new Map(reps.map((r) => [r.id, r.color]));
  const graphs = COLORS.map((color) => ({ rep: { id: color, name: color, color }, graph: unionGraph(color, trainable(color, moves.filter((m: RepMove) => colorOf.get(m.repId) === color))) }));
  const recent = await db.games.where('playedAt').aboveOrEqual(cutoff).reverse().sortBy('playedAt');
  const list: Stage[] = [
    ['games: reviewed today (filter, full scan)', () => db.games.filter((g) => (g.reviewedAt ?? 0) >= today).count()],
    ['games: count()', () => db.games.count()],
    ['games: orderBy(playedAt).count()', () => db.games.orderBy('playedAt').count()],
    ['games: primaryKeys()', () => db.games.toCollection().primaryKeys()],
    ['games: limit(1).primaryKeys()', () => db.games.limit(1).primaryKeys()],
    ['games: played today', () => db.games.where('playedAt').aboveOrEqual(today).toArray()],
    ['games: this week', () => db.games.where('playedAt').aboveOrEqual(weekStart(now)).toArray()],
    ['games: last 12 h (TiltNote)', () => db.games.where('playedAt').above(now - 12 * 3_600_000).toArray()],
    [`games: in range (${recent.length}), sorted`, () => db.games.where('playedAt').aboveOrEqual(cutoff).reverse().sortBy('playedAt')],
    ['games: in range, toArray', () => db.games.where('playedAt').aboveOrEqual(cutoff).toArray()],
    ['moves.toArray', () => db.moves.toArray()],
    ['cards.toArray', () => db.cards.toArray()],
    ['repertoires + collections + coverage + kv', () => Promise.all([db.repertoires.toArray(), db.collections.toArray(), db.coverage.toArray(), db.kv.get('settings')])],
    ['coverage.get(white)', () => db.coverage.get('white')],
    ['getSettings', () => getSettings()],
    ['reviewLog: today', () => db.reviewLog.where('reviewedAt').aboveOrEqual(today).toArray()],
    ['reviewLog: since range start', () => db.reviewLog.where('reviewedAt').above(cutoff).toArray()],
    ['tacticCards: due (filter)', () => db.tacticCards.where('due').belowOrEqual(now).filter((c) => !c.retired).toArray()],
    ['endgames.toArray', () => db.endgames.toArray()],
    ['endgames.filter(due).count', () => db.endgames.filter((p) => endgameDue(p, now)).count()],
    ['puzzleLog: today', () => db.puzzleLog.where('startedAt').aboveOrEqual(today).toArray()],
    ['puzzleLog.limit(1).count', () => db.puzzleLog.limit(1).count()],
    ['activity: today', () => db.activity.where('start').aboveOrEqual(today).toArray()],
    ['structureNotes.toArray', () => db.structureNotes.toArray()],
    ['loadTrainingData', () => loadTrainingData()],
    ['trainCounts white+black (compute)', () => COLORS.map((c) => trainCounts(c, data, now))],
    ['loadTrainCounts', () => loadTrainCounts(now)],
    ['loadDueCount', () => loadDueCount(now)],
    ['loadScopeGraph white+black', () => Promise.all(COLORS.map((c) => loadScopeGraph(c)))],
    ['useAllGraphs compute (union graphs)', () => COLORS.map((color) => unionGraph(color, trainable(color, moves.filter((m: RepMove) => colorOf.get(m.repId) === color))))],
    ['useChapterGraphs compute', () => reps.map((r) => new RepGraph(r.color, trainable(r.color, moves.filter((m) => m.repId === r.id))))],
    ['recent vs prep (analyzeAsPlayed + summarize)', () => summarize(recent, new Map(recent.map((g) => [g.id, analyzeAsPlayed(g, graphs)])))],
  ];
  const out = [];
  for (const [name, f] of list) {
    const ms: number[] = [];
    for (let i = 0; i < runs; i++) {
      const t = performance.now();
      await f();
      ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    out.push({ name, med: ms[Math.floor(ms.length / 2)], p90: ms[Math.floor(ms.length * 0.9)] });
  }
  return out;
}
