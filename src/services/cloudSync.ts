/**
 * Sync between devices (phone ⇄ computer) through your Tabiya account (Sign in with Lichess,
 * services/account.ts).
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
  type SyncTable,
} from '../lib/syncMerge';
import { accountChanges, type Site } from '../lib/players';
import type { Player } from '../lib/types';
import { notePlayerGamesGone } from './scoutGames';
import { RemoteChangedError, type Transport } from './syncFiles';
import { AccountError, AccountTransport, accountDelete, accountSignIn, accountSignOut } from './account';
import { friendlyError } from '../lib/friendlyError';

/** Signed in with Lichess: syncing through your Tabiya account. */
interface AccountConfig {
  kind: 'account';
  /** This device's session (`<username>.<secret>`): kept on this device only, never synced or in backups. */
  session: string;
  username: string;
  connectedAt: number;
}

type SyncConfig = AccountConfig;
const isAccount = (c: unknown): c is AccountConfig => (c as AccountConfig | undefined)?.kind === 'account';

/** Bookkeeping kept between syncs. */
interface SyncBook {
  /** Keys this device had after its last sync (to notice what it deleted since); null before the first sync. */
  base: Record<SyncTable, string[]> | null;
  /** This device's data replaces the synced copy at the next sync (after a backup restore or "Delete all data"). */
  forceLocal?: boolean;
  lastVersion?: string | null;
  lastSyncAt?: number;
}

const CONFIG = 'config';
const BOOK = 'book';
/** (Kept by versions that synced through a GitHub gist: cleared as this one starts.) */
const OLD_GIST = 'oldGist';
/** The Lichess account this device last synced with (kept after signing out: its data came from there). */
const LAST_ACCOUNT = 'lastAccount';
const SETTINGS_KEY = 'settings';
/** Kept on each device, never synced: account tokens, and the YouTube API key older versions had. (The account's session isn't a setting: it's in syncState.) */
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
    // scouted players' games come out of it).
    const outdated = !!remote.doc && remote.doc.format < SYNC_FORMAT;
    if (remote.doc) remote.doc = upgradeSyncDoc(remote.doc);
    await pause();
    step('Comparing with this device');
    const read = await readLocal(db);
    await pause();
    const result = mergeSync({
      local: replace ? emptySnapshot() : read.snap,
      remote: remote.doc,
      base: replace ? null : toSets(book.base),
      now: now(),
      forceLocal: !replace && book.forceLocal,
    });
    let version = remote.version;
    if (result.remoteChanged.length || outdated) {
      try {
        step(`Uploading to ${where}`);
        await pause();
        const changed = outdated ? [...new Set([...result.remoteChanged, 'players' as const])] : result.remoteChanged;
        version = await transport.write(result.doc, remote.version, changed);
      } catch (e) {
        if (e instanceof RemoteChangedError && attempt < 3) continue;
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
  /** How: signed in with Lichess (your account). */
  kind?: 'account';
  /** Your Lichess username. */
  login?: string;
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

const syncedListeners = new Set<() => void>();
/** Told after each sync that worked: this device has what the others do. */
export function onSynced(fn: () => void): () => void {
  syncedListeners.add(fn);
  return () => syncedListeners.delete(fn);
}

// ───────────────────────── scheduling ─────────────────────────

/** Wait this long after the last change before syncing… (leaving the app syncs at once anyway) */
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

function transportFor(c: SyncConfig): Transport {
  if (!(transport instanceof AccountTransport) || transport.session !== c.session) transport = new AccountTransport(c.session);
  return transport;
}

const statusOf = (c: SyncConfig | undefined): Partial<SyncStatus> => (c ? { connected: true, kind: 'account', login: c.username } : { connected: false, kind: undefined, login: undefined });

/** One sync at a time, across tabs too. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? (locks.request('chess-prep-sync', fn) as Promise<T>) : fn();
}

function schedule(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void runSync(), delay);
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
        for (const fn of syncedListeners) fn();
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
        if (e instanceof AccountError && e.status === 401 && config === c) {
          await endLocally({ notice: e.message });
          break;
        }
        failures++;
        const offline = e instanceof AccountError && e.status === 0;
        setStatus({ state: offline ? 'offline' : 'error', message: friendlyError(e, 'Tabiya’s server') });
        schedule(Math.min(10 * 60_000, 30_000 * 2 ** (failures - 1)));
        break;
      }
    } while (again && config);
    running = undefined;
  })();
  return running;
}

/** Whether this device has what the others do, syncing first (true when it doesn't sync): for jobs that write by themselves. */
export async function upToDate(): Promise<boolean> {
  if (!config) return true;
  await runSync();
  return status.state === 'idle';
}

/** Sync if this device has unsynced changes or another device synced since. */
export async function checkRemote() {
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
  const stored = await getState<unknown>(appDb, CONFIG);
  config = isAccount(stored) ? stored : undefined;
  // A device that still synced through a GitHub gist (the way before accounts): it isn't used any more. Its
  // data stays here; signing in with Lichess syncs it again.
  let notice: string | undefined;
  if (stored && !config) {
    await appDb.syncState.bulkDelete([CONFIG, BOOK]);
    notice = 'Sync through a GitHub gist has ended. Sign in with Lichess to keep syncing: this device’s data stays as it is and goes along.';
  }
  await appDb.syncState.delete(OLD_GIST);
  const book = await getState<SyncBook>(appDb, BOOK);
  // (Signed in before this was kept: note the account now.)
  if (config && !(await getState(appDb, LAST_ACCOUNT))) await appDb.syncState.put({ key: LAST_ACCOUNT, value: { username: config.username } });
  ready();
  setStatus({ ...statusOf(config), lastSyncAt: book?.lastSyncAt, ...(notice ? { notice } : {}) });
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

// ───────────────────────── stopping ─────────────────────────

/** Stop syncing on this device, here only. Its data and the synced copy are left as they are. */
async function endLocally(patch: Partial<SyncStatus> = {}) {
  config = undefined;
  transport = undefined;
  clearTimeout(timer);
  dirtySince = 0;
  await appDb.syncState.bulkDelete([CONFIG, BOOK]);
  setStatus({ ...statusOf(undefined), state: 'idle', lastSyncAt: undefined, message: undefined, notice: undefined, ...patch });
}

// ───────────────────────── Sign in with Lichess ─────────────────────────

/**
 * Sign this device in with a Lichess token (the one it has for Lichess, or a fresh one from Connect
 * Lichess): the server checks it with lichess.org once and keeps only your username. The first sync
 * merges this device's data with the account's (nothing here counts as deleted, nothing is lost).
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
    config = { kind: 'account', session, username, connectedAt: Date.now() };
    transport = undefined;
    const book = await getState<SyncBook>(appDb, BOOK);
    await appDb.syncState.bulkPut([
      { key: CONFIG, value: config },
      { key: LAST_ACCOUNT, value: { username } },
      // A first sync with the account: no base (nothing here counts as deleted), a restore still pending wins.
      { key: BOOK, value: { base: null, forceLocal: book?.forceLocal } satisfies SyncBook },
    ]);
    failures = 0;
    setStatus({ ...statusOf(config), signingIn: false, lastSyncAt: undefined, message: undefined });
  } catch (e) {
    setStatus({ signingIn: false, notice: friendlyError(e, 'Tabiya’s server') });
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
  if (!c) return;
  if (running) await running.catch(() => {});
  await accountSignOut(c.session).catch(() => {}); // (offline: the session is forgotten here all the same)
  await endLocally();
}

/** Delete the account: its synced data and every device's session. This device keeps its data. */
export async function deleteAccount(): Promise<void> {
  const c = config;
  if (!c) return;
  if (running) await running.catch(() => {});
  await accountDelete(c.session);
  await endLocally({ notice: 'Your account and its synced data are deleted. This device keeps its own copy.' });
}

/** This device's account session (for the stop rule's copy), if it's signed in. */
export function accountSession(): { session: string; username: string; id: string } | undefined {
  return config ? { session: config.session, username: config.username, id: config.session.split('.')[0] } : undefined;
}
