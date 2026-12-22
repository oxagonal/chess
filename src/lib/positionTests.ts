/**
 * Positional tests (after Noël Studer's: six positions, no hint which kind, a time limit from your main time
 * control, a move and a written reason, then the reveal). The positions are picked by the app from your own quiet
 * mistakes with your project's pawns and from strong games with those pawns, where Stockfish finds a quiet best
 * move that stands out, in a position not yet decided; about one in five instead has a threat to meet. Misses come
 * back spaced like tactic cards; the difficulty moves to keep you at 60–80%. Pure.
 */
import type { Position } from 'chessops/chess';
import { parseUci } from 'chessops/util';
import { makeFen, parseFen } from 'chessops/fen';
import { Chess } from 'chessops/chess';
import { playSan, playUci, type Color } from './chess';
import { winChanceOf, type Score } from './review';

/* ------------------------------------------------------------------ cards (synced) */

export type TestSource = 'own' | 'mistake' | 'strong' | 'sts';
export type TestVerdict = 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface TestAttempt {
  at: number;
  /** Your move (SAN) and why. */
  san: string;
  reason?: string;
  verdict: TestVerdict;
  /** Win chance (0–100) your move gave away against Stockfish's best. */
  loss: number;
  /** A Strategic Test Suite position: the suite's points for your move (1–100; 0 for one outside its ten). */
  points?: number;
  seconds: number;
  overTime?: boolean;
}

/** A test position you've answered or added (the `testCards` table, synced). */
export interface TestCard {
  /** `t:<position key>` for one the app picked; `own:<id>` for one you added. */
  id: string;
  source: TestSource;
  /** The position, the side to move finding the move. */
  fen: string;
  /** The project structure it's for (your color and its key). */
  structure?: { color: Color; key: string };
  /** Where it's from: your game or a strong game, and the move played there (SAN). */
  from?: { gameId?: string; white: string; black: string; year?: number; ply: number; played?: string };
  /** A Strategic Test Suite position: its id, theme (shown at the reveal only) and scored moves (UCI, best first). */
  sts?: { id: string; theme: string; moves: string[]; points: number[] };
  /** One you added: your answer (SAN) and notes (from a book of yours: kept on your devices only). */
  answer?: string;
  notes?: string;
  /** The side to move had a threat to meet (not a quiet move to find). */
  threat?: boolean;
  /** How hard it is, 1–5 (levelOf). */
  level?: number;
  attempts: TestAttempt[];
  /** Index into REVIEW_DAYS of the wait before it's due again; the right answers in a row since the last miss. */
  step: number;
  streak: number;
  due: number;
  /** Answered well (first time, or twice in a row after a miss): done. */
  retired?: boolean;
  createdAt: number;
  modifiedAt?: number;
}

export const testCardId = (key: string) => `t:${key}`;

/** Days until a missed position comes back, by how many times in a row it's been answered well since (as tactic cards). */
export const REVIEW_DAYS = [1, 3, 7, 30];
/** Answered well this many times in a row after a miss, and a card is done. */
export const RETIRE_AFTER = 2;
const DAY = 86_400_000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * A card after an answer: well answered the first time, it's done; a miss comes back tomorrow, then after 3, 7
 * and 30 days while answered well, done after RETIRE_AFTER in a row; missed again, back to tomorrow.
 */
export function afterAnswer(card: TestCard, attempt: TestAttempt, now = attempt.at): TestCard {
  const good = attempt.verdict === 'good';
  const attempts = [...card.attempts, attempt];
  if (!good) return { ...card, attempts, step: 0, streak: 0, due: startOfDay(now) + DAY, retired: false };
  if (card.attempts.length === 0 || card.attempts.every((a) => a.verdict === 'good')) return { ...card, attempts, streak: card.streak + 1, retired: true, due: startOfDay(now) + DAY };
  const streak = card.streak + 1;
  const step = Math.min(REVIEW_DAYS.length - 1, card.step + 1);
  return { ...card, attempts, streak, step, retired: streak >= RETIRE_AFTER, due: startOfDay(now) + REVIEW_DAYS[step] * DAY };
}

/** Due now: missed and back, or one you added and haven't answered. */
export const isDue = (c: TestCard, now = Date.now()) => !c.retired && (c.attempts.length === 0 ? c.source === 'own' : c.due <= now);

/* ------------------------------------------------------------------ judging a move */

/** Your move against Stockfish's best, by the win chance it gives away (Lichess's lines: 5, 10, 15 points). */
export function verdictOf(loss: number): TestVerdict {
  if (loss < 5) return 'good';
  if (loss < 10) return 'inaccuracy';
  if (loss < 15) return 'mistake';
  return 'blunder';
}

const winFor = (s: Score, side: Color) => (side === 'white' ? winChanceOf(s) : 100 - winChanceOf(s));

/** How a move scores: its evaluation against the best one's, for the side moving (both White's view). */
export function scoreMove(best: Score, move: Score, mover: Color): { loss: number; verdict: TestVerdict } {
  const loss = Math.max(0, winFor(best, mover) - winFor(move, mover));
  return { loss, verdict: verdictOf(loss) };
}

/* ------------------------------------------------------------------ choosing positions */

/**
 * The best move stands out: the second best gives away at least this much win chance (about 0.4 of a pawn around
 * level). Quiet positions in strong games rarely have one move this far ahead (a few in a hundred), so the app looks
 * at many in the background.
 */
export const CLEAR_GAP = 4;
/** Not decided yet: Stockfish's evaluation within this many centipawns of level (no mate). */
export const UNDECIDED_CP = 250;
/** Quiet: no capture or check in the best move, and no capture in the first plies of its line. */
export const QUIET_PLIES = 4;
/** A threat: passing would give away at least this much win chance. */
export const THREAT_DROP = 15;

export interface CheckLine {
  moves: string[];
  cp?: number;
  mate?: number;
}

export interface Judged {
  ok: boolean;
  kind?: 'quiet' | 'threat';
  /** Why not, when not. */
  why?: 'lines' | 'decided' | 'no-gap' | 'not-quiet';
}

const scoreOf = (l: CheckLine): Score => (l.mate !== undefined ? { mate: l.mate } : { cp: l.cp ?? 0 });

/** Does any of a line's first `plies` moves capture (or promote)? */
export function capturesIn(pos: Position, moves: readonly string[], plies = QUIET_PLIES): boolean {
  let p: Position = pos;
  for (const u of moves.slice(0, plies)) {
    const m = parseUci(u);
    if (!m || !('from' in m)) return true;
    if (p.board.get(m.to) || m.promotion || (p.board.get(m.from)?.role === 'pawn' && (m.from & 7) !== (m.to & 7))) return true;
    const r = playUci(p, u);
    if (!r) return true;
    p = r.pos;
  }
  return false;
}

/** Is a move a check? */
function givesCheck(pos: Position, uci: string): boolean {
  const r = playUci(pos, uci);
  return !!r && r.pos.isCheck();
}

/**
 * A strong game's moment as a test position, from Stockfish's two best lines there (and, for a threat, its
 * evaluation if the side to move passed): the position isn't decided, the best move stands out from the second
 * (CLEAR_GAP), and either the opponent has a threat (passing gives away THREAT_DROP or more) or the best move is
 * quiet (no capture or check, and no capture in the first QUIET_PLIES plies of its line).
 */
export function judgeCandidate(pos: Position, lines: readonly CheckLine[], passed?: Score, minGap = CLEAR_GAP): Judged {
  const [a, b] = lines;
  if (!a?.moves.length || !b?.moves.length) return { ok: false, why: 'lines' };
  if (a.mate !== undefined || Math.abs(a.cp ?? 0) > UNDECIDED_CP) return { ok: false, why: 'decided' };
  const mover = pos.turn;
  const gap = winFor(scoreOf(a), mover) - winFor(scoreOf(b), mover);
  if (gap < minGap) return { ok: false, why: 'no-gap' };
  if (passed && winFor(scoreOf(a), mover) - winFor(passed, mover) >= THREAT_DROP) return { ok: true, kind: 'threat' };
  if (givesCheck(pos, a.moves[0]) || capturesIn(pos, a.moves)) return { ok: false, why: 'not-quiet' };
  return { ok: true, kind: 'quiet' };
}

/** The position with the other side to move (for "what if I passed?"), unless the side to move is in check. */
export function passedFen(pos: Position): string | undefined {
  if (pos.isCheck()) return undefined;
  const setup = parseFen(makeFen(pos.toSetup())).unwrap();
  const flipped = { ...setup, turn: setup.turn === 'white' ? ('black' as const) : ('white' as const), epSquare: undefined };
  const p = Chess.fromSetup(flipped);
  return p.isOk ? makeFen(p.value.toSetup()) : undefined;
}

/**
 * How hard a position is, 1–5, from the depth Stockfish settled on its best move (a move a quick look finds is
 * easier than one that only shows itself deep down): up to depth 4 easy (1), 5–7 (2), 8–10 (3), 11–12 (4), deeper (5).
 */
export function levelOf(stableDepth: number | undefined): number {
  if (stableDepth === undefined) return 3;
  if (stableDepth <= 4) return 1;
  if (stableDepth <= 7) return 2;
  if (stableDepth <= 10) return 3;
  if (stableDepth <= 12) return 4;
  return 5;
}

/** The depth from which Stockfish's best move stopped changing, from its best move at each depth (in order). */
export function stableDepth(bests: readonly { depth: number; move: string }[]): number | undefined {
  if (!bests.length) return undefined;
  const final = bests[bests.length - 1].move;
  let from = bests[bests.length - 1].depth;
  for (let i = bests.length - 1; i >= 0 && bests[i].move === final; i--) from = bests[i].depth;
  return from;
}

/* ------------------------------------------------------------------ difficulty */

export const TARGET_LOW = 0.6;
export const TARGET_HIGH = 0.8;
/** Answers looked at to adjust the difficulty. */
export const LEVEL_WINDOW = 10;

/**
 * The difficulty to pick at (1–5), from your answers in order: it starts at 3 and, after each five answers, goes
 * up one when more than 80% of the last ten were good and down one under 60%, so you stay at 60–80%.
 */
export function currentLevel(results: readonly boolean[], start = 3): number {
  let level = start;
  for (let n = 5; n <= results.length; n += 5) {
    const last = results.slice(Math.max(0, n - LEVEL_WINDOW), n);
    const rate = last.filter(Boolean).length / last.length;
    if (rate > TARGET_HIGH) level = Math.min(5, level + 1);
    else if (rate < TARGET_LOW) level = Math.max(1, level - 1);
  }
  return level;
}

/* ------------------------------------------------------------------ a session */

export const SESSION_SIZE = 6;
/** Missed positions coming back take at most this many of a session's places. */
export const DUE_PER_SESSION = 2;
/** About one position in five has a threat to meet. */
export const THREAT_SHARE = 0.2;

export interface PoolItem {
  key: string;
  source: TestSource;
  level: number;
  threat?: boolean;
}

/**
 * A session's positions: the due ones first (missed and back, or yours not answered yet; at most DUE_PER_SESSION),
 * then new ones nearest your level: one in five with a threat (at least one when the pool has one), your own
 * mistakes and strong games' moments taken in turn, never one you've answered.
 */
export function pickSession<T extends PoolItem>(due: readonly T[], pool: readonly T[], level: number, answered: ReadonlySet<string>, size = SESSION_SIZE): T[] {
  const out: T[] = due.slice(0, DUE_PER_SESSION);
  const taken = new Set(out.map((x) => x.key));
  const fresh = pool.filter((p) => !answered.has(p.key) && !taken.has(p.key));
  const near = (xs: T[]) => [...xs].sort((a, b) => Math.abs(a.level - level) - Math.abs(b.level - level));
  const threats = near(fresh.filter((p) => p.threat));
  const mine = near(fresh.filter((p) => !p.threat && p.source !== 'strong'));
  const strong = near(fresh.filter((p) => !p.threat && p.source === 'strong'));
  const wantThreats = Math.max(threats.length ? 1 : 0, Math.round((size - out.length) * THREAT_SHARE));
  for (const t of threats.slice(0, wantThreats)) {
    if (out.length >= size) break;
    out.push(t);
  }
  // Your mistakes and strong games in turn, so a session has both.
  let i = 0;
  while (out.length < size && (mine.length || strong.length)) {
    const from = (i++ % 2 === 0 && mine.length) || !strong.length ? mine : strong;
    out.push(from.shift()!);
  }
  // Order: no hint which kind is which (the threat isn't always first or last).
  return out.sort((a, b) => hash(a.key) - hash(b.key));
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/* ------------------------------------------------------------------ time */

/** Minutes a position, from your main time control (Studer: about 15 in classical, 5 in rapid, 1 in blitz). */
export function minutesFor(timeClass: string | undefined): number {
  if (timeClass === 'classical' || timeClass === 'correspondence' || timeClass === 'daily') return 15;
  if (timeClass === 'rapid') return 5;
  return 1;
}

/** The time a position can take: your time control's, and shorter ones. */
export function minuteOptions(main: number): number[] {
  return [15, 10, 5, 3, 2, 1].filter((m) => m <= main);
}

/** Your main time control: the one most of your games are played at. */
export function mainTimeClass(games: readonly { timeClass: string }[]): string | undefined {
  const n = new Map<string, number>();
  for (const g of games) n.set(g.timeClass, (n.get(g.timeClass) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/* ------------------------------------------------------------------ where positions come from */

/** A position that could go in a test: where it's from, before Stockfish has looked at it. */
export interface Moment {
  key: string;
  fen: string;
  source: Exclude<TestSource, 'own' | 'sts'>;
  from: NonNullable<TestCard['from']>;
}

/**
 * Moments in strong games with your pawns: from two moves after the structure appears to eleven moves on, your
 * side to move, `perGame` of them a game spread out, the closest games first (the position search's order).
 */
export function strongMoments(
  games: readonly { game: readonly [string, string, string, number, number, number, number, number, ...unknown[]]; sans: readonly string[] }[],
  you: Color,
  perGame = 3,
  maxGames = 60,
): Moment[] {
  const out: Moment[] = [];
  for (const m of games.slice(0, maxGames)) {
    const start = m.game[7];
    const plies: number[] = [];
    for (let p = start + 4; p < Math.min(m.sans.length, start + 24); p++) if ((p % 2 === 0) === (you === 'white')) plies.push(p);
    const pick = perGame >= plies.length ? plies : Array.from({ length: perGame }, (_, i) => plies[Math.floor(((i + 0.5) * plies.length) / perGame)]);
    let pos: Position | undefined;
    for (const ply of pick) {
      pos = positionAfter(m.sans, ply);
      if (!pos) break;
      const fen = makeFen(pos.toSetup());
      out.push({ key: fen.split(' ').slice(0, 4).join(' '), fen, source: 'strong', from: { white: m.game[1], black: m.game[2], year: Math.floor(m.game[5] / 10000) || undefined, ply, played: m.sans[ply] } });
    }
  }
  return out;
}

function positionAfter(sans: readonly string[], ply: number): Position | undefined {
  let pos: Position = Chess.default();
  for (let i = 0; i < ply; i++) {
    const r = playSanSafe(pos, sans[i]);
    if (!r) return undefined;
    pos = r;
  }
  return pos;
}

const playSanSafe = (pos: Position, san: string | undefined): Position | undefined => (san ? playSan(pos, san)?.pos : undefined);

/** Your mistakes and strong games' moments taken in turn (both kinds get looked at early). */
export function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

/** A Strategic Test Suite answer's verdict from its points: most of the credit (70+) good, half or so an inaccuracy. */
export function stsVerdict(points: number): TestVerdict {
  if (points >= 70) return 'good';
  if (points >= 40) return 'inaccuracy';
  if (points >= 15) return 'mistake';
  return 'blunder';
}

/** A session's score with partial credit: a good answer 1, a suite position its points / 100, else 0. */
export function sessionScore(answers: readonly { verdict?: TestVerdict; points?: number }[]): number {
  return answers.reduce((t, a) => t + (a.points !== undefined ? a.points / 100 : a.verdict === 'good' ? 1 : 0), 0);
}
