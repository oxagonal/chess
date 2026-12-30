import { db } from './db';
import { keepFor, sharedRead } from './live';
import { FIELD_TIMES, patchSettings } from '../lib/settingsMerge';
import { DEFAULT_STOP_RULE, type StopRule } from '../lib/stopRule';
import { DEEPER } from '../lib/coverage';
import { focusAt, withPicked, type StudyTurns } from '../lib/studyTurns';
import type { Wish } from '../lib/slipPattern';
import type { ProbabilitySource, StudyTopic, Third } from '../lib/types';
import type { RatingPool } from '../lib/ratings';
import type { TimeClass } from '../lib/importers/common';
import type { GameRange } from '../lib/gameRange';
import type { Repertoire } from '../lib/types';
import type { MemoryFit } from '../lib/fsrsFit';
import { srsOf, type SrsSettings } from '../lib/srs';

/** Columns the explorer table can show (chosen with its ⚙ button). */
export type ExplorerColumn = 'games' | 'share' | 'reach' | 'result' | 'learn' | 'eval' | 'last' | 'prepared';
/** Columns added since you may have chosen yours: shown once, until you choose again (see getSettings). */
const NEW_COLUMNS: { since: number; ids: ExplorerColumn[] }[] = [{ since: 2, ids: ['learn'] }];
/** Columns no longer offered (Score: the Result bar says the same), dropped from what you chose. */
const RETIRED_COLUMNS = ['score'];
export const EXPLORER_COLUMNS_VERSION = 2;

export interface AppSettings {
  lichessUsername: string;
  chesscomUsername: string;
  /** Your name as written in over-the-board PGNs (tells which side you played). */
  otbName: string;
  /**
   * Lichess token from "Connect Lichess" (or a pasted personal token). Required by the Lichess
   * opening explorer; also speeds up game downloads.
   */
  lichessToken: string;
  /** Username of the connected Lichess account ('' when not connected or unknown). */
  lichessAccount: string;
  /** Permissions the Lichess token was granted (space-separated, e.g. "study:read"); '' for none. */
  lichessScopes: string;
  /** ISO date (YYYY-MM-DD): only import games played after this. */
  importSince: string;
  importTimeClasses: TimeClass[];

  rating: number;
  ratingPool: RatingPool;
  bandsMode: 'auto' | 'manual';
  manualBands: number[];
  /** Lichess explorer speeds used for probabilities. */
  speeds: string[];
  probabilitySource: ProbabilitySource;
  /**
   * Default coverage target (1 in N games) for repertoires that haven't set their own. Each
   * repertoire's target is set on the Coverage page — use repTarget() rather than reading this.
   */
  oneInN: number;
  /** Coverage targets of "all White" / "all Black" ('white' / 'black' → N), set on the Coverage page. */
  scopeTargets: Record<string, number>;

  newPerDay: number;
  /** Openings to fix a day (services/fixToday): the likeliest positions without an answer, first in Today's Study. 0: none. */
  fixesPerDay: number;
  /** Game reviews a day: the Today list ticks game review off after this many (a backlog doesn't keep it open). */
  gameReviewsPerDay: number;
  /** Analyze your recent games in the background (services/backgroundReview), to pick the ones worth reviewing. */
  autoAnalyze: boolean;
  /** Game review: at each mistake you haven't looked at yet, one try at a better move before its questions. */
  findBetterFirst: boolean;
  /** Endgame drills you know (2 clean in a row) are played against a clock (lib/endgame clockFor). */
  endgameClock: boolean;
  /** How Stockfish plays in practical endgames (more than 7 pieces): about this rating, or its best (BEST_DEFENSE). */
  endgameElo: number;
  requestRetention: number;
  /** The target for moves whose position comes up in fewer than 1 in 100 games (lib/rareMoves); from `requestRetention` up: the same for all. */
  rareRetention: number;
  maxIntervalDays: number;
  /** Space opening reviews by how fast you forget, fitted to your own answers (lib/fsrsFit), when that predicts them better. */
  fitMemory: boolean;
  /** The latest fit (services/fsrsFit): what it found, and your numbers when they're better than the standard ones. */
  srsFit?: MemoryFit;
  /**
   * Only learn new moves in positions reached at least once in N games (the coverage goal; needs a
   * coverage run), or that came up in your games. Moves you've learned keep coming up in reviews;
   * review lines stop before a rarer position whose move you haven't learned.
   */
  trainOnlyLikely: boolean;
  /** A prep move you play right in a game counts as its review (lib/gameCredit). */
  gamesAsReviews: boolean;
  autoPlayDelayMs: number;
  /** Trainer: go straight to the next line instead of waiting for Continue (still waits after a miss). */
  trainAutoNext: boolean;
  /**
   * Trainer "Skip repeats": moves you've already played in this session are played for you, the
   * move order with the most new positions is chosen, and lines carry on into what you haven't played.
   * (Kept for settings saved before trainMoves; trainMoves is what the trainer reads.)
   */
  trainSkipRepeats: boolean;
  /**
   * Which of your moves a review asks: 'all' (every one, from move 1, to the end of the branch),
   * 'skip' (Skip repeats, above) or 'due' (only the due ones: the rest of the line is played for you,
   * quickly, and it stops after the last due move: to get through a pile).
   */
  trainMoves: 'all' | 'skip' | 'due';
  /**
   * Trainer: at the end of a session (learn, review or drill) the positions you missed come back (random order); with
   * this on, again and again until you get every one of them right in a row.
   */
  trainRepeatUntilRight: boolean;
  /**
   * Trainer's answer timer, in seconds (0 = off): in reviews and drills a correct answer within it is
   * Good and slower Hard; Easy only when quick on a move in regular reviews you didn't miss last time
   * (see lib/srs gradeForAnswer and easyAllowed).
   */
  trainAnswerSeconds: number;
  /** Puzzles: count them toward your Lichess puzzle rating (needs Lichess connected with puzzle permissions). */
  puzzleRated: boolean;
  /** Puzzles: what they're picked by ('mix', a theme or an opening's key) and how hard, around your rating. */
  puzzleAngle: string;
  puzzleDifficulty: 'easiest' | 'easier' | 'normal' | 'harder' | 'hardest';
  /** Puzzles: write the whole solution first (with the opponent's other replies) before it's checked. */
  puzzleWrite: boolean;
  /** Lichess's puzzles, once solved: also ask the replies Lichess leaves out (lib/puzzleExtend). */
  puzzleExtra: boolean;
  /** A few of a block's new puzzles are the kind you slip on in your games (lib/slipPattern leanOf). */
  puzzleLean: boolean;
  /** A few puzzles asked for by a mistake you'd made before, at a moment of a review (lib/slipPattern Wish). */
  puzzleWishes?: Wish[];
  /** The last month you looked at ("2026-12", lib/month): the Plan tab offers each one until then. */
  monthSeen?: string;
  /** Puzzles written first and checked, counted up to WRITE_HOW_TO_UNTIL: after that the how-to stays behind ⓘ. */
  writeLinesDone?: number;
  /** Touch screens: draw arrows and circles with two fingers (one held on the board, the other drawing). */
  twoFingerDraw: boolean;
  /** Pieces glide to their squares on the board; off, they jump straight there. */
  boardAnimation: boolean;
  /**
   * Higher contrast: lighter text and surfaces further apart (styles.css's second token block, from
   * scripts/gen-tokens.mjs at a higher contrast; lib/contrast.ts sets it on the page). Synced, like the rest.
   */
  highContrast: boolean;
  /** A move pointed at in a note or a line: its position on a small board by it, instead of the page's own, darkened. */
  smallPreview: boolean;
  /** Puzzles: how many in a block, decided before you start (then a breather and your misses). */
  puzzleBlock: number;
  /** New puzzles as a run (survival style: from easy up, ending at `runStrikes` misses), else as a block. */
  puzzleRun: boolean;
  /** How many misses end a run. */
  runStrikes: number;
  /** Puzzles, writing the solution: show your line as numbered arrows on the still board. */
  puzzleArrows: boolean;
  /** Puzzles: minutes per puzzle you aim for (a soft budget — the difficulty follows from it). */
  puzzleBudgetMin: number;
  /** Training: at a line's end, recall its plan before it's shown (and wait for Continue). */
  trainRecallPlans: boolean;
  /** Phones: the main buttons of a bottom row on the right, for your right thumb. */
  thumbRight: boolean;
  /**
   * How the buttons around a phone's board are laid out, on every board (components/BoardButtons): `compact`, the
   * move strip with small buttons at its end and no bar at the bottom; `bar`, big ⏮ ◀ ▶ ⏭ and ⋯ in a bar along the
   * bottom with the main buttons named above it; `named`, one bar of icons with their names. On an iPad it also
   * picks the strip (compact) or the arrows under a studio's board. Synced, like the thumb.
   */
  boardLayout: 'compact' | 'bar' | 'named';
  /** A layout was picked (asked on the first board until it is: BoardLayoutAsk). */
  boardLayoutPicked: boolean;
  /**
   * What's left of today in the tab bar: `home`, one number on Home (all of it, together); `tabs`, each part's on
   * its tab (Study, Tactics, Games); `none`.
   */
  tabBadges: 'home' | 'tabs' | 'none';
  /** Moves written with piece icons (figurines, like Chess.com's) instead of letters: Nf3 as ♘f3. */
  moveIcons: boolean;
  /**
   * Hide ratings: yours, your opponents' and puzzles' (and their gains and losses), as Noël Studer advises
   * (judge your progress by your play, not a number). The explorer's rating bands and Stockfish's strength stay.
   */
  hideRatings: boolean;
  /** Home's Getting started guide hidden (Settings → Data shows it again). */
  hideGettingStarted: boolean;
  /** Show Stockfish evaluations next to each move in the builder. */
  engineEnabled: boolean;
  engineDepth: number;
  /** How many best lines the Stockfish box shows (1–5). */
  engineLines: number;
  /** The same three on phones, set apart (fewer lines fit above a phone's board). */
  phoneEngineEnabled: boolean;
  phoneEngineDepth: number;
  phoneEngineLines: number;
  /** What people play (Maia) shown with Stockfish's lines; phones apart, like the rest of the box. */
  engineMaia: boolean;
  phoneEngineMaia: boolean;
  /** Whose moves Maia guesses: a Lichess rating, or 0 for yours (`rating` above). */
  maiaRating: number;
  /** Who plays the other side when you play a position out: Maia at a Lichess rating, 0 for yours, or Stockfish. */
  playOutWith: number | 'stockfish';
  /** Builder moves panel: a scoresheet with side lines, or inline notation (one block of text) — like a Lichess study. */
  builderNav: 'scoresheet' | 'inline';
  /** Builder: mark the line's inaccuracies, mistakes and blunders (?!, ?, ??) from Lichess's cloud analysis. */
  builderJudge: boolean;
  /** Builder: your moves in a line added from a note are trained (as last chosen there). */
  noteLineTrain: boolean;
  /** The explorer's OTB tab: which rating bands, years and time controls count (empty: all). */
  otbFilter: { ratings: number[]; years: number[]; times: ('classical' | 'rapid' | 'blitz')[] };
  /** Which of your games count everywhere (Games, Insights, Home, "My games" explorer, coverage from your opponents). */
  gameRange: GameRange;
  /**
   * Which of your games count as opponent statistics (coverage from your own opponents, the "My
   * games" explorer tab). Longer than gameRange by default: probabilities need lots of games.
   */
  opponentRange: GameRange;
  /** Explorer table: which columns are shown (synced with your other settings). */
  explorerColumns: ExplorerColumn[];
  /** Which explorer columns there were when you last chose yours (newer ones are shown until you choose again). */
  explorerColumnsVersion?: number;
  /**
   * Each chapter also covers the positions reached in at least 1 in this many of its own games (the
   * games reaching its opening), where that goes deeper than the overall goal; 0 = off. 1 in 20 by
   * default (1 in 100 meant about 100 lines a chapter).
   */
  chapterOneInN: number;
  /**
   * Sharp lines (found by the engine, or a move you marked "prepare deeper"): how many times rarer
   * than the goal a position there can be and still need an answer (1 = no deeper). 3 by default.
   */
  deeperFactor: number;
  /** Plan: chess training a week, in minutes (split into thirds: tactics, your games, study). */
  weeklyMinutes: number;
  /** Plan: the days you train (Monday 0 … Sunday 6); unset, every day. Your weekly time is split over them. */
  trainDays?: number[];
  /** Plan: what the study third works on now — one thing at a time. (With turns on, the topic whose turn it is: see getSettings.) */
  studyFocus: StudyTopic;
  /** Plan: openings, endgames and positional take turns as the study focus (lib/studyTurns); unset, it stays what you picked. */
  studyTurns?: StudyTurns;
  /** Plan: your week's training slots. */
  planSlots: PlanSlot[];
  /** Plan: the speeds whose games count as training games (time spent playing). */
  trainingSpeeds: string[];
  /**
   * When to stop a playing session (games, losses in a row, points down, a loss on time): Tabiya's
   * tilt flag, and the phone check that runs when you open the Chess.com app.
   */
  stopRule: StopRule;
  /**
   * The secret gist the phone check read your stop rule from, when sync went through a GitHub gist: set, the
   * account's copy is made by itself, and the phone check's page says its link is new.
   */
  stopGist?: string;
  /** The key of your stop rule's copy in your account (signed in with Lichess): the phone check's link carries it. */
  stopKey?: string;
  /**
   * "Notify me when to stop" has been turned on on a phone of yours. Notifications belong to one install, so on another
   * (a new phone, Tabiya put on the Home Screen again) they're off, and Home says so.
   */
  stopNotify?: boolean;
  /** The key of your chess time's copy in your account, while it's shared with a planner (services/timeShare); '' once stopped. */
  timeKey?: string;
  /** Your phone's key at Bark: with a stop, a message goes there too, for an automation that locks Chess.com. */
  stopLock?: string;
}

/** A slot in your weekly plan: a day, a time, a third and the exact task (Studer: plan it beforehand). */
export interface PlanSlot {
  id: string;
  /** 0 = Monday … 6 = Sunday. */
  day: number;
  /** "18:30". */
  time: string;
  minutes: number;
  third: Third;
  task: string;
}

function yearAgo(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toISOString().slice(0, 10);
}

export const DEFAULT_SETTINGS: AppSettings = {
  lichessUsername: '',
  chesscomUsername: '',
  otbName: '',
  lichessToken: '',
  lichessAccount: '',
  lichessScopes: '',
  importSince: yearAgo(),
  importTimeClasses: ['blitz', 'rapid', 'classical', 'correspondence'],
  rating: 1500,
  ratingPool: 'lichess',
  bandsMode: 'auto',
  manualBands: [1400, 1600],
  speeds: ['blitz', 'rapid', 'classical'],
  probabilitySource: 'lichess',
  oneInN: 200,
  scopeTargets: {},
  newPerDay: 15,
  fixesPerDay: 3,
  gameReviewsPerDay: 3,
  autoAnalyze: true,
  findBetterFirst: true,
  endgameClock: true,
  // The most testing defense: Stockfish's best move every time.
  endgameElo: 3200,
  requestRetention: 0.9,
  rareRetention: 0.8,
  maxIntervalDays: 365,
  fitMemory: true,
  // On by default: learn what comes up, and keep the rest as reference (Solon, Studer, Toth).
  trainOnlyLikely: true,
  gamesAsReviews: true,
  autoPlayDelayMs: 350,
  // On by default: a review of 13 due moves took about a quarter fewer taps (no Continue after a clean
  // line, no replaying moves you've just played). Settings only store what you changed, so this
  // reaches everyone who never set them.
  trainAutoNext: true,
  trainSkipRepeats: true,
  // Due only: what spaced repetition asks for, the rest of the line playing itself up to it (the review's own
  // switch, Play the whole line myself, is Skip repeats).
  trainMoves: 'due',
  trainRepeatUntilRight: false,
  trainAnswerSeconds: 10,
  puzzleRated: true,
  puzzleAngle: 'mix',
  puzzleDifficulty: 'normal',
  puzzleWrite: true,
  puzzleExtra: false,
  puzzleLean: true,
  twoFingerDraw: true,
  boardAnimation: true,
  highContrast: false,
  smallPreview: false,
  puzzleBlock: 10,
  puzzleRun: true,
  runStrikes: 3,
  puzzleArrows: true,
  puzzleBudgetMin: 5,
  trainRecallPlans: true,
  thumbRight: false,
  boardLayout: 'compact',
  boardLayoutPicked: false,
  tabBadges: 'home',
  moveIcons: false,
  hideRatings: true,
  hideGettingStarted: false,
  engineEnabled: true,
  engineDepth: 18,
  engineLines: 3,
  phoneEngineEnabled: true,
  phoneEngineDepth: 18,
  phoneEngineLines: 2,
  engineMaia: false,
  phoneEngineMaia: false,
  maiaRating: 0,
  playOutWith: 0,
  builderNav: 'scoresheet',
  builderJudge: true,
  noteLineTrain: true,
  otbFilter: { ratings: [], years: [], times: [] },
  gameRange: '1m',
  opponentRange: '1y',
  explorerColumns: ['games', 'share', 'reach', 'result', 'learn', 'last'],
  chapterOneInN: 20,
  deeperFactor: DEEPER,
  weeklyMinutes: 420,
  studyFocus: 'openings',
  planSlots: [],
  stopRule: DEFAULT_STOP_RULE,
  trainingSpeeds: ['blitz', 'rapid', 'classical'],
};

const KEY = 'settings';

/** Range of the "study positions seen in at least 1 in N games" slider. */
export const ONE_IN_N_MIN = 100;
export const ONE_IN_N_MAX = 1000;

/** Named depths, matching the scale Chessbook uses. */
export const ONE_IN_N_PRESETS: { n: number; label: string }[] = [
  { n: 150, label: 'Standard' },
  { n: 200, label: 'Advanced' },
  { n: 300, label: 'Tournament ready' },
  { n: 800, label: 'Overkill' },
];

const clampN = (n: number) => Math.min(ONE_IN_N_MAX, Math.max(ONE_IN_N_MIN, Math.round(n)));

/** A repertoire's coverage target N ("positions reached in at least 1 in N games"). */
export function repTarget(rep: Pick<Repertoire, 'oneInN'> | undefined, s: Pick<AppSettings, 'oneInN'>): number {
  return clampN(rep?.oneInN ?? s.oneInN);
}

export async function getSettings(): Promise<AppSettings> {
  const row = await db.kv.get(KEY);
  const stored = (row?.value as Partial<AppSettings>) ?? {};
  const s = { ...DEFAULT_SETTINGS, ...stored };
  // Saved before there were three choices: Skip repeats on or off.
  if (!stored.trainMoves && stored.trainSkipRepeats !== undefined) s.trainMoves = stored.trainSkipRepeats ? 'skip' : 'all';
  // Columns added since you chose yours: shown (you can untick them).
  if (stored.explorerColumns) {
    const add = NEW_COLUMNS.filter((c) => (stored.explorerColumnsVersion ?? 1) < c.since).flatMap((c) => c.ids);
    if (add.length) s.explorerColumns = [...new Set([...stored.explorerColumns, ...add])];
    s.explorerColumns = s.explorerColumns.filter((c) => !RETIRED_COLUMNS.includes(c));
  }
  // 1 in 200 is the shallowest depth on offer.
  s.oneInN = Math.min(ONE_IN_N_MAX, Math.max(ONE_IN_N_MIN, s.oneInN));
  s.studyFocus = focusAt(s, Date.now());
  return s;
}

/** Stores only what you changed, so improved defaults still reach settings you never touched. */
export async function updateSettings(patch: Partial<AppSettings>): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const row = await db.kv.get(KEY);
    const now = Date.now();
    // With when each setting changed: devices merge settings one by one (src/lib/settingsMerge.ts).
    await db.kv.put({ key: KEY, value: patchSettings(row?.value as Record<string, unknown> | undefined, row?.modifiedAt, withPicked(patch, row?.value as Partial<AppSettings> | undefined, now), now) });
  });
}

/** When a setting was last changed, on any device; 0 for one never set. */
export async function settingChangedAt(k: keyof AppSettings): Promise<number> {
  const row = await db.kv.get(KEY);
  const value = row?.value as Record<string, unknown> | undefined;
  if (!value || !(k in value)) return 0;
  const times = value[FIELD_TIMES] as Record<string, number> | undefined;
  return times?.[k] ?? times?.['*'] ?? row?.modifiedAt ?? 0;
}

/** The YouTube API key saved by versions that searched YouTube themselves goes from this device: nothing uses it now. */
export async function forgetYouTubeKey(): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const row = await db.kv.get(KEY);
    if (!row || !('youtubeApiKey' in ((row.value as object | undefined) ?? {}))) return;
    const { youtubeApiKey: _gone, ...value } = row.value as Record<string, unknown>;
    await db.kv.put({ key: KEY, value });
  });
}

/** Live settings. `loaded` is false until the first read completes. */
/** Ratings hidden (Settings → Hide ratings): yours, your opponents' and puzzles'. */
export function useHideRatings(): boolean {
  return useSettings().hideRatings;
}

/** The settings, read once for everything on screen (db/live). */
const liveSettings = sharedRead(getSettings);
const NOT_LOADED = { ...DEFAULT_SETTINGS, loaded: false };
const loadedSettings = keepFor((s: AppSettings, studyFocus: StudyTopic) => ({ ...s, studyFocus, loaded: true }));

export function useSettings(): AppSettings & { loaded: boolean } {
  const s = liveSettings.use();
  // The same object until the settings change: what's worked out from them (a scope, its union graph)
  // isn't worked out again on every render. (Or a turn of Study's ends with the app left open.)
  return s ? loadedSettings(s, focusAt(s, Date.now())) : NOT_LOADED;
}

let lastSrs: SrsSettings | undefined;
/** How your opening reviews are spaced: the same object until that changes (any other setting written gives new arrays). */
export function useSrs(): SrsSettings {
  const srs = srsOf(useSettings());
  if (!lastSrs || JSON.stringify(lastSrs) !== JSON.stringify(srs)) lastSrs = srs;
  return lastSrs;
}
