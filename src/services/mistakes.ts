/**
 * Your mistakes over your games (lib/slipPattern), told once per version of a game's review and a few games at a time,
 * so a page asking for a month of them stays quick: what a moment of a review has in common with earlier ones, and
 * which way a block's new puzzles lean.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { getSettings, updateSettings, useSettings } from '../db/settings';
import { dayKey } from '../lib/buttonUsage';
import { moveNumberPrefix } from '../lib/chess';
import { againAt, AGAIN_DAYS, againHere, countKinds, earlierHere, leanOf, mistakesIn, wishLean, wishOn, withWish, type Again, type Before, type Lean, type Mistake } from '../lib/slipPattern';
import { countParts, type PartCounts } from '../lib/takeaways';
import type { StoredGame } from '../lib/types';
import { replayOf } from '../lib/winback';

const DAY = 86_400_000;
/** The lean looks at your games of this many days, the newest this many of them. */
const LEAN_DAYS = 60;
const LEAN_GAMES = 100;
/** Games read from the database at a time, and the time (ms) worked before the page gets a turn. */
const READ = 20;
const SLICE_MS = 8;

const told = new Map<string, { version: string; mistakes: Mistake[] }>();
/** Your reasons at its moments, which say what a mistake was where the review can't. */
const reasonsOf = (g: StoredGame) => Object.entries(g.thinking ?? {}).map(([ply, t]) => (t.reason && !t.dropped ? `${ply}${t.reason}` : '')).join('');
const versionOf = (g: StoredGame) => `${reasonsOf(g)}|${g.sans.length}|${g.review?.analyzedAt}|${g.review?.evals.length}|${g.review?.complete}|${Object.keys(g.liveEvals ?? {}).length}|${Object.keys(g.bestLines ?? {}).length}`;

export function mistakesOf(g: StoredGame): Mistake[] {
  if (!g.review) return [];
  const version = versionOf(g);
  const kept = told.get(g.id);
  if (kept?.version === version) return kept.mistakes;
  const mistakes = mistakesIn(g, replayOf(g));
  told.set(g.id, { version, mistakes });
  return mistakes;
}

/** Each of these games (by id) with its mistakes, the page kept free in between. `go`: false to stop. */
export async function eachGame(ids: readonly string[], f: (g: StoredGame, mistakes: Mistake[]) => void, go: () => boolean) {
  let since = performance.now();
  for (let i = 0; i < ids.length && go(); i += READ) {
    for (const g of await db.games.bulkGet(ids.slice(i, i + READ))) {
      if (!g || !go()) continue;
      f(g, mistakesOf(g));
      if (performance.now() - since > SLICE_MS) {
        await new Promise((r) => setTimeout(r));
        since = performance.now();
      }
    }
  }
}

/** Your games of the `days` before `until`, newest first. */
const gamesBefore = async (until: number, days: number) =>
  ((await db.games.where('playedAt').between(until - days * DAY, until, false, true).primaryKeys()) as string[]).reverse();

/** What a moment came to, for this visit: said again at once. */
const said = new Map<string, Again | undefined>();
const whatItWas = (g: StoredGame, ply: number) => `${moveNumberPrefix(ply, true)}${g.sans[ply]} vs ${g.userColor === 'white' ? g.black : g.white}`;

/**
 * Whether the mistake at a moment of this game is one you'd made before: earlier in this game, or else in the games
 * you'd reviewed of the month up to it. (Worked out while you look for the better move, so it's there with the answer.)
 */
export function useAgain(game: StoredGame | undefined, ply: number | undefined): Again | undefined {
  const [, setFound] = useState(0);
  const mistakes = game && ply !== undefined ? mistakesOf(game) : [];
  const pattern = mistakes.find((m) => m.ply === ply)?.pattern;
  const here = game && againHere(pattern, earlierHere(mistakes, ply!).map((p) => ({ gameId: game.id, ply: p, playedAt: game.playedAt, what: whatItWas(game, p) })));
  const at = game && pattern && !here ? `${game.id}|${ply}|${pattern}` : undefined;
  const { id, playedAt } = game ?? {};
  useEffect(() => {
    if (!at || !pattern || playedAt === undefined || said.has(at)) return;
    let on = true;
    void (async () => {
      const before: Before[] = [];
      await eachGame(
        (await gamesBefore(playedAt, AGAIN_DAYS)).filter((x) => x !== id),
        (g, mistakes) => {
          if (g.reviewedAt) for (const m of mistakes) if (m.pattern === pattern) before.push({ gameId: g.id, ply: m.ply, playedAt: g.playedAt, what: whatItWas(g, m.ply) });
        },
        () => on,
      );
      if (!on) return;
      said.set(at, againAt(pattern, before));
      setFound((n) => n + 1);
    })().catch(() => undefined);
    return () => {
      on = false;
    };
  }, [at, pattern, id, playedAt]);
  return here ?? (at ? said.get(at) : undefined);
}

/* ------------------------------------------------------------- the puzzles' lean */

/** The day's counts, on this device (they're worked out from your games again tomorrow). */
export const LEAN_KEY = 'tabiya:mistakeKinds';
interface Kept<T> {
  day: string;
  counts: T;
}

/** Something counted over your last `days` of games (the newest LEAN_GAMES of them), once a day: yesterday's is there at once. */
function daily<T>(key: string, days: number, count: (mistakes: Mistake[]) => T) {
  const kept = (): Kept<T> | undefined => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as Kept<T> | null) ?? undefined;
    } catch {
      return undefined;
    }
  };
  let counting: Promise<T> | undefined;
  const today = (): Promise<T> => {
    const day = dayKey(Date.now());
    const had = kept();
    if (had?.day === day) return Promise.resolve(had.counts);
    counting ??= (async () => {
      const all: Mistake[] = [];
      await eachGame((await gamesBefore(Date.now(), days)).slice(0, LEAN_GAMES), (_, mistakes) => void all.push(...mistakes), () => true);
      const counts = count(all);
      try {
        localStorage.setItem(key, JSON.stringify({ day, counts } satisfies Kept<T>));
      } catch {
        /* storage unavailable: counted again next time */
      }
      return counts;
    })().finally(() => {
      counting = undefined;
    });
    return counting;
  };
  return { kept, today };
}

const kinds = daily(LEAN_KEY, LEAN_DAYS, countKinds);

/** The puzzles done since the first wish still kept: what's left of each goes by them. */
const sinceWishes = async (wishes: readonly { at: number }[]) =>
  wishes.length ? db.puzzleLog.where('startedAt').aboveOrEqual(Math.min(...wishes.map((w) => w.at))).toArray() : [];

/**
 * A mistake you'd made before asks for a few puzzles of its kind, once, while the game is being reviewed (not when an old
 * review is opened again). True while they're on their way: that's what the moment says.
 */
export function useWish(game: StoredGame, ply: number, again: Again | undefined): boolean {
  const s = useSettings();
  const pattern = s.puzzleLean && s.puzzleAngle === 'mix' ? again?.pattern : undefined;
  const from = `${game.id}|${ply}`;
  const reviewing = !game.reviewedAt;
  useEffect(() => {
    if (!pattern || !reviewing) return;
    void (async () => {
      const wishes = (await getSettings()).puzzleWishes ?? [];
      const next = withWish(wishes, { from, pattern, at: Date.now() }, await sinceWishes(wishes));
      if (next) await updateSettings({ puzzleWishes: next });
    })().catch(() => undefined);
  }, [pattern, from, reviewing]);
  const wishes = s.puzzleWishes;
  return !!useLiveQuery(async () => !!pattern && !!wishes?.length && wishOn(wishes, pattern, await sinceWishes(wishes), Date.now()), [pattern, wishes]);
}

/**
 * Which way your new puzzles lean, if any (`on`: asked for at all): the kind a review asked for first, while they're still
 * to come, else by your games of two months. Yesterday's answer stands while today's is counted.
 */
export function useLean(on: boolean): Lean | undefined {
  const wishes = useSettings().puzzleWishes;
  const wished = useLiveQuery(async () => (on && wishes?.length ? (wishLean(wishes, await sinceWishes(wishes), Date.now()) ?? null) : null), [on, wishes]);
  const [counts, setCounts] = useState(() => kinds.kept()?.counts);
  useEffect(() => {
    if (!on) return;
    let here = true;
    void kinds.today().then(
      (c) => here && setCounts(c),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [on]);
  // (Not known yet: no kind, rather than one that changes under a block.)
  return !on || wished === undefined ? undefined : (wished ?? (counts ? leanOf(counts) : undefined));
}

/* ------------------------------------------------------------- what to study */

/** The Plan tab looks at your games of this many days. */
export const WORK_ON_DAYS = 30;
export const WORK_ON_KEY = 'tabiya:mistakeParts';
const parts = daily(WORK_ON_KEY, WORK_ON_DAYS, countParts);

/** Your last month's mistakes by the part of your training they belong to. Yesterday's count stands while today's is made. */
export function useWorkOn(): PartCounts | undefined {
  const [counts, setCounts] = useState(() => parts.kept()?.counts);
  useEffect(() => {
    let on = true;
    void parts.today().then(
      (c) => on && setCounts(c),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, []);
  return counts;
}
