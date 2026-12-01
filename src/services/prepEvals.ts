/**
 * The evaluation where your games leave your prep (lib/prepPayoff), for games without their own
 * (a review): Lichess's cloud analysis of the position — opening positions mostly have one — else, when
 * you ask, a quick Stockfish search. Looked up in the background, one at a time, and kept (engineCache
 * via sharpness, and in memory for this session), so the Repertoire tab fills in as you look.
 */
import { useEffect, useState } from 'react';
import type { Score } from '../lib/review';
import { cloudLines } from './engine';
import { engineLines } from './sharpness';

const known = new Map<string, Score | null>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
let version = 0;

/** What's known about a position (null: looked up, no evaluation). */
export function knownEval(key: string): Score | null | undefined {
  return known.get(key);
}

async function lookUp(key: string, local: boolean, signal?: AbortSignal): Promise<Score | null> {
  const lines = await engineLines(key, { local, signal }).catch(() => undefined);
  if (lines?.[0]) return { cp: lines[0].cp, mate: lines[0].mate };
  // The cloud may have it with fewer lines than a sharpness check needs: its best one is enough here.
  const cloud = await cloudLines(key, signal).catch(() => undefined);
  if (cloud?.[0]) return { cp: cloud[0].eval.cp, mate: cloud[0].eval.mate };
  return null;
}

/** A pause between cloud requests, to stay well within Lichess's limits. */
const GAP_MS = 150;

const queued = { keys: [] as string[], local: new Set<string>(), running: false };

async function pump() {
  if (queued.running) return;
  queued.running = true;
  try {
    while (queued.keys.length) {
      const key = queued.keys.shift()!;
      const local = queued.local.has(key);
      if (known.get(key) && !local) continue;
      if (known.get(key) === null && !local) continue;
      const s = await lookUp(key, local);
      queued.local.delete(key);
      // A failed Stockfish search leaves what the cloud said (nothing) — not worse.
      if (s || !known.has(key)) known.set(key, s);
      version++;
      notify();
      if (!local) await new Promise((r) => setTimeout(r, GAP_MS));
    }
  } finally {
    queued.running = false;
  }
}

/** Look these positions up (the cloud), in the background. */
export function requestEvals(keys: readonly string[]) {
  let added = false;
  for (const k of keys)
    if (!known.has(k) && !queued.keys.includes(k)) {
      queued.keys.push(k);
      added = true;
    }
  if (added) void pump();
}

/** Look these up with Stockfish where the cloud has nothing (a second or two each). */
export function requestLocalEvals(keys: readonly string[]) {
  for (const k of keys)
    if (known.get(k) === null && !queued.local.has(k)) {
      queued.local.add(k);
      queued.keys.push(k);
    }
  void pump();
}

/** Positions still waiting to be looked up. */
export function pendingEvals(): number {
  return queued.keys.length;
}

/** Re-renders as evaluations come in; asks for those of `keys` not known yet. */
export function usePrepEvals(keys: readonly string[]): { version: number; pending: number } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  const sig = keys.join('|');
  useEffect(() => {
    if (keys.length) requestEvals(keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return { version, pending: queued.keys.length };
}
