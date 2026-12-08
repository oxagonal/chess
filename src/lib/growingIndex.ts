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
    };
  };

  get watched() {
    return this.listeners.size > 0;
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
    const now = new Map(games.map((g) => [g.id, g]));
    let fresh = [...now.values()].filter((g) => !this.ids.has(g.id));
    const altKey = alts?.key ?? '';
    if (this.ids.size + fresh.length !== now.size || altKey !== this.altKey) {
      this.stop();
      this.altKey = altKey;
      this.filter = { color: this.filter.color, isAlt: alts?.isAlt };
      this.index = new GameStatsIndex([], this.filter);
      this.ids = new Set();
      fresh = [...now.values()];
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
  for (const [k, old] of kept) {
    if (kept.size <= KEEP_INDEXES) break;
    if (old === g || old.watched) continue;
    old.stop();
    kept.delete(k);
  }
  return g;
}

/** For tests. */
export function clearGrowingIndexes() {
  for (const g of kept.values()) g.stop();
  kept.clear();
}
