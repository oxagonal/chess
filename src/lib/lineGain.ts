/**
 * Does an engine line win something — a mate, or material it keeps — and how far must it go to show
 * it? A tactic's line does (33.Rxg7+ Kxg7 34.Bc3+ Kg6 35.Bxb2); a strong positional move's (10.h4,
 * wrecking the pawns) doesn't, however big the evaluation. Pure.
 */
import type { Position } from 'chessops/chess';
import { playUci, type Color } from './chess';
import { materialBalance } from './material';

/** Points `side` is ahead (behind: negative). */
export function pointsFor(pos: Position, side: Color): number {
  const m = materialBalance(pos);
  return side === 'white' ? m.white.plus - m.black.plus : m.black.plus - m.white.plus;
}

/** What a card's line must win (points), and keep after the reply, before it ends. */
export const LINE_GAIN = 2;
/** The longest line a card asks for (plies: 6 of your moves). */
export const LINE_MAX_PLIES = 11;

/**
 * The moves a card asks for, from the engine's line `pv` (standard UCI, starting with the solver's
 * move): through the solver's move that mates, or after which they're LINE_GAIN points up on the start
 * and still are after the reply. A sacrifice's whole point — 33.Rxg7+ Kxg7 34.Bc3+ Kg6 35.Bxb2 — not
 * just its first move. A line that wins nothing that soon: all of it (up to LINE_MAX_PLIES, ending on
 * the solver's move), for onlyMovesLine to cut to the stretch of only moves — 25...Qb1+ 26.Kh2 Qf5,
 * where the check makes no sense without the queen's return.
 */
export function solutionLine(start: Position, pv: readonly string[]): string[] {
  const side = start.turn;
  const base = pointsFor(start, side);
  let pos = start;
  const out: string[] = [];
  for (let i = 0; i < pv.length && i < LINE_MAX_PLIES; i++) {
    const r = playUci(pos, pv[i]);
    if (!r) break;
    out.push(r.uci);
    pos = r.pos;
    if (i % 2) continue;
    if (pos.isCheckmate()) return out;
    const reply = pv[i + 1] ? playUci(pos, pv[i + 1]) : undefined;
    if (pointsFor(reply?.pos ?? pos, side) - base >= LINE_GAIN) return out;
  }
  return out.slice(0, out.length % 2 ? out.length : out.length - 1);
}


/** The most of their punishing line a miss plays on the board (plies: three of their moves). */
export const PUNISH_SHOWN = 5;

/**
 * What a miss on a game card plays on the board after your move: their best line (`line`, from their reply, standard
 * UCI) as far as it wins something (solutionLine, from their side), at most PUNISH_SHOWN plies, ending on their move.
 */
export function shownPunishment(after: Position, line: readonly string[]): string[] {
  const cut = solutionLine(after, line);
  return cut.length > PUNISH_SHOWN ? cut.slice(0, PUNISH_SHOWN) : cut;
}

/** The engine's two best moves in a position (evaluations, White's view); `second` absent: the only legal move. */
export interface TopTwo {
  best: { uci: string; cp?: number; mate?: number };
  second?: { cp?: number; mate?: number };
}

/** Win chance (0–100) for White. */
function whiteChance(s: { cp?: number; mate?: number }): number {
  if (s.mate !== undefined) return s.mate > 0 ? 100 : s.mate < 0 ? 0 : 50;
  const cp = Math.max(-1000, Math.min(1000, s.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Your move stands out from the next best by at least this much win chance: the only good move. */
export const ONLY_MOVE = 10;

/**
 * The engine's best move is the only good one: the next best is ONLY_MOVE of win chance or more behind it
 * (19.gxf5 Nxf5 20.Qxb4, +1.8, where the next best is −4.7). Not when it's the only legal move (nothing to find).
 */
export function isOnlyMove(t: TopTwo): boolean {
  return !!t.second && Math.abs(whiteChance(t.best) - whiteChance(t.second)) >= ONLY_MOVE;
}

/**
 * A solution as a Lichess puzzle has it: it goes on only while your move is the only good one. Each of
 * your moves after the first (the first is judged on its own: another one that holds counts too) is
 * looked at; where the engine's best isn't the line's move, or a second move is about as good, the
 * line ends at your move before it.
 */
export async function onlyMovesLine(start: Position, line: readonly string[], topTwo: (pos: Position) => Promise<TopTwo | undefined>): Promise<string[]> {
  let pos = start;
  const positions: Position[] = [];
  for (const u of line) {
    positions.push(pos);
    const r = playUci(pos, u);
    if (!r) break;
    pos = r.pos;
  }
  for (let i = 2; i < positions.length; i += 2) {
    const t = await topTwo(positions[i]);
    if (!t) break; // can't tell: keep the rest as it was
    if (t.best.uci !== line[i]) return line.slice(0, i - 1);
    if (t.second) {
      const gap = Math.abs(whiteChance(t.best) - whiteChance(t.second));
      if (gap < ONLY_MOVE) return line.slice(0, i - 1);
    }
  }
  return [...line];
}

/** The line mates, or wins LINE_GAIN points and keeps them, within LINE_MAX_PLIES: a tactic. */
export function lineWins(start: Position, pv: readonly string[]): boolean {
  let pos = start;
  const side = start.turn;
  for (let i = 0; i < pv.length && i < LINE_MAX_PLIES; i++) {
    const r = playUci(pos, pv[i]);
    if (!r) return false;
    pos = r.pos;
    if (i % 2) continue;
    if (pos.isCheckmate()) return true;
    const reply = pv[i + 1] ? playUci(pos, pv[i + 1]) : undefined;
    if (pointsFor(reply?.pos ?? pos, side) - pointsFor(start, side) >= LINE_GAIN) return true;
  }
  return false;
}
