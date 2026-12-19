/**
 * A scouted player's downloaded games, held in memory for their games list (the explorer's List view
 * and their Games page; the explorer's moves come from their position index, services/playerIndex).
 * A player can have 150,000 games: a live query that read all of them again after every batch a
 * download saved held two full copies at once (half a gigabyte each) and crashed phones.
 * Here they're read once, a page at a time, and kept with only what those need: the first moves (the
 * same move's text shared between games), the result, who and when, where it was played. A download
 * hands over what it saves; a cheap count catches anything else (another tab, a restore).
 */
import { liveQuery } from 'dexie';
import { db } from '../db/db';
import { EXPLORER_PLIES } from '../lib/mygames';
import type { PlayerGame, StoredGame } from '../lib/types';
import { indexGamesGone, indexSavedGames } from './playerIndex';

/** A game as held here: a StoredGame without the opening's name, the termination or anything heavy. */
export type ScoutGame = StoredGame & { playerId: string };

export interface HeldGames {
  /** Once all of them are read. */
  games?: readonly ScoutGame[];
  /** While they're read. */
  loading?: { done: number; total: number };
}

/** Games read at a time. */
const PAGE = 5000;
/**
 * Online games keep this many moves: the explorers read EXPLORER_PLIES, the games list shows a couple
 * past where the game left the position (and opens the game on its site). Over-the-board ones keep
 * what's stored, as the list opens them on Lichess's board from their moves.
 */
const ONLINE_PLIES = EXPLORER_PLIES + 2;
/** Players whose games stay held once nothing shows them, so switching tabs or pages doesn't read them again. */
const KEEP_UNWATCHED = 1;
/** After a count that doesn't match, how long to wait for the download to hand its games over. */
const RECHECK_MS = 1500;

const NOTHING: HeldGames = {};
const RESULTS: Record<string, StoredGame['result']> = { '1-0': '1-0', '0-1': '0-1', '1/2-1/2': '1/2-1/2', '*': '*' };

class Held {
  state: HeldGames = NOTHING;
  lastUsed = 0;
  private games: ScoutGame[] = [];
  private ids = new Set<string>();
  /** Each string once (moves, names, accounts): a game's own copies would take most of the room. */
  private strings = new Map<string, string>();
  private listeners = new Set<() => void>();
  /** Bumped to drop a read that's under way. */
  private run = 0;
  private reading = false;
  /** Saved while the games were being read: added once they are. */
  private early: PlayerGame[] = [];
  private counter?: { unsubscribe(): void };
  private recheck?: ReturnType<typeof setTimeout>;
  /** A count that didn't match even after reading everything again (not read again for it). */
  private gaveUpAt?: number;

  constructor(readonly playerId: string) {}

  get watched() {
    return this.listeners.size > 0;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    this.lastUsed = Date.now();
    if (!this.state.games && !this.reading) void this.read();
    if (!this.counter) this.watchCount();
    return () => {
      this.listeners.delete(fn);
      this.lastUsed = Date.now();
      if (!this.watched) {
        this.counter?.unsubscribe();
        this.counter = undefined;
        clearTimeout(this.recheck);
        prune();
      }
    };
  };

  private set(s: HeldGames) {
    this.state = s;
    for (const fn of [...this.listeners]) fn();
  }

  private shared(s: string): string;
  private shared(s: string | undefined): string | undefined;
  private shared(s: string | undefined) {
    if (s === undefined) return undefined;
    const had = this.strings.get(s);
    if (had !== undefined) return had;
    this.strings.set(s, s);
    return s;
  }

  private lean(r: PlayerGame): ScoutGame {
    const plies = r.source === 'otb' ? r.sans.length : Math.min(r.sans.length, ONLINE_PLIES);
    const sans = new Array<string>(plies);
    for (let i = 0; i < plies; i++) sans[i] = this.shared(r.sans[i]);
    // Always the same fields in the same order, so every game has the same shape.
    return {
      id: r.id,
      playerId: this.playerId,
      source: this.shared(r.source) as StoredGame['source'],
      account: this.shared(r.account),
      url: r.url,
      white: this.shared(r.white),
      black: this.shared(r.black),
      whiteElo: r.whiteElo,
      blackElo: r.blackElo,
      userColor: r.userColor === 'black' ? 'black' : 'white',
      result: RESULTS[r.result] ?? '*',
      userScore: r.userScore,
      timeClass: this.shared(r.timeClass),
      rated: r.rated,
      playedAt: r.playedAt,
      sans,
      event: this.shared(r.event),
    };
  }

  /** Reads every game, a page at a time (each page dropped once its games are kept). */
  private async read() {
    const run = ++this.run;
    this.reading = true;
    this.games = [];
    this.ids = new Set();
    this.strings = new Map();
    try {
      const total = await db.playerGames.where('playerId').equals(this.playerId).count();
      if (run !== this.run) return;
      this.set({ loading: { done: 0, total } });
      // A player's games are the ids that start with theirs (see refreshPlayerGames).
      const lo = `${this.playerId}|`;
      const hi = `${this.playerId}|￿`;
      let after: string | undefined;
      for (;;) {
        const rows: PlayerGame[] = await db.playerGames
          .where(':id')
          .between(after ?? lo, hi, after === undefined, true)
          .limit(PAGE)
          .toArray();
        if (run !== this.run) return;
        for (const r of rows) this.keep(r);
        if (rows.length < PAGE) break;
        after = rows[rows.length - 1].id;
        this.set({ loading: { done: this.games.length, total: Math.max(total, this.games.length) } });
      }
      for (const r of this.early) this.keep(r);
      this.early = [];
      this.set({ games: this.games.slice() });
      // (Anything saved some other way while they were read.)
      if (this.watched) this.recheck = setTimeout(() => void this.compare(), RECHECK_MS);
    } catch (e) {
      if (run !== this.run) return;
      console.warn('Reading a player’s games failed', e);
      this.set({ games: this.games.slice() });
    } finally {
      if (run === this.run) this.reading = false;
    }
  }

  private keep(r: PlayerGame): boolean {
    if (r.playerId !== this.playerId || this.ids.has(r.id)) return false;
    this.ids.add(r.id);
    this.games.push(this.lean(r));
    return true;
  }

  /** Games a download just saved. */
  saved(rows: readonly PlayerGame[]) {
    if (this.reading) {
      this.early.push(...rows);
      return;
    }
    if (!this.state.games) return;
    let added = false;
    for (const r of rows) added = this.keep(r) || added;
    if (added) this.set({ games: this.games.slice() });
  }

  /** Games went (or may have): read them again when something shows them. */
  reread() {
    this.run++;
    this.reading = false;
    this.early = [];
    this.games = [];
    this.ids = new Set();
    this.strings = new Map();
    if (this.watched) void this.read();
    else this.state = NOTHING;
  }

  drop() {
    this.run++;
    this.reading = false;
    this.counter?.unsubscribe();
    this.counter = undefined;
    clearTimeout(this.recheck);
  }

  /**
   * A count of the player's games kept up to date (cheap: no game is read). One that doesn't match
   * what's held, a moment after (a download hands its games over once they're saved), means games
   * came or went some other way: they're read again.
   */
  private watchCount() {
    const id = this.playerId;
    const sub = liveQuery(() => db.playerGames.where('playerId').equals(id).count()).subscribe({
      next: () => {
        clearTimeout(this.recheck);
        this.recheck = setTimeout(() => void this.compare(), RECHECK_MS);
      },
      error: () => undefined,
    });
    this.counter = sub;
  }

  private async compare() {
    if (this.reading || !this.state.games) return;
    const n = await db.playerGames.where('playerId').equals(this.playerId).count();
    if (this.reading || !this.state.games || n === this.ids.size) {
      this.gaveUpAt = undefined;
      return;
    }
    if (n === this.gaveUpAt) return;
    this.gaveUpAt = n;
    this.reread();
  }
}

const held = new Map<string, Held>();

function heldFor(playerId: string): Held {
  let h = held.get(playerId);
  if (!h) {
    h = new Held(playerId);
    held.set(playerId, h);
  }
  return h;
}

/** Players nothing shows are let go, but for the most recently shown. */
function prune() {
  const idle = [...held.values()].filter((h) => !h.watched).sort((a, b) => b.lastUsed - a.lastUsed);
  for (const h of idle.slice(KEEP_UNWATCHED)) {
    h.drop();
    held.delete(h.playerId);
  }
}

/** For useSyncExternalStore: the player's held games, read when first shown. */
export function scoutGamesStore(playerId: string | undefined): { subscribe: (fn: () => void) => () => void; get: () => HeldGames } {
  if (!playerId) return NO_STORE;
  const h = heldFor(playerId);
  return { subscribe: h.subscribe, get: () => h.state };
}
const NO_STORE = { subscribe: () => () => undefined, get: () => NOTHING };

/** A download saved these games of the player. */
export function noteSavedPlayerGames(playerId: string, rows: readonly PlayerGame[]) {
  held.get(playerId)?.saved(rows);
  // Counted into the player's position index as they're saved (services/playerIndex).
  indexSavedGames(playerId, rows);
}

/** Some of the player's games were deleted (or all players', without an id). */
export function notePlayerGamesGone(playerId?: string) {
  for (const h of held.values()) if (playerId === undefined || h.playerId === playerId) h.reread();
  indexGamesGone(playerId);
}

/** For tests. */
export function clearScoutGames() {
  for (const h of held.values()) h.drop();
  held.clear();
}
