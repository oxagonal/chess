/**
 * Fill a chapter from a player's games (the explorer's Players tab): from the position you're on, the
 * moves they play for your side and the replies they meet, as lines to add. Pure: no database.
 *
 * On your turn it takes the move played most in these games (or, where the chapter already has a
 * move of yours, follows that one); on the other side's turn, every reply played in at least
 * `minGames` games. A line stops where fewer than `minGames` games got, so it ends on your move.
 */
import { posFromFen, playUci, turnOfKey, type Color } from './chess';
import { moveGames, type PositionStats } from './types';
import type { ImportedEdge } from './pgn';

export interface FillOptions {
  /** The position to fill from. */
  startKey: string;
  /** The chapter's side. */
  color: Color;
  /** A position's replies and moves count only if played in at least this many games. */
  minGames: number;
  /** Your moves the chapter already has from a position. */
  mineAt: (key: string) => readonly { san: string; uci: string; toKey: string }[];
  /** Whether the chapter already has this move (for the count of new ones). */
  has?: (fromKey: string, san: string) => boolean;
  /** How many moves deep to go at most (the index only knows the first 40 plies of a game). */
  maxDepth?: number;
}

export interface FillLine {
  /** From the start position. */
  sans: string[];
  /** Games that reached the line's last position. */
  games: number;
}

export interface FillResult {
  /** Moves to add (in the order met; some may be in the chapter already). */
  edges: ImportedEdge[];
  /** Of those, how many the chapter doesn't have yet, and how many of those are yours. */
  fresh: number;
  mine: number;
  lines: FillLine[];
}

/** The lines to add from `index` (a player's games, counted from their side). */
export function fillFromGames(index: { get(key: string): PositionStats | undefined }, opts: FillOptions): FillResult {
  const edges: ImportedEdge[] = [];
  const lines: FillLine[] = [];
  const added = new Set<string>();
  const seen = new Set<string>();
  let mine = 0;
  let fresh = 0;
  const maxDepth = opts.maxDepth ?? 40;
  const min = Math.max(1, opts.minGames);

  const walk = (key: string, path: string[], games: number) => {
    const end = () => {
      if (path.length) lines.push({ sans: path, games });
    };
    // A transposition into a position already filled: its lines are there.
    if (seen.has(key) || path.length >= maxDepth) return end();
    seen.add(key);
    const stats = index.get(key);
    const pos = posFromFen(key);
    if (!stats || !pos || stats.total < min) return end();
    if (turnOfKey(key) === opts.color) {
      const have = opts.mineAt(key);
      if (have.length) {
        let went = false;
        for (const m of have) {
          const s = stats.moves.find((x) => x.uci === m.uci);
          if (!s) continue;
          went = true;
          walk(m.toKey, [...path, m.san], moveGames(s));
        }
        if (!went) end();
        return;
      }
      // Their most played move here (the most recent of equals).
      const top = [...stats.moves].sort((a, b) => moveGames(b) - moveGames(a) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0];
      const next = top && playUci(pos, top.uci);
      if (!top || !next || !moveGames(top)) return end();
      add({ fromKey: key, toKey: next.key, san: next.san, uci: next.uci }, true);
      return walk(next.key, [...path, next.san], moveGames(top));
    }
    let went = false;
    for (const m of stats.moves) {
      if (moveGames(m) < min) continue;
      const next = playUci(pos, m.uci);
      if (!next) continue;
      went = true;
      add({ fromKey: key, toKey: next.key, san: next.san, uci: next.uci }, false);
      walk(next.key, [...path, next.san], moveGames(m));
    }
    if (!went) end();
  };
  const add = (e: ImportedEdge, isMine: boolean) => {
    const id = `${e.fromKey}|${e.uci}`;
    if (added.has(id)) return;
    added.add(id);
    edges.push(e);
    if (opts.has?.(e.fromKey, e.san)) return;
    fresh++;
    if (isMine) mine++;
  };

  walk(opts.startKey, [], index.get(opts.startKey)?.total ?? 0);
  return { edges, fresh, mine, lines };
}
