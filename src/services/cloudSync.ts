/**
 * Sync between devices (phone ⇄ computer) through your Tabiya account (Sign in with Lichess,
 * services/account.ts), or, the way before accounts, a secret gist in your GitHub account (gist.ts).
 *
 * `syncOnce` reads both copies, merges them row by row (lib/syncMerge.ts), uploads the merged copy
 * and applies it to this device. `startAutoSync` runs it when the app opens, a few seconds after you
 * change something, when you switch away from the app, and when another device has synced.
 */
import { useSyncExternalStore } from 'react';
import type { Transaction } from 'dexie';
import { db as appDb, type ChessDB } from '../db/db';
import { markQuiet, onLocalChange } from '../db/changes';
import { isConnectionLost, reloadOnce, reopen } from '../db/idbHealth';
import {
  SYNC_FORMAT,
  emptyDoc,
  upgradeSyncDoc,
  withoutDownloads,
  SYNC_TABLES,
  emptySnapshot,
  mergeSync,
  rowKey,
  rowVersion,
  type BaseKeys,
  type MergeResult,
  type Row,
  type Snapshot,
  type SyncDoc,
  type SyncTable,
} from '../lib/syncMerge';
import { accountChanges, type Site } from '../lib/players';
import type { Player } from '../lib/types';
import { notePlayerGamesGone } from './scoutGames';
import { GistMovedError, GistTransport, GitHubError, RemoteChangedError, createSyncGist, findSyncGist, gitHubLogin, refusedWrite, type Transport } from './gist';
import { AccountError, AccountTransport, accountDelete, accountSignIn, accountSignOut } from './account';

/** Syncing through a secret gist (a GitHub token): the way before accounts, kept for one more release. */
interface GistConfig {
  kind?: 'gist';
  token: string;
  gistId: string;
  login: string;
  connectedAt: number;
}

/** Signed in with Lichess: syncing through your Tabiya account. */
interface AccountConfig {
  kind: 'account';
  /** This device's session (`<username>.<secret>`): kept on this device only, never synced or in backups. */
  session: string;
  username: string;
  connectedAt: number;
}

type SyncConfig = GistConfig | AccountConfig;
const isAccount = (c: SyncConfig | undefined): c is AccountConfig => c?.kind === 'account';

type Tombs = Partial<Record<SyncTable, Record<string, number>>>;

/** Bookkeeping kept between syncs. */
interface SyncBook {
  /** Keys this device had after its last sync (to notice what it deleted since); null before the first sync. */
  base: Record<SyncTable, string[]> | null;
  /** This device's data replaces the synced copy at the next sync (after a backup restore or "Delete all data"). */
  forceLocal?: boolean;
  lastVersion?: string | null;
  lastSyncAt?: number;
  /**
   * Deletions from the gist this device synced with before it signed in: they go to the account with
   * its first sync, so a row deleted on a device that moved over later stays deleted.
   */
  seedTombs?: Tombs;
}

const CONFIG = 'config';
const BOOK = 'book';
/** The gist this device synced with before it signed in (it stays on GitHub until you delete it). */
const OLD_GIST = 'oldGist';
/** The Lichess account this device last synced with (kept after signing out: its data came from there). */
const LAST_ACCOUNT = 'lastAccount';
const SETTINGS_KEY = 'settings';
/** Kept on each device, never synced: account tokens and API keys. (The account's session isn't a setting: it's in syncState, like the gist token.) */
const DEVICE_SETTINGS = ['lichessToken', 'lichessAccount', 'lichessScopes', 'youtubeApiKey'];

async function getState<T>(db: ChessDB, key: string): Promise<T | undefined> {
  return (await db.syncState.get(key))?.value as T | undefined;
}

// ───────────────────────── engine ─────────────────────────

interface LocalRead {
  snap: Snapshot;
  /** Review-log entries have per-device numeric ids. */
  logIds: Map<string, number>;
}

function withoutDeviceSettings(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const copy = { ...(value as Record<string, unknown>) };
  for (const k of DEVICE_SETTINGS) delete copy[k];
  return copy;
}

/** Put this device's own settings back into a settings row that came from another device. */
function withDeviceSettings(row: Row, current: Row | undefined): Row {
  if (row.key !== SETTINGS_KEY || !current?.value) return row;
  const own = Object.fromEntries(DEVICE_SETTINGS.filter((k) => k in current.value).map((k) => [k, current.value[k]]));
  return { ...row, value: { ...row.value, ...own } };
}

async function readLocal(db: ChessDB): Promise<LocalRead> {
  const snap = emptySnapshot();
  const logIds = new Map<string, number>();
  await db.transaction(
    'r',
    SYNC_TABLES.map((t) => db.table(t)),
    async () => {
      for (const t of SYNC_TABLES) {
        for (const raw of (await db.table(t).toArray()) as Row[]) {
          let row = raw;
          if (t === 'reviewLog') {
            const { id, ...rest } = raw;
            row = rest;
            logIds.set(rowKey(t, row), id);
          } else if (t === 'kv' && raw.key === SETTINGS_KEY) {
            row = { ...raw, value: withoutDeviceSettings(raw.value) };
          } else if (t === 'players') {
            row = withoutDownloads(raw);
          }
          snap[t].set(rowKey(t, row), row);
        }
      }
    },
  );
  return { snap, logIds };
}

/**
 * Write the merge result to this device. Rows the user changed while the sync was running are left
 * alone (returned as `skipped`); the next sync merges them.
 */
async function applyLocal(db: ChessDB, result: MergeResult, read: LocalRead, replace: boolean): Promise<number> {
  let skipped = 0;
  // A scouted player's games here that aren't theirs any more (deleted, or another account).
  const stale: Stale[] = [];
  let gone: string[] = [];
  await db.transaction(
    'rw',
    [...SYNC_TABLES.map((t) => db.table(t)), db.playerGames],
    async (tx: Transaction) => {
      markQuiet(tx);
      for (const t of SYNC_TABLES) {
        const table = db.table(t);
        if (replace) {
          const settings = t === 'kv' ? await table.get(SETTINGS_KEY) : undefined;
          const players = t === 'players' ? new Map(((await table.toArray()) as Row[]).map((p) => [p.id as string, p])) : undefined;
          await table.clear();
          const rows = result.doc.tables[t].rows;
          await table.bulkAdd(players ? rows.map((r) => withOwnDownloads(r, players.get(r.id), stale)) : rows.map((r) => withDeviceSettings(r, settings)));
          if (players) {
            const kept = new Set(rows.map((r) => r.id as string));
            gone = [...players.keys()].filter((id) => !kept.has(id));
          }
          continue;
        }
        const puts = result.puts[t];
        const dels = result.deletes[t];
        if (!puts.length && !dels.length) continue;
        if (t === 'reviewLog') {
          // Log entries never change: add new ones, drop deleted ones.
          await table.bulkDelete(dels.map((k) => read.logIds.get(k)).filter((id): id is number => id !== undefined));
          await table.bulkAdd(puts.filter((r) => !read.logIds.has(rowKey(t, r))));
          continue;
        }
        const keys = [...puts.map((r) => rowKey(t, r)), ...dels];
        const current = (await table.bulkGet(keys)) as (Row | undefined)[];
        const touched = (i: number) => {
          const was = read.snap[t].get(keys[i]);
          const cur = current[i];
          return cur ? !was || rowVersion(t, cur) !== rowVersion(t, was) : !!was;
        };
        const toPut: Row[] = [];
        const toDelete: string[] = [];
        keys.forEach((k, i) => {
          if (touched(i)) skipped++;
          else if (i < puts.length) toPut.push(t === 'kv' ? withDeviceSettings(puts[i], current[i]) : t === 'players' ? withOwnDownloads(puts[i], current[i], stale) : puts[i]);
          else toDelete.push(k);
        });
        await table.bulkPut(toPut);
        await table.bulkDelete(toDelete);
        if (t === 'players') gone = toDelete;
      }
      if (gone.length) await db.playerGames.where('playerId').anyOf(gone).delete();
      for (const { id, source, accounts } of stale) {
        const games = db.playerGames.where('[playerId+source]').equals([id, source]);
        await (accounts ? games.filter((g) => accounts.includes(g.account)) : games).delete();
      }
    },
  );
  for (const id of new Set([...gone, ...stale.map((s) => s.id)])) notePlayerGamesGone(id);
  return skipped;
}

/**
 * A scouted player from the synced copy, with what this device has downloaded of their games (that
 * stays on each device, as their games do), less an account changed on another device: its games
 * here are the old account's (`stale`), as when you change it here (services/players).
 */
function withOwnDownloads(row: Row, current: Row | undefined, stale: Stale[]): Row {
  const out = withoutDownloads(row);
  if (!current) return out;
  const { gone, covered } = accountChanges(current as Player, row as Player, (current as Player).covered);
  for (const g of gone) stale.push({ id: row.id, source: g.site, accounts: g.accounts });
  const links = (p: Row) => ((p.dbLinks ?? []) as { id: string }[]).map((l) => l.id).sort().join(',');
  if (links(current) !== links(row)) stale.push({ id: row.id, source: 'otb' });
  return covered ? { ...out, covered } : out;
}

/** A scouted player's downloaded games that aren't theirs any more: those of `accounts`, or all from `source`. */
interface Stale {
  id: string;
  source: Site | 'otb';
  accounts?: string[];
}

export interface SyncReport {
  /** Rows added, changed or deleted on this device. */
  received: number;
  /** Whether the synced copy was updated. */
  sent: boolean;
  /** Local rows changed during the sync (merged next time). */
  skipped: number;
}

const toSets = (b: SyncBook['base']): BaseKeys | null => (b ? (Object.fromEntries(SYNC_TABLES.map((t) => [t, new Set(b[t] ?? [])])) as BaseKeys) : null);
const toArrays = (k: BaseKeys) => Object.fromEntries(SYNC_TABLES.map((t) => [t, [...k[t]]])) as Record<SyncTable, string[]>;

/** Let the app answer taps between the heavy steps of a sync (it runs on the same thread). */
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * GitHub won't take more changes to the sync gist (it keeps every version, and this one grew too big):
 * what was read from it is already on this device; the next sync goes to a fresh gist.
 */
export class GistRefusedError extends Error {
  constructor(readonly cause: unknown) {
    super('GitHub won’t save to the sync gist any more');
  }
}

/** A synced copy with more deletions in it (the later time, where both have the row). */
function withTombs(doc: SyncDoc | null, extra: Tombs): SyncDoc {
  const out: SyncDoc = doc ? { ...doc, tables: { ...doc.tables } } : emptyDoc(0);
  for (const t of SYNC_TABLES) {
    const add = extra[t];
    if (!add) continue;
    const tombs = { ...out.tables[t].tombs };
    for (const [k, at] of Object.entries(add)) tombs[k] = Math.max(at, tombs[k] ?? 0);
    out.tables[t] = { ...out.tables[t], tombs };
  }
  return out;
}

export async function syncOnce(
  db: ChessDB,
  transport: Transport,
  opts: { replaceLocal?: boolean; now?: () => number; onStep?: (step: string) => void } = {},
): Promise<SyncReport> {
  const now = opts.now ?? Date.now;
  const step = opts.onStep ?? (() => {});
  const book: SyncBook = (await getState<SyncBook>(db, BOOK)) ?? { base: null };
  const replace = !!opts.replaceLocal;
  for (let attempt = 0; ; attempt++) {
    const where = transport.label ?? 'the synced copy';
    step(`Downloading from ${where}`);
    const remote = await transport.read();
    if (remote.doc && remote.doc.format > SYNC_FORMAT) throw new Error('Your synced data was saved by a newer version of Tabiya — reload the app to update.');
    // Saved by an older version: bring it up to date first (e.g. cards from before chapters), and save
    // it in today's form even if nothing else changed (so older versions stop writing to it, and the
    // scouted players' games come out of the gist).
    const outdated = !!remote.doc && remote.doc.format < SYNC_FORMAT;
    if (remote.doc) remote.doc = upgradeSyncDoc(remote.doc);
    await pause();
    step('Comparing with this device');
    const read = await readLocal(db);
    await pause();
    // Just moved from a gist: its deletions count too (and go up to the account, as changes of their own).
    const seeded = book.seedTombs && !replace ? withTombs(remote.doc, book.seedTombs) : remote.doc;
    const result = mergeSync({
      local: replace ? emptySnapshot() : read.snap,
      remote: seeded,
      base: replace ? null : toSets(book.base),
      now: now(),
      forceLocal: !replace && book.forceLocal,
    });
    if (seeded !== remote.doc)
      for (const t of SYNC_TABLES) {
        const had = remote.doc?.tables[t]?.tombs ?? {};
        if (!result.remoteChanged.includes(t) && Object.keys(result.doc.tables[t].tombs).some((k) => !(k in had))) result.remoteChanged.push(t);
      }
    let version = remote.version;
    if (result.remoteChanged.length || outdated) {
      try {
        step(`Uploading to ${where}`);
        await pause();
        const changed = outdated ? [...new Set([...result.remoteChanged, 'players' as const])] : result.remoteChanged;
        version = await transport.write(result.doc, remote.version, changed);
      } catch (e) {
        if (e instanceof RemoteChangedError && attempt < 3) continue;
        if (refusedWrite(e)) {
          // Keep what the gist had (other devices' changes), and start over with a fresh gist: no
          // base, so the next sync is a first one (everything here goes up, nothing counts as deleted).
          await applyLocal(db, result, read, replace);
          await db.syncState.put({ key: BOOK, value: { base: null, forceLocal: book.forceLocal } satisfies SyncBook });
          throw new GistRefusedError(e);
        }
        throw e;
      }
    }
    await pause();
    step('Saving on this device');
    const skipped = await applyLocal(db, result, read, replace);
    await db.transaction('rw', db.syncState, async () => {
      // A backup restored while this sync ran still has to win next time.
      const latest = await getState<SyncBook>(db, BOOK);
      const forceLocal = !!latest?.forceLocal && !book.forceLocal;
      await db.syncState.put({ key: BOOK, value: { base: toArrays(result.keys), forceLocal, lastVersion: version, lastSyncAt: now() } satisfies SyncBook });
    });
    const received = SYNC_TABLES.reduce((n, t) => n + result.puts[t].length + result.deletes[t].length, 0);
    return { received, sent: result.remoteChanged.length > 0, skipped };
  }
}

/** After a backup restore or "Delete all data": this device's data replaces the synced copy at the next sync. */
export async function noteLocalDataReplaced(db: ChessDB = appDb) {
  const book = await getState<SyncBook>(db, BOOK);
  if (book) await db.syncState.put({ key: BOOK, value: { ...book, forceLocal: true } satisfies SyncBook });
}

// ───────────────────────── status (for the UI) ─────────────────────────

export interface SyncStatus {
  connected: boolean;
  /** How: signed in with Lichess (your account), or a GitHub gist. */
  kind?: 'account' | 'gist';
  /** Your Lichess username (account), or GitHub login (gist). */
  login?: string;
  gistId?: string;
  /** Signing in with Lichess right now. */
  signingIn?: boolean;
  /** Something to say while signed out: why this device was signed out, or why signing in failed. */
  notice?: string;
  state: 'idle' | 'syncing' | 'error' | 'offline';
  /** While syncing: since when (one sync after another counts as one). */
  since?: number;
  lastSyncAt?: number;
  message?: string;
}

let status: SyncStatus = { connected: false, state: 'idle' };
const subscribers = new Set<() => void>();

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  for (const fn of subscribers) fn();
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    () => status,
  );
}

// ───────────────────────── scheduling ─────────────────────────

/**
 * Wait this long after the last change before syncing… (every sync is a new version of the gist, which
 * GitHub keeps: not too often; leaving the app syncs at once anyway)
 */
const DEBOUNCE_MS = 20_000;
/** …but never longer than this while you keep making changes. */
const MAX_WAIT_MS = 120_000;
/** How often to look for changes from other devices while the app is open. */
const POLL_MS = 60_000;

let config: SyncConfig | undefined;
let transport: Transport | undefined;
/** The sync settings, once startAutoSync has read them. */
let loaded: Promise<void> | undefined;
let running: Promise<void> | undefined;
let again = false;
let dirtySince = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let started = false;

function transportFor(c: GistConfig): GistTransport;
function transportFor(c: SyncConfig): Transport;
function transportFor(c: SyncConfig): Transport {
  if (isAccount(c)) {
    if (!(transport instanceof AccountTransport) || transport.session !== c.session) transport = new AccountTransport(c.session);
  } else if (!(transport instanceof GistTransport) || transport.gistId !== c.gistId) transport = new GistTransport(c.token, c.gistId);
  return transport;
}

const statusOf = (c: SyncConfig | undefined): Partial<SyncStatus> =>
  c ? { connected: true, kind: isAccount(c) ? 'account' : 'gist', login: isAccount(c) ? c.username : c.login, gistId: isAccount(c) ? undefined : c.gistId } : { connected: false, kind: undefined, login: undefined, gistId: undefined };

/** One sync at a time, across tabs too. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? (locks.request('chess-prep-sync', fn) as Promise<T>) : fn();
}

function schedule(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void runSync(), delay);
}

/**
 * Sync with another gist from now on: as a first sync (no base — a gist that's new to this device
 * mustn't make anything look deleted). The old one is told where the data went, if it still takes
 * changes, so devices still reading it follow.
 */
async function switchGist(c: GistConfig, gistId: string) {
  if (gistId === c.gistId) return;
  await transportFor(c).pointTo(gistId).catch(() => {});
  config = { ...c, gistId };
  await appDb.syncState.put({ key: CONFIG, value: config });
  const book = await getState<SyncBook>(appDb, BOOK);
  await appDb.syncState.put({ key: BOOK, value: { base: null, forceLocal: book?.forceLocal } satisfies SyncBook });
  setStatus({ gistId });
}

/**
 * Start a fresh sync gist (when the old one keeps failing): this device's data goes up to it, then
 * your other devices' as they follow — the old gist points them to it if GitHub still lets it.
 */
export async function startFreshGist(): Promise<void> {
  const c = config;
  if (!c || isAccount(c)) return;
  if (running) await running.catch(() => {});
  const gistId = await createSyncGist(c.token);
  await switchGist(c, gistId);
  await runSync();
}

/** A database step the browser stopped (no error of its own), or one that closed under it. */
export function wasStopped(e: unknown): boolean {
  const err = e as { name?: string; inner?: { name?: string } | null } | undefined;
  // An abort that carries an error of its own (the storage is full…) is a real failure.
  return (err?.name === 'AbortError' && (!err.inner || err.inner.name === 'AbortError')) || err?.name === 'TransactionInactiveError';
}

/** Sync now (or right after the sync that is already running). */
export function runSync(opts: { replaceLocal?: boolean } = {}): Promise<void> {
  if (!config) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let repairedGist = false;
    let movedGist = false;
    let reopened = false;
    let retriedStop = false;
    do {
      again = false;
      const wasDirty = dirtySince;
      dirtySince = 0;
      clearTimeout(timer);
      const c: SyncConfig | undefined = config;
      if (!c) break;
      setStatus({ state: 'syncing', message: undefined, since: status.state === 'syncing' ? status.since : Date.now() });
      try {
        await withLock(() => syncOnce(appDb, transportFor(c), { ...opts, onStep: (m) => setStatus({ message: m }) }));
        opts = {};
        failures = 0;
        setStatus({ state: 'idle', lastSyncAt: Date.now(), message: undefined });
      } catch (e) {
        // What this device changed still has to go out.
        if (wasDirty && !dirtySince) dirtySince = wasDirty;
        // The browser stopped a database step partway (an iPhone does when you switch away from the
        // app mid-sync): nothing half-written is kept. Again now, or when you're back in the app.
        if (wasStopped(e)) {
          if (document.visibilityState === 'hidden') {
            dirtySince ||= Date.now();
            setStatus({ state: 'idle', message: undefined });
            break;
          }
          if (!retriedStop) {
            retriedStop = true;
            again = true;
            continue;
          }
          e = new Error('The browser stopped the sync partway (your data is safe). It will try again in a moment.');
        }
        // Safari lost the connection to this device's database: reopen it and try again (once), else reload.
        if (isConnectionLost(e)) {
          if (!reopened && (await reopen(appDb))) {
            reopened = true;
            again = true;
            continue;
          }
          if (reloadOnce()) return;
          e = new Error('This browser lost its connection to Tabiya’s storage (your data is safe). Close Tabiya and open it again.');
        }
        // The account ended this device's session (signed out elsewhere, or the account deleted).
        if (e instanceof AccountError && e.status === 401 && isAccount(c) && config === c) {
          await endLocally({ notice: e.message });
          break;
        }
        // Another device moved the data to a fresh gist: follow it.
        if (e instanceof GistMovedError && !movedGist && config && !isAccount(c)) {
          movedGist = true;
          await switchGist(c, e.to);
          again = true;
          continue;
        }
        if (e instanceof GistRefusedError && !movedGist && config && !isAccount(c)) {
          // To the newest sync gist (another device may have moved already), else a fresh one.
          movedGist = true;
          try {
            const newest = await findSyncGist(c.token);
            const gistId: string = newest && newest !== c.gistId ? newest : await createSyncGist(c.token);
            await switchGist(c, gistId);
            setStatus({ message: 'Moving your data to a fresh sync gist…' });
            again = true;
            continue;
          } catch (e2) {
            e = e2 instanceof GitHubError && (e2.status === 403 || e2.status === 404) ? new GitHubError('This token isn’t allowed to use gists. Create one with the “gist” permission.', e2.status) : e2;
          }
        }
        if (e instanceof GitHubError && e.status === 404 && !repairedGist && config && !isAccount(c)) {
          // The gist was deleted on GitHub: start a new one from this device's data.
          repairedGist = true;
          try {
            const gistId: string = (await findSyncGist(c.token)) ?? (await createSyncGist(c.token));
            config = { ...c, gistId };
            await appDb.syncState.put({ key: CONFIG, value: config });
            setStatus({ gistId });
            again = true;
            continue;
          } catch (e2) {
            e = e2;
          }
        }
        failures++;
        const offline = (e instanceof GitHubError || e instanceof AccountError) && e.status === 0;
        setStatus({ state: offline ? 'offline' : 'error', message: (e as Error).message });
        schedule(Math.min(10 * 60_000, 30_000 * 2 ** (failures - 1)));
        break;
      }
    } while (again && config);
    running = undefined;
  })();
  return running;
}

/** Sync if this device has unsynced changes or another device synced since. */
async function checkRemote() {
  if (!config || running) return;
  if (dirtySince) return void runSync();
  try {
    const book = await getState<SyncBook>(appDb, BOOK);
    if (!book?.lastSyncAt || book.forceLocal || (await transportFor(config).latestVersion()) !== book.lastVersion) await runSync();
  } catch {
    /* offline: try again later */
  }
}

function onChange() {
  if (!config) return;
  const now = Date.now();
  if (!dirtySince) dirtySince = now;
  schedule(Math.max(0, Math.min(DEBOUNCE_MS, dirtySince + MAX_WAIT_MS - now)));
}

/**
 * Load the sync settings and keep syncing in the background. Call once at startup. Resolves after the
 * first sync: true if this device is up to date with the others (or doesn't sync), false if that
 * sync failed (offline…) — so one-time fixes don't run on stale data and overwrite newer rows.
 */
export async function startAutoSync(): Promise<boolean> {
  if (started) return false;
  started = true;
  let ready = () => {};
  loaded = new Promise<void>((r) => (ready = r));
  config = await getState<SyncConfig>(appDb, CONFIG);
  const book = await getState<SyncBook>(appDb, BOOK);
  // (Signed in before this was kept: note the account now.)
  if (isAccount(config) && !(await getState(appDb, LAST_ACCOUNT))) await appDb.syncState.put({ key: LAST_ACCOUNT, value: { username: config.username } });
  ready();
  setStatus({ ...statusOf(config), lastSyncAt: book?.lastSyncAt });
  onLocalChange(onChange);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (dirtySince) void runSync(); // leaving the app: send changes now
    } else void checkRemote();
  });
  window.addEventListener('online', () => void checkRemote());
  setInterval(() => document.visibilityState === 'visible' && void checkRemote(), POLL_MS);
  if (!config) return true;
  await runSync();
  return status.state === 'idle';
}

// ───────────────────────── connecting ─────────────────────────

export interface ConnectCheck {
  token: string;
  login: string;
  gistId: string;
  /** Repertoires already in the synced copy (from another device). */
  remoteRepertoires: number;
  remoteHasData: boolean;
  localHasData: boolean;
}

/** Check a token and look at what is already synced, before connecting. */
export async function checkToken(token: string): Promise<ConnectCheck> {
  token = token.trim();
  if (!token) throw new Error('Paste a token first');
  const login = await gitHubLogin(token);
  const gistId = (await findSyncGist(token)) ?? (await createSyncGist(token));
  const { doc } = await new GistTransport(token, gistId).read();
  const remoteHasData = !!doc && SYNC_TABLES.some((t) => t !== 'kv' && (doc.tables[t]?.rows.length ?? 0) > 0);
  const localHasData = (await appDb.repertoires.count()) + (await appDb.cards.count()) + (await appDb.games.count()) > 0;
  return { token, login, gistId, remoteRepertoires: doc?.tables.repertoires.rows.length ?? 0, remoteHasData, localHasData };
}

/**
 * Connect this device. `merge` combines this device's data with the synced copy; `replace-local`
 * throws away this device's data and takes the synced copy.
 */
export async function connect(check: ConnectCheck, mode: 'merge' | 'replace-local') {
  config = { kind: 'gist', token: check.token, gistId: check.gistId, login: check.login, connectedAt: Date.now() };
  await appDb.syncState.bulkPut([
    { key: CONFIG, value: config },
    { key: BOOK, value: { base: null } satisfies SyncBook },
  ]);
  failures = 0;
  setStatus({ ...statusOf(config), lastSyncAt: undefined, message: undefined, notice: undefined });
  await runSync({ replaceLocal: mode === 'replace-local' });
}

/** Stop syncing on this device, here only. Its data and the synced copy are left as they are. */
async function endLocally(patch: Partial<SyncStatus> = {}) {
  config = undefined;
  transport = undefined;
  clearTimeout(timer);
  dirtySince = 0;
  await appDb.syncState.bulkDelete([CONFIG, BOOK]);
  setStatus({ ...statusOf(undefined), state: 'idle', lastSyncAt: undefined, message: undefined, notice: undefined, ...patch });
}

/** Stop syncing this device. Its data and the synced copy are left as they are. */
export async function disconnect() {
  await endLocally();
}

// ───────────────────────── Sign in with Lichess ─────────────────────────

/**
 * Sign this device in with a Lichess token (the one it has for Lichess, or a fresh one from Connect
 * Lichess): the server checks it with lichess.org once and keeps only your username. The first sync
 * merges this device's data with the account's (nothing here counts as deleted, nothing is lost). A
 * device syncing through a gist syncs with it one last time first, and stops using it after.
 */
export async function signIn(lichessToken: string, confirmSwitch: (from: string, to: string) => boolean = askSwitch): Promise<void> {
  if (loaded) await loaded;
  setStatus({ signingIn: true, notice: undefined });
  try {
    const { session, username } = await accountSignIn(lichessToken);
    // This device's data came from another account: merging it into this one has to be what you want.
    const last = await getState<{ username: string }>(appDb, LAST_ACCOUNT);
    if (last && last.username.toLowerCase() !== username.toLowerCase() && (await hasData()) && !confirmSwitch(last.username, username)) {
      await accountSignOut(session).catch(() => {});
      setStatus({ signingIn: false, notice: `Not signed in as ${username}: this device keeps ${last.username}'s data as it is.` });
      return;
    }
    if (running) await running.catch(() => {});
    const old = config && !isAccount(config) ? config : undefined;
    let seedTombs: Tombs | undefined;
    if (old) {
      // A last sync with the gist (another device's latest changes that reached it come here first).
      await runSync();
      const t = transport instanceof GistTransport && status.state === 'idle' ? transport.lastDoc : undefined;
      if (t) seedTombs = Object.fromEntries(SYNC_TABLES.map((tb) => [tb, t.tables[tb]?.tombs ?? {}]));
      await appDb.syncState.put({ key: OLD_GIST, value: { gistId: old.gistId, login: old.login, at: Date.now() } });
    }
    config = { kind: 'account', session, username, connectedAt: Date.now() };
    transport = undefined;
    const book = await getState<SyncBook>(appDb, BOOK);
    await appDb.syncState.bulkPut([
      { key: CONFIG, value: config },
      { key: LAST_ACCOUNT, value: { username } },
      // A first sync with the account: no base (nothing here counts as deleted), a restore still pending wins.
      { key: BOOK, value: { base: null, forceLocal: book?.forceLocal, ...(seedTombs ? { seedTombs } : {}) } satisfies SyncBook },
    ]);
    failures = 0;
    setStatus({ ...statusOf(config), signingIn: false, lastSyncAt: undefined, message: undefined });
  } catch (e) {
    setStatus({ signingIn: false, notice: (e as Error).message });
    throw e;
  }
  await runSync();
}

/** Does this device hold training data of its own (chapters, games, puzzles, endgames)? */
async function hasData(db: ChessDB = appDb): Promise<boolean> {
  const counts = await Promise.all([db.repertoires.count(), db.games.count(), db.puzzleLog.count(), db.endgames.count()]);
  return counts.some((n) => n > 0);
}

/** Signing in to a different account than the one this device's data came from: ask first. */
function askSwitch(from: string, to: string): boolean {
  return window.confirm(
    `This device has the data of the Lichess account ${from}. Signing in as ${to} adds all of it to ${to}'s account, and the two can't be separated afterwards.\n\n` +
      `To keep them apart, cancel and sign in as ${from}, or export a backup and delete this device's data first (Settings → Data).\n\nSign in as ${to} anyway?`,
  );
}

/** Sign this device out: its session ends; its data stays here and in the account. */
export async function signOut(): Promise<void> {
  const c = config;
  if (!isAccount(c)) return;
  if (running) await running.catch(() => {});
  await accountSignOut(c.session).catch(() => {}); // (offline: the session is forgotten here all the same)
  await endLocally();
}

/** Delete the account: its synced data and every device's session. This device keeps its data. */
export async function deleteAccount(): Promise<void> {
  const c = config;
  if (!isAccount(c)) return;
  if (running) await running.catch(() => {});
  await accountDelete(c.session);
  await endLocally({ notice: 'Your account and its synced data are deleted. This device keeps its own copy.' });
}

/** The gist this device synced with before it signed in, if any (it can be deleted on GitHub). */
export async function oldGist(): Promise<{ gistId: string; login: string; at: number } | undefined> {
  return getState(appDb, OLD_GIST);
}

/** This device's account session (for the stop rule's copy), if it's signed in. */
export function accountSession(): { session: string; username: string; id: string } | undefined {
  return isAccount(config) ? { session: config.session, username: config.username, id: config.session.split('.')[0] } : undefined;
}

/** The token, to set up another device. */
export function currentToken(): string | undefined {
  return config && !isAccount(config) ? config.token : undefined;
}

/** Where this device syncs to (for reading the gist's earlier versions). */
export function syncAccount(): { token: string; gistId: string; login?: string } | undefined {
  return config && !isAccount(config) ? { token: config.token, gistId: config.gistId, login: config.login } : undefined;
}
