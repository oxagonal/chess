/**
 * The repertoire as a sunburst: the start in the middle, a ring per move, each move a slice as wide as
 * how often you reach it (the last coverage run's probabilities), else as its share of the lines under its
 * position. A position reached by more than one move order is drawn once, where it's reached soonest; the
 * other ways in are stubs, linked to it (transpositions). With probabilities, a ring's gaps are the games
 * that leave your lines there.
 */
import type { RepGraph } from './graph';
import type { RepMove } from './types';

export interface SunNode {
  id: string;
  key: string;
  parent?: string;
  /** 0 = the center (the scope's start), 1 = the first ring. */
  depth: number;
  san?: string;
  /** The moves from the chart's center to here. */
  sans: string[];
  /** Your move (in your color's repertoire), else your opponent's. */
  mine: boolean;
  /** Angles in turns (0–1), clockwise from the top. */
  a0: number;
  a1: number;
  /** Which of the center's moves it's under (for its color). */
  family: number;
  /** A transposition: this position is drawn under another node (its id). */
  transposedTo?: string;
  /** How often you reach it (probability), when known. */
  prob?: number;
  /** Lines (leaves) under it. */
  lines: number;
}

export interface Sunburst {
  nodes: SunNode[];
  /** [stub, the node it transposes to]. */
  links: [string, string][];
  /** The deepest ring drawn. */
  depth: number;
  /** Whether slice widths are probabilities (else shares of lines). */
  byProb: boolean;
}

interface Build {
  id: string;
  key: string;
  move?: RepMove;
  depth: number;
  sans: string[];
  children: Build[];
  transposedTo?: string;
  family: number;
  lines: number;
}

/**
 * Lay out `graph` from `root` (its key and the moves to it), `maxDepth` rings deep. `prob(key)`: how
 * often you reach a position (optional).
 */
export function sunburstLayout(graph: RepGraph, opts: { root?: string; maxDepth: number; prob?: (key: string) => number | undefined }): Sunburst {
  const rootKey = opts.root ?? graph.root;
  let seq = 0;
  const top: Build = { id: `n${seq++}`, key: rootKey, depth: 0, sans: [], children: [], family: -1, lines: 0 };
  // Breadth first, so a position belongs to the shallowest way in.
  const first = new Map<string, string>([[rootKey, top.id]]);
  const queue: Build[] = [top];
  while (queue.length) {
    const n = queue.shift()!;
    if (n.transposedTo || n.depth >= opts.maxDepth) continue;
    const kids = graph.childrenOf(n.key);
    kids.forEach((m, i) => {
      const c: Build = {
        id: `n${seq++}`,
        key: m.toKey,
        move: m,
        depth: n.depth + 1,
        sans: [...n.sans, m.san],
        children: [],
        family: n.depth === 0 ? i : n.family,
        lines: 0,
      };
      const seen = first.get(m.toKey);
      if (seen) c.transposedTo = seen;
      else first.set(m.toKey, c.id);
      n.children.push(c);
      queue.push(c);
    });
  }
  // Lines under each node (a stub or a leaf is one).
  const count = (n: Build): number => (n.lines = n.children.length ? n.children.reduce((t, c) => t + count(c), 0) : 1);
  count(top);
  const byProb = !!opts.prob && opts.prob(rootKey) !== undefined;
  const probOf = (key: string) => (byProb ? opts.prob!(key) : undefined);

  const nodes: SunNode[] = [];
  const links: [string, string][] = [];
  let deepest = 0;
  const place = (n: Build, a0: number, a1: number, parent?: string) => {
    deepest = Math.max(deepest, n.depth);
    nodes.push({
      id: n.id,
      key: n.key,
      parent,
      depth: n.depth,
      san: n.move?.san,
      sans: n.sans,
      mine: n.move ? n.move.mine : false,
      a0,
      a1,
      family: n.family,
      transposedTo: n.transposedTo,
      prob: probOf(n.key),
      lines: n.lines,
    });
    if (n.transposedTo) links.push([n.id, n.transposedTo]);
    if (!n.children.length) return;
    const span = a1 - a0;
    // With probabilities: each move as wide as its share of reaching this position (what's left over is
    // games that leave your lines here); otherwise the position's slice is shared out by lines.
    const here = probOf(n.key);
    const weights = n.children.map((c) => {
      const p = probOf(c.key);
      return here && p !== undefined ? Math.min(1, p / here) : undefined;
    });
    const usable = weights.every((w) => w !== undefined) && weights.reduce((t, w) => t + w!, 0) > 0;
    const total = usable ? Math.max(1, weights.reduce((t, w) => t + w!, 0)) : n.lines;
    let at = a0;
    n.children.forEach((c, i) => {
      const share = usable ? weights[i]! / total : c.lines / total;
      place(c, at, at + span * share, n.id);
      at += span * share;
    });
  };
  place(top, 0, 1);
  return { nodes, links, depth: deepest, byProb };
}

/** An annular sector's SVG path: radii r0–r1, angles a0–a1 in turns, clockwise from the top. */
export function arcPath(r0: number, r1: number, a0: number, a1: number): string {
  const full = a1 - a0 >= 0.9999;
  const pt = (r: number, a: number) => {
    const t = 2 * Math.PI * a - Math.PI / 2;
    return `${(r * Math.cos(t)).toFixed(2)} ${(r * Math.sin(t)).toFixed(2)}`;
  };
  if (full) {
    // Two half circles each way (a single arc can't close on itself).
    return `M${pt(r1, 0)} A${r1} ${r1} 0 1 1 ${pt(r1, 0.5)} A${r1} ${r1} 0 1 1 ${pt(r1, 0)} M${pt(r0, 0)} A${r0} ${r0} 0 1 0 ${pt(r0, 0.5)} A${r0} ${r0} 0 1 0 ${pt(r0, 0)} Z`;
  }
  const large = a1 - a0 > 0.5 ? 1 : 0;
  return `M${pt(r1, a0)} A${r1} ${r1} 0 ${large} 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 ${large} 0 ${pt(r0, a0)} Z`;
}

/** The point at radius r, angle a (turns). */
export function polar(r: number, a: number): [number, number] {
  const t = 2 * Math.PI * a - Math.PI / 2;
  return [r * Math.cos(t), r * Math.sin(t)];
}
