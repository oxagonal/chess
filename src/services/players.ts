/**
 * Players you scout (Builder → Players): saving them, and downloading their online games — since the
 * date chosen for each player, in its time controls — into `playerGames`. They don't sync (tens of
 * thousands of games made every sync too heavy for a phone): each device downloads its own.
 */
import { db, uid } from '../db/db';
import { getSettings } from '../db/settings';
import { importLichess } from '../lib/importers/lichess';
import { importChessCom } from '../lib/importers/chesscom';
import type { TimeClass } from '../lib/importers/common';
import type { DbLink, GameSource, Player, PlayerGame, StoredGame } from '../lib/types';
import { bucketGames } from '../lib/gamesdb';
import { accountChanges, accountsOf, onlineWindow, siteName, type Account, type Site } from '../lib/players';
import { getBucket, getManifest } from './gamesdb';
import { notePlayerGamesGone, noteSavedPlayerGames } from './scoutGames';
import { friendlyError, errorKind } from '../lib/friendlyError';

type Accounts = Pick<Player, 'lichess' | 'chesscom' | 'alts' | 'dbLinks' | 'since' | 'timeClasses'>;

/**
 * What's been downloaded of a player's account: every game played from `from` to `to` in the time
 * controls `tc` (see Player.covered). Kept on the player, on this device only, as the games are.
 */
interface Covered {
  from: number;
  to?: number;
  tc: TimeClass[];
}
/** Where it was kept before it synced (this device only). */
const legacyKey = (playerId: string, source: Site) => `chess-prep:playerCovered:${playerId}:${source}`;

function getCovered(player: Player, a: Account): Covered | undefined {
  if (player.covered?.[a.key]) return player.covered[a.key];
  if (a.alt) return undefined;
  // The main account's, kept under the site before there were other accounts.
  if (player.covered?.[a.site]) return player.covered[a.site];
  try {
    const raw = localStorage.getItem(legacyKey(player.id, a.site));
    return raw ? (JSON.parse(raw) as Covered) : undefined;
  } catch {
    return undefined;
  }
}

/** Once it's on the player. */
function forgetLegacy(playerId: string, source: Site) {
  try {
    localStorage.removeItem(legacyKey(playerId, source));
  } catch {
    /* fine */
  }
}

const clean = (s: string | undefined) => s?.trim() || undefined;

export async function savePlayer(input: {
  id?: string;
  name: string;
  lichess?: string;
  chesscom?: string;
  alts?: Player['alts'];
  pgn?: string;
  dbLinks?: DbLink[];
  since?: string;
  timeClasses?: TimeClass[];
}): Promise<Player> {
  const old = input.id ? await db.players.get(input.id) : undefined;
  const player: Player = {
    id: old?.id ?? uid(),
    name: input.name.trim(),
    lichess: clean(input.lichess),
    chesscom: clean(input.chesscom),
    alts: cleanAlts(input.alts),
    pgn: clean(input.pgn),
    dbLinks: input.dbLinks?.length ? input.dbLinks : undefined,
    since: input.since ?? old?.since,
    timeClasses: input.timeClasses?.length ? input.timeClasses : old?.timeClasses,
    ...(old?.speedrun !== undefined ? { speedrun: old.speedrun } : {}),
    createdAt: old?.createdAt ?? Date.now(),
  };
  const linkKey = (p?: Player) => (p?.dbLinks ?? []).map((l) => l.id).sort().join(',');
  // An account taken off (or a changed username, a different account): its games go.
  const changes = old ? accountChanges(old, player, old.covered) : undefined;
  if (changes?.covered) player.covered = changes.covered;
  await db.transaction('rw', db.players, db.playerGames, async () => {
    for (const g of changes?.gone ?? []) await dropAccountGames(player.id, g.site, g.accounts);
    // Different database names linked: download their games afresh.
    if (old && linkKey(old) !== linkKey(player)) await db.playerGames.where('[playerId+source]').equals([player.id, 'otb']).delete();
    await db.players.put(player);
  });
  if (changes?.gone?.length || (old && linkKey(old) !== linkKey(player))) notePlayerGamesGone(player.id);
  return player;
}

function cleanAlts(alts: Player['alts']): Player['alts'] {
  const out: NonNullable<Player['alts']> = {};
  for (const [site, names] of Object.entries(alts ?? {}) as [Site, string[]][]) {
    const kept = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
    if (kept.length) out[site] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A player's downloaded games from these accounts (lowercase usernames) of a site. */
export async function dropAccountGames(playerId: string, site: Site, accounts: string[]) {
  const gone = new Set(accounts);
  await db.playerGames
    .where('[playerId+source]')
    .equals([playerId, site])
    .filter((g) => gone.has(g.account))
    .delete();
}

export async function deletePlayer(id: string) {
  await db.transaction('rw', db.players, db.playerGames, db.playerIndex, async () => {
    await db.playerGames.where('playerId').equals(id).delete();
    await db.playerIndex.where('id').between(`${id}|`, `${id}|\uffff`).delete();
    await db.players.delete(id);
  });
  notePlayerGamesGone(id);
}

export interface PlayerRefresh {
  added: number;
  errors: string[];
}

/**
 * A scouted player's game keeps its first moves only: the explorer reads 40 plies and the games list
 * shows a few past that (Lichess and Chess.com have the whole game). Their clocks aren't kept either:
 * a player with tens of thousands of games then takes a third of the room.
 */
export const PLAYER_GAME_PLIES = 60;

/** What a download is doing, for its progress line. */
export interface PlayerProgress {
  source: GameSource;
  /** An online download: the account (`alt`: one of their other accounts). */
  username?: string;
  alt?: boolean;
  /** 'new': games since the last download; 'older': going back in time, newest first; 'db': the games database. */
  pass: 'new' | 'older' | 'db';
  /** Games received so far in this pass. */
  games: number;
  /** Going back: the date of the oldest game received so far. */
  reached?: number;
}

/** "Newer than the last download" starts this much earlier, for games that were still being played. */
const OVERLAP = 6 * 3600_000;
/** Games are saved (and the explorer recounted) in batches this big, or this often. */
const SAVE_EVERY = 1000;
const SAVE_MS = 20_000;

/**
 * Download the player's online games that aren't here yet: newer ones since the last download, then
 * further back, newest first, to the start of their window (since their date, in their time
 * controls). What's been saved is recorded batch by batch, so a download that's stopped, or a page
 * that's closed, carries on from there next time.
 */
export async function refreshPlayerGames(
  player: Player & Accounts,
  opts: { signal?: AbortSignal; onProgress?: (p: PlayerProgress) => void; onSaved?: (added: number) => void } = {},
): Promise<PlayerRefresh> {
  const settings = await getSettings();
  const want = onlineWindow(player, settings.importTimeClasses);
  const tc = want.timeClasses;
  let added = 0;
  const errors: string[] = [];
  const toRows = (games: StoredGame[]): PlayerGame[] =>
    games.map(({ clocks: _clocks, ...g }) => ({ ...g, sans: g.sans.slice(0, PLAYER_GAME_PLIES), id: `${player.id}|${g.id}`, gameId: g.id, playerId: player.id }));
  const store = async (games: StoredGame[]) => {
    const rows = toRows(games);
    await db.playerGames.bulkPut(rows);
    noteSavedPlayerGames(player.id, rows);
    added += rows.length;
    opts.onSaved?.(added);
  };
  for (const acct of accountsOf(player)) {
    const { site: source, username } = acct;
    const started = Date.now();
    let c = await startingCover(player, acct, want);
    /** Save games and what's now covered together (a page closed in between can't claim more). */
    const save = async (games: StoredGame[], next: Covered) => {
      const rows = toRows(games);
      await db.transaction('rw', db.players, db.playerGames, async () => {
        if (rows.length) await db.playerGames.bulkPut(rows);
        const p = await db.players.get(player.id);
        // (Gone if the account was taken off the player meanwhile.)
        if (p && accountsOf(p).some((a) => a.key === acct.key)) {
          const covered = { ...(p.covered ?? {}), [acct.key]: next };
          if (!acct.alt) delete covered[source];
          await db.players.update(player.id, { covered });
        }
      });
      if (rows.length) noteSavedPlayerGames(player.id, rows);
      if (!acct.alt) forgetLegacy(player.id, source);
      added += rows.length;
      c = next;
      if (rows.length) opts.onSaved?.(added);
    };
    const pass = async (kind: 'new' | 'older', since: number, until?: number) => {
      let pending: StoredGame[] = [];
      let savedAt = Date.now();
      let received = 0;
      let reached: number | undefined;
      const flush = async () => {
        if (!pending.length) return;
        const batch = pending;
        pending = [];
        savedAt = Date.now();
        let lo = Infinity;
        let hi = -Infinity;
        for (const g of batch) {
          lo = Math.min(lo, g.playedAt);
          hi = Math.max(hi, g.playedAt);
        }
        // Newer games come oldest first (everything up to the last one is here), older ones newest
        // first (everything from the last one on is here).
        const next: Covered = c
          ? { from: kind === 'older' ? Math.min(c.from, lo) : c.from, to: Math.max(c.to ?? hi, hi), tc }
          : { from: lo, to: hi, tc };
        await save(batch, next);
      };
      const common = {
        username,
        since,
        until,
        order: kind === 'new' ? ('asc' as const) : ('desc' as const),
        timeClasses: tc,
        signal: opts.signal,
        onGames: async (games: StoredGame[]) => {
          pending.push(...games);
          received += games.length;
          if (kind === 'older' && games.length) reached = Math.min(reached ?? Infinity, ...games.map((g) => g.playedAt));
          opts.onProgress?.({ source, username, alt: acct.alt, pass: kind, games: received, reached });
          if (pending.length >= SAVE_EVERY || Date.now() - savedAt >= SAVE_MS) await flush();
        },
      };
      opts.onProgress?.({ source, username, alt: acct.alt, pass: kind, games: 0 });
      try {
        if (source === 'lichess') await importLichess({ ...common, token: settings.lichessToken || undefined });
        else await importChessCom(common);
      } finally {
        // Stopped or not, keep what came.
        await flush();
      }
    };
    try {
      if (c?.to !== undefined) await pass('new', Math.max(want.since, c.to - OVERLAP + 1));
      if (!c) await pass('older', want.since);
      else if (c.from > want.since) await pass('older', want.since, c.from - 1);
      // All of the window is here now.
      await save([], c ? { ...c, from: want.since } : { from: want.since, to: started, tc });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      errors.push(errorKind(e) === 'other' ? `${siteName(source)}${acct.alt ? ` ${username}` : ''}: ${(e as Error).message}` : friendlyError(e, siteName(source)));
    }
  }
  if (player.dbLinks?.length) {
    try {
      await refreshDbGames(player, player.dbLinks, store, (games) => opts.onProgress?.({ source: 'otb', pass: 'db', games }));
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      errors.push(friendlyError(e, 'the games database'));
    }
  }
  return { added, errors };
}

/**
 * What's already downloaded of the account, as far as it still counts: nothing if the time controls
 * now include more, or the window starts after everything downloaded.
 */
async function startingCover(player: Player, a: Account, want: { since: number; timeClasses: TimeClass[] }): Promise<Covered | undefined> {
  const row = (await db.players.get(player.id)) ?? player;
  const c = getCovered(row, a);
  if (!c || want.timeClasses.some((t) => !c.tc.includes(t))) return undefined;
  let to = c.to;
  if (to === undefined) {
    // Saved before downloads went newest first: everything since `from` up to the newest game here.
    const cached = await db.playerGames.where('[playerId+source]').equals([player.id, a.site]).filter((g) => g.account === a.account).toArray();
    to = cached.reduce((m, g) => Math.max(m, g.playedAt), c.from);
  }
  if (want.since > to) return undefined;
  return { from: Math.max(c.from, want.since), to, tc: want.timeClasses };
}

/** A player you can download games for: an online account or a games-database link. */
export const hasSources = (p: Player) => !!(accountsOf(p).length || p.dbLinks?.length);

// ---- Downloads in the background ------------------------------------------------------------------
// One player at a time (Lichess asks for one download at a time), queued, and not tied to the page
// that started them: leaving the Players tab doesn't stop a download.

export interface DownloadState {
  playerId: string;
  name: string;
  running: boolean;
  progress?: PlayerProgress;
  /** Games saved by this download. */
  added: number;
  errors: string[];
}

/** The latest download (running or finished), and the players waiting their turn. */
export interface Downloads {
  current?: DownloadState;
  queued: string[];
}

let downloads: Downloads = { queued: [] };
let ctrl: AbortController | undefined;
let pumping = false;
const listeners = new Set<() => void>();
/** Players brought up to date during this visit (switching back and forth doesn't download again). */
const visited = new Set<string>();

function update(next: Partial<Downloads>) {
  downloads = { ...downloads, ...next };
  listeners.forEach((f) => f());
}
export const getDownloads = () => downloads;
export function onDownloads(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}
/** Whether this player's games are being downloaded, or waiting their turn. */
export const isDownloading = (d: Downloads, playerId: string) => (d.current?.running && d.current.playerId === playerId) || d.queued.includes(playerId);

/** Bring a player's games up to date: once per visit, or `again` (asked for, or their period changed). */
export function downloadPlayerGames(playerId: string, opts: { again?: boolean } = {}) {
  if (!opts.again && visited.has(playerId)) return;
  visited.add(playerId);
  if (isDownloading(downloads, playerId)) return;
  update({ queued: [...downloads.queued, playerId] });
  void pump();
}

/** Stop the download (and the ones waiting). What came is kept; next time it goes on from there. */
export function stopDownloads() {
  update({ queued: [] });
  ctrl?.abort();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (downloads.queued.length) {
      const [id, ...rest] = downloads.queued;
      update({ queued: rest });
      const p = await db.players.get(id);
      if (!p || !hasSources(p)) continue;
      const c = new AbortController();
      ctrl = c;
      let current: DownloadState = { playerId: id, name: p.name, running: true, added: 0, errors: [] };
      const set = (x: Partial<DownloadState>) => update({ current: (current = { ...current, ...x }) });
      set({});
      try {
        const r = await refreshPlayerGames(p, { signal: c.signal, onProgress: (progress) => set({ progress }), onSaved: (added) => set({ added }) });
        set({ running: false, progress: undefined, errors: r.errors });
      } catch (e) {
        set({ running: false, progress: undefined, errors: (e as Error).name === 'AbortError' ? [] : [friendlyError(e, 'Lichess or Chess.com')] });
      }
    }
  } finally {
    ctrl = undefined;
    pumping = false;
  }
}

/** At start-up: go on with downloads that didn't get to the start of their player's window. */
export async function resumePlayerDownloads() {
  const settings = await getSettings();
  for (const p of await db.players.toArray()) {
    const want = onlineWindow(p, settings.importTimeClasses);
    const unfinished = accountsOf(p).some((a) => {
      const c = getCovered(p, a);
      return !!c && c.from > want.since && want.timeClasses.every((t) => c.tc.includes(t));
    });
    if (unfinished) downloadPlayerGames(p.id);
  }
}

/** Games of the linked database players — again only when a new release of the database is out. */
async function refreshDbGames(player: Player, links: DbLink[], store: (g: StoredGame[]) => Promise<void>, progress: (n: number) => void) {
  const { release } = await getManifest();
  const cached = await db.playerGames.where('[playerId+source]').equals([player.id, 'otb']).toArray();
  if (cached.some((g) => g.account !== `lgb:${release}`)) {
    await db.playerGames.where('[playerId+source]').equals([player.id, 'otb']).delete();
    notePlayerGamesGone(player.id);
    cached.length = 0;
  }
  const have = new Set(cached.map((g) => g.gameId.split(':')[1]));
  let n = 0;
  for (const link of links) {
    if (have.has(String(link.id))) continue;
    const { bucket, release: r } = await getBucket(link.id);
    const games = bucketGames(bucket, [link.name, link.id], r);
    await store(games);
    n += games.length;
    progress(n);
  }
}
