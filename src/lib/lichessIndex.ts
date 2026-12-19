/**
 * Our own copy of the Lichess opening explorer: a month of rated Lichess games (Lichess's open database,
 * public domain; every game, or one in `sample`), counted position by position for every rating band and
 * speed the explorer has, built by gamesdb/lichess.ts and deployed as static sites (gamesdb/LICHESS.md).
 * Coverage runs and the Lichess tab read it first: no login, no rate limit, files fetched in parallel.
 * Positions it doesn't have (rarer than its minimum, or deeper than its last ply) still come from the live
 * explorer.
 *
 * This is the format both sides share. The number of files and the sites they're spread over are in the
 * manifest, so a rebuild can change them without an app update.
 */
import { LICHESS_BANDS } from './ratings';
import { hashParts, hexOf, type StoredMove } from './otbExplorer';
import { playUci, posFromFen } from './chess';
import type { MoveStat, PositionStats } from './types';

export const LICHESS_INDEX_FORMAT = 1;
/** The Lichess explorer's speeds, in its order. */
export const LICHESS_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'] as const;
export type LichessSpeed = (typeof LICHESS_SPEEDS)[number];

/** The rating band of a game, as the Lichess explorer files it: by the average of the two ratings. */
export function bandIndex(whiteElo: number, blackElo: number): number {
  const avg = (whiteElo + blackElo) / 2;
  let i = 0;
  for (let b = 0; b < LICHESS_BANDS.length; b++) if (avg >= LICHESS_BANDS[b]) i = b;
  return i;
}

/**
 * A game's speed, from its event ("Rated Blitz game", "Rated Rapid tournament …") or else its time control,
 * the way Lichess works it out: the base time plus 40 increments.
 */
export function speedOf(event: string | undefined, timeControl: string | undefined): number {
  const e = (event ?? '').toLowerCase();
  // (UltraBullet first: "bullet" is in its name too.)
  for (const [i, s] of LICHESS_SPEEDS.entries()) if (e.includes(s.toLowerCase())) return i;
  const tc = timeControl ?? '';
  if (!tc || tc === '-') return LICHESS_SPEEDS.indexOf('correspondence');
  const [base, inc] = tc.split('+').map(Number);
  const est = (base || 0) + 40 * (inc || 0);
  return est < 30 ? 0 : est < 180 ? 1 : est < 480 ? 2 : est < 1500 ? 3 : 4;
}

/** One number for a rating band and speed. */
export const cellOf = (band: number, speed: number) => band * LICHESS_SPEEDS.length + speed;
export const cellParts = (cell: number) => ({ band: Math.floor(cell / LICHESS_SPEEDS.length), speed: cell % LICHESS_SPEEDS.length });

export interface LichessIndexManifest {
  format: number;
  /** The month the games are from ("2026-11"), and the release (changes with every deploy: on every URL). */
  month: string;
  release: string;
  source: string;
  sourceUrl: string;
  license: string;
  /** Games in the month, games counted (all of them, or one in `sample`), positions kept. */
  monthGames: number;
  sample: number;
  games: number;
  positions: number;
  maxPly: number;
  minGames: number;
  /** Position files (p/<n>.bin), and the sites holding them: file n is on hosts[n % hosts.length]. */
  shards: number;
  hosts: string[];
  builtAt: string;
}

/** A position's fingerprint (as the over-the-board explorer's) and the file it's in. */
export function positionFile(key: string, shards: number): { hash: string; shard: number } {
  const [h1, h2] = hashParts(key);
  return { hash: hexOf(h1, h2), shard: shardOfParts(h1, shards) };
}
export const shardOfParts = (h1: number, shards: number) => (h1 >>> 8) % shards;
export const hostOf = (m: Pick<LichessIndexManifest, 'hosts'>, shard: number) => m.hosts[shard % m.hosts.length];

export interface LichessIndexFile {
  v: number;
  p: Record<string, StoredMove[]>;
}

export interface LichessIndexFilter {
  /** Lower bounds of the rating bands (LICHESS_BANDS values); empty: all. */
  ratings: readonly number[];
  /** Speeds; empty: all. */
  speeds: readonly string[];
}

/** A stored position's moves, counted for the bands and speeds asked for, as the explorer reads them (most played first). */
export function indexStats(key: string, moves: readonly StoredMove[] | undefined, f: LichessIndexFilter): PositionStats {
  const bands = new Set(f.ratings.map((r) => LICHESS_BANDS.indexOf(r as (typeof LICHESS_BANDS)[number])));
  const speeds = new Set(f.speeds.map((s) => LICHESS_SPEEDS.indexOf(s as LichessSpeed)));
  const ok = (cell: number) => {
    const p = cellParts(cell);
    return (!bands.size || bands.has(p.band)) && (!speeds.size || speeds.has(p.speed));
  };
  const pos = posFromFen(key);
  const out: MoveStat[] = [];
  for (const [uci, counts] of moves ?? []) {
    let white = 0;
    let draws = 0;
    let black = 0;
    for (let i = 0; i + 3 < counts.length; i += 4) {
      if (!ok(counts[i])) continue;
      white += counts[i + 1];
      draws += counts[i + 2];
      black += counts[i + 3];
    }
    if (!white && !draws && !black) continue;
    const played = pos ? playUci(pos, uci) : undefined;
    out.push({ san: played?.san ?? uci, uci: played?.uci ?? uci, white, draws, black });
  }
  out.sort((a, b) => b.white + b.draws + b.black - (a.white + a.draws + a.black));
  const sum = (k: 'white' | 'draws' | 'black') => out.reduce((t, m) => t + m[k], 0);
  const white = sum('white');
  const draws = sum('draws');
  const black = sum('black');
  return { total: white + draws + black, white, draws, black, moves: out };
}
