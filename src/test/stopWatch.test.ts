import { afterEach, describe, expect, it, vi } from 'vitest';
import { decide, handlePush, oneFromStop, StopWatch, FAST_MS, MAX_QUERY, REMIND_MS, TEST_EVERY_MS, WATCH_TTL_MS, type WatchInfo, type WatchStorage } from '../worker/watch';
import { kindestOrder, knownGames, type ChesscomKnown } from '../worker/chesscomCopies';
import { newestGames, tailText } from '../worker/stop';
import { lockKeyIn } from '../services/stopWatch';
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
    // The points rule goes by one site's rating at one speed, so the loss it tries is there too.
    const rated = [1984, 1992, 2000].map((rating, i) => ({ at: now - (i + 1) * 10 * MIN, score: i < 2 ? 0 : 1, lostOnTime: false, rating, speed: 'blitz', site: 'chesscom' as const }));
    expect(oneFromStop({ reasons: [], session: rated }, { games: 0, losses: 0, drop: 20, onTime: false }, now)).toBeTruthy();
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

  it('watches your games and pushes once the rule says stop', async () => {
    const now = Date.now();
    const pushes: string[] = [];
    let games = 2;
    const fetcher = async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://lichess.org/')) {
        const list = Array.from({ length: games }, (_, i) => ({
          createdAt: now - (games - i) * 8 * MIN - 5 * MIN,
          lastMoveAt: now - (games - i) * 8 * MIN,
          status: 'resign',
          speed: 'blitz',
          winner: 'black',
          players: { white: { user: { id: 'me' }, rating: 1950 - i * 8, ratingDiff: -8 }, black: { user: { id: 'opp' } } },
        }));
        return new Response(list.map((g) => JSON.stringify(g)).join('\n'));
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
    const res = await w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: 'li=Me&games=0&losses=3&drop=0&ontime=0' }) }));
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

  it('keeps your rule as last read when reading it again fails, and says so when it never could', async () => {
    const now = Date.now();
    let rule: unknown = { chesscom: 'Me', games: 0, losses: 3, drop: 0, onTime: false };
    const storage = memoryStorage();
    const w = new StopWatch({ storage }, undefined, async (url) => (url.startsWith('https://api.chess.com/') ? new Response(JSON.stringify({ games: [loss(now - MIN)] })) : new Response(null, { status: 201 })));
    (w as unknown as { accountRule: () => Promise<unknown> }).accountRule = async () => rule;
    const hand = () => w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: 'acct=me/k1' }) }));
    await w.fetch(new Request('https://watch/key', { method: 'POST' }));
    await hand();
    await w.alarm();
    expect((await status(w)).last).toMatchObject({ games: 1, failed: [] });
    rule = undefined;
    await hand();
    await w.alarm();
    expect((await status(w)).last).toMatchObject({ games: 1, failed: [] });
    await storage.delete('doc');
    await w.alarm();
    expect((await status(w)).last).toMatchObject({ games: 0, failed: ['your stop rule'] });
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

  it('sends the lock message with a stop, again if it fails and if you play on, and once per stop', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.UTC(2026, 11, 28, 18);
    vi.setSystemTime(t0);
    const KEY = 'aB3dE5fG7hJ9kL2mN4pQ6r';
    const ends = [20, 12, 4].map((m) => t0 - m * MIN);
    const locks: unknown[] = [];
    let bark = 500;
    const fetcher = async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://lichess.org/api/users/status')) return new Response('[{"id":"me"}]');
      if (url.startsWith('https://lichess.org/')) return new Response(ends.map((at) => JSON.stringify({ createdAt: at - 5 * MIN, lastMoveAt: at, status: 'resign', speed: 'blitz', winner: 'black', players: { white: { user: { id: 'me' } }, black: { user: { id: 'opp' } } } })).join('\n'));
      if (url === 'https://api.day.app/push') {
        locks.push(JSON.parse(String(init!.body)));
        return new Response('{}', { status: bark });
      }
      return new Response(null, { status: 201 });
    };
    const w = new StopWatch({ storage: memoryStorage() }, undefined, fetcher);
    const hand = (lock?: string) => call(w, 'watch', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: 'li=Me&games=0&losses=3&drop=0&ontime=0', lock });
    await call(w, 'key');
    await hand('../evil');
    expect((await call(w, 'lock', {})).status).toBe(409);
    await hand(KEY);
    await hand(); // (the service worker renewing the subscription: the key stays)
    await w.alarm();
    expect(locks).toEqual([{ device_key: KEY, title: 'Time to stop', body: 'Your stop rule says so.', group: 'Tabiya', level: 'timeSensitive' }]);
    expect((await status(w)).lockFailed).toEqual({ at: t0, status: 500 });
    bark = 200;
    vi.setSystemTime(t0 + MIN);
    await w.alarm();
    await w.alarm();
    expect(locks).toHaveLength(2);
    expect((await status(w)).lockFailed).toBeUndefined();
    // Two more games half an hour on: the running total, and the lock again.
    ends.push(t0 + 20 * MIN, t0 + 30 * MIN);
    vi.setSystemTime(t0 + 33 * MIN);
    await w.alarm();
    await w.alarm();
    expect(locks).toHaveLength(3);
    // A test, at most once a minute; then taken out.
    expect(await (await call(w, 'lock', {})).json()).toEqual({ status: 200 });
    expect((await call(w, 'lock', {})).status).toBe(429);
    await hand('');
    expect((await call(w, 'lock', {})).status).toBe(409);
    expect(locks).toHaveLength(4);
  });

  it("finds the key in what's pasted from Bark", () => {
    const KEY = 'aB3dE5fG7hJ9kL2mN4pQ6r';
    for (const t of [KEY, ` ${KEY}\n`, `https://api.day.app/${KEY}`, `https://api.day.app/${KEY}/Title/Body?sound=x`, `curl https://api.day.app/${KEY}/hi`]) expect(lockKeyIn(t), t).toBe(KEY);
    for (const t of ['', 'hello', 'https://api.day.app/', 'https://example.com/aB3dE5fG7hJ9kL2mN4pQ6r']) expect(lockKeyIn(t), t).toBeUndefined();
  });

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

describe("Chess.com's copies, each handed out for 30 minutes", () => {
  afterEach(() => vi.useRealTimers());
  const T0 = Date.UTC(2026, 11, 28, 18);
  const two = (n: number) => String(n).padStart(2, '0');
  type Played = { at: number; r: 'W' | 'L' | 'D' | 'T' };
  /** Blitz games ending `at`; T is a loss on time. */
  const session = (results: string, first: number, gap: number): Played[] => [...results].map((r, i) => ({ at: first + i * gap, r: r as Played['r'] }));
  const pgn = (g: Played, i: number) => {
    const d = new Date(g.at);
    const how = { W: 'Me won by checkmate', L: 'opp won by resignation', T: 'opp won on time', D: 'Game drawn by agreement' }[g.r];
    return `[Event "Live Chess"]\n[White "Me"]\n[Black "opp"]\n[Result "${g.r === 'W' ? '1-0' : g.r === 'D' ? '1/2-1/2' : '0-1'}"]\n[TimeControl "300"]\n[Termination "${how}"]\n[EndDate "${d.getUTCFullYear()}.${two(d.getUTCMonth() + 1)}.${two(d.getUTCDate())}"]\n[EndTime "${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} GMT+0000"]\n[Link "https://www.chess.com/game/live/${i}"]\n\n1. e4 *`;
  };
  /** Chess.com as it was measured: a copy is made when it's first asked for, then handed out for 30 minutes. */
  const site = (games: Played[]) => {
    const copies = new Map<string, { at: number; body: string }>();
    const asked: { at: number; what: string; age: number }[] = [];
    const down = new Set<string>();
    const make = (what: string, now: number) => {
      const done = games.filter((g) => g.at <= now);
      if (what === 'pgn') return done.map(pgn).reverse().join('\n\n');
      const n = (rs: string) => done.filter((g) => rs.includes(g.r)).length;
      if (what === 'stats') return JSON.stringify({ chess_blitz: { last: { date: (done.at(-1)?.at ?? T0 - 86_400_000) / 1000, rating: 1900 }, record: { win: 500 + n('W'), loss: 480 + n('LT'), draw: 60 + n('D') } } });
      return JSON.stringify({ games: done.map((g) => ({ end_time: g.at / 1000, time_class: 'blitz', rules: 'chess', rated: true, white: { username: 'Me', rating: 1900, result: { W: 'win', L: 'resigned', T: 'timeout', D: 'agreed' }[g.r] }, black: { username: 'opp', result: g.r === 'W' ? 'checkmated' : 'win' } })) });
    };
    const fetcher = async (url: string) => {
      if (!url.startsWith('https://api.chess.com/')) return new Response(null, { status: 201 });
      const what = url.endsWith('/stats') ? 'stats' : url.endsWith('/pgn') ? 'pgn' : 'list';
      const now = Date.now();
      if (down.has(what)) {
        asked.push({ at: now, what, age: -1 });
        return new Response('', { status: 503 });
      }
      let c = copies.get(what);
      if (!c || now - c.at >= 30 * MIN) copies.set(what, (c = { at: now, body: make(what, now) }));
      asked.push({ at: now, what, age: now - c.at });
      return new Response(c.body, { headers: { age: String(Math.floor((now - c.at) / 1000)) } });
    };
    return { fetcher, asked, copies, down };
  };
  /** The real watcher from `from` until `to`, waking when it asked to: what it told you, and when. */
  const play = async (s: ReturnType<typeof site>, from: number, to: number, rule = 'games=10&losses=3&drop=0&ontime=1') => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(from);
    const storage = memoryStorage();
    const w = new StopWatch({ storage }, undefined, s.fetcher);
    await w.fetch(new Request('https://watch/key', { method: 'POST' }));
    await w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: `cc=Me&${rule}` }) }));
    const told: { at: number; title: string; body: string }[] = [];
    let longest = 0;
    while (storage.alarm! < to) {
      longest = Math.max(longest, storage.alarm! - Date.now());
      vi.setSystemTime(storage.alarm!);
      await w.alarm();
      const m = (await (await w.fetch(new Request('https://watch/message'))).json()) as (typeof told)[number];
      if (m.at && m.at !== told.at(-1)?.at) told.push(m);
    }
    const last = ((await (await w.fetch(new Request('https://watch/status'))).json()) as WatchInfo).last;
    return { told, longest, last };
  };

  it('are read in turn, so a stop is usually told within 10 minutes, with a request every 10', async () => {
    const waits: number[] = [];
    for (let phase = 0; phase < 30; phase += 3) {
      // Three losses in a row at the 8th game, and five more after it.
      const games = session('LWLLWLLLWLLLL', T0 + 90 * MIN + phase * MIN, 6.5 * MIN);
      const s = site(games);
      const { told, longest } = await play(s, T0, games.at(-1)!.at + 60 * MIN);
      const stop = told.find((m) => m.title === 'Time to stop')!;
      expect(stop.body).toMatch(/^You've lost 3 in a row\./);
      waits.push((stop.at - games[7].at) / MIN);
      expect(told.filter((m) => m.title === 'Time to stop')).toHaveLength(1);
      // Never the same copy twice, and never long without a look (the app takes 10 minutes for a stopped watcher).
      expect(s.asked.every((a) => a.age === 0)).toBe(true);
      expect(s.asked.length).toBeLessThanOrEqual((games.at(-1)!.at + 60 * MIN - T0) / (10 * MIN) + 1);
      expect(longest).toBeLessThanOrEqual(3 * MIN);
    }
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(0);
    // (One of the ten waits for the next list: a win came right after the third loss, and the ratings page can't say so.)
    expect(waits.filter((m) => m > 10.5)).toHaveLength(1);
    expect(Math.max(...waits)).toBeLessThanOrEqual(20.5);
    expect(waits.reduce((a, b) => a + b) / waits.length).toBeLessThan(6.5);
  });

  it('says nothing about a session with no stop in it, and starts from copies someone else asked for', async () => {
    const games = session('WLWLDWLLW', T0 + 5 * MIN, 7 * MIN);
    const s = site(games);
    // (The phone check read the list at the start of the session.)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0 + 6 * MIN);
    await s.fetcher('https://api.chess.com/pub/player/me/games/2026/12');
    const { told, last } = await play(s, T0 + 20 * MIN, T0 + 80 * MIN);
    expect(told.filter((m) => m.title !== 'One more and you stop')).toEqual([]);
    expect(s.asked.slice(1, 3).map((a) => a.what)).toEqual(['list', 'pgn']);
    expect(last).toMatchObject({ games: 9, failed: [] });
    expect(T0 + 80 * MIN - last!.seen!).toBeLessThanOrEqual(10.5 * MIN);
  });

  it('tells you once a session that you are one from your stop, whichever copy the first game was read from', async () => {
    for (let phase = 0; phase < 30; phase++) {
      const games = session('LL', T0 + 90 * MIN + phase * MIN, 5 * MIN);
      const { told } = await play(site(games), T0, games.at(-1)!.at + 100 * MIN);
      expect(told.filter((m) => m.title === 'One more and you stop').length, `phase ${phase}`).toBeLessThanOrEqual(1);
    }
  });

  it('one that fails: the next one is asked a minute later, and the site is said not to answer meanwhile', async () => {
    const games = session('LLL', T0 + 5 * MIN, 6 * MIN);
    const s = site(games);
    s.down.add('list');
    const { told } = await play(s, T0 + 18 * MIN, T0 + 30 * MIN);
    expect(told.map((m) => m.title)).toEqual(['Time to stop']);
    expect(s.asked.slice(0, 2).map((a) => [a.what, (a.at - s.asked[0].at) / MIN])).toEqual([['list', 0], ['pgn', 1]]);
    for (const x of ['pgn', 'stats']) s.down.add(x);
    s.copies.clear();
    const { last } = await play(s, T0 + 18 * MIN, T0 + 30 * MIN);
    expect(last).toMatchObject({ games: 0, failed: ['Chess.com'] });
  });

  it('games only the ratings page counts yet: put in the order least like a stop', () => {
    const show = (streak: number, w: number, d: number, l: number) => kindestOrder(streak, w, d, l).map((x) => (x === 1 ? 'W' : x ? 'D' : 'L')).join('');
    expect(show(0, 0, 0, 3)).toBe('LLL');
    expect(show(2, 1, 0, 2)).toBe('WLL');
    expect(show(0, 1, 0, 2)).toBe('LWL');
    expect(show(1, 1, 1, 5)).toBe('LWLLDLL');
    expect(show(5, 1, 1, 0)).toBe('WD');
    const g = (min: number, score: number, more: Partial<SessionGame> = {}): SessionGame => ({ at: T0 + min * MIN, score, lostOnTime: false, speed: 'blitz', rated: true, ...more });
    const tally = (win: number, loss: number, draw: number, last: number) => ({ blitz: { win, loss, draw, last: T0 + last * MIN, rating: 1880 } });
    const at = (m: number) => T0 + m * MIN;
    // The page at 10 minutes, the list at 20 (two more games, one of them unrated), the page again at 40.
    const known = (win: number, loss: number, draw: number, last: number): ChesscomKnown => ({
      user: 'me',
      games: [g(5, 1), g(12, 0), g(18, 0, { rated: false })],
      taken: { list: at(20), stats: at(40) },
      before: { at: at(10), speeds: tally(10, 10, 1, 5) },
      stats: { at: at(40), speeds: tally(win, loss, draw, last) },
    });
    // Two losses since the list, the last at 36.
    const two = knownGames(known(10, 13, 1, 36), at(40));
    expect(two.sure).toBe(true);
    expect(two.games.slice(3).map((x) => [(x.at - T0) / MIN, x.score, x.rating])).toEqual([[28, 0, undefined], [36, 0, 1880]]);
    // A win among them: which came last isn't known.
    expect(knownGames(known(11, 13, 1, 36), at(40)).sure).toBe(false);
    // Nothing new, a tally that doesn't add up, or a page too old to count from: only what was read.
    for (const [k, now] of [[known(10, 11, 1, 12), at(40)], [known(9, 13, 1, 36), at(40)], [known(10, 13, 1, 36), at(13 * 60)]] as const) expect(knownGames(k, now)).toEqual({ games: k.games, sure: true });
  });
});
