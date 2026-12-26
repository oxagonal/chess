/**
 * Model games: a few master games kept with a chapter, about one per main branch of its opening, won by
 * your side, played through by guessing your side's moves (not drilled move by move). Starting a new
 * opening with them before the lines, and going back to one when a game in that opening goes badly
 * after the opening, is the idea. Pure: no DOM, no database.
 */
import type { Chess } from 'chessops/chess';
import { keysAlong } from './pgn';
import { readPgnGames } from './otb';
import { compactLine, playSan, startPos, type Color } from './chess';
import type { RepGraph } from './graph';
import type { RepMove, StoredGame, TopGame } from './types';
import { mergeGlyphs, mergeNote } from './mergeNotes';
import type { PastedLine } from './pasteLine';
import { swings, type GameReview, type Swing } from './review';
import type { StopNote } from './modelStudy';

/** A master game attached to a chapter (the `modelGames` table, synced). */
export interface ModelGame {
  /** `${chapterId}|${gameId}`: the same game added on two devices is one row. */
  id: string;
  chapterId: string;
  /** Your side in it (the chapter's color). */
  color: Color;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  year?: number;
  result: StoredGame['result'];
  winner?: Color;
  /**
   * The game's id in the Lichess masters database; "lumbra:…" for one from Lumbra's Gigabase; "own:…" for one
   * you pasted (from a book or a course of yours).
   */
  gameId: string;
  /** The whole game, from the start. */
  sans: string[];
  /** The moves to the position it was found from (one of the chapter's branches). */
  branch: string[];
  /** What it teaches: two or three ideas, one a line (planIdeas). */
  plan?: string;
  /** When you last played it through to the end. */
  studiedAt?: number;
  /** How many of your side's moves you guessed then (the game's move, or one Stockfish rates about as good), of how many; `good`: of them, the ones about as good. */
  guesses?: { right: number; total: number; good?: number };
  /** What you wrote at the game's stops (lib/modelStudy), by the ply of the move it stopped before. */
  stops?: Record<number, StopNote>;
  /** Before the first move: a book's or a course's introduction to the game. */
  intro?: string;
  /** Notes on the game's moves, by ply (0 = White's first move; the note is after it): pasted from a course, or yours. */
  notes?: Record<number, string>;
  /** Symbols on the game's moves (!, ?!, ±), by ply. */
  glyphs?: Record<number, string[]>;
  /** Other moves at the game's moves, and what you made of them. */
  variations?: ModelVariation[];
  /** The engine pass: Stockfish's evaluation and best move at every position (see engineFindings). */
  engine?: ModelEngine;
  createdAt: number;
  /** Set on every write (for sync). */
  modifiedAt?: number;
}

export const modelGameId = (chapterId: string, gameId: string) => `${chapterId}|${gameId}`;

/**
 * Another move at one of a model game's moves, and what you made of it. One of your side's (the game's player
 * on your side played something else): why that move rather than this one, and which is better. One of the
 * other side's: your reply to it (the second move of the line), and why.
 */
export interface ModelVariation {
  id: string;
  /** The game's move it's instead of (0 = White's first). */
  ply: number;
  /** From there: the other move, then the line after it. */
  sans: string[];
  why?: string;
  createdAt: number;
}

/** The engine pass's results: as a game review keeps them (evals[i]: the position before move i), without its extras. */
export type ModelEngine = Pick<GameReview, 'depth' | 'analyzedAt' | 'evals' | 'best' | 'complete'>;

/**
 * What the engine pass found: the moves that gave something away (an inaccuracy or worse), your side's (what the
 * game's winner, or your side's player, missed) and the other side's (where they could have defended better), each
 * with the engine's move instead.
 */
export function engineFindings(g: Pick<ModelGame, 'sans' | 'color' | 'engine'>): { yours: Swing[]; theirs: Swing[] } {
  if (!g.engine) return { yours: [], theirs: [] };
  // (The engine's own move is never a mistake, whatever its next look says.)
  const review: GameReview = { ...g.engine, played: gameUcis(g.sans) };
  const found = swings(review).filter((s) => s.judgement && s.best);
  return { yours: found.filter((s) => s.mover === g.color), theirs: found.filter((s) => s.mover !== g.color) };
}

/** A variation instead of one of your side's moves, or one of theirs. */
export const variationSide = (v: Pick<ModelVariation, 'ply'>, color: Color): 'yours' | 'theirs' => (isYourPly(v.ply, color) ? 'yours' : 'theirs');

/** A game you entered (or pasted) yourself: its moves are yours to change, a master game's aren't. */
export const isOwnGame = (g: Pick<ModelGame, 'gameId'>) => g.gameId.startsWith('own:');

/**
 * A pasted line's notes and symbols on a model game's moves (from the line's `start`), until it disagrees with
 * the game. `extend`: past the game's last move, its moves go on the game too (a game you're entering; not
 * Chessable's copy, which has no moves). Text before the first move goes before the game (from the start), else
 * on the move before. Returns what the game has then, and how many notes and moves went on.
 */
export function withPastedNotes(
  g: Pick<ModelGame, 'sans' | 'notes' | 'glyphs' | 'intro'>,
  p: PastedLine,
  extend = false,
): { sans: string[]; notes: Record<number, string>; glyphs: Record<number, string[]>; intro?: string; notesAdded: number; movesAdded: number } {
  const sans = [...g.sans];
  const notes: Record<number, string> = { ...g.notes };
  const glyphs: Record<number, string[]> = { ...g.glyphs };
  let intro = g.intro;
  let notesAdded = 0;
  let movesAdded = 0;
  const note = (ply: number, text: string | undefined) => {
    if (!text?.trim()) return;
    if (ply < 0) {
      const next = mergeNote(intro, text);
      if (next !== intro) notesAdded++;
      intro = next;
      return;
    }
    const next = mergeNote(notes[ply], text);
    if (next && next !== notes[ply]) {
      notes[ply] = next;
      notesAdded++;
    }
  };
  if (p.lead) note(p.start - 1, p.lead);
  // (Up to the first move it disagrees on: what comes after is another line's.)
  for (let i = 0; i < p.moves.length; i++) {
    const m = p.moves[i];
    const ply = p.start + i;
    if (ply < sans.length) {
      if (sans[ply] !== m.san) break;
    } else if (!extend || p.byNumber || ply > sans.length) break;
    else {
      sans.push(m.san);
      movesAdded++;
    }
    note(ply, m.note);
    if (m.glyphs?.length) glyphs[ply] = mergeGlyphs(glyphs[ply], m.glyphs) ?? [];
  }
  return { sans, notes, glyphs, ...(intro ? { intro } : {}), notesAdded, movesAdded };
}

/** The same game, moved to another chapter (when chapters are merged or split). */
export function inChapter(g: ModelGame, chapterId: string): ModelGame {
  const { modifiedAt: _m, ...rest } = g;
  return { ...rest, id: modelGameId(chapterId, g.gameId), chapterId };
}

/* ------------------------------------------------------------------ branches */

/** One of a chapter's main branches: where its model games are looked up. */
export interface Branch {
  /** The moves from the start to the position games are looked up at. */
  sans: string[];
  key: string;
  /** Where the chapter forks: the moves before this index are shared, the rest name the branch. */
  at: number;
  /** How many of the chapter's moves are under it (a measure of how main it is). */
  size: number;
}

/** From `key`, along the only move while there's one, to the first position with several (undefined: the line just ends). */
function forkFrom(graph: RepGraph, key: string, sans: readonly string[]): { key: string; sans: string[] } | undefined {
  const path = [...sans];
  const seen = new Set([key]);
  for (;;) {
    const kids = graph.childrenOf(key);
    if (kids.length >= 2) return { key, sans: path };
    if (kids.length === 0 || seen.has(kids[0].toKey)) return undefined;
    path.push(kids[0].san);
    key = kids[0].toKey;
    seen.add(key);
  }
}

/** How many moves are reachable from a position (each once, transpositions too). */
function movesUnder(graph: RepGraph, key: string): number {
  const seen = new Set<string>([key]);
  const stack = [key];
  let n = 0;
  while (stack.length) {
    for (const m of graph.childrenOf(stack.pop()!)) {
      n++;
      if (!seen.has(m.toKey)) {
        seen.add(m.toKey);
        stack.push(m.toKey);
      }
    }
  }
  return n;
}

/** A branch that holds at least this share of the chapter is split again where it forks. */
const MAIN_SHARE = 0.6;

/**
 * A chapter's main branches, from its opening's position (`start`, see chapterPosition): the moves at
 * the first place its lines fork from there, biggest first (by the moves under each). When one of them
 * holds most of the chapter (a Caro-Kann chapter: 2.d4 against two small sidelines), it's split again
 * where it forks (the Advance, the Exchange, 3.Nc3…). A branch you answer with one move is looked up
 * after your answer, so the games found follow your line. A chapter with one line is one branch: its
 * opening's position.
 */
export function chapterBranches(graph: RepGraph, start: { key: string; sans: readonly string[] } = { key: graph.root, sans: [] }, max = 4): Branch[] {
  const fork = forkFrom(graph, start.key, start.sans);
  if (!fork) return graph.size ? [{ sans: [...start.sans], key: start.key, at: start.sans.length, size: graph.size }] : [];
  const split = (f: { key: string; sans: string[] }): Branch[] =>
    graph.childrenOf(f.key).map((m) => ({ sans: [...f.sans, m.san], key: m.toKey, at: f.sans.length, size: 1 + movesUnder(graph, m.toKey) }));
  const bySize = (a: Branch, b: Branch) => b.size - a.size;
  let branches = split(fork).sort(bySize);
  const total = branches.reduce((n, b) => n + b.size, 0);
  const top = branches[0];
  if (branches.length < max && top.size >= MAIN_SHARE * total) {
    const again = forkFrom(graph, top.key, top.sans);
    if (again) branches = [...split(again), ...branches.slice(1)].sort(bySize);
  }
  return branches.slice(0, max).map((b) => {
    const answers = graph.isMyTurn(b.key) ? graph.childrenOf(b.key) : [];
    return answers.length === 1 ? { ...b, sans: [...b.sans, answers[0].san], key: answers[0].toKey } : b;
  });
}

/** Does a game reach a position (by any move order)? */
export function gameReaches(sans: readonly string[], key: string): boolean {
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) return false;
    if (r.key === key) return true;
    pos = r.pos;
  }
  return false;
}

/** A chapter's main branches (chapterBranches) that none of its model games reach: where one is still missing. */
export function branchesWithout(branches: readonly Branch[], games: readonly Pick<ModelGame, 'sans'>[]): Branch[] {
  return branches.filter((b) => !games.some((g) => gameReaches(g.sans, b.key)));
}

/** "3...Bc5 4.c3": the moves that name a branch (from where the chapter forks). */
export function branchLabel(b: Pick<Branch, 'sans' | 'at'>): string {
  const own = b.sans.slice(b.at);
  return own.length ? compactLine(own, b.at) : 'Main line';
}

/** The last moves of the branch a game was found from ("3...Bc5 4.c3"), to tell a chapter's games apart. */
export function branchTail(sans: readonly string[], keep = 2): string {
  const from = Math.max(0, sans.length - keep);
  return compactLine(sans.slice(from), from);
}

/* ------------------------------------------------------------------ choosing games */

/** Your side's player and rating in a game. */
export function yourSide(g: Pick<TopGame, 'white' | 'black'>, color: Color): { name: string; rating?: number } {
  return color === 'white' ? g.white : g.black;
}

/** Your side won: 0; a draw: 1; your side lost: 2. */
function outcome(g: Pick<TopGame, 'winner'>, color: Color): number {
  return g.winner === color ? 0 : g.winner ? 2 : 1;
}

/** Games your side won first (then draws, then losses), each by your side's rating, highest first. */
export function rankGames<G extends Pick<TopGame, 'white' | 'black' | 'winner'>>(games: readonly G[], color: Color): G[] {
  return [...games].sort((a, b) => outcome(a, color) - outcome(b, color) || (yourSide(b, color).rating ?? 0) - (yourSide(a, color).rating ?? 0));
}

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * Specialists: players on your side who come up in two or more of the games (found for one chapter,
 * across its branches, and those already kept): they play the line again and again. Name → games.
 */
export function specialists(games: readonly Pick<TopGame, 'id' | 'white' | 'black'>[], color: Color): Map<string, number> {
  const ids = new Map<string, Set<string>>();
  for (const g of games) {
    const k = nameKey(yourSide(g, color).name);
    if (!k || k === '?') continue;
    const s = ids.get(k) ?? new Set<string>();
    s.add(g.id);
    ids.set(k, s);
  }
  const out = new Map<string, number>();
  for (const [k, s] of ids) if (s.size >= 2) out.set(k, s.size);
  return out;
}

export const isSpecialist = (spec: ReadonlyMap<string, number>, name: string) => spec.get(nameKey(name));

/* ------------------------------------------------------------------ PGN */

/** The game in a PGN (the first one; main line only), or undefined when it has none or no moves. */
export function modelGameFromPgn(pgn: string): Pick<ModelGame, 'white' | 'black' | 'whiteElo' | 'blackElo' | 'result' | 'winner' | 'year' | 'sans'> | undefined {
  const g = readPgnGames(pgn).games[0];
  if (!g?.sans.length) return undefined;
  const year = g.playedAt ? new Date(g.playedAt).getFullYear() : yearOf(pgn);
  return {
    white: g.white,
    black: g.black,
    ...(g.whiteElo ? { whiteElo: g.whiteElo } : {}),
    ...(g.blackElo ? { blackElo: g.blackElo } : {}),
    result: g.result,
    ...(g.result === '1-0' ? { winner: 'white' as const } : g.result === '0-1' ? { winner: 'black' as const } : {}),
    ...(year ? { year } : {}),
    sans: g.sans,
  };
}

/** The year of a date like "1999.??.??" (which a full-date parse doesn't read). */
function yearOf(pgn: string): number | undefined {
  const m = /\[(?:Date|UTCDate)\s+"(\d{4})[.?-]/.exec(pgn);
  return m ? Number(m[1]) : undefined;
}

/** "1–0", "0–1", "½–½", "*" */
export function resultLabel(result: StoredGame['result']): string {
  return result === '1-0' ? '1–0' : result === '0-1' ? '0–1' : result === '1/2-1/2' ? '½–½' : '*';
}

/**
 * The game on Lichess, to check it with the engine. A masters game gets a page of its own on Lichess
 * the first time it's opened this way (Lichess's own explorer opens them like this).
 */
export function lichessGameUrl(g: Pick<ModelGame, 'gameId' | 'color'> & { sans?: readonly string[] }): string {
  // A game from Lumbra's Gigabase, or one you pasted, isn't on Lichess: its moves in the analysis board.
  if ((g.gameId.startsWith('lumbra:') || g.gameId.startsWith('own:')) && g.sans) return `https://lichess.org/analysis/pgn/${encodeURIComponent(compactLine([...g.sans]))}?color=${g.color}`;
  return `https://lichess.org/import/master/${g.gameId}/${g.color}`;
}

/* ------------------------------------------------------------------ the game and your lines */

export interface GameInLines {
  /** Plies of the game in the chapter's lines, from the start (a transposition back into them counts). */
  inLines: number;
  /** The chapter's move the game last played in them (undefined: it left at once). */
  last?: RepMove;
  /** The game got to the end of one of the chapter's lines: `last`, with nothing after it in the chapter. */
  lineEnd?: RepMove;
}

/** Where a game leaves a chapter's lines, and whether that's because a line of the chapter ends there. */
export function followLines(graph: RepGraph, sans: readonly string[]): GameInLines {
  let pos = startPos();
  let key = graph.root;
  let inLines = 0;
  let last: RepMove | undefined;
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    const into = graph.has(r.key) && r.key !== graph.root ? graph.pathTo(r.key) : undefined;
    const m = graph.edge(key, r.san) ?? into?.[into.length - 1];
    if (!m) break;
    last = m;
    inLines++;
    pos = r.pos;
    key = r.key;
  }
  const lineEnd = last && graph.childrenOf(last.toKey).length === 0 ? last : undefined;
  return { inLines, last, ...(lineEnd ? { lineEnd } : {}) };
}

/** Where a game leaves your lines on a move of yours: the game played something else where you have a move. */
export interface YourMoveLeft {
  /** The ply (0 = White's first move) and the position before it. */
  ply: number;
  key: string;
  /** What the game played, and your move(s) there. */
  played: string;
  yours: string[];
  /** The position after your (first) move there: where games that play it are found. */
  next: string;
}

/**
 * Does a game follow your lines (your moves wherever you have one)? Undefined when it does: it plays
 * your moves as far as your lines go, leaving them only on the other side's move or where a line of
 * yours ends. Getting back into them later (a transposition) counts, and from there it has to play
 * your moves again. Else where it played something else instead.
 */
export function leavesOnYourMove(graph: RepGraph, sans: readonly string[]): YourMoveLeft | undefined {
  // The game's positions (keys[i]: before ply i) and its moves as played.
  const keys = [graph.root];
  const played: string[] = [];
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    played.push(r.san);
    keys.push(r.key);
    pos = r.pos;
  }
  const inLines = (k: string) => graph.has(k) && k !== graph.root;
  for (let ply = 0; ply < played.length; ply++) {
    const key = keys[ply];
    if (graph.edge(key, played[ply]) || inLines(keys[ply + 1])) continue;
    // Out of your lines. Getting back into them later (another move order, or a transposition into
    // another opening of yours) counts as playing them, from there on.
    const back = keys.findIndex((k, i) => i > ply + 1 && inLines(k));
    if (back >= 0) {
      ply = back - 1;
      continue;
    }
    const yours = graph.isMyTurn(key) ? graph.childrenOf(key).filter((m) => m.mine) : [];
    return yours.length ? { ply, key, played: played[ply], yours: yours.map((m) => m.san), next: yours[0].toKey } : undefined;
  }
  return undefined;
}

/**
 * How far a game keeps to your prep, and how it leaves it:
 *   end   — at the end of one of your lines (there's nothing more of yours there)
 *   rare  — the other side played a move your prep doesn't have, rarer than your goal
 *   gap   — the other side played a move your prep doesn't have but should (one of your gaps: `isGap`)
 *   yours — it played something else where you have a move
 *   none  — it never left them (a short game)
 * `ply`: the move it left on (0 = White's first), or the game's length. A transposition back into your lines
 * counts as keeping to them, from there on.
 */
export interface PrepExit {
  kind: 'end' | 'rare' | 'gap' | 'yours' | 'none';
  ply: number;
  /** The move the game played there. */
  played?: string;
  /** Your move(s) there (`yours`). */
  yours?: string[];
}

export function prepExit(graph: RepGraph, sans: readonly string[], isGap: (fromKey: string, san: string) => boolean = () => false): PrepExit {
  const keys = [graph.root];
  const played: string[] = [];
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    played.push(r.san);
    keys.push(r.key);
    pos = r.pos;
  }
  const inLines = (k: string) => graph.has(k) && k !== graph.root;
  for (let ply = 0; ply < played.length; ply++) {
    const key = keys[ply];
    if (graph.edge(key, played[ply]) || inLines(keys[ply + 1])) continue;
    const back = keys.findIndex((k, i) => i > ply + 1 && inLines(k));
    if (back >= 0) {
      ply = back - 1;
      continue;
    }
    const kids = graph.childrenOf(key);
    const mine = graph.isMyTurn(key) ? kids.filter((m) => m.mine) : [];
    if (mine.length) return { kind: 'yours', ply, played: played[ply], yours: mine.map((m) => m.san) };
    if (!kids.length) return { kind: 'end', ply, played: played[ply] };
    return { kind: isGap(key, played[ply]) ? 'gap' : 'rare', ply, played: played[ply] };
  }
  return { kind: 'none', ply: played.length };
}

/** A game worth keeping as a model game: it keeps to your prep until your line ends or the other side plays a rare move. */
export const followsPrep = (e: PrepExit) => e.kind === 'end' || e.kind === 'rare' || e.kind === 'none';

/**
 * Games that keep to your prep longest first (by whole moves), your side's losses last; then wins before
 * draws, then by your side's rating.
 */
export function rankByPrep<G extends Pick<TopGame, 'id' | 'white' | 'black' | 'winner'>>(games: readonly G[], color: Color, exits: ReadonlyMap<string, PrepExit>): G[] {
  const depth = (g: G) => Math.floor((exits.get(g.id)?.ply ?? 0) / 2);
  const lost = (g: G) => (outcome(g, color) === 2 ? 1 : 0);
  return [...games].sort((a, b) => lost(a) - lost(b) || depth(b) - depth(a) || outcome(a, color) - outcome(b, color) || (yourSide(b, color).rating ?? 0) - (yourSide(a, color).rating ?? 0));
}

/** A game you pasted: its id, the same for the same moves (so pasting it twice keeps one). */
export function ownGameId(sans: readonly string[]): string {
  let h = 0x811c9dc5;
  const s = sans.join(' ');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `own:${(h >>> 0).toString(36)}${sans.length.toString(36)}`;
}

/**
 * A game that goes into another chapter's lines — a position one of them has and this chapter
 * doesn't (a Closed Sicilian that turns into an Open one with 3.Nf3 and 4.d4) — is a model game for
 * that chapter, not this one. Its id, or undefined.
 */
export function intoOtherChapter(sans: readonly string[], own: RepGraph, others: readonly { id: string; graph: RepGraph }[]): string | undefined {
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    if (own.has(r.key)) continue;
    const other = others.find((c) => c.graph.has(r.key) && r.key !== c.graph.root);
    if (other) return other.id;
  }
  return undefined;
}

/** Of several chapters, the one whose lines the game follows longest (the first on a tie; undefined if none). */
export function chapterFollowed(sans: readonly string[], chapters: readonly { id: string; graph: RepGraph }[]): string | undefined {
  let best: { id: string; n: number } | undefined;
  for (const c of chapters) {
    const n = followLines(c.graph, sans).inLines;
    if (!best || n > best.n) best = { id: c.id, n };
  }
  return best?.id;
}

/* ------------------------------------------------------------------ studying */

/** Is the move at `ply` (0 = White's first) your side's? */
export const isYourPly = (ply: number, color: Color) => (ply % 2 === 0) === (color === 'white');

/**
 * Where guessing starts: past the branch the game was found from and the moves of your lines it plays
 * (you know those already), never past the game's end.
 */
export function studyStart(g: Pick<ModelGame, 'sans' | 'branch'>, inLines = 0): number {
  return Math.min(g.sans.length, Math.max(g.branch.length, inLines));
}

/**
 * Your moves, by ply: guessed right (the game's move), good (another move Stockfish rates about as good,
 * lib/modelStudy), or missed (a wrong guess, or "Show the move").
 */
export type Marks = Readonly<Record<number, 'right' | 'good' | 'missed'>>;

export interface Guess {
  right: boolean;
  /** The game's move. */
  san: string;
  marks: Marks;
}

/**
 * A guess at the move at `ply`: right when it's the game's move (by position: "Nf3" and "Ngf3" alike).
 * Only the first try at a move counts.
 */
export function guessAt(g: Pick<ModelGame, 'sans'>, ply: number, san: string, marks: Marks): Guess {
  const want = g.sans[ply];
  const right = sameMove(g.sans, ply, san);
  return { right, san: want, marks: ply in marks ? marks : { ...marks, [ply]: right ? 'right' : 'missed' } };
}

/** Shown before you guessed it: a miss (unless already counted). */
export function reveal(marks: Marks, ply: number): Marks {
  return ply in marks ? marks : { ...marks, [ply]: 'missed' };
}

/** `right`: the game's move or one about as good; `good`: of those, the ones about as good. */
export function countGuesses(marks: Marks): { right: number; total: number; good: number } {
  const v = Object.values(marks);
  const good = v.filter((x) => x === 'good').length;
  return { right: v.filter((x) => x === 'right').length + good, total: v.length, good };
}

/** A wrong guess Stockfish rated about as good as the game's move: counted good instead of missed. */
export function markGood(marks: Marks, ply: number): Marks {
  return { ...marks, [ply]: 'good' };
}

/** The same move, however it's written (by the position it leads to). */
function sameMove(sans: readonly string[], ply: number, san: string): boolean {
  const want = sans[ply];
  if (want === undefined) return false;
  if (want === san) return true;
  const pos = positionAt(sans, ply);
  const a = playSan(pos, san);
  const b = playSan(pos, want);
  return !!a && !!b && a.key === b.key;
}

/** The position after the first `ply` moves of a game (as far as they play: a stored game's always do). */
export function positionAt(sans: readonly string[], ply: number): Chess {
  let pos = startPos();
  for (const s of sans.slice(0, ply)) {
    const r = playSan(pos, s);
    if (!r) break;
    pos = r.pos;
  }
  return pos;
}

/** The game's moves as UCI (for the board's last-move highlight and arrows), as far as they play. */
export function gameUcis(sans: readonly string[]): string[] {
  return keysAlong([...sans]).ucis;
}

/* ------------------------------------------------------------------ plans */

/**
 * A game's plan as its ideas: what it teaches about the opening, one idea a line, two or three of them (Andras
 * Toth: the plan your side plays for, a typical move or break, a motif you won't forget). A plan written as one
 * sentence before is one idea.
 */
export function planIdeas(plan: string | undefined): string[] {
  return (plan ?? '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Ideas back into the plan kept with the game (one a line; empty ones left out). */
export function planOf(ideas: readonly string[]): string | undefined {
  return (
    ideas
      .map((s) => s.replace(/\s*\n\s*/g, ' ').trim())
      .filter(Boolean)
      .join('\n') || undefined
  );
}

/** A plan added to one already there: as a new paragraph (not twice). */
export function appendPlan(existing: string | undefined, text: string): string {
  const add = text.trim();
  const had = existing?.trim() ?? '';
  if (!had) return add;
  if (!add || had.includes(add)) return had;
  return `${had}\n\n${add}`;
}
