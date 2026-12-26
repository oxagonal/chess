/**
 * The builder's variation picker: at a branch in your lines (a position where the chapter has two or more moves), →
 * opens a list of them instead of silently going down one. Which moves, in what order, how often each comes up and
 * how far your line goes after it; when → opens it at all; and ↑↓ outside it, the other moves from the same position.
 * Pure (no DOM, no database).
 */
import type { Color } from './chess';
import { myShares } from './coverage';
import type { RepGraph } from './graph';
import type { RepMove } from './types';

/** Positions' reach (the coverage run's `probs`): how often a game gets there, at your level. */
export type Reach = Readonly<Record<string, number>> | undefined;

/** The moves at a position, the commonest first (by how often the position after each is reached); ties keep their order. */
export function orderedChoices<M extends { toKey: string }>(kids: readonly M[], reach: Reach): M[] {
  if (!reach || kids.length < 2) return [...kids];
  return kids
    .map((m, i) => ({ m, i, p: reach[m.toKey] ?? 0 }))
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .map((x) => x.m);
}

/**
 * How often each of the moves at `key` is played (0–1), for the weight of its arrow: theirs by the explorer's games (how
 * often the position after it is reached), yours by the shares you've set. Undefined where it isn't known.
 */
export function moveShares(kids: readonly { toKey: string; mine: boolean; share?: number }[], key: string, reach: Reach): (number | undefined)[] {
  if (kids.length && kids.every((m) => m.mine)) return kids.some((m) => m.share !== undefined) ? myShares(kids) : kids.map(() => undefined);
  const here = reach?.[key];
  return kids.map((m) => (here && reach?.[m.toKey] !== undefined ? Math.min(1, reach[m.toKey] / here) : undefined));
}

/**
 * Whether → opens the picker: at a branch (two or more moves) you haven't gone down yet. If the line you're on goes on
 * past here, → follows it, as it always has; with one move it just plays it. Never while you play from memory: the
 * list would give the answers away.
 */
export function opensPicker(o: { cursor: number; lineLength: number; choices: number; memory: boolean }): boolean {
  return !o.memory && o.choices >= 2 && o.cursor >= o.lineLength;
}

/** One row of the picker. */
export interface PickerRow {
  san: string;
  uci: string;
  /** Your move (else the opponent's). */
  mine: boolean;
  /** Your own name for the position after it. */
  name?: string;
  /** How often it's played here at your level: the share of the games reaching the position that go on with it. */
  share?: number;
  /** How many moves your lines go on for after it, at most (plies). */
  plies: number;
  /** The number of the deepest move your lines reach after it. */
  toMove: number;
  /** How many lines go on from it (the positions they end on). */
  lines: number;
  /** How many moves your lines go on for after it, on average over their ends (plies). */
  avgPlies: number;
}

/** How far a position's lines go, worked out once per graph (a chapter can have thousands of positions). */
const depths = new WeakMap<RepGraph, Map<string, number>>();

/** The longest run of moves after a position, in plies (a move back onto the path, a repetition, isn't followed). */
export function depthAfter(graph: RepGraph, key: string): number {
  let memo = depths.get(graph);
  if (!memo) depths.set(graph, (memo = new Map()));
  const known = memo.get(key);
  if (known !== undefined) return known;
  // Iterative post-order, so a line hundreds of moves long can't overflow the stack.
  const onPath = new Set<string>();
  const stack: { key: string; i: number; best: number }[] = [{ key, i: 0, best: 0 }];
  onPath.add(key);
  while (stack.length) {
    const top = stack[stack.length - 1];
    const kids = graph.childrenOf(top.key);
    if (top.i < kids.length) {
      const next = kids[top.i++].toKey;
      const done = memo.get(next);
      if (done !== undefined) top.best = Math.max(top.best, done + 1);
      else if (!onPath.has(next)) {
        onPath.add(next);
        stack.push({ key: next, i: 0, best: 0 });
      } else top.best = Math.max(top.best, 1);
    } else {
      stack.pop();
      onPath.delete(top.key);
      memo.set(top.key, top.best);
      const parent = stack[stack.length - 1];
      if (parent) parent.best = Math.max(parent.best, top.best + 1);
    }
  }
  return memo.get(key) ?? 0;
}

/**
 * Your lines from a position on: how many end there (positions with nothing after them) and how far they go on average,
 * in plies, each end counted once at its nearest (a transposition doesn't count twice).
 */
export function lineStats(graph: RepGraph, key: string): { lines: number; avgPlies: number } {
  const seen = new Set<string>([key]);
  let level = [key];
  let ends = 0;
  let total = 0;
  for (let d = 0; level.length; d++) {
    const next: string[] = [];
    for (const k of level) {
      const kids = graph.childrenOf(k);
      if (!kids.length && d > 0) {
        ends++;
        total += d;
      }
      for (const m of kids) {
        if (seen.has(m.toKey)) continue;
        seen.add(m.toKey);
        next.push(m.toKey);
      }
    }
    level = next;
  }
  return { lines: ends, avgPlies: ends ? total / ends : 0 };
}

/** How many line ends (positions with nothing after them) there are from a position on. */
export function linesAfter(graph: RepGraph, key: string): number {
  const seen = new Set<string>([key]);
  const stack = [key];
  let ends = 0;
  while (stack.length) {
    const kids = graph.childrenOf(stack.pop()!);
    if (!kids.length) ends++;
    for (const m of kids) {
      if (seen.has(m.toKey)) continue;
      seen.add(m.toKey);
      stack.push(m.toKey);
    }
  }
  return ends;
}

/**
 * The picker's rows for a position: the chapter's moves there, the commonest first. `ply`: how many moves have been
 * played to reach the position (for move numbers).
 */
export function pickerRows(graph: RepGraph, key: string, reach: Reach, ply: number): PickerRow[] {
  const here = reach?.[key];
  return orderedChoices(graph.childrenOf(key), reach).map((m) => {
    const after = reach?.[m.toKey];
    const plies = depthAfter(graph, m.toKey);
    const stats = lineStats(graph, m.toKey);
    return {
      san: m.san,
      uci: m.uci,
      mine: m.mine,
      share: here && after !== undefined ? Math.min(1, after / here) : undefined,
      plies,
      // (The move itself is ply `ply`, counting from 0; the deepest one `plies` after it.)
      toMove: Math.floor((ply + plies) / 2) + 1,
      lines: linesAfter(graph, m.toKey),
      avgPlies: stats.avgPlies,
    };
  });
}

/** "62%", "<1%", or nothing when it isn't known. */
export function shareText(share: number | undefined): string {
  if (share === undefined) return '';
  if (share > 0 && share < 0.005) return '<1%';
  return `${Math.round(share * 100)}%`;
}

/**
 * ↑ or ↓ outside the picker: the move before or after the one you're on among the moves from the same position (in
 * the picker's order), without stepping back. Undefined when there's none that way, or the move you're on isn't one
 * of the chapter's.
 */
export function siblingMove(graph: RepGraph, reach: Reach, current: { fromKey: string; san: string } | undefined, dir: 1 | -1): RepMove | undefined {
  if (!current) return undefined;
  const kids = orderedChoices(graph.childrenOf(current.fromKey), reach);
  const i = kids.findIndex((m) => m.san === current.san);
  if (i < 0) return undefined;
  return kids[i + dir];
}

/**
 * Where the picker goes over the board: over its lower part, unless the moves' arrows are mostly there (your own moves
 * start from your side, at the foot of the board): then over its upper part, so you see where each goes.
 */
export function pickerPlace(ucis: readonly string[], orientation: Color): 'top' | 'bottom' {
  let low = 0;
  let high = 0;
  for (const u of ucis) {
    for (const sq of [u.slice(0, 2), u.slice(2, 4)]) {
      const rank = Number(sq[1]);
      if (!rank) continue;
      // The rows from the top of the board as it's turned: 0 at the top, 7 at the foot.
      const row = orientation === 'white' ? 8 - rank : rank - 1;
      if (row >= 5) low++;
      else if (row <= 2) high++;
    }
  }
  return low > high ? 'top' : 'bottom';
}
