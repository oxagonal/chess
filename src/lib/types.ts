import type { RematchWon } from './rematch';
import type { GameReview, LiveEval } from './review';
import type { MoveAnnotation, SavedLine } from './annotations';
import type { Color } from './chess';
import type { TimeClass } from './importers/common';
import type { MomentThought } from './threeWhys';

/**
 * A chapter: one color's move tree from the starting position, with its notes — e.g. "Italian" or
 * "Caro-Kann, Exchange". (Stored in the `repertoires` table, its name from before chapters existed;
 * a repertoire is now a `Collection` of chapters.) Moves (`RepMove.repId`) belong to a chapter.
 */
export interface Repertoire {
  id: string;
  name: string;
  color: Color;
  createdAt: number;
  updatedAt: number;
  /** Coverage target: study positions reached in at least 1 in N games. Unset → the app default. */
  oneInN?: number;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

/** An edge in a repertoire's position graph. */
export interface RepMove {
  /** `${repId}|${fromKey}|${san}` */
  id: string;
  repId: string;
  fromKey: string;
  toKey: string;
  san: string;
  uci: string;
  /** True if this move is played by the repertoire's side (i.e. it is something you must remember). */
  mine: boolean;
  comment?: string;
  /** Annotation symbols (!?, ±, N …), in the order sortGlyphs gives. */
  glyphs?: string[];
  /**
   * Kept in the chapter but not trained (an example of what not to play, or a line too deep to
   * review): it and whatever only it leads to are left out of training, coverage and game checks.
   */
  noTrain?: boolean;
  /**
   * A sharp line: prepare deeper from here. After this move the coverage goal is DEEPER times
   * stricter (1 in 800 becomes 1 in 8,000), for lines where not knowing a rare move loses at once.
   */
  deeper?: boolean;
  /**
   * How often you play this move here, where you have other moves too: a share of your games in the
   * position (0.1 = 1 in 10) — a surprise weapon, a setup you're phasing out. Unset, your moves there
   * split what's left evenly (see myShares). Coverage, Play from memory and the fill dialog go by it.
   */
  share?: number;
  /**
   * You play this move knowing the engine prefers another (for practical chances, a line you know
   * better, a gambit that scores at your level): the evaluation it gives up isn't pointed out.
   */
  onPurpose?: boolean;
  /**
   * The plan from the position after this move: what you're aiming for once the moves run out (pawn
   * breaks, where the pieces go, typical tactics). Written at a line's end, or where lines share it.
   */
  plan?: string;
  /** At a line's end: the plan further back on the line still applies here (no plan of its own needed). */
  planStill?: boolean;
  createdAt: number;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

export type Chapter = Repertoire;

/** A repertoire: a named set of chapters of one color — e.g. what you'll play at a tournament. */
export interface Collection {
  id: string;
  name: string;
  color: Color;
  chapterIds: string[];
  /** Coverage target (1 in N games) for this repertoire. Unset → the app default. */
  oneInN?: number;
  createdAt: number;
  updatedAt: number;
  modifiedAt?: number;
}

/**
 * Spaced-repetition state for one of *your* moves (mirrors ts-fsrs Card, dates as epoch ms). One
 * card per position and move (`cardIdOf`), shared by every chapter of that color that has the move:
 * knowing your move in a position is the same knowledge whichever chapter it's in.
 */
export interface ReviewCard {
  /** `${fromKey}|${san}` (see cardIdOf). */
  id: string;
  /** Your color in this position (= the side to move in fromKey). */
  color: Color;
  fromKey: string;
  san: string;
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  /** 0 New, 1 Learning, 2 Review, 3 Relearning (ts-fsrs State). */
  state: number;
  lastReview?: number;
  createdAt: number;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

export type ReviewSource = 'learn' | 'review' | 'game';

export interface ReviewLogEntry {
  id?: number;
  cardId: string;
  color: Color;
  /** ts-fsrs Rating: 1 Again, 2 Hard, 3 Good, 4 Easy */
  rating: number;
  state: number;
  reviewedAt: number;
  source: ReviewSource;
  gameId?: string;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

/** Where a game came from: downloaded from a site, or entered by hand after an over-the-board game. */
export type GameSource = 'lichess' | 'chesscom' | 'otb';

export interface StoredGame {
  id: string; // `${source}:${nativeId}`
  source: GameSource;
  account: string; // lowercase username the game was imported for
  url: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  userColor: Color;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  /** 1 win, 0.5 draw, 0 loss from the user's perspective. */
  userScore?: number;
  timeClass: string; // bullet | blitz | rapid | classical | daily | correspondence
  /** The clock, as "<seconds>+<increment>" ("180+2"): kept since the Games search reads it (older games: see lib/gameSearch clockOf). */
  timeControl?: string;
  rated: boolean;
  playedAt: number;
  eco?: string;
  opening?: string;
  sans: string[];
  /** Remaining clock in seconds after each ply, when available (for future game review). */
  clocks?: number[];
  termination?: string;
  /** Set once forgotten-prep penalties from this game were applied to review cards. */
  prepApplied?: boolean;
  /** You left your prep on purpose (trying another opening): a different opening, not forgotten prep. */
  prepOnPurpose?: boolean;
  /** Computer review (Stockfish eval of every position), once run. */
  review?: GameReview;
  /**
   * What the live engine (the Stockfish box) found in the game's positions as you went through it, by
   * position index — kept where it searched deeper than the computer review, or without one.
   */
  liveEvals?: Record<string, LiveEval>;
  /**
   * The engine's best line (first moves, standard UCI) in positions a review from before lines were
   * kept has a missed tactic in — looked up once, to tell a tactic from a positional move. By index.
   */
  bestLines?: Record<string, string[]>;
  /** Tournament / event name (over-the-board games). */
  event?: string;
  /** Your annotations (symbols, comments), by the move's index in `sans` (as a string key). */
  annotations?: Record<string, MoveAnnotation>;
  /** Lines you tried in the review (side lines off the game's moves), with their own annotations. */
  lines?: SavedLine[];
  /** A note on the game, written in the review before the app filled the takeaways in by itself (lib/takeaways). */
  takeaways?: string;
  /** What the game says to work on (Tactics, Endgames, Time management…). */
  workOn?: string[];
  /** When you marked the review done — a ✓ beside the game on the Games tab. */
  reviewedAt?: number;
  /** A lost game's rematch, won (lib/rematch). */
  rematch?: RematchWon;
  /** The 3×3 review: what you wrote at the game's moments, by the move's index. */
  thinking?: Record<string, MomentThought>;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

export interface MoveStat {
  san: string;
  uci: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
  /** When it was last played here (explorers built from your or a scouted player's games). */
  lastPlayed?: number;
  /** A scouted player's: how many of the games are from their other accounts. */
  alt?: number;
}

export interface PositionStats {
  /** Games that reached the position. */
  total: number;
  white: number;
  draws: number;
  black: number;
  moves: MoveStat[];
  opening?: { eco: string; name: string };
  /** When the position was last reached (explorers built from games). */
  lastPlayed?: number;
  /** A scouted player's: how many of the games are from their other accounts. */
  alt?: number;
  /** Masters: the best-known games through the position (fetched with them since plans). */
  topGames?: TopGame[];
  /** The Lichess database's most recent games here (the masters database has none). */
  recentGames?: TopGame[];
  /** Counted from our own sample of Lichess games (src/services/lichessIndex): the month, one game in `every`. */
  sample?: { month: string; every: number };
}

/** A game through a position the explorer sends as an example (its top games: the highest rated). */
export interface TopGame {
  id: string;
  white: { name: string; rating?: number };
  black: { name: string; rating?: number };
  winner?: 'white' | 'black';
  year?: number;
  /** "2024-05". */
  month?: string;
  /** The move played from this position (UCI). */
  uci?: string;
  /** Lichess games: bullet, blitz, rapid… */
  speed?: string;
}

export function moveGames(m: MoveStat): number {
  return m.white + m.draws + m.black;
}

export type ProbabilitySource = 'lichess' | 'masters' | 'mygames';

export interface CoverageGap {
  fromKey: string;
  san: string;
  uci: string;
  /** Probability (0..1) that a game reaches the position and the opponent plays this move. */
  prob: number;
  /** Share of games in the position where this move is played. */
  freq: number;
  games: number;
  path: string[];
  /**
   * Needs an answer only because the line goes deeper here: marked so ('deeper'), sharp, or its
   * chapter's own goal (1 in N of the chapter's games) goes deeper than the overall one ('chapter').
   */
  boost?: GapBoost;
}

export type GapBoost = 'deeper' | 'sharp' | 'chapter';

export interface CoverageNode {
  key: string;
  prob: number;
  path: string[];
  myTurn: boolean;
  /** As for gaps: needs a move only because the line goes deeper here. */
  boost?: GapBoost;
}

export interface CoverageResult {
  /** What it was computed for: a scope id ('white', 'black', a chapter or a repertoire; see db/scopes). */
  repId: string;
  computedAt: number;
  threshold: number; // 1/N
  source: ProbabilitySource;
  paramsLabel: string;
  /** Reach probability for every repertoire position whose probability was determined. */
  probs: Record<string, number>;
  gaps: CoverageGap[];
  /** Your-move positions reached ≥ threshold with no prepared move. */
  unfinished: CoverageNode[];
  /**
   * The likeliest holes rarer than the target (a few hundred at most), among the positions looked
   * up — so a chapter can show its real biggest gap even when it's beyond the target.
   */
  minorGaps?: CoverageGap[];
  minorUnfinished?: CoverageNode[];
  /** Positions where the database had no data. */
  noData: string[];
  queried: number;
  /**
   * For each repertoire position: of the games that reach it, the share that stays inside your
   * repertoire until positions rarer than the threshold (1 = fully covered). Missing on old results.
   */
  coverage?: Record<string, number>;
  /**
   * For each repertoire position (only where it isn't 0): of the games that reach it, the share that
   * leave your lines by an opponent move rarer than the threshold before they reach your target depth
   * (where some reply still needs an answer) — counted as covered above, but out of your prep even
   * once every gap is filled: the map's "rare sidelines". Missing on older results (an earlier `rare`
   * field also counted the games past your lines' end, so it isn't used).
   */
  sidelines?: Record<string, number>;
  /**
   * Positions prepared deeper than the goal (only where it isn't 1): the factor the goal is stricter
   * by there (see coverage DEEPER) — after a move marked "prepare deeper". Missing on older results.
   */
  boost?: Record<string, number>;
  /** The chapters' own goal it was run with (1 in N of each chapter's games; 0 = none). */
  chapterOneInN?: number;
  /** How much deeper sharp lines went (see coverage DEEPER). Missing: run with OLD_DEEPER. */
  deeper?: number;
  /** Version of the analysis that produced this result. */
  algo?: number;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

/**
 * A Lichess puzzle you did on the Puzzles tab — your history, and the time you spend on tactics (the
 * tactics third of the 1/3 rule). Synced between devices.
 */
export interface PuzzleAttempt {
  /** `${puzzleId}|${startedAt}`. */
  id: string;
  puzzleId: string;
  /** The puzzle's rating on Lichess, and its themes. */
  rating: number;
  themes: string[];
  /** What it was picked by: 'mix', a theme or an opening's key. */
  angle: string;
  /** Solved without a wrong move or showing the solution. */
  win: boolean;
  /** Solved by finding, on the spot, the answer to a reply of theirs you hadn't written (a soft pass). */
  soft?: boolean;
  /** Time spent on it while the app was on screen. */
  ms: number;
  /** It took longer than your time budget per puzzle. */
  overTime?: boolean;
  /** A missed puzzle solved again (a card): not sent to Lichess. */
  review?: boolean;
  /** The level of a run it came from (lib/puzzle runState): the easy ones go to Lichess unrated. */
  level?: string;
  /** One of a block's easy first puzzles (the warm-up, before runs). */
  warmUp?: boolean;
  /** The block it was done in (when that started), and whether that was a run: a session's end compares like with like. */
  sitting?: number;
  run?: boolean;
  /** Missed: why (your tap afterwards). */
  reason?: 'unseen' | 'defence' | 'calc' | 'short' | 'eval' | 'rushed';
  startedAt: number;
  /** Sent to Lichess, whether it counted toward your Lichess puzzle rating, and the change it made. */
  reported?: boolean;
  rated?: boolean;
  ratingDiff?: number;
  modifiedAt?: number;
}

/** The thirds of your training time (Noël Studer's 1/3 rule): tactics, your games, and study. */
export type Third = 'tactics' | 'games' | 'study';
/** The study third works on one of these at a time. */
export type StudyTopic = 'openings' | 'endgames' | 'positional' | 'other';

/** Time spent on your training: recorded as you use the app, or logged by hand (the Plan tab). */
export interface Activity {
  id: string;
  third: Third;
  /** For study: what it was (openings in the app's training and builder). */
  topic?: StudyTopic;
  /** Where: 'train', 'builder', 'review' (a game), 'puzzles', 'log' (by hand). */
  what: string;
  start: number;
  /** Active time: the app on screen and you using it (or the minutes you logged). */
  ms: number;
  /** Logged by hand: time spent away from the app (a book, a course, games over the board). */
  manual?: boolean;
  note?: string;
  /** The game reviewed. */
  refId?: string;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

/** A player in the over-the-board games database (gamesdb). */
export interface DbLink {
  id: number;
  name: string;
  games: number;
}

/** Someone you want to prepare against (Builder → Players). */
export interface Player {
  id: string;
  name: string;
  lichess?: string;
  chesscom?: string;
  /**
   * Their other accounts (a speedrun account, an old one): downloaded too, and shown in their own
   * color in the explorer.
   */
  alts?: Partial<Record<'lichess' | 'chesscom', string[]>>;
  /** Their games added by hand as PGN (tournament bulletins and the like). */
  pgn?: string;
  /** Names in the over-the-board games database that are this player (often several spellings). */
  dbLinks?: DbLink[];
  /**
   * Their online games to download: played since this date (YYYY-MM-DD), '' = all of them; unset =
   * a year back. (Over-the-board database games always come in full.)
   */
  since?: string;
  /** …in these time controls (unset = the ones you import for yourself). */
  timeClasses?: TimeClass[];
  /**
   * What's been downloaded of each online account on this device (it doesn't sync, as the games
   * don't), by `${site}:${username}` (lowercase): every game played from `from` to `to` in the time
   * controls `tc`. Downloads go newest first and save this as they go, so a stopped one carries on
   * further back next time. (Older rows have the main accounts under 'lichess' and 'chesscom', and
   * some have no `to`: everything since `from` up to the newest game downloaded.)
   */
  covered?: Partial<Record<string, { from: number; to?: number; tc: TimeClass[] }>>;
  /** A speedrun's account: its games show in the Videos pane, not in Players (false: you put it back in Players yourself). */
  speedrun?: boolean;
  createdAt: number;
  /** Set automatically on every write; the newer copy wins when devices sync. */
  modifiedAt?: number;
}

/**
 * A downloaded game of a scouted player, on this device only: each device downloads its own (they
 * used to sync, and 30,000 of one player's made phones crash). `userColor` is the scouted player's
 * color. `id` is `${playerId}|${gameId}`.
 */
export interface PlayerGame extends StoredGame {
  playerId: string;
  gameId: string;
}


/**
 * Your own plan for a pawn structure (Positional's notebook), in your words, and when to recall it:
 * one per structure (lib/structureKey) and color.
 */
export interface StructureNote {
  /** `${color}|${structure key}`. */
  id: string;
  color: 'white' | 'black';
  key: string;
  plan: string;
  /** A position with the structure, for its diagram (a position key). */
  fenKey?: string;
  createdAt: number;
  /** When to recall it next (epoch ms). */
  due: number;
  /** Days to the next recall after the last good one. */
  interval: number;
  lastReviewed?: number;
  /** Set on every write (for sync). */
  modifiedAt?: number;
}

/**
 * A position whose board corner you folded, to come back to: Home lists them, and unfolding the corner takes it
 * away (src/db/folds.ts, src/lib/folds.ts).
 */
export interface Fold {
  /** One per position of your lines (by color), or per position of a game: see foldId. */
  id: string;
  createdAt: number;
  /** The board as it was: the position's key, whose side is at the bottom, the last move. */
  fen: string;
  orientation: Color;
  lastMove?: string;
  /** The move it comes after ("12...Qh4"). */
  after: string;
  /** Folded in the builder: the moves that lead there, and the chapter it was open in (none: all of the color). */
  lines?: { color: Color; chapterId?: string; sans: string[] };
  /** Folded in a game: how far in, or in a line tried there (`ply` is where the line leaves the game). */
  game?: { id: string; ply: number; line?: { id: string; at: number }; opening?: string };
  /** Set on every write (for sync). */
  modifiedAt?: number;
}

/** Your own name for a position (an opening's nickname, e.g. "Naroditsky Variation"), by its position key. */
export interface OpeningNickname {
  id: string;
  name: string;
  /** Set on every write (for sync). */
  modifiedAt?: number;
}
