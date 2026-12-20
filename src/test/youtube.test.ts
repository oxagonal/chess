import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openVideoDb,
  quotaDay,
  quotaUsedToday,
  searchYouTube,
  sharedKeyStatus,
  sharedUsedToday,
  toVideoRow,
  updateIndex,
  videoDb,
  youtubeAccess,
  YouTubeError,
  type ApiVideo,
  type VideoDB,
} from '../services/youtube';
import { handleYouTube, type YouTubeEnv } from '../worker/ytProxy';
import { forgetSignIns } from '../worker/ytAuth';
import { USER_DAILY } from '../worker/ytBudget';
import { budgetNamespace } from './fixtures/ytBudgetFake';
import { db } from '../db/db';
import { speedrunHits } from '../services/speedruns';
import { playSan, startPos } from '../lib/chess';
import type { PlayerGame } from '../lib/types';
import type { SpeedrunSeries } from '../db/settings';

/**
 * A stand-in for the YouTube Data API v3, answering in the shapes its reference documents
 * (channels.list, playlistItems.list, videos.list, search.list and its error bodies).
 */
class FakeYouTube {
  channels = new Map<string, { id: string; handle: string; title: string; uploads: string[] }>();
  videos = new Map<string, ApiVideo>();
  playlists = new Map<string, string[]>();
  calls: string[] = [];
  error?: { status: number; body: unknown };

  addChannel(handle: string, id: string, title: string) {
    this.channels.set(id, { id, handle, title, uploads: [] });
  }

  /** A new upload (to the top of the channel's uploads, as YouTube lists them: newest first). */
  upload(channelId: string, id: string, title: string, more: { description?: string; duration?: string; publishedAt?: string; live?: string; stream?: ApiVideo['liveStreamingDetails'] } = {}) {
    const c = this.channels.get(channelId)!;
    c.uploads.unshift(id);
    this.videos.set(id, {
      id,
      snippet: {
        publishedAt: more.publishedAt ?? '2026-06-01T12:00:00Z',
        channelId,
        channelTitle: c.title,
        title,
        description: more.description ?? '',
        tags: ['chess'],
        thumbnails: { default: { url: `https://i.ytimg.com/vi/${id}/default.jpg` }, medium: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` } },
        liveBroadcastContent: more.live ?? 'none',
      },
      contentDetails: { duration: more.duration ?? 'PT20M5S' },
      ...(more.stream ? { liveStreamingDetails: more.stream } : {}),
    });
  }

  fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    const p = url.searchParams;
    const path = url.pathname.replace('/youtube/v3/', '');
    this.calls.push(path);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (this.error) return json(this.error.status, this.error.body);
    if (!p.get('key')) return json(403, { error: { code: 403, message: 'The request is missing a valid API key.', errors: [{ reason: 'forbidden' }] } });
    if (path === 'channels') {
      const c = p.get('id') ? this.channels.get(p.get('id')!) : [...this.channels.values()].find((x) => x.handle.toLowerCase() === p.get('forHandle')!.toLowerCase());
      if (!c) return json(200, { kind: 'youtube#channelListResponse', pageInfo: { totalResults: 0, resultsPerPage: 5 } });
      return json(200, {
        kind: 'youtube#channelListResponse',
        pageInfo: { totalResults: 1, resultsPerPage: 5 },
        items: [
          {
            kind: 'youtube#channel',
            id: c.id,
            snippet: { title: c.title, customUrl: c.handle.toLowerCase(), thumbnails: { default: { url: 'https://yt3.ggpht.com/x.jpg', width: 88, height: 88 } } },
            contentDetails: { relatedPlaylists: { likes: '', uploads: `UU${c.id.slice(2)}` } },
          },
        ],
      });
    }
    if (path === 'playlistItems') {
      const id = p.get('playlistId')!;
      const list = id.startsWith('UU') ? this.channels.get(`UC${id.slice(2)}`)?.uploads : this.playlists.get(id);
      if (!list) return json(404, { error: { code: 404, message: 'The playlist identified with the request’s playlistId parameter cannot be found.', errors: [{ reason: 'playlistNotFound' }] } });
      const from = Number(p.get('pageToken') ?? 0);
      const size = Number(p.get('maxResults') ?? 5);
      const page = list.slice(from, from + size);
      return json(200, {
        kind: 'youtube#playlistItemListResponse',
        ...(from + size < list.length ? { nextPageToken: String(from + size) } : {}),
        pageInfo: { totalResults: list.length, resultsPerPage: size },
        items: page.map((videoId) => ({ kind: 'youtube#playlistItem', id: `item-${videoId}`, contentDetails: { videoId, videoPublishedAt: this.videos.get(videoId)?.snippet?.publishedAt } })),
      });
    }
    if (path === 'videos') {
      const ids = p.get('id')!.split(',');
      expect(ids.length).toBeLessThanOrEqual(50);
      return json(200, { kind: 'youtube#videoListResponse', items: ids.map((id) => this.videos.get(id)).filter(Boolean) });
    }
    if (path === 'search') {
      const q = p.get('q')!.toLowerCase().split(' ')[0];
      const items = [...this.videos.values()].filter((v) => v.snippet?.title?.toLowerCase().includes(q)).map((v) => ({ kind: 'youtube#searchResult', id: { kind: 'youtube#video', videoId: v.id } }));
      return json(200, { kind: 'youtube#searchListResponse', items });
    }
    return json(404, {});
  };
}

const CH = 'UC0123456789abcdefghijkl';
let yt: FakeYouTube;
let vdb: VideoDB;
let dbn = 0;

beforeEach(() => {
  yt = new FakeYouTube();
  yt.addChannel('@SpeedrunGM', CH, 'Speedrun GM');
  vi.stubGlobal('fetch', yt.fetch);
  vdb = openVideoDb(`test-videos-${dbn++}`);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vdb.close();
});

const input = { key: 'AIzaTest', channels: ['@SpeedrunGM'] };

describe('the video index', () => {
  it('indexes a channel’s uploads with 1 unit per 50, its chapters and game links, and leaves out what isn’t finished', async () => {
    for (let i = 0; i < 120; i++) yt.upload(CH, `vid${String(i).padStart(3, '0')}`, `Video ${i}`);
    yt.upload(CH, 'vidchap', 'Sicilian Four Knights deep dive', { description: '0:00 Intro\n12:30 Sicilian Four Knights\nGame: https://lichess.org/abcd1234\nhttps://patreon.com/x', duration: 'PT1H5M' });
    yt.upload(CH, 'vidsoon', 'Premiere tomorrow', { live: 'upcoming', duration: 'P0D' });
    // Listed but private or deleted: videos.list doesn't return it.
    yt.channels.get(CH)!.uploads.splice(5, 0, 'vidgone');

    const r = await updateIndex(input, { db: vdb });
    expect(r.added).toBe(121);
    expect(await vdb.videos.count()).toBe(121);
    // 1 for the channel, 3 pages of uploads, 3 calls for the videos' details.
    expect(await quotaUsedToday(vdb)).toBe(7);
    const v = (await vdb.videos.get('vidchap'))!;
    expect(v.durationSec).toBe(3900);
    expect(v.chapters).toEqual([
      { start: 0, title: 'Intro' },
      { start: 750, title: 'Sicilian Four Knights' },
    ]);
    expect(v.gameLinks).toEqual([{ site: 'lichess', id: 'abcd1234' }]);
    expect(v.description).toBe('Game:');
    expect(v.thumb).toBe('https://i.ytimg.com/vi/vidchap/mqdefault.jpg');
    const c = (await vdb.channels.toArray())[0];
    expect(c).toMatchObject({ id: CH, ref: '@SpeedrunGM', title: 'Speedrun GM', uploads: `UU${CH.slice(2)}`, complete: true });
  });

  it('then only asks for new uploads, from the newest until one it has', async () => {
    for (let i = 0; i < 60; i++) yt.upload(CH, `vid${i}`, `Video ${i}`);
    await updateIndex(input, { db: vdb });
    yt.calls = [];
    for (let i = 60; i < 63; i++) yt.upload(CH, `vid${i}`, `Video ${i}`);
    const r = await updateIndex(input, { db: vdb });
    expect(r.added).toBe(3);
    expect(yt.calls).toEqual(['playlistItems', 'videos']);
  });

  it('stops before going over its share of the day’s quota, and carries on from there next time', async () => {
    for (let i = 0; i < 150; i++) yt.upload(CH, `vid${i}`, `Video ${i}`);
    await vdb.meta.put({ key: 'quota', value: { day: quotaDay(), units: 8996 } });
    const r = await updateIndex(input, { db: vdb });
    expect(r.stopped).toMatch(/quota/);
    expect(await vdb.videos.count()).toBe(50);
    expect((await vdb.channels.toArray())[0]).toMatchObject({ complete: false, resume: '50' });
    // The next day.
    await vdb.meta.put({ key: 'quota', value: { day: '2000-01-01', units: 9999 } });
    const r2 = await updateIndex(input, { db: vdb });
    expect(r2.stopped).toBeUndefined();
    expect(await vdb.videos.count()).toBe(150);
  });

  it('asks again about videos older than 25 days, drops the gone ones, and drops channels taken off the list', async () => {
    for (let i = 0; i < 10; i++) yt.upload(CH, `vid${i}`, `Video ${i}`);
    const t0 = Date.now();
    await updateIndex(input, { db: vdb, now: t0 });
    yt.videos.delete('vid3');
    yt.videos.get('vid4')!.snippet!.title = 'Video 4, renamed';
    const r = await updateIndex(input, { db: vdb, now: t0 + 26 * 86_400_000 });
    expect(r.refreshed).toBe(9);
    expect(r.removed).toBe(1);
    expect((await vdb.videos.get('vid4'))?.title).toBe('Video 4, renamed');
    await updateIndex({ ...input, channels: [] }, { db: vdb, now: t0 + 27 * 86_400_000 });
    expect(await vdb.videos.count()).toBe(0);
    expect(await vdb.channels.count()).toBe(0);
  });

  it('says what went wrong in plain words', async () => {
    yt.error = {
      status: 400,
      body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', errors: [{ reason: 'badRequest' }], details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } },
    };
    await expect(updateIndex(input, { db: vdb })).rejects.toThrow(/API key isn’t valid/);
    yt.error = { status: 403, body: { error: { code: 403, message: 'quota', errors: [{ domain: 'youtube.quota', reason: 'quotaExceeded' }] } } };
    const e = await updateIndex(input, { db: vdb }).catch((x) => x);
    expect(e).toBeInstanceOf(YouTubeError);
    expect(e.message).toMatch(/quota is used up/);
    expect((await vdb.meta.get('lastError'))?.value).toMatch(/quota/);
  });

  it('notes a channel that isn’t found and goes on with the others', async () => {
    yt.upload(CH, 'vid1', 'Video 1');
    const r = await updateIndex({ key: 'k', channels: ['@NoSuchChannel', '@SpeedrunGM'] }, { db: vdb });
    expect(r.problems).toEqual([{ ref: '@NoSuchChannel', message: expect.stringMatching(/No YouTube channel/) }]);
    expect(r.added).toBe(1);
  });

  it('searches all of YouTube as an extra (100 units), without keeping the results', async () => {
    yt.upload(CH, 'vidn', 'Najdorf English Attack');
    const found = await searchYouTube('Najdorf chess', { key: 'k', db: vdb });
    expect(found.map((v) => v.id)).toEqual(['vidn']);
    expect(await quotaUsedToday(vdb)).toBe(101);
    expect(await vdb.videos.count()).toBe(0);
  });

  it('keeps a live stream’s times, and nothing of one still to come', () => {
    const base: ApiVideo = { id: 'x', snippet: { title: 'Live speedrun', publishedAt: '2026-01-01T10:00:00Z', channelId: CH }, contentDetails: { duration: 'PT2H' } };
    expect(toVideoRow({ ...base, liveStreamingDetails: { actualStartTime: '2026-01-01T10:00:00Z', actualEndTime: '2026-01-01T12:00:00Z' } })?.live).toEqual({
      start: Date.parse('2026-01-01T10:00:00Z'),
      end: Date.parse('2026-01-01T12:00:00Z'),
    });
    expect(toVideoRow({ ...base, snippet: { ...base.snippet, liveBroadcastContent: 'live' } })).toBeUndefined();
  });
});

describe('speedrun hits for the position on the board', () => {
  it('finds the series’ games that reach the position, linked to their video at the time', async () => {
    // The series: two videos of a channel, the account's games downloaded as a scouted player's.
    yt.addChannel('@RunGM', 'UCzzzzzzzzzzzzzzzzzzzzzz', 'Run GM');
    const day = Date.UTC(2026, 2, 2, 18);
    const lines = ['e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e6', 'd4 d5 c4 e6 Nc3 Nf6', 'e4 e5 Nf3 Nc6 Bb5 a6', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'];
    const games: PlayerGame[] = [];
    for (let k = 0; k < 8; k++) {
      const sitting = k < 4 ? 0 : 1;
      const playedAt = day + sitting * 2 * 86_400_000 + (k % 4) * 420_000;
      const id = `lichess:Gm${k}xxxxx`.slice(0, 16);
      games.push({
        id: `p1|${id}`,
        gameId: id,
        playerId: 'p1',
        source: 'lichess',
        account: 'runacct',
        url: `https://lichess.org/${id.slice(8)}`,
        white: 'RunAcct',
        black: `opp${k}`,
        userColor: 'white',
        result: '1-0',
        timeClass: 'blitz',
        rated: true,
        playedAt,
        sans: lines[k % 4].split(' '),
      });
    }
    await db.players.put({ id: 'p1', name: 'Run GM', lichess: 'RunAcct', createdAt: 0 });
    await db.playerGames.bulkPut(games);
    yt.upload('UCzzzzzzzzzzzzzzzzzzzzzz', 'ep1', 'Speedrun Episode 1', { duration: 'PT29M', publishedAt: new Date(day + 5 * 86_400_000).toISOString() });
    yt.upload('UCzzzzzzzzzzzzzzzzzzzzzz', 'ep2', 'Speedrun Episode 2', { duration: 'PT29M', publishedAt: new Date(day + 9 * 86_400_000).toISOString() });
    yt.upload('UCzzzzzzzzzzzzzzzzzzzzzz', 'other', 'Q&A stream', { duration: 'PT1H' });
    await updateIndex({ key: 'k', channels: ['@RunGM'] }, { db: videoDb });

    const series: SpeedrunSeries = { id: 's1', name: 'Run GM speedrun', channel: '@RunGM', match: 'speedrun', site: 'lichess', account: 'RunAcct', dedicated: true };
    let pos = startPos();
    let key = '';
    for (const san of 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e6'.split(' ')) {
      const r = playSan(pos, san)!;
      pos = r.pos;
      key = r.key;
    }
    const hits = (await speedrunHits(key, [series])).sort((a, b) => a.video.id.localeCompare(b.video.id));
    expect(hits.map((h) => [h.video.id, h.link.index, h.ply])).toEqual([
      ['ep1', 0, 10],
      ['ep2', 0, 10],
    ]);
    // The first game of each video: about the intro in.
    expect(hits[0].link.offset).toBeGreaterThan(30);
    expect(hits[0].link.offset).toBeLessThan(120);
  });
});

describe('Tabiya’s shared key', () => {
  const TOKEN = 'lio_sharedkeytest00001';
  /** What the app sent to /api/yt/…. */
  let sent: { url: string; auth: string | null }[];
  /**
   * The app's fetch: /api/yt/… goes to the Worker (src/worker/ytProxy.ts), which asks a stand-in for
   * Lichess and the fake YouTube; anything else goes straight to the fake YouTube.
   */
  const site = (env: YouTubeEnv) => async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('/api/yt/')) return yt.fetch(input);
    sent.push({ url, auth: new Headers(init?.headers).get('authorization') });
    const upstream = async (u: string, i?: RequestInit) => {
      if (u === 'https://lichess.org/api/account') return Response.json({ id: 'someplayer', username: 'SomePlayer' });
      const withKey = new URL(u);
      withKey.searchParams.set('key', new Headers(i?.headers).get('x-goog-api-key') ?? '');
      return yt.fetch(withKey.toString());
    };
    return handleYouTube(new Request(`https://tabiya.test${url}`, init), env, { fetch: upstream });
  };
  let budget: ReturnType<typeof budgetNamespace>;
  beforeEach(() => {
    forgetSignIns();
    sent = [];
    budget = budgetNamespace();
    vi.stubGlobal('fetch', site({ YOUTUBE_API_KEY: 'server-side-key', YT_BUDGET: budget.ns }));
  });

  it('is used when you’re signed in with Lichess and have no key of your own; your own key comes first', () => {
    expect(youtubeAccess({ youtubeApiKey: 'AIzaMine', lichessToken: TOKEN })).toEqual({ key: 'AIzaMine' });
    expect(youtubeAccess({ youtubeApiKey: '', lichessToken: TOKEN })).toEqual({ sharedToken: TOKEN });
    expect(youtubeAccess({ youtubeApiKey: '', lichessToken: '' })).toBeUndefined();
  });

  it('indexes through the site’s server: no key leaves the browser, and the server counts the units', async () => {
    for (let i = 0; i < 60; i++) yt.upload(CH, `vid${String(i).padStart(8, '0')}`, `Video ${i}`); // (real ids: 11 characters)
    const r = await updateIndex({ sharedToken: TOKEN, channels: ['@SpeedrunGM'] }, { db: vdb });
    expect(r.added).toBe(60);
    expect(r.stopped).toBeUndefined();
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((x) => x.auth === `Bearer ${TOKEN}` && !/[?&]key=/.test(x.url))).toBe(true);
    // The channel 1, two pages of uploads 2, their details 2.
    expect(sent).toHaveLength(5);
    expect(await sharedUsedToday(vdb)).toEqual({ used: 5, budget: USER_DAILY });
    expect(await quotaUsedToday(vdb)).toBe(0);
    expect(await sharedKeyStatus(TOKEN)).toMatchObject({ shared: true, signedIn: true, used: { units: 5, search: 0 } });
  });

  it('stops at your share for the day and carries on tomorrow', async () => {
    for (let i = 0; i < 120; i++) yt.upload(CH, `vid${String(i).padStart(8, '0')}`, `Video ${i}`);
    budget.storage.data.set('u:someplayer', { day: quotaDay(), units: USER_DAILY - 3, search: 0 });
    const r = await updateIndex({ sharedToken: TOKEN, channels: ['@SpeedrunGM'] }, { db: vdb });
    expect(r.stopped).toMatch(/shared YouTube key.*tomorrow|carries on after midnight/);
    expect(await sharedUsedToday(vdb)).toEqual({ used: USER_DAILY, budget: USER_DAILY });
    expect(await vdb.meta.get('lastError')).toBeUndefined();
  });

  it('without the site’s key (or without the server at all) says to add your own key', async () => {
    vi.stubGlobal('fetch', site({ YT_BUDGET: budget.ns }));
    await expect(updateIndex({ sharedToken: TOKEN, channels: ['@SpeedrunGM'] }, { db: vdb })).rejects.toThrow(/isn’t set up on this site\. Add your own key/);
    await expect(searchYouTube('Najdorf chess', { sharedToken: TOKEN, db: vdb })).rejects.toThrow(/Add your own key/);
    expect(await sharedKeyStatus(TOKEN)).toMatchObject({ shared: false });
    // A site without the Worker (the dev server) answers with the app's page.
    vi.stubGlobal('fetch', async () => new Response('<!doctype html><title>Tabiya</title>', { headers: { 'content-type': 'text/html' } }));
    const e = await searchYouTube('Najdorf chess', { sharedToken: TOKEN, db: vdb }).catch((x) => x);
    expect(e).toBeInstanceOf(YouTubeError);
    expect(e.reason).toBe('sharedUnavailable');
    expect(e.message).toMatch(/isn’t available on this site\. Add your own key/);
    expect(await sharedKeyStatus(TOKEN)).toBeUndefined();
  });

  it('a search counts against the day’s three, then says so', async () => {
    yt.upload(CH, 'vidNajdorf1', 'Najdorf English Attack');
    for (let i = 0; i < 3; i++) expect((await searchYouTube('Najdorf chess', { sharedToken: TOKEN, db: vdb })).map((v) => v.id)).toEqual(['vidNajdorf1']);
    await expect(searchYouTube('Najdorf chess', { sharedToken: TOKEN, db: vdb })).rejects.toThrow(/today’s searches/);
  });
});
