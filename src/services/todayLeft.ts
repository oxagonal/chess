/**
 * What's left of Today, for the orange numbers (the tab bar, the browser tab's title, the app's icon): it goes down
 * with each position done and is gone once Today is, whatever is still waiting behind the day's share. Worked out by
 * Today's card on Home and components/TodayLeft elsewhere; kept here so the app is only drawn again when it changes.
 */
import { useSyncExternalStore } from 'react';

export interface TodayLeft {
  /** Positions to go, all parts together. */
  all: number;
  tactics: number;
  games: number;
  study: number;
  /** Study's, by topic. */
  openings: number;
  positional: number;
  endgames: number;
}

let left: TodayLeft | undefined;
const listeners = new Set<() => void>();

export function setTodayLeft(next: TodayLeft) {
  if (left && (Object.keys(next) as (keyof TodayLeft)[]).every((k) => left![k] === next[k])) return;
  left = next;
  for (const f of listeners) f();
}

/** Undefined until it's worked out. */
export const todayLeft = () => left;

export function useTodayLeft(): TodayLeft | undefined {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => left,
  );
}
