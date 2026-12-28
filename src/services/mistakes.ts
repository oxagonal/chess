/**
 * Your mistakes over your games (lib/slipPattern), told once per version of a game's review and a few games at a time,
 * so a page asking for a month of them stays quick: what a moment of a review has in common with earlier ones, and
 * which way a block's new puzzles lean.
 */
import { useEffect, useState } from 'react';
import { db } from '../db/db';
import { dayKey } from '../lib/buttonUsage';
import { moveNumberPrefix } from '../lib/chess';
import { againAt, AGAIN_DAYS, againHere, countKinds, earlierHere, leanOf, mistakesIn, type Again, type Before, type KindCounts, type Lean, type Mistake } from '../lib/slipPattern';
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
const versionOf = (g: StoredGame) => `${g.sans.length}|${g.review?.analyzedAt}|${g.review?.evals.length}|${g.review?.complete}|${Object.keys(g.liveEvals ?? {}).length}|${Object.keys(g.bestLines ?? {}).length}`;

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
async function eachGame(ids: readonly string[], f: (g: StoredGame, mistakes: Mistake[]) => void, go: () => boolean) {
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
interface Kept {
  day: string;
  counts: KindCounts;
}
const readKept = (): Kept | undefined => {
  try {
    return (JSON.parse(localStorage.getItem(LEAN_KEY) ?? 'null') as Kept | null) ?? undefined;
  } catch {
    return undefined;
  }
};

let counting: Promise<KindCounts> | undefined;
/** Your last two months' mistakes by kind, counted once a day. */
function kindCounts(): Promise<KindCounts> {
  const day = dayKey(Date.now());
  const kept = readKept();
  if (kept?.day === day) return Promise.resolve(kept.counts);
  counting ??= (async () => {
    const all: Mistake[] = [];
    await eachGame((await gamesBefore(Date.now(), LEAN_DAYS)).slice(0, LEAN_GAMES), (_, mistakes) => void all.push(...mistakes), () => true);
    const counts = countKinds(all);
    try {
      localStorage.setItem(LEAN_KEY, JSON.stringify({ day, counts } satisfies Kept));
    } catch {
      /* storage unavailable: counted again next time */
    }
    return counts;
  })().finally(() => {
    counting = undefined;
  });
  return counting;
}

/** Which way your new puzzles lean, if any (`on`: asked for at all). Yesterday's answer stands while today's is counted. */
export function useLean(on: boolean): Lean | undefined {
  const [counts, setCounts] = useState(() => readKept()?.counts);
  useEffect(() => {
    if (!on) return;
    let here = true;
    void kindCounts().then(
      (c) => here && setCounts(c),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [on]);
  return on && counts ? leanOf(counts) : undefined;
}
