/**
 * Merging two copies of the database (this device and the synced copy), record by record.
 *
 * Every row carries `modifiedAt` (stamped on each local write, see db/changes.ts); when both sides
 * changed the same row, the newer one wins. Deletions are kept as tombstones (key → time deleted)
 * so a row deleted on one device is deleted everywhere instead of being copied back. A device
 * notices its own deletions by comparing what it has now with the keys it had after its last sync.
 *
 * Pure: no DOM, no database. The sync service reads both sides, calls `mergeSync`, then writes the
 * result to the device and to the synced copy.
 */
import { RepGraph } from './graph';
import type { Color } from './chess';
import type { RepMove } from './types';
import { mergeSettings } from './settingsMerge';
import { cardIdOf, migrateCardRows } from './chapters';
import { isStructureChapter, ownGameIds } from './structurePractice';

/**
 * Not scouted players' games (playerGames): tens of thousands of them (one player had 30,000) made
 * every sync read them all, and phones crashed. Each device downloads its own from Lichess and
 * Chess.com; what it has downloaded (Player.covered) stays on the device too (services/cloudSync).
 */
export const SYNC_TABLES = ['repertoires', 'moves', 'cards', 'reviewLog', 'games', 'coverage', 'kv', 'players', 'collections', 'puzzleLog', 'activity', 'tacticCards', 'endgames', 'nicknames', 'modelGames', 'structureNotes', 'videoTags', 'endgameTries', 'testCards', 'folds', 'lessons', 'lessonWork'] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

export type Row = Record<string, any>;

/**
 * 2: chapters — cards are per position and move (not per repertoire), coverage per color; repertoires
 * (collections) added. 3: scouted players' games no longer sync, nor what's downloaded of them (an
 * older version of the app reading a copy without them would put them all back). 4: strong games played
 * through have ids of their own, not their pawn structure's (an older version would go on keeping them
 * under the shared one, and put the old rows back).
 */
export const SYNC_FORMAT = 4;

/** Tombstones older than this are forgotten (a device that stays offline longer may bring deleted rows back). */
export const TOMB_TTL_MS = 180 * 86_400_000;

export interface TableDoc {
  rows: Row[];
  /** Row key → when it was deleted (epoch ms). */
  tombs: Record<string, number>;
}

/** The synced copy of the database. */
export interface SyncDoc {
  format: number;
  savedAt: number;
  tables: Record<SyncTable, TableDoc>;
}

/** One side's rows, by key. */
export type Snapshot = Record<SyncTable, Map<string, Row>>;
/** Keys of the rows a device had right after its last sync. */
export type BaseKeys = Record<SyncTable, Set<string>>;

export function emptySnapshot(): Snapshot {
  return Object.fromEntries(SYNC_TABLES.map((t) => [t, new Map()])) as Snapshot;
}

export function emptyDoc(now = 0): SyncDoc {
  const tables = Object.fromEntries(SYNC_TABLES.map((t): [SyncTable, TableDoc] => [t, { rows: [], tombs: {} }]));
  return { format: SYNC_FORMAT, savedAt: now, tables: tables as SyncDoc['tables'] };
}

/** Identity of a row across devices. Review-log ids are per-device counters, so log entries use card + time. */
export function rowKey(table: SyncTable, row: Row): string {
  switch (table) {
    case 'reviewLog':
      return `${row.cardId}|${row.reviewedAt}`;
    case 'coverage':
      return String(row.repId);
    case 'kv':
      return String(row.key);
    default:
      return String(row.id);
  }
}

/** When a row last changed. Rows written before sync existed have no `modifiedAt`; use their own dates. */
export function rowVersion(table: SyncTable, row: Row): number {
  if (typeof row.modifiedAt === 'number') return row.modifiedAt;
  switch (table) {
    case 'repertoires':
      return row.updatedAt ?? row.createdAt ?? 0;
    case 'moves':
      return row.createdAt ?? 0;
    case 'cards':
      return Math.max(row.lastReview ?? 0, row.createdAt ?? 0);
    case 'reviewLog':
      return row.reviewedAt ?? 0;
    case 'games':
      return Math.max(row.playedAt ?? 0, row.review?.analyzedAt ?? 0);
    case 'coverage':
      return row.computedAt ?? 0;
    case 'puzzleLog':
      return row.startedAt ?? 0;
    case 'activity':
      return row.start ?? 0;
    case 'modelGames':
    case 'structureNotes':
    case 'testCards':
    case 'folds':
      return row.createdAt ?? 0;
    case 'videoTags':
      return row.updatedAt ?? row.createdAt ?? 0;
    case 'endgameTries':
      return row.at ?? 0;
    case 'lessons':
      return (row.read ?? 0) * 1000;
    case 'lessonWork':
      return row.watchedAt ?? 0;
    default:
      return 0;
  }
}

/**
 * When a row came into existence. A deletion removes every copy born before it: training a card or
 * editing a note on a move that another device deleted doesn't bring it back, but adding the move
 * again (a new row, born later) does.
 */
function rowBirth(table: SyncTable, row: Row): number {
  switch (table) {
    case 'repertoires':
    case 'moves':
    case 'cards':
    case 'players':
    case 'collections':
    case 'tacticCards':
    case 'modelGames':
    case 'structureNotes':
    case 'testCards':
    case 'folds':
      return row.createdAt ?? rowVersion(table, row);
    case 'reviewLog':
      return row.reviewedAt ?? 0;
    default:
      return rowVersion(table, row);
  }
}

/**
 * A synced copy saved by an older version, in today's form. Before chapters (format 1): cards and
 * review log moved to per-position ids (as the database upgrade does on each device), old
 * per-repertoire coverage runs dropped; tombstones of the old ids can't match anything any more and
 * are dropped too. Before format 3: scouted players' games and what was downloaded of them dropped.
 * Strong games kept under their pawn structure's id (before format 4) move to their own, as the
 * database upgrade moves them on each device, so a row sent by a device that hadn't upgraded yet
 * lands on the same row as everywhere else.
 */
export function upgradeSyncDoc(doc: SyncDoc): SyncDoc {
  const tables = { ...doc.tables };
  // A table added since the copy was saved (by an older version of the app) starts empty.
  for (const t of SYNC_TABLES) tables[t] ??= { rows: [], tombs: {} };
  // (Whatever the copy's format: it costs a look at each model game's id.)
  const own = ownGameIds(tables.modelGames.rows);
  if (own.moved.size) tables.modelGames = { ...tables.modelGames, rows: own.rows };
  // What each device has downloaded of a scouted player stays on that device (format 3).
  if (tables.players.rows.some((r) => 'covered' in r)) tables.players = { ...tables.players, rows: tables.players.rows.map(withoutDownloads) };
  if (doc.format >= SYNC_FORMAT) return { ...doc, tables };
  if (doc.format < 2) {
    const next = migrateCardRows(tables.cards.rows, tables.reviewLog.rows);
    tables.cards = { rows: next.cards, tombs: {} };
    tables.reviewLog = { rows: next.logs, tombs: {} };
    tables.coverage = { rows: [], tombs: {} };
  }
  delete (tables as Record<string, TableDoc>).playerGames;
  return { ...doc, format: SYNC_FORMAT, tables };
}

/** A scouted player without what this device has downloaded of their games (that's per device). */
export function withoutDownloads(row: Row): Row {
  if (!('covered' in row)) return row;
  const { covered: _, ...rest } = row;
  return rest;
}

function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]])) : val,
  );
}

/** Same content, field by field (whatever the order of the fields). */
function sameContent(a: Row, b: Row): boolean {
  if (a === b) return true;
  // Usually the fields come in the same order: the quick comparison settles it.
  return JSON.stringify(a) === JSON.stringify(b) || canonical(a) === canonical(b);
}

/**
 * The same row on both sides? Rows stamped with when they last changed (every write is) at different
 * times differ — no need to compare everything; the same stamp is compared quickly (sameContent). A row
 * combined from two copies gets a stamp of its own (see resolve).
 */
export function sameRow(a: Row | undefined, b: Row | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  // Stamped at different times: changed. (The same time, as in two edits in one millisecond: compare.)
  if (typeof a.modifiedAt === 'number' && typeof b.modifiedAt === 'number' && a.modifiedAt !== b.modifiedAt) return false;
  return sameContent(a, b);
}

/** A row made from both copies: newer than either, so every device takes it. */
const combined = (row: Row, vl: number, vr: number): Row => ({ ...row, modifiedAt: Math.max(vl, vr) + 1 });

/** Both sides have the row and (maybe) differ: newer wins, except a few fields that only ever get added. */
function resolve(table: SyncTable, l: Row, r: Row): Row {
  const vl = rowVersion(table, l);
  const vr = rowVersion(table, r);
  if (table === 'kv' && l.key === 'settings' && !sameContent(l, r)) {
    // Setting by setting: a change on one device doesn't undo another's (a plan, a toggle).
    const value = mergeSettings(l.value ?? {}, vl, r.value ?? {}, vr);
    const row = { ...(vl > vr ? l : r), value };
    return sameContent(row, r) ? r : sameContent(row, l) ? l : combined(row, vl, vr);
  }
  if (vl === vr) return r;
  const newer = vl > vr ? l : r;
  const older = newer === l ? r : l;
  if (table === 'games') {
    const g = mergeGame(newer, older);
    return sameContent(g, newer) ? newer : combined(g, vl, vr);
  }
  return newer;
}

/**
 * A game both devices have: the newer copy, plus what you added on the other one that it doesn't
 * have — a game is downloaded on each device on its own, and the copy downloaded later is "newer"
 * even though it has none of the review you did on the first (done, takeaways, what to work on,
 * played on purpose, notes, side lines, the computer review, what the Stockfish box found, a rematch won).
 */
export function mergeGame(newer: Row, older: Row): Row {
  const g = { ...newer };
  if (older.prepApplied && !g.prepApplied) g.prepApplied = true;
  if (!g.review && older.review) g.review = older.review;
  // Cleared notes / side lines / takeaways are stored as {} / [] / '', so only a copy that never had them takes the other's.
  for (const k of ['annotations', 'lines', 'takeaways', 'workOn', 'reviewedAt', 'prepOnPurpose', 'rematch'] as const) if (g[k] === undefined && older[k] !== undefined) g[k] = older[k];
  // By position: both devices' (the newer's where both have one) — engine findings, and what you
  // wrote at the game's moments (the 3×3 review).
  for (const k of ['liveEvals', 'bestLines', 'thinking'] as const) if (older[k]) g[k] = { ...older[k], ...(g[k] ?? {}) };
  return g;
}

export interface MergeInput {
  local: Snapshot;
  remote: SyncDoc | null;
  /** Keys this device had after its last sync; null if it never synced. */
  base: BaseKeys | null;
  now: number;
  /**
   * This device's data replaces the synced copy outright (after restoring a backup or deleting
   * everything): rows only the synced copy has are deleted on every device.
   */
  forceLocal?: boolean;
}

export interface MergeResult {
  /** The new synced copy. */
  doc: SyncDoc;
  /** Rows to write on this device (new or changed). */
  puts: Record<SyncTable, Row[]>;
  /** Keys to delete on this device. */
  deletes: Record<SyncTable, string[]>;
  /** Tables whose synced copy changed. */
  remoteChanged: SyncTable[];
  /** Keys present after the merge — this device's next `base`. */
  keys: BaseKeys;
}

export function mergeSync({ local, remote, base, now, forceLocal }: MergeInput): MergeResult {
  const merged = emptySnapshot();
  const tombs = {} as Record<SyncTable, Map<string, number>>;
  const remoteRows = emptySnapshot();

  for (const t of SYNC_TABLES) {
    const L = local[t];
    const R = remoteRows[t];
    for (const row of remote?.tables[t]?.rows ?? []) R.set(rowKey(t, row), row);
    const T = new Map<string, number>(Object.entries(remote?.tables[t]?.tombs ?? {}));
    tombs[t] = T;

    if (forceLocal) {
      for (const k of R.keys()) if (!L.has(k)) T.set(k, now);
      for (const [k, row] of L) {
        T.delete(k);
        merged[t].set(k, row);
      }
      continue;
    }

    // Rows this device deleted since its last sync.
    for (const k of base?.[t] ?? []) if (!L.has(k)) T.set(k, now);

    for (const k of new Set([...L.keys(), ...R.keys()])) {
      const l = L.get(k);
      const r = R.get(k);
      const pick = l && r ? resolve(t, l, r) : (l ?? r)!;
      const deletedAt = T.get(k);
      if (deletedAt !== undefined) {
        if (deletedAt >= rowBirth(t, pick)) continue;
        T.delete(k); // added again after it was deleted
      }
      merged[t].set(k, pick);
    }
  }

  // Concurrent edits can leave dangling rows (a line added on the phone under a move deleted on the
  // computer); remove them the way deleting on one device would have.
  for (const [t, k] of danglingRows(merged, local, remoteRows)) {
    merged[t].delete(k);
    tombs[t].set(k, now);
  }

  const doc = emptyDoc(now);
  const puts = {} as MergeResult['puts'];
  const deletes = {} as MergeResult['deletes'];
  const keys = {} as BaseKeys;
  const remoteChanged: SyncTable[] = [];
  for (const t of SYNC_TABLES) {
    const L = local[t];
    const R = remoteRows[t];
    const M = merged[t];
    const T = tombs[t];
    for (const [k, at] of T) if (at < now - TOMB_TTL_MS) T.delete(k);

    puts[t] = [];
    for (const [k, row] of M) if (!sameRow(L.get(k), row)) puts[t].push(row);
    deletes[t] = [...L.keys()].filter((k) => !M.has(k));
    keys[t] = new Set(M.keys());
    doc.tables[t] = { rows: [...M.values()], tombs: Object.fromEntries(T) };

    const oldTombs = remote?.tables[t]?.tombs ?? {};
    const changed =
      !remote ||
      M.size !== R.size ||
      [...M].some(([k, row]) => !sameRow(R.get(k), row)) ||
      T.size !== Object.keys(oldTombs).length ||
      [...T].some(([k, at]) => oldTombs[k] !== at);
    if (changed) remoteChanged.push(t);
  }
  return { doc, puts, deletes, remoteChanged, keys };
}

/**
 * Moves cut off from their chapter's start position, moves of chapters that are gone, cards no chapter
 * has as your move any more, coverage runs of scopes that are gone, and model games of chapters that are
 * gone. (The review log is history shared by every chapter with the move, so it stays.)
 */
function danglingRows(merged: Snapshot, local: Snapshot, remote: Snapshot): [SyncTable, string][] {
  const out: [SyncTable, string][] = [];
  const reps = merged.repertoires;
  const unreachable = (side: Snapshot) => {
    const ids = new Set<string>();
    for (const [repId, moves] of movesByRep(side)) {
      const color = (side.repertoires.get(repId) ?? reps.get(repId))?.color as Color | undefined;
      if (color) for (const m of new RepGraph(color, moves).orphanMoves()) ids.add(m.id);
    }
    return ids;
  };
  // Only prune moves the merge cut off — never ones that were already unreachable on either side.
  const before = new Set([...unreachable(local), ...unreachable(remote)]);
  const after = unreachable(merged);
  for (const [k, m] of merged.moves) {
    if (!reps.has(m.repId) || (after.has(k) && !before.has(k))) out.push(['moves', k]);
  }
  const goneMoves = new Set(out.map(([, k]) => k));
  const known = new Set<string>();
  for (const [k, m] of merged.moves) if (m.mine && !goneMoves.has(k)) known.add(cardIdOf(m as RepMove));
  for (const k of merged.cards.keys()) if (!known.has(k)) out.push(['cards', k]);
  const scopes = new Set(['white', 'black', ...reps.keys(), ...[...merged.collections.keys()].map((id) => `set:${id}`)]);
  for (const [k, c] of merged.coverage) if (!scopes.has(c.repId)) out.push(['coverage', k]);
  // Model games of chapters that are gone. (A pawn structure's games, from Positional and the library, have a
  // structure for their "chapter": never gone.)
  for (const [k, g] of merged.modelGames) if (!reps.has(g.chapterId) && !isStructureChapter(String(g.chapterId))) out.push(['modelGames', k]);
  return out;
}

function movesByRep(side: Snapshot): Map<string, RepMove[]> {
  const by = new Map<string, RepMove[]>();
  for (const m of side.moves.values()) {
    const arr = by.get(m.repId);
    if (arr) arr.push(m as RepMove);
    else by.set(m.repId, [m as RepMove]);
  }
  return by;
}
