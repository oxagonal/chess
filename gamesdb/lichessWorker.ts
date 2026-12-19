/**
 * A worker thread of the Lichess export (gamesdb/lichess.ts; the counting is in gamesdb/lichessCount.ts).
 *
 * Pass 1 (`games` messages): plays each game's first moves and counts them in its own table, which goes to its
 * own temporary files (`<tmp>/w<id>-<group>.bin`) whenever it fills up. Pass 2 (`build` messages): adds up one
 * super group from every worker's files and writes its position files.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { stdUci } from '../src/lib/chess';
import { movetextSans } from './export';
import { moveCode } from './positions';
import { keyHash } from './fastKey';
import { buildSuper, CountTable, flushTable, gameCell, parseGame } from './lichessCount';

export interface WorkerSetup {
  id: number;
  /** All the workers (their temporary files are read back in pass 2). */
  workers: number;
  tmp: string;
  out: string;
  hosts: number;
  shards: number;
  maxPly: number;
  minGames: number;
  /** log2 of the counting table's slots (24 bits ≈ 384 MB of table). */
  tableBits: number;
}

export type ToWorker = { type: 'games'; buf: Uint8Array } | { type: 'finish' } | { type: 'build'; group: number };
export type FromWorker =
  | { type: 'ack'; games: number; skipped: number; tmpBytes: number }
  | { type: 'finished'; tmpBytes: number }
  | { type: 'built'; group: number; positions: number; bytes: number; biggest: number; files: number }
  | { type: 'error'; message: string };

const setup = workerData as WorkerSetup;
const table = new CountTable(setup.tableBits);
const marker = '\n[Event "';
let tmpBytes = 0;

const flush = () => {
  tmpBytes += flushTable(table, setup.shards, (group, chunk) => appendFileSync(join(setup.tmp, `w${setup.id}-${group}.bin`), chunk));
};

/** A batch of whole games, each starting with "\n[Event ". */
function count(buf: Uint8Array): { games: number; skipped: number } {
  const text = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString('utf8');
  let games = 0;
  let skipped = 0;
  let start = text.indexOf(marker);
  while (start >= 0) {
    const end = text.indexOf(marker, start + 1);
    const { headers, movetext } = parseGame(text.slice(start + 1, end < 0 ? text.length : end));
    start = end;
    const g = gameCell(headers);
    if (!g) {
      skipped++;
      continue;
    }
    const sans = movetextSans(movetext, setup.maxPly);
    const pos = Chess.default();
    let ply = 0;
    for (; ply < sans.length; ply++) {
      const move = parseSan(pos, sans[ply]);
      if (!move || !('from' in move)) break;
      const [h1, h2] = keyHash(pos);
      table.add(h1, h2, moveCode(stdUci(pos, move)) * 256 + g.cell, g.r);
      pos.play(move);
    }
    if (!ply) {
      skipped++;
      continue;
    }
    games++;
    if (table.full) flush();
  }
  return { games, skipped };
}

function build(group: number) {
  const paths = Array.from({ length: setup.workers }, (_, w) => join(setup.tmp, `w${w}-${group}.bin`)).filter((p) => existsSync(p));
  const r = buildSuper(
    paths.map((p) => readFileSync(p)),
    group,
    setup.shards,
    setup.minGames,
  );
  for (const [shard, data] of r.files) writeFileSync(join(setup.out, `host-${shard % setup.hosts}`, 'p', `${shard}.bin`), data);
  for (const p of paths) unlinkSync(p);
  return { positions: r.positions, bytes: r.bytes, biggest: r.biggest, files: r.files.length };
}

const reply = (m: FromWorker) => parentPort!.postMessage(m);
parentPort!.on('message', (m: ToWorker) => {
  try {
    if (m.type === 'games') reply({ type: 'ack', ...count(m.buf), tmpBytes });
    else if (m.type === 'finish') {
      if (table.filled) flush();
      reply({ type: 'finished', tmpBytes });
    } else reply({ type: 'built', group: m.group, ...build(m.group) });
  } catch (e) {
    reply({ type: 'error', message: (e as Error).stack ?? String(e) });
  }
});
