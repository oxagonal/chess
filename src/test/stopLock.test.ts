import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionGame } from '../lib/stopRule';
import { handleStop, longestGame } from '../worker/stop';
import { GAME_MS, lockFrom, MAX_GAME_WAIT, StopWatch, type WatchStorage } from '../worker/watch';

const MIN = 60_000;
const SEC = 1000;
const T0 = Date.UTC(2026, 11, 28, 18);
const KEY = 'aB3dE5fG7hJ9kL2mN4pQ6r';
/** A game from `start` to `end` (minutes from T0), lost unless it says otherwise. */
type Game = { start: number; end: number; won?: boolean };
const at = (m: number) => T0 + m * MIN;

/** Both sites as they answer, and Bark. */
function world(games: Game[], opts: { lichessDown?: () => boolean; bark?: () => number } = {}) {
  const locks: number[] = [];
  const over = (now: number) => games.filter((g) => at(g.end) <= now);
  const copies = new Map<string, { at: number; body: string }>();
  const make: Record<string, (now: number) => string> = {
    list: (now) => JSON.stringify({ games: over(now).map((g) => ({ end_time: at(g.end) / 1000, time_control: '180', time_class: 'blitz', rules: 'chess', rated: true, white: { username: 'Me', rating: 1900, result: g.won ? 'win' : 'resigned' }, black: { username: 'opp', result: g.won ? 'resigned' : 'win' } })) }),
    pgn: () => '',
    stats: (now) => JSON.stringify({ chess_blitz: { last: { date: (over(now).at(-1) ? at(over(now).at(-1)!.end) : T0 - 86_400_000) / 1000, rating: 1900 }, record: { win: 500 + over(now).filter((g) => g.won).length, loss: 480 + over(now).filter((g) => !g.won).length, draw: 60 } } }),
  };
  const fetcher = async (url: string) => {
    const now = Date.now();
    if (url.startsWith('https://lichess.org/api/users/status')) {
      if (opts.lichessDown?.()) return new Response('', { status: 502 });
      const i = games.findIndex((g) => at(g.start) <= now && now < at(g.end));
      return new Response(JSON.stringify([i < 0 ? { id: 'me', online: true } : { id: 'me', online: true, playing: true, playingId: `game${i}` }]));
    }
    if (url.startsWith('https://lichess.org/')) {
      return new Response(over(now).map((g) => JSON.stringify({ createdAt: at(g.start), lastMoveAt: at(g.end), status: 'resign', speed: 'blitz', winner: g.won ? 'white' : 'black', players: { white: { user: { id: 'me' } }, black: { user: { id: 'opp' } } } })).join('\n'));
    }
    if (url.startsWith('https://api.chess.com/')) {
      const what = url.endsWith('/stats') ? 'stats' : url.endsWith('/pgn') ? 'pgn' : 'list';
      let c = copies.get(what);
      if (!c || now - c.at >= 30 * MIN) copies.set(what, (c = { at: now, body: make[what](now) }));
      return new Response(c.body, { headers: { age: String(Math.floor((now - c.at) / 1000)) } });
    }
    if (url === 'https://api.day.app/push') {
      const status = opts.bark?.() ?? 200;
      if (status === 200) locks.push(now);
      return new Response('{}', { status });
    }
    return new Response(null, { status: 201 });
  };
  return { fetcher, locks };
}

/** The real watcher until `to` (minutes), waking when it asked to: when it told you to stop and in which words, and when it locked. */
async function watch(w: ReturnType<typeof world>, who: string, to: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  const data = new Map<string, unknown>();
  let alarm = Infinity;
  const storage: WatchStorage = {
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    put: async (k, v) => void data.set(k, structuredClone(v)),
    delete: async (k) => data.delete(k),
    deleteAll: async () => data.clear(),
    setAlarm: async (t) => void (alarm = t),
    deleteAlarm: async () => void (alarm = Infinity),
  };
  const watcher = new StopWatch({ storage }, undefined, w.fetcher);
  const call = (action: string, body?: unknown) => watcher.fetch(new Request(`https://watch/${action}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
  await call('key', {});
  await call('watch', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc1' }, query: `${who}&games=0&losses=3&drop=0&ontime=0`, lock: KEY });
  const told: { at: number; title: string; body: string }[] = [];
  while (alarm < at(to)) {
    vi.setSystemTime(alarm);
    await watcher.alarm();
    const m = (await (await call('message')).json()) as (typeof told)[number];
    if (m.at && m.at !== told.at(-1)?.at) told.push(m);
  }
  return { stop: told.find((m) => m.title === 'Time to stop')!, locks: w.locks, data };
}

describe('the lock waits for the game you are in', () => {
  afterEach(() => vi.useRealTimers());
  // Three losses, and the next game begins a few seconds after the third.
  const lost: Game[] = [{ start: 1, end: 5 }, { start: 5.2, end: 9 }, { start: 9.2, end: 13 }];

  it('Lichess: lets you finish it, and locks within seconds of its end', async () => {
    const { stop, locks } = await watch(world([...lost, { start: 13, end: 18 }]), 'li=Me', 25);
    expect(stop.at - at(13)).toBeLessThanOrEqual(10 * SEC + SEC);
    expect(stop.body).toMatch(/Finish the game you're in: it locks after that\.$/);
    expect(locks).toHaveLength(1);
    expect(locks[0]).toBeGreaterThanOrEqual(at(18));
    expect(locks[0] - at(18)).toBeLessThanOrEqual(GAME_MS);
  });

  it('Lichess: not in a game, it locks at once', async () => {
    const { stop, locks } = await watch(world(lost), 'li=Me', 25);
    expect(locks).toEqual([stop.at]);
    expect(stop.body).not.toMatch(/Finish/);
  });

  it('Lichess: another game started after that one gets no such wait', async () => {
    const { locks } = await watch(world([...lost, { start: 13, end: 18 }, { start: 18.02, end: 25 }]), 'li=Me', 30);
    expect(locks).toHaveLength(1);
    expect(locks[0] - at(18.02)).toBeLessThanOrEqual(GAME_MS);
  });

  it('Lichess not saying: it asks again a minute later, and locks after half an hour of that', async () => {
    let down = true;
    const w = world([...lost, { start: 13, end: 18 }], { lichessDown: () => down && Date.now() < at(15) });
    expect((await watch(w, 'li=Me', 25)).locks[0]).toBeGreaterThanOrEqual(at(18));
    down = true;
    const never = await watch(world(lost, { lichessDown: () => true }), 'li=Me', 50);
    expect(never.locks).toHaveLength(1);
    expect((never.locks[0] - never.stop.at) / MIN).toBeGreaterThan(30);
    expect((never.locks[0] - never.stop.at) / MIN).toBeLessThan(33);
  });

  it('Chess.com, which doesn’t say: it waits as long as a game can last, and the notification says so', async () => {
    const { stop, locks } = await watch(world([...lost, { start: 13.05, end: 18 }, { start: 18.1, end: 21 }]), 'cc=Me', 60);
    expect(stop.body).toMatch(/Finish the game you're in: it locks in 6 min\.$/);
    expect(locks[0] - stop.at).toBe(6 * MIN);
  });

  it('Bark not answering: tried again each minute, once, whatever it waited before', async () => {
    let status = 500;
    const w = world([...lost, { start: 13, end: 53 }], { bark: () => (Date.now() < at(56) ? 500 : (status = 200)) });
    const { locks, data } = await watch(w, 'li=Me', 70);
    expect(status).toBe(200);
    expect(locks).toHaveLength(1);
    expect(locks[0] - at(56)).toBeLessThanOrEqual(MIN + SEC);
    expect(data.has('lockDue')).toBe(false);
  });

  it('knows how long a game can last', () => {
    expect([longestGame('180'), longestGame('180+2'), longestGame('600'), longestGame('1/86400'), longestGame(undefined)]).toEqual([6 * MIN, 6 * MIN + 160 * SEC, 20 * MIN, undefined, undefined]);
    const game = (g: Partial<SessionGame>): SessionGame => ({ at: T0, score: 0, lostOnTime: false, site: 'chesscom', speed: 'blitz', ...g });
    // (The ratings page has no time control: the last known one at that speed, else the longest usual.)
    expect(lockFrom([game({}), game({ longest: 6 * MIN })], T0)).toBe(at(6));
    expect(lockFrom([game({ speed: 'bullet' }), game({ longest: 6 * MIN })], T0)).toBe(at(3));
    expect(lockFrom([game({ longest: 43 * MIN })], T0)).toBe(T0 + MAX_GAME_WAIT);
    expect(lockFrom([game({ site: 'lichess' }), game({})], T0)).toBe(T0);
    expect(lockFrom([], T0)).toBe(T0);
  });

  it('the phone check lets a Lichess game be finished too', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const link = new URL('https://x/api/stop?li=Me&games=0&losses=3&drop=0&ontime=0');
    const { fetcher } = world([...lost, { start: 13.05, end: 18 }]);
    vi.setSystemTime(at(14));
    expect(await (await handleStop(link, Date.now(), fetcher)).text()).toMatch(/^OK\. Finish the game you're in, then stop\. You've lost 3 in a row/);
    vi.setSystemTime(at(13.02));
    expect(await (await handleStop(link, Date.now(), fetcher)).text()).toMatch(/^STOP\. You've lost 3 in a row/);
  });
});
