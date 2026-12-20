import { beforeEach, describe, expect, it } from 'vitest';
import { checkCall, handleYouTube, type YouTubeEnv } from '../worker/ytProxy';
import { forgetSignIns } from '../worker/ytAuth';
import { charge, quotaDay, SHARED_DAILY, USER_DAILY, USER_SEARCH, VERDICT_MS } from '../worker/ytBudget';
import { SHARED_USER_DAILY, SHARED_USER_SEARCHES } from '../services/youtube';
import { budgetNamespace } from './fixtures/ytBudgetFake';

const TOKEN = 'lio_abcdefghijklmnop0123';
const KEY = 'test-shared-key';

/** Stand-ins for Lichess's /api/account and YouTube: what was asked, and what they answer. */
function fakeWeb() {
  const calls: { url: string; headers: Headers }[] = [];
  const web = {
    calls,
    lichess: 200 as number,
    fetch: async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url, headers });
      if (url === 'https://lichess.org/api/account') {
        if (headers.get('authorization') !== `Bearer ${TOKEN}`) return new Response('{"error":"No such token"}', { status: 401 });
        if (web.lichess !== 200) return new Response('{}', { status: web.lichess });
        return Response.json({ id: 'someplayer', username: 'SomePlayer' });
      }
      if (url.startsWith('https://www.googleapis.com/youtube/v3/')) return Response.json({ kind: 'youtube#videoListResponse', items: [] });
      throw new Error(`unexpected ${url}`);
    },
  };
  return web;
}

const req = (path: string, init: RequestInit & { token?: string | null } = {}) =>
  new Request(`https://tabiya.test/api/yt/${path}`, {
    ...init,
    headers: init.token === null ? {} : { Authorization: `Bearer ${init.token ?? TOKEN}` },
  });
const VIDEOS = 'videos?part=snippet,contentDetails,liveStreamingDetails&id=abcdefghijk,ABCDEFGHIJK&maxResults=50';

let web: ReturnType<typeof fakeWeb>;
let budget: ReturnType<typeof budgetNamespace>;
let env: YouTubeEnv;
beforeEach(() => {
  forgetSignIns();
  web = fakeWeb();
  budget = budgetNamespace();
  env = { YOUTUBE_API_KEY: KEY, YT_BUDGET: budget.ns };
});
const call = (path: string, init?: Parameters<typeof req>[1], e: YouTubeEnv = env) => handleYouTube(req(path, init), e, { fetch: web.fetch });
const reasonOf = async (r: Response) => ((await r.json()) as { error: { errors: { reason: string }[] } }).error.errors[0].reason;

describe('the shared YouTube key: what gets through', () => {
  const q = (s: string) => new URLSearchParams(s);
  it('lets through the calls the app makes, with their units', () => {
    expect(checkCall('channels', q('part=snippet,contentDetails&forHandle=@danielnaroditskyGM'))).toEqual({ ok: true, units: 1, search: false });
    expect(checkCall('channels', q('part=snippet,contentDetails&id=UC0123456789abcdefghijkl')).ok).toBe(true);
    expect(checkCall('playlistItems', q('part=contentDetails&playlistId=UU0123456789abcdefghijkl&maxResults=50&pageToken=EAAaBlBUOkNESQ')).ok).toBe(true);
    expect(checkCall('videos', q(VIDEOS.split('?')[1]))).toEqual({ ok: true, units: 1, search: false });
    expect(checkCall('search', q('part=snippet&type=video&q=Sicilian Najdorf chess&maxResults=15&relevanceLanguage=en'))).toEqual({ ok: true, units: 100, search: true });
  });

  it('refuses any other endpoint, parameter or value', () => {
    for (const [endpoint, params] of [
      ['commentThreads', 'part=snippet&videoId=abcdefghijk'],
      ['videos/rate', 'id=abcdefghijk&rating=like'],
      ['', 'part=snippet'],
      ['toString', ''],
      ['videos', `${VIDEOS.split('?')[1]}&key=AIzaStolen`],
      ['videos', `${VIDEOS.split('?')[1]}&fields=items`],
      ['videos', 'part=snippet,statistics&id=abcdefghijk'],
      ['videos', 'part=snippet,contentDetails,liveStreamingDetails&id=abcdefghijk&id=ABCDEFGHIJK'],
      ['videos', `part=snippet,contentDetails,liveStreamingDetails&id=${Array(51).fill('abcdefghijk').join(',')}`],
      ['videos', 'part=snippet,contentDetails,liveStreamingDetails&id=abcdefghijk&maxResults=500'],
      ['videos', 'part=snippet,contentDetails,liveStreamingDetails&chart=mostPopular'],
      ['channels', 'part=snippet,contentDetails'],
      ['channels', 'part=snippet,contentDetails&id=UC0123456789abcdefghijkl&forHandle=@x12'],
      ['channels', 'part=snippet,contentDetails&mine=true'],
      ['search', 'part=snippet&type=video&q=najdorf&maxResults=50'],
      ['search', 'part=snippet&type=channel&q=najdorf'],
      ['search', 'part=snippet&type=video&q=najdorf&forMine=true'],
    ]) {
      expect(checkCall(endpoint, q(params)).ok, `${endpoint}?${params}`).toBe(false);
    }
  });

  it('answers a refused call with a 400 and asks no one', async () => {
    const r = await call('videos?part=snippet&id=abcdefghijk&key=AIzaStolen');
    expect(r.status).toBe(400);
    expect(await reasonOf(r)).toBe('notAllowed');
    expect(web.calls).toEqual([]);
    expect((await call(VIDEOS, { method: 'POST' })).status).toBe(405);
  });
});

describe('the shared YouTube key: who may use it', () => {
  it('without the secret answers 503 sharedKeyMissing, before asking Lichess or YouTube', async () => {
    const r = await call(VIDEOS, {}, { YT_BUDGET: budget.ns });
    expect(r.status).toBe(503);
    expect(await reasonOf(r)).toBe('sharedKeyMissing');
    expect(web.calls).toEqual([]);
    const status = (await (await call('status', {}, { YT_BUDGET: budget.ns })).json()) as { shared: boolean };
    expect(status.shared).toBe(false);
  });

  it('needs a Lichess sign-in', async () => {
    const r = await call(VIDEOS, { token: null });
    expect(r.status).toBe(401);
    expect(await reasonOf(r)).toBe('signInRequired');
    const bad = await call(VIDEOS, { token: 'lio_notavalidtoken000' });
    expect(bad.status).toBe(401);
    expect(await reasonOf(bad)).toBe('signInExpired');
    expect(web.calls.map((c) => c.url)).toEqual(['https://lichess.org/api/account']);
  });

  it('forwards the call with the key in a header, asks Lichess once a day per sign-in and stores no token', async () => {
    const r = await call(VIDEOS);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ kind: 'youtube#videoListResponse', items: [] });
    expect(r.headers.get('x-yt-used')).toBe('1');
    expect(r.headers.get('x-yt-budget')).toBe(String(USER_DAILY));
    const google = web.calls.find((c) => c.url.startsWith('https://www.googleapis.com/'))!;
    expect(google.url).toBe(`https://www.googleapis.com/youtube/v3/${VIDEOS.replace(/,/g, '%2C')}`);
    expect(google.url).not.toContain(KEY);
    expect(google.headers.get('x-goog-api-key')).toBe(KEY);
    expect(google.headers.get('authorization')).toBeNull();
    // Again: Lichess isn't asked (this Worker remembers), nor after a restart (the Durable Object does).
    await call(VIDEOS);
    forgetSignIns();
    await call(VIDEOS);
    expect(web.calls.filter((c) => c.url.includes('lichess.org'))).toHaveLength(1);
    const stored = JSON.stringify([...budget.storage.data]);
    expect(stored).not.toContain(TOKEN);
    expect(stored).toContain('someplayer');
  });

  it('checks at most 30 new sign-ins a minute with Lichess, so made-up tokens can’t flood it', async () => {
    for (let i = 0; i < 30; i++) expect((await call(VIDEOS, { token: `lio_madeup${String(i).padStart(12, '0')}` })).status).toBe(401);
    const r = await call(VIDEOS);
    expect(r.status).toBe(503);
    expect(await reasonOf(r)).toBe('lichessBusy');
    expect(web.calls).toHaveLength(30);
  });

  it('when Lichess can’t be reached answers 503, not a refusal', async () => {
    web.lichess = 502;
    const r = await call(VIDEOS);
    expect(r.status).toBe(503);
    expect(await reasonOf(r)).toBe('lichessDown');
  });

  it('says in status whether the key is there and, signed in, today’s use', async () => {
    await call(VIDEOS);
    const s = await (await call('status')).json();
    expect(s).toEqual({ shared: true, budget: USER_DAILY, search: USER_SEARCH, signedIn: true, used: { units: 1, search: 0 } });
  });
});

describe('the shared YouTube key: budgets', () => {
  it('counts units per call, search tighter, and resets at midnight Pacific time', () => {
    const day = '2026-12-20';
    let c = charge(undefined, undefined, 1, false, day);
    expect(c).toMatchObject({ ok: true, user: { units: 1, search: 0 }, total: { units: 1 } });
    c = charge({ day, units: USER_DAILY - 1, search: 0 }, undefined, 1, false, day);
    expect(c.ok).toBe(true);
    c = charge({ day, units: USER_DAILY, search: 0 }, undefined, 1, false, day);
    expect(c).toMatchObject({ ok: false, reason: 'userBudget' });
    c = charge({ day, units: 300, search: USER_SEARCH }, undefined, 100, true, day);
    expect(c).toMatchObject({ ok: false, reason: 'searchBudget' });
    expect(charge({ day, units: 300, search: USER_SEARCH }, undefined, 1, false, day).ok).toBe(true);
    c = charge(undefined, { day, units: SHARED_DAILY, search: 0 }, 1, false, day);
    expect(c).toMatchObject({ ok: false, reason: 'sharedBudget' });
    // Yesterday's counts don't count.
    expect(charge({ day: '2026-12-19', units: USER_DAILY, search: USER_SEARCH }, { day: '2026-12-19', units: SHARED_DAILY, search: 0 }, 100, true, day).ok).toBe(true);
    // 23:30 in Los Angeles is the next day in UTC, the same quota day.
    expect(quotaDay(Date.parse('2026-12-21T07:30:00Z'))).toBe('2026-12-20');
    expect(quotaDay(Date.parse('2026-12-21T08:30:00Z'))).toBe('2026-12-21');
    // The app and the server agree on the numbers.
    expect(SHARED_USER_DAILY).toBe(USER_DAILY);
    expect(SHARED_USER_SEARCHES * 100).toBe(USER_SEARCH);
  });

  it('refuses a user’s fourth search of the day and the call past their share, without calling YouTube', async () => {
    const search = 'search?part=snippet&type=video&q=najdorf&maxResults=15';
    for (let i = 0; i < USER_SEARCH / 100; i++) expect((await call(search)).status).toBe(200);
    const fourth = await call(search);
    expect(fourth.status).toBe(429);
    expect(await reasonOf(fourth)).toBe('searchBudget');
    const before = web.calls.length;
    budget.storage.data.set('u:someplayer', { day: quotaDay(Date.now()), units: USER_DAILY, search: USER_SEARCH });
    const over = await call(VIDEOS);
    expect(over.status).toBe(429);
    expect(await reasonOf(over)).toBe('userBudget');
    expect(over.headers.get('x-yt-used')).toBe(String(USER_DAILY));
    expect(web.calls.length).toBe(before);
  });

  it('forgets sign-ins after a day', async () => {
    let now = Date.parse('2026-12-20T18:00:00Z');
    const b = budgetNamespace(() => now);
    const h = 'a'.repeat(64);
    const stub = b.ns.get();
    await stub.fetch(new Request(`https://yt-budget/verdict?h=${h}`, { method: 'PUT', body: JSON.stringify({ user: 'someplayer' }) }));
    expect((await stub.fetch(new Request(`https://yt-budget/verdict?h=${h}`))).status).toBe(200);
    await stub.fetch(new Request('https://yt-budget/spend', { method: 'POST', body: JSON.stringify({ user: 'someplayer', units: 1 }) }));
    now += VERDICT_MS + 1000;
    expect((await stub.fetch(new Request(`https://yt-budget/verdict?h=${h}`))).status).toBe(404);
    // The first call of a new day clears them out.
    await stub.fetch(new Request('https://yt-budget/spend', { method: 'POST', body: JSON.stringify({ user: 'someplayer', units: 1 }) }));
    expect([...b.storage.data.keys()].filter((k) => k.startsWith('t:'))).toEqual([]);
  });
});
