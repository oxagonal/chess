/**
 * Time today (Home's Today): how many minutes you have for today's session, picked on the card, for today
 * only (tomorrow starts with the whole list again). Kept on this device; nothing to sync. Also the sizes Today
 * worked out from it, for a page a part opens that can't be told in its address (Win back, your games' session).
 */
import { useSyncExternalStore } from 'react';

const KEY = 'chess-prep:todayTime';

const dayOf = (t: number) => new Date(t).toDateString();

/**
 * Each part's cap for the day (what's done plus what fits), worked out once when the time is picked: it's
 * the session you picked, so finishing a part doesn't make room for more of it.
 */
export interface TodayCaps {
  puzzles: number;
  mistakes: number;
  /** The endgames from your games (Win back plays them after the mistakes). */
  gameEndgames?: number;
  /** Openings to fix. */
  fixes?: number;
  reviews: number;
  learn: number;
  endgames: number;
  recalls: number;
  /** The game to review waits for a longer day (no room for it in the time picked). */
  gameWaits: boolean;
}

interface Kept {
  day: string;
  minutes?: number;
  /** Keep going: a round after the day's session, fitted from what's still due rather than the day's plan. */
  extra?: boolean;
  caps?: TodayCaps;
  mistakes?: number;
  gameEndgames?: number;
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

/** Today's time (undefined: the whole list). Picked during a round after the session, it stays that round. */
export function setTodayMinutes(minutes: number | undefined) {
  write(minutes ? { day: dayOf(Date.now()), minutes, ...(read()?.extra ? { extra: true } : {}) } : undefined);
}

/**
 * Keep going (the day's session done, your daily goal not yet): another round of the three parts, fitted to
 * `minutes` from now out of everything still due (Today's caps open up again).
 */
export function keepGoing(minutes: number) {
  write({ day: dayOf(Date.now()), minutes, extra: true });
}

/** A round after the day's session is under way (Keep going). */
export function todayExtra(): boolean {
  return !!read()?.extra;
}

/** The block of game mistakes Today fitted to your time (undefined: your usual block). */
export function todayMistakes(): number | undefined {
  const k = read();
  return k?.minutes ? k.mistakes : undefined;
}
/** The endgames from your games Today fitted to your time (undefined: as many as are due, up to the day's cap). */
export function todayGameEndgames(): number | undefined {
  const k = read();
  return k?.minutes ? k.gameEndgames : undefined;
}
export function todayGameWaits(): boolean {
  const k = read();
  return !!k?.minutes && !!k.gameWaits;
}
export function keepTodayFit(mistakes: number | undefined, gameWaits: boolean, gameEndgames?: number) {
  const k = read();
  if (!k?.minutes || (k.mistakes === mistakes && !!k.gameWaits === gameWaits && k.gameEndgames === gameEndgames)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...k, mistakes, gameWaits, gameEndgames }));
  } catch {
    /* as above */
  }
}

/** The caps fitted when today's time was picked (undefined: not yet worked out, or the whole list). */
export function todayCaps(): TodayCaps | undefined {
  const k = read();
  return k?.minutes ? k.caps : undefined;
}
/** Kept quietly (while Today renders: nothing to tell, it's what's on screen already). */
export function keepTodayCaps(caps: TodayCaps) {
  const k = read();
  if (!k?.minutes) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...k, caps }));
  } catch {
    /* as above: worked out again next time */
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
