import { afterEach, describe, expect, it, vi } from 'vitest';
import { decide, handlePush, oneFromStop, StopWatch, FAST_MS, MAX_QUERY, REMIND_MS, TEST_EVERY_MS, WATCH_TTL_MS, type WatchInfo, type WatchStorage } from '../worker/watch';
import { newestGames, tailText } from '../worker/stop';
import { isPushEndpoint, makeVapid, sendPush, vapidJwt } from '../worker/push';
import { COOL_OFF, stopCheck, type SessionGame } from '../lib/stopRule';

const MIN = 60_000;

function memoryStorage(): WatchStorage & { data: Map<string, unknown>; alarm?: number } {
  const data = new Map<string, unknown>();
  const s = {
    data,
    alarm: undefined as number | undefined,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
    delete: async (k: string) => data.delete(k),
    deleteAll: async () => data.clear(),
    setAlarm: async (t: number) => void (s.alarm = t),
    deleteAlarm: async () => void (s.alarm = undefined),
  };
  return s;
}

describe('stop watcher', () => {
  it('tells you once when the rule says stop, then the running total at most every half hour, not after every game', () => {
    const rule = { games: 0, losses: 3, drop: 0, onTime: false };
    const t0 = 10 * 3600_000;
    // Games 8 minutes apart (blitz), each looked at a minute after it ends.
    const g = (i: number, score: number, rating: number): SessionGame => ({ at: t0 + i * 8 * MIN, score, lostOnTime: false, rating, speed: 'blitz' });
    const games = [g(0, 1, 2144), g(1, 0, 2150), g(2, 0, 2143), g(3, 0, 2136)];
    const when = (n: number) => t0 + (n - 1) * 8 * MIN + MIN;
    const look = (n: number, prev: Parameters<typeof decide>[1]) => decide(stopCheck(games.slice(0, n), rule, when(n)), prev, when(n));
    expect(look(3, undefined)).toEqual({});
    const first = look(4, undefined);
    expect(first.message?.title).toBe('Time to stop');
    expect(first.message?.body).toMatch(/You've lost 3 in a row.*2 hours/);
    expect(look(4, first.next)).toEqual({});
    // A win and a few more games after the stop: nothing for half an hour…
    games.push(g(4, 1, 2143), g(5, 0, 2136), g(6, 0, 2129), g(7, 1, 2122));
    let told = first.next;
    for (let n = 5; n <= 7; n++) expect(look(n, told)).toEqual({});
    // …then one notice with the running total.
    games.push(g(8, 0, 2129));
    const total = look(9, told);
    expect(when(9) - when(4)).toBeGreaterThanOrEqual(REMIND_MS);
    expect(total.message?.title).toBe('5 games past your stop');
    expect(total.message?.body).toMatch(/won 2, lost 3 and 7 points down/);
    told = total.next;
    games.push(g(9, 0, 2122));
    expect(look(10, told)).toEqual({});
    // The rule saying stop again in the same two hours (3 losses in a row again) is the same stop.
    games.push(g(10, 0, 2115), g(11, 0, 2108));
    expect(look(12, told).message?.title ?? '').not.toBe('Time to stop');
    // Two hours after the rule last said stop (game 10): nothing more to say.
    const over = t0 + 80 * MIN + COOL_OFF + MIN;
    expect(decide(stopCheck(games, rule, over), told, over)).toEqual({});
  });

  it('knows when you are one game from your stop', () => {
    const rule = { games: 10, losses: 3, drop: 0, onTime: true };
    const now = 10 * 3600_000;
    const s = (scores: number[]) => ({ reasons: [], session: scores.map((score, i) => ({ at: now - (i + 1) * 10 * MIN, score, lostOnTime: false })) });
    expect(oneFromStop(s([0, 0, 1]), rule, now)).toMatch(/^2 losses in a row/);
    expect(oneFromStop(s([0, 1, 1]), rule, now)).toBeUndefined(); // a loss on time could stop any game: not counted
    expect(oneFromStop(s([1, 1, 1, 1, 1, 1, 1, 1, 1]), rule, now)).toMatch(/9 of 10 games/);
    expect(oneFromStop({ reasons: ['x'], session: s([0, 0, 0]).session }, rule, now)).toBeUndefined();
  });

  it('signs its pushes with its own key (VAPID)', async () => {
    const v = await makeVapid();
    const jwt = await vapidJwt(v, 'https://web.push.apple.com/abc', Date.UTC(2026, 11, 1), 'https://chess.oxagon.workers.dev');
    const [h, c, sig] = jwt.split('.');
    const claims = JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/')));
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://chess.oxagon.workers.dev' });
    const pub = await crypto.subtle.importKey('raw', Uint8Array.from(atob(v.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const bytes = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice(0, (4 - (sig.length % 4)) % 4)), (x) => x.charCodeAt(0));
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, bytes, new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });

  it('watches your Chess.com games and pushes once the rule says stop', async () => {
    const now = Date.now();
    const pushes: string[] = [];
    let games = 2;
    const fetcher = async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://api.chess.com/')) {
        const list = Array.from({ length: games }, (_, i) => ({
          end_time: Math.floor((now - (games - i) * 8 * MIN) / 1000),
          time_class: 'blitz',
          rules: 'chess',
          white: { username: 'Me', result: 'resigned', rating: 1950 - i * 8 },
          black: { username: 'opp', result: 'win' },
        }));
        return new Response(JSON.stringify({ games: list }));
      }
      if (url.startsWith('https://fcm.googleapis.com/')) {
        pushes.push(String((init?.headers as Record<string, string>).Authorization).slice(0, 6));
        return new Response(null, { status: 201 });
      }
      return new Response('?', { status: 404 });
    };
    const storage = memoryStorage();
    const w = new StopWatch({ storage }, undefined, fetcher);
    await w.fetch(new Request('https://watch/key', { method: 'POST' }));
    const res = await w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: 'cc=Me&games=0&losses=3&drop=0&ontime=0' }) }));
    expect(res.status).toBe(200);
    await w.alarm();
    // Two losses: one from your stop — a heads-up, and it looks every few seconds now.
    expect(pushes).toEqual(['vapid ']);
    expect((await (await w.fetch(new Request('https://watch/message'))).json()).body).toMatch(/^2 losses in a row\. One more/);
    expect(storage.alarm! - Date.now()).toBeLessThanOrEqual(FAST_MS);
    await w.alarm();
    expect(pushes).toHaveLength(1); // one heads-up a session
    games = 3;
    await w.alarm();
    expect(pushes).toHaveLength(2);
    const msg = await (await w.fetch(new Request('https://watch/message'))).json();
    expect(msg.title).toBe('Time to stop');
    await w.alarm();
    expect(pushes).toHaveLength(2); // nothing new
    expect(storage.alarm! - Date.now()).toBeLessThanOrEqual(FAST_MS); // past your stop: each next game is caught at once
    // Turned off: everything gone.
    await w.fetch(new Request('https://watch/stop', { method: 'POST' }));
    expect(storage.data.size).toBe(0);
  });
});

describe('the stop watcher keeps going', () => {
  afterEach(() => vi.useRealTimers());
  const loss = (at: number, rating = 1950) => ({ end_time: Math.floor(at / 1000), time_class: 'blitz', rules: 'chess', white: { username: 'Me', result: 'resigned', rating }, black: { username: 'opp', result: 'win' } });
  const setup = (fetcher: (url: string, init?: RequestInit) => Promise<Response>) => {
    const storage = memoryStorage();
    const w = new StopWatch({ storage }, undefined, fetcher);
    return { storage, w };
  };
  const watch = async (w: StopWatch) => {
    await w.fetch(new Request('https://watch/key', { method: 'POST' }));
    await w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: 'cc=Me&games=0&losses=3&drop=0&ontime=0' }) }));
  };
  const status = async (w: StopWatch) => (await (await w.fetch(new Request('https://watch/status'))).json()) as WatchInfo;

  it('sets its next look before it looks, so a look that is cut short never ends the watching', async () => {
    let alarmDuringLook: number | undefined;
    const { storage, w } = setup(async (url) => {
      if (url.startsWith('https://api.chess.com/')) {
        alarmDuringLook = storage.alarm;
        throw new Error('cut short');
      }
      return new Response(null, { status: 201 });
    });
    await watch(w);
    storage.alarm = undefined;
    const t = Date.now();
    await w.alarm();
    expect(alarmDuringLook).toBeGreaterThan(t);
    expect(storage.alarm).toBeGreaterThan(t);
  });

  it('a refused subscription: stops looking, and says so (watching: false, when)', async () => {
    const now = Date.now();
    const { storage, w } = setup(async (url) => {
      if (url.startsWith('https://api.chess.com/')) return new Response(JSON.stringify({ games: [loss(now - 20 * MIN), loss(now - 10 * MIN), loss(now - MIN)] }));
      return new Response(null, { status: 410 });
    });
    await watch(w);
    await w.alarm();
    const st = await status(w);
    expect(st.watching).toBe(false);
    expect(st.gone).toBeGreaterThanOrEqual(now);
    expect(storage.alarm).toBeUndefined();
    // Turned on again: watching, the note gone.
    await watch(w);
    expect((await status(w)).watching).toBe(true);
    expect((await status(w)).gone).toBeUndefined();
  });

  it('learns how late your games show up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.UTC(2026, 11, 3, 14);
    vi.setSystemTime(t0);
    const games = [loss(t0 - 30 * MIN, 1990)];
    const { w } = setup(async (url) => (url.startsWith('https://api.chess.com/') ? new Response(JSON.stringify({ games })) : new Response(null, { status: 201 })));
    await watch(w);
    await w.alarm();
    // A game ends at t0 + 1 min; Chess.com lists it by the look at t0 + 5 min (the one before, at t0 + 4 min, didn't see it).
    vi.setSystemTime(t0 + 4 * MIN);
    await w.alarm();
    games.push(loss(t0 + MIN, 1982));
    vi.setSystemTime(t0 + 5 * MIN);
    await w.alarm();
    expect((await status(w)).lagMs).toBe(3.5 * MIN);
  });
});

describe('the stop watcher only does what a phone needs', () => {
  afterEach(() => vi.useRealTimers());
  const QUERY = 'cc=Me&games=0&losses=3&drop=0&ontime=0';
  const setup = () => {
    const posted: string[] = [];
    const fetcher = async (url: string) => {
      if (url.startsWith('https://api.chess.com/')) return new Response(JSON.stringify({ games: [] }));
      posted.push(url);
      return new Response(null, { status: 201 });
    };
    const storage = memoryStorage();
    return { storage, posted, w: new StopWatch({ storage }, undefined, fetcher) };
  };
  const call = (w: StopWatch, action: string, body?: unknown) =>
    w.fetch(new Request(`https://watch/${action}`, { method: body === undefined && (action === 'status' || action === 'message') ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) }));
  const watch = (w: StopWatch, endpoint = 'https://fcm.googleapis.com/fcm/send/abc1', query = QUERY) => call(w, 'watch', { subscription: { endpoint }, query });
  const status = async (w: StopWatch) => (await (await call(w, 'status')).json()) as WatchInfo;

  it("knows the browsers' push services, and nothing else", () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bH',
      'https://fcm.googleapis.com/wp/dQw4w9WgXcQ',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABf',
      'https://web.push.apple.com/QGuQyavXutnMH6',
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',
    ])
      expect(isPushEndpoint(ok), ok).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com:8443/fcm/send/x',
      'https://me@fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evil.example/fcm.googleapis.com/x',
      'https://push.apple.com.evil.example/x',
      'https://notify.windows.com/w/',
      'https://example.com/',
      'https://169.254.169.254/latest',
      'javascript:alert(1)',
      'not a url',
      42,
      undefined,
    ])
      expect(isPushEndpoint(bad), String(bad)).toBe(false);
  });

  it('refuses a subscription that is not a push service, or a query too long to be a stop check', async () => {
    const { w, posted } = setup();
    await call(w, 'key');
    expect((await watch(w, 'https://example.com/hook')).status).toBe(400);
    expect((await watch(w, 'https://fcm.googleapis.com/fcm/send/abc1', 'x'.repeat(MAX_QUERY + 1))).status).toBe(400);
    expect((await status(w)).watching).toBe(false);
    expect((await watch(w)).status).toBe(200);
    expect((await status(w)).watching).toBe(true);
    // Never posts anywhere else, even with an address kept from before they were checked.
    const v = await makeVapid();
    expect(await sendPush({ endpoint: 'https://example.com/hook' }, v, { now: Date.now(), subject: 'https://tabiya.test', fetcher: (async () => { throw new Error('asked'); }) as typeof fetch })).toBe(410);
    expect(posted).toEqual([]);
  });

  it('drops a watcher kept from before with an address that is not a push service', async () => {
    const { w, storage } = setup();
    await call(w, 'key');
    await watch(w);
    await storage.put('sub', { endpoint: 'https://example.com/hook' });
    await w.alarm();
    expect(storage.data.size).toBe(0);
    expect(storage.alarm).toBeUndefined();
  });

  it('sends a test notification at most once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.UTC(2026, 11, 3, 14);
    vi.setSystemTime(t0);
    const { w, posted } = setup();
    await call(w, 'key');
    await watch(w);
    expect(await (await call(w, 'test')).json()).toEqual({ status: 201 });
    vi.setSystemTime(t0 + TEST_EVERY_MS - 1000);
    const again = await call(w, 'test');
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ retryAfter: 1 });
    expect(posted).toHaveLength(1);
    vi.setSystemTime(t0 + TEST_EVERY_MS);
    expect(await (await call(w, 'test')).json()).toEqual({ status: 201 });
    expect(posted).toHaveLength(2);
  });

  it('ends a month after the app last handed it its subscription, keeps its key, and starts again when the app does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.UTC(2026, 11, 3, 14);
    vi.setSystemTime(t0);
    const { w, storage } = setup();
    const { publicKey } = await (await call(w, 'key')).json();
    await watch(w);
    // Renewed (the app opened) on day 20: still going on day 45.
    vi.setSystemTime(t0 + 20 * 86_400_000);
    await watch(w);
    vi.setSystemTime(t0 + 45 * 86_400_000);
    await w.alarm();
    expect((await status(w)).watching).toBe(true);
    expect(storage.alarm).toBeGreaterThan(Date.now());
    // Not renewed for over 30 days: it ends.
    const end = t0 + 20 * 86_400_000 + WATCH_TTL_MS + 60_000;
    vi.setSystemTime(end);
    await w.alarm();
    const st = await status(w);
    expect(st).toMatchObject({ watching: false, expired: end, last: null });
    expect(storage.alarm).toBeUndefined();
    expect([...storage.data.keys()].sort()).toEqual(['expired', 'vapid']);
    // The app opens again: the same key, so the phone's subscription still works with it.
    expect((await (await call(w, 'key')).json()).publicKey).toBe(publicKey);
    await watch(w);
    expect(await status(w)).toMatchObject({ watching: true });
    expect((await status(w)).expired).toBeUndefined();
  });

  it('a watcher from before renewals were noted counts its month from its next look', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.UTC(2026, 11, 3, 14);
    vi.setSystemTime(t0);
    const { w, storage } = setup();
    await call(w, 'key');
    await watch(w);
    await storage.delete('renewed');
    vi.setSystemTime(t0 + 60 * 86_400_000);
    await w.alarm();
    expect(storage.data.get('renewed')).toBe(t0 + 60 * 86_400_000);
    expect((await status(w)).watching).toBe(true);
  });

  it('in the Worker: the right method, a real id and a small body, or it never reaches a watcher', async () => {
    const reached: string[] = [];
    const ns = {
      idFromName: (n: string) => n,
      get: () => ({ fetch: async (r: Request) => (reached.push(`${r.method} ${new URL(r.url).pathname} ${await r.text()}`), new Response('{}')) }),
    };
    const id = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
    const req = (action: string, method: string, body?: string, qid = id) => new Request(`https://tabiya.test/api/push/${action}?id=${qid}`, { method, body });
    expect((await handlePush(req('test', 'GET'), 'test', ns)).status).toBe(405);
    expect((await handlePush(req('status', 'POST', '{}'), 'status', ns)).status).toBe(405);
    expect((await handlePush(req('watch', 'POST', '{}', 'short'), 'watch', ns)).status).toBe(400);
    expect((await handlePush(req('watch', 'POST', 'x'.repeat(9000)), 'watch', ns)).status).toBe(413);
    expect(reached).toEqual([]);
    expect((await handlePush(req('watch', 'POST', '{"a":1}'), 'watch', ns)).status).toBe(200);
    expect((await handlePush(req('status', 'GET'), 'status', ns)).status).toBe(200);
    expect(reached).toEqual(['POST /watch {"a":1}', 'GET /status ']);
  });
});

describe("reading the end of Chess.com's archive", () => {
  const game = (t: number, i: number) => ({ url: `https://www.chess.com/game/live/${i}`, pgn: '[Event "Live Chess"]\n1. e4 e5 {[%clk 0:03:00]} ]', end_time: t, time_class: 'blitz', rules: 'chess', white: { username: 'Me', result: 'win', rating: 2000 }, black: { username: 'opp', result: 'resigned' } });
  const text = JSON.stringify({ games: Array.from({ length: 300 }, (_, i) => game(1_000_000 + i * 600, i)) });
  it('only the newest games, back to when it needs (each parsed on its own)', () => {
    const since = (1_000_000 + 290 * 600) * 1000;
    const got = newestGames(text, since)!;
    expect(got.filter((g) => g.end_time * 1000 >= since).map((g) => g.end_time)).toEqual(Array.from({ length: 10 }, (_, i) => 1_000_000 + (290 + i) * 600));
    expect(got.length).toBeLessThan(15);
    expect(newestGames('{"something":"else"}', since)).toBeUndefined();
  });
  it('keeps only the last bytes of a long response, and its newest games read the same', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const bytes = new TextEncoder().encode(text);
        for (let i = 0; i < bytes.length; i += 4096) c.enqueue(bytes.slice(i, i + 4096));
        c.close();
      },
    });
    const { text: tail, cut } = await tailText(new Response(stream), 20_000);
    expect(cut).toBe(true);
    expect(tail.length).toBeLessThan(30_000);
    const since = (1_000_000 + 295 * 600) * 1000;
    expect(newestGames(tail, since)!.slice(-5).map((g) => g.end_time)).toEqual(newestGames(text, since)!.slice(-5).map((g) => g.end_time));
  });
});
