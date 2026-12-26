import { db } from '../db/db';
import { getSettings } from '../db/settings';
import { importLichess } from '../lib/importers/lichess';
import { importChessCom } from '../lib/importers/chesscom';
import type { ImportProgress } from '../lib/importers/common';
import type { GameSource, StoredGame } from '../lib/types';
import { errorReason } from '../lib/friendlyError';

interface SyncState {
  lastPlayedAt: number;
  /** The last download that worked (a failed one doesn't count: the games it missed are still to come). */
  lastSyncAt?: number;
  since: number;
  /** The last try, if it failed: when and why. Cleared by the next one that works. */
  failedAt?: number;
  error?: string;
  /** When the site made the list of games the last download read (Chess.com hands out a copy that can be hours old). */
  listedAt?: number;
}

const stateKey = (source: GameSource, user: string) => `sync:${source}:${user.toLowerCase()}`;

async function saveNewGames(games: StoredGame[]) {
  const existing = await db.games.bulkGet(games.map((g) => g.id));
  const fresh = games.filter((_, i) => !existing[i]);
  if (fresh.length) await db.games.bulkAdd(fresh);
  // (A Chess.com game that came in by the other copy, now in the list: its short link, and whether it was rated.)
  for (const [i, g] of games.entries()) {
    const was = existing[i];
    if (was && g.source === 'chesscom' && was.url !== g.url && /\/\d+$/.test(g.url ?? '')) await db.games.update(g.id, { url: g.url, rated: g.rated });
  }
  return fresh.length;
}

export interface SyncResult {
  source: GameSource;
  added: number;
  error?: string;
  /** You stopped it (what came in before stays). */
  stopped?: boolean;
}

/** Downloads going on now, by site — one at a time each, whoever started it (Home's check, the Games tab). */
const running = new Map<GameSource, { promise: Promise<SyncResult>; ctrl: AbortController; progress?: ImportProgress }>();
const listeners = new Set<() => void>();

/** What's downloading right now: the sites, and how far along each is. */
export interface SyncActivity {
  busy: GameSource[];
  progress: Partial<Record<GameSource, ImportProgress>>;
}
let activity: SyncActivity = { busy: [], progress: {} };
const changed = () => {
  activity = {
    busy: [...running.keys()],
    progress: Object.fromEntries([...running].filter(([, r]) => r.progress).map(([s, r]) => [s, r.progress])),
  };
  for (const l of listeners) l();
};
/** For useSyncExternalStore: told whenever a download starts, moves on or ends. */
export function onSyncActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const syncActivity = (): SyncActivity => activity;

/** Stop every download going on (the games already in stay). */
export function stopSyncs() {
  for (const r of running.values()) r.ctrl.abort();
}

/**
 * Download a site's new games. A download of that site already going on is joined rather than started
 * twice (two at once would add the same games twice).
 */
export function syncSource(source: GameSource, opts: { signal?: AbortSignal; full?: boolean } = {}): Promise<SyncResult> {
  const now = running.get(source);
  if (now) return now.promise;
  const ctrl = new AbortController();
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  const entry: { promise: Promise<SyncResult>; ctrl: AbortController; progress?: ImportProgress } = { ctrl, promise: undefined! };
  entry.promise = download(source, ctrl.signal, opts.full, (p) => {
    entry.progress = p;
    changed();
  }).finally(() => {
    running.delete(source);
    changed();
  });
  running.set(source, entry);
  changed();
  return entry.promise;
}

async function download(source: GameSource, signal: AbortSignal, full: boolean | undefined, onProgress: (p: ImportProgress) => void): Promise<SyncResult> {
  const s = await getSettings();
  const user = (source === 'lichess' ? s.lichessUsername : s.chesscomUsername).trim();
  if (!user) return { source, added: 0, error: 'No username set' };
  const configuredSince = new Date(`${s.importSince}T00:00:00Z`).getTime() || 0;
  const row = await db.kv.get(stateKey(source, user));
  const state = row?.value as SyncState | undefined;
  // Resume after the newest game we have, unless the user moved the start date earlier.
  let since = configuredSince;
  if (!full && state && state.since <= configuredSince) {
    since = Math.max(configuredSince, source === 'lichess' ? state.lastPlayedAt + 1 : startOfMonth(state.lastPlayedAt));
  }

  let added = 0;
  let newest = state?.lastPlayedAt ?? 0;
  const onGames = async (games: StoredGame[]) => {
    added += await saveNewGames(games);
    for (const g of games) newest = Math.max(newest, g.playedAt);
  };
  let listedAt: number | undefined;
  const common = { username: user, since, timeClasses: s.importTimeClasses, signal, onGames, onProgress };
  let result: SyncResult = { source, added };
  try {
    if (source === 'lichess') await importLichess({ ...common, token: s.lichessToken || undefined });
    else await importChessCom({ ...common, latest: true, onListed: (at) => (listedAt = at) });
    result = { source, added };
  } catch (e) {
    if ((e as Error).name === 'AbortError') result = { source, added, stopped: true };
    else {
      // (in plain words: no connection, a site asking to slow down, its own trouble, or the error's message)
      result = { source, added, error: errorReason(e) };
    }
  }
  // The games that came in are kept either way, so the next download starts after them; but only one
  // that worked counts as "checked" (a failed one is said so, and tried again sooner).
  const base = { lastPlayedAt: newest, since: Math.min(configuredSince, state?.since ?? configuredSince) };
  const next: SyncState = result.error
    ? { ...base, ...(state?.lastSyncAt ? { lastSyncAt: state.lastSyncAt } : {}), failedAt: Date.now(), error: result.error }
    : result.stopped
      ? { ...base, ...(state?.lastSyncAt ? { lastSyncAt: state.lastSyncAt } : {}), ...(state?.failedAt ? { failedAt: state.failedAt, error: state.error } : {}) }
      : { ...base, lastSyncAt: Date.now(), ...(listedAt ? { listedAt } : {}) };
  await db.kv.put({ key: stateKey(source, user), value: next });
  return { ...result, added };
}

function startOfMonth(ts: number): number {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** A site's downloads so far: the last one that worked, and the last try if it failed since. */
export interface SyncStatus {
  source: GameSource;
  lastSyncAt?: number;
  failedAt?: number;
  error?: string;
  listedAt?: number;
}

export async function syncStatus(source: GameSource, user: string): Promise<SyncStatus | undefined> {
  if (!user) return undefined;
  const row = await db.kv.get(stateKey(source, user.trim()));
  const st = row?.value as SyncState | undefined;
  return st && { source, lastSyncAt: st.lastSyncAt, failedAt: st.failedAt, error: st.error, listedAt: st.listedAt };
}

export async function lastSync(source: GameSource, user: string): Promise<number | undefined> {
  return (await syncStatus(source, user))?.lastSyncAt;
}

/** Delete the games downloaded from Lichess and Chess.com. Over-the-board games you entered stay. */
export async function deleteAllGames() {
  await db.games.where('source').anyOf('lichess', 'chesscom').delete();
  const keys = (await db.kv.toArray()).filter((r) => r.key.startsWith('sync:')).map((r) => r.key);
  await db.kv.bulkDelete(keys);
}

/** How often your games are looked for by themselves (Home's tilt check, opening the Games tab). */
export const RECENT_EVERY = 10 * 60_000;
/** After a download that failed, the next look comes sooner. */
export const RETRY_EVERY = 60_000;

/**
 * Time to look for new games by itself: the last download that worked is RECENT_EVERY old (or there
 * hasn't been one), and the last try didn't fail within RETRY_EVERY.
 */
export function isDue(st: Pick<SyncStatus, 'lastSyncAt' | 'failedAt'> | undefined, now = Date.now()): boolean {
  if (st?.failedAt && now - st.failedAt < RETRY_EVERY) return false;
  return !st?.lastSyncAt || now - st.lastSyncAt >= RECENT_EVERY;
}

/** Your usernames' sites. */
export async function sitesWithUser(): Promise<{ source: GameSource; user: string }[]> {
  const s = await getSettings();
  return (['lichess', 'chesscom'] as const).map((source) => ({ source, user: (source === 'lichess' ? s.lichessUsername : s.chesscomUsername).trim() })).filter((x) => x.user);
}

let checking: Promise<SyncResult[]> | undefined;

/**
 * Quietly fetch games you've played since the last download, for sites whose last look is due (see
 * isDue). `first`: sites never downloaded from too (the Games tab); Home only follows accounts you've
 * downloaded from before.
 */
export function checkRecentGames(opts: { first?: boolean } = {}): Promise<SyncResult[]> {
  checking ??= (async () => {
    const out: SyncResult[] = [];
    for (const { source, user } of await sitesWithUser()) {
      const st = await syncStatus(source, user);
      if ((!st?.lastSyncAt && !st?.failedAt && !opts.first) || !isDue(st)) continue;
      out.push(await syncSource(source).catch((e) => ({ source, added: 0, error: errorReason(e) })));
    }
    return out;
  })().finally(() => (checking = undefined));
  return checking;
}
