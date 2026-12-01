/**
 * Endgame practice against perfect defence: Lichess's tablebase knows the result of every position
 * with up to 7 pieces, and of every move from it — so a move that lets a win (or a draw) slip is
 * caught on the spot, and the other side always defends as well as it can. Drills are the classic
 * endgames (data/endgames) and positions from your own games where you let one slip; each comes
 * back spaced, sooner when you slipped. Pure: the tablebase answers come from services/tablebase.
 */
import type { Position } from 'chessops/chess';
import type { Color } from './chess';
import { startOfDay } from './tacticCards';

/** The tablebase's verdict for the side to move (Lichess's categories). */
export type TbCategory =
  | 'win'
  | 'unknown'
  | 'syzygy-win'
  | 'maybe-win'
  | 'cursed-win'
  | 'draw'
  | 'blessed-loss'
  | 'maybe-loss'
  | 'syzygy-loss'
  | 'loss';

export interface TbMove {
  uci: string;
  san: string;
  /** For the side to move after it. */
  category: TbCategory;
  dtz: number | null;
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
}

export interface TbAnswer {
  category: TbCategory;
  dtz: number | null;
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
  insufficient_material: boolean;
  /** Best first, for the side to move. */
  moves: TbMove[];
}

export type Outcome = 'win' | 'draw' | 'loss';
const RANK: Record<Outcome, number> = { loss: 0, draw: 1, win: 2 };

/** What the side to move gets with best play, under the 50-move rule (a cursed win is a draw). */
export function outcomeOf(c: TbCategory): Outcome | undefined {
  switch (c) {
    case 'win':
    case 'syzygy-win':
    case 'maybe-win':
      return 'win';
    case 'cursed-win':
    case 'draw':
    case 'blessed-loss':
      return 'draw';
    case 'loss':
    case 'syzygy-loss':
    case 'maybe-loss':
      return 'loss';
    default:
      return undefined;
  }
}

const flip = (o: Outcome): Outcome => (o === 'win' ? 'loss' : o === 'loss' ? 'win' : 'draw');

/** What a move leaves you (the side that played it): the opposite of what the other side then has. */
export function afterMove(m: TbMove): Outcome | undefined {
  const o = outcomeOf(m.category);
  return o && flip(o);
}

/** At least as good as `goal`. */
export const holds = (o: Outcome | undefined, goal: Outcome) => o !== undefined && RANK[o] >= RANK[goal];
export const worse = (a: Outcome, b: Outcome) => RANK[a] < RANK[b];

export interface Judged {
  /** Your move keeps the goal (or better). */
  ok: boolean;
  /** What it leaves you. */
  now?: Outcome;
  /** The moves that would have kept it, best first. */
  keepers: TbMove[];
  move?: TbMove;
}

/** Your move `uci` in a position the tablebase answered `tb` for, against the goal. */
export function judgeMove(tb: TbAnswer, uci: string, goal: Outcome): Judged {
  const keepers = tb.moves.filter((m) => holds(afterMove(m), goal));
  const move = tb.moves.find((m) => m.uci === uci);
  const now = move && afterMove(move);
  return { ok: holds(now, goal), now, keepers, move };
}

/** Pieces on the board, kings included (the tablebase knows up to 7). */
export function pieceCount(pos: Position): number {
  return pos.board.occupied.size();
}
export const TB_PIECES = 7;

/** The other side has nothing but its king. */
export function bareKing(pos: Position, side: Color): boolean {
  return pos.board[side].size() === 1;
}

/**
 * A drill is done: mated (or, for a win that isn't a mating drill, you promoted or took their last
 * piece with the win intact); a draw held for HOLD_MOVES of your moves, or the game drawn.
 */
export const HOLD_MOVES = 10;

export function finished(opts: {
  pos: Position;
  you: Color;
  goal: 'win' | 'draw';
  mateOnly?: boolean;
  /** Your moves so far (all keeping the goal). */
  yourMoves: number;
  /** Your last move promoted. */
  promoted?: boolean;
  /** The position has come up three times. */
  repeated?: boolean;
}): string | undefined {
  const { pos, you, goal } = opts;
  if (pos.isCheckmate()) return pos.turn === you ? undefined : 'Checkmate.';
  if (goal === 'win') {
    if (opts.mateOnly) return undefined;
    if (opts.promoted) return 'Promoted, and it’s still a win.';
    if (bareKing(pos, you === 'white' ? 'black' : 'white')) return 'Their last piece is gone. The rest is a basic mate.';
    return undefined;
  }
  if (pos.isStalemate()) return 'Stalemate: drawn.';
  if (pos.isInsufficientMaterial()) return 'Not enough material left to mate: drawn.';
  if (opts.repeated) return 'The same position a third time: drawn.';
  if (opts.yourMoves >= HOLD_MOVES) return `You held it for ${HOLD_MOVES} moves.`;
  return undefined;
}

/** Your record with a drill, synced: when it comes back, and how it went. */
export interface EndgameProgress {
  /** A drill's id (data/endgames), or `g:${gameId}` for a position from one of your games. */
  id: string;
  source: 'set' | 'game';
  /** A game's drill: the position (with its clocks), the goal, and the game. */
  fen?: string;
  goal?: 'win' | 'draw';
  game?: { id: string; opponent: string; playedAt: number; you: Color; ply: number; played: string; best: string[] };
  tries: number;
  /** Finished without a slip (or help). */
  clean: number;
  /** Clean in a row. */
  streak: number;
  /** Index into REVIEW_DAYS. */
  step: number;
  due?: number;
  lastAt?: number;
  lastClean?: boolean;
  modifiedAt?: number;
}

/** A game whose endgame has been checked (nothing to practise, or its drill made): `scan:${gameId}`. */
export const scanId = (gameId: string) => `scan:${gameId}`;
export const gameDrillId = (gameId: string) => `g:${gameId}`;

/** Days until a drill comes back, by clean finishes in a row. */
export const REVIEW_DAYS = [1, 3, 7, 21, 60];
const DAY = 86_400_000;

/** After a try: a clean finish waits longer each time; a slip brings it back tomorrow. */
export function afterTry(p: EndgameProgress, clean: boolean, now: number): EndgameProgress {
  const step = clean ? Math.min(REVIEW_DAYS.length - 1, p.tries ? p.step + 1 : 1) : 0;
  return {
    ...p,
    tries: p.tries + 1,
    clean: p.clean + (clean ? 1 : 0),
    streak: clean ? p.streak + 1 : 0,
    step,
    due: startOfDay(now) + REVIEW_DAYS[step] * DAY,
    lastAt: now,
    lastClean: clean,
  };
}

export function newProgress(id: string, source: EndgameProgress['source'] = 'set'): EndgameProgress {
  return { id, source, tries: 0, clean: 0, streak: 0, step: 0 };
}

export const isDue = (p: EndgameProgress | undefined, now: number) => !!p && p.tries > 0 && p.due !== undefined && p.due <= now;

/**
 * Where you let an endgame slip in a game: the first of your moves (in positions the tablebase
 * knows) that left you worse off than the position before it.
 */
export interface Slip {
  ply: number;
  fen: string;
  goal: 'win' | 'draw';
  played: string;
  best: string[];
}

/** Your score as an outcome. */
export function resultOf(score: number | undefined): Outcome | undefined {
  return score === 1 ? 'win' : score === 0.5 ? 'draw' : score === 0 ? 'loss' : undefined;
}
