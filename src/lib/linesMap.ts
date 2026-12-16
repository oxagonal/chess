/**
 * A map of your lines: every position once, as a dot on rings around the start (a ring per move), each
 * joined to the move it came from by a branch. Where two move orders reach the same position, both run
 * into the same dot: the first way in (the shallowest) is its branch, the others are transposition edges.
 * Angles share the circle out by lines, so rare lines get room to be read; how often you meet a position
 * (the last coverage run, else its share of your lines) is its weight, for the branch's thickness and the
 * dot's size.
 */
import type { RepGraph } from './graph';

export interface MapNode {
  key: string;
  /** Rings from the center (0 = the center). */
  depth: number;
  /** Angle in turns (0–1), clockwise from the top. */
  angle: number;
  /** The move that leads here along its branch, and from where. */
  san?: string;
  parent?: string;
  /** The moves from the center along its branch. */
  sans: string[];
  /** Your move (else your opponent's). */
  mine: boolean;
  /** Which of the center's moves it's under (its color). */
  family: number;
  /** 0–1: how often you meet it compared with the center (probability), else its share of the lines. */
  weight: number;
  /** Lines (leaves) under it along the branches. */
  lines: number;
}

export interface MapEdge {
  from: string;
  to: string;
  san: string;
}

export interface LinesMap {
  nodes: MapNode[];
  /** Other move orders into a position that has its own branch already. */
  transpositions: MapEdge[];
  depth: number;
  byProb: boolean;
}

export function linesMapLayout(graph: RepGraph, opts: { root?: string; maxDepth: number; prob?: (key: string) => number | undefined }): LinesMap {
  const rootKey = opts.root ?? graph.root;
  interface B {
    key: string;
    depth: number;
    san?: string;
    parent?: string;
    sans: string[];
    mine: boolean;
    family: number;
    kids: B[];
    lines: number;
    a0: number;
    a1: number;
  }
  const root: B = { key: rootKey, depth: 0, sans: [], mine: false, family: -1, kids: [], lines: 0, a0: 0, a1: 1 };
  const byKey = new Map<string, B>([[rootKey, root]]);
  const extra: MapEdge[] = [];
  // Breadth first: a position's branch is its shallowest way in.
  const queue: B[] = [root];
  while (queue.length) {
    const n = queue.shift()!;
    if (n.depth >= opts.maxDepth) continue;
    graph.childrenOf(n.key).forEach((m, i) => {
      const seen = byKey.get(m.toKey);
      if (seen) {
        if (seen !== n) extra.push({ from: n.key, to: m.toKey, san: m.san });
        return;
      }
      const c: B = { key: m.toKey, depth: n.depth + 1, san: m.san, parent: n.key, sans: [...n.sans, m.san], mine: m.mine, family: n.depth === 0 ? i : n.family, kids: [], lines: 0, a0: 0, a1: 0 };
      byKey.set(m.toKey, c);
      n.kids.push(c);
      queue.push(c);
    });
  }
  const count = (n: B): number => (n.lines = n.kids.length ? n.kids.reduce((t, c) => t + count(c), 0) : 1);
  count(root);
  const spread = (n: B) => {
    let at = n.a0;
    for (const c of n.kids) {
      const share = ((n.a1 - n.a0) * c.lines) / n.lines;
      c.a0 = at;
      c.a1 = at + share;
      at += share;
      spread(c);
    }
  };
  spread(root);
  const rootProb = opts.prob?.(rootKey);
  const byProb = !!rootProb;
  const nodes: MapNode[] = [...byKey.values()].map((n) => {
    const p = byProb ? opts.prob!(n.key) : undefined;
    return {
      key: n.key,
      depth: n.depth,
      angle: n.depth === 0 ? 0 : (n.a0 + n.a1) / 2,
      san: n.san,
      parent: n.parent,
      sans: n.sans,
      mine: n.mine,
      family: n.family,
      weight: byProb ? Math.min(1, (p ?? 0) / rootProb!) : n.lines / root.lines,
      lines: n.lines,
    };
  });
  return { nodes, transpositions: extra.filter((e) => byKey.has(e.from)), depth: Math.max(0, ...nodes.map((n) => n.depth)), byProb };
}

/** The point at radius r, angle a (turns, clockwise from the top). */
export function polar(r: number, a: number): [number, number] {
  const t = 2 * Math.PI * a - Math.PI / 2;
  return [r * Math.cos(t), r * Math.sin(t)];
}

/** A branch from (r0, a0) out to (r1, a1): leaves along its own angle, arrives along the child's. */
export function branchPath(r0: number, a0: number, r1: number, a1: number): string {
  const rm = (r0 + r1) / 2;
  const [x0, y0] = polar(r0, a0);
  const [c1x, c1y] = polar(rm, a0);
  const [c2x, c2y] = polar(rm, a1);
  const [x1, y1] = polar(r1, a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

/** A transposition: a curve bowing toward the center between two dots. */
export function crossPath(r0: number, a0: number, r1: number, a1: number): string {
  let d = a1 - a0;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  const mid = a0 + d / 2;
  const [x0, y0] = polar(r0, a0);
  const [cx, cy] = polar(Math.min(r0, r1) * (0.55 - Math.min(0.35, Math.abs(d))), mid);
  const [x1, y1] = polar(r1, a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}
