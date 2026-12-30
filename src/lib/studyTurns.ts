/**
 * Study's topics taking turns (Plan → Your plan → Adjust → Study focus): openings, then endgames, then positional, each
 * for a week, two or four, changing on Mondays. Whose turn it is comes from the day the first turn started, so nothing
 * has to be saved when a turn ends, and two devices always agree. Pure.
 */
import type { StudyFocus } from './studyPick';
import type { StudyTopic } from './types';

export interface StudyTurns {
  /** Weeks a turn lasts. */
  weeks: number;
  /** The Monday the first turn started (or starts), as "2026-01-05". */
  from: string;
  /** Whose turn that was. */
  first: StudyFocus;
}

export const TURNS: readonly StudyFocus[] = ['openings', 'endgames', 'positional'];
export const TURN_WEEKS = [1, 2, 4];

const DAY = 86_400_000;
const isTurn = (t: string): t is StudyFocus => (TURNS as readonly string[]).includes(t);
/** The day `t` falls on where you are, as a number that goes up by one a day (clock changes don't move it). */
const dayOf = (t: number) => {
  const d = new Date(t);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
};
const dayNumber = (ymd: string) => Math.round(Date.parse(`${ymd}T00:00:00Z`) / DAY);
const ymdOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** Turns starting now with `first`: from this week's Monday, or the next one from Thursday on (its turn is never cut to days). */
export function startTurns(weeks: number, first: string, now: number): StudyTurns {
  const day = dayOf(now);
  const weekday = (((day + 3) % 7) + 7) % 7; // (day 0, January 1 1970, was a Thursday)
  return { weeks, from: ymdOf(day - weekday + (weekday >= 3 ? 7 : 0)), first: isTurn(first) ? first : 'openings' };
}

/** Whose turn it is, who comes after, and the Monday that one starts (its midnight where you are). */
export function turnAt(turns: StudyTurns, now: number): { topic: StudyFocus; next: StudyFocus; until: number } {
  const length = Math.max(1, Math.round(turns.weeks)) * 7;
  const from = dayNumber(turns.from);
  const n = Number.isFinite(from) ? Math.max(0, Math.floor((dayOf(now) - from) / length)) : 0;
  const at = Math.max(0, TURNS.indexOf(turns.first)) + n;
  const end = new Date(((Number.isFinite(from) ? from : dayOf(now)) + (n + 1) * length) * DAY);
  return { topic: TURNS[at % 3], next: TURNS[(at + 1) % 3], until: new Date(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()).getTime() };
}

/** The study focus at `now`: the topic whose turn it is, or the one you picked when they don't take turns. */
export function focusAt(s: { studyFocus: StudyTopic; studyTurns?: StudyTurns }, now: number): StudyTopic {
  return s.studyTurns ? turnAt(s.studyTurns, now).topic : s.studyFocus;
}

/**
 * What to save when a focus is picked by hand (`studyFocus` in a patch): with turns on, its turn starts now and the
 * others follow; Other isn't one of the turns, so it ends them.
 */
export function withPicked<P extends { studyFocus?: StudyTopic; studyTurns?: StudyTurns }>(patch: P, stored: { studyTurns?: StudyTurns } | undefined, now: number): P {
  if (!patch.studyFocus || 'studyTurns' in patch || !stored?.studyTurns) return patch;
  return { ...patch, studyTurns: isTurn(patch.studyFocus) ? startTurns(stored.studyTurns.weeks, patch.studyFocus, now) : undefined };
}
