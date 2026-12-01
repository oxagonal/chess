import { describe, expect, it } from 'vitest';
import { decide, oneFromStop, StopWatch, FAST_MS, type WatchStorage } from '../worker/watch';
import { makeVapid, vapidJwt } from '../worker/push';
import type { StopCheck } from '../lib/stopRule';

const MIN = 60_000;
const check = (n: number, reasons: string[], first = 1000): StopCheck => ({
  reasons,
  session: Array.from({ length: n }, (_, i) => ({ at: first + (n - 1 - i) * 10 * MIN, score: 0, lostOnTime: false })),
});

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
  it('tells you when the rule first says stop, then after each game past it — never twice for one game', () => {
    expect(decide(check(2, []), undefined)).toEqual({});
    const first = decide(check(3, ["you've lost 3 in a row"]), undefined);
    expect(first.message?.title).toBe('Time to stop');
    expect(first.message?.body).toMatch(/You've lost 3 in a row/);
    expect(decide(check(3, ["you've lost 3 in a row"]), first.next)).toEqual({});
    const past = decide(check(4, ["you've lost 4 in a row"]), first.next);
    expect(past.message?.title).toBe('One game past your stop');
    expect(decide(check(6, ['x']), past.next).message?.title).toBe('3 games past your stop');
    // A new session: the first stop again.
    expect(decide(check(3, ['x'], 9_000_000), past.next).message?.title).toBe('Time to stop');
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
      if (url.startsWith('https://push.example/')) {
        pushes.push(String((init?.headers as Record<string, string>).Authorization).slice(0, 6));
        return new Response(null, { status: 201 });
      }
      return new Response('?', { status: 404 });
    };
    const storage = memoryStorage();
    const w = new StopWatch({ storage }, undefined, fetcher);
    await w.fetch(new Request('https://watch/key', { method: 'POST' }));
    const res = await w.fetch(new Request('https://watch/watch', { method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://push.example/1' }, query: 'cc=Me&games=0&losses=3&drop=0&ontime=0' }) }));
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
