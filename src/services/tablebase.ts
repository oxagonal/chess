/**
 * Lichess's endgame tablebase (positions with up to 7 pieces): the result with best play, and of every
 * move. Answers are kept for the session. Lichess asks for one request at a time and, after "too many
 * requests", a minute's wait: questions go out one by one, a drill being played goes before the
 * background check of your games, and a question that gets no answer gives up after a while.
 */
import type { TbAnswer } from '../lib/endgame';

const cache = new Map<string, TbAnswer>();
const asking = new Map<string, Promise<TbAnswer>>();
let pausedUntil = 0;
const TIMEOUT = 10_000;
/** Between two of the background check's questions (still one at a time, as Lichess asks). */
const BACKGROUND_GAP = 100;

/** The FEN's board, turn, castling, en passant and halfmove clock (the 50-move rule counts). */
const cacheKey = (fen: string) => fen.trim().split(/\s+/).slice(0, 5).join(' ');

export class TablebaseError extends Error {
  /** Lichess asked to wait: it can be asked again from then. */
  readonly retryAt?: number;
  constructor(message: string, retryAt?: number) {
    super(message);
    this.retryAt = retryAt;
  }
}
const slowDown = () => new TablebaseError('Lichess’s tablebase asks to slow down. Try again in a minute.', pausedUntil);

// One question at a time, in turn.
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(f: () => Promise<T>): Promise<T> {
  const p = chain.then(f, f);
  chain = p.then(
    () => undefined,
    () => undefined,
  );
  return p;
}

async function ask(fen: string, key: string): Promise<TbAnswer> {
  if (pausedUntil > Date.now()) throw slowDown();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(`https://tablebase.lichess.ovh/standard?${new URLSearchParams({ fen })}`, { signal: ctrl.signal });
    if (res.status === 429) {
      pausedUntil = Date.now() + 60_000;
      throw slowDown();
    }
    if (!res.ok) throw new TablebaseError(`Lichess’s tablebase said ${res.status}.`);
    const tb = (await res.json()) as TbAnswer;
    cache.set(key, tb);
    return tb;
  } catch (e) {
    if (e instanceof TablebaseError) throw e;
    throw new TablebaseError(
      ctrl.signal.aborted ? 'Lichess’s tablebase didn’t answer. Check your connection and try again.' : 'Couldn’t reach Lichess’s tablebase. Check your connection.',
    );
  } finally {
    clearTimeout(timer);
  }
}

/** The same position asked twice at once is one question. */
function shared(fen: string, key: string): Promise<TbAnswer> {
  let p = asking.get(key);
  if (!p) {
    p = inTurn(() => (cache.has(key) ? Promise.resolve(cache.get(key)!) : ask(fen, key)));
    asking.set(key, p);
    const done = () => asking.delete(key);
    p.then(done, done);
  }
  return p;
}

const aborted = () => new DOMException('Aborted', 'AbortError');
function untilAborted<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const stop = () => reject(aborted());
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
const sleep = (ms: number, signal?: AbortSignal) => untilAborted(new Promise<void>((r) => setTimeout(r, ms)), signal);

/** Drills being played: the background check waits for them. */
let holds = 0;
export function holdBackground(): () => void {
  holds++;
  let released = false;
  return () => {
    if (!released) holds--;
    released = true;
  };
}
let lastBackground = 0;

/**
 * The tablebase's answer for `fen`. A drill's questions (the default) fail at once while Lichess has
 * asked to wait (the error says until when); `background` ones (the check of your games) wait for any
 * drill being played and for that minute, and try again after one.
 */
export async function probe(fen: string, signal?: AbortSignal, opts: { background?: boolean } = {}): Promise<TbAnswer> {
  const key = cacheKey(fen);
  const known = cache.get(key);
  if (known) return known;
  if (!opts.background) return untilAborted(shared(fen, key), signal);
  for (let tries = 0; ; tries++) {
    for (;;) {
      const wait = Math.max(pausedUntil - Date.now(), lastBackground + BACKGROUND_GAP - Date.now(), holds > 0 ? 500 : 0);
      if (wait <= 0) break;
      await sleep(wait, signal);
    }
    lastBackground = Date.now();
    try {
      return await untilAborted(shared(fen, key), signal);
    } catch (e) {
      if (!(e instanceof TablebaseError && e.retryAt) || tries >= 2) throw e;
    }
  }
}
