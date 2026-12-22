/**
 * Positional's project (after Noël Studer: one focus, picked by how often a thing comes up times what it costs
 * you, worked on until it's done). Each structure your games reach is ranked by the points you slip in it a game
 * times how often you reach it, from the computer reviews (lib/winback's big slips, with their plies); the top one
 * is proposed as the project. The project has a finish line (strong games guessed through, tests passed, your plan
 * written) and a trend: points slipped a game in it over time. Pure.
 */
import type { GamePoints } from './winback';

/** How far past the structure's start a slip still counts as made in it (plies): the structure's middlegame. */
export const IN_STRUCTURE = 30;

/**
 * The points a game slipped in a structure: its big slips (lib/winback: 0.10 of a point or more, not in a position
 * already lost) from where the structure appeared to IN_STRUCTURE plies on, not in time trouble, at most a point.
 * Counted whatever Lichess's division calls the phase: the structure is the moment that matters here.
 */
export function slippedIn(points: Pick<GamePoints, 'slips'>, from: number, window = IN_STRUCTURE): number {
  let sum = 0;
  for (const s of points.slips) if (!s.scramble && s.ply >= from && s.ply < from + window) sum += s.value;
  return Math.min(1, sum);
}

export interface CostInput {
  key: string;
  you: 'white' | 'black';
  /** Your games with it. */
  games: number;
  /** What each reviewed game slipped in it (games without a computer review aren't in here). */
  costs: readonly number[];
}

export interface StructureCost extends CostInput {
  /** Reviewed games. */
  reviewed: number;
  /** Points slipped a game in it: its reviewed games' average, pulled toward the average of all your structures while there are few. */
  perGame: number;
  /** Share of your games that reach it (0–1). */
  share: number;
  /** What it costs you over all your games: perGame × share (points a game, of every game you play). */
  cost: number;
}

/** A structure with fewer reviewed games than this is pulled toward the average (one bad game doesn't make a project). */
export const PRIOR_GAMES = 3;

/**
 * Your structures by what they cost you, costliest first: points slipped a game in each × how often you reach it.
 * A structure's per-game figure is shrunk toward the average over all of them (PRIOR_GAMES games' worth), so a
 * structure with one reviewed game doesn't top the list on that game alone. Ties: the commoner first.
 */
export function rankByCost(items: readonly CostInput[], totalGames: number): StructureCost[] {
  const all = items.flatMap((i) => i.costs);
  const prior = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
  return items
    .map((i) => {
      const sum = i.costs.reduce((a, b) => a + b, 0);
      const perGame = (sum + prior * PRIOR_GAMES) / (i.costs.length + PRIOR_GAMES);
      const share = totalGames ? i.games / totalGames : 0;
      return { ...i, reviewed: i.costs.length, perGame, share, cost: perGame * share };
    })
    .sort((a, b) => b.cost - a.cost || b.games - a.games);
}

/* ------------------------------------------------------------------ the finish line */

/** Strong games with the project's pawns to guess through. */
export const GAMES_GOAL = 3;
/** Test positions with the project's pawns to answer… */
export const TESTS_GOAL = 10;
/** …with at least this share good (Studer: a test is passed at about 70%). */
export const TESTS_PASS = 0.7;

export interface ProjectInput {
  /** Strong games with its pawns played through (to the end). */
  played: number;
  /** Test positions with its pawns answered, and how many of them well. */
  tests: { answered: number; good: number };
  /** Your plan for it written. */
  plan: boolean;
}

export type ProjectStep = 'games' | 'tests' | 'plan';

export interface ProjectProgress {
  steps: { id: ProjectStep; done: boolean; label: string; detail: string }[];
  /** All three done. */
  finished: boolean;
  /** What to do next (undefined when finished): the first step not done, games before tests before the plan. */
  next?: ProjectStep;
}

/**
 * Where a project stands against its finish line: GAMES_GOAL strong games guessed through, TESTS_GOAL test
 * positions answered with TESTS_PASS of them good (the last TESTS_GOAL count, so a bad start can be made up), and
 * the plan written in your own words. The plan comes last: you write it once you've seen the games and the tests.
 */
export function projectProgress(p: ProjectInput): ProjectProgress {
  const rate = p.tests.answered ? p.tests.good / p.tests.answered : 0;
  const testsDone = p.tests.answered >= TESTS_GOAL && rate >= TESTS_PASS;
  const steps: ProjectProgress['steps'] = [
    { id: 'games', done: p.played >= GAMES_GOAL, label: `Guess through ${GAMES_GOAL} strong games with these pawns`, detail: `${Math.min(p.played, GAMES_GOAL)} of ${GAMES_GOAL}` },
    {
      id: 'tests',
      done: testsDone,
      label: `Pass a test: ${Math.round(TESTS_PASS * 100)}% on ${TESTS_GOAL} positions with these pawns`,
      detail: p.tests.answered ? `${Math.min(p.tests.answered, TESTS_GOAL)} of ${TESTS_GOAL} answered, ${Math.round(rate * 100)}% good` : `0 of ${TESTS_GOAL}`,
    },
    { id: 'plan', done: p.plan, label: 'Write your plan for it, in your own words', detail: p.plan ? 'written' : 'not yet' },
  ];
  const next = steps.find((s) => !s.done)?.id;
  return { steps, finished: !next, ...(next ? { next } : {}) };
}

/* ------------------------------------------------------------------ the trend */

export interface CostPoint {
  playedAt: number;
  /** Points slipped in the structure that game. */
  cost: number;
}

/**
 * Points slipped a game in a structure over time, oldest first: the average over `window` games at a time (fewer
 * at the start, so a short history still draws), one point per game.
 */
export function costTrend(games: readonly CostPoint[], window = 5): { at: number; value: number }[] {
  const sorted = [...games].sort((a, b) => a.playedAt - b.playedAt);
  return sorted.map((g, i) => {
    const part = sorted.slice(Math.max(0, i - window + 1), i + 1);
    return { at: g.playedAt, value: part.reduce((t, x) => t + x.cost, 0) / part.length };
  });
}

/** Points slipped a game before a date and from it on (the project's start): undefined where there are no games. */
export function beforeAfter(games: readonly CostPoint[], since: number): { before?: number; after?: number; afterGames: number } {
  const avg = (xs: readonly CostPoint[]) => (xs.length ? xs.reduce((t, x) => t + x.cost, 0) / xs.length : undefined);
  const after = games.filter((g) => g.playedAt >= since);
  return { before: avg(games.filter((g) => g.playedAt < since)), after: avg(after), afterGames: after.length };
}

/* ------------------------------------------------------------------ stored */

/** Positional's own settings and project (the kv row `positional`, synced). */
export interface PositionalState {
  /** The structure you're working on, as which color, since when. */
  project?: { color: 'white' | 'black'; key: string; startedAt: number };
  /** Projects you finished (structure keys by color), newest last. */
  finished?: { color: 'white' | 'black'; key: string; at: number }[];
  /** Minutes a test position, when you picked a shorter one than your time control's. */
  testMinutes?: number;
}
export const POSITIONAL_KV = 'positional';
