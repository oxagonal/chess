/**
 * Fill a chapter from a player's games (Esserman's Morra, say): from a position, the moves they play
 * for your side and the replies worth preparing, as lines to add. Pure: no database.
 *
 * Your side: the move played most in `moves` (the player's games), where they've reached the position
 * at least `moves.min` times; where you already have a move (in this chapter or another), that one is
 * followed. Where a line gets to a position whose lines are another chapter's (`elsewhere`), it stops:
 * a reply into one isn't added, and your move into one ends the line (a transposition).
 * The other side: every move played at least `replies.min` times in `replies` (your own games, or the
 * player's), or with `replies.goals`, every move that keeps the line in a big enough share of the games
 * (the Lichess database at your rating, to 1 in N games or your coverage goal). A reply is added only if
 * there's an answer to it, so every line ends on your move; the rest are listed as left for you.
 */
import { posFromFen, playUci, turnOfKey, type Color } from './chess';
import { moveGames, type MoveStat, type PositionStats } from './types';
import type { ImportedEdge } from './pgn';

/** Games counted by position (lib/mygames). */
export interface GamesIndex {
  get(key: string): PositionStats | undefined;
}

export interface FillOptions {
  /** The position to fill from. */
  startKey: string;
  /** The chapter's side. */
  color: Color;
  /** Where your side's moves come from. */
  moves: { index: GamesIndex; min: number };
  /** Where the other side's come from: those played at least `min` times, or (with `goals`) those that meet one of the goals. */
  replies: { index: GamesIndex; min?: number; goals?: ReachGoal[] };
  /**
   * Your moves in a position: the chapter's, or your other chapters' (`share`: how often you play it
   * there, see myShares; else split evenly). One the chapter doesn't have (`has`) is added to it when
   * the lines go on after it.
   */
  mineAt: (key: string) => readonly { san: string; uci: string; toKey: string; share?: number }[];
  /**
   * Replies to follow from a position whatever the numbers say: those on the way to the gaps Coverage
   * lists for the chapter (some needed only because a line is sharp or marked to go deeper), so each gap
   * gets the player's answer if they have one.
   */
  along?: (key: string) => readonly { san: string; uci: string }[];
  /** Whether the chapter already has this move (only new moves are counted and listed). */
  has?: (fromKey: string, san: string) => boolean;
  /**
   * A reply that would take the fill out of the chapter (at the chapter's first branch, an opponent's
   * move into another opening): neither added nor followed unless the chapter has it already (or it's
   * on the way to one of the chapter's gaps).
   */
  leaves?: (fromKey: string, toKey: string) => boolean;
  /**
   * The chapter whose lines from a position are there and not in this one (a transposition into it),
   * by name. A reply that gets there isn't added (unless the chapter has it, or it's on the way to a
   * gap), and a line that gets there by your move ends there.
   */
  elsewhere?: (key: string) => string | undefined;
  /** How many moves deep to go at most. */
  maxDepth?: number;
}

/**
 * Keep a reply when the games that get there are at least `share` of the games counted from some
 * position — opponents choosing by the database's numbers, you always playing your move (where you have
 * several, as often as you play each: see myShares), as Coverage counts it.
 */
export interface ReachGoal {
  share: number;
  /** Counted from the start, or from before it: then `startShare` is the share of those games that get to the start. */
  startShare?: number;
  /** Counted from a later position (a chapter's opening further on): the goal applies once the lines get there. */
  from?: string;
}

export interface FillLine {
  /** From the start position. */
  sans: string[];
  /** How many of the player's games played its last move. */
  games?: number;
  /** It ends by transposing into this chapter (see FillOptions.elsewhere). */
  into?: string;
}

/** A reply worth preparing that the player hasn't answered often enough. */
export interface FillGap {
  /** From the start position, ending with the reply. */
  sans: string[];
  /** How many times the reply was played (in the replies' games). */
  games: number;
  /** With goals: the share of the games from the start that get there. */
  share?: number;
  /** How many of the player's games reached the position after it. */
  theirs: number;
}

export interface FillResult {
  /** Moves to add, in the order met (some may be in the chapter already). */
  edges: ImportedEdge[];
  /** How many of them the chapter doesn't have yet, and how many of those are yours. */
  fresh: number;
  mine: number;
  /** The lines with something new. */
  lines: FillLine[];
  gaps: FillGap[];
}

export function fillFromGames(opts: FillOptions): FillResult {
  const edges: ImportedEdge[] = [];
  const lines: FillLine[] = [];
  const gaps: FillGap[] = [];
  const added = new Set<string>();
  const seen = new Set<string>();
  let mine = 0;
  let fresh = 0;
  const maxDepth = opts.maxDepth ?? 40;
  const minMoves = Math.max(1, opts.moves.min);
  const minReplies = Math.max(1, opts.replies.min ?? 1);
  const goals = opts.replies.goals;
  /** Per goal, the share of its games that get to a position (undefined: not counting yet). */
  type Reach = { p: number; goal: (number | undefined)[] };
  const startReach: Reach = {
    p: 1,
    goal: (goals ?? []).map((g) => g.startShare ?? (g.from === undefined || g.from === opts.startKey ? 1 : undefined)),
  };
  const enter = (key: string, r: Reach): Reach =>
    goals?.some((g, i) => g.from === key && r.goal[i] === undefined) ? { ...r, goal: r.goal.map((x, i) => (goals[i].from === key && x === undefined ? 1 : x)) } : r;
  const scale = (r: Reach, f: number): Reach => ({ p: r.p * f, goal: r.goal.map((x) => (x === undefined ? x : x * f)) });
  // (A little slack: 1 in 20 of 20 games is a share of 0.05, whichever way it was multiplied.)
  const meets = (r: Reach) => !!goals?.some((g, i) => r.goal[i] !== undefined && r.goal[i]! >= g.share * (1 - 1e-9));

  /** Adds a move; whether it's new to the chapter. (`counted`: not one of your moves from another chapter, which you know already.) */
  const add = (e: ImportedEdge, isMine: boolean, counted = true): boolean => {
    const id = `${e.fromKey}|${e.uci}`;
    const isNew = !opts.has?.(e.fromKey, e.san);
    if (added.has(id)) return isNew;
    added.add(id);
    edges.push(e);
    if (isNew && counted) {
      fresh++;
      if (isMine) mine++;
    }
    return isNew && counted;
  };
  /** Your move in a position: the chapter's, else the player's most played (if they've been there enough). */
  const answers = (key: string) => {
    const have = opts.mineAt(key);
    if (have.length) return have.map((m) => ({ ...m, games: opts.moves.index.get(key)?.moves.find((x) => x.uci === m.uci), own: true }));
    const stats = opts.moves.index.get(key);
    const pos = posFromFen(key);
    if (!stats || !pos || stats.total < minMoves) return [];
    // The most played (the most recent of equals).
    const top = [...stats.moves].sort((a, b) => moveGames(b) - moveGames(a) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0];
    const next = top && moveGames(top) ? playUci(pos, top.uci) : undefined;
    return next ? [{ san: next.san, uci: next.uci, toKey: next.key, games: top, own: false, share: undefined }] : [];
  };

  const walk = (key: string, path: string[], games: number | undefined, isNew: boolean, reach0: Reach) => {
    const reach = enter(key, reach0);
    const into = path.length ? opts.elsewhere?.(key) : undefined;
    const end = () => {
      if (isNew && path.length) lines.push({ sans: path, ...(games !== undefined ? { games } : {}), ...(into ? { into } : {}) });
    };
    // A transposition into another chapter's lines, or into a position already filled: its lines are there.
    if (into || seen.has(key) || path.length >= maxDepth) return end();
    seen.add(key);
    if (turnOfKey(key) === opts.color) {
      const mv = answers(key);
      if (!mv.length) return end();
      for (const m of mv) {
        // (Yours from another chapter: added so the lines after it hang together, not counted as new.)
        const n = m.own ? (opts.has && !opts.has(key, m.san) ? add({ fromKey: key, toKey: m.toKey, san: m.san, uci: m.uci }, true, false) : false) : add({ fromKey: key, toKey: m.toKey, san: m.san, uci: m.uci }, true);
        walk(m.toKey, [...path, m.san], m.games ? moveGames(m.games) : undefined, isNew || n, scale(reach, m.share ?? 1 / mv.length));
      }
      return;
    }
    const stats = opts.replies.index.get(key);
    const pos = posFromFen(key);
    let went = false;
    const toGaps = opts.along?.(key) ?? [];
    const listed: readonly MoveStat[] = stats?.moves ?? [];
    const unlisted = toGaps.filter((g) => !listed.some((m) => m.uci === g.uci)).map((g): MoveStat => ({ san: g.san, uci: g.uci, white: 0, draws: 0, black: 0 }));
    for (const m of [...listed, ...unlisted]) {
      const n = moveGames(m);
      const after = goals ? scale(reach, stats && stats.total > 0 ? n / stats.total : 0) : reach;
      const toGap = toGaps.some((g) => g.uci === m.uci);
      if (!toGap && (goals ? !n || !meets(after) : n < minReplies)) continue;
      const next = pos && playUci(pos, m.uci);
      if (!next) continue;
      if (!toGap && (opts.leaves?.(key, next.key) || opts.elsewhere?.(next.key)) && !opts.has?.(key, next.san)) continue;
      if (!seen.has(next.key) && !answers(next.key).length) {
        // How many of the player's games got there: if enough did, their games just stop there (the
        // first moves are all that's kept of them), and it isn't a reply they've left unanswered.
        const theirMove = opts.moves.index.get(key)?.moves.find((x) => x.uci === m.uci);
        const reached = Math.max(opts.moves.index.get(next.key)?.total ?? 0, theirMove ? moveGames(theirMove) : 0);
        if (reached < minMoves) gaps.push({ sans: [...path, next.san], games: n, theirs: reached, ...(goals ? { share: after.p } : {}) });
        continue;
      }
      went = true;
      const fresh = add({ fromKey: key, toKey: next.key, san: next.san, uci: next.uci }, false);
      walk(next.key, [...path, next.san], games, isNew || fresh, after);
    }
    if (!went) end();
  };

  walk(opts.startKey, [], undefined, false, startReach);
  return { edges, fresh, mine, lines, gaps };
}
