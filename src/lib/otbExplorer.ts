/**
 * The over-the-board opening explorer: Lumbra's Gigabase counted position by position, built on your
 * computer by gamesdb/positions.ts and deployed as a static site of its own (gamesdb/POSITIONS.md). This
 * is the format both sides share: how a position is found (a 64-bit fingerprint of its key, the file it's
 * in) and what's stored for it (each move's wins, draws and losses for every mix of rating band, years and
 * time control that has games), and how the app reads it back with your filters.
 */
import { playUci, posFromFen } from './chess';
import type { MoveStat, PositionStats } from './types';

export const OTB_EXPLORER_FORMAT = 1;
/** Files the positions are spread over (a static site holds at most 20,000). */
export const SHARDS = 16384;
/** Positions this deep at most (plies). */
export const MAX_PLY = 30;
/** Positions with fewer games than this are left out. */
export const MIN_GAMES = 3;

/** Rating bands, by the average of both players' Elo (the last: no rating known). */
export const RATING_BANDS: { label: string; min: number }[] = [
  { label: 'Under 1800', min: 0 },
  { label: '1800–1999', min: 1800 },
  { label: '2000–2199', min: 2000 },
  { label: '2200–2399', min: 2200 },
  { label: '2400–2599', min: 2400 },
  { label: '2600+', min: 2600 },
  { label: 'Unrated', min: -1 },
];
/** Year bands (the last: year unknown). */
export const YEAR_BANDS: { label: string; from: number; to: number }[] = [
  { label: '2000–2009', from: 2000, to: 2009 },
  { label: '2010–2014', from: 2010, to: 2014 },
  { label: '2015–2019', from: 2015, to: 2019 },
  { label: '2020–2022', from: 2020, to: 2022 },
  { label: '2023 on', from: 2023, to: 9999 },
  { label: 'Unknown', from: 0, to: 0 },
];
export const TIME_CLASSES = ['classical', 'rapid', 'blitz'] as const;
export type OtbTimeClass = (typeof TIME_CLASSES)[number];

export function ratingBand(whiteElo: number, blackElo: number): number {
  if (!(whiteElo > 0) || !(blackElo > 0)) return RATING_BANDS.length - 1;
  const avg = (whiteElo + blackElo) / 2;
  let i = 0;
  for (let b = 0; b < RATING_BANDS.length - 1; b++) if (avg >= RATING_BANDS[b].min) i = b;
  return i;
}
export function yearBand(year: number): number {
  const i = YEAR_BANDS.findIndex((b) => b.from && year >= b.from && year <= b.to);
  return i < 0 ? YEAR_BANDS.length - 1 : i;
}
export function timeClassIndex(tc: string): number {
  const i = TIME_CLASSES.indexOf(tc === 'bullet' ? 'blitz' : (tc as OtbTimeClass));
  return i < 0 ? 0 : i;
}
/** One number for a rating band, year band and time control. */
export function cellOf(rating: number, year: number, time: number): number {
  return (rating * YEAR_BANDS.length + year) * TIME_CLASSES.length + time;
}
export function cellParts(cell: number): { rating: number; year: number; time: number } {
  const time = cell % TIME_CLASSES.length;
  const rest = (cell - time) / TIME_CLASSES.length;
  return { rating: Math.floor(rest / YEAR_BANDS.length), year: rest % YEAR_BANDS.length, time };
}

/** A position's fingerprint: 64-bit FNV-1a of its key (board, side, castling, en passant), as 16 hex digits. */
export function positionHash(key: string): string {
  // Two 32-bit halves (no BigInt: fast in the browser and in the exporter alike).
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
/** The file a position is in. */
export function shardOf(hash: string): number {
  return parseInt(hash.slice(0, 5), 16) % SHARDS;
}

/** A move in a stored position: its UCI and its counts, flattened as [cell, white wins, draws, black wins, …]. */
export type StoredMove = [uci: string, counts: number[]];
export interface PositionShard {
  v: number;
  p: Record<string, StoredMove[]>;
}

export interface OtbExplorerManifest {
  format: number;
  source: string;
  sourceUrl: string;
  license: string;
  release: string;
  games: number;
  positions: number;
  shards: number;
  maxPly: number;
  builtAt: string;
}

export interface OtbFilter {
  /** Rating bands to include (indexes into RATING_BANDS); empty: all. */
  ratings: number[];
  /** Year bands to include (indexes into YEAR_BANDS); empty: all. */
  years: number[];
  /** Time controls to include; empty: all. */
  times: OtbTimeClass[];
}

/** A stored position's moves, counted with the filter, as the explorer table reads them (most played first). */
export function statsOf(key: string, moves: readonly StoredMove[] | undefined, f: OtbFilter): PositionStats {
  const ok = (cell: number) => {
    const p = cellParts(cell);
    return (!f.ratings.length || f.ratings.includes(p.rating)) && (!f.years.length || f.years.includes(p.year)) && (!f.times.length || f.times.includes(TIME_CLASSES[p.time]));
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
