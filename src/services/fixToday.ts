/**
 * Today's openings to fix (lib/fixToday), kept in the database: picked once a day from the last coverage runs, the
 * same on every device, and read with which of them you've answered since.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { getSettings } from '../db/settings';
import { COLORS, loadScope } from '../db/scopes';
import { liveCoverage, notYet } from '../db/live';
import { useNow } from '../hooks';
import { likeliestAcross } from '../lib/byColor';
import { dayName, fixId, pickFixes, skipFix, type FixDay, type FixItem, type FixNow } from '../lib/fixToday';
import { scopeGaps } from '../pages/Coverage';

const FIX_KEY = 'fixToday';

const readDay = async (): Promise<FixDay | undefined> => (await db.kv.get(FIX_KEY))?.value as FixDay | undefined;

/** Which of these positions you have a move for (any chapter of that color), and which your lines still get to. */
async function standing(items: readonly FixItem[]): Promise<{ done: boolean; there: boolean }[]> {
  if (!items.length) return [];
  const color = new Map((await db.repertoires.toArray()).map((r) => [r.id, r.color]));
  return Promise.all(
    items.map(async (f) => {
      const mine = async (key: string, san?: string) => (await db.moves.where('fromKey').equals(key).toArray()).some((m) => m.mine && color.get(m.repId) === f.color && (san === undefined || m.san === san));
      // (With no move of yours on the way there, any chapter of that color will do.)
      const [done, there] = await Promise.all([mine(f.key), f.after ? mine(f.after.fromKey, f.after.san) : [...color.values()].includes(f.color)]);
      return { done, there };
    }),
  );
}

const isOpen = async (f: FixItem) => {
  const [s] = await standing([f]);
  return s.there && !s.done;
};

/** Picked; none to pick; or not known yet: a color's openings haven't been looked through on this device. */
type Picked = 'picked' | 'none' | 'waiting';
let picking: Promise<Picked> | undefined;
/**
 * Picks the day's holes, unless they are (or there's nothing to pick from yet: no run, no hole). Both colors' last
 * runs, up to date or not: a hole you've answered since is left out, and the likeliest are the same ones.
 */
export function pickToday(): Promise<Picked> {
  picking ??= (async () => {
    const now = Date.now();
    const kept = await readDay();
    if (kept?.day === dayName(now)) return 'picked';
    const { fixesPerDay: n } = await getSettings();
    if (!n) return 'none';
    const parts = [];
    for (const color of COLORS) {
      const scope = await loadScope(color);
      if (!scope?.chapterIds.length) continue;
      const run = await db.coverage.get(color);
      if (!run) {
        // (Its first run is still to come: the day's holes are both colors'. A color with no moves yet has none.)
        if (await db.moves.where('repId').anyOf(scope.chapterIds).count()) return 'waiting';
        continue;
      }
      parts.push({ color, items: scopeGaps(run) });
    }
    const later = Object.fromEntries(Object.entries(kept?.later ?? {}).filter(([, t]) => t > now));
    const { items, more } = await pickFixes(likeliestAcross(parts), n, isOpen, later, now);
    if (!items.length) return 'none';
    await db.kv.put({ key: FIX_KEY, value: { day: dayName(now), items, more, later } satisfies FixDay });
    return 'picked';
  })().finally(() => (picking = undefined));
  return picking;
}

/**
 * Today's holes and how many more wait: undefined while they're read, null when there are none for today. `pick`: on a
 * page that shows them, which picks the day's (undefined until it has tried); elsewhere they're only read. `waiting`: they
 * can't be picked before your openings have been looked through (the first time on a device), and come by themselves then.
 */
export function useFixes(pick = false): { items: FixNow[]; more: number; waiting?: boolean } | null | undefined {
  const today = dayName(useNow(60_000));
  const now = useLiveQuery(async () => {
    const day = await readDay();
    if (day?.day !== today) return { today, fixes: null };
    const at = await standing(day.items);
    const items = day.items.map((f, i) => ({ ...f, done: at[i].done, there: at[i].there })).filter((f) => f.there);
    return { today, fixes: { items: items.map(({ there: _, ...f }) => f), more: day.more } };
  }, [today]);
  // (A run that came in since may have found some.)
  const runs = (pick ? liveCoverage : notYet).use();
  const none = now?.today === today && !now.fixes;
  const [tried, setTried] = useState<{ day: string; got: Picked }>();
  useEffect(() => {
    if (!pick || !none || !runs) return;
    let live = true;
    // (Picked: they come with the read above, a moment later.)
    void pickToday()
      .catch(() => 'none' as const)
      .then((got) => live && got !== 'picked' && setTried({ day: today, got }));
    return () => {
      live = false;
    };
  }, [pick, none, runs, today]);
  if (!now || now.today !== today) return undefined;
  if (pick && none) return tried?.day !== today ? undefined : tried.got === 'waiting' ? { items: [], more: 0, waiting: true } : null;
  return now.fixes;
}

/** Whether a hole has your answer now (asked as you go on from it). */
export async function isFixed(f: FixItem): Promise<boolean> {
  return (await standing([f]))[0].done;
}

/** Leave a hole for another day (a week, at least). */
export async function skipToday(f: FixItem): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const day = await readDay();
    if (day) await db.kv.put({ key: FIX_KEY, value: skipFix(day, fixId(f)) });
  });
}
