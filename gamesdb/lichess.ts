/**
 * Exports a month of Lichess's open database (https://database.lichess.org, public domain) into our own
 * Lichess explorer: src/lib/lichessIndex.ts is the format, LICHESS.md the how-to. It reads the month's
 * .pgn.zst straight from Lichess (or a file you downloaded), unpacking it as it goes, so nothing big is
 * stored. It counts every game of the month (`--sample N` keeps one game in N, spread over the month).
 *
 *   npm run export:lichess -- [--month 2026-11] [--sample 1] [--max-ply 30] [--min-games 3] [--shards N]
 *                             [--workers N] [--tmp <folder>] [--hosts <url>,<url>,…] [file.pgn.zst | URL]
 *
 * The main thread downloads and unpacks the month and hands batches of games to worker threads
 * (gamesdb/lichessWorker.ts, one per core but one). Pass 1: each worker plays its games' first moves and counts
 * each position's moves by rating band and speed in memory; whenever that gets big, the counts go to its
 * temporary files, compressed, in 256 groups (by the file the position will be in). Pass 2: the workers take
 * the groups one by one, add up each group's counts from every worker, drop positions with fewer than
 * `--min-games`, and write the position files, spread over the hosts' folders (file n in host n % hosts).
 * gamesdb/lichessCount.ts has the counting and the temporary files' format.
 */
import { copyFileSync, createReadStream, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import * as zlib from 'node:zlib';
import { LICHESS_INDEX_FORMAT, type LichessIndexManifest } from '../src/lib/lichessIndex';
import { SUPER } from './lichessCount';
import type { FromWorker, ToWorker, WorkerSetup } from './lichessWorker';

export const LICHESS_DB = 'https://database.lichess.org/standard';

export interface LichessExportOptions {
  /** A .pgn.zst file or URL (default: the month's file on database.lichess.org). */
  input?: string;
  month: string;
  out: string;
  /** Keep one game in this many (1: every game). */
  sample?: number;
  maxPly?: number;
  minGames?: number;
  shards?: number;
  /** The sites the files go on (their folders are host-0, host-1, …; the manifest goes in each). */
  hosts: string[];
  /** Games in the month (database.lichess.org/standard/counts.txt), for the manifest and progress. */
  monthGames?: number;
  headersFile?: string;
  /** Stop after this many games of the month (to try it out). */
  limit?: number;
  /** Worker threads (default: one per core but one, for the download and unpacking). */
  workers?: number;
  /** Where the temporary files go (default: a folder in `out`); a month at 30 plies makes about 16 GB. */
  tmp?: string;
  /** log2 of each worker's counting table's slots (25: 768 MB each; fewer, smaller and more temporary files). */
  tableBits?: number;
  log?: (msg: string) => void;
}

/** The latest month on database.lichess.org, and its game count. */
export async function latestMonth(): Promise<{ month: string; games: number }> {
  const text = await (await fetch(`${LICHESS_DB}/counts.txt`)).text();
  const rows = text
    .split('\n')
    .map((l) => l.match(/rated_(\d{4}-\d{2})\.pgn\.zst\s+(\d+)/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ month: m[1], games: Number(m[2]) }))
    .sort((a, b) => (a.month < b.month ? 1 : -1));
  if (!rows.length) throw new Error('Could not read the list of months from database.lichess.org');
  return rows[0];
}

export async function monthGames(month: string): Promise<number | undefined> {
  const text = await (await fetch(`${LICHESS_DB}/counts.txt`)).text();
  const m = text.match(new RegExp(`rated_${month}\\.pgn\\.zst\\s+(\\d+)`));
  return m ? Number(m[1]) : undefined;
}

/**
 * A file's bytes, or a URL's. A URL is fetched in blocks over several connections at once, in order: one
 * connection alone often ran at a fraction of the line's speed, and a block that fails is fetched again
 * (the month's file is tens of GB).
 */
async function* sourceBytes(src: string, log: (m: string) => void, block = 32 * 1024 * 1024, parallel = 4): AsyncGenerator<Buffer> {
  if (!/^https?:/.test(src)) {
    for await (const chunk of createReadStream(src, { highWaterMark: 1 << 20 })) yield chunk as Buffer;
    return;
  }
  const head = await fetch(src, { method: 'HEAD' });
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || !(size > 0)) throw new Error(`Could not get ${src} (HTTP ${head.status})`);
  const get = async (start: number): Promise<Buffer> => {
    const end = Math.min(size, start + block) - 1;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(src, { headers: { Range: `bytes=${start}-${end}` } });
        if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length !== end - start + 1) throw new Error(`got ${buf.length} bytes of ${end - start + 1}`);
        return buf;
      } catch (e) {
        if (attempt >= 20) throw e;
        log(`  download of the block at ${(start / 1e9).toFixed(2)} GB failed (${(e as Error).message}); trying again in ${5 * (attempt + 1)} s`);
        await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      }
    }
  };
  let next = 0;
  const inflight: Promise<Buffer>[] = [];
  while (next < size || inflight.length) {
    while (inflight.length < parallel && next < size) {
      const p = get(next);
      p.catch(() => undefined); // (awaited in order below)
      inflight.push(p);
      next += block;
    }
    yield await inflight.shift()!;
  }
}

/**
 * A .zst stream without its skippable frames. Lichess packs its files with pzstd: 32 MB frames, each after
 * a skippable frame holding its size; Node's unpacker stops at a skippable frame, so they're taken out here
 * (frames back to back it unpacks fine). A frame with no size before it: the rest goes through as it is.
 */
export async function* withoutSkippableFrames(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let pending: Buffer = Buffer.alloc(0);
  /** Bytes of a frame still to pass through (Infinity: all the rest). */
  let pass = 0;
  for await (const chunk of chunks) {
    let buf: Buffer = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    pending = Buffer.alloc(0);
    while (buf.length) {
      if (pass > 0) {
        const n = Math.min(pass, buf.length);
        yield buf.subarray(0, n);
        pass -= n;
        buf = buf.subarray(n);
        continue;
      }
      if (buf.length < 8) {
        pending = buf;
        break;
      }
      const magic = buf.readUInt32LE(0);
      if ((magic & 0xfffffff0) >>> 0 !== 0x184d2a50) {
        pass = Infinity;
        continue;
      }
      const size = buf.readUInt32LE(4);
      if (buf.length < 8 + size) {
        pending = buf;
        break;
      }
      pass = size === 4 ? buf.readUInt32LE(8) : 0;
      buf = buf.subarray(8 + size);
    }
  }
}

/**
 * The games in a PGN byte stream, in batches of whole games (each from its "\n[Event "), about `batchBytes`
 * each; one game in `sample` (the others are only counted). `counter.games` counts every game read.
 */
export async function* gameBatches(bytes: AsyncIterable<Buffer>, sample: number, counter: { games: number }, limit = Infinity, batchBytes = 4 << 20): AsyncGenerator<Buffer> {
  const marker = Buffer.from('\n[Event "');
  let carry: Buffer = Buffer.from('\n');
  let parts: Buffer[] = [];
  let partsBytes = 0;
  /** Whole games out of `data` (to its end when `final`); the last one, unfinished, goes back to `carry`. */
  const take = (data: Buffer, final: boolean): Buffer | undefined => {
    const starts: number[] = [];
    for (let i = data.indexOf(marker); i >= 0; i = data.indexOf(marker, i + 1)) starts.push(i);
    let stop = data.length;
    if (!final) {
      const last = starts.pop();
      if (last === undefined) {
        carry = data;
        return undefined;
      }
      carry = data.subarray(last);
      stop = last;
    } else if (starts.length && data.length - starts[starts.length - 1] <= marker.length) stop = starts.pop()!;
    if (!starts.length) return undefined;
    const end = (k: number) => (k + 1 < starts.length ? starts[k + 1] : stop);
    if (sample === 1 && counter.games + starts.length <= limit) {
      counter.games += starts.length;
      return copyOf(data.subarray(starts[0], stop));
    }
    const kept: Buffer[] = [];
    for (let k = 0; k < starts.length && counter.games < limit; k++) if (counter.games++ % sample === 0) kept.push(data.subarray(starts[k], end(k)));
    return kept.length ? copyOf(Buffer.concat(kept)) : undefined;
  };
  for await (const chunk of bytes) {
    parts.push(chunk);
    partsBytes += chunk.length;
    if (partsBytes < batchBytes) continue;
    const batch = take(Buffer.concat([carry, ...parts]), false);
    parts = [];
    partsBytes = 0;
    if (batch) yield batch;
    if (counter.games >= limit) return;
  }
  const batch = take(Buffer.concat([carry, ...parts]), true);
  if (batch) yield batch;
}

/** A buffer of its own (not a view of a bigger one, nor from Node's pool), to hand to a worker thread. */
function copyOf(b: Buffer): Buffer {
  const out = Buffer.allocUnsafeSlow(b.length);
  b.copy(out);
  return out;
}

/**
 * The worker threads: batches of games go to the least busy one (at most `ahead` waiting each); pass 2's
 * groups to whichever is free.
 */
class Workers {
  private readonly threads: Worker[];
  private readonly replies: { ok: (m: FromWorker) => void; fail: (e: Error) => void }[][];
  private readonly waiting: (() => void)[] = [];
  private failed?: Error;
  private closing = false;
  games = 0;
  skipped = 0;
  readonly tmpBytes: number[];

  constructor(n: number, setup: Omit<WorkerSetup, 'id' | 'workers'>, private readonly ahead = 3) {
    // Under tsx (npm run export:lichess) the threads inherit its loader; elsewhere (the tests) they're given it.
    const execArgv = process.execArgv.some((a) => a.includes('tsx')) ? undefined : [...process.execArgv, '--import', 'tsx'];
    this.tmpBytes = new Array(n).fill(0);
    this.replies = Array.from({ length: n }, () => []);
    this.threads = Array.from({ length: n }, (_, id) => {
      const w = new Worker(new URL('./lichessWorker.ts', import.meta.url), { workerData: { ...setup, id, workers: n } satisfies WorkerSetup, execArgv });
      w.on('message', (m: FromWorker) => {
        if (m.type === 'error') return this.fail(new Error(`worker ${id}: ${m.message}`));
        this.replies[id].shift()?.ok(m);
      });
      w.on('error', (e: Error) => this.fail(e));
      w.on('exit', (code) => {
        if (!this.closing) this.fail(new Error(`worker ${id} stopped (exit code ${code})`));
      });
      return w;
    });
  }

  private fail(e: Error) {
    if (this.failed) return;
    this.failed = e;
    for (const q of this.replies) q.splice(0).forEach((r) => r.fail(e));
    this.waiting.splice(0).forEach((f) => f());
  }

  private ask(id: number, m: ToWorker, transfer: ArrayBuffer[] = []): Promise<FromWorker> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((ok, fail) => {
      this.replies[id].push({ ok, fail });
      this.threads[id].postMessage(m, transfer);
    });
  }

  /** Hand a batch of games (a buffer of its own: it's moved to the thread) to the least busy thread. */
  async count(batch: Buffer): Promise<void> {
    for (;;) {
      if (this.failed) throw this.failed;
      let id = 0;
      for (let i = 1; i < this.threads.length; i++) if (this.replies[i].length < this.replies[id].length) id = i;
      if (this.replies[id].length < this.ahead) {
        const buf = new Uint8Array(batch.buffer, batch.byteOffset, batch.length);
        this.ask(id, { type: 'games', buf }, [batch.buffer as ArrayBuffer]).then((m) => {
          if (m.type === 'ack') {
            this.games += m.games;
            this.skipped += m.skipped;
            this.tmpBytes[id] = m.tmpBytes;
          }
          this.waiting.splice(0).forEach((f) => f());
        }, () => undefined);
        return;
      }
      await new Promise<void>((r) => this.waiting.push(r));
    }
  }

  /** The end of pass 1: every batch counted, and every thread's table written out. */
  async finish(): Promise<void> {
    const done = await Promise.all(this.threads.map((_, id) => this.ask(id, { type: 'finish' })));
    done.forEach((m, id) => {
      if (m.type === 'finished') this.tmpBytes[id] = m.tmpBytes;
    });
  }

  /** Pass 2: each group built by whichever thread is free. */
  async build(groups: number[], onBuilt: (m: Extract<FromWorker, { type: 'built' }>) => void): Promise<void> {
    const queue = [...groups];
    await Promise.all(
      this.threads.map(async (_, id) => {
        for (let g = queue.shift(); g !== undefined; g = queue.shift()) {
          const m = await this.ask(id, { type: 'build', group: g });
          if (m.type === 'built') onBuilt(m);
        }
      }),
    );
  }

  async close(): Promise<void> {
    this.closing = true;
    await Promise.all(this.threads.map((w) => w.terminate()));
  }
}

export async function runLichessExport({
  input,
  month,
  out,
  sample = 1,
  maxPly = 30,
  minGames = 3,
  shards = 98_304,
  hosts,
  monthGames: inMonth,
  headersFile,
  limit,
  workers = Math.max(1, availableParallelism() - 1),
  tmp: tmpBase,
  tableBits = 25,
  log = console.log,
}: LichessExportOptions): Promise<LichessIndexManifest> {
  if (typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress !== 'function') {
    throw new Error('This needs Node 22.15 or newer (it unpacks Lichess’s .zst files itself). Update Node and try again.');
  }
  if (!hosts.length) throw new Error('Give the sites the files go on with --hosts');
  const perHost = Math.ceil(shards / hosts.length);
  if (perHost > 19_990) throw new Error(`${perHost.toLocaleString()} files per site is over Cloudflare's 20,000: add hosts or use fewer --shards`);
  // (A table is written out once it's 60% full, after a whole game: the rest must hold a game's plies.)
  if ((1 << tableBits) * 0.4 <= maxPly + 1) throw new Error(`--table-bits ${tableBits} is too small for ${maxPly} plies`);
  const src = input ?? `${LICHESS_DB}/lichess_db_standard_rated_${month}.pgn.zst`;
  const tmp = tmpBase ? join(tmpBase, 'lichess-export-tmp') : join(out, '.tmp');
  rmSync(out, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  hosts.forEach((_, i) => mkdirSync(join(out, `host-${i}`, 'p'), { recursive: true }));
  const freeGB = (dir: string) => {
    const s = statfsSync(dir);
    return (s.bavail * s.bsize) / 1e9;
  };

  // ---------------------------------------------------------------- pass 1: counting
  const pool = new Workers(workers, { tmp, out, hosts: hosts.length, shards, maxPly, minGames, tableBits });
  try {
    const counter = { games: 0 };
    const started = Date.now();
    let lastLog = started;
    const unzst = (zlib as unknown as { createZstdDecompress: (o: object) => NodeJS.ReadWriteStream }).createZstdDecompress({
      // (Lichess's frames want a bigger window than the default allows.)
      params: { [(zlib.constants as unknown as Record<string, number>).ZSTD_d_windowLogMax]: 31 },
    });
    const bytes = Readable.from(withoutSkippableFrames(sourceBytes(src, log))).pipe(unzst) as unknown as AsyncIterable<Buffer>;
    log(`Reading ${src}, ${sample > 1 ? `one game in ${sample}` : 'every game'}, to ply ${maxPly}, with ${workers} worker threads (temporary files in ${tmp}: ${freeGB(tmp).toFixed(0)} GB free)…`);
    const tmpGB = () => pool.tmpBytes.reduce((a, b) => a + b, 0) / 1e9;
    for await (const batch of gameBatches(bytes, sample, counter, limit)) {
      await pool.count(batch);
      if (Date.now() - lastLog > 30_000) {
        lastLog = Date.now();
        const secs = (lastLog - started) / 1000;
        const left = inMonth ? (Math.min(inMonth, limit ?? Infinity) - counter.games) / (counter.games / secs) / 60 : 0;
        log(`  ${counter.games.toLocaleString()} games of the month read (${Math.round(counter.games / secs).toLocaleString()}/s), ${pool.games.toLocaleString()} counted; temporary files ${tmpGB().toFixed(1)} GB${left > 0 ? `; ~${Math.ceil(left)} min left` : ''}`);
      }
    }
    await pool.finish();
    const games = pool.games;
    log(
      `Read ${counter.games.toLocaleString()} games of the month in ${Math.round((Date.now() - started) / 60000)} min; counted ${games.toLocaleString()} (${pool.skipped.toLocaleString()} skipped: no result, unrated, another variant or no moves). Temporary files: ${tmpGB().toFixed(1)} GB.`,
    );

    // ---------------------------------------------------------------- pass 2: position files
    const built = Date.now();
    let positions = 0;
    let biggest = 0;
    let bytesOut = 0;
    let groups = 0;
    await pool.build(
      Array.from({ length: SUPER }, (_, g) => g),
      (m) => {
        positions += m.positions;
        biggest = Math.max(biggest, m.biggest);
        bytesOut += m.bytes;
        if (++groups % 32 === 0) log(`  positions: ${Math.round((groups / SUPER) * 100)}%`);
      },
    );
    rmSync(tmp, { recursive: true, force: true });

    const manifest: LichessIndexManifest = {
      format: LICHESS_INDEX_FORMAT,
      month,
      release: `${month}.${Date.now().toString(36)}`,
      source: 'The Lichess open database',
      sourceUrl: 'https://database.lichess.org',
      license: 'CC0 (public domain)',
      monthGames: limit ? counter.games : (inMonth ?? counter.games),
      sample,
      games,
      positions,
      maxPly,
      minGames,
      shards,
      hosts,
      builtAt: new Date().toISOString(),
    };
    hosts.forEach((_, i) => {
      writeFileSync(join(out, `host-${i}`, 'manifest.json'), JSON.stringify(manifest, null, 2));
      if (headersFile) copyFileSync(headersFile, join(out, `host-${i}`, '_headers'));
    });
    log(
      `Wrote ${shards.toLocaleString()} files over ${hosts.length} sites to ${out}: ${positions.toLocaleString()} positions, ${(bytesOut / 1e6).toFixed(0)} MB (largest file ${(biggest / 1e3).toFixed(0)} KB), in ${Math.round((Date.now() - built) / 60000)} min (${Math.round((Date.now() - started) / 60000)} min in all).`,
    );
    return manifest;
  } finally {
    await pool.close();
  }
}

// ---------------------------------------------------------------- command line
const here = dirname(fileURLToPath(import.meta.url));
/** The sites the app reads (gamesdb/lichess-sites.json): the first holds the manifest the app asks for. */
export const DEFAULT_HOSTS: string[] = JSON.parse(readFileSync(join(here, 'lichess-sites.json'), 'utf8')).hosts;

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const num = (v: string | undefined) => (v ? Number(v) : undefined);
  const monthArg = opt('--month');
  const sample = num(opt('--sample'));
  const maxPly = num(opt('--max-ply'));
  const minGames = num(opt('--min-games'));
  const shards = num(opt('--shards'));
  const limit = num(opt('--limit'));
  const workers = num(opt('--workers'));
  const tableBits = num(opt('--table-bits'));
  const tmp = opt('--tmp');
  const hosts = opt('--hosts')?.split(',') ?? DEFAULT_HOSTS;
  const out = opt('--out') ?? join(here, 'lichess-dist');
  (async () => {
    const latest = monthArg ? undefined : await latestMonth();
    const month = monthArg ?? latest!.month;
    const games = latest?.games ?? (await monthGames(month));
    await runLichessExport({ input: args[0], month, out, sample, maxPly, minGames, shards, hosts, monthGames: games, limit, workers, tableBits, tmp, headersFile: join(here, 'lichess_headers') });
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
