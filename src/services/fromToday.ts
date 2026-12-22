/**
 * Where a link out of Home's Today went (its rows, its big button, the end of a part): a page that is one of the
 * day's exercises only when it's reached from there (a game's review: the game review is also a studio of its
 * own) asks here. Kept for the browser session and the day, on this device only: a convenience, nothing synced.
 */
const KEY = 'tabiya:fromToday';

const pathOf = (to: string) => to.replace(/^#?\/?/, '').split('?')[0];
const dayOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** A link out of Today to `to` (an address, "#/games/…") is being followed. */
export function noteFromToday(to: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path: pathOf(to), at: Date.now() }));
  } catch {
    /* storage unavailable: the page just isn't known as Today's */
  }
}

/** Whether the page at `to` was last reached from Today, today. */
export function openedFromToday(to: string, now = Date.now()): boolean {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { path: string; at: number } | null;
    return !!kept && kept.path === pathOf(to) && dayOf(kept.at) === dayOf(now);
  } catch {
    return false;
  }
}
