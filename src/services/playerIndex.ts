/**
 * A scouted player's games as a position index in the database (lib/positionIndex), so the
 * explorer's Players tab reads the position on the board (one small row per 8,192 games) instead of
 * reading and replaying every game each time Tabiya opens (150,000 games took about twenty seconds
 * and hundreds of MB that way, and crashed phones). The games are counted once: what a download
 * saves is added as it's saved, and a player whose games came before the index is counted the first
 * time they're shown. Deleted games are marked as such; when the counts don't match (another tab,
 * an interrupted write) the ids are compared and the index put right. On this device only, as the
 * games are: never synced, never in backups.
 */
import { liveQuery } from 'dexie';
import { db, type PlayerIndexRow } from '../db/db';
import type { Position } from 'chessops/chess';
import { PART_GAMES, PartBuilder, addUp, childSlots, filterKey, filterMask, gamesInRow, mergeParts, positionOf, slotOf, type BucketRow, type GameFilter, type IndexedGame, type Part, type PartMeta } from '../lib/positionIndex';
import type { PlayerGame, PositionStats } from '../lib/types';
import type { Color } from '../lib/chess';
import type { CountJob, CountReply } from '../workers/countParts';

/** Bumped when what's kept changes shape: every player's games are counted again. */
export const INDEX_FORMAT = 1;
/** Games read from the database at a time while counting. */
const READ_PAGE = 2000;
/** Counting lets the page carry on this often (ms). */
const SLICE_MS = 12;
/** After the number of games changes, how long to wait before comparing (a download says what it saved). */
const RECHECK_MS = 1500;
/** Once the index is read, how long before the games are counted to check it (it holds the database up a moment). */
const CHECK_AFTER_MS = 3000;
/** The games' ids (for writing) are let go this long after the last write. */
const KEEP_IDS_MS = 60_000;
/** Players whose index stays loaded once nothing shows them. */
const KEEP_UNWATCHED = 2;
/** Slots whose rows are kept once read (each a row per part: about 140 KB for 150,000 games). */
const KEEP_SLOTS = 48;
/** At most this many workers count a player's games at once (and one fewer than the cores). */
const MAX_WORKERS = 4;
/** After a lookup, the positions after this many of its commonest moves are read ahead. */
const PREFETCH_MOVES = 12;

/** lookupNow: the position's rows haven't been read. */
export const MISS = Symbol('not read yet');

const hex = (n: number, w: number) => n.toString(16).padStart(w, '0');
const stateId = (p: string) => `${p}|s`;
const metaId = (p: string, part: number) => `${p}|m|${hex(part, 4)}`;
const idsId = (p: string, part: number) => `${p}|i|${hex(part, 4)}`;
const rowPrefix = (p: string, part: number) => `${p}|b|${hex(part, 4)}|`;
const rowId = (p: string, part: number, slot: number) => `${rowPrefix(p, part)}${hex(slot, 3)}`;
const between = (prefix: string) => [prefix, `${prefix}￿`] as const;

/**
 * How many games of the player's are saved. Not cheap (the database walks them: 200 ms for 150,000
 * on a fast computer, three times that by the playerId index), so it's never asked before a position
 * is shown.
 */
const countGames = (p: string) => db.playerGames.where(':id').between(`${p}|`, `${p}|￿`, true, true).count();

/** Lets the page carry on (a message, not a timer: nested timers wait at least 4 ms). */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      ch.port2.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });
}

/** Runs `fn` once the page has a moment (after what it's showing now is shown). */
function whenIdle(fn: () => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 200 });
  else setTimeout(fn, 30);
}

/** A part's postings sorted into rows, letting the page carry on in between. */
async function finish(b: PartBuilder): Promise<Part> {
  const steps = b.finishSteps();
  let until = performance.now() + SLICE_MS;
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (performance.now() > until) {
      await yieldToPage();
      until = performance.now() + SLICE_MS;
    }
  }
}

export interface PlayerIndexState {
  /** Ready to look positions up: each part's games (a new object whenever what's counted changes). */
  ready?: { metas: readonly PartMeta[] };
  /** Counting their games into the index for the first time. */
  counting?: { done: number; total: number };
}

const NOTHING: PlayerIndexState = {};

class PlayerIndex {
  state: PlayerIndexState = NOTHING;
  lastUsed = 0;
  private metas: PartMeta[] = [];
  private loaded = false;
  /** The parts' game ids and the set of those not deleted: read for writing, let go after. */
  private ids?: string[][];
  private alive?: Set<string>;
  private idsTimer?: ReturnType<typeof setTimeout>;
  private jobs: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private listeners = new Set<() => void>();
  private masks = new Map<string, Uint8Array[]>();
  /** Rows read lately (each part's, for one slot), most recently used last; dropped when parts change. */
  private rows = new Map<number, (BucketRow | undefined)[]>();
  /** Bumped whenever a part is written. */
  private version = 0;
  /** Rows being read, by `${version}|${slot}`. */
  private reading = new Map<string, Promise<Map<number, (BucketRow | undefined)[]>>>();
  private counter?: { unsubscribe(): void };
  private watchTimer?: ReturnType<typeof setTimeout>;
  private recheck?: ReturnType<typeof setTimeout>;
  private dropped = false;

  constructor(readonly playerId: string) {}

  get watched() {
    return this.listeners.size > 0;
  }

  get busy() {
    return this.pending > 0;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    this.lastUsed = Date.now();
    if (!this.loaded) void this.job(() => this.open(true));
    if (!this.counter && !this.watchTimer) {
      // Checked against the games saved, but only once a position has had time to show.
      void this.jobs.then(() => {
        if (this.watched && !this.counter && !this.watchTimer) this.watchTimer = setTimeout(() => this.watchCount(), CHECK_AFTER_MS);
      });
    }
    return () => {
      this.listeners.delete(fn);
      this.lastUsed = Date.now();
      if (!this.watched) {
        this.counter?.unsubscribe();
        this.counter = undefined;
        clearTimeout(this.watchTimer);
        this.watchTimer = undefined;
        clearTimeout(this.recheck);
        prune();
      }
    };
  };

  private set(s: PlayerIndexState) {
    this.state = s;
    for (const fn of [...this.listeners]) fn();
  }

  private publish() {
    this.masks.clear();
    this.set(this.loaded ? { ready: { metas: this.metas.slice() } } : NOTHING);
  }

  /** One job at a time (reading, counting, writing), in the order asked. */
  private job<T>(fn: () => Promise<T>): Promise<T | undefined> {
    this.pending++;
    const run = this.jobs.then(() => (this.dropped ? undefined : fn()));
    this.jobs = run
      .catch((e) => console.warn('Counting a player’s games failed', e))
      .finally(() => {
        this.pending--;
        this.letIdsGo();
      });
    return run;
  }

  /** Reads the index; counts their games into one if there's none and `build` (they're shown). */
  private async open(build: boolean) {
    if (this.loaded) return;
    const p = this.playerId;
    const st = await db.playerIndex.get(stateId(p));
    if (st?.format === INDEX_FORMAT) {
      const rows = await db.playerIndex.where('id').between(...between(`${p}|m|`)).toArray();
      if (rows.length === st.parts) {
        this.metas = rows.map((r) => r.meta!);
        this.loaded = true;
        this.publish();
        return;
      }
    }
    if (build) await this.countAll();
  }

  /** Counts all their games afresh. */
  private async countAll() {
    const p = this.playerId;
    const clear = async () => {
      await db.playerIndex.where('id').between(...between(`${p}|`)).delete();
      this.metas = [];
      this.version++;
      this.rows.clear();
      this.ids = [];
      this.alive = new Set();
      this.masks.clear();
    };
    await clear();
    if (await this.countInWorkers()) return;
    // (No workers, or they failed: here, a page at a time.)
    if (this.dropped) return;
    await clear();
    // A player's games are the ids that start with theirs (see refreshPlayerGames).
    const lo = `${p}|`;
    const hi = `${p}|￿`;
    const read = (after?: string): Promise<PlayerGame[]> =>
      db.playerGames
        .where(':id')
        .between(after ?? lo, hi, after === undefined, true)
        .limit(READ_PAGE)
        .toArray();
    // The next page is asked for before this one is counted, so the database reads it meanwhile
    // (the first while it counts how many there are).
    let next: Promise<PlayerGame[]> | undefined = read();
    const total = await countGames(p);
    this.set({ counting: { done: 0, total } });
    let b = new PartBuilder();
    let part = 0;
    let done = 0;
    let until = performance.now() + SLICE_MS;
    while (next) {
      const rows: PlayerGame[] = await next;
      next = rows.length < READ_PAGE ? undefined : read(rows[rows.length - 1].id);
      if (this.dropped) return;
      for (const g of rows) {
        b.add(g);
        done++;
        if (b.size === PART_GAMES) {
          await this.writePart(part++, await finish(b), false);
          b = new PartBuilder();
        }
        if (performance.now() > until) {
          this.set({ counting: { done, total: Math.max(total, done) } });
          await yieldToPage();
          until = performance.now() + SLICE_MS;
        }
      }
    }
    if (b.size) await this.writePart(part++, await finish(b), false);
    // Written last: an index whose counting was cut short is counted again.
    await db.playerIndex.put({ id: stateId(p), format: INDEX_FORMAT, parts: part });
    this.loaded = true;
    this.publish();
  }

  /**
   * countAll in workers (workers/countParts), a part each at a time, several at once: the games are
   * read and counted off the page, which only writes what comes back. The parts are the ones
   * counting here gives (the same games, in the same order). False if it couldn't (no workers, a
   * worker failed, games came or went meanwhile), with whatever it wrote to be cleared.
   */
  private async countInWorkers(): Promise<boolean> {
    if (typeof Worker === 'undefined' || typeof indexedDB === 'undefined') return false;
    const p = this.playerId;
    const keys = (await db.playerGames.where(':id').between(`${p}|`, `${p}|￿`, true, true).primaryKeys()) as string[];
    const total = keys.length;
    const parts = Math.ceil(total / PART_GAMES);
    // (One part or less: here is as quick as starting a worker.)
    if (parts < 2 || this.dropped) return false;
    this.set({ counting: { done: 0, total } });
    const jobs: CountJob[] = Array.from({ length: parts }, (_, n) => ({
      db: db.name,
      part: n,
      lo: keys[n * PART_GAMES],
      hi: keys[Math.min((n + 1) * PART_GAMES, total) - 1],
    }));
    const size = (n: number) => Math.min((n + 1) * PART_GAMES, total) - n * PART_GAMES;
    const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
    const count = Math.min(parts, MAX_WORKERS, Math.max(1, cores - 1));
    const workers: Worker[] = [];
    let next = 0;
    let done = 0;
    let writes: Promise<unknown> = Promise.resolve();
    try {
      await new Promise<void>((resolve, reject) => {
        let finished = 0;
        const give = (w: Worker) => {
          if (next < parts) w.postMessage(jobs[next++]);
        };
        for (let i = 0; i < count; i++) {
          const w = new Worker(new URL('../workers/countParts.ts', import.meta.url), { type: 'module' });
          workers.push(w);
          w.onerror = (e) => reject(new Error(e.message || 'worker failed'));
          w.onmessage = (e: MessageEvent<CountReply>) => {
            const r = e.data;
            if ('error' in r) return reject(new Error(r.error));
            if (r.games !== size(r.part) || this.dropped) return reject(new Error('the games changed'));
            give(w);
            writes = writes.then(async () => {
              await this.writePart(r.part, r.result, false);
              done += r.games;
              this.set({ counting: { done, total } });
              if (++finished === parts) resolve();
            });
            writes.catch(reject);
          };
          give(w);
        }
      });
    } catch (e) {
      // Stopped first, so nothing more is written once the writes under way are done.
      for (const w of workers) w.terminate();
      if (!this.dropped) console.warn('Counting in workers failed; counting here', e);
      await writes.catch(() => undefined);
      return false;
    } finally {
      for (const w of workers) w.terminate();
    }
    await db.playerIndex.put({ id: stateId(p), format: INDEX_FORMAT, parts });
    this.loaded = true;
    this.publish();
    return true;
  }

  /** Counts games into a part, letting the page carry on in between. */
  private async count(games: readonly IndexedGame[]): Promise<Part> {
    const b = new PartBuilder();
    let until = performance.now() + SLICE_MS;
    for (const g of games) {
      b.add(g);
      if (performance.now() > until) {
        await yieldToPage();
        until = performance.now() + SLICE_MS;
      }
    }
    return finish(b);
  }

  /** Writes part `n` (all of it), with the index's state when `commit`. */
  private async writePart(n: number, part: Part, commit: boolean) {
    const p = this.playerId;
    const rows: PlayerIndexRow[] = [
      { id: metaId(p, n), meta: part.meta },
      { id: idsId(p, n), ids: part.ids },
    ];
    for (const [slot, row] of part.rows) rows.push({ id: rowId(p, n, slot), row });
    const parts = Math.max(this.metas.length, n + 1);
    await db.transaction('rw', db.playerIndex, async () => {
      await db.playerIndex.bulkPut(rows);
      if (commit) await db.playerIndex.put({ id: stateId(p), format: INDEX_FORMAT, parts });
    });
    this.metas[n] = part.meta;
    this.version++;
    this.rows.clear();
    if (this.ids) this.ids[n] = part.ids;
    if (this.alive) for (let i = 0; i < part.ids.length; i++) if (!part.meta.dead[i]) this.alive.add(part.ids[i]);
    this.masks.clear();
  }

  /** Part `n` as written, to add games to. */
  private async readPart(n: number): Promise<Part> {
    const prefix = rowPrefix(this.playerId, n);
    const got = await db.playerIndex.where('id').between(...between(prefix)).toArray();
    const rows = new Map<number, BucketRow>();
    for (const r of got) rows.set(parseInt(r.id.slice(prefix.length), 16), r.row!);
    return { meta: this.metas[n], ids: this.ids![n], rows };
  }

  private async loadIds() {
    if (this.ids && this.alive) return;
    const rows = await db.playerIndex.where('id').between(...between(`${this.playerId}|i|`)).toArray();
    this.ids = rows.map((r) => r.ids!);
    this.alive = new Set();
    this.ids.forEach((ids, n) => {
      const dead = this.metas[n]?.dead;
      for (let i = 0; i < ids.length; i++) if (!dead?.[i]) this.alive!.add(ids[i]);
    });
  }

  private letIdsGo() {
    clearTimeout(this.idsTimer);
    if (!this.ids) return;
    this.idsTimer = setTimeout(() => {
      if (this.pending) return;
      this.ids = undefined;
      this.alive = undefined;
    }, KEEP_IDS_MS);
  }

  /** Games a download just saved. */
  saved(rows: readonly PlayerGame[]) {
    void this.job(() => this.add(rows));
  }

  private async add(rows: readonly IndexedGame[]) {
    const p = this.playerId;
    if (!this.loaded) {
      await this.open(false);
      if (!this.loaded) {
        // No index yet: a new player's first games start one; games from before it wait until shown.
        const n = await countGames(p);
        if (n > rows.length) return;
        await db.playerIndex.where('id').between(...between(`${p}|`)).delete();
        this.metas = [];
        this.ids = [];
        this.alive = new Set();
        this.loaded = true;
      }
    }
    await this.loadIds();
    const fresh: IndexedGame[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.id.startsWith(`${p}|`) || this.alive!.has(r.id) || seen.has(r.id)) continue;
      seen.add(r.id);
      fresh.push(r);
    }
    let i = 0;
    while (i < fresh.length) {
      const last = this.metas.length - 1;
      const room = last >= 0 ? PART_GAMES - this.metas[last].n : 0;
      const take = fresh.slice(i, i + (room > 0 ? room : PART_GAMES));
      i += take.length;
      const part = await this.count(take);
      if (room > 0) await this.writePart(last, mergeParts(await this.readPart(last), part), true);
      else await this.writePart(last + 1, part, true);
    }
    if (fresh.length || !this.state.ready) this.publish();
  }

  /** Games went, or may have: compare with the database. */
  gone() {
    void this.job(() => this.reconcile());
  }

  /** The whole index went (`cleared`): counted again if they're shown. */
  reset(cleared: Promise<unknown>) {
    void this.job(async () => {
      await cleared;
      this.metas = [];
      this.version++;
      this.rows.clear();
      this.loaded = false;
      this.ids = this.alive = undefined;
      this.publish();
      if (this.watched) await this.countAll();
    });
  }

  /** Puts the index right by the database: marks games that aren't there, adds those missing. */
  private async reconcile() {
    const p = this.playerId;
    if (!(await db.players.get(p))) {
      await db.playerIndex.where('id').between(...between(`${p}|`)).delete();
      this.metas = [];
      this.version++;
      this.rows.clear();
      this.loaded = false;
      this.ids = this.alive = undefined;
      this.publish();
      return;
    }
    if (!this.loaded) await this.open(this.watched);
    if (!this.loaded) return;
    await this.loadIds();
    const keys = (await db.playerGames.where(':id').between(`${p}|`, `${p}|￿`, true, true).primaryKeys()) as string[];
    const inDb = new Set(keys);
    const kept = new Set<string>();
    const changed: number[] = [];
    this.metas.forEach((meta, n) => {
      const ids = this.ids![n];
      let marked = false;
      for (let i = 0; i < meta.n; i++) {
        if (meta.dead[i]) continue;
        if (!inDb.has(ids[i]) || kept.has(ids[i])) {
          meta.dead[i] = 1;
          marked = true;
        } else kept.add(ids[i]);
      }
      if (marked) changed.push(n);
    });
    if (changed.length) await db.playerIndex.bulkPut(changed.map((n) => ({ id: metaId(p, n), meta: this.metas[n] })));
    this.alive = kept;
    const missing = keys.filter((k) => !kept.has(k));
    for (let i = 0; i < missing.length; i += READ_PAGE) {
      const rows = (await db.playerGames.bulkGet(missing.slice(i, i + READ_PAGE))).filter((r): r is PlayerGame => !!r);
      await this.add(rows);
    }
    if (changed.length || missing.length) this.publish();
  }

  /** Games in the index that aren't marked deleted. */
  private aliveCount(): number {
    let n = 0;
    for (const m of this.metas) {
      n += m.n;
      for (let i = 0; i < m.n; i++) n -= m.dead[i];
    }
    return n;
  }

  /**
   * A count of their games kept up to date while they're shown (cheap: no game is read). One that
   * doesn't match the index, a moment after (a download says what it saved), means games came or
   * went some other way.
   */
  private watchCount() {
    this.watchTimer = undefined;
    if (!this.watched || this.counter) return;
    const id = this.playerId;
    this.counter = liveQuery(() => countGames(id)).subscribe({
      next: (n) => {
        clearTimeout(this.recheck);
        this.recheck = setTimeout(
          () =>
            void this.job(async () => {
              if (this.loaded && n !== this.aliveCount()) await this.reconcile();
            }),
          RECHECK_MS,
        );
      },
      error: () => undefined,
    });
  }

  /**
   * The position's moves in the games `f` counts, with `extra` games (not downloaded) counted after
   * them, if its rows were read lately (MISS if not): no waiting on the database.
   */
  lookupNow(key: string, f: GameFilter, extra?: Part): PositionStats | undefined | typeof MISS {
    if (!this.loaded) return MISS;
    const at = positionOf(key);
    if (!at) return undefined;
    const slot = slotOf(f.color === 'black' ? 1 : 0, at.h1);
    const rows = this.rows.get(slot);
    if (!rows || rows.length !== this.metas.length) return MISS;
    // (Most recently used last.)
    this.rows.delete(slot);
    this.rows.set(slot, rows);
    const out = this.addUp(at, slot, rows, this.metas.slice(), f, extra);
    this.prefetch(at.pos, out, f);
    return out;
  }

  /** lookupNow, reading the position's rows if need be. */
  async lookup(key: string, f: GameFilter, extra?: Part): Promise<PositionStats | undefined> {
    if (!this.loaded) await this.job(() => this.open(false));
    const now = this.lookupNow(key, f, extra);
    if (now !== MISS) return now;
    const at = positionOf(key);
    if (!at) return undefined;
    const metas = this.metas.slice();
    const slot = slotOf(f.color === 'black' ? 1 : 0, at.h1);
    const rows = await this.read([slot], metas.length, this.version);
    const out = this.addUp(at, slot, rows.get(slot) ?? [], metas, f, extra);
    this.prefetch(at.pos, out, f);
    return out;
  }

  private addUp(at: { pos: Position; h1: number; h2: number }, slot: number, rows: readonly (BucketRow | undefined)[], metas: PartMeta[], f: GameFilter, extra?: Part) {
    const masks = this.masksFor(f, metas);
    const all = rows.slice();
    if (extra) {
      all.push(extra.rows.get(slot));
      metas.push(extra.meta);
      masks.push(filterMask(extra.meta, f));
    }
    return addUp(at.pos, at.h1, at.h2, all, metas, masks);
  }

  /**
   * These slots' rows (one per part), read into the cache unless what's counted changes meanwhile.
   * A slot being read already isn't read twice.
   */
  private read(slots: readonly number[], parts: number, version: number): Promise<Map<number, (BucketRow | undefined)[]>> {
    const missing = slots.filter((slot) => !this.reading.has(`${version}|${slot}`));
    if (missing.length) {
      const keys: string[] = [];
      for (const slot of missing) for (let n = 0; n < parts; n++) keys.push(rowId(this.playerId, n, slot));
      const got = db.playerIndex.bulkGet(keys).then((rows) => {
        const out = new Map<number, (BucketRow | undefined)[]>();
        missing.forEach((slot, i) => {
          out.set(slot, rows.slice(i * parts, (i + 1) * parts).map((r) => r?.row));
          this.reading.delete(`${version}|${slot}`);
        });
        if (version === this.version && parts === this.metas.length) {
          for (const [slot, r] of out) {
            this.rows.delete(slot);
            this.rows.set(slot, r);
          }
          while (this.rows.size > KEEP_SLOTS) this.rows.delete(this.rows.keys().next().value!);
        }
        return out;
      });
      got.catch(() => missing.forEach((slot) => this.reading.delete(`${version}|${slot}`)));
      for (const slot of missing) this.reading.set(`${version}|${slot}`, got);
    }
    return Promise.all(slots.map((slot) => this.reading.get(`${version}|${slot}`) ?? Promise.resolve(new Map()))).then((maps) => {
      const out = new Map<number, (BucketRow | undefined)[]>();
      for (const m of maps) for (const [slot, r] of m) if (slots.includes(slot)) out.set(slot, r);
      return out;
    });
  }

  /** The games (as either color) that reached the position: their ids, and when they were played. */
  async gamesAt(key: string): Promise<{ id: string; playedAt: number }[]> {
    const at = positionOf(key);
    if (!at) return [];
    const got = await this.job(async () => {
      if (!this.loaded) await this.open(true);
      if (!this.loaded) return [];
      await this.loadIds();
      const slots = [slotOf(0, at.h1), slotOf(1, at.h1)];
      const rows = await this.read(slots, this.metas.length, this.version);
      return slots.flatMap((slot) =>
        (rows.get(slot) ?? []).flatMap((row, n) =>
          row
            ? gamesInRow(row, at.h1, at.h2)
                .filter((i) => !this.metas[n].dead[i])
                .map((i) => ({ id: this.ids![n][i], playedAt: this.metas[n].playedAt[i] }))
            : [],
        ),
      );
    });
    return got ?? [];
  }

  /** Reads a position's rows ahead (once the index is read), for a lookup that's coming. */
  prefetchPosition(key: string, color: Color) {
    const at = positionOf(key);
    if (!at) return;
    const slot = slotOf(color === 'black' ? 1 : 0, at.h1);
    const go = () => {
      if (this.loaded && !this.rows.has(slot)) void this.read([slot], this.metas.length, this.version).catch(() => undefined);
    };
    if (this.loaded) go();
    else void this.jobs.then(go);
  }

  /**
   * Reads the rows of the positions after its commonest moves, so stepping into one needn't wait:
   * once the page is idle (after the position shows).
   */
  private prefetch(pos: Position, stats: PositionStats | undefined, f: GameFilter) {
    if (!stats?.moves.length) return;
    const ucis = stats.moves.slice(0, PREFETCH_MOVES).map((m) => m.uci);
    const version = this.version;
    whenIdle(() => {
      if (version !== this.version || this.dropped) return;
      const slots = childSlots(pos, f.color, ucis).filter((s) => !this.rows.has(s));
      if (slots.length) void this.read(slots, this.metas.length, version).catch(() => undefined);
    });
  }

  private masksFor(f: GameFilter, metas: readonly PartMeta[]): Uint8Array[] {
    const k = filterKey(f);
    let m = this.masks.get(k);
    if (!m || m.length !== metas.length) {
      m = metas.map((meta) => filterMask(meta, f));
      if (this.masks.size >= 8) this.masks.delete(this.masks.keys().next().value!);
      this.masks.set(k, m);
    }
    return m.slice();
  }

  drop() {
    this.dropped = true;
    this.counter?.unsubscribe();
    this.counter = undefined;
    clearTimeout(this.watchTimer);
    clearTimeout(this.recheck);
    clearTimeout(this.idsTimer);
  }
}

const indexes = new Map<string, PlayerIndex>();

function indexFor(playerId: string): PlayerIndex {
  let x = indexes.get(playerId);
  if (!x) {
    x = new PlayerIndex(playerId);
    indexes.set(playerId, x);
  }
  return x;
}

/** Players nothing shows (and with nothing to write) are let go, but for the most recently shown. */
function prune() {
  const idle = [...indexes.values()].filter((x) => !x.watched && !x.busy).sort((a, b) => b.lastUsed - a.lastUsed);
  for (const x of idle.slice(KEEP_UNWATCHED)) {
    x.drop();
    indexes.delete(x.playerId);
  }
}

/** For useSyncExternalStore: the player's index, read (or counted) when first shown. */
export function playerIndexStore(playerId: string | undefined): { subscribe: (fn: () => void) => () => void; get: () => PlayerIndexState } {
  if (!playerId) return NO_STORE;
  const x = indexFor(playerId);
  return { subscribe: x.subscribe, get: () => x.state };
}
const NO_STORE = { subscribe: () => () => undefined, get: () => NOTHING };

/** What the player plays in position `key` (a position key), in the games `f` counts, and `extra` games after them. */
export function lookupPlayerPosition(playerId: string, key: string, f: GameFilter, extra?: Part): Promise<PositionStats | undefined> {
  return indexFor(playerId).lookup(key, f, extra);
}

/** The player's games that reached position `key`, as White or Black: ids and dates (counted first, if they weren't yet). */
export function playerGamesAt(playerId: string, key: string): Promise<{ id: string; playedAt: number }[]> {
  return indexFor(playerId).gamesAt(key);
}

/** Reads ahead what looking up `key` with the player as `color` will need. */
export function prefetchPlayerPosition(playerId: string, key: string, color: Color) {
  indexFor(playerId).prefetchPosition(key, color);
}

/** lookupPlayerPosition without waiting, if the position's rows were read lately (else MISS). */
export function lookupPlayerPositionNow(playerId: string, key: string, f: GameFilter, extra?: Part): PositionStats | undefined | typeof MISS {
  return indexFor(playerId).lookupNow(key, f, extra);
}

/** A download saved these games of the player. */
export function indexSavedGames(playerId: string, rows: readonly PlayerGame[]) {
  if (rows.length) indexFor(playerId).saved(rows);
}

/** Some of the player's games were deleted (or, without an id, everyone's may have been). */
export function indexGamesGone(playerId?: string) {
  if (playerId !== undefined) {
    indexFor(playerId).gone();
    return;
  }
  const cleared = db.playerIndex.clear();
  for (const x of indexes.values()) x.reset(cleared);
}

/** For tests. */
export function clearPlayerIndexes() {
  for (const x of indexes.values()) x.drop();
  indexes.clear();
}

/** For tests: resolves once the player's index has nothing left to do. */
export async function playerIndexSettled(playerId: string): Promise<void> {
  const x = indexes.get(playerId);
  while (x?.busy) await new Promise((r) => setTimeout(r, 5));
}
