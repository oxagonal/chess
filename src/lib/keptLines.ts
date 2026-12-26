/**
 * Stockfish's lines kept for a position (services/keptLines keeps them on this device): what's worth keeping, and
 * which of the kept ones to show. A set of lines is as deep as its shallowest line. With more lines asked for,
 * Stockfish goes less deep in the same time, so a position can have a deep set of few lines and a shallower one of
 * more: both are kept, and one that another beats on both counts is dropped (five sets at most, one per number of lines).
 */

/** One line: its evaluation from White's side, and its first moves (standard UCI, a space between). */
export interface KeptLine {
  cp?: number;
  mate?: number;
  moves: string;
}

export interface KeptSet {
  depth: number;
  /** From Lichess's cloud analysis, not Stockfish here. */
  cloud?: true;
  /** Best first. */
  lines: KeptLine[];
}

/** Moves kept of each line: the box shows 10, a game's review keeps 12 (services/engine's LINE_KEPT). */
export const KEPT_PLIES = 12;
/** Shallower than this takes a moment to find again: not written to the device. */
export const KEEP_FROM_DEPTH = 12;
/** The box's most lines. */
const MOST_LINES = 5;

interface Line {
  eval: { cp?: number; mate?: number; depth: number; source: 'cloud' | 'local' };
  moves: string[];
}

/** How deep a set of lines goes: its shallowest line's depth (0: no lines). */
export const depthOf = (lines: readonly Line[]) => (lines.length ? Math.min(...lines.map((l) => l.eval.depth)) : 0);

/** The engine's lines as they're kept; undefined for lines caught halfway through an update (the same move twice). */
export function toKept(lines: readonly Line[]): KeptSet | undefined {
  const top = lines.slice(0, MOST_LINES);
  const depth = depthOf(top);
  if (depth < 1 || top.some((l) => !l.moves.length) || new Set(top.map((l) => l.moves[0])).size < top.length) return undefined;
  return {
    depth,
    ...(top[0].eval.source === 'cloud' ? { cloud: true as const } : {}),
    lines: top.map((l) => ({ ...(l.eval.mate !== undefined ? { mate: l.eval.mate } : { cp: l.eval.cp ?? 0 }), moves: l.moves.slice(0, KEPT_PLIES).join(' ') })),
  };
}

/** Kept lines as the engine's, each saying the depth of the set. */
export const fromKept = (s: KeptSet, count = s.lines.length): Line[] =>
  s.lines.slice(0, count).map(({ cp, mate, moves }) => ({
    eval: { ...(mate !== undefined ? { mate } : { cp }), depth: s.depth, source: s.cloud ? ('cloud' as const) : ('local' as const) },
    moves: moves.split(' '),
  }));

/**
 * `sets` with `next` added: one replaces another only when it's deeper with at least as many lines, or as deep with
 * more. The same array when it adds nothing.
 */
export function addKept(sets: readonly KeptSet[], next: KeptSet): readonly KeptSet[] {
  if (sets.some((s) => s.depth >= next.depth && s.lines.length >= next.lines.length)) return sets;
  return [...sets.filter((s) => s.depth > next.depth || s.lines.length > next.lines.length), next].sort((a, b) => b.depth - a.depth);
}

/** The kept set to show when `want` lines are asked for: the deepest with enough of them, else the one with the most. */
export function pickKept(sets: readonly KeptSet[], want: number): { set: KeptSet; enough: boolean } | undefined {
  let few: KeptSet | undefined;
  let best: KeptSet | undefined;
  for (const s of sets) {
    if (s.lines.length >= want) {
      if (!best || s.depth > best.depth) best = s;
    } else if (!few || s.lines.length > few.lines.length) few = s;
  }
  return best ? { set: best, enough: true } : few && { set: few, enough: false };
}

/** Nothing left to search: as deep as the depth setting (0: unlimited, always more to search). */
export const meetsDepth = (depth: number, setting: number) => setting > 0 && depth >= setting;
