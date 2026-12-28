/**
 * The mistakes you keep making, over your games: how a new block's puzzles lean toward them (a few defensive ones when
 * you allow more tactics than you miss), and "4th time in a month" at a moment of a review, with the earlier ones (or
 * "2nd time this game", when it happened earlier in the same one).
 *
 * A mistake's kind is the Games tab's (lib/slipKinds), told from the computer review's stored lines. A kind is too wide
 * to count at a moment: in 60 reviewed Lichess games (both sides) "allowed their tactic" came 1.4 times a game, so at
 * 90 games a month it would say "100th time" and mean nothing. So a moment is counted by its pattern, what the move that punished
 * it (or the one you missed) did: mate, take a piece for free, attack two things at once, or start with a check. Each
 * of those came 2 to 20 times in 90 games, and one mistake in six has one. Pure.
 */
import { attacks } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import type { NormalMove, Role } from 'chessops/types';
import { parseUci } from 'chessops/util';
import { opposite, playUci, type Color } from './chess';
import { swings, type Score } from './review';
import { MATE_SOON, settle, tellGameSlips, type Mechanism } from './slipKinds';
import type { StoredGame } from './types';
import { clockBefore, phaseOf, SCRAMBLE, type Phase, type Replay, type Slip } from './winback';

/** What the first move of a line does. */
export type Motif = 'mate' | 'hanging' | 'fork' | 'check';
/** A mistake that can be counted: you allowed it, or you missed your own. */
export type Pattern = `${'allowed' | 'missed'}:${Motif}`;

/** Each pattern as a review says it, short enough for one line on a phone with its dates: "4th time in a month you hung a piece". */
export const PATTERN_SAYS: Record<Pattern, string> = {
  'allowed:mate': 'you walked into mate',
  'allowed:hanging': 'you hung a piece',
  'allowed:fork': 'you walked into a fork',
  'allowed:check': 'you missed their check',
  'missed:mate': 'you missed a mate',
  'missed:hanging': 'you missed a free piece',
  'missed:fork': 'you missed a fork',
  'missed:check': 'you missed a check',
};

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };
/** A line that wins this much (points) says what its first move did: a fork that wins nothing isn't one. */
const WINS = 2;

/**
 * What `line`'s first move, played at `pos`, does for its side: undefined when it's none of these. `evaluation` (White's
 * view): the position's, for a mate past the stored line.
 */
export function motifOf(pos: Position, line: readonly string[] | null | undefined, evaluation?: Score | null): Motif | undefined {
  const by = pos.turn;
  const them: Color = opposite(by);
  const r = line?.length ? playUci(pos, line[0]) : undefined;
  if (!r) return undefined;
  const end = settle(pos, line!, by);
  const mate = evaluation?.mate;
  if (end?.mated === them || (mate && Math.abs(mate) <= MATE_SOON && mate > 0 === (by === 'white'))) return 'mate';
  if (!end || end.material - settle(pos, [], by)!.material < WINS) return undefined;
  const { from, to } = parseUci(r.uci) as NormalMove;
  const b = r.pos.board;
  const loose = (sq: number) => r.pos.kingAttackers(sq, them, b.occupied).isEmpty();
  const target = pos.board.get(to);
  if (target?.color === them && target.role !== 'pawn' && (VALUE[target.role] > VALUE[pos.board.getRole(from)!] || loose(to))) return 'hanging';
  // Two of theirs at once: the king, something worth more, or a piece nothing defends.
  const piece = b.get(to)!;
  let hit = 0;
  for (const sq of attacks(piece, to, b.occupied).intersect(b[them])) {
    const role = b.getRole(sq)!;
    if (role === 'king' || VALUE[role] > VALUE[piece.role] || (role !== 'pawn' && loose(sq))) hit++;
  }
  if (hit >= 2) return 'fork';
  return r.pos.isCheck() ? 'check' : undefined;
}

/** A mistake or blunder of yours in a game: how it went, and its pattern when it has one. */
export interface Mistake {
  ply: number;
  how: Mechanism | 'untold';
  pattern?: Pattern;
  /** The game's phase there (lib/divider). */
  phase: Phase;
}

/** Your mistakes and blunders in a reviewed game, out of time trouble (there it was the clock). */
export function mistakesIn(game: Pick<StoredGame, 'userColor' | 'clocks'>, replay: Replay): Mistake[] {
  const r = replay.review;
  if (!r) return [];
  const slips: Slip[] = swings(r).flatMap((s) => {
    const before = r.evals[s.ply];
    const after = r.evals[s.ply + 1];
    const clock = clockBefore(game.clocks, s.ply);
    if (s.mover !== game.userColor || (s.judgement !== 'mistake' && s.judgement !== 'blunder') || !before || !after || (clock !== undefined && clock < SCRAMBLE)) return [];
    // (Told as the panel tells a middlegame's, whatever the phase: what it was doesn't depend on it.)
    return [{ ply: s.ply, value: 0, before, after, phase: 'middlegame' as const, scramble: false, counts: true }];
  });
  const told = tellGameSlips(replay, slips);
  return slips.map(({ ply, before, after }) => {
    const how = told.get(ply) ?? 'untold';
    const motif = how === 'allowed' ? motifOf(replay.positions[ply + 1], r.lines?.[ply + 1], after) : how === 'missed' ? motifOf(replay.positions[ply], r.lines?.[ply], before) : undefined;
    return { ply, how, phase: phaseOf(replay.division, ply), ...(motif ? { pattern: `${how as 'allowed' | 'missed'}:${motif}` as const } : {}) };
  });
}

/* ------------------------------------------------------------------ at a moment of a review */

/** How far back a moment looks. */
export const AGAIN_DAYS = 30;
/** Said from this many times on: twice in a month is a coincidence (twice in one game isn't). */
export const AGAIN_FROM = 3;
/** The latest earlier ones linked. */
export const AGAIN_LINKS = 3;

/** One of the earlier times. */
export interface Before {
  gameId: string;
  ply: number;
  playedAt: number;
  /** "14.Nd5?? vs rook.lift.fan". */
  what: string;
}

export interface Again {
  /** This time counted: 4 for "4th time". */
  nth: number;
  /** What it's counted over: this game when it happened earlier in it, else the month. */
  over: 'game' | 'month';
  says: string;
  /** The latest earlier ones, newest first. */
  links: Before[];
}

/** The plies earlier in the same game with the pattern of the mistake at `ply`, the latest first. */
export const earlierHere = (mistakes: readonly Mistake[], ply: number): number[] => {
  const pattern = mistakes.find((m) => m.ply === ply)?.pattern;
  return pattern ? mistakes.flatMap((m) => (m.ply < ply && m.pattern === pattern ? [m.ply] : [])).sort((a, b) => b - a) : [];
};

/** What a moment says when it happened earlier in the same game (`here`, the latest first). */
export function againHere(pattern: Pattern | undefined, here: readonly Before[]): Again | undefined {
  if (!pattern || !here.length) return undefined;
  return { nth: here.length + 1, over: 'game', says: PATTERN_SAYS[pattern], links: here.slice(0, AGAIN_LINKS) };
}

/** What a moment says about the earlier times in other games: nothing until it's a habit. */
export function againAt(pattern: Pattern | undefined, before: readonly Before[]): Again | undefined {
  const nth = before.length + 1;
  if (!pattern || nth < AGAIN_FROM) return undefined;
  return { nth, over: 'month', says: PATTERN_SAYS[pattern], links: [...before].sort((a, b) => b.playedAt - a.playedAt || b.ply - a.ply).slice(0, AGAIN_LINKS) };
}

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${end}`;
}

/* ------------------------------------------------------------------ the puzzles' lean */

/** Your mistakes over many games, by the kinds a puzzle can train. */
export interface KindCounts {
  allowed: number;
  missed: number;
  miscalc: number;
}

export const countKinds = (mistakes: Iterable<Pick<Mistake, 'how'>>): KindCounts => {
  const c: KindCounts = { allowed: 0, missed: 0, miscalc: 0 };
  for (const m of mistakes) if (m.how in c) c[m.how as keyof KindCounts]++;
  return c;
};

/** What a few of a block's new puzzles lean toward. */
export interface Lean {
  /** Lichess's theme for them. */
  theme: 'defensiveMove' | 'long';
  /** "3 of the new ones are defensive". */
  word: string;
  /** Why, from your games: "you allow more tactics than you miss". */
  why: string;
}

/** Said from this many mistakes on: fewer, and one game would turn it. */
export const LEAN_MIN = 15;
/** And only when that kind comes this much more often than missing your own tactic, which every puzzle trains. */
const LEAN_BY = 1.2;

/**
 * Which way to lean, if any. Lichess's mix is nearly all tactics of your own to find, so missing those needs no lean;
 * their tactics (defensive moves) and longer lines are what it's short of.
 */
export function leanOf(c: KindCounts): Lean | undefined {
  if (c.allowed + c.missed + c.miscalc < LEAN_MIN) return undefined;
  const most = Math.max(c.allowed, c.miscalc);
  if (most < c.missed * LEAN_BY) return undefined;
  return c.allowed >= c.miscalc
    ? { theme: 'defensiveMove', word: 'defensive', why: 'you allow more tactics than you miss' }
    : { theme: 'long', word: 'long', why: 'you miscalculate more often than you miss a tactic' };
}

/** How many of `n` new puzzles lean: about a third, never the first. */
export const leanCount = (n: number) => Math.floor((n + 1) / 3);
/** Whether the next new puzzle leans, with `fresh` new ones done in the block and `leaned` of them leaning. */
export const leansNext = (fresh: number, leaned: number) => leaned < leanCount(fresh + 1);

/** "3 of the new ones are defensive: in your games you allow more tactics than you miss." */
export function leanSays(lean: Lean, fresh: number): string | undefined {
  const n = leanCount(fresh);
  return n ? `${n} of the new ones ${n === 1 ? 'is' : 'are'} ${lean.word}: in your games ${lean.why}.` : undefined;
}
