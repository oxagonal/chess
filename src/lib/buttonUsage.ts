/**
 * Which buttons you press, and which you're shown but never press (Settings → Data → What you use): counted on
 * each device as you use the app, kept a day at a time for the last 60 days. A button is known by the page it's
 * on and its words, with numbers folded to # ("Review 7" and "Review 12" are one button) and anything after
 * "vs " cut (an opponent's name). Only page names, button words and counts: nothing else goes in.
 */

export const BUTTON_DAYS = 60;
const DAY = 86_400_000;

/** One day's counts: a button (`page|words`) → [times shown, times pressed]. */
export type DayCounts = Record<string, [number, number]>;
/** A device's counts, by day (`YYYY-MM-DD`, local). */
export type ButtonCounts = Record<string, DayCounts>;

/** The page a hash address is: its first part, with what's under it as `/…` (a game's review, a chapter in the builder). */
export function pageOf(hash: string): string {
  const path = hash.replace(/^#\/?/, '').split('?')[0];
  const [first, second] = path.split('/');
  const name = first || 'home';
  return second ? `${name}/…` : name;
}

/** What the page is called in the summary. */
const PAGE_NAMES: Record<string, string> = {
  home: 'Home',
  study: 'Study',
  repertoire: 'Openings',
  'repertoire/…': 'Builder',
  train: 'Opening training',
  puzzles: 'Tactics',
  mistakes: 'Your mistakes',
  games: 'Games',
  'games/…': 'Game review',
  winback: 'Win back',
  'winback/…': 'Win back: a game',
  plan: 'Plan',
  settings: 'Settings',
  endgames: 'Endgames',
  positional: 'Positional',
  'positional/…': 'Positional: play your game out',
  outofbook: 'Out of book',
  'model/…': 'Model game',
  explorer: 'Explorer',
};
export const pageLabel = (page: string) => PAGE_NAMES[page] ?? page.replace(/[^a-z0-9/…-]/gi, '').slice(0, 30);

/** A button's words, as counted: numbers as #, an opponent's name cut, at most 40 characters; '' to leave it out. */
export function buttonWords(text: string): string {
  const raw = text.replace(/\s+/g, ' ').trim();
  let t = raw.replace(/\bvs\.? .*$/i, 'vs …');
  t = t.replace(/[0-9]+([.,:][0-9]+)*/g, '#');
  t = t.replace(/^[\s→←›‹▾▸✓✕×·•|]+|[\s→←›‹▾▸·•|]+$/g, '');
  // (A button that's only a sign, like ‹ or ⋯, is known by it; numbers alone, like a clock, are left out.)
  if (!/[a-z]/i.test(t)) return /^[^0-9#]{1,3}$/.test(raw) ? raw : '';
  return t.length > 40 ? `${t.slice(0, 39)}…` : t;
}

export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Adds to a device's counts (in place), and drops days older than BUTTON_DAYS. */
export function addCounts(into: ButtonCounts, day: string, add: DayCounts, now: number): ButtonCounts {
  const today = (into[day] ??= {});
  for (const [k, [seen, pressed]] of Object.entries(add)) {
    const cur = (today[k] ??= [0, 0]);
    cur[0] += seen;
    cur[1] += pressed;
  }
  const oldest = dayKey(now - BUTTON_DAYS * DAY);
  for (const d of Object.keys(into)) if (d < oldest) delete into[d];
  return into;
}

export interface ButtonRow {
  page: string;
  words: string;
  seen: number;
  pressed: number;
}

/** Every device's counts for the last `days` days, added up, the most pressed first. */
export function buttonRows(devices: readonly ButtonCounts[], now: number, days = 30): ButtonRow[] {
  const oldest = dayKey(now - days * DAY);
  const sum = new Map<string, [number, number]>();
  for (const dev of devices)
    for (const [day, counts] of Object.entries(dev)) {
      if (day < oldest) continue;
      for (const [k, [seen, pressed]] of Object.entries(counts)) {
        const cur = sum.get(k) ?? [0, 0];
        sum.set(k, [cur[0] + seen, cur[1] + pressed]);
      }
    }
  return [...sum.entries()]
    .map(([k, [seen, pressed]]) => {
      const i = k.indexOf('|');
      return { page: k.slice(0, i), words: k.slice(i + 1), seen, pressed };
    })
    .sort((a, b) => b.pressed - a.pressed || b.seen - a.seen);
}

/** Shown at least this often and never pressed: worth a look. */
export const NEVER_MIN_SEEN = 10;

/** The text for Copy: the most pressed, then the ones shown often and never pressed. */
export function buttonText(rows: readonly ButtonRow[], since: number | undefined, top = 40): string {
  const pressed = rows.filter((r) => r.pressed > 0).slice(0, top);
  const never = rows.filter((r) => r.pressed === 0 && r.seen >= NEVER_MIN_SEEN).sort((a, b) => b.seen - a.seen).slice(0, top);
  const line = (r: ButtonRow) => `  ${pageLabel(r.page)}: ${r.words} · pressed ${r.pressed} of ${r.seen} shown`;
  return [
    `Buttons${since ? ` (counted since ${dayKey(since)})` : ''}`,
    'Most pressed:',
    ...(pressed.length ? pressed.map(line) : ['  (none yet)']),
    `Shown ${NEVER_MIN_SEEN}+ times, never pressed:`,
    ...(never.length ? never.map(line) : ['  (none yet)']),
  ].join('\n');
}
