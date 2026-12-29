/**
 * Lichess opening explorer client: IndexedDB cache + a single serial request queue that backs off
 * for a minute on HTTP 429, as Lichess's API guidelines ask. Lichess's own explorer answers first; our
 * export of its games (services/lichessIndex) stands in only when it can't: while it makes us wait (a
 * 429), when it isn't reachable, or without a Lichess login.
 */
import { db } from '../db/db';
import { playUci, posFromFen } from '../lib/chess';
import type { MoveStat, PositionStats, TopGame } from '../lib/types';
import { getSettings } from '../db/settings';
import { LichessLoginRequired } from './lichessAuth';
import { paceLimited, paceOk, startPace, type Pace } from '../lib/pacer';
import { lichessIndexStats } from './lichessIndex';

export interface ExplorerParams {
  db: 'lichess' | 'masters';
  speeds: string[];
  ratings: number[];
}

/** What's on screen is refreshed after a month. */
const MAX_AGE = 30 * 24 * 3600 * 1000;
/**
 * Background work (coverage runs, depth checks, results lookups: the `low` queue, which makes nearly all
 * the requests) takes a cached position up to six months old: how often a move is played at your rating
 * barely changes in that time, and every request saved is one less toward Lichess's rate limit.
 */
const BACKGROUND_MAX_AGE = 180 * 24 * 3600 * 1000;
/** The gap between requests, learned from Lichess's 429s (lib/pacer) and kept on this device. */
const PACE_KEY = 'chess-prep:explorerPace';
let pace: Pace = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(PACE_KEY) ?? 'null') as { gap?: number; floor?: number } | null;
    return startPace(saved?.gap, saved?.floor);
  } catch {
    return startPace();
  }
})();
function setPace(next: Pace) {
  const changed = next.gap !== pace.gap || next.floor !== pace.floor;
  pace = next;
  if (!changed) return;
  try {
    localStorage.setItem(PACE_KEY, JSON.stringify({ gap: pace.gap, floor: pace.floor }));
  } catch {
    /* not kept for next time */
  }
}
/** A request went out since the last gap (answers from the cache don't wait). */
let sent = false;
/** The gap now (for Settings and tests). */
export const explorerGap = () => pace.gap;
/**
 * Lichess said 429: the whole queue waits the full minute it asks for (kept on the device, so a reload
 * doesn't ask again sooner), and goes slower after. The request that met it may give up waiting (its page
 * closed); the queue doesn't.
 */
const WAIT_KEY = 'chess-prep:explorerWaitUntil';
function markLimited() {
  setPace(paceLimited(pace));
  waitingUntil = Date.now() + 60_000;
  try {
    localStorage.setItem(WAIT_KEY, String(waitingUntil));
  } catch {
    /* (a reload in the next minute would ask sooner) */
  }
  emit();
  // What's waiting that our own export can answer is answered now, not in a minute.
  void drainBackups();
}
async function limited(signal?: AbortSignal) {
  markLimited();
  await sleep(60_000, signal);
}
/** Lichess is making us wait (the minute after a 429). */
const limitedNow = () => (waitingUntil ?? 0) > Date.now();
/** How long Lichess is still making us wait (ms; 0: it isn't). */
export const explorerWaitLeft = () => Math.max(0, (waitingUntil ?? 0) - Date.now());
/** Before the next request: what's left of a minute's wait, if any. */
async function waitOutLimit() {
  const left = (waitingUntil ?? 0) - Date.now();
  if (left > 0) await sleep(left);
  if (waitingUntil !== undefined) {
    waitingUntil = undefined;
    emit();
  }
}

/** A request that hasn't answered by then is dropped and retried — one stuck request would hold up the whole queue. */
const TIMEOUT_MS = 20_000;

export function paramsLabel(p: ExplorerParams): string {
  if (p.db === 'masters') return 'Masters';
  return `Lichess ${p.ratings.join('/')} · ${p.speeds.join(', ')}`;
}

function cacheKey(p: ExplorerParams, key: string): string {
  if (p.db === 'masters') return `masters|${key}`;
  return `lichess|${[...p.speeds].sort().join(',')}|${[...p.ratings].sort((a, b) => a - b).join(',')}|${key}`;
}

type Listener = (s: { waitingUntil?: number; inFlight: number }) => void;
const listeners = new Set<Listener>();
/** The end of a minute's wait after a 429 (from before a reload too). */
let waitingUntil: number | undefined = (() => {
  try {
    const t = Number(localStorage.getItem('chess-prep:explorerWaitUntil'));
    return t > Date.now() ? t : undefined;
  } catch {
    return undefined;
  }
})();
let inFlight = 0;
export function onExplorerStatus(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) fn({ waitingUntil, inFlight });
}

/**
 * One request at a time. "high" (what's on screen right now) always goes before "low" (background
 * coverage runs and depth measurements), so the board never waits behind hundreds of lookups.
 */
export type Priority = 'high' | 'low';
/** A request waiting its turn, and what can answer it instead while Lichess makes us wait. */
interface Job {
  run: () => Promise<void>;
  backup?: () => Promise<boolean>;
  /** Taken: sent, or answered by its backup. */
  done?: boolean;
}
const queues: Record<Priority, Job[]> = { high: [], low: [] };
let pumping = false;
function enqueue<T>(task: () => Promise<T>, priority: Priority, backup?: () => Promise<T | undefined>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const job: Job = { run: () => task().then(resolve, reject) };
    if (backup)
      job.backup = async () => {
        const v = await backup().catch(() => undefined);
        if (v === undefined || job.done) return false;
        job.done = true;
        resolve(v);
        return true;
      };
    queues[priority].push(job);
    void pump();
  });
}
let draining = false;
/** While Lichess makes us wait: every waiting request our own export can answer, answered (and taken off the queue). */
async function drainBackups() {
  if (draining) return;
  draining = true;
  try {
    for (const q of [queues.high, queues.low])
      for (const job of [...q]) {
        if (!limitedNow()) return;
        if (job.backup && !job.done && (await job.backup())) {
          const i = q.indexOf(job);
          if (i >= 0) q.splice(i, 1);
        }
      }
  } finally {
    draining = false;
  }
}
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      if (limitedNow()) await drainBackups();
      const next = queues.high.shift() ?? queues.low.shift();
      if (!next) break;
      if (next.done) continue;
      await waitOutLimit();
      if (next.done) continue;
      next.done = true;
      await next.run();
      if (sent) await sleep(pace.gap);
      sent = false;
    }
  } finally {
    pumping = false;
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}

interface RawMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
}
interface RawResponse {
  white: number;
  draws: number;
  black: number;
  moves: RawMove[];
  opening?: { eco: string; name: string } | null;
  topGames?: RawGame[];
  recentGames?: RawGame[];
}
type RawGame = { id: string; white: { name: string; rating?: number }; black: { name: string; rating?: number }; winner?: 'white' | 'black' | null; year?: number; month?: string; uci?: string; speed?: string };
const gameOf = (g: RawGame) => ({
  id: g.id,
  white: { name: g.white.name, rating: g.white.rating },
  black: { name: g.black.name, rating: g.black.rating },
  winner: g.winner ?? undefined,
  year: g.year,
  ...(g.month ? { month: g.month } : {}),
  ...(g.uci ? { uci: g.uci } : {}),
  ...(g.speed ? { speed: g.speed } : {}),
});

function normalize(key: string, raw: RawResponse): PositionStats {
  const pos = posFromFen(key);
  const moves: MoveStat[] = raw.moves.map((m) => {
    const played = pos ? playUci(pos, m.uci) : undefined;
    return {
      san: played?.san ?? m.san,
      uci: played?.uci ?? m.uci,
      white: m.white,
      draws: m.draws,
      black: m.black,
      averageRating: m.averageRating,
    };
  });
  return {
    total: raw.white + raw.draws + raw.black,
    white: raw.white,
    draws: raw.draws,
    black: raw.black,
    moves,
    opening: raw.opening ?? undefined,
    ...(raw.topGames ? { topGames: raw.topGames.map(gameOf) } : {}),
    ...(raw.recentGames ? { recentGames: raw.recentGames.map(gameOf) } : {}),
  };
}

/**
 * What's been read from the cache this session: a coverage run asks about thousands of positions, and
 * reading each from IndexedDB one at a time is most of what a run takes once everything is cached.
 */
const memo = new Map<string, { fetchedAt: number; data: PositionStats }>();

export async function getCachedExplorer(p: ExplorerParams, key: string, maxAge = MAX_AGE): Promise<PositionStats | undefined> {
  const k = cacheKey(p, key);
  let row = memo.get(k);
  if (!row) {
    const r = await db.explorerCache.get(k);
    if (r) memo.set(k, (row = { fetchedAt: r.fetchedAt, data: r.data }));
  }
  return row && Date.now() - row.fetchedAt < maxAge ? row.data : undefined;
}

/** A position already read this session, without waiting for anything: its table is there in the same frame as the move. */
export function knownExplorer(p: ExplorerParams, key: string): PositionStats | undefined {
  const row = memo.get(cacheKey(p, key));
  return row && Date.now() - row.fetchedAt < MAX_AGE ? row.data : undefined;
}

/** Read many positions from the cache at once (one IndexedDB request), ahead of a coverage run or of the next move. */
export async function prefetchExplorer(p: ExplorerParams, keys: Iterable<string>): Promise<void> {
  const all = [...keys];
  const wanted = [...new Set(all.map((k) => cacheKey(p, k)))].filter((k) => !memo.has(k));
  if (!wanted.length) return;
  const rows = await db.explorerCache.bulkGet(wanted);
  for (const r of rows) if (r) memo.set(r.key, { fetchedAt: r.fetchedAt, data: r.data });
}

/**
 * A position from Lichess's explorer (from the cache when it has it). Our own export of Lichess's games
 * answers only when Lichess can't: without a login, while it makes us wait after a 429, or when it doesn't
 * answer; never for `fresh` (the example games, which the export hasn't got). Its answers carry `sample`
 * and aren't cached, so Lichess's own counts take their place once it answers again.
 * `fresh`: skip the cache (e.g. a masters position cached before its top games were fetched with it).
 */
export async function fetchExplorer(p: ExplorerParams, key: string, signal?: AbortSignal, priority: Priority = 'high', fresh = false): Promise<PositionStats> {
  const maxAge = priority === 'low' ? BACKGROUND_MAX_AGE : MAX_AGE;
  const cached = fresh ? undefined : await getCachedExplorer(p, key, maxAge);
  if (cached) return cached;
  const backup = p.db === 'lichess' && !fresh ? () => lichessIndexStats(key, p).catch(() => undefined) : undefined;
  // Since 2026 the explorer refuses anonymous requests; any Lichess token (no scopes) works.
  const { lichessToken } = await getSettings();
  if (!lichessToken) {
    const own = await backup?.();
    if (own) return own;
    throw new LichessLoginRequired();
  }
  if (limitedNow()) {
    const own = await backup?.();
    if (own) return own;
  }
  return enqueue(async () => {
    // Another caller may have filled the cache while we waited in the queue.
    const again = fresh ? undefined : await getCachedExplorer(p, key, maxAge);
    if (again) return again;
    const headers = { Authorization: `Bearer ${lichessToken}` };
    const fen = `${key} 0 1`;
    const url =
      p.db === 'masters'
        ? `https://explorer.lichess.org/masters?${new URLSearchParams({ fen, moves: '40', topGames: '15' })}`
        : `https://explorer.lichess.org/lichess?${new URLSearchParams({
            variant: 'standard',
            fen,
            speeds: p.speeds.join(','),
            ratings: p.ratings.join(','),
            moves: '40',
            // A few example games, for the games under the moves (the most the explorer gives).
            topGames: '4',
            recentGames: '4',
          })}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      inFlight++;
      emit();
      let res: Response;
      // The caller's cancel, or our timeout — whichever comes first.
      const ctrl = new AbortController();
      const cancel = () => ctrl.abort();
      signal?.addEventListener('abort', cancel);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, TIMEOUT_MS);
      try {
        sent = true;
        res = await fetch(url, { signal: ctrl.signal, headers });
      } catch (e) {
        if (timedOut && !signal?.aborted) continue; // try again
        // Not reachable (offline): our own export, if it has the position.
        const own = signal?.aborted ? undefined : await backup?.();
        if (own) return own;
        throw e;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        inFlight--;
        emit();
      }
      if (res.status === 429) {
        markLimited();
        const own = await backup?.();
        if (own) return own;
        await sleep(60_000, signal);
        continue;
      }
      setPace(paceOk(pace));
      if (res.status === 401 || res.status === 403) throw new LichessLoginRequired(true);
      if (!res.ok) throw new Error(`Opening explorer returned HTTP ${res.status}`);
      const data = normalize(key, (await res.json()) as RawResponse);
      const row = { key: cacheKey(p, key), fetchedAt: Date.now(), data };
      await db.explorerCache.put(row);
      memo.set(row.key, row);
      return data;
    }
    const own = await backup?.();
    if (own) return own;
    throw new Error('The opening explorer is rate limiting us or not answering — try again in a few minutes.');
  }, priority, backup);
}

export async function clearExplorerCache() {
  memo.clear();
  await db.explorerCache.clear();
}

export async function explorerCacheSize(): Promise<number> {
  return db.explorerCache.count();
}

/**
 * One game of the Lichess masters database, as PGN (to keep it as a model game): in the same queue as
 * the explorer's requests, with the same Lichess token.
 */
export async function masterGamePgn(id: string, signal?: AbortSignal): Promise<string> {
  return enqueue(async () => {
    const { lichessToken } = await getSettings();
    if (!lichessToken) throw new LichessLoginRequired();
    const url = `https://explorer.lichess.org/masters/pgn/${encodeURIComponent(id)}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const ctrl = new AbortController();
      const cancel = () => ctrl.abort();
      signal?.addEventListener('abort', cancel);
      const timer = setTimeout(cancel, TIMEOUT_MS);
      let res: Response;
      try {
        sent = true;
        res = await fetch(url, { signal: ctrl.signal, headers: { Authorization: `Bearer ${lichessToken}` } });
      } catch (e) {
        if (signal?.aborted) throw e;
        continue; // timed out or dropped: try again
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      }
      if (res.status === 429) {
        await limited(signal);
        continue;
      }
      setPace(paceOk(pace));
      if (res.status === 401 || res.status === 403) throw new LichessLoginRequired(true);
      if (res.status === 404) throw new Error('That game is not in the masters database.');
      if (!res.ok) throw new Error(`The masters database returned HTTP ${res.status}`);
      return res.text();
    }
    throw new Error('Lichess is not answering. Try again in a few minutes.');
  }, 'high');
}

/** The best-known master games through a position (for plans: how strong players went on from here). */
export async function masterGames(key: string, signal?: AbortSignal): Promise<TopGame[]> {
  return (await mastersAt(key, signal)).topGames ?? [];
}

/** A position in the masters database: its moves, how many games, and its top games. */
export async function mastersAt(key: string, signal?: AbortSignal): Promise<PositionStats> {
  const masters: ExplorerParams = { db: 'masters', speeds: [], ratings: [] };
  const data = await fetchExplorer(masters, key, signal);
  return data.topGames === undefined ? fetchExplorer(masters, key, signal, 'high', true) : data;
}

/**
 * An example game's moves (the explorer's top and recent games come without them): a masters game's
 * from the masters database, a Lichess game's from Lichess's game export. Kept for the session.
 */
const samplePgns = new Map<string, Promise<string>>();
export function sampleGamePgn(db: 'masters' | 'lichess', id: string, signal?: AbortSignal): Promise<string> {
  const key = `${db}|${id}`;
  let p = samplePgns.get(key);
  if (!p) {
    p =
      db === 'masters'
        ? masterGamePgn(id, signal)
        : enqueue(async () => {
            const { lichessToken } = await getSettings();
            sent = true;
            const res = await fetch(`https://lichess.org/game/export/${encodeURIComponent(id)}?moves=true&tags=true&clocks=false&evals=false&opening=false`, {
              signal,
              headers: { Accept: 'application/x-chess-pgn', ...(lichessToken ? { Authorization: `Bearer ${lichessToken}` } : {}) },
            });
            if (res.status === 429) {
              // (The whole queue waits the minute Lichess asks for, then this one says so.)
              await limited(signal);
              throw new Error('Lichess asked to slow down: try again.');
            }
            if (!res.ok) throw new Error(`Lichess returned HTTP ${res.status}`);
            return res.text();
          }, 'high');
    samplePgns.set(key, p);
    p.catch(() => samplePgns.delete(key));
  }
  return p;
}
