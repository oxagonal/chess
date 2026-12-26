/**
 * Reads shared by everything on screen: a table (or a query) read once, kept up to date with every write as a
 * live query is, and handed to each component that asks for it, instead of each one reading it on its own.
 * Home alone used to read all your moves nine times as it opened (the counts, the graphs, each color's card),
 * and the settings some twenty times; what's worked out from them (graphs, counts) is worked out from the
 * same arrays, so it can be kept by their identity.
 *
 * A read is live while a component uses it, and for a few seconds after the last one goes (the next page, or
 * React's second mount in development, takes it up again at once); then it's dropped.
 */
import { liveQuery, type Subscription } from 'dexie';
import { useSyncExternalStore } from 'react';
import { db } from './db';
import { rangeCutoff, type GameRange } from '../lib/gameRange';
import type { Repertoire, RepMove, StoredGame } from '../lib/types';

/** How long a read stays live once nothing uses it. */
const KEEP_MS = 5_000;

export interface SharedRead<T> {
  /** The live value: undefined until it's first read. Throws (for an error boundary) if the read failed. */
  use(): T | undefined;
}

/** The store behind a shared read (what `use` subscribes to). */
export interface SharedStore<T> extends SharedRead<T> {
  subscribe(listener: () => void): () => void;
  get(): T | undefined;
}

export function sharedRead<T>(read: () => Promise<T>, keepMs = KEEP_MS): SharedStore<T> {
  let value: T | undefined;
  let error: unknown;
  let sub: Subscription | undefined;
  let stop: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((f) => f());
  /** Once nothing has used it for KEEP_MS: dropped. */
  const later = () => {
    clearTimeout(stop);
    stop = setTimeout(() => {
      if (listeners.size) return;
      sub?.unsubscribe();
      sub = undefined;
      value = undefined;
      error = undefined;
    }, keepMs);
  };
  /** Live from now: started as soon as a component asks for it (in its render), not after it's on screen. */
  const start = () => {
    if (sub) return;
    sub = liveQuery(read).subscribe({
      next: (v) => {
        value = v;
        error = undefined;
        notify();
      },
      error: (e) => {
        error = e;
        notify();
      },
    });
    if (!listeners.size) later();
  };
  const subscribe = (f: () => void) => {
    listeners.add(f);
    clearTimeout(stop);
    start();
    return () => {
      listeners.delete(f);
      if (!listeners.size) later();
    };
  };
  const snapshot = () => value;
  return {
    subscribe,
    get: snapshot,
    use() {
      start();
      const v = useSyncExternalStore(subscribe, snapshot);
      if (error) throw error;
      return v;
    },
  };
}

const neverChanges = () => () => {};
/** In the place of a shared read that isn't wanted yet (hooks are called in the same order every time). */
export const notYet: SharedRead<undefined> = {
  use: () => useSyncExternalStore(neverChanges, () => undefined),
};

/** sharedRead for queries that take an argument (a period, a scope): one shared read per key. */
export function sharedReadBy<K extends string, T>(read: (key: K) => Promise<T>): (key: K) => SharedStore<T> {
  const reads = new Map<K, SharedStore<T>>();
  return (key) => {
    let r = reads.get(key);
    if (!r) reads.set(key, (r = sharedRead(() => read(key))));
    return r;
  };
}

/**
 * What's worked out from shared reads, kept while they're the same arrays: `f` runs again only when one of
 * `inputs` is another object (or value) than last time. One slot: the last inputs and their result.
 */
export function keepFor<A extends readonly unknown[], R>(f: (...inputs: A) => R): (...inputs: A) => R {
  let last: { inputs: A; out: R } | undefined;
  return (...inputs: A) => {
    if (last && last.inputs.length === inputs.length && last.inputs.every((x, i) => Object.is(x, inputs[i]))) return last.out;
    const out = f(...inputs);
    last = { inputs, out };
    return out;
  };
}

/* ------------------------------------------------------------- the tables */

/** Your chapters (in the order they're kept: by id). */
export const liveChapters = sharedRead(() => db.repertoires.toArray());
/** Every move of every chapter. */
export const liveMoves = sharedRead(() => db.moves.toArray());
/** Every review card. */
export const liveCards = sharedRead(() => db.cards.toArray());
/** Your repertoires (sets of chapters). */
export const liveCollections = sharedRead(() => db.collections.toArray());
/** Every stored coverage run. */
export const liveCoverage = sharedRead(() => db.coverage.toArray());

/** Three months of games: about what's read (30 ms) between two frames. */
const PIECE_MS = 91 * 86_400_000;
/**
 * The games of a period, newest first. Years of them come in pieces, all in one go, so the page can draw while they're
 * read (3,000 games in one read held it up for a third of a second), and in the index's own order: Dexie reads a
 * reversed query a row at a time.
 */
async function gamesSince(from: number): Promise<StoredGame[]> {
  const at = db.games.where('playedAt');
  return db.transaction('r', db.games, async () => {
    const now = Date.now();
    const oldest = from > now - PIECE_MS ? from : Math.max(from, (await db.games.orderBy('playedAt').first())?.playedAt ?? now);
    const cuts: number[] = [];
    for (let t = now - PIECE_MS; t > oldest; t -= PIECE_MS) cuts.push(t);
    const pieces = await Promise.all([at.aboveOrEqual(cuts[0] ?? from).toArray(), ...cuts.map((t, i) => at.between(cuts[i + 1] ?? from, t, true, false).toArray())]);
    return pieces.flatMap((p) => p.reverse());
  });
}
/** Your games of a period (one read each, for everything on screen). */
export const recentGames = sharedReadBy((range: GameRange) => gamesSince(rangeCutoff(range)));

/**
 * Every chapter's moves, by chapter (each in the order the table keeps them: by id), from the one read of all your
 * moves. Pages read a chapter's or a scope's moves from here rather than with a query of their own: a live query
 * through an index (`where('repId')`) keeps every row's key it read, to know when to read again, which took a
 * second and more of the main thread after each edit with a big repertoire, and a filtered one reads a row at a time.
 */
export const movesByChapter = keepFor((moves: readonly RepMove[]): Map<string, RepMove[]> => {
  const by = new Map<string, RepMove[]>();
  for (const m of moves) {
    const arr = by.get(m.repId);
    if (arr) arr.push(m);
    else by.set(m.repId, [m]);
  }
  return by;
});

/** The moves of some chapters, as a query by chapter (`where('repId').anyOf(ids)`) gives them: by chapter id, then by id. */
export function movesOfChapters(moves: readonly RepMove[], chapterIds: readonly string[]): RepMove[] {
  const by = movesByChapter(moves);
  const ids = [...new Set(chapterIds)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return ids.length === 1 ? (by.get(ids[0]) ?? []) : ids.flatMap((id) => by.get(id) ?? []);
}

/** Chapters by color, as `orderBy('color')` lists them (by color, then by id). */
export const chaptersByColor = keepFor((chapters: readonly Repertoire[]): Repertoire[] =>
  [...chapters].sort((a, b) => (a.color < b.color ? -1 : a.color > b.color ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
);
