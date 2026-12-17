/**
 * Exports a month of Lichess's open database (https://database.lichess.org, public domain) into our own
 * Lichess explorer: src/lib/lichessIndex.ts is the format, LICHESS.md the how-to. It reads the month's
 * .pgn.zst straight from Lichess (or a file you downloaded), unpacking it as it goes, so nothing big is
 * stored; it keeps one game in `--sample` (every Nth game of the month, so the sample is spread over it).
 *
 *   npm run export:lichess -- [--month 2026-11] [--sample 8] [--hosts <url>,<url>,…] [file.pgn.zst | URL]
 *
 * Pass 1 plays each kept game's first moves and counts each position's moves by rating band and speed, in
 * memory; whenever that gets big the counts go to 256 temporary files (by the file the position will be
 * in). Pass 2 adds up each temporary file, drops positions with fewer than `--min-games`, and writes the
 * position files, spread over the hosts' folders (file n in host n % hosts).
 */
import { appendFileSync, copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';
import { Chess } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { keyOf, stdUci } from '../src/lib/chess';
import { hashParts, hexOf, type StoredMove } from '../src/lib/otbExplorer';
import { bandIndex, cellOf, LICHESS_INDEX_FORMAT, shardOfParts, speedOf, type LichessIndexFile, type LichessIndexManifest } from '../src/lib/lichessIndex';
import { movetextSans } from './export';
import { codeUci, moveCode } from './positions';

export const LICHESS_DB = 'https://database.lichess.org/standard';
/** Temporary files (each holds the positions of shards / SUPER position files). */
const SUPER = 256;
/** One count in a temporary file: fingerprint (2 × 4 bytes), move, cell, then White wins, draws, Black wins. */
const RECORD = 24;
const RESULT_INDEX: Record<string, 0 | 1 | 2> = { '1-0': 0, '1/2-1/2': 1, '0-1': 2 };

export interface LichessExportOptions {
  /** A .pgn.zst file or URL (default: the month's file on database.lichess.org). */
  input?: string;
  month: string;
  out: string;
  /** Keep one game in this many. */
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

/** The games in a PGN byte stream, one in `sample` (the others are only counted, never decoded). */
export async function* sampledGames(bytes: AsyncIterable<Buffer>, sample: number, counter: { games: number }, limit = Infinity): AsyncGenerator<{ headers: Record<string, string>; movetext: string }> {
  const marker = Buffer.from('\n[Event "');
  let carry: Buffer = Buffer.from('\n');
  const parse = (text: string) => {
    const headers: Record<string, string> = {};
    const blank = text.indexOf('\n\n');
    const head = blank < 0 ? text : text.slice(0, blank);
    for (const line of head.split('\n')) {
      const m = line.match(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/);
      if (m) headers[m[1]] = m[2];
    }
    return { headers, movetext: blank < 0 ? '' : text.slice(blank + 2) };
  };
  for await (const chunk of bytes) {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let start = data.indexOf(marker);
    if (start < 0) {
      carry = data;
      continue;
    }
    for (;;) {
      const next = data.indexOf(marker, start + 1);
      if (next < 0) break;
      if (counter.games++ % sample === 0) yield parse(data.toString('utf8', start + 1, next));
      if (counter.games >= limit) return;
      start = next;
    }
    carry = data.subarray(start);
  }
  if (carry.length > marker.length && counter.games++ % sample === 0) yield parse(carry.toString('utf8', 1));
}

export async function runLichessExport({
  input,
  month,
  out,
  sample = 8,
  maxPly = 30,
  minGames = 3,
  shards = 32_768,
  hosts,
  monthGames: inMonth,
  headersFile,
  limit,
  log = console.log,
}: LichessExportOptions): Promise<LichessIndexManifest> {
  if (typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress !== 'function') {
    throw new Error('This needs Node 22.15 or newer (it unpacks Lichess’s .zst files itself). Update Node and try again.');
  }
  if (!hosts.length) throw new Error('Give the sites the files go on with --hosts');
  const perHost = Math.ceil(shards / hosts.length);
  if (perHost > 19_990) throw new Error(`${perHost.toLocaleString()} files per site is over Cloudflare's 20,000: add hosts or use fewer --shards`);
  const src = input ?? `${LICHESS_DB}/lichess_db_standard_rated_${month}.pgn.zst`;
  const tmp = join(out, '.tmp');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  hosts.forEach((_, i) => mkdirSync(join(out, `host-${i}`, 'p'), { recursive: true }));

  // ---------------------------------------------------------------- pass 1
  // The counts: a hash table in flat number arrays (millions of small objects in a Map slow the garbage
  // collector to a crawl). A slot is a position's fingerprint, the move and cell (move × 256 + cell; 0:
  // empty), and White wins, draws, Black wins. Fuller than this, it goes to the temporary files.
  const SLOTS = 1 << 23;
  const MASK = SLOTS - 1;
  const MAX_FILL = Math.floor(SLOTS * 0.6);
  const t1 = new Uint32Array(SLOTS);
  const t2 = new Uint32Array(SLOTS);
  const tmc = new Uint32Array(SLOTS);
  const tw = new Uint32Array(SLOTS);
  const td = new Uint32Array(SLOTS);
  const tb = new Uint32Array(SLOTS);
  let filled = 0;
  const add = (h1: number, h2: number, mc: number, r: number) => {
    let i = (Math.imul(h1 ^ Math.imul(mc, 0x9e3779b1), 0x85ebca6b) ^ h2) & MASK;
    for (;;) {
      const m = tmc[i];
      if (m === 0) {
        t1[i] = h1;
        t2[i] = h2;
        tmc[i] = mc;
        filled++;
        break;
      }
      if (m === mc && t1[i] === h1 && t2[i] === h2) break;
      i = (i + 1) & MASK;
    }
    if (r === 0) tw[i]++;
    else if (r === 1) td[i]++;
    else tb[i]++;
  };
  const flush = () => {
    const bySuper: number[][] = Array.from({ length: SUPER }, () => []);
    for (let i = 0; i < SLOTS; i++) if (tmc[i]) bySuper[shardOfParts(t1[i], shards) % SUPER].push(i);
    bySuper.forEach((list, s) => {
      if (!list.length) return;
      const buf = Buffer.alloc(list.length * RECORD);
      list.forEach((i, k) => {
        const o = k * RECORD;
        buf.writeUInt32LE(t1[i], o);
        buf.writeUInt32LE(t2[i], o + 4);
        buf.writeUInt16LE(tmc[i] >>> 8, o + 8);
        buf.writeUInt8(tmc[i] & 255, o + 10);
        buf.writeUInt32LE(tw[i], o + 12);
        buf.writeUInt32LE(td[i], o + 16);
        buf.writeUInt32LE(tb[i], o + 20);
      });
      appendFileSync(join(tmp, `${s}.bin`), buf);
    });
    tmc.fill(0);
    tw.fill(0);
    td.fill(0);
    tb.fill(0);
    filled = 0;
  };

  const counter = { games: 0 };
  let games = 0;
  let skipped = 0;
  const started = Date.now();
  let lastLog = started;
  const unzst = (zlib as unknown as { createZstdDecompress: (o: object) => NodeJS.ReadWriteStream }).createZstdDecompress({
    // (Lichess's frames want a bigger window than the default allows.)
    params: { [(zlib.constants as unknown as Record<string, number>).ZSTD_d_windowLogMax]: 31 },
  });
  const bytes = Readable.from(withoutSkippableFrames(sourceBytes(src, log))).pipe(unzst) as unknown as AsyncIterable<Buffer>;
  log(`Reading ${src}, one game in ${sample}…`);
  for await (const { headers: h, movetext } of sampledGames(bytes, sample, counter, limit)) {
    const r = RESULT_INDEX[h.Result ?? '*'];
    const we = Number(h.WhiteElo);
    const be = Number(h.BlackElo);
    if (r === undefined || !(we > 0) || !(be > 0) || (h.Variant && h.Variant !== 'Standard') || h.FEN) {
      skipped++;
      continue;
    }
    const cell = cellOf(bandIndex(we, be), speedOf(h.Event, h.TimeControl));
    const sans = movetextSans(movetext, maxPly);
    const pos = Chess.default();
    let ply = 0;
    for (; ply < sans.length; ply++) {
      const move = parseSan(pos, sans[ply]);
      if (!move || !('from' in move)) break;
      const [h1, h2] = hashParts(keyOf(pos));
      add(h1, h2, moveCode(stdUci(pos, move)) * 256 + cell, r);
      pos.play(move);
    }
    if (!ply) {
      skipped++;
      continue;
    }
    games++;
    if (filled > MAX_FILL) flush();
    if (Date.now() - lastLog > 10_000) {
      lastLog = Date.now();
      const secs = (lastLog - started) / 1000;
      const left = inMonth ? ((Math.min(inMonth, limit ?? Infinity) - counter.games) / (counter.games / secs)) / 60 : 0;
      log(`  ${counter.games.toLocaleString()} games of the month read, ${games.toLocaleString()} counted (${Math.round(games / secs).toLocaleString()}/s)${left > 0 ? `, ~${Math.ceil(left)} min left` : ''}`);
    }
  }
  flush();
  log(`Read ${counter.games.toLocaleString()} games of the month; counted ${games.toLocaleString()} (${skipped.toLocaleString()} skipped: no result, unrated, another variant or no moves).`);

  // ---------------------------------------------------------------- pass 2: position files
  let positions = 0;
  let biggest = 0;
  let bytesOut = 0;
  for (let s = 0; s < SUPER; s++) {
    const path = join(tmp, `${s}.bin`);
    const byPos = new Map<string, Map<number, number[]>>();
    if (existsSync(path)) {
      const buf = readFileSync(path);
      for (let o = 0; o + RECORD <= buf.length; o += RECORD) {
        const hex = hexOf(buf.readUInt32LE(o), buf.readUInt32LE(o + 4));
        const mc = buf.readUInt16LE(o + 8) * 256 + buf.readUInt8(o + 10);
        let moves = byPos.get(hex);
        if (!moves) byPos.set(hex, (moves = new Map()));
        let c = moves.get(mc);
        if (!c) moves.set(mc, (c = [0, 0, 0]));
        c[0] += buf.readUInt32LE(o + 12);
        c[1] += buf.readUInt32LE(o + 16);
        c[2] += buf.readUInt32LE(o + 20);
      }
      unlinkSync(path);
    }
    const files = new Map<number, LichessIndexFile>();
    for (let shard = s; shard < shards; shard += SUPER) files.set(shard, { v: LICHESS_INDEX_FORMAT, p: {} });
    for (const [hex, moves] of byPos) {
      let total = 0;
      for (const c of moves.values()) total += c[0] + c[1] + c[2];
      if (total < minGames) continue;
      const byMove = new Map<number, { n: number; counts: number[] }>();
      for (const [mc, c] of [...moves].sort((a, b) => a[0] - b[0])) {
        const code = Math.floor(mc / 256);
        let m = byMove.get(code);
        if (!m) byMove.set(code, (m = { n: 0, counts: [] }));
        m.counts.push(mc % 256, c[0], c[1], c[2]);
        m.n += c[0] + c[1] + c[2];
      }
      const stored: StoredMove[] = [...byMove].sort((a, b) => b[1].n - a[1].n).map(([code, m]) => [codeUci(code), m.counts]);
      files.get(shardOfParts(parseInt(hex.slice(0, 8), 16), shards))!.p[hex] = stored;
      positions++;
    }
    for (const [shard, content] of files) {
      const data = zlib.gzipSync(JSON.stringify(content), { level: 9 });
      biggest = Math.max(biggest, data.length);
      bytesOut += data.length;
      writeFileSync(join(out, `host-${shard % hosts.length}`, 'p', `${shard}.bin`), data);
    }
    if (s % 32 === 31) log(`  positions: ${Math.round(((s + 1) / SUPER) * 100)}%`);
  }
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
    `Wrote ${shards.toLocaleString()} files over ${hosts.length} sites to ${out}: ${positions.toLocaleString()} positions, ${(bytesOut / 1e6).toFixed(0)} MB (largest file ${(biggest / 1e3).toFixed(0)} KB), in ${Math.round((Date.now() - started) / 60000)} min.`,
  );
  return manifest;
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
  const hosts = opt('--hosts')?.split(',') ?? DEFAULT_HOSTS;
  const out = opt('--out') ?? join(here, 'lichess-dist');
  (async () => {
    const latest = monthArg ? undefined : await latestMonth();
    const month = monthArg ?? latest!.month;
    const games = latest?.games ?? (await monthGames(month));
    await runLichessExport({ input: args[0], month, out, sample, maxPly, minGames, shards, hosts, monthGames: games, limit, headersFile: join(here, 'lichess_headers') });
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
