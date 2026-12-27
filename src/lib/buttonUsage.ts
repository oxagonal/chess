/**
 * Which buttons you press, and which you're shown but never press (Settings → Data → What you use): counted on
 * each device as you use the app, kept a day at a time for the last 60 days. A button is known by the page it's
 * on and its words, with numbers folded to # ("Review 7" and "Review 12" are one button) and anything after
 * "vs " or "against " cut (an opponent's name). A button whose words hold a name says what to count it as instead
 * (`data-count="Edit a player"`). Only page names, button words and counts: nothing else goes in.
 *
 * Shown: the visits to a page on which the button was really on screen, however late it appeared. Names are folded
 * again when read (`foldWords`), so counts kept under a button's older names add up without rewriting them.
 */

export const BUTTON_DAYS = 60;
const DAY = 86_400_000;

/**
 * One button's counts: [visits shown, presses], then how many of those were on a phone's layout [shown, presses] and on
 * a computer's [shown, presses], and since December 27, 2026 the visits themselves, [on screen, pressed at least once]
 * on a phone and [on screen, pressed at least once] on a computer. Presses against visits read as "142 of 9": only
 * visits go against visits now. Zeros at the end are left off; an older version adds to the first ones and leaves the
 * rest alone, so the totals always hold.
 */
export type Count = number[];
/** One day's counts: a button (`page|words`) → its counts. */
export type DayCounts = Record<string, Count>;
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
  solve: 'Win back',
  plan: 'Plan',
  settings: 'Settings',
  endgames: 'Endgames',
  positional: 'Positional',
  'positional/…': 'Positional: play your game out',
  outofbook: 'Out of book',
  fix: 'Openings to fix',
  'model/…': 'Model game',
  explorer: 'Explorer',
};
export const pageLabel = (page: string) => PAGE_NAMES[page] ?? page.replace(/[^a-z0-9/…-]/gi, '').slice(0, 30);

/** Signs around a button's words that aren't part of its name: arrows, ticks, crosses, triangles, icons. */
const SIGNS = '\\s·•|×\\u2039\\u203a\\u2190-\\u21ff\\u2300-\\u23ff\\u2500-\\u27bf\\u2b00-\\u2bff\\ufe0f\\u{1f300}-\\u{1faff}';
const EDGES = new RegExp(`^[${SIGNS}]+|[${SIGNS}]+$`, 'gu');
const LETTER = /\p{L}/u;

/** A move with its numbers folded: "e#", "Nf#", "Rxd#", "O-O", "e#=Q+". */
const MOVE = /^(?:[KQRBN\u2654-\u265f]?[a-h]?#?x?[a-h]#(?:=[QRBN\u2654-\u265f])?|O-O(?:-O)?)[^\p{L}]*$/u;
/** Whether a button's words are only moves ("c#", "# Nf#", "+#.# e# e#"): a move on the page, not a button of the app. */
export function onlyMoves(words: string): boolean {
  // ("# in #": how often it's reached, beside a line on Home.)
  const parts = words.replace(/# in #/g, '#').replace(/#(?:\.+|…)/g, '# ').split(/\s+/).filter(Boolean);
  // (Cut at 40 characters: the last part may be half a move.)
  if (parts.length > 1 && words.endsWith('…')) parts.pop();
  return parts.some((p) => MOVE.test(p)) && parts.every((p) => MOVE.test(p) || !LETTER.test(p) || /^[+−-]?M#$/.test(p));
}

/** One button, several names: what it's called on a phone, with its count, once you've answered… → the one it's counted under. */
const SAME: [RegExp, string][] = [
  [/^Next gap\b.*$/, 'Next gap'],
  [/^\+? ?Add line(?::.*)?$/, 'Add line'],
  [/^Take back this move and what follows.*$/, 'Take back'],
  [/^Check your line\b.*$/, 'Check my line'],
];
/** Pages with a player's name on some buttons (the explorer's Players), kept from before those were left out. */
const PLAYER_PAGES = /^(?:repertoire\/…|explorer)$/;

/** A button's counted name, the same for each of its variants; '' to leave it out (it's a move). */
export function foldWords(words: string, page = ''): string {
  if (!LETTER.test(words)) return words;
  if (onlyMoves(words)) return '';
  let t = words.replace(EDGES, '');
  // How many are left isn't its name: "Show more (# left)", "Next gap → # left".
  t = t.replace(/[\s,·(→-]+#k? left\)?$/, '') || t;
  for (const [re, name] of SAME) if (re.test(t)) return name;
  if (t === 'Check' && page === 'puzzles') return 'Check my line';
  if (t.startsWith('Play ') && onlyMoves(t.slice(5))) return 'Play a move';
  if (PLAYER_PAGES.test(page)) t = t.replace(/^(Edit(?=.*…$)|Remove|find) (?!this |the |a |from |vs ).+$/, '$1 …');
  return t;
}

/** A button's words, as counted: numbers as #, an opponent's name cut, at most 40 characters; '' to leave it out. */
export function buttonWords(text: string, page = ''): string {
  const raw = text.replace(/\s+/g, ' ').trim();
  let t = raw.replace(/\b(vs|versus|against(?! (?:Stockfish|the|your|a|an|it)\b))\b\.? .*$/i, '$1 …');
  t = t.replace(/[0-9]+([.,:][0-9]+)*/g, '#');
  // (A button that's only a sign, like ‹ or ⋯, is known by it; numbers alone, like a clock, are left out.)
  if (!LETTER.test(t)) return /^[^0-9#]{1,3}$/.test(raw) ? raw : '';
  t = foldWords(t, page);
  return t.length > 40 ? `${t.slice(0, 39)}…` : t;
}

/** The keys worth counting, by the name they're counted under: the ones that do what a button does (← → step, x flips,
 *  a adds the line, g goes to the next gap, h shows the move, s the solution). */
const KEYS: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Home: 'Home',
  End: 'End',
  Backspace: 'Backspace',
  Enter: 'Enter',
  x: 'x',
  a: 'a',
  g: 'g',
  h: 'h',
  s: 's',
};
/** What a key is counted as ("Key Home"), or undefined for any other key: those are never looked at further. */
export function keyWords(key: string): string | undefined {
  const k = key.length === 1 ? key.toLowerCase() : key;
  return Object.hasOwn(KEYS, k) ? `Key ${KEYS[k]}` : undefined;
}

export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function addTo(cur: Count, add: Count) {
  add.forEach((n, i) => {
    if (!n) return;
    while (cur.length <= i) cur.push(0);
    cur[i] += n;
  });
}

/** Adds to a device's counts (in place), and drops days older than BUTTON_DAYS. */
export function addCounts(into: ButtonCounts, day: string, add: DayCounts, now: number): ButtonCounts {
  const today = (into[day] ??= {});
  for (const [k, counts] of Object.entries(add)) addTo((today[k] ??= [0, 0]), counts);
  const oldest = dayKey(now - BUTTON_DAYS * DAY);
  for (const d of Object.keys(into)) if (d < oldest) delete into[d];
  return into;
}

export interface ButtonRow {
  page: string;
  words: string;
  /** Visits to the page on which it was on screen (missing some from before late buttons were counted). */
  seen: number;
  /** Presses. */
  pressed: number;
  /** Visits on which it was pressed, of those on which it was on screen (since both were counted): [pressed, on screen]. */
  phone?: [number, number];
  computer?: [number, number];
}

/** Every device's counts for the last `days` days, added up under each button's one name, the most pressed first. */
export function buttonRows(devices: readonly ButtonCounts[], now: number, days = 30): ButtonRow[] {
  const oldest = dayKey(now - days * DAY);
  const sum = new Map<string, Count>();
  for (const dev of devices)
    for (const [day, counts] of Object.entries(dev)) {
      if (day < oldest) continue;
      for (const [k, count] of Object.entries(counts)) {
        const i = k.indexOf('|');
        const page = k.slice(0, i);
        const words = foldWords(k.slice(i + 1), page);
        if (!words) continue;
        const key = `${page}|${words}`;
        let cur = sum.get(key);
        if (!cur) sum.set(key, (cur = [0, 0]));
        addTo(cur, count);
      }
    }
  return [...sum.entries()]
    .map(([k, [seen, pressed, , , , , phoneOn = 0, phoneUsed = 0, computerOn = 0, computerUsed = 0]]) => {
      const i = k.indexOf('|');
      const row: ButtonRow = { page: k.slice(0, i), words: k.slice(i + 1), seen, pressed };
      if (phoneOn) row.phone = [phoneUsed, phoneOn];
      if (computerOn) row.computer = [computerUsed, computerOn];
      return row;
    })
    .sort((a, b) => b.pressed - a.pressed || b.seen - a.seen);
}

/** How many of the visits that had it used it: ", on 5 of the 8 visits it was on screen (phone 3 of 5, computer 2 of 3)"; '' before that was counted. */
export function rowVisits(r: ButtonRow): string {
  const both = [r.phone, r.computer].filter((c) => !!c);
  if (!both.length) return '';
  const [used, on] = both.reduce(([a, b], c) => [a + c![0], b + c![1]], [0, 0]);
  const part = (name: string, c?: [number, number]) => (c ? [`${name} ${c[0]} of ${c[1]}`] : []);
  return `, on ${used} of the ${on} visit${on === 1 ? '' : 's'} it was on screen (${[...part('phone', r.phone), ...part('computer', r.computer)].join(', ')})`;
}

/** What the numbers mean, in one line (at the top of the copied text). */
export const SHOWN_MEANS =
  'A visit is one time you came to a page, however often you pressed the button there. Visits are counted against visits since December 27, 2026; presses go back further.';

/** On screen in at least this many visits and never pressed: worth a look. */
export const NEVER_MIN_SEEN = 10;

const times = (n: number) => `${n.toLocaleString('en-US')} time${n === 1 ? '' : 's'}`;

/** The buttons on screen often and never pressed, the most often first. */
export const neverPressed = (rows: readonly ButtonRow[]) => rows.filter((r) => r.pressed === 0 && r.seen >= NEVER_MIN_SEEN).sort((a, b) => b.seen - a.seen);

/** The text for Copy: the most pressed, then the ones on screen often and never pressed, a line a page. */
export function buttonText(rows: readonly ButtonRow[], since: number | undefined, top = 40): string {
  const pressed = rows.filter((r) => r.pressed > 0).slice(0, top);
  const never = new Map<string, string[]>();
  for (const r of neverPressed(rows)) never.set(r.page, [...(never.get(r.page) ?? []), `${r.words} (${r.seen})`]);
  return [
    `Buttons${since ? ` (counted since ${dayKey(since)})` : ''}`,
    SHOWN_MEANS,
    'Most pressed:',
    ...(pressed.length ? pressed.map((r) => `  ${pageLabel(r.page)}: ${r.words} · ${times(r.pressed)}${rowVisits(r)}`) : ['  (none yet)']),
    `Never pressed, with the visits each was on screen (${NEVER_MIN_SEEN} or more):`,
    ...(never.size ? [...never].map(([page, words]) => `  ${pageLabel(page)}: ${words.join(', ')}`) : ['  (none yet)']),
  ].join('\n');
}
