import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { bandIndex, cellOf, cellParts, indexStats, positionFile, speedOf, type LichessIndexFile, type LichessIndexManifest } from '../lib/lichessIndex';
import { keyOf, playSan, startPos } from '../lib/chess';
import { runLichessExport, sampledGames, withoutSkippableFrames } from '../../gamesdb/lichess';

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

  it('keeps one game in N, reading only those', async () => {
    const pgn = Buffer.from([1, 2, 3, 4, 5].map((i) => game(`g${i}`, 1500, 1500, 'Rated Blitz game', '1-0', '1. e4 e5')).join(''));
    const counter = { games: 0 };
    const got: string[] = [];
    for await (const g of sampledGames(chunks([pgn.subarray(0, 100), pgn.subarray(100)]), 2, counter)) got.push(g.headers.Site);
    expect(counter.games).toBe(5);
    expect(got).toEqual(['https://lichess.org/g1', 'https://lichess.org/g3', 'https://lichess.org/g5']);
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
});
