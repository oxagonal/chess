/**
 * The mistakes you keep making, over your games: how a new block's puzzles lean toward them (a few defensive ones when
 * you allow more tactics than you miss), and "You've missed a mate before" at a moment of a review, with the earlier ones
 * (or "earlier this game too", when it happened in the same one) and a few puzzles of that kind to come.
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
import { MATE_SOON, settle, tagKind, tellGameSlips, type Mechanism } from './slipKinds';
import type { MomentThought } from './threeWhys';
import type { StoredGame } from './types';
import { clockBefore, phaseOf, SCRAMBLE, type Phase, type Replay, type Slip } from './winback';

/** What the first move of a line does. */
export type Motif = 'mate' | 'hanging' | 'fork' | 'check';
/** A mistake that can be counted: you allowed it, or you missed your own. */
export type Pattern = `${'allowed' | 'missed'}:${Motif}`;

/** Each pattern as a review says it: "You missed a mate earlier this game too". */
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

/** And over the month, with the dates: "You've missed a mate before". No count: it said how often it happens, and that only discouraged. */
export const PATTERN_BEFORE: Record<Pattern, string> = {
  'allowed:mate': "You've walked into mate before",
  'allowed:hanging': "You've hung a piece before",
  'allowed:fork': "You've walked into a fork before",
  'allowed:check': "You've missed their check before",
  'missed:mate': "You've missed a mate before",
  'missed:hanging': "You've missed a free piece before",
  'missed:fork': "You've missed a fork before",
  'missed:check': "You've missed a check before",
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
  /** The game's phase there (lib/divider); the opening is over once a side is clearly ahead. */
  phase: Phase;
}

/** Past this (centipawns, either way) a side is clearly ahead: a mistake there isn't one of the opening, however many pieces are still at home. */
const OPENING_WON = 250;

/**
 * What your own answer at a moment says a mistake was, where the review can't tell or sees nothing lost by force:
 * "Missed their reply" is a tactic, and "Misjudged it" a positional one.
 */
function saidThere(seen: Mechanism | 'untold', thought: MomentThought | undefined): Mechanism | undefined {
  if (!thought?.reason || thought.dropped || !['unclear', 'untold', 'positional'].includes(seen)) return undefined;
  return tagKind({ why: thought.reason }) ?? (thought.reason === 'eval' ? 'positional' : undefined);
}

/** Your mistakes and blunders in a reviewed game, out of time trouble (there it was the clock). */
export function mistakesIn(game: Pick<StoredGame, 'userColor' | 'clocks' | 'thinking'>, replay: Replay): Mistake[] {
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
    const seen = told.get(ply) ?? 'untold';
    const how = saidThere(seen, game.thinking?.[String(ply)]) ?? seen;
    const played = phaseOf(replay.division, ply);
    const phase = played === 'opening' && (before.mate !== undefined || Math.abs(before.cp ?? 0) > OPENING_WON) ? 'middlegame' : played;
    const motif = how === 'allowed' ? motifOf(replay.positions[ply + 1], r.lines?.[ply + 1], after) : how === 'missed' ? motifOf(replay.positions[ply], r.lines?.[ply], before) : undefined;
    return { ply, how, phase, ...(motif ? { pattern: `${how as 'allowed' | 'missed'}:${motif}` as const } : {}) };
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
  pattern: Pattern;
  /** Where the earlier ones are: this game when it happened earlier in it, else the month's others. */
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
  return { pattern, over: 'game', says: `${PATTERN_SAYS[pattern].replace(/^y/, 'Y')} earlier this game too`, links: here.slice(0, AGAIN_LINKS) };
}

/** What a moment says about the earlier times in other games: nothing until it's a habit. */
export function againAt(pattern: Pattern | undefined, before: readonly Before[]): Again | undefined {
  if (!pattern || before.length + 1 < AGAIN_FROM) return undefined;
  return { pattern, over: 'month', says: PATTERN_BEFORE[pattern], links: [...before].sort((a, b) => b.playedAt - a.playedAt || b.ply - a.ply).slice(0, AGAIN_LINKS) };
}

/* ------------------------------------------------------------------ a few puzzles after one you keep making */

/** Lichess's theme for a pattern: your own tactic to find, or theirs to stop. (A check that wins has none.) */
const WISH_THEME: Partial<Record<Pattern, string>> = {
  'allowed:mate': 'defensiveMove',
  'allowed:hanging': 'defensiveMove',
  'allowed:fork': 'defensiveMove',
  'allowed:check': 'defensiveMove',
  'missed:mate': 'mate',
  'missed:hanging': 'hangingPiece',
  'missed:fork': 'fork',
};
/** "3 new ones are mates". */
const WISH_WORD: Record<string, [one: string, more: string]> = {
  defensiveMove: ['is defensive', 'are defensive'],
  mate: ['is a mate', 'are mates'],
  hangingPiece: ['has a piece to take for free', 'have a piece to take for free'],
  fork: ['is a fork', 'are forks'],
};
/** "3 mates wait for a block". */
const WISH_NOUN: Record<string, [one: string, more: string]> = {
  defensiveMove: ['defensive one', 'defensive ones'],
  mate: ['mate', 'mates'],
  hangingPiece: ['piece to take for free', 'pieces to take for free'],
  fork: ['fork', 'forks'],
};
/** "Your next block of puzzles will include a few mates". */
const WISH_FEW: Record<string, string> = { defensiveMove: 'a few where you defend', mate: 'a few mates', hangingPiece: 'a few free pieces', fork: 'a few forks' };
export const fewOf = (pattern: Pattern): string => WISH_FEW[WISH_THEME[pattern] ?? ''] ?? 'a few';
/** How many puzzles it brings, and for how long it waits for them. */
export const WISH_PUZZLES = 3;
const WISH_MS = 30 * 86_400_000;
/** The wishes kept: a moment opened again doesn't ask twice. */
const WISHES_KEPT = 30;

/** Asked for at a moment of a review (synced with the settings): a few of your next puzzles of this kind. */
export interface Wish {
  /** `gameId|ply`. */
  from: string;
  pattern: Pattern;
  at: number;
}

/** What of it is still to come: every puzzle of the theme since counts, whatever picked it. */
export function wishLeft(w: Wish, done: readonly { angle: string; startedAt: number }[], now: number): number {
  const theme = WISH_THEME[w.pattern];
  if (!theme || now - w.at > WISH_MS) return 0;
  return Math.max(0, WISH_PUZZLES - done.filter((a) => a.angle === theme && a.startedAt >= w.at).length);
}

/** The wishes with this moment's, when it brings one that isn't there: a kind already on its way is one wish, not two. */
export function withWish(wishes: readonly Wish[], w: Wish, done: readonly { angle: string; startedAt: number }[]): Wish[] | undefined {
  const theme = WISH_THEME[w.pattern];
  if (!theme || wishes.some((x) => x.from === w.from || (WISH_THEME[x.pattern] === theme && wishLeft(x, done, w.at) > 0))) return undefined;
  return [...wishes, w].slice(-WISHES_KEPT);
}

/** Whether this pattern's puzzles are on their way. */
export const wishOn = (wishes: readonly Wish[], pattern: Pattern, done: readonly { angle: string; startedAt: number }[], now: number): boolean =>
  wishes.some((w) => WISH_THEME[w.pattern] === WISH_THEME[pattern] && wishLeft(w, done, now) > 0);

/** The oldest wish still open, as the block's lean. */
export function wishLean(wishes: readonly Wish[], done: readonly { angle: string; startedAt: number }[], now: number): Lean | undefined {
  for (const w of wishes) {
    const left = wishLeft(w, done, now);
    if (left) return { theme: WISH_THEME[w.pattern]!, word: '', why: `${PATTERN_SAYS[w.pattern]} again`, left };
  }
  return undefined;
}

/** With a run picked, which mixes nothing in: "3 mates", which wait for a block. */
export const wishWaits = (lean: Lean | undefined): string | undefined => lean?.left ? `${lean.left} ${WISH_NOUN[lean.theme][lean.left === 1 ? 0 : 1]}` : undefined;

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
  theme: string;
  /** "3 of the new ones are defensive". */
  word: string;
  /** Why, from your games: "you allow more tactics than you miss". */
  why: string;
  /** A wish: how many are still to come. They go anywhere in the block, also among the ones you missed. */
  left?: number;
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
  const n = Math.min(leanCount(fresh), lean.left ?? Infinity);
  if (lean.left && n) return `${n} new ${n === 1 ? `one ${WISH_WORD[lean.theme][0]}` : `ones ${WISH_WORD[lean.theme][1]}`}: in your games ${lean.why}.`;
  return n ? `${n} of the new ones ${n === 1 ? 'is' : 'are'} ${lean.word}: in your games ${lean.why}.` : undefined;
}
