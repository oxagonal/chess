/**
 * The Plan tab's look back: week by week, your training time by third next to how you played — games,
 * score, rating — and your playing sessions checked against your stop rule: where it said stop, and
 * whether you did (Noël Studer: decide beforehand, and keep to it). Pure.
 */
import { planTotals, weekStart, type PlanTotals } from './plan';
import { SESSION_GAP, stopCheck, type StopRule } from './stopRule';
import { asSessionGame, liveOnline } from './tilt';
import type { Activity, StoredGame } from './types';

const DAY = 86_400_000;

/** A playing session: games less than SESSION_GAP apart, oldest first. */
export interface SessionLook {
  games: StoredGame[];
  /** After this many games your rule said stop (undefined: it never did). */
  stopAfter?: number;
  /** Why, in words. */
  reasons?: string[];
  /** Games played after that, and your points in them. */
  playedOn: number;
  pointsAfter: number;
  points: number;
}

/** Your online games played in one sitting (no daily games), oldest first, as sessions. */
export function sessions(games: readonly StoredGame[]): StoredGame[][] {
  const online = games.filter(liveOnline).sort((a, b) => a.playedAt - b.playedAt);
  const out: StoredGame[][] = [];
  for (const g of online) {
    const last = out[out.length - 1];
    if (last && g.playedAt - last[last.length - 1].playedAt < SESSION_GAP) last.push(g);
    else out.push([g]);
  }
  return out;
}

/** A session checked against the rule after each game: where it first said stop, and what came after. */
export function checkSession(games: StoredGame[], rule: StopRule): SessionLook {
  const points = games.reduce((a, g) => a + (g.userScore ?? 0.5), 0);
  for (let k = 1; k <= games.length; k++) {
    const c = stopCheck(games.slice(0, k).map(asSessionGame), rule, games[k - 1].playedAt);
    if (c.reasons.length) {
      const after = games.slice(k);
      return { games, stopAfter: k, reasons: c.reasons, playedOn: after.length, pointsAfter: after.reduce((a, g) => a + (g.userScore ?? 0.5), 0), points };
    }
  }
  return { games, playedOn: 0, pointsAfter: 0, points };
}

/** Your rating at one speed on one site over a week: from the first game's to the last's (as the site reports it). */
export interface RatingMove {
  speed: string;
  site: StoredGame['source'];
  games: number;
  from: number;
  to: number;
}

export interface WeekLook {
  from: number;
  to: number;
  totals: PlanTotals;
  games: number;
  points: number;
  /** By speed and site, most games first (those whose games have ratings). */
  ratings: RatingMove[];
  sessions: SessionLook[];
}

const ratingOf = (g: StoredGame) => (g.userColor === 'white' ? g.whiteElo : g.blackElo);

/** The last `weeks` weeks (Monday to Sunday), this one first. */
export function lookBack(
  activities: readonly Activity[],
  games: readonly StoredGame[],
  opts: { weeks: number; now: number; speeds: readonly string[]; rule: StopRule },
): WeekLook[] {
  const out: WeekLook[] = [];
  const all = sessions(games);
  for (let w = 0; w < opts.weeks; w++) {
    const from = weekStart(opts.now) - w * 7 * DAY;
    const to = from + 7 * DAY;
    const inWeek = games.filter((g) => g.playedAt >= from && g.playedAt < to).sort((a, b) => a.playedAt - b.playedAt);
    const pools = new Map<string, StoredGame[]>();
    for (const g of inWeek) {
      if (!ratingOf(g) || g.source === 'otb') continue;
      const key = `${g.source} ${g.timeClass}`;
      pools.set(key, [...(pools.get(key) ?? []), g]);
    }
    out.push({
      from,
      to,
      totals: planTotals(activities, games, from, to, opts.speeds),
      games: inWeek.length,
      points: inWeek.reduce((a, g) => a + (g.userScore ?? 0.5), 0),
      ratings: [...pools.values()]
        .map((gs) => ({ speed: gs[0].timeClass, site: gs[0].source, games: gs.length, from: ratingOf(gs[0])!, to: ratingOf(gs[gs.length - 1])! }))
        .sort((a, b) => b.games - a.games),
      // A session belongs to the week it started in.
      sessions: all.filter((s) => s[0].playedAt >= from && s[0].playedAt < to).map((s) => checkSession(s, opts.rule)),
    });
  }
  return out;
}

/** Over several weeks: how the games after your rule said stop went, against the rest. */
export interface KeptRule {
  sessions: number;
  /** Sessions where the rule said stop, and of those, where you played on. */
  stopped: number;
  playedOn: number;
  gamesAfter: number;
  pointsAfter: number;
  gamesBefore: number;
  pointsBefore: number;
}

export function keptRule(weeks: readonly WeekLook[]): KeptRule {
  const out: KeptRule = { sessions: 0, stopped: 0, playedOn: 0, gamesAfter: 0, pointsAfter: 0, gamesBefore: 0, pointsBefore: 0 };
  for (const w of weeks)
    for (const s of w.sessions) {
      out.sessions++;
      if (s.stopAfter !== undefined) {
        out.stopped++;
        if (s.playedOn) out.playedOn++;
      }
      out.gamesAfter += s.playedOn;
      out.pointsAfter += s.pointsAfter;
      out.gamesBefore += s.games.length - s.playedOn;
      out.pointsBefore += s.points - s.pointsAfter;
    }
  return out;
}
