/**
 * What lib/tradeoffs needs from outside: results at your level (Lichess games at your rating, from the
 * explorer's cache, which the coverage run fills) and how much each of your moves gives up by the
 * engine (Lichess's cloud analysis, kept with the sharpness checks' — engineCache — where it can be).
 * Losses are looked up in the background, one at a time, and kept for the session.
 */
import { useEffect, useState } from 'react';
import { getSettings, type AppSettings } from '../db/settings';
import { playUci, posFromFen, turnOfKey } from '../lib/chess';
import { lossOf, type StatsLookup } from '../lib/tradeoffs';
import type { PositionStats } from '../lib/types';
import { cloudLines } from './engine';
import { fetchExplorer, getCachedExplorer, prefetchExplorer, type Priority } from './explorer';
import { lichessParams } from './coverage';
import { engineLines } from './sharpness';

/**
 * Lichess games at your rating, for a walk through your lines: from the cache, and at most `budget`
 * lookups beyond it (a walk can reach far; what's past the coverage run's positions is mostly rare).
 */
export function resultsLookup(s: AppSettings, opts: { budget?: number; priority?: Priority; signal?: AbortSignal } = {}): StatsLookup {
  const params = lichessParams(s);
  let budget = opts.budget ?? 40;
  return async (key: string): Promise<PositionStats | undefined> => {
    const cached = await getCachedExplorer(params, key);
    if (cached || budget <= 0) return cached;
    budget--;
    return fetchExplorer(params, key, opts.signal, opts.priority ?? 'low').catch((e: Error) => {
      if (e.name === 'AbortError') throw e;
      return undefined;
    });
  };
}

/** Read what's cached for these positions in one go, before a walk asks about them one by one. */
export async function prefetchResults(s: AppSettings, keys: Iterable<string>): Promise<void> {
  await prefetchExplorer(lichessParams(s), keys).catch(() => undefined);
}

/** The same, with today's settings. */
export async function resultsNow(opts: Parameters<typeof resultsLookup>[1] = {}): Promise<StatsLookup> {
  return resultsLookup(await getSettings(), opts);
}

/* ------------------------------------------------------ evaluation given up */

type Lines = { uci: string; cp?: number; mate?: number }[];

/** The engine's best lines in a position: kept ones (engineCache), else Lichess's cloud. */
async function linesAt(key: string, signal?: AbortSignal): Promise<Lines | undefined> {
  const kept = await engineLines(key, { local: false, signal }).catch(() => undefined);
  if (kept?.length) return kept;
  const cloud = await cloudLines(key, signal).catch(() => undefined);
  return cloud?.filter((l) => l.moves[0]).map((l) => ({ uci: l.moves[0], cp: l.eval.cp, mate: l.eval.mate }));
}

/** How much your move `uci` in `fromKey` gives up (centipawns), or null when the cloud can't tell. */
async function lookUpLoss(fromKey: string, uci: string, signal?: AbortSignal): Promise<number | null> {
  const lines = await linesAt(fromKey, signal);
  if (!lines?.length) return null;
  const mover = turnOfKey(fromKey);
  if (lines.some((l) => l.uci === uci)) return lossOf(lines, uci, mover) ?? null;
  const pos = posFromFen(fromKey);
  const after = pos ? playUci(pos, uci) : undefined;
  const next = after ? await linesAt(after.key, signal) : undefined;
  if (!next?.length) return null;
  return lossOf(lines, uci, mover, next) ?? null;
}

const known = new Map<string, number | null>();
const listeners = new Set<() => void>();
let version = 0;
const queue: string[] = [];
let running = false;
/** A pause after each lookup that went to Lichess, to stay well within its limits. */
const GAP_MS = 150;

const id = (fromKey: string, uci: string) => `${fromKey}#${uci}`;

/** What's known about a move (null: looked up, the cloud can't tell; undefined: not yet). */
export function knownLoss(fromKey: string, uci: string): number | null | undefined {
  return known.get(id(fromKey, uci));
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const k = queue.shift()!;
      if (known.has(k)) continue;
      const [fromKey, uci] = k.split('#');
      const started = Date.now();
      const loss = await lookUpLoss(fromKey, uci).catch(() => null);
      known.set(k, loss);
      version++;
      listeners.forEach((f) => f());
      // Answered from what's kept: no pause needed.
      if (Date.now() - started > 25) await new Promise((r) => setTimeout(r, GAP_MS));
    }
  } finally {
    running = false;
  }
}

/** Look these moves up in the background (`first`: ahead of what's waiting — what's on screen). */
export function requestLosses(moves: readonly { fromKey: string; uci: string }[], first = false) {
  const ids = moves.map((m) => id(m.fromKey, m.uci)).filter((k) => !known.has(k));
  if (!ids.length) return;
  const fresh = ids.filter((k) => !queue.includes(k));
  if (first) {
    for (const k of ids) {
      const at = queue.indexOf(k);
      if (at >= 0) queue.splice(at, 1);
    }
    queue.unshift(...ids);
  } else queue.push(...fresh);
  void pump();
}

/** Moves still waiting to be looked up. */
export function pendingLosses(): number {
  return queue.length;
}

/** Re-renders as losses come in; asks for those of `moves` not known yet. */
export function useMoveLosses(moves: readonly { fromKey: string; uci: string }[], first = false): { version: number; pending: number } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  const sig = moves.map((m) => id(m.fromKey, m.uci)).join('|');
  useEffect(() => {
    if (moves.length) requestLosses(moves, first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return { version, pending: queue.length };
}
