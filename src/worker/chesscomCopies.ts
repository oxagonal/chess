/**
 * Following a Chess.com player's games through the copies Chess.com hands out.
 *
 * Chess.com's public answers are copies: each is made when someone first asks for it, then handed to everyone, unchanged,
 * for 30 minutes (measured every minute on Dec 28, 2026, on five players in the middle of a session: a new copy was up to
 * date when it was made, then up to 15 games behind). Asking more often gets the same copy. But there are three with your
 * games in them, each with its own 30 minutes: the month's list, the month's PGN download, and your ratings page, which
 * counts wins, losses and draws. Asked together they're all new together and then all old together; asked in turn, one is
 * new every 10 minutes. So that's what this does, with fewer requests than asking every minute.
 *
 * Tried on 4,000 made-up sessions (3 losses in a row or 10 games): the time from the stop to seeing it is 6 minutes
 * typically and 10 at most nearly always, where asking for the list and the PGN together took 15 and up to 30. Asking
 * sooner when you're one loss from a stop doesn't help: it only uses a copy up early.
 */
import { copyTaken } from '../lib/chesscomPgn';
import type { SessionGame } from '../lib/stopRule';
import { LOOK_BACK, UA, readMonths, type Fetcher } from './stop';

/** How long Chess.com hands out a copy before it makes a new one. */
export const COPY_LIFE_MS = 30 * 60_000;
/** The three copies are read this far apart. */
export const SPREAD_MS = COPY_LIFE_MS / 3;
/** A copy is asked for this long after it should have run out, so the answer is a new one. */
const SLACK_MS = 10_000;
/** After a failed request, the next one (for another copy) waits this long. */
const RETRY_MS = 60_000;

type Copy = 'list' | 'pgn' | 'stats';
const COPIES: Copy[] = ['list', 'pgn', 'stats'];

/** A speed's wins, losses and draws on the ratings page, with when its last game ended and the rating after it. */
interface Tally {
  win: number;
  loss: number;
  draw: number;
  last: number;
  rating?: number;
}
export interface Stats {
  at: number;
  speeds: Record<string, Tally>;
}

/** What's known of a player's games so far (kept by the watcher between looks). */
export interface ChesscomKnown {
  user: string;
  /** Games read from the list or the PGN, the last LOOK_BACK of them. */
  games: SessionGame[];
  /** When the copy last read of each was made. */
  taken: Partial<Record<Copy, number>>;
  /** The latest ratings page, and one from before the games were last read: the games between them are the ones missing. */
  stats?: Stats;
  before?: Stats;
  /** The last request failed: when each last did, and when to ask again. */
  tried?: Partial<Record<Copy, number>>;
  again?: number;
}

const newest = (k: ChesscomKnown) => Math.max(-Infinity, ...Object.values(k.taken));
const readyAt = (k: ChesscomKnown, c: Copy) => (k.taken[c] === undefined ? 0 : k.taken[c] + COPY_LIFE_MS + SLACK_MS);

/** When there's something new to ask for: the last copy read is SPREAD_MS old, and one of the three has run out. */
export const nextLook = (k: ChesscomKnown): number => Math.max(k.again ?? 0, newest(k) + SPREAD_MS, Math.min(...COPIES.map((c) => readyAt(k, c))));

/** Read what's due (usually nothing, or one copy). */
export async function lookAtChesscom(was: ChesscomKnown | undefined, user: string, now: number, fetcher: Fetcher): Promise<ChesscomKnown> {
  const name = user.trim().toLowerCase();
  let k: ChesscomKnown = was?.user === name ? was : { user: name, games: [], taken: {} };
  // (More than one only when the first turns out to be a copy someone else asked for a while ago.)
  while (nextLook(k) <= now) {
    const since = (c: Copy) => Math.max(k.taken[c] ?? 0, k.tried?.[c] ?? 0);
    const copy = COPIES.filter((c) => readyAt(k, c) <= now).sort((a, b) => since(a) - since(b))[0];
    try {
      k = { ...(await read(k, copy, now, fetcher)), again: undefined, tried: undefined };
    } catch {
      return { ...k, again: now + RETRY_MS, tried: { ...k.tried, [copy]: now } };
    }
  }
  return k;
}

async function read(k: ChesscomKnown, copy: Copy, now: number, fetcher: Fetcher): Promise<ChesscomKnown> {
  if (copy === 'stats') {
    const stats = await readStats(k.user, now, fetcher);
    // The games since `before` are worked out from both pages, so it only moves up to a page the games read since cover.
    const full = Math.max(k.taken.list ?? 0, k.taken.pgn ?? 0);
    return { ...k, taken: { ...k.taken, stats: stats.at }, stats, before: k.stats && k.stats.at <= full ? k.stats : (k.before ?? k.stats) };
  }
  const got = await readMonths(copy, k.user, now, fetcher);
  const byEnd = new Map(k.games.filter((g) => now - g.at <= LOOK_BACK).map((g) => [g.at, g]));
  // (The PGN doesn't say whether a game was rated: what the list said stays.)
  for (const g of got.games) byEnd.set(g.at, { ...byEnd.get(g.at), ...g });
  return { ...k, games: [...byEnd.values()], taken: { ...k.taken, [copy]: got.taken } };
}

/** The ratings page: each live speed's tally. */
async function readStats(user: string, now: number, fetcher: Fetcher): Promise<Stats> {
  const res = await fetcher(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/stats`, { headers: { 'User-Agent': UA } });
  if (!res.ok && res.status !== 404) throw new Error(`Chess.com ${res.status}`);
  const speeds: Record<string, Tally> = {};
  if (res.ok) {
    const page = (await res.json()) as Record<string, { last?: { date?: number; rating?: number }; record?: { win?: number; loss?: number; draw?: number } } | undefined>;
    for (const speed of ['bullet', 'blitz', 'rapid']) {
      const s = page[`chess_${speed}`];
      if (s?.record && s.last?.date) speeds[speed] = { win: s.record.win ?? 0, loss: s.record.loss ?? 0, draw: s.record.draw ?? 0, last: s.last.date * 1000, rating: s.last.rating };
    }
  }
  return { at: copyTaken(res.headers, now), speeds };
}

/**
 * The scores of games whose order isn't known (oldest first), the losses kept as far apart as they can be: a rule that
 * says stop to this one says stop whatever the order was. `streak`: the losses in a row just before them.
 */
export function kindestOrder(streak: number, wins: number, draws: number, losses: number): number[] {
  const others = [...Array<number>(wins).fill(1), ...Array<number>(draws).fill(0.5)];
  let run = 1;
  while (Math.max(0, run - streak) + others.length * run < losses) run++;
  const out: number[] = [];
  let left = losses;
  const lose = (n: number) => {
    for (; n > 0 && left > 0; n--, left--) out.push(0);
  };
  lose(run - streak);
  for (const o of others) {
    out.push(o);
    lose(run);
  }
  return out;
}

/**
 * Every game known of: the ones read, and the ones the ratings page counts that no list has yet. Those have a result but
 * not their order (`sure`: it doesn't matter, they're all losses or none is) nor whether one was lost on time. (Checked on
 * four players over half an hour: the page's wins, losses and draws were exactly the 61 games they played.)
 */
export function knownGames(k: ChesscomKnown, now: number): { games: SessionGame[]; sure: boolean } {
  const { games, stats, before } = k;
  // (Games from longer ago than LOOK_BACK aren't kept, so a page that old can't be counted from.)
  if (!stats || !before || now - before.at > LOOK_BACK) return { games, sure: true };
  const full = Math.max(k.taken.list ?? 0, k.taken.pgn ?? 0);
  const slots: SessionGame[] = [];
  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const [speed, b] of Object.entries(stats.speeds)) {
    const a = before.speeds[speed] ?? { win: 0, loss: 0, draw: 0, last: 0 };
    // (Unrated games aren't in the tally.)
    const read = games.filter((g) => g.speed === speed && g.rated !== false && g.at > a.last + 2000 && g.at <= b.last + 2000);
    const w = b.win - a.win - read.filter((g) => g.score === 1).length;
    const l = b.loss - a.loss - read.filter((g) => g.score === 0).length;
    const d = b.draw - a.draw - read.filter((g) => g.score === 0.5).length;
    const n = w + l + d;
    // Doesn't add up (a game taken back, an unrated one not known to be): nothing is made of it.
    if (n <= 0 || w < 0 || l < 0 || d < 0) continue;
    // Only the last one's end is known; the others are spread out since the games were last read.
    const from = Math.min(Math.max(full, ...read.map((g) => g.at)), b.last - n * 60_000);
    for (let i = 1; i <= n; i++) slots.push({ at: Math.round(from + ((b.last - from) * i) / n), score: 0, lostOnTime: false, speed, site: 'chesscom', rating: i === n ? b.rating : undefined });
    wins += w;
    draws += d;
    losses += l;
  }
  if (!slots.length) return { games, sure: true };
  const latest = [...games].sort((x, y) => y.at - x.at);
  const streak = latest.findIndex((g) => g.score !== 0);
  const scores = kindestOrder(streak < 0 ? latest.length : streak, wins, draws, losses);
  slots.sort((x, y) => x.at - y.at).forEach((g, i) => (g.score = scores[i]));
  return { games: [...games, ...slots], sure: !losses || !(wins + draws) };
}

/** When the newest copy read was made (undefined: none read yet). */
export const seenAt = (k: ChesscomKnown): number | undefined => (Object.keys(k.taken).length ? newest(k) : undefined);
