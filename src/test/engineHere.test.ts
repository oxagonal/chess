import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const BLACK = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';

/* A stand-in for the browser's Stockfish: depth by depth, up to the one asked for. */
const browser: string[] = [];
class Browser {
  onmessage?: (e: { data: string }) => void;
  terminate() {}
  postMessage(m: string) {
    const say = (data: string) => setTimeout(() => this.onmessage?.({ data }));
    if (m === 'uci') say('uciok');
    if (m === 'isready') say('readyok');
    if (m.startsWith('position')) browser.push(m);
    if (m.startsWith('go')) {
      for (let d = 1; d <= Number(/depth (\d+)/.exec(m)?.[1] ?? 1); d++) say(`info depth ${d} multipv 1 score cp 1 pv d2d4`);
      say('bestmove d2d4');
    }
  }
}

/* A stand-in for the helper: each search is a stream the test writes to. */
interface Search {
  q: Record<string, unknown>;
  say: (o: object) => void;
  lose: () => void;
  stopped: boolean;
}
let there: boolean;
let status: number;
let asked: Search[];
let looks: number;
const helper = async (url: string, init: RequestInit = {}) => {
  if (!String(url).startsWith('http://127.0.0.1:47616')) throw new TypeError('no network');
  if (!there) {
    looks++;
    throw new TypeError('refused');
  }
  if (url.endsWith('/v1/engine')) return looks++, new Response(JSON.stringify({ format: 1, engine: 'Stockfish 19' }));
  if (status !== 200) return new Response(null, { status });
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (x) => void (c = x) });
  const s: Search = { q: JSON.parse(init.body as string), say: (o) => c.enqueue(new TextEncoder().encode(`${JSON.stringify(o)}\n`)), lose: () => c.close(), stopped: false };
  init.signal!.addEventListener('abort', () => {
    s.stopped = true;
    try {
      c.error(new DOMException('', 'AbortError'));
    } catch {
      /* over already */
    }
  });
  asked.push(s);
  return new Response(body);
};
const line = (depth: number, cp: number, move = 'e2e4') => ({ depth, line: 1, cp, moves: [move] });
const search = (n = 0) => vi.waitFor(() => asked[n] ?? Promise.reject(new Error('not asked')));

/** The app's modules, fresh, in a browser that's connected or not. */
async function app(connected = true) {
  vi.resetModules();
  const kept = new Map<string, string>(connected ? [['tabiya.engineHere', '1']] : []);
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  return { ...(await import('../services/engine')), ...(await import('../services/engineHere')), kept };
}

beforeEach(() => {
  there = true;
  status = 200;
  asked = [];
  looks = 0;
  browser.length = 0;
  vi.stubGlobal('fetch', helper);
  vi.stubGlobal('Worker', Browser);
});
afterEach(() => vi.unstubAllGlobals());

describe('Stockfish on this computer', () => {
  it('is left alone until you connect', async () => {
    const a = await app(false);
    expect((await a.analyseOnce(FEN, 3, 1))[0].moves).toEqual(['d2d4']);
    expect(looks + asked.length).toBe(0);
    await a.connectHelper();
    expect(a.kept.get('tabiya.engineHere')).toBe('1');
    const p = a.analyseOnce(BLACK, 3, 1);
    (await search()).say(line(3, 40));
    asked[0].say({ best: 'e2e4' });
    expect((await p)[0]).toEqual({ eval: { cp: -40, depth: 3, source: 'local' }, moves: ['e2e4'] }); // (White's side)
    a.disconnectHelper();
    await a.analyseOnce(BLACK, 4, 1);
    expect(asked.length).toBe(1);
    expect(a.kept.size).toBe(0);
  });

  it('searches instead of the browser, never both, with fields and not commands', async () => {
    const a = await app();
    const p = a.analyseOnce(FEN, 12, 2, ['e2e4', 'd2d4'], 500);
    const s = await search();
    expect(s.q).toEqual({ fen: `${FEN} 0 1`, depth: 12, lines: 2, ms: 500, moves: ['e2e4', 'd2d4'], first: true });
    s.say({ depth: 12, line: 1, mate: 3, moves: ['e2e4'] });
    s.say({ depth: 12, line: 2, cp: 5, moves: ['d2d4'] });
    s.say({ best: 'e2e4' });
    expect((await p).map((l) => l.eval.mate ?? l.eval.cp)).toEqual([3, 5]);
    expect(browser).toEqual([]);
  });

  it('isn’t there: the browser searches, and it’s looked for again only later', async () => {
    there = false;
    const a = await app();
    expect((await a.analyseOnce(FEN, 3, 1))[0].moves).toEqual(['d2d4']);
    await a.analyseOnce(FEN, 4, 1);
    expect(looks).toBe(1);
    there = true;
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    await a.analyseOnce(FEN, 5, 1);
    await vi.waitFor(() => expect(looks).toBe(2));
    vi.restoreAllMocks();
    const p = a.analyseOnce(FEN, 6, 1);
    (await search()).say({ best: 'e2e4' });
    await p;
  });

  it('lost halfway: the browser goes on, and what was shown doesn’t get shallower', async () => {
    const a = await app();
    const seen: number[] = [];
    const p = a.analyseInBackground(FEN, 6, 1, undefined, (_l, d) => seen.push(d));
    const s = await search();
    s.say(line(1, 10));
    s.say(line(4, 20));
    await vi.waitFor(() => expect(seen).toEqual([1, 4]));
    there = false;
    s.lose();
    expect((await p)[0]).toMatchObject({ moves: ['d2d4'], eval: { depth: 6 } });
    expect(seen).toEqual([1, 4, 5, 6]);
    expect(browser.length).toBe(1);
  });

  it('lost deeper than the browser gets: what it had found is the answer', async () => {
    const a = await app();
    const p = a.searchMove(FEN, 'e2e4', 3, 1000, () => {});
    const s = await search();
    s.say(line(9, 20));
    await new Promise((r) => setTimeout(r, 5));
    s.lose();
    expect(await p).toMatchObject({ moves: ['e2e4'], eval: { depth: 9 } });
  });

  it.each([400, 503])('won’t take a question (%i): the browser does it, and the next one is asked again', async (code) => {
    status = code;
    const a = await app();
    expect((await a.analyseOnce(FEN, 3, 1))[0].moves).toEqual(['d2d4']);
    status = 200;
    const p = a.analyseOnce(FEN, 4, 1);
    (await search()).say({ best: 'e2e4' });
    await p;
  });

  it('is stopped when the box moves on or closes', async () => {
    const a = await app();
    const stop = a.analysePosition(FEN, 0, 1, () => {});
    const s = await search();
    expect(s.q).toEqual({ fen: `${FEN} 0 1`, depth: 0, lines: 1 });
    stop();
    expect(s.stopped).toBe(true);
    const stop2 = a.analysePosition(BLACK, 0, 1, () => {});
    const s2 = await search(1);
    expect(s2.stopped).toBe(false);
    stop2();
    expect(s2.stopped).toBe(true);
    expect(browser).toEqual([]);
  });

  it('a question something waits on takes over from the box', async () => {
    const a = await app();
    const stop = a.analysePosition(FEN, 0, 1, () => {});
    await search();
    const p = a.analyseOnce(BLACK, 5, 1);
    const s = await search(1);
    expect(asked[0].stopped).toBe(true);
    s.say(line(5, 0));
    s.say({ best: 'e7e5' });
    expect(await p).toHaveLength(1);
    stop();
  });

  it('nothing answers Connect: it says so and stays off', async () => {
    there = false;
    const a = await app(false);
    await a.connectHelper();
    expect(a.kept.size).toBe(0);
    expect(a.helperReady()).toBe(false);
  });
});
