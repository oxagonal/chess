import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { bandIndex, cellOf, cellParts, indexStats, positionFile, speedOf, type LichessIndexFile, type LichessIndexManifest } from '../lib/lichessIndex';
import { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { keyOf, playSan, posFromFen, startPos } from '../lib/chess';
import { hashParts } from '../lib/otbExplorer';
import { gameBatches, runLichessExport, withoutSkippableFrames } from '../../gamesdb/lichess';
import { buildSuper, CountTable, decodeChunks, encodeChunk, flushTable, SUPER } from '../../gamesdb/lichessCount';
import { keyHash } from '../../gamesdb/fastKey';

async function* chunks(bufs: Buffer[]) {
  for (const b of bufs) yield b;
}
async function collect(gen: AsyncIterable<Buffer>) {
  const out: Buffer[] = [];
  for await (const b of gen) out.push(b);
  return Buffer.concat(out);
}
const game = (id: string, we: number, be: number, event: string, result: string, moves: string) =>
  `[Event "${event}"]\n[Site "https://lichess.org/${id}"]\n[White "a"]\n[Black "b"]\n[Result "${result}"]\n[WhiteElo "${we}"]\n[BlackElo "${be}"]\n[TimeControl "180+0"]\n\n${moves} ${result}\n\n`;

describe('our Lichess explorer: the format', () => {
  it('files games by the average rating and the speed, as Lichess does', () => {
    expect(bandIndex(1450, 1590)).toBe(3); // 1520: the 1400 band
    expect(bandIndex(900, 950)).toBe(0);
    expect(bandIndex(2600, 2550)).toBe(8);
    expect(speedOf('Rated Blitz game', '180+0')).toBe(2);
    expect(speedOf('Rated UltraBullet tournament https://lichess.org/tournament/x', '15+0')).toBe(0);
    expect(speedOf('Rated Bullet game', '60+0')).toBe(1);
    expect(speedOf(undefined, '600+5')).toBe(3);
    expect(speedOf(undefined, '-')).toBe(5);
    expect(cellParts(cellOf(4, 3))).toEqual({ band: 4, speed: 3 });
  });

  it('counts a position for the bands and speeds asked for', () => {
    const key = keyOf(startPos());
    const moves: [string, number[]][] = [
      ['e2e4', [cellOf(4, 2), 5, 1, 4, cellOf(5, 2), 2, 0, 2, cellOf(4, 1), 10, 0, 10]],
      ['d2d4', [cellOf(4, 2), 3, 1, 1]],
    ];
    const s = indexStats(key, moves, { ratings: [1600], speeds: ['blitz'] });
    expect(s.total).toBe(15);
    expect(s.moves.map((m) => [m.san, m.white + m.draws + m.black])).toEqual([
      ['e4', 10],
      ['d4', 5],
    ]);
    expect(indexStats(key, moves, { ratings: [], speeds: [] }).total).toBe(39);
  });
});

describe('our Lichess explorer: reading the month', () => {
  it('takes out pzstd’s skippable frames, keeping the frames between them', async () => {
    const frame = (s: string) => Buffer.from(s);
    const skip = (n: number) => {
      const b = Buffer.alloc(12);
      b.writeUInt32LE(0x184d2a50, 0);
      b.writeUInt32LE(4, 4);
      b.writeUInt32LE(n, 8);
      return b;
    };
    const a = frame('AAAAA');
    const b = frame('BBB');
    const all = Buffer.concat([skip(a.length), a, skip(b.length), b]);
    // Split anywhere: the result is the frames back to back.
    for (const cut of [1, 5, 12, 13, 20]) {
      const out = await collect(withoutSkippableFrames(chunks([all.subarray(0, cut), all.subarray(cut)])));
      expect(out.toString()).toBe('AAAAABBB');
    }
  });

  it('cuts the month into batches of whole games, keeping one game in N', async () => {
    const pgn = Buffer.from([1, 2, 3, 4, 5, 6, 7].map((i) => game(`g${i}`, 1500, 1500, 'Rated Blitz game', '1-0', '1. e4 e5')).join(''));
    const sites = (batches: Buffer[]) => batches.flatMap((b) => [...b.toString().matchAll(/lichess\.org\/(g\d)/g)].map((m) => m[1]));
    for (const cut of [1, 100, 333]) {
      const input = [pgn.subarray(0, cut), pgn.subarray(cut)];
      // Small batches: every game whole, in its batch, once.
      const all: Buffer[] = [];
      const counter = { games: 0 };
      for await (const b of gameBatches(chunks(input), 1, counter, Infinity, 50)) {
        expect(b.toString().startsWith('\n[Event "')).toBe(true);
        all.push(b);
      }
      expect(counter.games).toBe(7);
      expect(sites(all)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7']);
      // One in 3: games 1, 4, 7 (every game still counted as read).
      const some: Buffer[] = [];
      const c3 = { games: 0 };
      for await (const b of gameBatches(chunks(input), 3, c3, Infinity, 50)) some.push(b);
      expect(c3.games).toBe(7);
      expect(sites(some)).toEqual(['g1', 'g4', 'g7']);
      // The first 4 games only.
      const first: Buffer[] = [];
      const c4 = { games: 0 };
      for await (const b of gameBatches(chunks(input), 1, c4, 4, 50)) first.push(b);
      expect(sites(first)).toEqual(['g1', 'g2', 'g3', 'g4']);
    }
  });

  it("fingerprints positions straight from the board, as the app's keys do", () => {
    const check = (pos: Chess) => expect(keyHash(pos)).toEqual(hashParts(keyOf(pos)));
    // Whole games through castling (one side, then the other), en passant, promotion and a rook taken at home.
    const lines = [
      'e4 c5 e5 d5 exd6 Nc6 Nf3 Bg4 Be2 Qd7 O-O O-O-O',
      'd4 e5 dxe5 f6 exf6 Nc6 fxg7 Bd6 gxh8=Q Kf8 Qxg8+ Kxg8',
      'Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d3 d6 Nh4 Nh5 Nf5 Nf4 Nxg7 Nxg2 Nh5 Nh4 Kh1 Kh8',
      'e4 e5 Nf3 Nf6 Ng5 Ng4 Nxf7 Nxf2 Nxh8 Nxh1 d3 d6 Be3 Be6 Nc3 Nc6 Qd2 Qd7',
    ];
    for (const line of lines) {
      let pos = startPos();
      check(pos);
      for (const san of line.split(' ')) {
        const played = playSan(pos, san);
        expect(played, san).toBeDefined();
        pos = played!.pos;
        check(pos);
      }
    }
    // En passant written only when a capture there is legal: here the pawn on e5 is pinned along the rank.
    const pinned = posFromFen('8/8/8/K2pP2r/8/8/8/7k w - d6 0 1')!;
    expect(keyOf(pinned).endsWith(' -')).toBe(true);
    check(pinned);
    const open = posFromFen('8/8/8/3pP3/8/8/8/K6k w - d6 0 1')!;
    expect(keyOf(open).endsWith(' d6')).toBe(true);
    check(open);
    // Rights only on some corners, and Chess960 rights (written by makeCastlingFen itself).
    check(posFromFen('r3k2r/8/8/8/8/8/8/R3K2R w Kq - 0 1')!);
    check(posFromFen('bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNRKR w HFhf - 2 9')!);
    // Random games, to the end.
    let seed = 7;
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n);
    for (let g = 0; g < 40; g++) {
      const pos = Chess.default();
      for (let ply = 0; ply < 200 && !pos.isEnd(); ply++) {
        const moves = [...pos.allDests()].flatMap(([from, tos]) => [...tos].map((to) => ({ from, to })));
        const m = moves[rnd(moves.length)];
        const promo = pos.board.pawn.has(m.from) && (m.to >> 3 === 7 || m.to >> 3 === 0);
        pos.play(promo ? { ...m, promotion: (['queen', 'knight', 'rook', 'bishop'] as const)[rnd(4)] } : m);
        check(pos);
      }
    }
  });

  it('keeps counts in compact temporary chunks and reads them back', () => {
    const n = 5;
    const c = {
      h1: Uint32Array.from([5, 5, 0xffffffff, 1000, 7]),
      h2: Uint32Array.from([1, 1, 2, 3, 0xfffffffe]),
      mc: Uint32Array.from([300, 301, 8388607, 256, 4096]),
      w: Uint32Array.from([1, 0, 0, 200, 3_000_000]),
      d: Uint32Array.from([0, 1, 0, 0, 1]),
      b: Uint32Array.from([0, 0, 1, 129, 0]),
    };
    const order = [4, 0, 1, 3, 2]; // by h1
    const back = decodeChunks([Buffer.concat([encodeChunk(c, order), encodeChunk(c, [3])])]);
    expect(back.h1.length).toBe(n + 1);
    for (const [k, i] of [...order, 3].entries()) {
      expect([back.h1[k], back.h2[k], back.mc[k], back.w[k], back.d[k], back.b[k]]).toEqual([c.h1[i], c.h2[i], c.mc[i], c.w[i], c.d[i], c.b[i]]);
    }
  });

  it('adds up the same position from several flushes and workers, then keeps positions with enough games', () => {
    const shards = 512;
    const files: Buffer[][] = Array.from({ length: SUPER }, () => []);
    const write = (g: number, chunk: Buffer) => files[g].push(chunk);
    const [s1, s2] = hashParts(keyOf(startPos()));
    const other = hashParts('another position');
    // Two "workers", each flushing twice: 1.e4 (two cells), 1.d4, and a position seen only twice.
    for (const worker of [0, 1]) {
      for (const flush of [0, 1]) {
        const t = new CountTable(8);
        t.add(s1, s2, 1804 * 256 + 20, worker); // e2e4 (moveCode 1804), cell 20: White won / drawn
        t.add(s1, s2, 1804 * 256 + 21, 2);
        if (flush) t.add(s1, s2, 1739 * 256 + 20, 0); // d2d4 (moveCode 1739)
        if (worker === 0) t.add(other[0], other[1], 1000 * 256 + 3, 0);
        flushTable(t, shards, write);
        expect(t.filled).toBe(0);
      }
    }
    const group = (s1 >>> 8) % shards % SUPER;
    const r = buildSuper(files[group], group, shards, 3);
    const file = r.files.find(([shard]) => shard === (s1 >>> 8) % shards)!;
    const content = JSON.parse(zlib.gunzipSync(file[1]).toString()) as LichessIndexFile;
    expect(content.p[positionFile(keyOf(startPos()), shards).hash]).toEqual([
      ['e2e4', [20, 2, 2, 0, 21, 0, 0, 4]],
      ['d2d4', [20, 2, 0, 0]],
    ]);
    // Seen twice in all: under the minimum of 3.
    const og = (other[0] >>> 8) % shards % SUPER;
    const ro = buildSuper(files[og], og, shards, 3);
    expect(ro.files.every(([, data]) => !zlib.gunzipSync(data).toString().includes(positionFile('another position', shards).hash))).toBe(true);
  });

  const zstd = (zlib as { zstdCompressSync?: (b: Buffer) => Buffer }).zstdCompressSync;
  it.skipIf(!zstd)('exports a month into position files across the sites', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lichess-'));
    try {
      const games = [
        game('a1', 1650, 1700, 'Rated Blitz game', '1-0', '1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:03:00] } 2. Nf3 Nc6'),
        game('a2', 1650, 1700, 'Rated Blitz game', '0-1', '1. e4 c5 2. Nf3'),
        game('a3', 1810, 1790, 'Rated Rapid game', '1/2-1/2', '1. e4 e5 2. Bc4'),
        game('a4', 1200, 1250, 'Rated Blitz game', '1-0', '1. d4 d5'),
        game('a5', 1500, 1500, 'Rated Blitz game', '*', '1. e4 e5'),
      ].join('');
      const file = join(dir, 'month.pgn.zst');
      writeFileSync(file, zstd!(Buffer.from(games)));
      const out = join(dir, 'out');
      const m = await runLichessExport({ input: file, month: '2026-11', out, sample: 1, minGames: 2, shards: 8, hosts: ['https://x0', 'https://x1'], log: () => undefined });
      expect(m).toMatchObject({ games: 4, sample: 1, hosts: ['https://x0', 'https://x1'] });
      // Each site has its files and the manifest.
      expect(readdirSync(join(out, 'host-0', 'p')).length + readdirSync(join(out, 'host-1', 'p')).length).toBe(8);
      const manifest = JSON.parse(readFileSync(join(out, 'host-1', 'manifest.json'), 'utf8')) as LichessIndexManifest;
      expect(manifest.positions).toBe(m.positions);
      // The start position: 1.e4 three times (two in the 1600 band's blitz, one 1800 rapid), 1.d4 once.
      const read = (key: string) => {
        const { hash, shard } = positionFile(key, 8);
        const f = JSON.parse(zlib.gunzipSync(readFileSync(join(out, `host-${shard % 2}`, 'p', `${shard}.bin`))).toString()) as LichessIndexFile;
        return f.p[hash];
      };
      const start = indexStats(keyOf(startPos()), read(keyOf(startPos())), { ratings: [], speeds: [] });
      expect(start.moves.map((x) => [x.san, x.white, x.draws, x.black])).toEqual([
        ['e4', 1, 1, 1],
        ['d4', 1, 0, 0],
      ]);
      expect(indexStats(keyOf(startPos()), read(keyOf(startPos())), { ratings: [1600], speeds: ['blitz'] }).total).toBe(2);
      // After 1.e4 e5 (two games): kept. After 1.e4 c5 (one game, under the minimum of 2): left out.
      const e4e5 = playSan(playSan(startPos(), 'e4')!.pos, 'e5')!.pos;
      const e4c5 = playSan(playSan(startPos(), 'e4')!.pos, 'c5')!.pos;
      expect(read(keyOf(e4e5))).toBeDefined();
      expect(read(keyOf(e4c5))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it.skipIf(!zstd)('counts the same whatever the threads and however often their tables are written out', async () => {
    // Random games from a few openings, so positions repeat (and transpose) across games.
    let seed = 11;
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n);
    const openings = ['e4 e5 Nf3 Nc6', 'd4 d5 c4 e6', 'e4 c5 Nf3 d6', 'Nf3 d5 g3 Nf6'];
    const games: string[] = [];
    for (let g = 0; g < 300; g++) {
      let pos = startPos();
      const sans = openings[rnd(4)].split(' ');
      for (const san of sans) pos = playSan(pos, san)!.pos;
      for (let ply = sans.length; ply < 30 + rnd(20) && !pos.isEnd(); ply++) {
        const moves = [...pos.allDests()].flatMap(([from, tos]) => [...tos].map((to) => ({ from, to })));
        const m = moves[rnd(Math.min(moves.length, 1 + rnd(4)))]; // mostly the first few moves: lines repeat
        const promo = pos.board.pawn.has(m.from) && (m.to >> 3 === 7 || m.to >> 3 === 0);
        const move = promo ? { ...m, promotion: 'queen' as const } : m;
        sans.push(makeSan(pos, move));
        pos.play(move);
      }
      const text = sans.map((san, i) => (i % 2 ? san : `${i / 2 + 1}. ${san}`)).join(' ');
      games.push(game(`r${g}`, 1000 + rnd(1500), 1000 + rnd(1500), ['Rated Blitz game', 'Rated Rapid game', 'Rated Bullet game'][rnd(3)], ['1-0', '0-1', '1/2-1/2'][rnd(3)], text));
    }
    const dir = mkdtempSync(join(tmpdir(), 'lichess-'));
    try {
      const file = join(dir, 'month.pgn.zst');
      writeFileSync(file, zstd!(Buffer.from(games.join(''))));
      const run = async (name: string, workers: number, tableBits: number) => {
        const out = join(dir, name);
        const m = await runLichessExport({ input: file, month: '2026-11', out, minGames: 2, shards: 512, hosts: ['https://x0', 'https://x1', 'https://x2'], workers, tableBits, log: () => undefined });
        const files = new Map<string, unknown>();
        for (let h = 0; h < 3; h++) for (const f of readdirSync(join(out, `host-${h}`, 'p'))) files.set(f, JSON.parse(zlib.gunzipSync(readFileSync(join(out, `host-${h}`, 'p', f))).toString()));
        return { m, files };
      };
      const one = await run('one', 1, 20); // one thread, one table: never written out before the end
      const many = await run('many', 3, 7); // three threads, 128-slot tables: written out every few games
      expect(one.m.games).toBe(300);
      expect(many.m.positions).toBe(one.m.positions);
      expect(one.m.positions).toBeGreaterThan(100);
      expect(many.files.size).toBe(512);
      for (const [f, content] of one.files) expect(many.files.get(f), f).toEqual(content);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
