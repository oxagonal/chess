/**
 * Openings to fix, a few a day (Today's Study part): the positions your games reach most that your openings have no
 * answer for, one after another, then done. The day's holes are picked once, the first time the day is looked at, and
 * kept: answering one doesn't bring the next one in, so there's an end to it. The rest wait for another day (Next gap,
 * in the builder, still goes through all of them). Pure: the database is read in services/fixToday.
 */
import { playSan, START_KEY, startPos, type Color } from './chess';
import type { Items } from './dayParts';

/** A hole as a coverage run lists it (pages/Coverage scopeGaps), with its color. */
export interface Hole {
  color: Color;
  /** The moves to it from the start: their reply you have no answer to last (`san`), or a line of yours that stops there. */
  path: readonly string[];
  san?: string;
  prob: number;
}

export interface FixItem {
  color: Color;
  path: string[];
  /** The position to answer in (its key), whatever move order gets there. */
  key: string;
  prob: number;
  /** Your last move on the way there (none: their first move has no answer): the hole is only one while it's in your lines. */
  after?: { fromKey: string; san: string };
  /** Left for another day. */
  skipped?: boolean;
}

/** The day's holes, as kept (synced: another device goes on with the same ones). */
export interface FixDay {
  /** Which day they're for (dayName). */
  day: string;
  items: FixItem[];
  /** How many more there were to answer, down to your goal. */
  more: number;
  /** Holes you skipped: not picked again before this time. */
  later?: Record<string, number>;
}

/** A hole you skip comes back after this long. */
export const SKIP_DAYS = 7;

/** A day's name, by this device's clock: "2026-12-27". */
export function dayName(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const fixId = (f: Pick<FixItem, 'color' | 'key'>) => `${f.color}|${f.key}`;

/** The position at the end of a line, and your last move on the way (undefined: a move isn't legal). */
export function holeAt(path: readonly string[], color: Color): Pick<FixItem, 'key' | 'after'> | undefined {
  let pos = startPos();
  let key = START_KEY;
  let after: FixItem['after'];
  for (const [i, san] of path.entries()) {
    const r = playSan(pos, san);
    if (!r) return undefined;
    if ((i % 2 === 0) === (color === 'white')) after = { fromKey: key, san: r.san };
    pos = r.pos;
    key = r.key;
  }
  return { key, ...(after ? { after } : {}) };
}

/**
 * The day's holes out of all of them (likeliest first): the first `n` that are still without an answer (`open`: the
 * run may be from before your last moves) and that you didn't skip lately. `more`: the others still to answer.
 */
export async function pickFixes(holes: readonly Hole[], n: number, open: (f: FixItem) => Promise<boolean>, later: Readonly<Record<string, number>> = {}, now = Date.now()): Promise<Pick<FixDay, 'items' | 'more'>> {
  const items: FixItem[] = [];
  const seen = new Set<string>();
  let more = 0;
  let i = 0;
  for (; i < holes.length && items.length < n; i++) {
    const h = holes[i];
    const at = holeAt(h.path, h.color);
    if (!at) continue;
    const f: FixItem = { color: h.color, path: [...h.path], prob: h.prob, ...at };
    // (Two move orders into the same position: one hole.)
    if (seen.has(fixId(f))) continue;
    seen.add(fixId(f));
    if (!(await open(f))) continue;
    if ((later[fixId(f)] ?? 0) > now) more++;
    else items.push(f);
  }
  return { items, more: more + (holes.length - i) };
}

/** The day's holes with where each stands: answered, or not in your lines anymore (left out). */
export interface FixNow extends FixItem {
  done: boolean;
}

/** How many of them today, and how many done: the ones you skipped don't count. */
export function fixItems(fixes: readonly FixNow[] | null | undefined, cap = Infinity): Items {
  const on = (fixes ?? []).filter((f) => !f.skipped);
  const done = on.filter((f) => f.done).length;
  const total = Math.max(done, Math.min(cap, on.length));
  return { done, total };
}

/** The next one to answer: after `at` (its id), going round to the ones before it. */
export function nextFix<F extends FixNow>(fixes: readonly F[], at?: string): F | undefined {
  const i = at === undefined ? -1 : fixes.findIndex((f) => fixId(f) === at);
  return [...fixes.slice(i + 1), ...fixes.slice(0, Math.max(0, i))].find((f) => !f.done && !f.skipped);
}

/** Skipped: out of today, and not picked again for a week. (Skips that ran out are dropped.) */
export function skipFix(day: FixDay, id: string, now = Date.now()): FixDay {
  const later = Object.fromEntries(Object.entries(day.later ?? {}).filter(([, t]) => t > now));
  return { ...day, items: day.items.map((f) => (fixId(f) === id ? { ...f, skipped: true } : f)), later: { ...later, [id]: now + SKIP_DAYS * 86_400_000 } };
}
