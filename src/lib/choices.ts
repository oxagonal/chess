/**
 * Your choices: the positions where you play more than one move (in one chapter, or a different move
 * in each of two chapters — after filling a chapter from a player's games, say), to go through one by
 * one as the import wizard does: keep the ones you'll play, drop the rest, or keep several and say how
 * often you play each (RepMove.share). Pure: no database.
 */
import type { RepGraph } from './graph';
import type { RepMove } from './types';
import { chapterOfMoveId, sourcesOf } from './chapters';

export interface ChoiceOption {
  move: RepMove;
  /** The chapters it's in (ids). */
  chapters: string[];
}

export interface ChoicePosition {
  key: string;
  /** The way there (the graph's). */
  path: RepMove[];
  options: ChoiceOption[];
  /** You've said how often you play each (see sharesSettled). */
  settled: boolean;
}

/**
 * Whether the moves' shares say how often you play each: some are set, and they add up — to less than
 * all of it with moves left to take the rest, to all of it when every move has one. A move added since
 * (no share, with the others already making up every game) unsettles it again.
 */
export function sharesSettled(moves: readonly { share?: number }[]): boolean {
  const set = moves.flatMap((m) => (m.share !== undefined && m.share > 0 && m.share < 1 ? [m.share] : []));
  if (!set.length) return false;
  const sum = set.reduce((a, x) => a + x, 0);
  return set.length < moves.length ? sum < 1 - 1e-6 : Math.abs(sum - 1) < 0.02;
}

/**
 * Every position (your move) where a union graph of a color's chapters has more than one move of yours
 * that you train, with the chapters each is in. Only those touching `chapter`, when given. Likeliest
 * first by `probs` (how often each position comes up), then the nearest the start.
 */
export function choicePositions(graph: RepGraph, opts: { chapter?: string; probs?: Readonly<Record<string, number>> } = {}): ChoicePosition[] {
  const out: ChoicePosition[] = [];
  for (const [key, kids] of graph.children) {
    if (!graph.isMyTurn(key)) continue;
    const mine = kids.filter((m) => m.mine && !m.noTrain);
    if (mine.length < 2) continue;
    const options = mine.map((move) => ({ move, chapters: [...new Set(sourcesOf(move).map(chapterOfMoveId))] }));
    if (opts.chapter && !options.some((o) => o.chapters.includes(opts.chapter!))) continue;
    const path = graph.pathTo(key);
    if (!path) continue;
    out.push({ key, path, options, settled: sharesSettled(mine) });
  }
  const p = (c: ChoicePosition) => opts.probs?.[c.key] ?? -1;
  return out.sort((a, b) => p(b) - p(a) || a.path.length - b.path.length || (a.path.map((m) => m.san).join(' ') < b.path.map((m) => m.san).join(' ') ? -1 : 1));
}

/** How many moves go with a move if you drop it: it and those only it leads to. */
export function movesWith(graph: RepGraph, moveId: string): number {
  if (!graph.byId.has(moveId)) return 0;
  // The positions still reached without it: the moves from them stay, the rest go.
  const reached = new Set([graph.root]);
  const stack = [graph.root];
  while (stack.length) {
    for (const m of graph.childrenOf(stack.pop()!)) {
      if (m.id === moveId || reached.has(m.toKey)) continue;
      reached.add(m.toKey);
      stack.push(m.toKey);
    }
  }
  let stay = 0;
  for (const m of graph.byId.values()) if (m.id !== moveId && reached.has(m.fromKey)) stay++;
  return graph.byId.size - stay;
}

/**
 * The shares to write when you say how often you play one of a position's moves (`'even'`: all of them
 * evenly, written out so the position counts as settled). Where every move would then have a share and
 * they don't add up (an even split from before, say), the others go back to taking the rest.
 */
export function shareChange(moves: readonly { share?: number }[], i: number, share: number | undefined | 'even'): (number | undefined)[] {
  if (share === 'even') return moves.map(() => 1 / moves.length);
  const next = moves.map((m, j) => (j === i ? share : m.share));
  if (next.every((x) => x !== undefined) && Math.abs(next.reduce((a, x) => a + x!, 0) - 1) > 0.02) return next.map((x, j) => (j === i ? x : undefined));
  return next;
}

/** Whether your moves at a position are played about as often as each other. */
export function evenSplit(shares: readonly number[]): boolean {
  return shares.every((x) => Math.abs(x - shares[0]) < 1e-6);
}
