/**
 * A move tree for working through a puzzle: the game up to it, the solution you write (with the
 * opponent's other replies as branches), Lichess's solution and whatever you explore afterwards —
 * one tree, each move tagged by where it came from. Pure (mutable, cheap to copy by reference).
 */
import type { Chess } from 'chessops/chess';
import { makeSquare, squareRank } from 'chessops/util';
import { keyOf, playSan, playUci, startPos } from './chess';
import { judgeMove } from './puzzle';

/** (`extra`: a line added to Lichess's, lib/puzzleExtend.) */
export type NodeTag = 'game' | 'mine' | 'solution' | 'extra' | 'explore';

export interface TreeNode {
  id: string;
  parent?: string;
  uci: string;
  san: string;
  key: string;
  pos: Chess;
  /** Moves from the tree's start (for move numbers). */
  ply: number;
  children: string[];
  tags: NodeTag[];
}

export class MoveTree {
  readonly nodes = new Map<string, TreeNode>();
  readonly root = 'root';

  /** `ply`: the plies before the start, for move numbers (1 when Black moves first: "1...Kd5"). */
  constructor(start: Chess = startPos(), ply = 0) {
    this.nodes.set(this.root, { id: this.root, uci: '', san: '', key: keyOf(start), pos: start, ply, children: [], tags: [] });
  }

  get(id: string): TreeNode {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`No node ${id}`);
    return n;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  children(id: string): TreeNode[] {
    return this.get(id).children.map((c) => this.get(c));
  }

  /** Play a move (UCI) after a node; an existing move is reused (and gets the tag). Undefined if illegal. */
  add(parentId: string, uci: string, tag: NodeTag): string | undefined {
    const parent = this.get(parentId);
    const played = playUci(parent.pos, uci);
    if (!played) return undefined;
    const id = `${parentId} ${played.uci}`;
    const existing = this.nodes.get(id);
    if (existing) {
      if (!existing.tags.includes(tag)) existing.tags.push(tag);
      return id;
    }
    this.nodes.set(id, { id, parent: parentId, uci: played.uci, san: played.san, key: played.key, pos: played.pos, ply: parent.ply + 1, children: [], tags: [tag] });
    parent.children.push(id);
    return id;
  }

  addSan(parentId: string, san: string, tag: NodeTag): string | undefined {
    const played = playSan(this.get(parentId).pos, san);
    return played ? this.add(parentId, played.uci, tag) : undefined;
  }

  /** The nodes from the start to `id` (not the start itself). */
  path(id: string): TreeNode[] {
    const out: TreeNode[] = [];
    for (let n: TreeNode | undefined = this.get(id); n && n.id !== this.root; n = n.parent ? this.get(n.parent) : undefined) out.unshift(n);
    return out;
  }

  /** Is `id` at or after `ancestor`? */
  isUnder(id: string, ancestor: string): boolean {
    for (let n: string | undefined = id; n; n = this.nodes.get(n)?.parent) if (n === ancestor) return true;
    return false;
  }

  /** The first-choice line from a node: its first child, that one's first child, and so on. */
  mainline(fromId: string): TreeNode[] {
    const out: TreeNode[] = [];
    for (let kids = this.children(fromId); kids.length; kids = this.children(kids[0].id)) out.push(kids[0]);
    return out;
  }

  /** Remove a node and everything after it. */
  remove(id: string) {
    const n = this.nodes.get(id);
    if (!n || !n.parent) return;
    const parent = this.get(n.parent);
    parent.children = parent.children.filter((c) => c !== id);
    const stack = [id];
    while (stack.length) {
      const x = this.nodes.get(stack.pop()!);
      if (!x) continue;
      this.nodes.delete(x.id);
      stack.push(...x.children);
    }
  }
}

/** The moves after a node, each with its tags, in order (a node before its children, first choices first). */
export type TreeSnapshot = [id: string, tags: NodeTag[]][];

/**
 * What's been added after `fromId` (your lines, the solution, what you explored), to keep and add back
 * later with restoreTree, e.g. a puzzle you were writing when you left the tab. Node ids are the moves'
 * path, so they come back the same and a kept cursor still points at its move.
 */
export function snapshotTree(tree: MoveTree, fromId: string, keep: (n: TreeNode) => NodeTag[] = (n) => n.tags): TreeSnapshot {
  const out: TreeSnapshot = [];
  // (A move kept for none of its tags is left out, but not what follows it: e.g. the game's moves,
  // which come back with the puzzle, and your lines after them.)
  const walk = (id: string) => {
    for (const k of tree.children(id)) {
      const tags = keep(k);
      if (tags.length) out.push([k.id, tags]);
      walk(k.id);
    }
  };
  walk(fromId);
  return out;
}

/** Add a snapshot's moves back (where they still play); the ids of the moves it added. */
export function restoreTree(tree: MoveTree, snap: TreeSnapshot): string[] {
  const added: string[] = [];
  for (const [id, tags] of snap) {
    const cut = id.lastIndexOf(' ');
    if (cut < 0) continue;
    const parent = id.slice(0, cut);
    if (!tree.has(parent)) continue;
    for (const tag of tags) {
      const got = tree.add(parent, id.slice(cut + 1), tag);
      if (got && !added.includes(got)) added.push(got);
    }
  }
  return added;
}

/**
 * "Same answer to…": your answer to one of their moves, written against their other moves too — every
 * other move of the piece they moved (`piece`, e.g. any king move), or every other legal reply (`all`).
 * Each reply your answer is still legal after gets it as a branch (the reply's node id is returned);
 * the replies it isn't legal after are returned by name: those need a thought of their own.
 */
export function sameAnswer(tree: MoveTree, answerId: string, scope: 'piece' | 'all'): { added: string[]; skipped: string[] } {
  const answer = tree.get(answerId);
  const theirs = answer.parent ? tree.get(answer.parent) : undefined;
  const at = theirs?.parent ? tree.get(theirs.parent) : undefined;
  const added: string[] = [];
  const skipped: string[] = [];
  if (!theirs || !at) return { added, skipped };
  const done = new Set(at.children);
  for (const [from, dests] of at.pos.allDests()) {
    if (scope === 'piece' && makeSquare(from) !== theirs.uci.slice(0, 2)) continue;
    const pawn = at.pos.board.get(from)?.role === 'pawn';
    for (const to of dests) {
      const promo = pawn && (squareRank(to) === 0 || squareRank(to) === 7) ? 'q' : '';
      const reply = playUci(at.pos, makeSquare(from) + makeSquare(to) + promo);
      if (!reply) continue;
      const replyId = `${at.id} ${reply.uci}`;
      if (done.has(replyId)) continue; // already written (castling shows up twice)
      done.add(replyId);
      if (!playUci(reply.pos, answer.uci)) {
        skipped.push(reply.san);
        continue;
      }
      const id = tree.add(at.id, reply.uci, 'mine')!;
      tree.add(id, answer.uci, 'mine');
      added.push(id);
    }
  }
  return { added, skipped };
}

/**
 * The move you wrote last, while nothing is written after it: the square its piece came from and the position it
 * was made in. That square is empty in your line, so no reply starts there: a tap on it (where the still board
 * mostly still shows the piece) can only mean putting the move right (rewriteLast).
 */
export function lastWritten(tree: MoveTree, id: string): { from: string; before: TreeNode } | undefined {
  const n = tree.get(id);
  if (!n.parent || n.children.length || !n.tags.includes('mine')) return undefined;
  return { from: n.uci.slice(0, 2), before: tree.get(n.parent) };
}

/** Another move in place of the one you wrote last (its place among your branches too). Undefined if it isn't legal there. */
export function rewriteLast(tree: MoveTree, id: string, uci: string): string | undefined {
  const last = lastWritten(tree, id);
  const next = last && tree.add(last.before.id, uci, 'mine');
  if (!last || !next || next === id) return next;
  const kids = last.before.children.filter((c) => c !== next);
  last.before.children = kids.map((c) => (c === id ? next : c));
  tree.nodes.delete(id);
  return next;
}

export interface WrittenGrade {
  /** Your written lines contain the solution: every move of yours right, their best defense considered. */
  win: boolean;
  /** Where it went wrong: the position, and the solution's move there. */
  wrongAt?: { nodeId: string; expected: string; yours: boolean };
}

/** Your answer where you wrote more than one move of yours: the position's node, and the move's. */
export type Picks = ReadonlyMap<string, string>;

/** The moves you wrote from a position; where you've said which one is your answer, only that one. */
function answers(tree: MoveTree, id: string, picks?: Picks): TreeNode[] {
  const written = tree.children(id).filter((k) => k.tags.includes('mine'));
  const pick = picks?.get(id);
  return pick === undefined ? written : written.filter((k) => k.id === pick);
}

/**
 * A line added to a puzzle that's over (lib/puzzleExtend), its own solution in the tree: the first move of yours in the
 * line that you haven't found or written (its place in the line). Undefined: you have it all.
 */
export function toAnswer(tree: MoveTree, startId: string, line: readonly string[], picks?: Picks): number | undefined {
  let id = startId;
  for (const [i, uci] of line.entries()) {
    const next = `${id} ${uci}`;
    const is = (tag: NodeTag) => tree.has(next) && tree.get(next).tags.includes(tag);
    // (Their reply: written, or answered on the board, where only your answer is yours.)
    const known = is('solution') || (i % 2 ? is('mine') || (tree.has(next) && tree.children(next).some((k) => k.uci === line[i + 1] && k.tags.includes('mine'))) : answers(tree, id, picks).some((k) => k.id === next));
    if (!known) return i % 2 ? i + 1 : i;
    id = next;
  }
  return undefined;
}

/**
 * The next position where you wrote more than one move of your own and haven't said which one is your answer; none:
 * your lines are ready to grade. Asked for the whole of your answer, whatever the solution is, so that being asked
 * never says which of your moves were right.
 */
export function openChoice(tree: MoveTree, startId: string, picks: Picks): string | undefined {
  const walk = (id: string, yours: boolean): string | undefined => {
    const moves = answers(tree, id, picks);
    if (yours && moves.length > 1) return id;
    for (const k of moves) {
      const open = walk(k.id, !yours);
      if (open) return open;
    }
    return undefined;
  };
  return walk(startId, true);
}

/** The end of your main line: your answers (`picks`), else the first move you wrote at each turn. */
export function answerEnd(tree: MoveTree, startId: string, picks: Picks): string {
  let id = startId;
  for (let next = answers(tree, id, picks)[0]; next; next = answers(tree, id, picks)[0]) id = next.id;
  return id;
}

/**
 * Check your written solution against the puzzle's: along the solution, at each of your turns your
 * answer must be right (the solution's move, or any move that mates, as on Lichess), and at each
 * of theirs you must have written their move (a reply you didn't write is then played through for you to
 * answer on the spot — see PuzzleSolver). Where you wrote several moves, only the one in `picks` counts (any of
 * them, where there's no pick).
 */
export function gradeWritten(tree: MoveTree, startId: string, solution: readonly string[], picks?: Picks): WrittenGrade {
  let id = startId;
  for (let step = 0; step < solution.length; step++) {
    const node = tree.get(id);
    const written = answers(tree, id, picks);
    if (step % 2 === 0) {
      const right = written.find((k) => judgeMove(node.pos, solution, step, k.uci) !== 'wrong');
      if (!right) return { win: false, wrongAt: { nodeId: id, expected: solution[step], yours: true } };
      if (judgeMove(node.pos, solution, step, right.uci) === 'solved') return { win: true };
      id = right.id;
    } else {
      const reply = written.find((k) => k.uci === solution[step]);
      if (!reply) return { win: false, wrongAt: { nodeId: id, expected: solution[step], yours: false } };
      id = reply.id;
    }
  }
  return { win: true };
}

export interface LinesGrade {
  /** Every line right. */
  win: boolean;
  /** A move of yours that isn't the line's: the position, your move there, and what the line has. */
  wrong?: { nodeId: string; mine?: string; expected: string };
  /**
   * The lines you didn't write to the end, in order, each to be answered on the spot from their reply after `nodeId`:
   * one you didn't write, or (`stopped`) one your line stops at.
   */
  missing: { line: readonly string[]; nodeId: string; stopped?: true }[];
}

/**
 * Your written answer against a solution of several lines (lib/tacticCards solutionLines: the main one, then the
 * other replies you must have seen), each graded as gradeWritten grades one, with the same `picks`. A wrong move
 * anywhere is a miss; the replies you didn't answer are all listed. `holds`: moves of yours (node ids) found to hold
 * though a line has another one: what follows them isn't checked. `more`: a position from your game, where a line of
 * yours that stops at a reply of theirs is asked on from there instead of being wrong.
 */
export function gradeLines(tree: MoveTree, startId: string, lines: readonly (readonly string[])[], picks?: Picks, { holds, more = false }: { holds?: ReadonlySet<string>; more?: boolean } = {}): LinesGrade {
  const missing: LinesGrade['missing'] = [];
  for (const line of lines) {
    const { win, wrongAt } = gradeWritten(tree, startId, line, picks);
    if (win || !wrongAt) continue;
    const { nodeId, expected } = wrongAt;
    if (!wrongAt.yours) {
      missing.push({ line, nodeId });
      continue;
    }
    const mine = answers(tree, nodeId, picks);
    if (mine.some((k) => holds?.has(k.id))) continue;
    const parent = tree.get(nodeId).parent;
    if (more && !mine.length && nodeId !== startId && parent) missing.push({ line, nodeId: parent, stopped: true });
    else return { win: false, wrong: { nodeId, ...(mine[0] ? { mine: mine[0].id } : {}), expected }, missing: [] };
  }
  return { win: !missing.length, missing };
}
