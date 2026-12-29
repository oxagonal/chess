/**
 * Lichess puzzles (the Puzzles tab): setting one up on a board and judging the moves you play.
 * A puzzle comes with the game it's from, up to and including the opponent's move that sets it up,
 * and its solution in UCI — your moves and the opponent's replies, alternating, yours first.
 * Pure: no DOM, no database (the Lichess calls are services/puzzles).
 */
import type { Chess } from 'chessops/chess';
import { playSan, playUci, startPos, type Color } from './chess';
import { tokenizeMoveText } from './pgn';

/** A puzzle as the Lichess API sends it (/api/puzzle/batch/{angle}, /api/puzzle/daily). */
export interface LichessPuzzle {
  game: { id: string; pgn: string; players?: { name?: string; color: Color; rating?: number; title?: string }[] };
  puzzle: { id: string; rating: number; plays?: number; solution: string[]; themes: string[]; initialPly: number };
}

export interface PuzzleStart {
  /** The position you solve from (after the opponent's move). */
  pos: Chess;
  /** The side you play. */
  color: Color;
  /** The opponent's move that set the puzzle up (UCI), to show as the last move. */
  lastMove?: string;
  /** The position before it, to show that move being played. */
  before: Chess;
}

/** The puzzle's start: its game replayed up to the opponent's last move. Undefined if the moves don't play. */
export function puzzleStart(p: LichessPuzzle): PuzzleStart | undefined {
  const sans = tokenizeMoveText(p.game.pgn).slice(0, p.puzzle.initialPly + 1);
  let pos = startPos();
  let before = pos;
  let lastMove: string | undefined;
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) return undefined;
    before = pos;
    pos = r.pos;
    lastMove = r.uci;
  }
  return { pos, color: pos.turn, lastMove, before };
}

export type Verdict = 'right' | 'wrong' | 'solved';

/**
 * Your move at `step` of the solution (an even index: yours): right, solved (the last one), or wrong.
 * As on Lichess, any move that mates is right too, even if the solution has another.
 */
export function judgeMove(pos: Chess, solution: readonly string[], step: number, uci: string): Verdict {
  const played = playUci(pos, uci);
  if (!played) return 'wrong';
  const expected = solution[step] ? playUci(pos, solution[step]) : undefined;
  const mates = played.pos.isCheckmate();
  if ((expected && played.uci === expected.uci) || mates) return mates || step + 1 >= solution.length ? 'solved' : 'right';
  return 'wrong';
}

/**
 * Lichess's key for puzzles from an opening, from its name: "Sicilian Defense: Najdorf Variation" →
 * Sicilian_Defense_Najdorf_Variation, "Queen's Gambit Accepted" → Queens_Gambit_Accepted.
 */
export function openingAngle(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/'/g, '')
    .replace(/[^A-Za-z0-9-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** The puzzle themes offered to pick from (Lichess's keys), with names. */
export const PUZZLE_THEMES: [string, string][] = [
  ['mix', 'Healthy mix'],
  ['opening', 'Opening'],
  ['middlegame', 'Middlegame'],
  ['endgame', 'Endgame'],
  ['short', 'Short (2 moves)'],
  ['long', 'Long (3+ moves)'],
  ['mateIn1', 'Mate in 1'],
  ['mateIn2', 'Mate in 2'],
  ['mateIn3', 'Mate in 3'],
  ['fork', 'Fork'],
  ['pin', 'Pin'],
  ['skewer', 'Skewer'],
  ['discoveredAttack', 'Discovered attack'],
  ['doubleCheck', 'Double check'],
  ['sacrifice', 'Sacrifice'],
  ['deflection', 'Deflection'],
  ['attraction', 'Attraction'],
  ['hangingPiece', 'Hanging piece'],
  ['trappedPiece', 'Trapped piece'],
  ['kingsideAttack', 'Kingside attack'],
  ['defensiveMove', 'Defensive move'],
  ['quietMove', 'Quiet move'],
  ['zugzwang', 'Zugzwang'],
  ['rookEndgame', 'Rook endgame'],
  ['pawnEndgame', 'Pawn endgame'],
];

export const PUZZLE_DIFFICULTIES = ['easiest', 'easier', 'normal', 'harder', 'hardest'] as const;
export type PuzzleDifficulty = (typeof PUZZLE_DIFFICULTIES)[number];

/**
 * A list of puzzles without the ones with these ids, each one once. By id, never by object: a list kept on the device
 * comes back as new objects after a reload, and the puzzle on the board as another one still.
 */
export function withoutPuzzles(list: LichessPuzzle[], ids: Iterable<string>): LichessPuzzle[] {
  const gone = new Set(ids);
  const left = list.filter((p) => !gone.has(p.puzzle.id) && !!gone.add(p.puzzle.id));
  return left.length === list.length ? list : left;
}

/** Solved within the time budget: below this share, the next block is a step easier (Studer: under 60%). */
export const IN_TIME_EASIER = 0.6;
/** Above this share, with time to spare, a step harder (around 70% is the sweet spot — Solon). */
export const IN_TIME_HARDER = 0.85;

export interface DifficultyAdvice {
  /** Solved (first time, or a soft pass) within the time budget. */
  inTime: number;
  rate: number;
  avgMs: number;
  /** -1: a step easier, 1: a step harder, 0: about right (or too few puzzles to say). */
  step: -1 | 0 | 1;
}

/** How a block went against your time budget, and whether the next should be easier or harder. */
export function difficultyAdvice(attempts: readonly { win: boolean; ms: number; overTime?: boolean }[], budgetMs: number): DifficultyAdvice {
  const n = attempts.length;
  const inTime = attempts.filter((a) => a.win && !a.overTime).length;
  const rate = n ? inTime / n : 0;
  const avgMs = n ? attempts.reduce((s, a) => s + a.ms, 0) / n : 0;
  const step = n < 3 ? 0 : rate < IN_TIME_EASIER ? -1 : rate > IN_TIME_HARDER && avgMs < budgetMs / 2 ? 1 : 0;
  return { inTime, rate, avgMs, step };
}

/** The difficulty a step easier (-1) or harder (1), if there is one. */
export function stepDifficulty(d: PuzzleDifficulty, step: -1 | 1): PuzzleDifficulty | undefined {
  return PUZZLE_DIFFICULTIES[PUZZLE_DIFFICULTIES.indexOf(d) + step];
}

/**
 * A run of new puzzles, survival style rather than a set number, like Lichess's Puzzle Streak and Chess.com's
 * Puzzle Rush: Lichess's streak of puzzles, from beginner level (about 1000) up, harder with every one; your
 * misses (three by default, one for a streak as on Lichess) end it, and nothing else: it goes on as long as you
 * keep solving (past Lichess's streak list, on with its hardest puzzles). There's no clock to
 * beat: the time per puzzle stays a quiet guide, so each one gets solved properly (Studer's objection to speed
 * puzzles is the try-and-error that time pressure brings, not the format). (`runState`'s level is from before:
 * runs climbed Lichess's relative difficulties.)
 */
export const RUN_STRIKES = 3;
/** Every this many clean solves in a row, a run gives back a miss (up to the number it began with). */
export const COMBO_LIFE = 5;

export interface RunCombo {
  /** Clean solves in a row now. */
  combo: number;
  /** The longest this run. */
  best: number;
  /** Misses given back by combos. */
  livesBack: number;
  /** Misses left before the run ends. */
  left: number;
  over: boolean;
  /** The last puzzle gave a miss back (its combo reached a multiple of COMBO_LIFE with one to give). */
  gaveLife: boolean;
  /** The last puzzle broke a combo of this many (0: it didn't). */
  broke: number;
}

/**
 * A run's combo: clean solves in a row, where clean means the whole line written and right the first time,
 * within your time per puzzle (a soft pass or a solve over time neither adds to it nor breaks it: only a miss
 * does). Every COMBO_LIFE in a row gives back a miss, if one has been lost: calm, careful solving keeps you in
 * the run, with no clock to beat. The run ends when its misses, less the ones given back, reach `strikes`.
 */
export function runCombo(attempts: readonly { win: boolean; soft?: boolean; overTime?: boolean }[], strikes = RUN_STRIKES): RunCombo {
  let combo = 0;
  let best = 0;
  let misses = 0;
  let livesBack = 0;
  let gaveLife = false;
  let broke = 0;
  for (const a of attempts) {
    gaveLife = false;
    broke = 0;
    if (!a.win) {
      misses++;
      broke = combo;
      combo = 0;
      continue;
    }
    if (a.soft || a.overTime) continue;
    combo++;
    best = Math.max(best, combo);
    if (combo % COMBO_LIFE === 0 && misses - livesBack > 0) {
      livesBack++;
      gaveLife = true;
    }
  }
  const left = Math.max(0, strikes - (misses - livesBack));
  return { combo, best, livesBack, left, over: left === 0, gaveLife, broke };
}

/** A puzzle's level by its rating, named (the run's badge, with or without the number). */
export function ratingBand(rating: number): string {
  return rating < 1200 ? 'Beginner' : rating < 1600 ? 'Intermediate' : rating < 2000 ? 'Advanced' : rating < 2400 ? 'Expert' : 'Master';
}
export const RUN_PER_LEVEL = 2;
/** The size a run's block is kept with: no limit in practice (a run ends on misses only). */
export const RUN_CAP = 100_000;
/** From this level up a puzzle counts toward your Lichess puzzle rating (the easy ones would only pad it). */
export const RUN_RATED_FROM = PUZZLE_DIFFICULTIES.indexOf('normal');

export interface RunState {
  /** The level the next puzzle comes from (an index into PUZZLE_DIFFICULTIES). */
  level: number;
  strikes: number;
  /** The highest level reached. */
  top: number;
  over: boolean;
}

/**
 * Where a run stands after these attempts. A card (a puzzle you missed before, solved again) doesn't move
 * the level, but missing it is a strike like any other.
 */
export function runState(attempts: readonly { win: boolean; card?: unknown }[], strikesToEnd = RUN_STRIKES): RunState {
  let level = 0;
  let inRow = 0;
  let strikes = 0;
  let top = 0;
  for (const a of attempts) {
    if (!a.win) strikes++;
    if (a.card) continue;
    if (!a.win) {
      level = 0;
      inRow = 0;
    } else if (++inRow >= RUN_PER_LEVEL && level < PUZZLE_DIFFICULTIES.length - 1) {
      level++;
      inRow = 0;
    }
    top = Math.max(top, level);
  }
  return { level, strikes, top, over: strikes >= strikesToEnd };
}
