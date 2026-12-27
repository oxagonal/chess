/**
 * Your games count as reviews (lib/gameCredit): as the app opens and whenever games come in, the prep moves you
 * played right in them are graded. A few milliseconds at a time, behind everything else. How far it got is kept on this
 * device; going over the same games again changes nothing (a move graded at a game's time isn't graded by it twice).
 */
import { liveQuery } from 'dexie';
import { db } from '../db/db';
import { getSettings } from '../db/settings';
import { spacingFor } from '../db/spacing';
import { creditFor, yourMoves } from '../lib/gameCredit';
import { State } from '../lib/srs';
import type { StoredGame } from '../lib/types';
import { upToDate } from './cloudSync';

const KEY = 'tabiya:gameCredit';
/** Games can come in late (Chess.com's list can be hours behind): this far back is looked at again. */
const LATE_MS = 3 * 86_400_000;
/** The first time: games up to this old. */
const FIRST_MS = 180 * 86_400_000;
const BATCH = 40;
const SLICE_MS = 12;
/** After games come in, wait for the rest of them. */
const SETTLE_MS = 2500;

const readMark = () => {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
};
const keepMark = (at: number) => {
  try {
    localStorage.setItem(KEY, String(at));
  } catch {
    /* looked at again next time */
  }
};

/** Grade the prep moves you played right in games since the last time. How many answers it counted. */
export async function creditGames(now = Date.now()): Promise<number> {
  const s = await getSettings();
  if (!s.gamesAsReviews) return 0;
  const known = (await db.cards.toArray()).filter((c) => c.state === State.Review);
  const mark = readMark();
  // After the games done before, or (the first time) from the oldest last answer of a move in reviews.
  let after = mark ? mark - LATE_MS : known.reduce((t, c) => Math.max(now - FIRST_MS, Math.min(t, c.lastReview ?? c.createdAt)), now);
  const mine = new Set(known.map((c) => c.id));
  // First only read and replay the games, then write once at the end: every write has the page count again.
  const played: { game: Pick<StoredGame, 'id' | 'sans' | 'playedAt' | 'userColor' | 'timeClass'>; ids: string[] }[] = [];
  let since = performance.now();
  while (mine.size) {
    const games: StoredGame[] = await db.games.where('playedAt').above(after).limit(BATCH).toArray();
    if (!games.length) break;
    // (Several games at the very same time, cut by the batch: the rest of them too, or they'd be skipped.)
    const last = games[games.length - 1].playedAt;
    if (games.length === BATCH) {
      const have = new Set(games.map((g) => g.id));
      for (const g of await db.games.where('playedAt').equals(last).toArray()) if (!have.has(g.id)) games.push(g);
    }
    for (const { id, sans, playedAt, userColor, timeClass } of games) {
      const game = { id, sans, playedAt, userColor, timeClass };
      const ids = yourMoves(game).filter((x) => mine.has(x));
      if (ids.length) played.push({ game, ids });
      if (performance.now() - since > SLICE_MS) {
        await new Promise((r) => setTimeout(r, 0));
        since = performance.now();
      }
    }
    after = last;
    if (games.length < BATCH) break;
  }
  const spacing = await spacingFor(s);
  const counted = played.length
    ? await db.transaction('rw', [db.cards, db.reviewLog], async () => {
        // (The cards read again: a review going on meanwhile counts.)
        const cards = new Map((await db.cards.bulkGet([...new Set(played.flatMap((p) => p.ids))])).flatMap((c) => (c ? [[c.id, c] as const] : [])));
        const done = creditFor(played, cards, spacing, now);
        if (!done.cards.length) return 0;
        const times = done.logs.map((l) => l.reviewedAt);
        const from = times.reduce((a, b) => Math.min(a, b)), to = times.reduce((a, b) => Math.max(a, b));
        const had = new Set((await db.reviewLog.where('reviewedAt').between(from, to, true, true).toArray()).map((l) => `${l.cardId}|${l.reviewedAt}`));
        await db.cards.bulkPut(done.cards);
        await db.reviewLog.bulkAdd(done.logs.filter((l) => !had.has(`${l.cardId}|${l.reviewedAt}`)));
        return done.logs.length;
      })
    : 0;
  if (after > readMark() && after <= now) keepMark(after);
  return counted;
}

let running: Promise<unknown> | undefined;
let again = false;
/** One at a time; and never on data that's behind your other devices' (a review there would be written over). */
function run() {
  if (running) {
    again = true;
    return;
  }
  running = (async () => {
    do {
      again = false;
      if (!(await upToDate())) return;
      await creditGames();
    } while (again);
  })()
    .catch(() => {})
    .finally(() => (running = undefined));
}

let started = false;
/** Start once, after the first sync: now, and each time games come in or the setting is turned on. */
export function startGameCredit() {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let had: string | undefined;
  liveQuery(async () => `${await db.games.count()}|${(await getSettings()).gamesAsReviews}`).subscribe({
    next: (sig) => {
      if (sig === had) return;
      had = sig;
      clearTimeout(timer);
      timer = setTimeout(run, SETTLE_MS);
    },
    error: () => {},
  });
}
