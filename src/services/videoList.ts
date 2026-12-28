/**
 * Your video list on this device: read from the program on your computer that keeps it, kept in a database of its own,
 * and synced through your Tabiya account as a file of its own, apart from the rest of your data.
 *
 * - **The program** answers at PROGRAM, on this computer only, once you've pressed Connect (the browser asks whether
 *   Tabiya may reach this computer). Tabiya asks it for the videos it doesn't have yet, whenever the Videos pane opens.
 *   With the program closed, the copy kept here still works.
 * - **The database** ('tabiya-videos') is never part of the training data's sync or of backups: a pack of positions per
 *   100 videos, the thumbnails, and on a computer the positions of its lessons (services/lessons).
 * - **The account's file** (`?file=videos`, src/worker/account.ts) holds the same packs. A device without the program
 *   downloads the packs that changed when its Videos pane opens, and a pack's thumbnails when one of them is shown. A
 *   device that added videos uploads the packs that changed. A lesson (a video that asks you to solve something) is a
 *   group of its own, and only comes down when it's opened.
 */
import Dexie, { type EntityTable } from 'dexie';
import { useSyncExternalStore } from 'react';
import { addVideos, openPack, openThumbs, packThumbs, packVideos, readVideo, unpackVideos, type Pack, type PackedVideo, type ProgramVideo } from '../lib/videoList';
import { chunkKey, type AccountManifest } from '../worker/account';
import { AccountError, base64url, batches, call } from './account';
import { accountSession } from './cloudSync';
import { fromBase64, toBase64 } from './syncFiles';
import { friendlyError } from '../lib/friendlyError';

/** Where the program answers (only this computer can reach it). */
export const PROGRAM = 'http://127.0.0.1:47614';
/** The first question may wait for your answer to the browser; after that nothing on this computer takes long. */
const ASK_MS = 120_000;
const PROGRAM_MS = 20_000;
/** Opening the pane again sooner than this asks nobody. */
const AGAIN_MS = 60_000;

/** A pack of positions (`p0`, `p1`, …), gzipped. */
interface PackRow {
  n: number;
  hash: string;
  data: Uint8Array<ArrayBuffer>;
}
interface ThumbRow {
  id: string;
  /** Empty: there is none. */
  data: Uint8Array<ArrayBuffer>;
}
/** A lesson's positions, as the program sent them: JSON, gzipped. */
interface LessonRow {
  id: string;
  read: number;
  hash: string;
  data: Uint8Array<ArrayBuffer>;
}
interface MetaRow {
  key: string;
  value: unknown;
}

export type VideoListDB = Dexie & {
  packs: EntityTable<PackRow, 'n'>;
  thumbs: EntityTable<ThumbRow, 'id'>;
  lessons: EntityTable<LessonRow, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};

export function openVideoListDb(name = 'tabiya-videos'): VideoListDB {
  const d = new Dexie(name) as VideoListDB;
  // (Version 1 was the index of YouTube's API, taken out with everything it had stored.)
  d.version(1).stores({ channels: 'id, ref', videos: 'id, channelId, publishedAt, fetchedAt', playlists: 'id', meta: 'key' });
  d.version(2)
    .stores({ channels: null, videos: null, playlists: null, packs: 'n', thumbs: 'id', meta: 'key' })
    .upgrade((tx) => tx.table('meta').clear());
  d.version(3).stores({ lessons: 'id' });
  return d;
}

export const videoListDb: VideoListDB = openVideoListDb();

/** What's noted beside the list. */
interface Notes {
  /** This browser reads the program on this computer. */
  program?: boolean;
  /** The newest video taken from it (its `read`). */
  last?: number;
  /** Every video taken from it came with its structures and endgames (lists from before 2026-12-27 are read once more). */
  kinds?: boolean;
  /** The account's file as last read or written here: whose, its version and its packs' hashes. */
  synced?: { account: string; version: string | null; packs: Record<string, string> };
  /** Something here isn't in the account yet. */
  dirty?: boolean;
  /** When anything was last added. */
  updatedAt?: number;
}
const NOTES = 'notes';
const notesOf = async (d: VideoListDB) => ((await d.meta.get(NOTES))?.value as Notes | undefined) ?? {};
const note = (d: VideoListDB, patch: Partial<Notes>) =>
  d.transaction('rw', d.meta, async () => void (await d.meta.put({ key: NOTES, value: { ...(await notesOf(d)), ...patch } })));

// ───────────────────────── bytes ─────────────────────────

const through = async (b: BlobPart, s: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer());
const gzip = (b: Uint8Array<ArrayBuffer>) => through(b, new CompressionStream('gzip'));
const gunzip = (b: Uint8Array<ArrayBuffer>) => through(b, new DecompressionStream('gzip'));
const hashOf = async (b: Uint8Array<ArrayBuffer>) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', b)).subarray(0, 16));
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

// ───────────────────────── what the page sees ─────────────────────────

export interface VideoListState {
  /** The packs, opened; undefined until they're read. */
  packs?: readonly Pack[];
  /** This browser reads the program on this computer. */
  program: boolean;
  /** Reading or syncing, in a few words. */
  busy?: string;
  /** The program couldn't be reached, or the account; the list here still works. */
  problem?: string;
  updatedAt?: number;
}

let state: VideoListState = { program: false };
const listeners = new Set<() => void>();
function set(patch: Partial<VideoListState>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}
let loading: Promise<void> | undefined;

/** The list as it is on this device, read once and kept while the app is open. */
export function useVideoList(): VideoListState {
  const s = useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => state,
  );
  if (!s.packs) loading ??= load(videoListDb).catch(() => set({ packs: [] }));
  return s;
}

/** Packs already opened, by their hash: a night's new videos open one pack again, not the whole list. */
const opened = new Map<string, Pack>();
async function openRow(r: PackRow): Promise<Pack> {
  let p = opened.get(r.hash);
  if (!p) opened.set(r.hash, (p = openPack(await gunzip(r.data))));
  return p;
}
async function openRows(rows: readonly PackRow[]): Promise<Pack[]> {
  const out: Pack[] = [];
  for (const r of rows) out[r.n] = await openRow(r);
  // (A number missing would leave a hole: there's none to look in there.)
  return Array.from(out, (p) => p ?? openPack(packVideos([])));
}

async function load(d: VideoListDB) {
  const notes = await notesOf(d);
  const rows = await d.packs.toArray();
  const packs = await openRows(rows);
  const kept = new Set(rows.map((r) => r.hash));
  for (const h of opened.keys()) if (!kept.has(h)) opened.delete(h);
  // (Nothing new: the same packs, so nothing on the page works itself out again.)
  const same = state.packs?.length === packs.length && packs.every((p, i) => p === state.packs![i]);
  set({ packs: same ? state.packs : packs, program: !!notes.program, updatedAt: notes.updatedAt });
}

// ───────────────────────── the program ─────────────────────────

export class NoAnswer extends Error {}

/** Does this browser read the program on this computer (Connect was pressed here)? */
export const programConnected = async (d: VideoListDB = videoListDb) => !!(await notesOf(d)).program;

/** Ask it something. A 404 comes back as it is (it doesn't have that, or it's an older one). */
export async function ask(path: string, ms = PROGRAM_MS): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${PROGRAM}${path}`, { signal: AbortSignal.timeout(ms), cache: 'no-store' });
  } catch {
    throw new NoAnswer('Nothing on this computer answered. Open the program that keeps your video list, and allow it when the browser asks.');
  }
  if (res.status === 503) throw new NoAnswer('The program on this computer is busy with its list. Try again in a minute.');
  if (!res.ok && res.status !== 404) throw new NoAnswer(`The program on this computer refused (${res.status}).`);
  return res;
}
const askJson = async <T>(path: string, ms?: number): Promise<T> => {
  const res = await ask(path, ms);
  try {
    if (!res.ok) throw new Error();
    return (await res.json()) as T;
  } catch {
    throw new NoAnswer('Something on this computer answered, but not with a video list.');
  }
};

/** The videos the program has and this device doesn't, into the list. Gives how many. */
export async function readProgram(d: VideoListDB, onStep: (s: string) => void = () => {}, firstMs?: number): Promise<number> {
  const { last = 0, kinds } = await notesOf(d);
  const list = await askJson<{ format: number; videos: number; last: number }>('/v1/list', firstMs);
  if (list.format !== 1) throw new NoAnswer('The program on this computer and Tabiya don’t understand each other. Update both.');
  let after = last;
  let got = 0;
  // (The program's list started over: what's here stays, and all of it is read again.)
  if (list.last < last || !kinds) after = 0;
  const packs = await openRows(await d.packs.toArray());
  while (list.last > after) {
    onStep(got ? `Reading your video list: ${got} new` : 'Reading your video list');
    const page = await askJson<{ videos: ProgramVideo[]; more: boolean }>(`/v1/videos?after=${after}`);
    if (!page.videos.length) break;
    const videos: PackedVideo[] = [];
    for (const v of page.videos) {
      videos.push(readVideo(v));
      await pause(); // (each is a few hundred moves to work out)
    }
    const thumbs = await Promise.all(videos.map(async (v): Promise<ThumbRow> => {
      const res = await ask(`/v1/thumb/${encodeURIComponent(v.id)}`);
      return { id: v.id, data: res.ok ? new Uint8Array(await res.arrayBuffer()) : new Uint8Array(0) };
    }));
    after = page.videos[page.videos.length - 1].read;
    await put(d, videos, thumbs, { last: after }, packs);
    got += videos.length;
    if (!page.more) break;
  }
  if (!kinds) await note(d, { kinds: true });
  return got;
}

/** Videos into the list on this device: the packs they change are made again. */
async function put(d: VideoListDB, videos: readonly PackedVideo[], thumbs: readonly ThumbRow[], notes: Partial<Notes>, packs?: Pack[]) {
  packs ??= await openRows(await d.packs.toArray());
  const changed = addVideos(packs, videos);
  const rows: PackRow[] = [];
  for (const [n, list] of changed) {
    const bytes = packVideos(list);
    packs[n] = openPack(bytes);
    rows.push({ n, hash: await hashOf(bytes), data: await gzip(bytes) });
  }
  const now = Date.now();
  await d.transaction('rw', d.packs, d.thumbs, d.meta, async () => {
    await d.packs.bulkPut(rows);
    await d.thumbs.bulkPut([...thumbs]);
    await note(d, { ...notes, ...(rows.length ? { dirty: true, updatedAt: now } : {}) });
  });
}

/** So many lessons, the last read, go to your other devices (each is a group in the account's file, which holds 3,000). */
export const LESSONS_KEPT = 1000;

/**
 * The positions of the lessons the program has (`names`), kept here so they go to the account with the list: those read since the
 * last look, each asked for with `get`. Gives how many came.
 */
export async function keepLessons(d: VideoListDB, names: readonly { id: string; read: number }[], get: (id: string) => Promise<object | undefined>, onStep: (s: string) => void = () => {}): Promise<number> {
  const want = [...names].sort((a, b) => b.read - a.read).slice(0, LESSONS_KEPT);
  const had = new Map((await d.lessons.toArray()).map((r) => [r.id, r.read]));
  const fresh = want.filter((n) => (had.get(n.id) ?? -1) < n.read);
  let got = 0;
  let failed: unknown;
  for (const n of fresh) {
    onStep(fresh.length > 5 ? `Reading your lessons: ${got} of ${fresh.length}` : 'Reading your lessons');
    // (One it can't give doesn't keep the others: said once they're in.)
    const lesson = await get(n.id).catch((e: unknown) => void (failed ??= e));
    if (!lesson) continue;
    const bytes = new TextEncoder().encode(JSON.stringify(lesson));
    const row = { id: n.id, read: n.read, hash: await hashOf(bytes), data: await gzip(bytes) };
    await d.transaction('rw', d.lessons, d.meta, async () => {
      await d.lessons.put(row);
      await note(d, { dirty: true });
    });
    got++;
  }
  // (An empty answer is a program that started over: what's here stays.)
  const kept = new Set(want.map((n) => n.id));
  if (kept.size) await d.lessons.bulkDelete([...had.keys()].filter((id) => !kept.has(id)));
  if (failed) throw failed;
  return got;
}

/** A lesson's positions, from this device or your account. Undefined when neither has it; throws when the account can't be asked. */
export async function lessonKept(id: string, d: VideoListDB = videoListDb, session = accountSession()?.session): Promise<unknown> {
  const open = async (data: Uint8Array<ArrayBuffer>) => JSON.parse(new TextDecoder().decode(await gunzip(data))) as unknown;
  const row = await d.lessons.get(id);
  if (row) return open(row.data);
  if (!session) return undefined;
  const group = lessonGroup(id);
  // (By the manifest as last read; if it isn't in there, or has changed since, by the newest.)
  for (const again of [false, true]) {
    if (again) {
      const head: Head = await call<Head>(session, 'head', { query: FILE });
      if (head.manifest) shown = { session, manifest: head.manifest };
    }
    if (shown?.session !== session || !shown.manifest.groups[group]) continue;
    try {
      return await open((await download(session, shown.manifest, [group])).get(group)!);
    } catch (e) {
      if (again || !(e instanceof AccountError && e.status === 409)) throw e;
    }
  }
  return undefined;
}

// ───────────────────────── the account's file ─────────────────────────

const FILE = { file: 'videos' };
/** A group goes up in pieces of at most this many characters (a big one is a hundred thumbnails). */
const PIECE_CHARS = 4_000_000;
type Groups = AccountManifest['groups'];
interface Head {
  version: string | null;
  manifest?: AccountManifest;
}

/** The groups' data from the account, by group. */
async function download(session: string, m: AccountManifest, groups: readonly string[]): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const keysOf = (g: string) => Array.from({ length: m.groups[g]?.n ?? 0 }, (_, i) => chunkKey(g, m.groups[g].h, i));
  const pieces = new Map<string, string>();
  let rest = groups.flatMap(keysOf);
  while (rest.length) {
    const r = await call<{ chunks: Record<string, string>; missing: string[]; more: string[] }>(session, 'get', { body: { keys: rest }, query: FILE });
    if (r.missing.length || r.more.length >= rest.length) throw new AccountError('Your video list changed while it was being read. Try again in a moment.', 409);
    for (const [k, v] of Object.entries(r.chunks)) pieces.set(k, v);
    rest = r.more;
  }
  return new Map(groups.flatMap((g) => (m.groups[g] ? [[g, fromBase64(keysOf(g).map((k) => pieces.get(k)!).join(''))] as const] : [])));
}

/** The account's manifest as last read, for the thumbnails (asked for as they're shown). */
let shown: { session: string; manifest: AccountManifest } | undefined;

const isPack = (g: string) => g[0] === 'p';
const isThumbs = (g: string) => g[0] === 't';
const isLesson = (g: string) => g.startsWith('l.');
const lessonGroup = (id: string) => `l.${id}`;
const packHashes = (g: Groups) => Object.fromEntries(Object.entries(g).flatMap(([k, v]) => (isPack(k) ? [[k, v.h]] : [])));

/**
 * This device's list and the account's, made the same. A device that only reads takes the account's packs as they are; one
 * that added videos puts the account's other videos in with its own (each at its newest reading) and uploads what changed.
 */
export async function syncVideoList(d: VideoListDB, session: string, onStep: (s: string) => void = () => {}): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await syncOnce(d, session, onStep);
    } catch (e) {
      // Another computer saved meanwhile (or a piece had gone): look again.
      if (!(e instanceof AccountError && e.status === 409 && attempt < 3)) throw e;
    }
  }
}

async function syncOnce(d: VideoListDB, session: string, onStep: (s: string) => void) {
  const account = session.split('.')[0];
  const notes = await notesOf(d);
  const mine = notes.synced?.account === account ? notes.synced : undefined;
  const rows = await d.packs.toArray();
  // (The manifest comes along unless this device has it already.)
  const known = !notes.dirty && mine?.version && shown?.session === session ? { known: mine.version } : undefined;
  const head = await call<Head>(session, 'head', { query: { ...FILE, ...known } });
  if (known && head.version === known.known) return;
  if (head.manifest) shown = { session, manifest: head.manifest };
  const theirs: Groups = head.manifest?.groups ?? {};

  // Deleted on another device: here too, and Connect gets it all from the program again.
  if (mine && Object.keys(mine.packs).length && head.version && !Object.keys(theirs).some(isPack)) {
    await d.transaction('rw', [d.packs, d.thumbs, d.lessons, d.meta], async () => {
      await Promise.all([d.packs.clear(), d.thumbs.clear(), d.lessons.clear(), d.meta.clear()]);
      await note(d, { synced: { account, version: head.version, packs: {} } });
    });
    return;
  }
  // What this device has goes up when it added something, or when the account has no list yet. (A list that came from
  // another account stays that account's: only the program's is put in with this one's.)
  const add = !!notes.dirty || (rows.length > 0 && (mine ? head.version === null : !notes.synced || !!notes.program));

  const has = new Map(rows.map((r) => [`p${r.n}`, r.hash]));
  const need = Object.keys(theirs).filter((g) => isPack(g) && theirs[g].h !== has.get(g) && (!add || theirs[g].h !== mine?.packs[g]));
  if (need.length) onStep(need.length > 5 ? 'Getting your video list' : 'Getting what’s new on your video list');
  const got = head.manifest ? await download(session, head.manifest, need) : new Map<string, Uint8Array<ArrayBuffer>>();
  if (!add) {
    await d.transaction('rw', d.packs, d.meta, async () => {
      await d.packs.bulkDelete(rows.filter((r) => !theirs[`p${r.n}`]).map((r) => r.n));
      await d.packs.bulkPut([...got].map(([g, data]) => ({ n: Number(g.slice(1)), hash: theirs[g].h, data })));
      await note(d, { synced: { account, version: head.version, packs: packHashes(theirs) }, ...(got.size ? { updatedAt: head.manifest!.savedAt } : {}) });
    });
    return;
  }
  const videos: PackedVideo[] = [];
  for (const [g, data] of got) videos.push(...unpackVideos(await openRow({ n: 0, hash: theirs[g].h, data })));
  if (videos.length) await put(d, videos, [], {});

  // Up: the packs that changed, each with its thumbnails.
  onStep('Syncing your video list');
  const now = await d.packs.toArray();
  const groups: Groups = {};
  const upload = new Map<string, string>();
  const send = (g: string, h: string, data: Uint8Array) => {
    const text = toBase64(data);
    const n = Math.ceil(text.length / PIECE_CHARS);
    groups[g] = { enc: 'gzip-base64', h, n };
    for (let i = 0; i < n; i++) upload.set(chunkKey(g, h, i), text.slice(i * PIECE_CHARS, (i + 1) * PIECE_CHARS));
  };
  let looked = false;
  for (const r of now) {
    const [p, t] = [`p${r.n}`, `t${r.n}`];
    if (theirs[p]?.h === r.hash && theirs[t]) {
      groups[p] = theirs[p];
      groups[t] = theirs[t];
      continue;
    }
    send(p, r.hash, r.data);
    const ids = (await openRow(r)).videos.map((v) => v.id);
    let pictures = await d.thumbs.bulkGet(ids);
    // (Another computer's videos: their pictures are in the account, in whichever pack it had them.)
    if (!looked && pictures.some((x) => !x)) {
      looked = true;
      if (head.manifest) await takeThumbs(d, session, head.manifest, Object.keys(theirs).filter(isThumbs));
      pictures = await d.thumbs.bulkGet(ids);
    }
    const thumbs = packThumbs(pictures.flatMap((x) => (x?.data.length ? [[x.id, x.data] as [string, Uint8Array]] : [])));
    send(t, await hashOf(thumbs), await gzip(thumbs));
  }
  // The lessons kept here, and another computer's as they are.
  const lessons = await d.lessons.toArray();
  for (const r of lessons) {
    const g = lessonGroup(r.id);
    // (Another computer may have read it again since: the newer reading stays.)
    if (theirs[g]?.h === r.hash || (theirs[g]?.read ?? 0) > r.read) groups[g] = theirs[g];
    else {
      send(g, r.hash, r.data);
      groups[g].read = r.read;
    }
  }
  const others = Object.keys(theirs).filter((g) => isLesson(g) && !groups[g]);
  for (const g of others.slice(0, Math.max(0, LESSONS_KEPT - lessons.length))) groups[g] = theirs[g];
  const manifest: AccountManifest = { format: 1, savedAt: Date.now(), groups };
  let version = head.version;
  if (upload.size || Object.keys(groups).length !== Object.keys(theirs).length) {
    const all = batches(upload, PIECE_CHARS);
    const inline = all.pop() ?? [];
    for (const b of all) await call(session, 'put', { body: { chunks: Object.fromEntries(b) }, query: FILE });
    version = (await call<{ version: string }>(session, 'write', { body: { expected: head.version, manifest, chunks: Object.fromEntries(inline) }, query: FILE })).version;
    shown = { session, manifest };
  }
  await note(d, { synced: { account, version, packs: packHashes(groups) }, dirty: false });
}

async function takeThumbs(d: VideoListDB, session: string, m: AccountManifest, groups: readonly string[]) {
  for (const data of (await download(session, m, groups)).values()) {
    const all = openThumbs(await gunzip(data));
    const had = new Set((await d.thumbs.bulkGet(all.map(([id]) => id))).flatMap((r) => (r ? [r.id] : [])));
    await d.thumbs.bulkPut(all.filter(([id]) => !had.has(id)).map(([id, data]) => ({ id, data })));
  }
}

// ───────────────────────── thumbnails, as they're shown ─────────────────────────

const urls = new Map<string, string | null>();
const fetching = new Map<string, Promise<void>>();

function urlOf(data: Uint8Array): string | null {
  if (!data.length) return null;
  const webp = String.fromCharCode(...data.subarray(8, 12)) === 'WEBP';
  return URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: webp ? 'image/webp' : 'image/jpeg' }));
}

/** A thumbnail already read (null: there's none), so a list seen before shows its pictures at once. */
export const thumbNow = (id: string): string | null | undefined => urls.get(id);

/** A video's thumbnail: from this device, else its pack's thumbnails come from the account once. */
export async function thumbOf(id: string, d: VideoListDB = videoListDb): Promise<string | null> {
  const had = urls.get(id);
  if (had !== undefined) return had;
  let row = await d.thumbs.get(id);
  if (!row) {
    const n = state.packs?.findIndex((p) => p.videos.some((v) => v.id === id)) ?? -1;
    const at = shown;
    const group = `t${n}`;
    if (n >= 0 && at?.manifest.groups[group]) {
      if (!fetching.has(group)) fetching.set(group, takeThumbs(d, at.session, at.manifest, [group]).catch(() => {}).finally(() => fetching.delete(group)));
      await fetching.get(group);
      row = await d.thumbs.get(id);
    }
  }
  if (!row) return null; // (offline, or it's gone: asked again next time)
  const again = urls.get(id);
  if (again !== undefined) return again;
  const url = urlOf(row.data);
  urls.set(id, url);
  return url;
}

// ───────────────────────── keeping it up to date ─────────────────────────

let running: Promise<void> | undefined;
let checked = 0;

/** One at a time, across tabs too. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? (locks.request('tabiya-video-list', fn) as Promise<T>) : fn();
}

/**
 * Look for new videos: in the program on this computer (once connected), then in your account. `connect`: you pressed
 * Connect, so the program has to answer.
 */
export function updateVideoList(opts: { connect?: boolean; now?: boolean } = {}): Promise<void> {
  if (running) return opts.connect ? running.then(() => updateVideoList(opts)) : running;
  if (!opts.connect && !opts.now && Date.now() - checked < AGAIN_MS) return Promise.resolve();
  checked = Date.now();
  const d = videoListDb;
  running = withLock(async () => {
    const step = (busy: string) => set({ busy });
    const program = opts.connect || (await notesOf(d)).program;
    let problem: string | undefined;
    set({ busy: opts.connect ? 'Looking for it on this computer' : state.busy, problem: undefined });
    try {
      if (program) {
        try {
          await readProgram(d, step, opts.connect ? ASK_MS : undefined);
          if (opts.connect) await note(d, { program: true });
          // (A lesson it couldn't give is asked for again next time: what came goes to the account all the same.)
          await keepLessons(d, ...(await lessonsToKeep()), step).catch((e: unknown) => {
            if (opts.connect || opts.now) problem = friendlyError(e, 'the program on your computer');
          });
        } catch (e) {
          // (Closed is how it often is: only said when you asked.)
          if (!(e instanceof NoAnswer)) throw e;
          if (opts.connect || opts.now) problem = e.message;
        }
      }
      const session = accountSession()?.session;
      if (session) await syncVideoList(d, session, step);
    } catch (e) {
      if (!(e instanceof AccountError && e.status === 0) || opts.now || opts.connect) problem = friendlyError(e, 'Tabiya’s server');
    }
    await load(d).catch(() => undefined);
    set({ busy: undefined, problem });
  }).finally(() => {
    running = undefined;
  });
  return running;
}

/** The lessons the program has now, and how to ask it for one. (The lessons' own code comes when it's needed: it's a page's.) */
async function lessonsToKeep(): Promise<[{ id: string; read: number }[], (id: string) => Promise<object | undefined>]> {
  const { readLessons, moreNow, lessonFromProgram } = await import('./lessons');
  await readLessons();
  return [await moreNow(), lessonFromProgram];
}

/** Stop reading the program on this computer. The list stays. */
export async function disconnectProgram(d: VideoListDB = videoListDb) {
  await note(d, { program: false });
  set({ program: false, problem: undefined });
}

/** The list goes from this device ("Delete all data"). */
export async function clearVideoList(d: VideoListDB = videoListDb) {
  await d.transaction('rw', [d.packs, d.thumbs, d.lessons, d.meta], async () => {
    await d.packs.clear();
    await d.thumbs.clear();
    await d.lessons.clear();
    await d.meta.clear();
  });
  for (const u of urls.values()) if (u) URL.revokeObjectURL(u);
  urls.clear();
  shown = undefined;
  checked = 0;
  set({ packs: [], program: false, busy: undefined, problem: undefined, updatedAt: undefined });
}

/** The list goes from this device and from your account, so from your other devices as they look. */
export async function deleteVideoList(d: VideoListDB = videoListDb) {
  if (running) await running.catch(() => {});
  await withLock(async () => {
    const session = accountSession()?.session;
    if (session) {
      const { version } = await call<Head>(session, 'head', { query: { ...FILE, manifest: '0' } });
      if (version) await call(session, 'write', { body: { expected: version, manifest: { format: 1, savedAt: Date.now(), groups: {} } satisfies AccountManifest }, query: FILE });
    }
    await clearVideoList(d);
  });
}
