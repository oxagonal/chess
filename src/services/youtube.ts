/**
 * The video finder's index of YouTube videos: the channels you chose, every upload's title,
 * description (trimmed), tags, chapters and length, read with YouTube's official Data API v3. Nothing
 * is downloaded or scraped from YouTube's pages: only the API's answers.
 *
 * Two ways to the API (`youtubeAccess`): your own API key, called straight from the browser, or, once
 * you're signed in with Lichess, Tabiya's shared key through the site's server (/api/yt/…,
 * src/worker/ytProxy.ts), which allows each user SHARED_USER_DAILY units a day. Your own key comes first
 * when you have one: it's your own quota and needs no sign-in, and it leaves the shared quota to those
 * without one.
 *
 * The index is a database of its own ('tabiya-videos'), never synced and not in backups: it can be
 * read again, and each device keeps its own. YouTube's rules let a client keep what the API returns
 * for 30 days at most, then refresh or delete it: each update refreshes what's older than 25 days
 * (50 videos per unit), and what's older than 30 days is dropped.
 *
 * Quota: 10,000 units a day per Google Cloud project. A channel's list of uploads costs 1 unit per 50
 * videos, their details 1 more; a search costs 100, so it's only an extra you ask for.
 */
import Dexie, { type EntityTable } from 'dexie';
import { getSettings, type AppSettings, type SpeedrunSeries } from '../db/settings';
import type { VideoDoc } from '../lib/videoMatch';
import { parseChannelRef, parseChapters, parseGameLinks, parseIsoDuration, parsePlaylistRef, trimDescription, type GameLink } from '../lib/videoText';
import { friendlyError } from '../lib/friendlyError';

export interface ChannelRow {
  /** The channel id (UC…). */
  id: string;
  /** How it's written in your list (a handle, an id, an address). */
  ref: string;
  title: string;
  /** Its handle (@gmnaroditsky), from the API. */
  handle?: string;
  thumb?: string;
  /** Its uploads playlist (UU…). */
  uploads: string;
  fetchedAt: number;
  /** Every upload is in the index; else going back through them stopped at `resume` (a page token). */
  complete: boolean;
  resume?: string;
}

export interface VideoRow extends VideoDoc {
  gameLinks: GameLink[];
  /** A live stream's recording: when it ran (epoch ms). */
  live?: { start: number; end?: number };
  /** When the API was last asked about it. */
  fetchedAt: number;
}

export interface PlaylistRow {
  id: string;
  videoIds: string[];
  fetchedAt: number;
}

interface MetaRow {
  key: string;
  value: unknown;
}

/** A channel in your list that couldn't be found, by how it's written there. */
interface Problem {
  ref: string;
  message: string;
}

export type VideoDB = Dexie & {
  channels: EntityTable<ChannelRow, 'id'>;
  videos: EntityTable<VideoRow, 'id'>;
  playlists: EntityTable<PlaylistRow, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};

export function openVideoDb(name = 'tabiya-videos'): VideoDB {
  const d = new Dexie(name) as VideoDB;
  d.version(1).stores({ channels: 'id, ref', videos: 'id, channelId, publishedAt, fetchedAt', playlists: 'id', meta: 'key' });
  return d;
}

/** The index. Not the app's database: it never syncs. */
export const videoDb: VideoDB = openVideoDb();

const API = 'https://www.googleapis.com/youtube/v3';
const DAY = 86_400_000;
/** Refreshed when older than this, dropped when older than KEEP (YouTube's 30 days). */
const REFRESH_AFTER = 25 * DAY;
const KEEP = 30 * DAY;
/** A Google Cloud project's daily quota, and how much of it an update may use. */
export const DAILY_QUOTA = 10_000;
const BUDGET = 9_000;
/** Tabiya's shared key: where it's reached, and each user's units a day (src/worker/ytBudget.ts says so too). */
const PROXY = '/api/yt';
export const SHARED_USER_DAILY = 1_000;
export const SHARED_USER_SEARCHES = 3;

/** Suggested channels (handles): educational ones, speedruns included. */
export const SUGGESTED_CHANNELS = ['@danielnaroditskyGM', '@GothamChess', '@eric-rosen', '@GMHikaru', '@HangingPawns', '@STLChessClub'];

// ───────────────────────── quota ─────────────────────────

/** Today's date where YouTube's quota resets (midnight Pacific time). */
export function quotaDay(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export async function quotaUsedToday(d: VideoDB = videoDb, now = Date.now()): Promise<number> {
  const q = (await d.meta.get('quota'))?.value as { day: string; units: number } | undefined;
  return q?.day === quotaDay(now) ? q.units : 0;
}

/** Today's use of the shared key, all your devices together, as its server last said. */
export async function sharedUsedToday(d: VideoDB = videoDb, now = Date.now()): Promise<{ used: number; budget: number } | undefined> {
  const q = (await d.meta.get('shared'))?.value as { day: string; used: number; budget: number } | undefined;
  return q?.day === quotaDay(now) ? { used: q.used, budget: q.budget } : undefined;
}

async function spend(d: VideoDB, units: number) {
  await d.transaction('rw', d.meta, async () => {
    const used = await quotaUsedToday(d);
    await d.meta.put({ key: 'quota', value: { day: quotaDay(), units: used + units } });
  });
}

/** Bumped whenever the videos change, so what's matched against them is read again. */
async function bump(d: VideoDB) {
  const v = ((await d.meta.get('version'))?.value as number | undefined) ?? 0;
  await d.meta.put({ key: 'version', value: v + 1 });
}

// ───────────────────────── the API ─────────────────────────

export class YouTubeError extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'YouTubeError';
  }
}

/** The shared key's own refusals (src/worker/ytProxy.ts): their message is already in plain words. */
const SHARED_REASONS = new Set([
  'notAllowed',
  'sharedKeyMissing',
  'signInRequired',
  'signInExpired',
  'signInRefused',
  'lichessDown',
  'lichessBusy',
  'userBudget',
  'searchBudget',
  'sharedBudget',
  'budgetDown',
  'youtubeDown',
]);
/** Refusals that mean "today's budget is used up": an update stops and carries on tomorrow. */
const OUT_OF_BUDGET = new Set(['userBudget', 'sharedBudget']);
const SHARED_UNAVAILABLE = 'Tabiya’s shared YouTube key isn’t available on this site. Add your own key in Settings → YouTube videos.';

/** YouTube's error reasons in plain words (`shared`: the answer came through Tabiya's shared key). */
function plainError(reason: string, status: number, message: string, shared = false): string {
  if (shared) {
    if (SHARED_REASONS.has(reason) && message) return message;
    switch (reason) {
      case 'quotaExceeded':
      case 'dailyLimitExceeded':
        return 'Tabiya’s shared YouTube key has used up today’s quota. It carries on after midnight Pacific time, or add your own key.';
      case 'keyInvalid':
      case 'API_KEY_INVALID':
      case 'ipRefererBlocked':
      case 'API_KEY_HTTP_REFERRER_BLOCKED':
      case 'accessNotConfigured':
      case 'SERVICE_DISABLED':
      case 'API_KEY_SERVICE_BLOCKED':
        return `Tabiya’s shared YouTube key isn’t working right now (${reason}). Your own key would work meanwhile.`;
    }
  }
  switch (reason) {
    case 'quotaExceeded':
    case 'dailyLimitExceeded':
    case 'rateLimitExceeded':
      return 'Today’s YouTube quota is used up. It resets at midnight Pacific time.';
    case 'keyInvalid':
    case 'API_KEY_INVALID':
      return 'The API key isn’t valid. Check that it was copied whole.';
    case 'ipRefererBlocked':
    case 'API_KEY_HTTP_REFERRER_BLOCKED':
      return `The key doesn’t allow this site’s address. Add ${typeof location !== 'undefined' ? location.origin : 'the site'}/* to its website restrictions in Google Cloud.`;
    case 'accessNotConfigured':
    case 'SERVICE_DISABLED':
      return 'The YouTube Data API v3 isn’t turned on in the key’s Google Cloud project (APIs & Services → Library).';
    case 'API_KEY_SERVICE_BLOCKED':
      return 'The key’s API restrictions don’t include the YouTube Data API v3.';
    case 'channelNotFound':
    case 'playlistNotFound':
      return 'Not found on YouTube.';
    default:
      return `YouTube answered ${status}${message ? `: ${message}` : ''}`;
  }
}

/** Your own API key, or the Lichess sign-in that lets you use Tabiya's shared key. */
export type YouTubeAccess = { key: string } | { sharedToken: string };

/**
 * How this device reaches the API: your own key when you've added one, else the shared key once
 * you're signed in with Lichess; nothing without either.
 */
export function youtubeAccess(s: Pick<AppSettings, 'youtubeApiKey' | 'lichessToken'>): YouTubeAccess | undefined {
  if (s.youtubeApiKey) return { key: s.youtubeApiKey };
  if (s.lichessToken) return { sharedToken: s.lichessToken };
  return undefined;
}

/** What the shared key's server is sent to know who you are. */
const sharedAuth = (token: string) => ({ Authorization: `Bearer ${token}` });

export type ApiOptions = YouTubeAccess & {
  signal?: AbortSignal;
  db?: VideoDB;
};

async function errorOf(res: Response, shared: boolean): Promise<YouTubeError> {
  let reason = '';
  let message = '';
  try {
    const body = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } };
    reason = body.error?.details?.find((x) => x.reason)?.reason ?? body.error?.errors?.[0]?.reason ?? '';
    message = body.error?.message ?? '';
  } catch {
    /* not JSON */
  }
  return new YouTubeError(reason, plainError(reason, res.status, message, shared), res.status);
}

/** One API call, with its units counted (YouTube counts failed calls too). */
async function api<T>(path: string, params: Record<string, string>, units: number, o: ApiOptions): Promise<T> {
  const d = o.db ?? videoDb;
  if ('sharedToken' in o) return sharedApi<T>(path, params, o.sharedToken, o.signal, d);
  await spend(d, units);
  const res = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, key: o.key })}`, { signal: o.signal });
  if (!res.ok) throw await errorOf(res, false);
  return (await res.json()) as T;
}

/** The same call through Tabiya's shared key; its server counts the units (and says how many are left). */
async function sharedApi<T>(path: string, params: Record<string, string>, token: string, signal: AbortSignal | undefined, d: VideoDB): Promise<T> {
  const res = await fetch(`${PROXY}/${path}?${new URLSearchParams(params)}`, { signal, headers: sharedAuth(token) });
  const used = res.headers.get('x-yt-used');
  if (used !== null) {
    await d.meta.put({ key: 'shared', value: { day: quotaDay(), used: Number(used), budget: Number(res.headers.get('x-yt-budget')) || SHARED_USER_DAILY } });
  }
  // Not the server's answer (a site without it, the dev server): no shared key here.
  if (!/json/.test(res.headers.get('content-type') ?? '')) throw new YouTubeError('sharedUnavailable', SHARED_UNAVAILABLE, res.status);
  if (!res.ok) throw await errorOf(res, true);
  return (await res.json()) as T;
}

export interface SharedKeyStatus {
  /** The site has a shared key. */
  shared: boolean;
  /** Each user's units a day, and how many of them searches may take. */
  budget: number;
  search: number;
  /** Your Lichess sign-in was accepted (asked only when you're signed in). */
  signedIn?: boolean;
  /** Today's use, all your devices together. */
  used?: { units: number; search: number };
}

/** Whether this site has a shared key, and (signed in) your use of it today; nothing if the site can't say. */
export async function sharedKeyStatus(token?: string): Promise<SharedKeyStatus | undefined> {
  try {
    const res = await fetch(`${PROXY}/status`, token ? { headers: sharedAuth(token) } : {});
    if (!res.ok || !/json/.test(res.headers.get('content-type') ?? '')) return undefined;
    return (await res.json()) as SharedKeyStatus;
  } catch {
    return undefined;
  }
}

interface ApiChannel {
  id: string;
  snippet?: { title?: string; customUrl?: string; thumbnails?: Record<string, { url: string }> };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

interface ApiPlaylistItems {
  nextPageToken?: string;
  items?: { contentDetails?: { videoId?: string } }[];
}

export interface ApiVideo {
  id: string;
  snippet?: {
    publishedAt?: string;
    channelId?: string;
    channelTitle?: string;
    title?: string;
    description?: string;
    tags?: string[];
    thumbnails?: Record<string, { url: string }>;
    liveBroadcastContent?: string;
  };
  contentDetails?: { duration?: string };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string };
}

/** A channel by handle or id (1 unit). */
export async function fetchChannel(ref: string, o: ApiOptions): Promise<Omit<ChannelRow, 'complete' | 'resume'>> {
  const r = parseChannelRef(ref);
  if (!r) throw new YouTubeError('badRef', `“${ref}” isn’t a channel handle (@name) or id (UC…)`, 0);
  const params: Record<string, string> = { part: 'snippet,contentDetails', ...('id' in r ? { id: r.id } : { forHandle: r.handle }) };
  const data = await api<{ items?: ApiChannel[] }>('channels', params, 1, o);
  const c = data.items?.[0];
  const uploads = c?.contentDetails?.relatedPlaylists?.uploads;
  if (!c || !uploads) throw new YouTubeError('channelNotFound', `No YouTube channel ${'id' in r ? r.id : r.handle}`, 404);
  const thumbs = c.snippet?.thumbnails ?? {};
  return {
    id: c.id,
    ref,
    title: c.snippet?.title ?? c.id,
    handle: c.snippet?.customUrl,
    thumb: thumbs.default?.url ?? thumbs.medium?.url,
    uploads,
    fetchedAt: Date.now(),
  };
}

/** A page of a playlist's video ids, 50 at most (1 unit). */
export async function fetchPlaylistPage(playlistId: string, pageToken: string | undefined, o: ApiOptions): Promise<{ ids: string[]; next?: string }> {
  const params: Record<string, string> = { part: 'contentDetails', playlistId, maxResults: '50' };
  if (pageToken) params.pageToken = pageToken;
  const data = await api<ApiPlaylistItems>('playlistItems', params, 1, o);
  const ids = (data.items ?? []).map((i) => i.contentDetails?.videoId).filter((x): x is string => !!x);
  return { ids, next: data.nextPageToken };
}

/** Up to 50 videos' details (1 unit). Private, deleted and not yet finished live videos don't come back. */
export async function fetchVideos(ids: readonly string[], o: ApiOptions): Promise<ApiVideo[]> {
  if (!ids.length) return [];
  const data = await api<{ items?: ApiVideo[] }>('videos', { part: 'snippet,contentDetails,liveStreamingDetails', id: ids.join(','), maxResults: '50' }, 1, o);
  return data.items ?? [];
}

/** What's kept of a video the API returned; nothing for a live stream that's on now or to come. */
export function toVideoRow(v: ApiVideo, now = Date.now()): VideoRow | undefined {
  const s = v.snippet;
  if (!s?.title || !s.publishedAt) return undefined;
  if (s.liveBroadcastContent && s.liveBroadcastContent !== 'none') return undefined;
  const durationSec = parseIsoDuration(v.contentDetails?.duration);
  const description = s.description ?? '';
  const thumbs = s.thumbnails ?? {};
  const live = v.liveStreamingDetails?.actualStartTime
    ? { start: Date.parse(v.liveStreamingDetails.actualStartTime), ...(v.liveStreamingDetails.actualEndTime ? { end: Date.parse(v.liveStreamingDetails.actualEndTime) } : {}) }
    : undefined;
  return {
    id: v.id,
    channelId: s.channelId ?? '',
    channelTitle: s.channelTitle,
    title: s.title,
    description: trimDescription(description),
    ...(s.tags?.length ? { tags: s.tags.slice(0, 30) } : {}),
    publishedAt: Date.parse(s.publishedAt),
    durationSec,
    thumb: thumbs.medium?.url ?? thumbs.default?.url,
    chapters: parseChapters(description, durationSec || undefined),
    gameLinks: parseGameLinks(description),
    ...(live ? { live } : {}),
    fetchedAt: now,
  };
}

/** Search all of YouTube, or one channel (100 units, plus 1 for the videos' details). Not kept in the index. */
export async function searchYouTube(q: string, o: ApiOptions & { channelId?: string; max?: number }): Promise<VideoRow[]> {
  const params: Record<string, string> = { part: 'snippet', type: 'video', q, maxResults: String(o.max ?? 15), relevanceLanguage: 'en' };
  if (o.channelId) params.channelId = o.channelId;
  const data = await api<{ items?: { id?: { videoId?: string } }[] }>('search', params, 100, o);
  const ids = (data.items ?? []).map((i) => i.id?.videoId).filter((x): x is string => !!x);
  return (await fetchVideos(ids, o)).map((v) => toVideoRow(v)).filter((v): v is VideoRow => !!v);
}

// ───────────────────────── updating the index ─────────────────────────

export interface UpdateProgress {
  /** What it's doing, in a few words. */
  phase: string;
  added: number;
  refreshed: number;
  removed: number;
}

export interface UpdateResult extends UpdateProgress {
  problems: Problem[];
  /** It stopped before the end: the quota, or a stop. */
  stopped?: string;
}

class OverBudget extends Error {}

/**
 * Bring the index up to date: each channel in your list (found once by its handle), its new uploads
 * since last time (from the newest, until one already in the index), then further back where the
 * first indexing didn't get to the end; the series' playlists; videos older than 25 days asked
 * about again (gone ones dropped); channels taken off the list dropped. Stops before using more than
 * BUDGET units today, and carries on from there next time.
 */
export async function updateIndex(
  input: YouTubeAccess & { channels: readonly string[]; series?: readonly SpeedrunSeries[] },
  opts: { signal?: AbortSignal; onProgress?: (p: UpdateProgress) => void; db?: VideoDB; now?: number } = {},
): Promise<UpdateResult> {
  const d = opts.db ?? videoDb;
  const shared = 'sharedToken' in input;
  const o: ApiOptions = { ...('sharedToken' in input ? { sharedToken: input.sharedToken } : { key: input.key }), signal: opts.signal, db: d };
  const now = opts.now ?? Date.now();
  const r: UpdateResult = { phase: '', added: 0, refreshed: 0, removed: 0, problems: [] };
  const say = (phase: string) => {
    r.phase = phase;
    opts.onProgress?.({ phase, added: r.added, refreshed: r.refreshed, removed: r.removed });
  };
  const need = async (units: number) => {
    if (shared) {
      // Your share of the shared key, as its server last said (it refuses what's over in any case).
      const u = await sharedUsedToday(d);
      if (u && u.used + units > u.budget) throw new OverBudget();
    } else if ((await quotaUsedToday(d)) + units > BUDGET) throw new OverBudget();
  };
  /** Details of these videos into the index (50 at a time). */
  const addVideos = async (ids: string[]) => {
    for (let i = 0; i < ids.length; i += 50) {
      await need(1);
      const rows = (await fetchVideos(ids.slice(i, i + 50), o)).map((v) => toVideoRow(v, now)).filter((v): v is VideoRow => !!v);
      if (rows.length) await d.videos.bulkPut(rows);
      r.added += rows.length;
      say(r.phase);
    }
  };

  try {
    // Channels.
    const wanted = [...new Set(input.channels.map((c) => c.trim()).filter(Boolean))];
    const channels: ChannelRow[] = [];
    for (const ref of wanted) {
      let row = await d.channels.where('ref').equals(ref).first();
      if (!row || now - row.fetchedAt > REFRESH_AFTER) {
        say(`Finding ${ref}`);
        await need(1);
        try {
          const c = await fetchChannel(ref, o);
          const had = row ?? (await d.channels.get(c.id));
          row = { ...c, complete: had?.complete ?? false, ...(had?.resume ? { resume: had.resume } : {}) };
          if (had && had.id !== row.id) await d.channels.delete(had.id);
          await d.channels.put(row);
        } catch (e) {
          // Only "no such channel" is this channel's problem; anything else stops the update.
          if (!(e instanceof YouTubeError) || (e.status !== 404 && e.status !== 0)) throw e;
          r.problems.push({ ref, message: e.message });
          continue;
        }
      }
      channels.push(row);
    }

    // New uploads, then further back.
    for (const c of channels) {
      say(`New videos of ${c.title}`);
      const hasAny = (await d.videos.where('channelId').equals(c.id).count()) > 0;
      if (hasAny) {
        let token: string | undefined;
        for (;;) {
          await need(1);
          const page = await fetchPlaylistPage(c.uploads, token, o);
          const known = new Set((await d.videos.bulkGet(page.ids)).filter(Boolean).map((v) => v!.id));
          await addVideos(page.ids.filter((id) => !known.has(id)));
          if (known.size || !page.next) break;
          token = page.next;
        }
      }
      if (!c.complete) {
        say(`Indexing ${c.title}`);
        // From where it stopped last time (without one: from the top, skipping what's there).
        let token = hasAny ? c.resume : undefined;
        for (;;) {
          await need(2);
          const page = await fetchPlaylistPage(c.uploads, token, o);
          const known = new Set((await d.videos.bulkGet(page.ids)).filter(Boolean).map((v) => v!.id));
          await addVideos(page.ids.filter((id) => !known.has(id)));
          token = page.next;
          await d.channels.update(c.id, token ? { resume: token } : { complete: true, resume: undefined });
          if (!token) break;
        }
      }
    }

    // The series' playlists.
    for (const s of input.series ?? []) {
      const pl = parsePlaylistRef(s.match);
      if (!pl) continue;
      const had = await d.playlists.get(pl);
      if (had && now - had.fetchedAt < DAY) continue;
      say(`Playlist of ${s.name}`);
      const ids: string[] = [];
      let token: string | undefined;
      do {
        await need(1);
        const page = await fetchPlaylistPage(pl, token, o);
        ids.push(...page.ids);
        token = page.next;
      } while (token);
      const known = new Set((await d.videos.bulkGet(ids)).filter(Boolean).map((v) => v!.id));
      await addVideos(ids.filter((id) => !known.has(id)));
      await d.playlists.put({ id: pl, videoIds: ids, fetchedAt: now });
    }

    // Older than 25 days: asked about again, gone ones dropped.
    const stale = await d.videos.where('fetchedAt').below(now - REFRESH_AFTER).primaryKeys();
    if (stale.length) say('Refreshing older videos');
    for (let i = 0; i < stale.length; i += 50) {
      await need(1);
      const ids = stale.slice(i, i + 50);
      const back = (await fetchVideos(ids, o)).map((v) => toVideoRow(v, now)).filter((v): v is VideoRow => !!v);
      const got = new Set(back.map((v) => v.id));
      await d.videos.bulkPut(back);
      const gone = ids.filter((id) => !got.has(id));
      await d.videos.bulkDelete(gone);
      r.refreshed += back.length;
      r.removed += gone.length;
    }
  } catch (e) {
    if (e instanceof OverBudget)
      r.stopped = shared
        ? 'Stopped at today’s share of Tabiya’s shared YouTube key; it carries on tomorrow.'
        : 'Stopped to stay within today’s YouTube quota; it carries on tomorrow.';
    else if (e instanceof YouTubeError && (OUT_OF_BUDGET.has(e.reason) || (shared && e.reason === 'quotaExceeded'))) r.stopped = e.message;
    else if ((e as Error).name === 'AbortError') r.stopped = 'Stopped.';
    else {
      await tidy(d, input, now, r);
      await d.meta.put({ key: 'lastError', value: friendlyError(e, 'YouTube') });
      await bump(d);
      throw e;
    }
  }
  await tidy(d, input, now, r);
  await d.meta.put({ key: 'lastUpdate', value: now });
  await d.meta.delete('lastError');
  await bump(d);
  say(r.stopped ? 'Stopped' : 'Done');
  return r;
}

/** Drops what's too old to keep (YouTube's 30 days), and the channels no longer in your list. */
async function tidy(d: VideoDB, input: { channels: readonly string[]; series?: readonly SpeedrunSeries[] }, now: number, r: UpdateProgress) {
  const old = await d.videos.where('fetchedAt').below(now - KEEP).primaryKeys();
  await d.videos.bulkDelete(old);
  r.removed += old.length;
  const refs = new Set(input.channels.map((c) => c.trim()));
  const keep = new Set<string>();
  for (const c of await d.channels.toArray()) {
    if (refs.has(c.ref)) keep.add(c.id);
    else await d.channels.delete(c.id);
  }
  // Videos of playlists still in use stay, whoever's channel they're on.
  const playlists = new Set((input.series ?? []).map((s) => parsePlaylistRef(s.match)).filter(Boolean) as string[]);
  const inPlaylists = new Set<string>();
  for (const p of await d.playlists.toArray()) {
    if (playlists.has(p.id)) p.videoIds.forEach((id) => inPlaylists.add(id));
    else await d.playlists.delete(p.id);
  }
  const orphans = await d.videos.filter((v) => !keep.has(v.channelId) && !inPlaylists.has(v.id)).primaryKeys();
  await d.videos.bulkDelete(orphans);
  r.removed += orphans.length;
}

/** Everything in the index goes (the quota count stays: it's today's). */
export async function clearIndex(d: VideoDB = videoDb) {
  await d.transaction('rw', d.channels, d.videos, d.playlists, d.meta, async () => {
    await d.channels.clear();
    await d.videos.clear();
    await d.playlists.clear();
    await d.meta.delete('lastUpdate');
    await d.meta.delete('lastError');
  });
  await bump(d);
}

// ───────────────────────── running an update ─────────────────────────

export interface UpdateState {
  running: boolean;
  progress?: UpdateProgress;
  result?: UpdateResult;
  error?: string;
}

let state: UpdateState = { running: false };
let ctrl: AbortController | undefined;
const listeners = new Set<() => void>();
const setState = (s: UpdateState) => {
  state = s;
  listeners.forEach((f) => f());
};
export const getUpdateState = () => state;
export function onUpdateState(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Update the index with your settings, in the background (one at a time). */
export async function startIndexUpdate(): Promise<void> {
  if (state.running) return;
  const s = await getSettings();
  const access = youtubeAccess(s);
  if (!access) {
    setState({ running: false, error: 'Sign in with Lichess (Settings → Accounts) or add your own YouTube API key first.' });
    return;
  }
  if (!s.youtubeAgreedAt) {
    setState({ running: false, error: 'Agree to YouTube’s terms in Settings → YouTube videos first.' });
    return;
  }
  ctrl = new AbortController();
  setState({ running: true, progress: { phase: 'Starting', added: 0, refreshed: 0, removed: 0 } });
  try {
    const result = await updateIndex(
      { ...access, channels: s.youtubeChannels, series: s.youtubeSeries },
      { signal: ctrl.signal, onProgress: (progress) => setState({ running: true, progress }) },
    );
    setState({ running: false, result });
  } catch (e) {
    setState({ running: false, error: friendlyError(e, 'YouTube') });
  } finally {
    ctrl = undefined;
  }
}

export function stopIndexUpdate() {
  ctrl?.abort();
}

let triedToday = false;
/** At most once per visit: update when the last update is more than a day old (so nothing goes past 30 days). */
export async function maybeUpdateIndex(): Promise<void> {
  if (triedToday || state.running) return;
  triedToday = true;
  const s = await getSettings();
  if (!youtubeAccess(s) || !s.youtubeAgreedAt || !s.youtubeChannels.length) return;
  const last = (await videoDb.meta.get('lastUpdate'))?.value as number | undefined;
  if (last && Date.now() - last < 20 * 3600_000) return;
  void startIndexUpdate();
}

/** What Settings shows: when it was last updated, today's units (your key's, the shared key's), how many videos. */
export async function indexSummary(d: VideoDB = videoDb): Promise<{
  lastUpdate?: number;
  lastError?: string;
  quota: number;
  shared?: { used: number; budget: number };
  videos: number;
  channels: (ChannelRow & { videos: number })[];
}> {
  const channels = await d.channels.toArray();
  return {
    lastUpdate: (await d.meta.get('lastUpdate'))?.value as number | undefined,
    lastError: (await d.meta.get('lastError'))?.value as string | undefined,
    quota: await quotaUsedToday(d),
    shared: await sharedUsedToday(d),
    videos: await d.videos.count(),
    channels: await Promise.all(channels.map(async (c) => ({ ...c, videos: await d.videos.where('channelId').equals(c.id).count() }))),
  };
}

/** The index's version: changes whenever its videos do. */
export async function indexVersion(d: VideoDB = videoDb): Promise<number> {
  return ((await d.meta.get('version'))?.value as number | undefined) ?? 0;
}
