/**
 * Your chess time a day, in minutes, for a planner of yours (services/timeShare): the games you played, at every speed
 * (Plan counts only the ones that are training), and the time the app recorded or you logged. Pure.
 */
import type { ChessDay } from '../worker/account';
import { addActivity, addGame, emptyTotals, minutes, SPEEDS, type PlanTotals } from './plan';
import type { Activity, StoredGame } from './types';

/** "2026-12-29", the local day. */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function chessDays(activities: readonly Activity[], games: readonly StoredGame[]): Record<string, ChessDay> {
  const days = new Map<string, PlanTotals>();
  const at = (t: number) => {
    const k = dayKey(t);
    let d = days.get(k);
    if (!d) days.set(k, (d = emptyTotals()));
    return d;
  };
  for (const a of activities) addActivity(at(a.start), a);
  for (const g of games) addGame(at(g.playedAt), g, SPEEDS);
  const cap = (ms: number) => Math.min(1440, minutes(ms));
  return Object.fromEntries(
    [...days]
      .filter(([, t]) => t.total > 0)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, t]) => [k, { play: cap(t.playing), train: cap(t.total - t.playing) }]),
  );
}
