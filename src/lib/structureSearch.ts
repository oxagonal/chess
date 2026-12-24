/**
 * Position search: strong over-the-board games (the structure index, lib/otbExplorer) with the same pawn
 * structure as a position of yours, from any opening, the closest piece placement first, and what the
 * players did next in them: the pawn moves (breaks, levers) and where the pieces went.
 */
import type { Position } from 'chessops/chess';
import { playSan, startPos, type Color } from './chess';
import { decodeMoves } from './gamesdb';
import { structureDistance } from './structureKey';
import type { StructureGame } from './otbExplorer';

export interface StructureMatch {
  game: StructureGame;
  /** 0: the same structure; more: a near variant (lib/structureKey's distance, and a fianchetto that differs). */
  distance: number;
  /** A fianchetto that differs from yours, said: "with …g6", "without your g3". */
  fianchetto?: string;
  /** Share of the pieces (not pawns) standing on the same squares as in your position, 0–1. */
  placement: number;
  /** Material (not pawns) equal to yours. */
  sameMaterial: boolean;
  /** The game's moves (SAN) and the position at the structure. */
  sans: string[];
  pos: Position;
}

/** How far into a game to look for what was played after the structure. */
export const NEXT_PLIES = 16;

function playTo(sans: readonly string[], ply: number): Position | undefined {
  let pos: Position = startPos();
  for (let i = 0; i < ply; i++) {
    const r: { pos: Position } | undefined = sans[i] ? playSan(pos, sans[i]) : undefined;
    if (!r) return undefined;
    pos = r.pos;
  }
  return pos;
}

const PIECE_VALUE: Record<string, number> = { knight: 3, bishop: 3, rook: 5, queen: 9 };
function material(pos: Position): string {
  let w = 0;
  let b = 0;
  for (const [, p] of pos.board) {
    const v = PIECE_VALUE[p.role] ?? 0;
    if (p.color === 'white') w += v;
    else b += v;
  }
  return `${w}-${b}`;
}

/** Pieces (kings too: where they castled matters; not pawns) on the same squares as in yours, as a share. */
function placementOf(a: Position, b: Position): number {
  let same = 0;
  let total = 0;
  for (const [sq, p] of a.board) {
    if (p.role === 'pawn') continue;
    total++;
    const q = b.board.get(sq);
    if (q && q.role === p.role && q.color === p.color) same++;
  }
  return total ? same / total : 0;
}

/**
 * A game the database has but isn't a reference game: an unnamed player ("NN", often a computer's
 * opponent, rated like an engine) or a computer ("Hannibal 1.3 x64 4CPU"). Names alone (Fritz, Rybka)
 * aren't enough: people have them too.
 */
export function notAReference(game: StructureGame): boolean {
  return [game[1], game[2]].some((n) => /^(nn|n\.n\.|\?|unknown)$/i.test(n.trim()) || /\bx(64|86)\b|\b\d*\s?cpus?\b/i.test(n));
}

/**
 * The fianchettos in a position, by their pawns: a g- or b-pawn on its third rank (g3, b3; …g6, …b6), its bishop's
 * long diagonal opened. The structure's key counts flank pawns only (g2 and g3 are the same there), but a fianchetto
 * changes the plans (Modern Benoni's …g6 and …Bg7 against an Old Benoni's …Be7; an IQP with a fianchettoed bishop
 * on it): it counts here, whether the bishop is still there or not (traded later, the plans were made with it).
 */
export type Fianchettos = { white: { g: boolean; b: boolean }; black: { g: boolean; b: boolean } };
export function fianchettosOf(pos: Position): Fianchettos {
  const pawn = (color: Color, sq: number) => {
    const p = pos.board.get(sq);
    return !!p && p.role === 'pawn' && p.color === color;
  };
  // (On the third rank and not also on the second: a doubled pawn isn't a fianchetto.)
  const has = (color: Color, file: number) => (color === 'white' ? pawn('white', 16 + file) && !pawn('white', 8 + file) : pawn('black', 40 + file) && !pawn('black', 48 + file));
  return { white: { g: has('white', 6), b: has('white', 1) }, black: { g: has('black', 6), b: has('black', 1) } };
}

/** How far past the structure's start a fianchetto still counts as part of it (one often comes a few moves later). */
export const FIANCHETTO_WINDOW = 12;

/** The fianchettos a game has at a structure: at its start or within FIANCHETTO_WINDOW plies of it. */
export function fianchettosAround(sans: readonly string[], ply: number, at?: Position): Fianchettos | undefined {
  // (`at`: the position at `ply`, when it's been played to already.)
  let pos = at ?? playTo(sans, ply);
  if (!pos) return undefined;
  const out = fianchettosOf(pos);
  for (let i = ply; i < Math.min(sans.length, ply + FIANCHETTO_WINDOW); i++) {
    const r: { pos: Position } | undefined = playSan(pos, sans[i]);
    if (!r) break;
    pos = r.pos;
    const f = fianchettosOf(pos);
    for (const c of ['white', 'black'] as const) for (const w of ['g', 'b'] as const) out[c][w] ||= f[c][w];
  }
  return out;
}

/** A fianchetto on one side and not the other costs as much as a c- or f-pawn on another square. */
const FIANCHETTO_COST = 2;

/** How a game's fianchettos differ from yours: the cost, and in words ("with …g6", "without your g3"). */
function fianchettoDiff(a: Fianchettos, b: Fianchettos): { cost: number; words?: string } {
  const words: string[] = [];
  for (const color of ['white', 'black'] as const) {
    for (const wing of ['g', 'b'] as const) {
      if (a[color][wing] === b[color][wing]) continue;
      const pawn = `${color === 'black' ? '…' : ''}${wing}${color === 'white' ? 3 : 6}`;
      words.push(b[color][wing] ? `with ${pawn}` : `without your ${pawn}`);
    }
  }
  return { cost: words.length * FIANCHETTO_COST, ...(words.length ? { words: `${words.join(', ')} (fianchetto)` } : {}) };
}

/**
 * The games near `key` (distance up to 2, a fianchetto that differs counting too), best first: same structure, then
 * the closest placement and the same material, then the strongest.
 */
export function matchStructure(
  games: readonly StructureGame[],
  key: string,
  mine: Position,
  limit = 200,
  /** Your fianchettos, when known past `mine` (your game's moves after its structure began: fianchettosAround). */
  mineFianchettos: Fianchettos = fianchettosOf(mine),
): StructureMatch[] {
  const near = games
    .filter((game) => !notAReference(game))
    .map((game) => ({ game, distance: structureDistance(game[0], key) }))
    .filter((m) => m.distance <= 2)
    .sort((a, b) => a.distance - b.distance || b.game[3] + b.game[4] - (a.game[3] + a.game[4]))
    .slice(0, limit);
  const myMaterial = material(mine);
  const out: StructureMatch[] = [];
  for (const { game, distance: pawns } of near) {
    const sans = decodeMoves(game[9]);
    const pos = playTo(sans, game[7]);
    if (!pos) continue;
    const f = fianchettoDiff(mineFianchettos, fianchettosAround(sans, game[7], pos) ?? fianchettosOf(pos));
    const distance = pawns + f.cost;
    if (distance > 2) continue;
    out.push({ game, distance, ...(f.words ? { fianchetto: f.words } : {}), placement: placementOf(mine, pos), sameMaterial: material(pos) === myMaterial, sans, pos });
  }
  const rank = (m: StructureMatch) => m.placement + (m.sameMaterial ? 0.25 : 0) - m.distance * 0.2;
  return out.sort((a, b) => rank(b) - rank(a) || b.game[3] + b.game[4] - (a.game[3] + a.game[4]));
}

export interface NextIdea {
  /** "b5", "f4", "dxc5" (a pawn move), or "Nd5" (a piece's square). */
  move: string;
  /** Games in which it was played in the moves after the structure. */
  games: number;
  /** Their score for the side that played it, 0–1. */
  score: number;
}

/** What each side did in the moves after the structure, most common first: pawn moves, and squares the pieces went to. */
export function nextIdeas(matches: readonly StructureMatch[], plies = NEXT_PLIES): Record<Color, { pawns: NextIdea[]; pieces: NextIdea[] }> {
  const tally = { white: { pawns: new Map<string, number[]>(), pieces: new Map<string, number[]>() }, black: { pawns: new Map<string, number[]>(), pieces: new Map<string, number[]>() } };
  for (const m of matches) {
    const from = m.game[7];
    const result = m.game[6];
    const seen = new Set<string>();
    for (let i = from; i < Math.min(m.sans.length, from + plies); i++) {
      const side: Color = i % 2 === 0 ? 'white' : 'black';
      const san = m.sans[i].replace(/[+#!?]/g, '');
      if (san.startsWith('O-O')) continue;
      const pawn = /^[a-h]/.test(san);
      const move = pawn ? san.replace(/=.*/, '') : `${san[0]}${san.slice(-2)}`;
      const k = `${side}|${pawn ? 'p' : 'n'}|${move}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const map = pawn ? tally[side].pawns : tally[side].pieces;
      const t = map.get(move) ?? [0, 0];
      t[0]++;
      t[1] += result === 3 ? 0.5 : (result === 1) === (side === 'white') ? 1 : 0;
      map.set(move, t);
    }
  }
  const top = (map: Map<string, number[]>) =>
    [...map]
      .map(([move, [games, points]]) => ({ move, games, score: points / games }))
      .sort((a, b) => b.games - a.games)
      .slice(0, 5);
  return {
    white: { pawns: top(tally.white.pawns), pieces: top(tally.white.pieces) },
    black: { pawns: top(tally.black.pawns), pieces: top(tally.black.pieces) },
  };
}
