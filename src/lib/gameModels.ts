/**
 * Model games for one of your games: strong games that went the same way as it, to the position where it
 * left your prep (or where your prep ended), and on from there; from the Lichess masters database and from
 * Lumbra's Gigabase (the structure index's games between 2200+ players, gamesdb/POSITIONS.md), your side's
 * wins first. A game from the structure index counts when its first moves are exactly the game's (the same
 * move order), compared as the bytes they're stored as: no replaying thousands of games.
 */
import type { Color } from './chess';
import { decodeMoves, encodeMoves, fromBase64Url } from './gamesdb';
import type { StructureGame } from './otbExplorer';

export interface ModelCandidate {
  source: 'masters' | 'lumbra';
  /** The masters database's game id, or "lumbra:<players|date>" for one from Lumbra's Gigabase. */
  id: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  year?: number;
  winner?: Color;
  /** The moves it played from the position on (SAN), as many as are known. */
  next: string[];
  /** Lumbra: the whole game as stored (its first 30 moves). */
  sans?: string[];
  event?: string;
}

/** Games from the structure index whose first moves are exactly `path` (and that go on after it). */
export function lumbraThrough(games: readonly StructureGame[], path: readonly string[]): StructureGame[] {
  const want = fromBase64Url(encodeMoves(path));
  if (want.length < path.length * 2) return []; // past the 30 moves kept, or not legal
  return games.filter((g) => {
    const have = fromBase64Url(g[9]);
    if (have.length <= want.length) return false;
    for (let i = 0; i < want.length; i++) if (have[i] !== want[i]) return false;
    return true;
  });
}

const WINNER: Record<1 | 2 | 3, Color | undefined> = { 1: 'white', 2: 'black', 3: undefined };

export function lumbraCandidate(g: StructureGame, path: readonly string[]): ModelCandidate {
  const sans = decodeMoves(g[9]);
  const year = Math.floor(g[5] / 10000) || undefined;
  return {
    source: 'lumbra',
    id: `lumbra:${g[1]}|${g[2]}|${g[5]}`,
    white: g[1],
    black: g[2],
    whiteElo: g[3] || undefined,
    blackElo: g[4] || undefined,
    year,
    winner: WINNER[g[6]],
    next: sans.slice(path.length),
    sans,
    event: g[8] || undefined,
  };
}

/** Best first: your side won, then drew; then your side's player the strongest; then the most recent. */
export function rankCandidates(cs: readonly ModelCandidate[], you: Color): ModelCandidate[] {
  const score = (c: ModelCandidate) => (c.winner === you ? 2 : c.winner ? 0 : 1);
  const elo = (c: ModelCandidate) => (you === 'white' ? c.whiteElo : c.blackElo) ?? 0;
  // The same game from both sources (or twice): once.
  const seen = new Set<string>();
  const out: ModelCandidate[] = [];
  for (const c of [...cs].sort((a, b) => score(b) - score(a) || elo(b) - elo(a) || (b.year ?? 0) - (a.year ?? 0))) {
    const k = `${c.white.split(/[ ,]/)[0].toLowerCase()}|${c.black.split(/[ ,]/)[0].toLowerCase()}|${c.year ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}
