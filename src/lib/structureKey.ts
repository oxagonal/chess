/**
 * Exact pawn structures, found in your games rather than from a list (the research behind it: ChessBase
 * ranks by similarity and leaves the a-, b- and h-pawns out; Flores Rios's 28 structures are nearly all
 * defined by the c- to f-pawns and the open files). A structure's key, per side:
 *   - the d- and e-pawns on their exact squares;
 *   - the c- and f-pawns exact once past their third rank or touching an enemy pawn (blocked, or a pawn
 *     capture either way), otherwise just "there" (c2 and c3 are the same structure, c4 isn't);
 *   - the a-, b-, g- and h-files by how many pawns each has (a3, h3 or g3 don't matter; a missing b-pawn,
 *     say after ...bxc6, does).
 * Two keys are never the same structure with different d/e squares, or a c- or f-pawn on one side and not
 * the other; small differences (a c/f pawn's square, a flank pawn) let a rare structure join a common one.
 */
import type { Position } from 'chessops/chess';
import { playSan, startPos, type Color } from './chess';

const FILES = 'abcdefgh';
const CENTER = [2, 3, 4, 5];
const EXACT = [3, 4];

function sideKey(pos: Position, color: Color): string {
  const own = new Set<number>();
  const opp = new Set<number>();
  for (const sq of pos.board.pawn.intersect(pos.board[color])) own.add(sq);
  for (const sq of pos.board.pawn.intersect(pos.board[color === 'white' ? 'black' : 'white'])) opp.add(sq);
  const dir = color === 'white' ? 8 : -8;
  const toks: string[] = [];
  for (let f = 0; f < 8; f++) {
    const ranks: number[] = [];
    for (const sq of own) if ((sq & 7) === f) ranks.push(sq >> 3);
    if (!ranks.length) continue;
    ranks.sort((a, b) => a - b);
    if (!CENTER.includes(f)) {
      toks.push(FILES[f].repeat(ranks.length));
      continue;
    }
    let out = '';
    for (const r of ranks) {
      const sq = r * 8 + f;
      const ahead = sq + dir;
      const contact = opp.has(ahead) || (f > 0 && opp.has(ahead - 1)) || (f < 7 && opp.has(ahead + 1));
      const rel = color === 'white' ? r + 1 : 8 - r;
      const home = (rel === 2 || rel === 3) && !contact;
      out += EXACT.includes(f) || !home ? String(r + 1) : '~';
    }
    toks.push(FILES[f] + out);
  }
  return toks.join(' ');
}

/** The structure key of a position: "W a b c~ e5 f~ g h | B a c~ d5 e6 f~ g h". */
export function structureKey(pos: Position): string {
  return `W ${sideKey(pos, 'white')} | B ${sideKey(pos, 'black')}`;
}

interface Parsed {
  /** Per side, per file: its token (without the file letter) or undefined. */
  w: (string | undefined)[];
  b: (string | undefined)[];
}
function parse(key: string): Parsed {
  const [w, b] = key.split(' | ').map((half) => {
    const files: (string | undefined)[] = Array(8).fill(undefined);
    for (const tok of half.slice(2).split(' ').filter(Boolean)) files[FILES.indexOf(tok[0])] = tok;
    return files;
  });
  return { w, b };
}

/**
 * How far apart two structures are: Infinity when they're different structures (other d/e squares, a c-
 * or f-pawn on one side only); 2 for each c/f pawn on another square, 1 for each flank pawn more or less.
 */
export function structureDistance(a: string, b: string): number {
  if (a === b) return 0;
  const A = parse(a);
  const B = parse(b);
  let cost = 0;
  for (const side of ['w', 'b'] as const) {
    for (let f = 0; f < 8; f++) {
      const x = A[side][f];
      const y = B[side][f];
      if (EXACT.includes(f)) {
        if (x !== y) return Infinity;
      } else if (CENTER.includes(f)) {
        if (!!x !== !!y) return Infinity;
        if (x !== y) cost += 2;
      } else {
        cost += Math.abs((x?.length ?? 0) - (y?.length ?? 0));
      }
    }
  }
  return cost;
}

/** From ply 12; a structure counts once it has held for 6 plies. */
const FROM = 12;
const HOLD = 6;
const UNTIL = 60;

export interface HeldStructure {
  key: string;
  /** The first ply it held from. */
  ply: number;
  /** How many plies it held. */
  plies: number;
}

/** The structures a game holds for at least 6 plies from move 6 on (in order), and its main one: the first from move 8 on. */
export function gameStructures(sans: readonly string[]): { held: HeldStructure[]; main?: HeldStructure } {
  let pos: Position = startPos();
  const held: HeldStructure[] = [];
  let cur: { key: string; from: number } | undefined;
  const close = (end: number) => {
    if (cur && end - cur.from >= HOLD) held.push({ key: cur.key, ply: cur.from, plies: end - cur.from });
  };
  let ply = 0;
  for (; ply < Math.min(sans.length, UNTIL); ply++) {
    const r: { pos: Position } | undefined = playSan(pos, sans[ply]);
    if (!r) break;
    pos = r.pos;
    const at = ply + 1;
    if (at < FROM) continue;
    const key = structureKey(pos);
    if (cur?.key === key) continue;
    close(at);
    cur = { key, from: at };
  }
  close(ply + 1);
  return { held, main: held.find((h) => h.ply >= 16) ?? held[0] };
}

export interface StructureGroup<T> {
  key: string;
  items: T[];
  /** Keys of rarer structures folded in (close enough). */
  merged: string[];
}

/**
 * Your games grouped by structure: each key with at least `min` games is a group; a rarer one joins the
 * nearest group within distance 2 (else it's left out, as rare).
 */
export function groupByStructure<T>(items: readonly { key: string; item: T }[], min: number): { groups: StructureGroup<T>[]; rare: T[] } {
  const by = new Map<string, T[]>();
  for (const { key, item } of items) by.set(key, [...(by.get(key) ?? []), item]);
  const groups: StructureGroup<T>[] = [...by.entries()].filter(([, v]) => v.length >= min).map(([key, v]) => ({ key, items: [...v], merged: [] }));
  const rare: T[] = [];
  for (const [key, v] of by) {
    if (v.length >= min) continue;
    let best: StructureGroup<T> | undefined;
    let bestD = 3;
    for (const g of groups) {
      const d = structureDistance(key, g.key);
      if (d < bestD) [best, bestD] = [g, d];
    }
    if (best) {
      best.items.push(...v);
      best.merged.push(key);
    } else rare.push(...v);
  }
  groups.sort((a, b) => b.items.length - a.items.length);
  return { groups, rare };
}

/** A structure in words: "White e5 (no d-pawn) against Black d5–e6 (no b-pawn)", from White's side. */
export function describeStructure(key: string): string {
  const p = parse(key);
  const side = (files: (string | undefined)[]) => {
    const chain: string[] = [];
    const notes: string[] = [];
    for (let f = 2; f <= 5; f++) {
      const t = files[f];
      if (!t) {
        notes.push(`no ${FILES[f]}-pawn`);
        continue;
      }
      for (const ch of t.slice(1)) if (ch !== '~') chain.push(`${FILES[f]}${ch}`);
      if (t.length > 2) notes.push(`doubled ${FILES[f]}-pawns`);
    }
    for (const f of [0, 1, 6, 7]) {
      const t = files[f];
      if (!t) notes.push(`no ${FILES[f]}-pawn`);
      else if (t.length > 1) notes.push(`doubled ${FILES[f]}-pawns`);
    }
    return { chain: chain.join('–') || 'pawns at home', notes };
  };
  const w = side(p.w);
  const b = side(p.b);
  const part = (name: string, s: { chain: string; notes: string[] }) => `${name} ${s.chain}${s.notes.length ? ` (${s.notes.join(', ')})` : ''}`;
  return `${part('White', w)} against ${part('Black', b)}`;
}
