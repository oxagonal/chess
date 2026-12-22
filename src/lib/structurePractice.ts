/**
 * Practice in a pawn structure (Positional): a strong game with the same pawns (the structure index, Lumbra's
 * Gigabase) played through as a model game, guessing your side's moves from where the structure starts. Kept as
 * a model game (db.modelGames, synced) under a "chapter" of its own for the structure and your color, so the
 * model game page plays it, keeps your guesses and what it teaches (two or three ideas). And Find the plan: which pawn move
 * strong players went for, on your position. Pure.
 */
import type { Position } from 'chessops/chess';
import { makeSquare, parseSquare } from 'chessops/util';
import type { Color } from './chess';
import { modelGameId, type ModelGame } from './modelGames';
import type { StructureGame } from './otbExplorer';

const PREFIX = 'pos:';

/** The model games' "chapter" for a structure and your color. */
export const structureChapterId = (color: Color, key: string) => `${PREFIX}${color}:${key}`;
export const isStructureChapter = (chapterId: string) => chapterId.startsWith(PREFIX);
/** The structure and color a structure chapter is for. */
export function structureOfChapter(chapterId: string): { color: Color; key: string } | undefined {
  if (!isStructureChapter(chapterId)) return undefined;
  const rest = chapterId.slice(PREFIX.length);
  const i = rest.indexOf(':');
  const color = rest.slice(0, i);
  if (color !== 'white' && color !== 'black') return undefined;
  return { color, key: rest.slice(i + 1) };
}

const RESULT = { 1: '1-0', 2: '0-1', 3: '1/2-1/2' } as const;

/** A strong game with your structure as a model game: guessing starts where the structure does (`ply`). */
export function structureModelGame(color: Color, key: string, g: StructureGame, sans: readonly string[], now = Date.now()): ModelGame {
  const [gameKey, white, black, whiteElo, blackElo, date, result, ply] = g;
  const chapterId = structureChapterId(color, key);
  const gameId = `lumbra:${gameKey}`;
  const res = RESULT[result] ?? '*';
  return {
    id: modelGameId(chapterId, gameId),
    chapterId,
    color,
    white,
    black,
    ...(whiteElo ? { whiteElo } : {}),
    ...(blackElo ? { blackElo } : {}),
    ...(date ? { year: Math.floor(date / 10000) } : {}),
    result: res,
    ...(result === 1 ? { winner: 'white' as const } : result === 2 ? { winner: 'black' as const } : {}),
    gameId,
    sans: [...sans],
    branch: sans.slice(0, ply),
    createdAt: now,
  };
}

/** How the structure's games went when you played them through: games, and your moves guessed of how many. */
export function practiceTally(games: readonly Pick<ModelGame, 'guesses' | 'studiedAt'>[]): { played: number; right: number; total: number } {
  let played = 0;
  let right = 0;
  let total = 0;
  for (const g of games) {
    if (!g.studiedAt) continue;
    played++;
    right += g.guesses?.right ?? 0;
    total += g.guesses?.total ?? 0;
  }
  return { played, right, total };
}

/**
 * A pawn move as strong players wrote it ("b5", "dxc5") on your position, if a pawn of yours can make it from
 * where it stands (a step, two from its first rank, or a capture from the file given): its squares and how
 * it's shown, e.g. b4–b5. (Find the plan's answers.)
 */
export function pawnMoveOn(pos: Position, side: Color, move: string): { from: string; to: string; label: string } | undefined {
  const cap = /^([a-h])x([a-h])([1-8])$/.exec(move);
  const push = /^([a-h])([1-8])$/.exec(move);
  if (!cap && !push) return undefined;
  const dir = side === 'white' ? 1 : -1;
  const own = (sq: string) => {
    const p = pos.board.get(parseSquare(sq)!);
    return !!p && p.role === 'pawn' && p.color === side;
  };
  if (cap) {
    const from = `${cap[1]}${Number(cap[3]) - dir}`;
    return own(from) ? { from, to: `${cap[2]}${cap[3]}`, label: `${from}×${cap[2]}${cap[3]}` } : undefined;
  }
  if (push) {
    // A step a pawn of yours can make from where it stands: one square, or two from its first rank over an
    // empty square (b5 after b4 isn't one from b2).
    const to = Number(push[2]);
    const file = push[1];
    const empty = (r: number) => !pos.board.get(parseSquare(`${file}${r}`)!);
    if (!empty(to)) return undefined;
    const one = `${file}${to - dir}`;
    if (own(one)) return { from: one, to: `${file}${to}`, label: `${one}–${file}${to}` };
    const two = `${file}${to - 2 * dir}`;
    if (to - 2 * dir === (side === 'white' ? 2 : 7) && empty(to - dir) && own(two)) return { from: two, to: `${file}${to}`, label: `${two}–${file}${to}` };
  }
  return undefined;
}

/** Pawn steps for `side` with pawns strong players didn't move here (`not`: their squares): a quiz's wrong answers. */
export function otherPawnSteps(pos: Position, side: Color, not: ReadonlySet<string>): { from: string; to: string; label: string }[] {
  const out: { from: string; to: string; label: string }[] = [];
  const dir = side === 'white' ? 8 : -8;
  for (const sq of pos.board.pieces(side, 'pawn')) {
    const to = sq + dir;
    if (to < 0 || to > 63 || pos.board.get(to)) continue;
    const from = makeSquare(sq);
    const t = makeSquare(to);
    if (not.has(from)) continue;
    out.push({ from, to: t, label: `${from}–${t}` });
  }
  return out;
}


const ROLE_OF: Record<string, 'knight' | 'bishop' | 'rook' | 'queen' | 'king'> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
const PIECE_WORD: Record<string, string> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };

/** A piece's square as an answer: "Nd5" shown as "knight to d5". */
export interface PieceOption {
  key: string;
  letter: string;
  to: string;
  label: string;
  /** How often strong players' pieces went there, when they did. */
  idea?: { games: number; score: number };
}

/**
 * Find the plan for pieces: which piece you'd improve, and to where. The squares strong players' pieces went to with
 * these pawns (the position search's next-8-moves counts, "Nd2"), where you have a piece of that kind and the square
 * isn't one of your pawns' or already your piece's of that kind; and, to choose from, squares a piece of yours could go to now that they didn't.
 */
export function pieceOptions(pos: Position, side: Color, ideas: readonly { move: string; games: number; score: number }[], max = 4): PieceOption[] {
  const has = (letter: string) => [...pos.board.pieces(side, ROLE_OF[letter])].length > 0;
  // (A square one of your pieces of that kind is on already isn't a plan; one your other piece is on can be, once it
  // moves away; one your pawn is on isn't.)
  const blocked = (letter: string, sq: string) => {
    const p = pos.board.get(parseSquare(sq)!);
    return !!p && p.color === side && (p.role === 'pawn' || p.role === ROLE_OF[letter]);
  };
  const top: PieceOption[] = [];
  for (const i of ideas) {
    const letter = i.move[0];
    const to = i.move.slice(-2);
    if (!ROLE_OF[letter] || letter === 'K' || !has(letter) || blocked(letter, to) || top.some((o) => o.key === i.move)) continue;
    top.push({ key: i.move, letter, to, label: `${PIECE_WORD[letter]} to ${to}`, idea: { games: i.games, score: i.score } });
    if (top.length >= Math.min(3, max - 1)) break;
  }
  // Others to choose from: a piece of yours stepping to an empty square (a knight's jump or a short slide), not one of theirs.
  const others: PieceOption[] = [];
  const taken = new Set(top.map((o) => o.key));
  for (const [sq, p] of pos.board) {
    if (p.color !== side || p.role === 'pawn' || p.role === 'king') continue;
    const letter = Object.keys(ROLE_OF).find((k) => ROLE_OF[k] === p.role)!;
    const f = sq & 7;
    const r = sq >> 3;
    const steps = p.role === 'knight' ? [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] : [[0, 1], [1, 1], [-1, 1], [0, 2], [1, 0], [-1, 0]];
    for (const [df, dr] of steps) {
      const ff = f + df;
      const rr = r + (side === 'white' ? dr : -dr);
      if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
      const to = makeSquare(rr * 8 + ff);
      const key = `${letter}${to}`;
      if (pos.board.get(rr * 8 + ff) || taken.has(key) || others.some((o) => o.key === key)) continue;
      if (p.role === 'bishop' && Math.abs(df) !== Math.abs(dr)) continue;
      if (p.role === 'rook' && df !== 0 && dr !== 0) continue;
      others.push({ key, letter, to, label: `${PIECE_WORD[letter]} to ${to}` });
    }
  }
  const pick = others.sort((a, b) => a.key.localeCompare(b.key)).filter((_, i) => i % 3 === 0).slice(0, Math.max(1, max - top.length));
  return [...top, ...pick].sort((a, b) => a.to.localeCompare(b.to));
}
