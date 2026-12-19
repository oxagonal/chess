/**
 * The counting behind the Lichess export (gamesdb/lichess.ts), shared by its worker threads
 * (gamesdb/lichessWorker.ts) and the tests.
 *
 * Pass 1: each worker plays its games' first moves and counts each (position, move, cell) in a hash table
 * (`CountTable`). When the table fills up, it goes to the worker's temporary files (`flushTable`), one file per
 * "super" group of position files, as compressed chunks (`encodeChunk`): sorted, by column, zstd. A month's
 * 95 million games make about 2 billion such counts, nearly all of positions seen once; at 24 bytes each they
 * would not fit on a GitHub runner's disk, at about 8 they do.
 *
 * Pass 2: each super group is read back from every worker's files and added up (`buildSuper`); positions with
 * at least `minGames` games become the position files (src/lib/lichessIndex.ts), written as before.
 */
import * as zlib from 'node:zlib';
import { hexOf, type StoredMove } from '../src/lib/otbExplorer';
import { bandIndex, cellOf, LICHESS_INDEX_FORMAT, shardOfParts, speedOf, type LichessIndexFile } from '../src/lib/lichessIndex';
import { codeUci } from './positions';

/** Temporary file groups: position file n is in group n % SUPER. */
export const SUPER = 256;
const RESULT_INDEX: Record<string, 0 | 1 | 2> = { '1-0': 0, '1/2-1/2': 1, '0-1': 2 };

type Zstd = {
  zstdCompressSync: (b: Buffer, o?: object) => Buffer;
  zstdDecompressSync: (b: Buffer, o?: object) => Buffer;
};
const zstd = zlib as unknown as Zstd;
const ZSTD_LEVEL = { params: { [(zlib.constants as unknown as Record<string, number>).ZSTD_c_compressionLevel]: 3 } };

/** A game's headers and moves (the text from `[Event "` to the next game). */
export function parseGame(text: string): { headers: Record<string, string>; movetext: string } {
  const headers: Record<string, string> = {};
  const blank = text.indexOf('\n\n');
  const head = blank < 0 ? text : text.slice(0, blank);
  for (const line of head.split('\n')) {
    const m = line.match(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/);
    if (m) headers[m[1]] = m[2];
  }
  return { headers, movetext: blank < 0 ? '' : text.slice(blank + 2) };
}

/**
 * What a game counts for: its result (0 White won, 1 drawn, 2 Black won) and cell, or undefined when it isn't
 * counted (no result, unrated, another variant, or a set-up position).
 */
export function gameCell(h: Record<string, string>): { r: 0 | 1 | 2; cell: number } | undefined {
  const r = RESULT_INDEX[h.Result ?? '*'];
  const we = Number(h.WhiteElo);
  const be = Number(h.BlackElo);
  if (r === undefined || !(we > 0) || !(be > 0) || (h.Variant && h.Variant !== 'Standard') || h.FEN) return undefined;
  return { r, cell: cellOf(bandIndex(we, be), speedOf(h.Event, h.TimeControl)) };
}

/**
 * Counts in flat number arrays (millions of small objects in a Map slow the garbage collector to a crawl). A
 * slot is a position's fingerprint, the move and cell (move × 256 + cell; 0: empty), and White wins, draws,
 * Black wins.
 */
export class CountTable {
  readonly size: number;
  readonly maxFill: number;
  readonly t1: Uint32Array;
  readonly t2: Uint32Array;
  readonly tmc: Uint32Array;
  readonly tw: Uint32Array;
  readonly td: Uint32Array;
  readonly tb: Uint32Array;
  filled = 0;
  constructor(sizeLog2: number) {
    this.size = 1 << sizeLog2;
    this.maxFill = Math.floor(this.size * 0.6);
    this.t1 = new Uint32Array(this.size);
    this.t2 = new Uint32Array(this.size);
    this.tmc = new Uint32Array(this.size);
    this.tw = new Uint32Array(this.size);
    this.td = new Uint32Array(this.size);
    this.tb = new Uint32Array(this.size);
  }
  add(h1: number, h2: number, mc: number, r: number): void {
    const mask = this.size - 1;
    const tmc = this.tmc;
    let i = (Math.imul(h1 ^ Math.imul(mc, 0x9e3779b1), 0x85ebca6b) ^ h2) & mask;
    for (;;) {
      const m = tmc[i];
      if (m === 0) {
        this.t1[i] = h1;
        this.t2[i] = h2;
        tmc[i] = mc;
        this.filled++;
        break;
      }
      if (m === mc && this.t1[i] === h1 && this.t2[i] === h2) break;
      i = (i + 1) & mask;
    }
    if (r === 0) this.tw[i]++;
    else if (r === 1) this.td[i]++;
    else this.tb[i]++;
  }
  get full(): boolean {
    return this.filled > this.maxFill;
  }
  clear(): void {
    this.tmc.fill(0);
    this.tw.fill(0);
    this.td.fill(0);
    this.tb.fill(0);
    this.filled = 0;
  }
}

/** Counts as columns: fingerprint halves, move × 256 + cell, White wins, draws, Black wins. */
export interface Counts {
  h1: Uint32Array;
  h2: Uint32Array;
  mc: Uint32Array;
  w: Uint32Array;
  d: Uint32Array;
  b: Uint32Array;
}

/**
 * A chunk of a temporary file: its record count and compressed size (8 bytes), then zstd of the columns:
 * the first fingerprint halves as differences from the one before (the records are sorted by it, so they're
 * small), the second halves, move × 256 + cell in 3 bytes, and the counts (one byte for a single game: which
 * result; else 3, then the three counts as varints).
 */
export function encodeChunk(c: Counts, order: ArrayLike<number>): Buffer {
  const n = order.length;
  const head = Buffer.alloc(n * 11);
  const counts: number[] = [];
  let prev = 0;
  for (let k = 0; k < n; k++) {
    const i = order[k];
    head.writeUInt32LE((c.h1[i] - prev) >>> 0, k * 4);
    prev = c.h1[i];
    head.writeUInt32LE(c.h2[i], n * 4 + k * 4);
    head.writeUIntLE(c.mc[i], n * 8 + k * 3, 3);
    const w = c.w[i];
    const d = c.d[i];
    const b = c.b[i];
    if (w + d + b === 1) counts.push(w ? 0 : d ? 1 : 2);
    else {
      counts.push(3);
      for (let v of [w, d, b]) {
        while (v >= 128) {
          counts.push((v & 127) | 128);
          v = Math.floor(v / 128);
        }
        counts.push(v);
      }
    }
  }
  const body = zstd.zstdCompressSync(Buffer.concat([head, Buffer.from(counts)]), ZSTD_LEVEL);
  const out = Buffer.alloc(8 + body.length);
  out.writeUInt32LE(n, 0);
  out.writeUInt32LE(body.length, 4);
  body.copy(out, 8);
  return out;
}

/** The records in some temporary files' contents (chunks back to back), as one set of columns. */
export function decodeChunks(files: readonly Buffer[]): Counts {
  const bodies: { n: number; data: Buffer }[] = [];
  let total = 0;
  for (const f of files) {
    for (let o = 0; o + 8 <= f.length; ) {
      const n = f.readUInt32LE(o);
      const len = f.readUInt32LE(o + 4);
      bodies.push({ n, data: zstd.zstdDecompressSync(f.subarray(o + 8, o + 8 + len)) });
      total += n;
      o += 8 + len;
    }
  }
  const c: Counts = { h1: new Uint32Array(total), h2: new Uint32Array(total), mc: new Uint32Array(total), w: new Uint32Array(total), d: new Uint32Array(total), b: new Uint32Array(total) };
  let at = 0;
  for (const { n, data } of bodies) {
    let h1 = 0;
    let p = n * 11;
    for (let k = 0; k < n; k++, at++) {
      h1 = (h1 + data.readUInt32LE(k * 4)) >>> 0;
      c.h1[at] = h1;
      c.h2[at] = data.readUInt32LE(n * 4 + k * 4);
      c.mc[at] = data.readUIntLE(n * 8 + k * 3, 3);
      const tag = data[p++];
      if (tag < 3) {
        if (tag === 0) c.w[at] = 1;
        else if (tag === 1) c.d[at] = 1;
        else c.b[at] = 1;
        continue;
      }
      const v = [0, 0, 0];
      for (let j = 0; j < 3; j++) {
        let x = 0;
        let mul = 1;
        for (;;) {
          const byte = data[p++];
          x += (byte & 127) * mul;
          if (byte < 128) break;
          mul *= 128;
        }
        v[j] = x;
      }
      c.w[at] = v[0];
      c.d[at] = v[1];
      c.b[at] = v[2];
    }
  }
  return c;
}

/** Slot numbers sorted by their first fingerprint half (a numeric sort of h1 × 2^21 + their place). */
function sortByH1(h1: Uint32Array, idx: Int32Array): Int32Array {
  const n = idx.length;
  if (n >= 1 << 21) return Int32Array.from(idx).sort((a, b) => h1[a] - h1[b]);
  const keys = new Float64Array(n);
  for (let k = 0; k < n; k++) keys[k] = h1[idx[k]] * 2097152 + k;
  keys.sort();
  const out = new Int32Array(n);
  for (let k = 0; k < n; k++) out[k] = idx[keys[k] % 2097152];
  return out;
}

/** The table's counts as one chunk per super group (`write(group, chunk)`), then the table emptied. */
export function flushTable(t: CountTable, shards: number, write: (group: number, chunk: Buffer) => void): number {
  const groupOf = (i: number) => shardOfParts(t.t1[i], shards) % SUPER;
  const sizes = new Int32Array(SUPER + 1);
  for (let i = 0; i < t.size; i++) if (t.tmc[i]) sizes[groupOf(i) + 1]++;
  for (let g = 0; g < SUPER; g++) sizes[g + 1] += sizes[g];
  const slots = new Int32Array(sizes[SUPER]);
  const at = sizes.slice(0, SUPER);
  for (let i = 0; i < t.size; i++) if (t.tmc[i]) slots[at[groupOf(i)]++] = i;
  const c: Counts = { h1: t.t1, h2: t.t2, mc: t.tmc, w: t.tw, d: t.td, b: t.tb };
  let bytes = 0;
  for (let g = 0; g < SUPER; g++) {
    if (sizes[g + 1] === sizes[g]) continue;
    const chunk = encodeChunk(c, sortByH1(t.t1, slots.subarray(sizes[g], sizes[g + 1])));
    bytes += chunk.length;
    write(g, chunk);
  }
  t.clear();
  return bytes;
}

export interface SuperResult {
  /** Position files of this group: [file number, gzipped JSON]. */
  files: [number, Buffer][];
  positions: number;
  bytes: number;
  biggest: number;
}

/**
 * One super group's position files from its temporary files' contents: counts added up, positions with fewer
 * than `minGames` games dropped, each position's moves most played first (`[uci, [cell, White wins, draws,
 * Black wins, cell, …]]`, cells in order), as gamesdb/lichess.ts always wrote them.
 */
export function buildSuper(files: readonly Buffer[], group: number, shards: number, minGames: number): SuperResult {
  const c = decodeChunks(files);
  const n = c.h1.length;
  // Add up the same (position, move, cell): the first record of each keeps the sums.
  let size = 1;
  while (size < n * 2) size *= 2;
  const mask = size - 1;
  const slot = new Int32Array(size).fill(-1);
  const firsts: number[] = [];
  for (let i = 0; i < n; i++) {
    const h1 = c.h1[i];
    const h2 = c.h2[i];
    const mc = c.mc[i];
    let s = (Math.imul(h1 ^ Math.imul(mc, 0x9e3779b1), 0x85ebca6b) ^ h2) & mask;
    for (;;) {
      const j = slot[s];
      if (j < 0) {
        slot[s] = i;
        firsts.push(i);
        break;
      }
      if (c.mc[j] === mc && c.h1[j] === h1 && c.h2[j] === h2) {
        c.w[j] += c.w[i];
        c.d[j] += c.d[i];
        c.b[j] += c.b[i];
        break;
      }
      s = (s + 1) & mask;
    }
  }
  // Group them by position: each position's total, and its records as a list.
  slot.fill(-1);
  const posFirst: number[] = [];
  const posTotal: number[] = [];
  const next = new Int32Array(n).fill(-1);
  const head: number[] = [];
  for (const i of firsts) {
    const h1 = c.h1[i];
    const h2 = c.h2[i];
    let s = (Math.imul(h1, 0x9e3779b1) ^ h2) & mask;
    let p: number;
    for (;;) {
      const j = slot[s];
      if (j < 0) {
        p = posFirst.length;
        slot[s] = p;
        posFirst.push(i);
        posTotal.push(0);
        head.push(-1);
        break;
      }
      if (c.h1[posFirst[j]] === h1 && c.h2[posFirst[j]] === h2) {
        p = j;
        break;
      }
      s = (s + 1) & mask;
    }
    posTotal[p] += c.w[i] + c.d[i] + c.b[i];
    next[i] = head[p];
    head[p] = i;
  }
  const byShard = new Map<number, LichessIndexFile>();
  for (let shard = group; shard < shards; shard += SUPER) byShard.set(shard, { v: LICHESS_INDEX_FORMAT, p: {} });
  let positions = 0;
  for (let p = 0; p < posFirst.length; p++) {
    if (posTotal[p] < minGames) continue;
    const recs: number[] = [];
    for (let i = head[p]; i >= 0; i = next[i]) recs.push(i);
    recs.sort((a, b) => c.mc[a] - c.mc[b]);
    const byMove = new Map<number, { n: number; counts: number[] }>();
    for (const i of recs) {
      const code = Math.floor(c.mc[i] / 256);
      let m = byMove.get(code);
      if (!m) byMove.set(code, (m = { n: 0, counts: [] }));
      m.counts.push(c.mc[i] % 256, c.w[i], c.d[i], c.b[i]);
      m.n += c.w[i] + c.d[i] + c.b[i];
    }
    const stored: StoredMove[] = [...byMove].sort((a, b) => b[1].n - a[1].n).map(([code, m]) => [codeUci(code), m.counts]);
    const first = posFirst[p];
    byShard.get(shardOfParts(c.h1[first], shards))!.p[hexOf(c.h1[first], c.h2[first])] = stored;
    positions++;
  }
  const out: SuperResult = { files: [], positions, bytes: 0, biggest: 0 };
  for (const [shard, content] of byShard) {
    const data = zlib.gzipSync(JSON.stringify(content), { level: 9 });
    out.files.push([shard, data]);
    out.bytes += data.length;
    out.biggest = Math.max(out.biggest, data.length);
  }
  return out;
}
