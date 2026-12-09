/**
 * A scouted player's games counted into an explorer index, shared by every explorer and kept while
 * you switch the explorer's tabs, panes or pages. A player with 30,000 games takes a while to count:
 * it's done once, and games that download later are counted in on top.
 */
import { GameStatsIndex, type IndexFilter } from './mygames';
import type { Color } from './chess';
import type { StoredGame } from './types';

export interface IndexState {
  /** The index once every game given so far is in (a new object each time more are counted in). */
  ready?: { index: GameStatsIndex; games: number };
  /** Counting a big batch: how far along. */
  counting?: { done: number; total: number };
}

const SLICE = 250;
/** Progress is shown for batches bigger than this. */
const SHOW_COUNTING = 1000;
/** How many indexes are kept (a player as White and as Black, another player…). */
export const KEEP_INDEXES = 4;
/**
 * Positions the kept indexes may hold between them, beyond those an explorer is showing (each takes
 * about 100 bytes). A player with 150,000 games has well over a million as one color: on a phone,
 * keeping both colors as well as another player's was too much.
 */
export const KEEP_POSITIONS = 1_500_000;

export class GrowingIndex {
  state: IndexState = {};
  private index: GameStatsIndex;
  /** Games counted in or waiting to be. */
  private ids = new Set<string>();
  private queue: StoredGame[] = [];
  private batch = { done: 0, total: 0 };
  /** Bumped to stop a count that's under way (starting over, or dropped). */
  private run = 0;
  private running = false;
  private listeners = new Set<() => void>();

  private filter: IndexFilter;
  /** Names the player's other accounts the count is for. */
  private altKey = '';

  constructor(color: Color) {
    this.filter = { color };
    this.index = new GameStatsIndex([], this.filter);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
      if (!this.watched) prune();
    };
  };

  get watched() {
    return this.listeners.size > 0;
  }

  /** Positions counted so far (what the index's size goes by). */
  get positions() {
    return this.index.positions;
  }

  private set(s: IndexState) {
    this.state = s;
    for (const fn of [...this.listeners]) fn();
  }

  /**
   * The player's games as they are now: new ones are counted in; if some went away, or their other
   * accounts changed (`alts`: which games are from those, and a key naming them), it starts over.
   */
  feed(games: readonly StoredGame[], alts?: { key: string; isAlt: (g: StoredGame) => boolean }) {
    // (Fed again after every batch a download saves, with all of a big player's games: nothing
    // bigger than a set of their ids is made.)
    const seen = new Set<string>();
    let fresh: StoredGame[] = [];
    let known = 0;
    for (const g of games) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      if (this.ids.has(g.id)) known++;
      else fresh.push(g);
    }
    const altKey = alts?.key ?? '';
    if (known !== this.ids.size || altKey !== this.altKey) {
      this.stop();
      this.altKey = altKey;
      this.filter = { color: this.filter.color, isAlt: alts?.isAlt };
      this.index = new GameStatsIndex([], this.filter);
      this.ids = new Set();
      seen.clear();
      fresh = games.filter((g) => !seen.has(g.id) && !!seen.add(g.id));
      this.set({});
    }
    if (!fresh.length) return;
    for (const g of fresh) this.ids.add(g.id);
    this.queue = this.queue.concat(fresh);
    this.batch.total += fresh.length;
    void this.count();
  }

  private async count() {
    if (this.running) return;
    this.running = true;
    const run = this.run;
    while (this.queue.length) {
      const part = this.queue.splice(0, SLICE);
      this.index.add(part);
      this.batch.done += part.length;
      if (this.batch.total > SHOW_COUNTING) this.set({ ready: this.state.ready, counting: { ...this.batch } });
      await new Promise((r) => setTimeout(r, 0));
      if (run !== this.run) return;
    }
    this.running = false;
    this.batch = { done: 0, total: 0 };
    this.set({ ready: { index: this.index, games: this.ids.size } });
  }

  /** Stops counting; what's waiting is dropped. */
  stop() {
    this.run++;
    this.running = false;
    this.queue = [];
    this.batch = { done: 0, total: 0 };
  }
}

const kept = new Map<string, GrowingIndex>();

/**
 * The shared index for `key` (made if there isn't one). The least recently used beyond KEEP_INDEXES
 * are dropped, unless an explorer is showing them.
 */
export function growingIndex(key: string, color: Color): GrowingIndex {
  let g = kept.get(key);
  if (g) kept.delete(key);
  else g = new GrowingIndex(color);
  kept.set(key, g);
  prune(g);
  return g;
}

/**
 * Drops the least recently used indexes no explorer is showing, while more than KEEP_INDEXES are
 * kept or they hold more than KEEP_POSITIONS positions between them.
 */
function prune(wanted?: GrowingIndex) {
  let positions = 0;
  for (const g of kept.values()) positions += g.positions;
  for (const [k, old] of kept) {
    if (kept.size <= KEEP_INDEXES && positions <= KEEP_POSITIONS) break;
    if (old === wanted || old.watched) continue;
    positions -= old.positions;
    old.stop();
    kept.delete(k);
  }
}

/** For tests. */
export function clearGrowingIndexes() {
  for (const g of kept.values()) g.stop();
  kept.clear();
}
