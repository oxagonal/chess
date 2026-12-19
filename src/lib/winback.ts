/**
 * Win back your points: the points you let slip after the opening, from your games of the last
 * six months (a won position you didn't win, a level one you lost, a draw agreed or a resignation in a
 * position you could still play), as a level to win back against Stockfish: at about your opponent's
 * strength, then on the clock you had in the game, then against its best defense. A tally of points
 * won back (kept in half-points), not a rating. Pure.
 */
import type { Color } from './chess';
import { BEST_DEFENSE, type DrillClock, type EndgameProgress } from './endgame';

/** A position from one of your games where the result slipped: a middlegame one (`w:`) or an endgame drill (`g:`, `p:`). */
export const isWinBackRow = (p: EndgameProgress) => !!p.fen && !!p.game && !!p.goal && (p.source === 'thrown' || p.source === 'game');

const HALVES = { win: 2, draw: 1 } as const;

/**
 * The half-points each of one game's positions let slip: from what its goal was worth to what was still
 * there at the next one (its goal), or, after the last, to the result. Thrown a win to a level game and
 * then lost a level endgame: half a point each. Got winning again after a slip: the first is worth
 * nothing (the points went later).
 */
export function worthOf(rows: readonly Pick<EndgameProgress, 'id' | 'goal' | 'game'>[], score: number): Map<string, number> {
  const sorted = [...rows].filter((r) => r.goal && r.game).sort((a, b) => a.game!.ply - b.game!.ply);
  const out = new Map<string, number>();
  sorted.forEach((r, i) => {
    const next = i + 1 < sorted.length ? HALVES[sorted[i + 1].goal!] : Math.round(score * 2);
    out.set(r.id, Math.max(0, HALVES[r.goal!] - next));
  });
  return out;
}

/** Half-points as points: "0", "½", "1", "4½". */
export function pointsOf(h: number): string {
  const whole = Math.floor(h / 2);
  const half = h % 2 ? '½' : '';
  return whole ? `${whole}${half}` : half || '0';
}

/** "½ point", "1 point", "1½ points". */
export function halvesText(h: number): string {
  return `${pointsOf(h)} point${h === 1 || h === 2 ? '' : 's'}`;
}

export interface WinLevel {
  n: 1 | 2 | 3;
  name: string;
  /** Stockfish's strength (lib/endgame pickOpponentMove), its time to think, the clock if there is one. */
  elo: number;
  movetime?: number;
  clock?: DrillClock;
}

/** The levels a position has: three against Stockfish; one (the tablebase's defense) at 7 pieces or fewer. */
export const levelCount = (p: Pick<EndgameProgress, 'source' | 'practical'>) => (p.source === 'thrown' || p.practical ? 3 : 1);

/** The highest level won back: a clean finish before there were levels counts as the first. */
export const levelsWon = (p: Pick<EndgameProgress, 'winLevels' | 'clean'>) => Math.max(p.winLevels ?? 0, p.clean > 0 ? 1 : 0);

export const wonBack = (p: Pick<EndgameProgress, 'winLevels' | 'clean'>) => levelsWon(p) > 0;

/** A rating Stockfish can play at about: club strength up to a little below its best. */
const clampElo = (e: number) => Math.max(1400, Math.min(3000, Math.round(e)));

/**
 * The three levels: Stockfish at about your opponent's rating then (or your endgame setting) with no
 * clock; the same on the clock you had in the game (a minute at least, 2 seconds a move); its best
 * defense, thinking longer, on that clock.
 */
export function winLevels(oppElo: number | undefined, clockSecs: number | undefined, fallbackElo: number): WinLevel[] {
  const elo = clampElo(oppElo ?? (fallbackElo >= BEST_DEFENSE ? 2000 : fallbackElo));
  const clock: DrillClock = { base: Math.max(60, Math.round(clockSecs ?? 180)), inc: 2 };
  return [
    { n: 1, name: 'Your opponent', elo },
    { n: 2, name: 'On the clock', elo, clock },
    { n: 3, name: 'Best defense', elo: BEST_DEFENSE, movetime: 1500, clock },
  ];
}

/** A level in words (no rating when ratings are hidden). */
export function levelText(l: WinLevel, hideRatings: boolean, oppKnown: boolean): string {
  const strength = hideRatings ? (oppKnown ? 'Stockfish at about your opponent’s strength' : 'Stockfish at club strength') : `Stockfish at about ${l.elo}${oppKnown ? ' (your opponent’s rating then)' : ''}`;
  if (l.n === 1) return `${strength}, no clock`;
  if (l.n === 2) return `${strength}, on the clock you had then (${clockText(l.clock!)})`;
  return `Stockfish’s best defense, on the clock (${clockText(l.clock!)})`;
}

const clockText = (c: DrillClock) => `${Math.floor(c.base / 60)}:${String(c.base % 60).padStart(2, '0')} + ${c.inc}s a move`;

/** What happened in the game, in a few words: "Won → drew". */
export function slipText(goal: 'win' | 'draw', score: number | undefined): string {
  const had = goal === 'win' ? 'Winning' : 'Level';
  const got = score === undefined ? 'slipped' : score >= 1 ? 'won' : score > 0 ? 'drew' : 'lost';
  return `${had} → ${got}`;
}

export interface WinBackTally {
  /** Half-points let slip, and won back. */
  thrown: number;
  won: number;
  /** Positions still to win back. */
  open: number;
}

export function tally(rows: readonly { worth: number; won: boolean }[]): WinBackTally {
  let thrown = 0;
  let won = 0;
  let open = 0;
  for (const r of rows) {
    if (r.worth <= 0) continue;
    thrown += r.worth;
    if (r.won) won += r.worth;
    else open++;
  }
  return { thrown, won, open };
}

/** The opponent's rating in a game, from its two ratings. */
export const oppEloOf = (g: { userColor: Color; whiteElo?: number; blackElo?: number }) => (g.userColor === 'white' ? g.blackElo : g.whiteElo);
