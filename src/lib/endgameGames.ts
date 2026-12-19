/**
 * Endgames in your own games, beyond what the tablebase knows (more than 7 pieces), from their computer
 * review: where a clearly winning endgame stopped being simple and you didn't win it, or a level one
 * went wrong and you lost — positions to play again against a weaker Stockfish (Nate Solon: replay
 * the wins you failed to convert until you can; Andras Toth: correct the endgames from your games
 * first). And whether endgames decide your games at all (Studer and Solon: study them if they do).
 * Pure.
 */
import { Chess, type Position } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseSan, makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import type { Color } from './chess';
import type { GameSlipKind } from './endgame';
import { TB_PIECES } from './endgame';
import { winChanceOf, type GameReview, type Score } from './review';
import type { StoredGame } from './types';

/** Pieces (not pawns or kings) worth at most this much, both sides together, makes it an endgame: rook and minor each is 16, two rooks and a minor each 26. */
export const ENDGAME_MATERIAL = 20;
const VALUE: Record<string, number> = { knight: 3, bishop: 3, rook: 5, queen: 9 };

export function pieceMaterial(pos: Position): number {
  let m = 0;
  for (const role of ['knight', 'bishop', 'rook', 'queen'] as const) m += pos.board[role].size() * VALUE[role];
  return m;
}
export const isEndgame = (pos: Position) => pieceMaterial(pos) <= ENDGAME_MATERIAL;

/** Clearly winning (yours, centipawns) … and where it stopped being simple. */
export const CONVERT = { from: 250, to: 120 } as const;
/** About level … and clearly worse after your move. */
export const HOLD = { from: -50, to: -200 } as const;

/** An evaluation as yours, in centipawns (a mate as ±10000). */
export function yours(s: Score | null | undefined, you: Color): number | undefined {
  if (!s) return undefined;
  const w = s.mate !== undefined ? (s.mate > 0 ? 10_000 : -10_000) : (s.cp ?? 0);
  return you === 'white' ? w : -w;
}

export interface PracticalFind {
  ply: number;
  fen: string;
  goal: 'win' | 'draw';
  kind: Extract<GameSlipKind, 'conversion' | 'hold'>;
  /** Your move there, and the engine's (SAN). */
  played: string;
  best?: string;
  /** The evaluation before and after your move (yours, centipawns). */
  before: number;
  after: number;
}

/** The positions of a game, with the board before each move (as far as the moves are legal); from `startFen` if it has one. */
function positions(sans: readonly string[], startFen?: string): Chess[] {
  const setup = startFen ? parseFen(startFen) : undefined;
  const from = setup?.isOk ? Chess.fromSetup(setup.value) : undefined;
  const pos = from?.isOk ? from.value : Chess.default();
  const out: Chess[] = [pos.clone()];
  for (const san of sans) {
    const m = parseSan(pos, san.replace(/[!?]+$/, ''));
    if (!m) break;
    pos.play(m);
    out.push(pos.clone());
  }
  return out;
}

/** A game as these look at it (`startFen`: a game that didn't start from the usual position, for tests). */
type Looked = Pick<StoredGame, 'sans' | 'userColor' | 'userScore'> & { startFen?: string };
type Reviewed = Looked & { review?: Pick<GameReview, 'evals' | 'best'> };

/**
 * The first of your moves, in positions `where` allows, that let the result slip, from the game's
 * computer review: not won, one that took a clearly winning position (CONVERT.from; the evaluation
 * before a move is with best play, so a tactic you missed counts) to one that isn't simple any more
 * (under CONVERT.to); else, lost, one that took a level position (HOLD.from) to a clearly worse one (HOLD.to).
 */
function firstSlip(g: Reviewed, where: (pos: Chess, ply: number) => boolean): PracticalFind | undefined {
  const r = g.review;
  if (!r?.evals?.length || g.userScore === undefined || g.userScore === 1) return undefined;
  const you = g.userColor;
  const ps = positions(g.sans, g.startFen);
  const look = (kind: PracticalFind['kind']): PracticalFind | undefined => {
    for (let i = 0; i + 1 < ps.length && i + 1 < r.evals.length; i++) {
      const pos = ps[i];
      if (pos.turn !== you || !where(pos, i)) continue;
      const before = yours(r.evals[i], you);
      const after = yours(r.evals[i + 1], you);
      if (before === undefined || after === undefined) continue;
      const hit = kind === 'conversion' ? before >= CONVERT.from && after < CONVERT.to : before >= HOLD.from && after <= HOLD.to;
      if (!hit) continue;
      const bestUci = r.best?.[i];
      const bm = bestUci ? parseUci(bestUci) : undefined;
      const best = bm && pos.isLegal(bm) ? makeSan(pos, bm) : undefined;
      return { ply: i, fen: makeFen(pos.toSetup()), goal: kind === 'conversion' ? 'win' : 'draw', kind, played: g.sans[i], best, before, after };
    }
    return undefined;
  };
  return look('conversion') ?? (g.userScore === 0 ? look('hold') : undefined);
}

/**
 * Where you let an endgame with more than 7 pieces get away (firstSlip, in an endgame). Seven pieces
 * or fewer is the tablebase's: services/endgames.
 */
export function findPractical(g: Reviewed): PracticalFind | undefined {
  return firstSlip(g, (pos) => pos.board.occupied.size() > TB_PIECES && isEndgame(pos));
}

/** The opening's moves (8 each), left out of the points you let slip: a slip there is a mistake card's. */
export const OPENING_PLIES = 16;

/**
 * Where you first let the result slip before the endgame (firstSlip, after the opening and before an
 * endgame): a half-point or more thrown away in the middlegame, to win back (Win back your points).
 * The endgame's are findPractical's and the tablebase's.
 */
export function findThrown(g: Reviewed): PracticalFind | undefined {
  return firstSlip(g, (pos, ply) => ply >= OPENING_PLIES && pos.board.occupied.size() > TB_PIECES && !isEndgame(pos));
}

/** How a game ended, when it's worth a look: you resigned, or a draw was agreed. */
export function endedBy(termination: string | undefined): 'resigned' | 'agreed' | undefined {
  if (!termination) return undefined;
  if (termination === 'resigned' || termination === 'resign') return 'resigned';
  // (Chess.com says "agreed"; Lichess's "draw" is agreed, or claimed by repetition or the 50-move rule.)
  if (termination === 'agreed' || termination === 'draw') return 'agreed';
  return undefined;
}

/** Your clock (seconds) when you were about to play `ply`, from the clocks left after each move. */
export function clockAt(clocks: readonly number[] | undefined, ply: number): number | undefined {
  if (!clocks?.length) return undefined;
  const mine = ply - 2;
  return mine >= 0 && mine < clocks.length ? clocks[mine] : undefined;
}

/** "2:05" / "0:09" */
export function fmtSeconds(s: number): string {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------- do endgames decide your games? */

export interface EndgameStats {
  /** Games with a computer review looked at. */
  analyzed: number;
  /** Of those, how many got to an endgame. */
  reached: number;
  /** Not won, and your biggest drop came in the endgame. */
  decided: number;
  /** Not won, and your biggest drop came before the endgame. */
  decidedBefore: number;
  /** Got to a clearly winning endgame … and won it. */
  winning: number;
  converted: number;
}

/**
 * Whether endgames decide your games: of your games with a computer review, where the biggest drop
 * in your winning chances (on your own moves) came, in the endgame or before, in the ones you didn't
 * win; and how many clearly winning endgames you won. (Solon's caveat: the middlegame always shows
 * the bigger swings, so a small share in the endgame is normal.)
 */
export function endgameStats(games: readonly (Looked & { review?: Pick<GameReview, 'evals'> })[]): EndgameStats {
  const s: EndgameStats = { analyzed: 0, reached: 0, decided: 0, decidedBefore: 0, winning: 0, converted: 0 };
  for (const g of games) {
    const r = g.review;
    if (!r?.evals?.length || g.userScore === undefined) continue;
    s.analyzed++;
    const you = g.userColor;
    const ps = positions(g.sans, g.startFen);
    let reached = false;
    let winning = false;
    let drop = 0;
    let dropInEndgame = false;
    for (let i = 0; i + 1 < ps.length && i + 1 < r.evals.length; i++) {
      const pos = ps[i];
      const end = isEndgame(pos);
      if (end) reached = true;
      const before = yours(r.evals[i], you);
      if (end && before !== undefined && before >= CONVERT.from) winning = true;
      if (pos.turn !== you) continue;
      const a = r.evals[i];
      const b = r.evals[i + 1];
      if (!a || !b) continue;
      const chance = (x: Score) => (you === 'white' ? winChanceOf(x) : 100 - winChanceOf(x));
      const d = chance(a) - chance(b);
      if (d > drop) {
        drop = d;
        dropInEndgame = end;
      }
    }
    if (reached) s.reached++;
    if (winning) {
      s.winning++;
      if (g.userScore === 1) s.converted++;
    }
    if (g.userScore !== 1 && drop >= 15) {
      if (dropInEndgame) s.decided++;
      else s.decidedBefore++;
    }
  }
  return s;
}

/** Endgames matter for you (worth making them your study focus): a fifth of the points you dropped, or a third of your winning endgames not won. */
export function endgamesMatter(s: EndgameStats): boolean {
  const dropped = s.decided + s.decidedBefore;
  return (dropped >= 5 && s.decided / dropped >= 0.2) || (s.winning >= 6 && s.converted / s.winning < 0.67);
}
