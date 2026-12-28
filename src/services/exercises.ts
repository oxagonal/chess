/**
 * Where you are in the Exercises: the puzzle block under way (its puzzles so far, the one on the board
 * and the line you'd written on it) and the endgame drill you're playing (its moves). Kept for the
 * session in sessionStorage, so going to another tab and back (or the phone reloading the page in the
 * background) opens them where you were: #/puzzles?go=… and #/endgames?drill=… restore them. Home's
 * "Resume" asks currentExercise(). Also what's due in endgames, for the tab's badge and the hero.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { ENDGAME_DRILLS } from '../data/endgames';
import { isDue, type EndgameProgress, type TbMove } from '../lib/endgame';
import type { LichessPuzzle, PuzzleDifficulty } from '../lib/puzzle';
import type { TacticCard } from '../lib/tacticCards';
import type { SolverSnapshot } from '../components/PuzzleSolver';
import { useNow } from '../hooks';
import { href } from '../router';

/* ------------------------------------------------------------- the URLs */

/**
 * What a block is made of: today's mix (what's due to solve again, every other puzzle, and new ones),
 * only your games' mistakes, only puzzles you missed, or only new puzzles.
 */
export type PuzzleMode = 'all' | 'games' | 'missed' | 'new';
export const PUZZLE_MODES: PuzzleMode[] = ['all', 'games', 'missed', 'new'];
export const MODE_LABEL: Record<PuzzleMode, string> = { all: "Today's puzzles", games: 'Your game mistakes', missed: 'Puzzles you missed', new: 'New puzzles' };

/**
 * A block of that kind: carries on the one under way (same kind), or starts one. `scope`: one game's mistakes (or
 * one of them), from the line at the top of its review: on the Games tab's mistakes page, kept to them (see inScope).
 */
export const puzzleBlockHref = (mode: PuzzleMode = 'all', scope?: string) => (scope ? href('mistakes', { only: scope }) : href('puzzles', { go: mode }));

/**
 * Your game mistakes come in blocks too (not all that's due at once: 134 due is a long slog): your block
 * size from the Tactics settings, at least 5. A block kept to one game (a scope) takes all of its slips.
 */
export const GAME_BLOCK_MIN = 5;
export const gameBlockSize = (puzzleBlock: number) => Math.max(GAME_BLOCK_MIN, puzzleBlock);

/** A game's mistakes as a block's scope (`g:<game id>`), or one of them (its card's id). */
export const gameScope = (gameId: string) => `g:${gameId}`;
/** A card in a block's scope: the scope's own card, or one of the game's. */
export const inScope = (cardId: string, scope: string | undefined) => !scope || cardId === scope || cardId.startsWith(`${scope}:`);
/**
 * Today's block, straight away: carries on the block under way (of any kind), else starts a new one of
 * today's mix. A finished block's summary isn't shown again (`start=1`). `asBlock`: not a run, whatever was picked last.
 */
export const startPuzzlesHref = (asBlock = false) => {
  const b = blockInProgress();
  return b ? blockHref(b) : href('puzzles', { go: 'all', start: '1', ...(asBlock ? { as: 'block' } : {}) });
};
/** Where a block under way carries on: Win back's own address for its block, your game mistakes' under Games, else its kind's. */
export const blockHref = (b: Pick<Block, 'mode' | 'scope' | 'then'>) =>
  b.then === 'winback' ? href('mistakes', { then: 'winback' }) : b.mode === 'games' && !b.scope ? href('mistakes') : puzzleBlockHref(b.mode, b.scope);
/**
 * The next endgame drill: what's due (your games' first), else the next classic you haven't done. `study`: not
 * the endgames from your games (they're your games' third, in Win back): Today's study part.
 */
export const nextEndgameHref = (study = false) => href('endgames', { drill: 'next', ...(study ? { of: 'study' } : {}) });
export const endgameHref = (id: string) => href('endgames', { drill: id });

/* ------------------------------------------------------------- storage */

const BLOCK_KEY = 'chess-prep:puzzleBlock';
const DRILL_KEY = 'chess-prep:endgameDrill';

function load<T>(key: string): T | null {
  try {
    const v = sessionStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function save(key: string, v: unknown) {
  try {
    if (v === null || v === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable (or full): kept in memory for now */
  }
}

let version = 0;
const listeners = new Set<() => void>();
function changed() {
  version++;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/* ------------------------------------------------------------- puzzle blocks */

/** A puzzle done in this block. */
export interface BlockAttempt {
  puzzle: LichessPuzzle;
  /** When it was started (with its id, which puzzle of the block it was). */
  startedAt?: number;
  /** A card's attempt (a puzzle you missed before, or one of your games' mistakes). */
  card?: TacticCard;
  /** The run's level it came from (lib/puzzle runState). */
  level?: PuzzleDifficulty;
  /** The theme it was picked by, one of the few that lean toward your game mistakes (lib/slipPattern). */
  lean?: string;
  /** One of the block's easy first puzzles (the warm-up, before runs). */
  warmUp?: boolean;
  win: boolean;
  soft?: boolean;
  overTime?: boolean;
  ms: number;
  rated: boolean;
  ratingDiff?: number;
}

/** The puzzle on the board: when it started, the time on it so far and what you'd done on it. */
export interface CurrentPuzzle {
  puzzle: LichessPuzzle;
  startedAt: number;
  card?: TacticCard;
  /** The run's level it came from. */
  level?: PuzzleDifficulty;
  /** The theme it leans to (see BlockAttempt.lean). */
  lean?: string;
  /** Why, said once it's solved: "you allow more tactics than you miss". */
  why?: string;
  /** Time on it while the app was on screen, when last kept. */
  elapsed?: number;
  solver?: SolverSnapshot;
  /** The better move found, their tactic after the one you played still to find (`on`: being looked for): a reload doesn't lose it. */
  their?: { at: number; puzzle: LichessPuzzle; on: boolean };
}

/**
 * A block of puzzles — how many is decided before you start (Studer's rule for games, kept for
 * puzzles): what you've done, and where you are: solving, a breather when the signs of tilt show, or
 * the summary at the end; the puzzle on the board, and the next ones Lichess sent.
 */
export interface Block {
  mode: PuzzleMode;
  size: number;
  startedAt: number;
  attempts: BlockAttempt[];
  /** Attempts before this index were already let go with "Keep going". */
  resumeAt: number;
  stage: 'solve' | 'breather' | 'summary';
  /** Why the breather. */
  reason?: string;
  current?: CurrentPuzzle;
  /** A run (lib/puzzle runState): survival style, it ends at three misses; else a set number (`size`). */
  run?: boolean;
  /** A run's misses to end it, as set when it began (Tactics settings). */
  strikes?: number;
  /** A run's puzzles still to come: the ids of its Lichess Puzzle Streak, in order. */
  streak?: string[];
  /** Your game mistakes kept to one game's (or one of them): see inScope. */
  scope?: string;
  /** One idea's puzzles (a session's end: "Solve 10 forks"), instead of the theme picked in the settings. */
  angle?: string;
  /** Your game mistakes as the first step of Win back (services/winbackSession): its end leads on to the session's next step. */
  then?: 'winback';
  /**
   * End early, asked for: the block ends once the puzzle on the board is done (solved, or its solution shown: a
   * miss, back to solve again), never in the middle of it. Kept with the block, so a reload doesn't lose it.
   */
  endAfter?: boolean;
  /** Lichess's next puzzles for the angle they were asked for, by level. */
  queues?: { angle: string; byLevel: Partial<Record<PuzzleDifficulty, LichessPuzzle[]>> };
  /** And its next ones of the theme the block leans to. */
  leaning?: { theme: string; queue: LichessPuzzle[] };
  touchedAt?: number;
}

/** A block (not a run) left this long ago isn't picked up again when the app opens. */
const BLOCK_STALE_MS = 18 * 60 * 60 * 1000;

/**
 * The block, kept on the device (not just for the tab: leave in the middle of a run and it's there next
 * time you open the app). A run waits until it ends; a set block, until the next day.
 */
function loadBlock(): Block | null {
  let b: Block | null = null;
  try {
    const v = localStorage.getItem(BLOCK_KEY);
    b = v ? (JSON.parse(v) as Block) : null;
  } catch {
    b = null;
  }
  // (Kept for the tab only before: picked up from there once.)
  b ??= load<Block>(BLOCK_KEY);
  if (b && !b.run && Date.now() - (b.touchedAt ?? b.startedAt) > BLOCK_STALE_MS) b = null;
  return b;
}
function saveBlock(b: Block | null) {
  try {
    if (b) localStorage.setItem(BLOCK_KEY, JSON.stringify(b));
    else localStorage.removeItem(BLOCK_KEY);
    sessionStorage.removeItem(BLOCK_KEY);
  } catch {
    /* storage unavailable (or full): kept in memory for now */
  }
}

let currentBlock: Block | null = loadBlock();

export function getBlock(): Block | null {
  return currentBlock;
}
/** `quiet`: while a page renders (nothing else is showing it then). */
export function setBlock(b: Block | null, quiet = false) {
  currentBlock = b && { ...b, touchedAt: Date.now() };
  saveBlock(currentBlock);
  if (quiet) version++;
  else changed();
}
/**
 * Kept quietly (nothing on screen depends on it): the puzzle on the board, Lichess's next ones. In
 * place, so the block on screen stays the same object and nothing renders again for it.
 */
export function keepBlockState(part: Pick<Block, 'current'> | Pick<Block, 'queues'> | Pick<Block, 'leaning'> | Pick<Block, 'streak'>) {
  if (!currentBlock) return;
  Object.assign(currentBlock, part, { touchedAt: Date.now() });
  saveBlock(currentBlock);
}
export function useBlock(): Block | null {
  return useSyncExternalStore(subscribe, () => currentBlock);
}
/** A block is under way (not at its summary): your rating stays out of sight until it ends. */
export function blockActive(b: Block | null): boolean {
  return !!b && b.stage !== 'summary';
}
/** A block with something done or on the board, not yet at its end. */
export function blockInProgress(b: Block | null = currentBlock): Block | undefined {
  return b && blockActive(b) && (b.attempts.length > 0 || !!b.current) && (b.run || b.attempts.length < b.size) ? b : undefined;
}
/** Over: at its summary, or every puzzle done (a run has no number: its misses end it). */
export const blockOver = (b: Block) => b.stage === 'summary' || (!b.run && b.attempts.length >= b.size);

/* ------------------------------------------------------------- endgame drills */

/** The endgame drill you're playing: the position (a variant's, or the drill's) and your moves on it. */
export interface DrillSnapshot {
  /** The drill's id (data/endgames, or `g:<game>`). */
  id: string;
  /** The drill's title (for Home's "Resume"). */
  title: string;
  /** The position played, and its title and hint when it's another setup of a classic. */
  fen: string;
  variant?: { title: string; hint?: string };
  /** From the position: your moves and their replies (UCI), a slip of yours included. */
  moves: string[];
  /** Just slipped: what would have kept it. */
  slipped?: TbMove[];
  over?: boolean;
  gaveUp?: boolean;
  feedback: { kind: 'info' | 'good' | 'bad' | 'done'; text: string };
  slips: number;
  /** Help had (it isn't clean), and whether it's been said. */
  help: boolean;
  helped: boolean;
  hint: boolean;
  arrow?: string;
  /** Left before saying the result it asks for first: it's asked again on the way back. */
  unasked?: boolean;
  touchedAt: number;
}

let currentDrill: DrillSnapshot | null = load<DrillSnapshot>(DRILL_KEY);

export function getDrill(id?: string): DrillSnapshot | undefined {
  return currentDrill && (id === undefined || currentDrill.id === id) ? currentDrill : undefined;
}
export function keepDrill(d: Omit<DrillSnapshot, 'touchedAt'> | null) {
  const was = !!currentDrill && !currentDrill.over;
  currentDrill = d && { ...d, touchedAt: Date.now() };
  save(DRILL_KEY, currentDrill);
  // (Only a change to whether one is under way matters to a page showing "Resume".)
  if (was !== (!!currentDrill && !currentDrill.over)) changed();
}

/* ------------------------------------------------------------- resume */

export interface CurrentExercise {
  /** Opens it where you were. */
  href: string;
  /** E.g. "Today's puzzles: puzzle 3 of 10", "Endgame: Lucena position". */
  label: string;
  /** Puzzles left in the block, the one on the board included. */
  left?: number;
}

/** What you were in the middle of in the Exercises, the latest first: a puzzle block, or an endgame drill not yet done. */
export function currentExercise(): CurrentExercise | undefined {
  const b = blockInProgress();
  const d = currentDrill && !currentDrill.over ? currentDrill : undefined;
  const block: CurrentExercise | undefined = b && {
    href: blockHref(b),
    label: `${b.then === 'winback' && b.startedAt >= new Date().setHours(0, 0, 0, 0) ? 'Win back' : b.scope ? "A game's mistakes" : MODE_LABEL[b.mode]}: ${b.size === 1 ? 'one puzzle' : `puzzle ${Math.min(b.size, b.attempts.length + 1)} of ${b.size}`}`,
    left: b.size - b.attempts.length,
  };
  const drill: CurrentExercise | undefined = d && { href: endgameHref(d.id), label: `Endgame: ${d.unasked ? 'what’s the result?' : (d.variant?.title ?? d.title)}` };
  if (block && drill) return (b!.touchedAt ?? b!.startedAt) >= d!.touchedAt ? block : drill;
  return block ?? drill;
}

/** currentExercise(), kept up to date. */
export function useCurrentExercise(): CurrentExercise | undefined {
  const v = useSyncExternalStore(subscribe, () => version);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => currentExercise(), [v]);
}

/* ------------------------------------------------------------- due endgames */

/** Due to play again, or a slip from your games you haven't played yet. */
export function endgameDue(p: EndgameProgress, now: number): boolean {
  if (p.source === 'game') return !!p.fen && !!p.game && (!p.tries || isDue(p, now));
  // One you added: new ones are due at once.
  if (p.source === 'custom') return !!p.fen && (!p.tries || isDue(p, now));
  return isDue(p, now) && ENDGAME_DRILLS.some((d) => d.id === p.id);
}

/** An endgame from your games that's due: your games' third (Win back), not study's. */
export const gameEndgameDue = (p: EndgameProgress, now: number) => p.source === 'game' && endgameDue(p, now);
/** An endgame that's due for study: the classics and your own positions (not those from your games). */
export const studyEndgameDue = (p: EndgameProgress, now: number) => p.source !== 'game' && endgameDue(p, now);

export async function dueEndgameCount(now = Date.now()): Promise<number> {
  return (await db.endgames.toArray()).filter((p) => endgameDue(p, now)).length;
}

/** How many endgame drills are due (undefined while it's being counted), kept up to date. */
export function useDueEndgames(): number | undefined {
  const now = useNow(60_000);
  return useLiveQuery(() => dueEndgameCount(), [now]);
}
