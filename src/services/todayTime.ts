/**
 * Time today (Home's Today): how many minutes you have for today's session, picked on the card, for today
 * only (tomorrow starts with the whole list again). Kept on this device; nothing to sync. Also the sizes Today
 * worked out from it, for a page a part opens that can't be told in its address (Win back's session).
 */
import { useSyncExternalStore } from 'react';

const KEY = 'chess-prep:todayTime';

const dayOf = (t: number) => new Date(t).toDateString();

interface Kept {
  day: string;
  minutes?: number;
  mistakes?: number;
  /** The game to review waits for a longer day (no room for it in the time picked). */
  gameWaits?: boolean;
}

function read(): Kept | undefined {
  try {
    const v = localStorage.getItem(KEY);
    const k = v ? (JSON.parse(v) as Kept) : undefined;
    return k && k.day === dayOf(Date.now()) ? k : undefined;
  } catch {
    return undefined;
  }
}

let version = 0;
const listeners = new Set<() => void>();
function write(k: Kept | undefined) {
  try {
    if (k) localStorage.setItem(KEY, JSON.stringify(k));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: for this page only */
  }
  version++;
  listeners.forEach((l) => l());
}

export function todayMinutes(): number | undefined {
  return read()?.minutes;
}

/** Today's time (undefined: the whole list). */
export function setTodayMinutes(minutes: number | undefined) {
  write(minutes ? { day: dayOf(Date.now()), minutes } : undefined);
}

/** The block of game mistakes Today fitted to your time (undefined: your usual block). */
export function todayMistakes(): number | undefined {
  const k = read();
  return k?.minutes ? k.mistakes : undefined;
}
export function todayGameWaits(): boolean {
  const k = read();
  return !!k?.minutes && !!k.gameWaits;
}
export function keepTodayFit(mistakes: number | undefined, gameWaits: boolean) {
  const k = read();
  if (!k?.minutes || (k.mistakes === mistakes && !!k.gameWaits === gameWaits)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...k, mistakes, gameWaits }));
  } catch {
    /* as above */
  }
}

export function useTodayMinutes(): number | undefined {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  return todayMinutes();
}
