/**
 * A scouted player's games as a position index that's kept in the database (services/playerIndex),
 * so the explorer reads only the position on the board instead of every game. Pure: no database.
 *
 * Games are counted in parts of up to PART_GAMES. A part keeps, per game, what the explorer's
 * filters and totals need (date, color, result, time control, account: a few bytes each), and its
 * postings: for every position a game passes through in its first EXPLORER_PLIES plies, the game
 * and the move it played there. Positions are found by the same 64-bit hash as GameStatsIndex,
 * and a part's postings are split by the hash's top byte into rows (one per color and bucket), so
 * a lookup reads one small row per part. Any filter (color, source, period, time controls, other
 * accounts) is applied while adding up a position's postings, which gives exactly what a
 * GameStatsIndex of the filtered games gives for that position.
 */
import { makeSan, parseSan } from 'chessops/san';
import { normalizeMove, type Position } from 'chessops/chess';
import { parseUci } from 'chessops/util';
import type { NormalMove, Role } from 'chessops/types';
import { posFromFen, startPos, stdUci, type Color } from './chess';
import { EXPLORER_PLIES, cleanSan, positionHashes } from './mygames';
import { replayCodes } from './fastReplay';
import type { MoveStat, PositionStats, StoredGame } from './types';

/** Games in a part (its postings number its games with 16 bits). */
export const PART_GAMES = 8192;
/** Rows per color in a part: positions go by their hash's top byte. */
export const BUCKETS = 256;

/** What a part keeps of a game. */
export type IndexedGame = Pick<StoredGame, 'id' | 'source' | 'account' | 'userColor' | 'result' | 'timeClass' | 'playedAt' | 'sans'>;

/** Per game of a part (by its number in the part). */
export interface PartMeta {
  n: number;
  playedAt: Float64Array;
  /** 0 the player had White, 1 Black. */
  color: Uint8Array;
  /** 0 unfinished, 1 1-0, 2 0-1, 3 draw. */
  result: Uint8Array;
  /** Into `tcs`. */
  tc: Uint16Array;
  tcs: string[];
  /** Into `segs`: `${source}:${account}`. */
  seg: Uint16Array;
  segs: string[];
  /** 1: the game was deleted since (its postings stay, unread). */
  dead: Uint8Array;
}

/** One color's positions in one bucket of a part, sorted by hash, with their postings. */
export interface BucketRow {
  /** Two numbers (the hashes) per position. */
  keys: Uint32Array;
  /** Where each position's postings end. */
  ends: Uint16Array | Uint32Array;
  /** Per posting: the game (its number in the part) and the move (moveCode). */
  games: Uint16Array;
  moves: Uint16Array;
}

export interface Part {
  meta: PartMeta;
  /** The games' ids (PlayerGame.id), by number. */
  ids: string[];
  /** By slot (color * BUCKETS + bucket); none where a bucket is empty. */
  rows: Map<number, BucketRow>;
}

const RESULT_CODE: Record<string, number> = { '*': 0, '1-0': 1, '0-1': 2, '1/2-1/2': 3 };
const PROMOTIONS: Role[] = ['knight', 'bishop', 'rook', 'queen', 'king'];

/** A move as 15 bits: from, to (chessops' own: castling is the king taking its rook) and promotion. */
export function moveCode(m: NormalMove): number {
  return m.from | (m.to << 6) | (m.promotion ? (PROMOTIONS.indexOf(m.promotion) + 1) << 12 : 0);
}

function decodeMove(c: number): NormalMove {
  const p = c >> 12;
  return p ? { from: c & 63, to: (c >> 6) & 63, promotion: PROMOTIONS[p - 1] } : { from: c & 63, to: (c >> 6) & 63 };
}

export const slotOf = (color: 0 | 1, h1: number) => color * BUCKETS + (h1 >>> 24);

/** Growable postings of one color. */
class Postings {
  len = 0;
  h1 = new Uint32Array(1 << 14);
  h2 = new Uint32Array(1 << 14);
  g = new Uint16Array(1 << 14);
  m = new Uint16Array(1 << 14);

  push(a: number, b: number, game: number, move: number) {
    if (this.len === this.h1.length) {
      const n = this.len * 2;
      this.h1 = grown(this.h1, n);
      this.h2 = grown(this.h2, n);
      this.g = grown(this.g, n);
      this.m = grown(this.m, n);
    }
    const i = this.len++;
    this.h1[i] = a;
    this.h2[i] = b;
    this.g[i] = game;
    this.m[i] = move;
  }

  /**
   * Into rows by bucket, each sorted by hash (a position's postings in game order). A radix sort,
   * a byte at a time from the last (stable, so postings of a position keep the order their games
   * were counted): a few passes over the postings instead of a comparison sort per bucket, which
   * took a tenth of counting a player's games. A step per pass, then per bucket.
   */
  *emit(color: 0 | 1, rows: Map<number, BucketRow>): Generator<void> {
    const { len, h1, h2, g, m } = this;
    if (!len) return;
    let src = new Uint32Array(len);
    for (let j = 0; j < len; j++) src[j] = j;
    let dst = new Uint32Array(len);
    const count = new Uint32Array(256);
    for (let pass = 0; pass < 8; pass++) {
      const key = pass < 4 ? h2 : h1;
      const shift = (pass & 3) * 8;
      count.fill(0);
      for (let k = 0; k < len; k++) count[(key[src[k]] >>> shift) & 255]++;
      // (All the same byte: nothing to move.)
      if (count[(key[src[0]] >>> shift) & 255] === len) continue;
      let sum = 0;
      for (let b = 0; b < 256; b++) {
        const c = count[b];
        count[b] = sum;
        sum += c;
      }
      for (let k = 0; k < len; k++) {
        const j = src[k];
        dst[count[(key[j] >>> shift) & 255]++] = j;
      }
      const t = src;
      src = dst;
      dst = t;
      yield;
    }
    const order = src;
    for (let k = 0; k < len; ) {
      const b = h1[order[k]] >>> 24;
      let e = k + 1;
      while (e < len && h1[order[e]] >>> 24 === b) e++;
      const from = k;
      rows.set(color * BUCKETS + b, rowOf(e - k, (i) => order[from + i], h1, h2, g, m));
      k = e;
      yield;
    }
  }
}

/** A row from `n` postings, sorted, the k-th at `at(k)` in the arrays given. */
function rowOf(n: number, at: (k: number) => number, h1: ArrayLike<number>, h2: ArrayLike<number>, g: ArrayLike<number>, m: ArrayLike<number>): BucketRow {
  // Positions first (to size the arrays), then filled.
  let d = 0;
  let a = -1;
  let b = -1;
  for (let k = 0; k < n; k++) {
    const j = at(k);
    if (h1[j] !== a || h2[j] !== b) {
      d++;
      a = h1[j];
      b = h2[j];
    }
  }
  const keys = new Uint32Array(2 * d);
  const ends = n < 0x10000 ? new Uint16Array(d) : new Uint32Array(d);
  const games = new Uint16Array(n);
  const moves = new Uint16Array(n);
  let p = -1;
  a = -1;
  b = -1;
  for (let k = 0; k < n; k++) {
    const j = at(k);
    if (h1[j] !== a || h2[j] !== b) {
      if (p >= 0) ends[p] = k;
      p++;
      a = h1[j];
      b = h2[j];
      keys[2 * p] = a;
      keys[2 * p + 1] = b;
    }
    games[k] = g[j];
    moves[k] = m[j];
  }
  if (p >= 0) ends[p] = n;
  return { keys, ends, games, moves };
}

function grown<T extends Uint32Array | Uint16Array | Uint8Array | Float64Array>(a: T, n: number): T {
  const b = new (a.constructor as new (n: number) => T)(n);
  b.set(a);
  return b;
}

function intern(ids: Map<string, number>, list: string[], s: string): number {
  let i = ids.get(s);
  if (i === undefined) {
    i = list.length;
    list.push(s);
    ids.set(s, i);
  }
  return i;
}

// A game's moves as lib/fastReplay gives them (room for the deepest index there is).
const REPLAY_H1 = new Uint32Array(512);
const REPLAY_H2 = new Uint32Array(512);
const REPLAY_MOVES = new Uint16Array(512);

/**
 * Counts games into a part, as GameStatsIndex counts them: every position before each of a game's
 * first `maxPly` moves, stopping at a move that doesn't parse. Add the games (a few hundred at a
 * time, letting the page carry on in between, if there are thousands), then finish.
 */
export class PartBuilder {
  private n = 0;
  private playedAt = new Float64Array(256);
  private color = new Uint8Array(256);
  private result = new Uint8Array(256);
  private tc = new Uint16Array(256);
  private seg = new Uint16Array(256);
  private tcs: string[] = [];
  private segs: string[] = [];
  private tcIds = new Map<string, number>();
  private segIds = new Map<string, number>();
  private ids: string[] = [];
  private post = [new Postings(), new Postings()];
  private h = [0, 0] as [number, number];

  constructor(private readonly maxPly = EXPLORER_PLIES) {}

  get size() {
    return this.n;
  }

  add(g: IndexedGame) {
    if (this.n >= PART_GAMES) throw new Error(`A part holds at most ${PART_GAMES} games`);
    if (this.n === this.playedAt.length) {
      const len = Math.min(PART_GAMES, this.n * 2);
      this.playedAt = grown(this.playedAt, len);
      this.color = grown(this.color, len);
      this.result = grown(this.result, len);
      this.tc = grown(this.tc, len);
      this.seg = grown(this.seg, len);
    }
    const gi = this.n++;
    const c = g.userColor === 'black' ? 1 : 0;
    this.ids.push(g.id);
    this.playedAt[gi] = g.playedAt || 0;
    this.color[gi] = c;
    this.result[gi] = RESULT_CODE[g.result] ?? 0;
    this.tc[gi] = intern(this.tcIds, this.tcs, g.timeClass ?? '');
    this.seg[gi] = intern(this.segIds, this.segs, `${g.source}:${g.account}`);
    const p = this.post[c];
    // Quickly where it can (lib/fastReplay), else with chessops.
    const fast = replayCodes(g.sans, this.maxPly, REPLAY_H1, REPLAY_H2, REPLAY_MOVES);
    if (fast >= 0) {
      for (let i = 0; i < fast; i++) p.push(REPLAY_H1[i], REPLAY_H2[i], gi, REPLAY_MOVES[i]);
      return;
    }
    const h = this.h;
    const pos = startPos();
    const plies = Math.min(this.maxPly, g.sans.length);
    for (let i = 0; i < plies; i++) {
      const move = parseSan(pos, cleanSan(g.sans[i]));
      if (!move || !('from' in move)) break;
      positionHashes(pos, h);
      p.push(h[0], h[1], gi, moveCode(move));
      pos.play(move);
    }
  }

  finish(): Part {
    const steps = this.finishSteps();
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
    }
  }

  /** finish(), a bucket at a time (sorting a full part's postings takes a while). */
  *finishSteps(): Generator<void, Part> {
    const n = this.n;
    const meta: PartMeta = {
      n,
      playedAt: this.playedAt.slice(0, n),
      color: this.color.slice(0, n),
      result: this.result.slice(0, n),
      tc: this.tc.slice(0, n),
      tcs: this.tcs,
      seg: this.seg.slice(0, n),
      segs: this.segs,
      dead: new Uint8Array(n),
    };
    const rows = new Map<number, BucketRow>();
    yield* this.post[0].emit(0, rows);
    yield* this.post[1].emit(1, rows);
    return { meta, ids: this.ids, rows };
  }
}

/** A part of these games (see PartBuilder). */
export function buildPart(games: readonly IndexedGame[], maxPly = EXPLORER_PLIES): Part {
  const b = new PartBuilder(maxPly);
  for (const g of games) b.add(g);
  return b.finish();
}

/** One part of `a`'s games then `b`'s (at most PART_GAMES between them). */
export function mergeParts(a: Part, b: Part): Part {
  const n = a.meta.n + b.meta.n;
  if (n > PART_GAMES) throw new Error(`A part holds at most ${PART_GAMES} games`);
  const tcs = [...a.meta.tcs];
  const segs = [...a.meta.segs];
  const tcMap = b.meta.tcs.map((t) => intern(new Map(tcs.map((x, i) => [x, i])), tcs, t));
  const segMap = b.meta.segs.map((s) => intern(new Map(segs.map((x, i) => [x, i])), segs, s));
  const cat = <T extends Float64Array | Uint8Array | Uint16Array>(x: T, y: T, map?: number[]): T => {
    const out = new (x.constructor as new (n: number) => T)(n);
    out.set(x);
    if (map) for (let i = 0; i < y.length; i++) out[x.length + i] = map[y[i]];
    else out.set(y, x.length);
    return out;
  };
  const meta: PartMeta = {
    n,
    playedAt: cat(a.meta.playedAt, b.meta.playedAt),
    color: cat(a.meta.color, b.meta.color),
    result: cat(a.meta.result, b.meta.result),
    tc: cat(a.meta.tc, b.meta.tc, tcMap),
    tcs,
    seg: cat(a.meta.seg, b.meta.seg, segMap),
    segs,
    dead: cat(a.meta.dead, b.meta.dead),
  };
  const rows = new Map<number, BucketRow>();
  for (const slot of new Set([...a.rows.keys(), ...b.rows.keys()])) {
    const ra = a.rows.get(slot);
    const rb = b.rows.get(slot);
    rows.set(slot, mergeRows(ra, rb, a.meta.n));
  }
  return { meta, ids: a.ids.concat(b.ids), rows };
}

const EMPTY_ROW: BucketRow = { keys: new Uint32Array(0), ends: new Uint16Array(0), games: new Uint16Array(0), moves: new Uint16Array(0) };

/** `a`'s postings and `b`'s (its games numbered from `offset`), sorted together. */
function mergeRows(a: BucketRow = EMPTY_ROW, b: BucketRow = EMPTY_ROW, offset: number): BucketRow {
  const na = a.keys.length / 2;
  const nb = b.keys.length / 2;
  const total = a.games.length + b.games.length;
  const keys: number[] = [];
  const ends: number[] = [];
  const games = new Uint16Array(total);
  const moves = new Uint16Array(total);
  let k = 0;
  const copy = (r: BucketRow, p: number, add: number) => {
    for (let j = p ? r.ends[p - 1] : 0; j < r.ends[p]; j++) {
      games[k] = r.games[j] + add;
      moves[k++] = r.moves[j];
    }
  };
  let i = 0;
  let j = 0;
  while (i < na || j < nb) {
    const c = i >= na ? 1 : j >= nb ? -1 : a.keys[2 * i] - b.keys[2 * j] || a.keys[2 * i + 1] - b.keys[2 * j + 1];
    if (c <= 0) {
      keys.push(a.keys[2 * i], a.keys[2 * i + 1]);
      copy(a, i++, 0);
      if (c === 0) copy(b, j++, offset);
    } else {
      keys.push(b.keys[2 * j], b.keys[2 * j + 1]);
      copy(b, j++, offset);
    }
    ends.push(k);
  }
  return { keys: Uint32Array.from(keys), ends: total < 0x10000 ? Uint16Array.from(ends) : Uint32Array.from(ends), games, moves };
}

/** Which games a lookup counts. */
export interface GameFilter {
  color: Color;
  /** Online games (Lichess, Chess.com), played since `since` in `timeClasses`. */
  online: boolean;
  since: number;
  timeClasses: readonly string[];
  /** Games from the over-the-board games database (source 'otb'). */
  db: boolean;
  /** `${source}:${account}` of the player's other accounts, whose games are counted apart. */
  alts: readonly string[];
  /** Only the online games from these sites (`lichess`, `chesscom`); every site when unset. */
  sites?: readonly string[];
}

export const filterKey = (f: GameFilter) => `${f.color}|${+f.online}|${+f.db}|${f.since}|${f.timeClasses.join(',')}|${f.alts.join(',')}|${f.sites?.join(',') ?? ''}`;

/** Per game of a part: 1 if the filter counts it, plus 2 if it's from another account. */
export function filterMask(meta: PartMeta, f: GameFilter): Uint8Array {
  const out = new Uint8Array(meta.n);
  const color = f.color === 'black' ? 1 : 0;
  const alts = new Set(f.alts);
  const segOnline = meta.segs.map((s) => !s.startsWith('otb:'));
  const siteOk = (s: string) => !f.sites || f.sites.includes(s.slice(0, s.indexOf(':')));
  const segBits = meta.segs.map((s, i) => (segOnline[i] ? (f.online && siteOk(s) ? 1 : 0) | (alts.has(s) ? 2 : 0) : f.db ? 1 : 0));
  const tcOk = meta.tcs.map((t) => f.timeClasses.includes(t));
  for (let i = 0; i < meta.n; i++) {
    if (meta.dead[i] || meta.color[i] !== color) continue;
    const s = meta.seg[i];
    const bits = segBits[s];
    if (!(bits & 1)) continue;
    if (segOnline[s] && (meta.playedAt[i] < f.since || !tcOk[meta.tc[i]])) continue;
    out[i] = bits;
  }
  return out;
}

/** A position key's position and hashes. */
export function positionOf(key: string): { pos: Position; h1: number; h2: number } | undefined {
  const pos = posFromFen(key);
  if (!pos) return undefined;
  const h = [0, 0] as [number, number];
  positionHashes(pos, h);
  return { pos, h1: h[0], h2: h[1] };
}

/** The slots of the positions after each of these moves (standard UCI) from `pos`, in `color`'s rows. */
export function childSlots(pos: Position, color: Color, ucis: readonly string[]): number[] {
  const out = new Set<number>();
  const h = [0, 0] as [number, number];
  const c = color === 'black' ? 1 : 0;
  for (const uci of ucis) {
    const raw = parseUci(uci);
    if (!raw) continue;
    const move = normalizeMove(pos, raw);
    if (!pos.isLegal(move)) continue;
    const next = pos.clone();
    next.play(move);
    positionHashes(next, h);
    out.add(slotOf(c, h[0]));
  }
  return [...out];
}

/** Where position (h1, h2) is in a row, or -1. */
export function findInRow(row: BucketRow, h1: number, h2: number): number {
  let lo = 0;
  let hi = row.keys.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = row.keys[2 * mid] - h1 || row.keys[2 * mid + 1] - h2;
    if (c === 0) return mid;
    if (c < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** Which games of a part (by number) reached the position, each once. */
export function gamesInRow(row: BucketRow, h1: number, h2: number): number[] {
  const p = findInRow(row, h1, h2);
  return p < 0 ? [] : [...new Set(row.games.subarray(p ? row.ends[p - 1] : 0, row.ends[p]))];
}

// Totals per move while adding up a position (by move code), reset after each lookup.
const SPACE = 1 << 15;
const M_SEEN = new Int32Array(SPACE);
const M_W = new Int32Array(SPACE);
const M_D = new Int32Array(SPACE);
const M_B = new Int32Array(SPACE);
const M_ALT = new Int32Array(SPACE);
const M_LAST = new Float64Array(SPACE);

/**
 * The position's moves in the games `masks` count, as GameStatsIndex.get gives them for those
 * games: `rows[i]` is the position's row in part i (if any), `metas[i]` and `masks[i]` the part's.
 */
export function addUp(pos: Position, h1: number, h2: number, rows: readonly (BucketRow | undefined)[], metas: readonly PartMeta[], masks: readonly Uint8Array[]): PositionStats | undefined {
  let total = 0;
  let white = 0;
  let draws = 0;
  let black = 0;
  let alt = 0;
  let last = 0;
  const seen: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const p = findInRow(row, h1, h2);
    if (p < 0) continue;
    const mask = masks[i];
    const { result, playedAt } = metas[i];
    for (let j = p ? row.ends[p - 1] : 0; j < row.ends[p]; j++) {
      const gi = row.games[j];
      const bits = mask[gi];
      if (!(bits & 1)) continue;
      const r = result[gi];
      const at = playedAt[gi];
      const code = row.moves[j];
      total++;
      if (r === 1) white++;
      else if (r === 2) black++;
      else if (r === 3) draws++;
      if (at > last) last = at;
      if (bits & 2) alt++;
      if (!M_SEEN[code]) {
        M_SEEN[code] = 1;
        seen.push(code);
      }
      if (r === 1) M_W[code]++;
      else if (r === 2) M_B[code]++;
      else if (r === 3) M_D[code]++;
      if (at > M_LAST[code]) M_LAST[code] = at;
      if (bits & 2 && r) M_ALT[code]++;
    }
  }
  const moves: MoveStat[] = [];
  for (const code of seen) {
    const move = decodeMove(code);
    const san = makeSan(pos, move);
    // (Only a hash collision could give a move that isn't legal here.)
    if (san !== '--') {
      moves.push({
        san,
        uci: stdUci(pos, move),
        white: M_W[code],
        draws: M_D[code],
        black: M_B[code],
        ...(M_LAST[code] ? { lastPlayed: M_LAST[code] } : {}),
        ...(M_ALT[code] ? { alt: M_ALT[code] } : {}),
      });
    }
    M_SEEN[code] = M_W[code] = M_D[code] = M_B[code] = M_ALT[code] = 0;
    M_LAST[code] = 0;
  }
  if (!total) return undefined;
  // In the order first played, then the most played first (as GameStatsIndex.get).
  moves.sort((a, b) => b.white + b.draws + b.black - (a.white + a.draws + a.black));
  return { total, white, draws, black, moves, ...(last ? { lastPlayed: last } : {}), ...(alt ? { alt } : {}) };
}

/**
 * The games the player bar counts, over both colors: online games in the period and time controls
 * (and of those, from their other accounts), from the games database, and the newest online one.
 */
export function countParts(metas: readonly PartMeta[], f: Pick<GameFilter, 'since' | 'timeClasses' | 'alts'>): { online: number; alt: number; db: number; newest: number; bySite: Record<string, number> } {
  let online = 0;
  let alt = 0;
  let db = 0;
  let newest = 0;
  const bySite: Record<string, number> = {};
  const alts = new Set(f.alts);
  for (const m of metas) {
    const segOnline = m.segs.map((s) => !s.startsWith('otb:'));
    const segAlt = m.segs.map((s) => alts.has(s));
    const tcOk = m.tcs.map((t) => f.timeClasses.includes(t));
    for (let i = 0; i < m.n; i++) {
      if (m.dead[i]) continue;
      const s = m.seg[i];
      if (!segOnline[s]) {
        db++;
        continue;
      }
      if (m.playedAt[i] < f.since || !tcOk[m.tc[i]]) continue;
      online++;
      const site = m.segs[s].slice(0, m.segs[s].indexOf(':'));
      bySite[site] = (bySite[site] ?? 0) + 1;
      if (segAlt[s]) alt++;
      if (m.playedAt[i] > newest) newest = m.playedAt[i];
    }
  }
  return { online, alt, db, newest, bySite };
}
