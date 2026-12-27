import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Collection, CoverageResult, Fold, Player, PlayerGame, PositionStats, PuzzleAttempt, Repertoire, RepMove, ReviewCard, ReviewLogEntry, StoredGame, Activity, OpeningNickname, StructureNote } from '../lib/types';
import { migrateCardRows } from '../lib/chapters';
import { markQuiet, trackChanges } from './changes';
import { ownGameIds } from '../lib/structurePractice';
import type { TacticCard } from '../lib/tacticCards';
import type { EndgameProgress } from '../lib/endgame';
import type { ModelGame } from '../lib/modelGames';
import type { BucketRow, PartMeta } from '../lib/positionIndex';
import type { VideoTagRow } from '../lib/videoTags';
import type { EndgameTry } from '../lib/endgameTries';
import type { Lesson, LessonWork } from '../lib/lessons';
import type { CheckLine, TestCard } from '../lib/positionTests';
import type { KeptSet } from '../lib/keptLines';

export interface ExplorerCacheRow {
  key: string;
  fetchedAt: number;
  data: PositionStats;
}

/** The engine's best lines in a position, kept for the coverage run's sharpness checks (a cache: not synced). */
export interface EngineCacheRow {
  key: string;
  fetchedAt: number;
  /** Each line's first move and evaluation (White's point of view). */
  lines: { uci: string; cp?: number; mate?: number }[];
  depth: number;
  /**
   * Where the cloud had fewer lines than `lines` needs: its best one's evaluation, for the Repertoire
   * tab (services/prepEvals); null: the cloud had nothing. Kept on this device only, like the rest.
   */
  top?: { cp?: number; mate?: number } | null;
}

export interface KvRow {
  key: string;
  value: unknown;
  /** Set on every write (for sync). */
  modifiedAt?: number;
}

/**
 * A scouted player's games counted into a position index (services/playerIndex), on this device
 * only, as their games are: never synced, never in backups. One kind per row: the index's state
 * (`${playerId}|s`), a part's games (`|m|`), their ids (`|i|`), or a part's positions in one
 * color and bucket (`|b|`).
 */
export interface PlayerIndexRow {
  id: string;
  format?: number;
  parts?: number;
  meta?: PartMeta;
  ids?: string[];
  row?: BucketRow;
}

/**
 * Stockfish's look at a position offered for Positional's tests (services/positionTests): its two best lines, the
 * depth its best move settled at, what passing would give away, and the verdict. A cache on this device: never
 * synced, never in backups (it's worked out again).
 */
export interface TestCheckRow {
  key: string;
  lines: CheckLine[];
  depth: number;
  stable?: number;
  passed?: { cp?: number; mate?: number };
  kind?: 'quiet' | 'threat';
  checkedAt: number;
}

/**
 * The Stockfish box's lines in a position (services/keptLines), so coming back to it shows them at the depth they
 * got to. A cache on this device: never synced, never in backups (Stockfish can work them out again), a few thousand
 * positions at most, the oldest dropped.
 */
export interface KeptLinesRow {
  key: string;
  /** When they were kept, or last looked at. */
  at: number;
  sets: KeptSet[];
}

/** This device's sync settings and bookkeeping. Never synced, never in backups. */
export interface SyncStateRow {
  key: string;
  value: unknown;
}

export type ChessDB = Dexie & {
  repertoires: EntityTable<Repertoire, 'id'>;
  moves: EntityTable<RepMove, 'id'>;
  cards: EntityTable<ReviewCard, 'id'>;
  reviewLog: EntityTable<ReviewLogEntry, 'id'>;
  games: EntityTable<StoredGame, 'id'>;
  explorerCache: EntityTable<ExplorerCacheRow, 'key'>;
  coverage: EntityTable<CoverageResult, 'repId'>;
  kv: EntityTable<KvRow, 'key'>;
  syncState: EntityTable<SyncStateRow, 'key'>;
  players: EntityTable<Player, 'id'>;
  playerGames: EntityTable<PlayerGame, 'id'>;
  collections: EntityTable<Collection, 'id'>;
  puzzleLog: EntityTable<PuzzleAttempt, 'id'>;
  engineCache: EntityTable<EngineCacheRow, 'key'>;
  activity: EntityTable<Activity, 'id'>;
  tacticCards: EntityTable<TacticCard, 'id'>;
  endgames: EntityTable<EndgameProgress, 'id'>;
  nicknames: EntityTable<OpeningNickname, 'id'>;
  modelGames: EntityTable<ModelGame, 'id'>;
  structureNotes: EntityTable<StructureNote, 'id'>;
  playerIndex: EntityTable<PlayerIndexRow, 'id'>;
  videoTags: EntityTable<VideoTagRow, 'id'>;
  endgameTries: EntityTable<EndgameTry, 'id'>;
  testCards: EntityTable<TestCard, 'id'>;
  testChecks: EntityTable<TestCheckRow, 'key'>;
  keptLines: EntityTable<KeptLinesRow, 'key'>;
  folds: EntityTable<Fold, 'id'>;
  lessons: EntityTable<Lesson, 'id'>;
  lessonWork: EntityTable<LessonWork, 'id'>;
};

export function openDb(name = 'chess-prep'): ChessDB {
  // (No cache of Dexie's own: it deep-copies every live query's rows for each one asking, which took longer than reading
  // them. What several places read is shared in src/db/live.ts, not copied.)
  const db = new Dexie(name, { cache: 'disabled' }) as ChessDB;
  db.version(1).stores({
    repertoires: 'id, color',
    moves: 'id, repId, [repId+fromKey], [repId+toKey]',
    cards: 'id, repId, due, state, [repId+state]',
    reviewLog: '++id, cardId, repId, reviewedAt',
    games: 'id, playedAt, source, account, userColor',
    explorerCache: 'key, fetchedAt',
    coverage: 'repId',
    kv: 'key',
  });
  db.version(2).stores({ syncState: 'key' });
  db.version(3).stores({ players: 'id, name', playerGames: 'id, playerId, [playerId+source]' });
  // Chapters: repertoires become chapters, and cards go from one per repertoire move to one per
  // position and move (shared by every chapter that has it). Coverage is now per color / repertoire,
  // so old per-repertoire runs are dropped; each color keeps the widest coverage target it had.
  db.version(4)
    .stores({
      moves: 'id, repId, fromKey, [repId+fromKey], [repId+toKey]',
      cards: 'id, color, due, state',
      reviewLog: '++id, cardId, color, reviewedAt',
      collections: 'id, color',
    })
    .upgrade(async (tx) => {
      const cards = await tx.table('cards').toArray();
      const logs = await tx.table('reviewLog').toArray();
      const next = migrateCardRows(cards, logs);
      await tx.table('cards').clear();
      await tx.table('cards').bulkPut(next.cards);
      await tx.table('reviewLog').clear();
      await tx.table('reviewLog').bulkPut(next.logs);
      await tx.table('coverage').clear();
      const reps = await tx.table('repertoires').toArray();
      const settings = await tx.table('kv').get('settings');
      const targets: Record<string, number> = {};
      for (const r of reps) if (r.oneInN) targets[r.color] = Math.max(targets[r.color] ?? 0, r.oneInN);
      if (Object.keys(targets).length) {
        const value = { ...(settings?.value ?? {}), scopeTargets: targets };
        await tx.table('kv').put({ ...settings, key: 'settings', value });
      }
    });
  // Puzzles you did (the Puzzles tab).
  db.version(5).stores({ puzzleLog: 'id, startedAt, puzzleId' });
  // The engine's lines in positions checked for sharpness (a cache, like explorerCache).
  db.version(6).stores({ engineCache: 'key, fetchedAt' });
  // Time spent on your training, by third (the Plan tab).
  db.version(7).stores({ activity: 'id, start, third, refId' });
  // Tactics you missed, to solve again cold, spaced (the Puzzles tab).
  db.version(8).stores({ tacticCards: 'id, due' });
  // Endgame practice: your progress with each drill, and the endgames from your games (the Endgames page).
  db.version(9).stores({ endgames: 'id, due' });
  // Your own names for openings, by position.
  db.version(10).stores({ nicknames: 'id' });
  // Model games: master games kept with a chapter, to play through guessing your side's moves.
  db.version(11).stores({ modelGames: 'id, chapterId' });
  // Your own plans for pawn structures, recalled spaced out (Positional's notebook).
  db.version(12).stores({ structureNotes: 'id, due' });
  // Scouted players' games counted position by position, so the explorer reads one position instead
  // of all their games (this device only, like the games: see services/playerIndex).
  db.version(13).stores({ playerIndex: 'id' });
  // Positions you tagged in YouTube videos as they played (the video finder): one row per video, synced.
  db.version(14).stores({ videoTags: 'id' });
  // Endgame tries kept, with your moves judged and your answers (lib/endgameTries).
  db.version(15).stores({ endgameTries: 'id, drillId, at' });
  // Games by when you marked them reviewed: Home's Today counts today's reviews without reading every game.
  db.version(16).stores({ games: 'id, playedAt, source, account, userColor, reviewedAt' });
  // Positional's tests: the positions you answered or added, missed ones coming back spaced (synced), and
  // Stockfish's look at the positions offered (a cache on this device).
  db.version(17).stores({ testCards: 'id, due', testChecks: 'key' });
  // Strong games played through (Positional, the library) were kept under an id made from their pawn structure,
  // one for every game with those pawns: each moves to its game's own (lib/structurePractice's ownGameIds), with
  // everything on it. Quietly: the row keeps its modifiedAt (moving it isn't an edit, and a device that upgrades
  // late mustn't win over a newer play-through synced from another); sync sees the old id gone and the new one.
  db.version(18)
    .stores({})
    .upgrade(async (tx) => {
      markQuiet(tx);
      const table = tx.table('modelGames');
      // (Worked out before anything is written: a row it can't make sense of leaves them all as they were, rather
      // than the upgrade failing, and the app with it.)
      let out: { rows: ModelGame[]; moved: Map<string, string> };
      try {
        out = ownGameIds((await table.toArray()) as ModelGame[]);
      } catch (e) {
        console.warn(e);
        return;
      }
      const { rows, moved } = out;
      if (!moved.size) return;
      const to = new Set(moved.values());
      await table.bulkDelete([...moved.keys()]);
      await table.bulkPut(rows.filter((r) => to.has(r.id)));
    });
  // The Stockfish box's lines, kept so coming back to a position shows them (a cache on this device).
  db.version(19).stores({ keptLines: 'key, at' });
  // Positions whose board corner you folded, to come back to (Home lists them; synced).
  db.version(20).stores({ folds: 'id' });
  // Watch and solve: the videos to solve along with (their positions by the second), and what you've done with each: apart,
  // so where you left off, saved often, doesn't send a video's positions again.
  db.version(21).stores({ lessons: 'id', lessonWork: 'id' });
  trackChanges(db);
  return db;
}

export const db: ChessDB = openDb();

/**
 * 1 if the table has a row, else 0, from one row: a count, even of limit(1), counts every row (all your games
 * took 20 ms). (One row, not one key: a live query of keys alone doesn't run again when a row is added.)
 */
export const anyRows = (table: Table) => table.limit(1).toArray().then((rows) => Math.min(1, rows.length));

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID().slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
}
