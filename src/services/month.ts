/** What the month page needs (lib/month), read from this device: both months' training, games, puzzles and opening answers. */
import { db } from '../db/db';
import { loadScopeGraph, COLORS } from '../db/scopes';
import { getSettings } from '../db/settings';
import type { RepGraph } from '../lib/graph';
import { posFromFen, moveNumberPrefix, type Color } from '../lib/chess';
import { askedByDay, changes, gotIt, knownAt, nextUp, stillSlips, type Change, type GotIt, type Month, type MonthNumbers, type NextUp, type PartPoints, type StillSlips } from '../lib/month';
import { gameDurationMs } from '../lib/plan';
import { srsOf } from '../lib/srs';
import { mistakePart } from '../lib/takeaways';
import type { Position } from 'chessops/chess';
import type { ReviewLogEntry } from '../lib/types';
import { gamePoints, replayOf } from '../lib/winback';
import { eachGame } from './mistakes';

/** An opening move to show: "12.Bb5", on the board it's played from. */
export interface MonthMove {
  name: string;
  pos: Position;
  color: Color;
  /** The move before it. */
  last?: string;
}

export interface MonthData {
  days: number;
  ms: number;
  reviewed: number;
  changes: Change[];
  got?: GotIt & MonthMove;
  slips?: StillSlips & MonthMove;
  next?: NextUp;
}

/** Whether a month has enough to show: something recorded on three days or more. */
export async function monthHasData(m: Month): Promise<boolean> {
  const starts = (await db.activity.where('start').between(m.from, m.to, true, false).keys()) as number[];
  return new Set(starts.map(dayOf)).size >= 3;
}

const dayOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Where a trained move is played from, and its number (by the shortest way there). */
function moveOf(graphs: readonly (RepGraph | undefined)[], cardId: string): MonthMove | undefined {
  for (const g of graphs) {
    const m = g?.byId.get(cardId);
    const path = m && g!.pathTo(m.fromKey);
    const pos = path && posFromFen(m.fromKey);
    if (pos) return { name: `${moveNumberPrefix(path.length, true)}${m.san}`, pos, color: g!.color, last: path[path.length - 1]?.uci };
  }
  return undefined;
}

const read = new Map<string, { at: number; data: Promise<MonthData> }>();
/** Worked out this long ago or less, it's as it was: later, a sync may have brought more in. */
const FRESH_MS = 60_000;
/** A month's page (worked out once a visit). */
export function monthData(month: Month, before: Month): Promise<MonthData> {
  const was = read.get(month.id);
  if (was && Date.now() - was.at < FRESH_MS) return was.data;
  const data = readMonth(month, before);
  read.set(month.id, { at: Date.now(), data });
  data.catch(() => read.delete(month.id));
  return data;
}

async function readMonth(month: Month, before: Month): Promise<MonthData> {
  const months = [before, month];
  const [settings, activities, gameIds, reviewed, puzzles, cards, logs, ...scopes] = await Promise.all([
    getSettings(),
    db.activity.where('start').between(month.from, month.to, true, false).toArray(),
    db.games.where('playedAt').between(before.from, month.to, true, false).primaryKeys() as Promise<string[]>,
    db.games.where('reviewedAt').between(month.from, month.to, true, false).count(),
    db.puzzleLog.where('startedAt').between(before.from, month.to, true, false).toArray(),
    db.cards.toArray(),
    db.reviewLog.toArray(),
    ...COLORS.map((c) => loadScopeGraph(c)),
  ]);
  const graphs = scopes.map((s) => s?.graph);
  const of = <T>(rows: readonly T[], at: (r: T) => number, m: Month) => rows.filter((r) => at(r) >= m.from && at(r) < m.to);

  // Time and days: what the app recorded (and you logged), and your games at the speeds that count.
  const days = new Set(activities.map((a) => dayOf(a.start)));
  let ms = activities.reduce((t, a) => t + a.ms, 0);
  const numbers = months.map((m): MonthNumbers => {
    const fresh = of(puzzles, (p) => p.startedAt, m).filter((p) => !p.review);
    return { puzzles: fresh.length, solved: fresh.filter((p) => p.win).length, games: 0, hung: 0 };
  });
  const points: PartPoints = {};
  await eachGame(
    gameIds,
    (g, mistakes) => {
      const now = g.playedAt >= month.from;
      if (now && g.source !== 'otb' && settings.trainingSpeeds.includes(g.timeClass)) {
        days.add(dayOf(g.playedAt));
        ms += gameDurationMs(g);
      }
      if (!g.review || g.review.complete === false) return;
      const n = numbers[now ? 1 : 0];
      n.games++;
      n.hung += mistakes.filter((x) => x.pattern === 'allowed:hanging').length;
      if (!now || !mistakes.length) return;
      const cost = new Map(gamePoints(g, replayOf(g))?.slips.map((s) => [s.ply, s.scramble ? 0 : s.value]));
      for (const x of mistakes) {
        const part = mistakePart(x);
        if (part) points[part] = (points[part] ?? 0) + (cost.get(x.ply) ?? 0);
      }
    },
    () => true,
  );

  // Your opening moves: the ones you train now.
  const trained = cards.filter((c) => graphs.some((g) => g?.byId.has(c.id)));
  const ids = new Set(trained.map((c) => c.id));
  const mine = logs.filter((l) => ids.has(l.cardId)).sort((a, b) => a.reviewedAt - b.reviewedAt);
  const byCard = new Map<string, ReviewLogEntry[]>();
  for (const l of mine) {
    const had = byCard.get(l.cardId);
    if (had) had.push(l);
    else byCard.set(l.cardId, [l]);
  }
  const srs = srsOf(settings);
  const known = [0, 0];
  let since = performance.now();
  for (const c of trained) {
    knownAt(c, byCard.get(c.id) ?? [], months.map((m) => m.to), srs).forEach((yes, i) => (known[i] += yes ? 1 : 0));
    if (performance.now() - since > 8) {
      await new Promise((r) => setTimeout(r));
      since = performance.now();
    }
  }
  numbers[1].known = known[1];
  // (Nothing answered before this month: there's no number to compare with.)
  if (mine.length && mine[0].reviewedAt < before.to) numbers[0].known = known[0];

  const asked = askedByDay(mine);
  const got = gotIt(asked, month, before);
  if (got) asked.delete(got.cardId);
  const slips = stillSlips(asked, month);
  const [gotMove, slipsMove] = [got && moveOf(graphs, got.cardId), slips && moveOf(graphs, slips.cardId)];
  return {
    days: days.size,
    ms,
    reviewed,
    changes: changes(numbers[1], numbers[0]),
    ...(got && gotMove ? { got: { ...got, ...gotMove } } : {}),
    ...(slips && slipsMove ? { slips: { ...slips, ...slipsMove } } : {}),
    next: nextUp(points),
  };
}
