/**
 * Full Stockfish from a helper program on this computer, in place of the browser's smaller one (services/engine picks,
 * search by search). The helper answers at HELPER, on this computer only, once you've pressed Connect in Settings → Engine
 * (the browser asks whether Tabiya may reach this computer). It runs one search at a time and keeps the computer cool.
 *
 * - One question is one connection: the lines come over it as they're found, and closing it stops the search there.
 * - Without the helper nothing waits for it: the browser's own Stockfish searches, and the helper is looked for again
 *   now and then. Lost in the middle of a search, that search goes on in the browser.
 * - Whether this browser is connected is kept in this browser only (it's about this computer, so it isn't synced).
 */
import { useSyncExternalStore } from 'react';

/** Where the helper answers (only this computer can reach it). */
export const HELPER = 'http://127.0.0.1:47616';
const KEPT = 'tabiya.engineHere';
/** The first question may wait for your answer to the browser. */
const CONNECT_MS = 120_000;
const LOOK_MS = 5_000;
/** Not there: looked for again after this long, when there's something to search. */
const AGAIN_MS = 30_000;
/** The first search of a page waits this long at most to hear whether the helper is there. */
const FIRST_MS = 250;
/** It gives a sign of life every second; without one for this long it's gone. */
const SILENT_MS = 8_000;

export interface EngineHere {
  /** This browser uses the helper when it's there. */
  on: boolean;
  /** Its answer, last time it was asked: which Stockfish it has. */
  engine?: string;
  busy?: boolean;
  problem?: string;
}

const read = () => {
  try {
    return localStorage.getItem(KEPT) === '1';
  } catch {
    return false;
  }
};
let state: EngineHere = { on: read() };
const listeners = new Set<() => void>();
const set = (next: Partial<EngineHere>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
export const useEngineHere = (): EngineHere =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => state,
  );

let looking: Promise<boolean> | undefined;
let lookedAt = 0;

/** Ask whether it's there. */
function look(ms = LOOK_MS): Promise<boolean> {
  looking ??= (async () => {
    lookedAt = Date.now();
    try {
      const res = await fetch(`${HELPER}/v1/engine`, { signal: AbortSignal.timeout(ms), cache: 'no-store' });
      const it = res.ok ? ((await res.json()) as { format?: number; engine?: string }) : {};
      if (it.format !== 1) throw new Error('not the helper');
      set({ engine: it.engine ?? 'Stockfish' });
      return true;
    } catch {
      set({ engine: undefined });
      return false;
    } finally {
      looking = undefined;
    }
  })();
  return looking;
}

/** Is the helper to be used for a search right now? Looks for it again in the background when it was gone. */
export function helperReady(): boolean {
  if (!state.on) return false;
  if (state.engine) return true;
  if (Date.now() - lookedAt > AGAIN_MS) void look();
  return false;
}

/** The first time only: a moment to hear whether it's there, so a page's first search doesn't start in the browser for nothing. */
export async function helperKnown(): Promise<void> {
  if (!state.on || lookedAt) return;
  await Promise.race([look(), new Promise((r) => setTimeout(r, FIRST_MS))]);
}

/** Settings → Engine → Connect. */
export async function connectHelper(): Promise<void> {
  set({ busy: true, problem: undefined });
  await looking;
  if (await look(CONNECT_MS)) {
    set({ on: true, busy: false });
    try {
      localStorage.setItem(KEPT, '1');
    } catch {
      /* (private browsing: until the page is closed) */
    }
  } else set({ busy: false, problem: 'Nothing on this computer answered. Turn on the helper, and allow it when the browser asks.' });
}

export function disconnectHelper(): void {
  set({ on: false, problem: undefined });
  try {
    localStorage.removeItem(KEPT);
  } catch {
    /* (nothing was kept) */
  }
}

export interface HelperAsk {
  fen: string;
  depth: number;
  lines: number;
  ms?: number;
  moves?: string[];
  /** Something waits for the answer: it goes before a Stockfish box that's open. */
  first?: boolean;
}
/** One line as the helper sends it: the score from the side to move, as Stockfish says it. */
export interface HelperLine {
  depth: number;
  line: number;
  cp?: number;
  mate?: number;
  bound?: boolean;
  moves: string[];
}

/**
 * One search. `onLine` gets each line as it's found. Resolves with the move it chose once it's finished (null: the position
 * is over). Throws when it wasn't: the helper isn't there (it's then looked for again later), won't take this question, or was
 * lost halfway. Aborting `signal` stops the search.
 */
export async function askHelper(q: HelperAsk, onLine: (l: HelperLine) => void, signal: AbortSignal): Promise<string | null> {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop);
  let silent = setTimeout(stop, SILENT_MS);
  const alive = () => {
    clearTimeout(silent);
    silent = setTimeout(stop, SILENT_MS);
  };
  let refused = false;
  try {
    const res = await fetch(`${HELPER}/v1/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q), signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok || !res.body) {
      refused = res.status === 400 || res.status === 503; // (it's there, only not for this question)
      throw new Error(`The helper refused (${res.status})`);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array<ArrayBuffer>>).getReader();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error('The helper was lost');
      alive();
      text += value;
      const lines = text.split('\n');
      text = lines.pop()!;
      for (const l of lines) {
        if (!l) continue;
        const it = JSON.parse(l) as HelperLine | { best: string | null };
        if ('best' in it) {
          ctrl.abort();
          return it.best;
        }
        onLine(it);
      }
    }
  } catch (e) {
    if (!signal.aborted && !refused) {
      lookedAt = Date.now();
      set({ engine: undefined });
    }
    throw e;
  } finally {
    clearTimeout(silent);
    signal.removeEventListener('abort', stop);
  }
}
