/**
 * The map of your lines: the whole repertoire as rows of bars, a column per move from left to right. Every
 * position is a bar once, as tall as how often you meet it (the last coverage run; else its share of your
 * lines), softened so rare lines still show; its moves share its height out, most played first. Besides your
 * lines a bar can be another move order into a position already drawn (it "joins" it), a common reply you
 * don't answer yet, or your move missing where one's needed (holes, from the coverage run).
 *
 * The layout is in shares of the height (y0–y1, 0–1) and moves from the start (depth): the view zooms by
 * showing a part of it (components/LinesMap).
 */
import type { RepGraph } from './graph';
import { keyOf, playSan, posFromFen } from './chess';
import type { CoverageGap, CoverageNode } from './types';

export type MapNodeKind = 'move' | 'joins' | 'hole' | 'unanswered';

export interface MapNode {
  /** Unique: the position's key for a move, else made from what it is. */
  id: string;
  kind: MapNodeKind;
  /** The position it shows (after the move; for a join, the position it joins). */
  key: string;
  parent?: string;
  /** Moves from the start of the map. */
  depth: number;
  san?: string;
  /** The moves from the start of the map. */
  sans: string[];
  /** Your move (else your opponent's). */
  mine: boolean;
  /** Its part of the height, 0–1. */
  y0: number;
  y1: number;
  /** How often you meet it (coverage run), when known. */
  prob?: number;
  /** Your lines through it. */
  lines: number;
  /** Its bars in the next column, in order. */
  kids: string[];
  /** The deepest move under it. */
  last: number;
}

export interface MapEdge {
  from: string;
  to: string;
  san: string;
}

export interface LinesMap {
  nodes: Map<string, MapNode>;
  root: MapNode;
  /** Heights from a coverage run (else from your lines). */
  byProb: boolean;
  /** Every move order into each position drawn more than once (as joins). */
  ways: Map<string, MapEdge[]>;
}

export interface LinesMapOptions {
  root?: string;
  prob?: (key: string) => number | undefined;
  /** The coverage run's holes: replies you don't answer, and positions with no move of yours. */
  gaps?: readonly CoverageGap[];
  unanswered?: readonly CoverageNode[];
  /** Below 1 rare moves get more room than their share (1: heights exactly as often as you meet them). */
  soften?: number;
}

export function linesMapLayout(graph: RepGraph, opts: LinesMapOptions = {}): LinesMap {
  const rootKey = opts.root ?? graph.root;
  const prob = opts.prob;
  const rootProb = prob?.(rootKey);
  const byProb = !!rootProb;
  const nodes = new Map<string, MapNode>();
  const root: MapNode = { id: rootKey, kind: 'move', key: rootKey, depth: 0, sans: [], mine: false, y0: 0, y1: 1, prob: rootProb, lines: 0, kids: [], last: 0 };
  nodes.set(rootKey, root);
  // Breadth first: a position's bar is its shallowest way in (the first move order found there); the other
  // ways in are joins.
  const ways = new Map<string, MapEdge[]>();
  const joins: { from: MapNode; to: string; san: string; mine: boolean }[] = [];
  const queue: MapNode[] = [root];
  while (queue.length) {
    const n = queue.shift()!;
    if (n.depth >= 120) continue;
    for (const m of graph.childrenOf(n.key)) {
      const edge = { from: n.key, to: m.toKey, san: m.san };
      const list = ways.get(m.toKey);
      if (list) list.push(edge);
      else ways.set(m.toKey, [edge]);
      if (nodes.has(m.toKey)) {
        if (m.toKey !== n.key) joins.push({ from: n, to: m.toKey, san: m.san, mine: m.mine });
        continue;
      }
      const c: MapNode = { id: m.toKey, kind: 'move', key: m.toKey, parent: n.id, depth: n.depth + 1, san: m.san, sans: [...n.sans, m.san], mine: m.mine, y0: 0, y1: 0, prob: prob?.(m.toKey), lines: 0, kids: [], last: 0 };
      nodes.set(c.id, c);
      n.kids.push(c.id);
      queue.push(c);
    }
  }
  for (const [k, list] of ways) if (list.length < 2) ways.delete(k);
  // Joins: a short bar where another move order runs into a position drawn elsewhere.
  for (const j of joins) {
    const id = `join:${j.from.id}>${j.to}|${j.san}`;
    if (nodes.has(id)) continue;
    nodes.set(id, { id, kind: 'joins', key: j.to, parent: j.from.id, depth: j.from.depth + 1, san: j.san, sans: [...j.from.sans, j.san], mine: j.mine, y0: 0, y1: 0, prob: prob?.(j.to), lines: 0, kids: [], last: 0 });
    j.from.kids.push(id);
  }
  // Holes, where the run found them: a common reply with no answer, and a position needing a move of yours.
  for (const g of opts.gaps ?? []) {
    const at = nodes.get(g.fromKey);
    if (!at || at.kind !== 'move') continue;
    const pos = posFromFen(g.fromKey);
    const played = pos ? playSan(pos, g.san) : undefined;
    if (!played) continue;
    const id = `hole:${g.fromKey}|${g.san}`;
    if (nodes.has(id)) continue;
    nodes.set(id, { id, kind: 'hole', key: keyOf(played.pos), parent: at.id, depth: at.depth + 1, san: played.san, sans: [...at.sans, played.san], mine: false, y0: 0, y1: 0, prob: g.prob, lines: 0, kids: [], last: 0 });
    at.kids.push(id);
  }
  for (const u of opts.unanswered ?? []) {
    const at = nodes.get(u.key);
    if (!at || at.kind !== 'move' || at.kids.length || u.myTurn === false) continue;
    const id = `unanswered:${u.key}`;
    nodes.set(id, { id, kind: 'unanswered', key: u.key, parent: at.id, depth: at.depth + 1, sans: at.sans, mine: true, y0: 0, y1: 0, prob: u.prob, lines: 0, kids: [], last: 0 });
    at.kids.push(id);
  }

  // Lines under each bar, and the deepest move.
  const count = (n: MapNode): void => {
    n.last = n.depth;
    let lines = 0;
    for (const id of n.kids) {
      const c = nodes.get(id)!;
      count(c);
      if (c.kind === 'move') lines += c.lines;
      n.last = Math.max(n.last, c.last);
    }
    n.lines = n.kind === 'move' ? lines || 1 : 0;
  };
  count(root);

  // How much of its parent's height a bar gets. With a run, a position reached several ways shares its
  // frequency out between them by how often each comes up; holes have their own frequency.
  const parentsProb = new Map<string, number>();
  if (byProb)
    for (const [k, list] of ways)
      parentsProb.set(
        k,
        list.reduce((t, e) => t + (prob!(e.from) ?? 0), 0),
      );
  const weight = (n: MapNode, parent: MapNode): number => {
    if (!byProb) return n.kind === 'move' ? n.lines : n.kind === 'joins' ? 1 : 0.5;
    if (n.kind === 'hole' || n.kind === 'unanswered') return n.prob ?? 0;
    const p = n.prob ?? 0;
    const all = parentsProb.get(n.key);
    const own = all && all > 0 ? (p * (prob!(parent.key) ?? 0)) / all : p;
    // (Not counted by the run: a sliver, not nothing.)
    return own > 0 ? Math.min(own, parent.prob ?? own) : (parent.prob ?? 0) * 0.01;
  };
  const soften = opts.soften ?? (byProb ? 0.6 : 0.8);
  const ORDER: Record<MapNodeKind, number> = { move: 0, unanswered: 0, joins: 1, hole: 2 };
  const place = (n: MapNode) => {
    if (!n.kids.length) return;
    const ws = new Map(n.kids.map((id) => [id, Math.pow(Math.max(0, weight(nodes.get(id)!, n)), soften)]));
    n.kids.sort((a, b) => ORDER[nodes.get(a)!.kind] - ORDER[nodes.get(b)!.kind] || ws.get(b)! - ws.get(a)!);
    const total = [...ws.values()].reduce((t, w) => t + w, 0);
    let at = n.y0;
    for (const id of n.kids) {
      const c = nodes.get(id)!;
      const share = total > 0 ? ws.get(id)! / total : 1 / n.kids.length;
      c.y0 = at;
      c.y1 = at = at + (n.y1 - n.y0) * share;
      place(c);
    }
  };
  place(root);
  return { nodes, root, byProb, ways };
}

/** The bars from the start of the map to this one. */
export function pathTo(map: LinesMap, id: string): MapNode[] {
  const out: MapNode[] = [];
  for (let n = map.nodes.get(id); n; n = n.parent ? map.nodes.get(n.parent) : undefined) out.unshift(n);
  return out;
}

/**
 * Which color each bar gets "by opening", as seen from a bar: the moves where its lines first split up
 * (below any single moves) each get a color, and everything under one keeps it.
 */
export function familiesFrom(map: LinesMap, from: string): Map<string, number> {
  const out = new Map<string, number>();
  let split = map.nodes.get(from);
  while (split && split.kids.filter((k) => map.nodes.get(k)!.kind === 'move').length === 1) split = map.nodes.get(split.kids.find((k) => map.nodes.get(k)!.kind === 'move')!);
  if (!split) return out;
  const mark = (id: string, f: number) => {
    out.set(id, f);
    for (const k of map.nodes.get(id)!.kids) mark(k, f);
  };
  split.kids.forEach((k, i) => mark(k, i));
  return out;
}
