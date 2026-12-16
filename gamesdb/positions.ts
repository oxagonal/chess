/**
 * Exports Lumbra's Gigabase into the over-the-board opening explorer and the structure index
 * (src/lib/otbExplorer.ts is the format; POSITIONS.md the how-to) — run on your computer, from the same
 * PGN or Scid 5 download as the games database (gamesdb/export.ts):
 *
 *   npm run export:positions -- --release 2026-11-11 path/to/LumbrasGigaBase_OTB.si5
 *
 * Pass 1 plays every game's first moves and counts each position's moves, by rating band, years and
 * time control, in memory; whenever that gets big the counts go to 256 temporary files (by the file
 * the position will be in). Games between two players rated 2200 or more also go to the structure index,
 * at the main pawn structure they reached. Pass 2 adds up each temporary file, drops positions with
 * fewer than 3 games, and writes the position files; pass 3 the structure files.
 */
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Chess, normalizeMove, type Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import type { Move } from 'chessops/types';
import { keyOf, stdUci } from '../src/lib/chess';
import { timeClassOf } from '../src/lib/gamesdb';
import { heldStructures, structureKey } from '../src/lib/structureKey';
import {
  cellOf,
  hashParts,
  hexOf,
  MAX_PLY,
  MIN_GAMES,
  OTB_EXPLORER_FORMAT,
  ratingBand,
  SHARDS,
  shardOfParts,
  STRUCTURE_FILES,
  STRUCTURE_MIN_ELO,
  structureFileOf,
  timeClassIndex,
  yearBand,
  type OtbExplorerManifest,
  type PositionShard,
  type StoredMove,
  type StructureFile,
  type StructureGame,
} from '../src/lib/otbExplorer';
import { dateNumber, encodeUcis, movetextSans, readPgnFile, readScid5 } from './export';

/** Temporary files (each holds the positions of SHARDS / SUPER position files). */
const SUPER = 256;
/** Counts kept in memory before they go to the temporary files. */
const FLUSH_ENTRIES = Number(process.env.POSITIONS_FLUSH) || 3_000_000;
/** One count in a temporary file: fingerprint (2 × 4 bytes), move, cell, then White wins, draws, Black wins. */
const RECORD = 24;
/** Structures are looked for this far into a game (lib/structureKey looks up to ply 60). */
const STRUCTURE_PLIES = 60;

const PROMOS = ['q', 'n', 'b', 'r'];
const sq = (name: string) => name.charCodeAt(0) - 97 + (name.charCodeAt(1) - 49) * 8;
const sqName = (s: number) => String.fromCharCode(97 + (s & 7), 49 + (s >> 3));
/** A move in 15 bits: from, to, promotion (0 none, 1 queen, 2 knight, 3 bishop, 4 rook). */
export function moveCode(uci: string): number {
  return sq(uci) | (sq(uci.slice(2)) << 6) | ((uci.length > 4 ? PROMOS.indexOf(uci[4]) + 1 : 0) << 12);
}
export function codeUci(code: number): string {
  const promo = code >> 12;
  return sqName(code & 63) + sqName((code >> 6) & 63) + (promo ? PROMOS[promo - 1] : '');
}

/** The result as a count index: 0 White won, 1 drawn, 2 Black won (undefined: unknown, not counted). */
const RESULT_INDEX: Record<string, 0 | 1 | 2> = { '1-0': 0, '1/2-1/2': 1, '½-½': 1, '0-1': 2 };
const STRUCTURE_RESULT = [1, 3, 2] as const;

export interface PositionsOptions {
  inputs: string[];
  out: string;
  release: string;
  headersFile?: string;
  sinceYear?: number;
  maxPly?: number;
  minGames?: number;
  structureMinElo?: number;
  log?: (msg: string) => void;
}

/** A game's next move (ply `i`), if it's legal: from its UCI moves (the Scid 5 reader) or its SAN. */
function nextMove(pos: Position, moves: { sans?: string[]; ucis?: string[] }, i: number): Move | undefined {
  let move: Move | undefined;
  if (moves.ucis) {
    const raw = parseUci(moves.ucis[i]);
    move = raw && normalizeMove(pos, raw);
    if (move && !pos.isLegal(move)) return undefined;
  } else move = parseSan(pos, moves.sans![i]);
  return move && 'from' in move ? move : undefined;
}

export async function runPositions({
  inputs,
  out,
  release,
  headersFile,
  sinceYear,
  maxPly = MAX_PLY,
  minGames = MIN_GAMES,
  structureMinElo = STRUCTURE_MIN_ELO,
  log = console.log,
}: PositionsOptions): Promise<OtbExplorerManifest> {
  const tmp = join(out, '.tmp');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  mkdirSync(join(out, 'p'));
  mkdirSync(join(out, 's'));

  // ---------------------------------------------------------------- pass 1
  /** "h1,h2,move,cell" → [h1, h2, move, cell, White wins, draws, Black wins]. */
  let counts = new Map<string, number[]>();
  const flushCounts = () => {
    const bySuper: number[][][] = Array.from({ length: SUPER }, () => []);
    for (const c of counts.values()) bySuper[shardOfParts(c[0]) % SUPER].push(c);
    bySuper.forEach((list, s) => {
      if (!list.length) return;
      const buf = Buffer.alloc(list.length * RECORD);
      list.forEach((c, i) => {
        const o = i * RECORD;
        buf.writeUInt32LE(c[0], o);
        buf.writeUInt32LE(c[1], o + 4);
        buf.writeUInt16LE(c[2], o + 8);
        buf.writeUInt8(c[3], o + 10);
        buf.writeUInt32LE(c[4], o + 12);
        buf.writeUInt32LE(c[5], o + 16);
        buf.writeUInt32LE(c[6], o + 20);
      });
      appendFileSync(join(tmp, `${s}.bin`), buf);
    });
    counts = new Map();
  };
  const structureLines: string[][] = Array.from({ length: SUPER }, () => []);
  let structureBuffered = 0;
  const flushStructures = () => {
    structureLines.forEach((lines, s) => {
      if (lines.length) appendFileSync(join(tmp, `s${s}.ndjson`), lines.join('\n') + '\n');
      structureLines[s] = [];
    });
    structureBuffered = 0;
  };

  const totalBytes = inputs.reduce((s, f) => s + statSync(f).size, 0);
  let readBytes = 0;
  let games = 0;
  let structureGames = 0;
  let skipped = 0;
  const started = Date.now();
  let lastLog = started;
  for (const file of inputs) {
    const source = /\.si5$/i.test(file) ? readScid5(file, log, () => (readBytes += 56), sinceYear) : readPgnFile(file, (n) => (readBytes += n));
    for await (const { headers: h, movetext, ucis } of source) {
      const r = RESULT_INDEX[h.Result ?? '*'];
      if (r === undefined || h.FEN || (h.SetUp && h.SetUp !== '0')) {
        skipped++;
        continue;
      }
      const date = dateNumber(h.Date);
      const year = Math.floor(date / 10000);
      if (sinceYear && year && year < sinceYear) {
        skipped++;
        continue;
      }
      const we = Number(h.WhiteElo) || 0;
      const be = Number(h.BlackElo) || 0;
      const tc = h.TimeControl && h.TimeControl !== '?' && h.TimeControl !== '-' ? h.TimeControl : '';
      const event = h.Event && h.Event !== '?' ? h.Event : '';
      const cell = cellOf(ratingBand(we, be), yearBand(year), timeClassIndex(timeClassOf(tc || event)));
      const strong = we >= structureMinElo && be >= structureMinElo;
      const moves = ucis ? { ucis } : { sans: movetextSans(movetext) };
      const played: string[] = [];
      const keys: string[] = [];
      const pos = Chess.default();
      const n = Math.min(strong ? Math.max(maxPly, STRUCTURE_PLIES) : maxPly, moves.ucis?.length ?? moves.sans!.length);
      let ply = 0;
      for (; ply < n; ply++) {
        const move = nextMove(pos, moves, ply);
        if (!move) break;
        const uci = stdUci(pos, move);
        if (ply < maxPly) {
          const [h1, h2] = hashParts(keyOf(pos));
          const code = moveCode(uci);
          const k = `${h1},${h2},${code},${cell}`;
          let c = counts.get(k);
          if (!c) counts.set(k, (c = [h1, h2, code, cell, 0, 0, 0]));
          c[4 + r]++;
        }
        played.push(uci);
        pos.play(move);
        // The structure after each move, for strong games (lib/structureKey reads them from ply 12).
        if (strong) keys.push(ply + 1 >= 12 ? structureKey(pos) : '');
      }
      if (!ply) {
        skipped++;
        continue;
      }
      games++;
      if (strong) {
        const main = heldStructures(keys).main;
        if (main) {
          const id = structureFileOf(main.key);
          const entry: StructureGame = [main.key, h.White?.trim() || '?', h.Black?.trim() || '?', we, be, date, STRUCTURE_RESULT[r], main.ply, event, encodeUcis(played).mv];
          const line = JSON.stringify([id, ...entry]);
          structureLines[id % SUPER].push(line);
          structureBuffered += line.length;
          structureGames++;
          if (structureBuffered > 64 * 1024 * 1024) flushStructures();
        }
      }
      if (counts.size > FLUSH_ENTRIES) flushCounts();
      if (Date.now() - lastLog > 10_000) {
        lastLog = Date.now();
        const rate = games / ((lastLog - started) / 1000);
        const eta = readBytes ? ((totalBytes - readBytes) / readBytes) * ((lastLog - started) / 1000) : 0;
        log(`  ${games.toLocaleString()} games (${Math.round(rate).toLocaleString()}/s), ${((100 * readBytes) / totalBytes).toFixed(1)}% read, ~${Math.ceil(eta / 60)} min left`);
      }
    }
  }
  flushCounts();
  flushStructures();
  log(`Read ${games.toLocaleString()} games (${skipped.toLocaleString()} skipped: unknown result, set-up position, no moves or older than --since); ${structureGames.toLocaleString()} in the structure index.`);

  // ---------------------------------------------------------------- pass 2: position files
  let positions = 0;
  let biggest = 0;
  let bytes = 0;
  const write = (path: string, content: unknown) => {
    const data = gzipSync(JSON.stringify(content), { level: 9 });
    if (data.length > 20 * 1024 * 1024) throw new Error(`${path} is ${(data.length / 1e6).toFixed(1)} MB — over the 20 MB safety limit`);
    biggest = Math.max(biggest, data.length);
    bytes += data.length;
    writeFileSync(join(out, path), data);
  };
  for (let s = 0; s < SUPER; s++) {
    const path = join(tmp, `${s}.bin`);
    /** Position fingerprint → move and cell (move × 256 + cell) → [White wins, draws, Black wins]. */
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
    const shards = new Map<number, PositionShard>();
    for (let shard = s; shard < SHARDS; shard += SUPER) shards.set(shard, { v: OTB_EXPLORER_FORMAT, p: {} });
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
      shards.get(parseInt(hex.slice(0, 5), 16) % SHARDS)!.p[hex] = stored;
      positions++;
    }
    for (const [shard, content] of shards) write(join('p', `${shard}.bin`), content);
    if (s % 32 === 31) log(`  positions: ${Math.round(((s + 1) / SUPER) * 100)}%`);
  }

  // ---------------------------------------------------------------- pass 3: structure files
  for (let s = 0; s < SUPER; s++) {
    const path = join(tmp, `s${s}.ndjson`);
    const byFile = new Map<number, StructureGame[]>();
    for (let id = s; id < STRUCTURE_FILES; id += SUPER) byFile.set(id, []);
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (!line) continue;
        const [id, ...entry] = JSON.parse(line) as [number, ...StructureGame];
        byFile.get(id)!.push(entry as StructureGame);
      }
      unlinkSync(path);
    }
    for (const [id, list] of byFile) {
      list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : b[3] + b[4] - (a[3] + a[4])));
      const content: StructureFile = { v: OTB_EXPLORER_FORMAT, g: list };
      write(join('s', `${id}.bin`), content);
    }
  }
  rmSync(tmp, { recursive: true, force: true });

  const manifest: OtbExplorerManifest = {
    format: OTB_EXPLORER_FORMAT,
    source: "Lumbra's Gigabase (OTB)",
    sourceUrl: 'https://lumbrasgigabase.com',
    license: 'CC BY-NC 4.0',
    release,
    games,
    positions,
    shards: SHARDS,
    maxPly,
    minGames,
    structureGames,
    structureFiles: STRUCTURE_FILES,
    structureMinElo,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (headersFile) copyFileSync(headersFile, join(out, '_headers'));
  log(
    `Wrote ${(SHARDS + STRUCTURE_FILES + 2).toLocaleString()} files to ${out}: ${positions.toLocaleString()} positions, ${(bytes / 1e6).toFixed(0)} MB (largest file ${(biggest / 1e6).toFixed(1)} MB), in ${Math.round((Date.now() - started) / 60000)} min.`,
  );
  return manifest;
}

// ---------------------------------------------------------------- command line
const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const release = opt('--release');
  const out = opt('--out') ?? join(here, 'positions-dist');
  const since = opt('--since');
  const maxPly = opt('--max-ply');
  const minGames = opt('--min-games');
  const elo = opt('--structure-elo');
  if (!release || !args.length) {
    console.error(
      'Usage: npm run export:positions -- --release <Gigabase version, e.g. 2026-11-11> [--since <year>] [--max-ply 30] [--min-games 3] [--structure-elo 2200] [--out gamesdb/positions-dist] <file.si5 | file.pgn> [more …]',
    );
    process.exit(1);
  }
  runPositions({
    inputs: args,
    out,
    release,
    sinceYear: since ? Number(since) : undefined,
    maxPly: maxPly ? Number(maxPly) : undefined,
    minGames: minGames ? Number(minGames) : undefined,
    structureMinElo: elo ? Number(elo) : undefined,
    headersFile: join(here, 'positions_headers'),
  }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
