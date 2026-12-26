/**
 * Maia: how likely each move is for a human of a given rating (Maia-3 5M, CSSLab, University of Toronto). Any page
 * can ask, whether or not the Engine tab shows it:
 *
 *     const moves = await humanMoves(key, 1700, { before: keysOnTheWayHere });   // [{ san: 'Nf3', share: 0.46 … }]
 *
 * It guesses what people play, not what's good: it never judges a move. Nothing is loaded until the first question.
 * That downloads the net (5 MB, once), which then stays on this device in a cache of its own (`maiaOnDevice` says
 * whether it's there, for a page that shouldn't start a download by itself). "Delete all data" removes it.
 */
import { legalMoves, posFromFen, turnOfKey } from '../lib/chess';
import { MAIA_CACHE, maiaBoards, maiaIndex, maiaShares } from '../lib/maia';
import type { MaiaAsk, MaiaSay } from '../workers/maia';

/** Made by scripts/fetch-maia.mjs. A new net gets a new name, so a device with the old one downloads it. */
const FILE = 'maia3-5m-q8-1.bin';
export const MAIA_BYTES = 5_270_528;
/** With nothing asked for this long the net leaves the memory (it's back from the device in a moment). */
const IDLE_MS = 60_000;
/** Positions remembered, so stepping back shows them at once. */
const REMEMBERED = 400;

export interface HumanMove {
  san: string;
  /** Standard UCI (e1g1 for castling). */
  uci: string;
  /** How many of 1 would play it here. */
  share: number;
}

export interface HumanMovesOptions {
  /** The other player's rating (without it, the same). */
  opponent?: number;
  /** The positions on the way here, the nearest last: up to seven are used, and make the guess better. */
  before?: readonly string[];
}

export type MaiaState =
  | { status: 'off' }
  /** Getting ready; downloading once `loaded` is above 0. */
  | { status: 'loading'; loaded: number }
  /** `kept`: on this device, so it's there offline. */
  | { status: 'ready'; kept: boolean }
  | { status: 'failed'; why: Extract<MaiaSay, { type: 'failed' }>['why'] };

let state: MaiaState = { status: 'off' };
const listeners = new Set<() => void>();
function setState(s: MaiaState) {
  state = s;
  listeners.forEach((f) => f());
}
export const maiaState = (): MaiaState => state;
export function onMaiaState(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

const fileUrl = () => new URL(`${import.meta.env.BASE_URL}maia/${FILE}`, document.baseURI).href;

let worker: Worker | undefined;
let ready: Promise<Worker> | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let lastId = 0;
const waiting = new Map<number, { resolve: (scores: Float32Array) => void; reject: (e: Error) => void }>();

function stop(why: string) {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
  ready = undefined;
  for (const w of waiting.values()) w.reject(new Error(why));
  waiting.clear();
}

/** The worker with the net in it; the first call loads it (and downloads it, the first time on this device). */
function start(): Promise<Worker> {
  clearTimeout(idle);
  ready ??= new Promise<Worker>((resolve, reject) => {
    const w = new Worker(new URL('../workers/maia.ts', import.meta.url), { type: 'module' });
    worker = w;
    setState({ status: 'loading', loaded: 0 });
    const fail = (why: Extract<MaiaSay, { type: 'failed' }>['why']) => {
      if (worker !== w) return;
      reject(new Error(`Maia didn't start (${why})`));
      stop("Maia isn't running");
      setState({ status: 'failed', why });
    };
    w.onerror = () => fail('other');
    w.onmessage = (e: MessageEvent<MaiaSay>) => {
      const m = e.data;
      if (m.type === 'scores') {
        waiting.get(m.id)?.resolve(m.scores);
        waiting.delete(m.id);
      } else if (m.type === 'loading') setState({ status: 'loading', loaded: m.loaded });
      else if (m.type === 'failed') fail(m.why);
      else {
        setState({ status: 'ready', kept: m.kept });
        resolve(w);
      }
    };
    w.postMessage({ type: 'load', url: fileUrl(), cache: MAIA_CACHE, bytes: MAIA_BYTES } satisfies MaiaAsk);
  });
  return ready;
}

function restSoon() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (waiting.size) return;
    stop('resting');
    if (state.status === 'ready') setState({ status: 'off' });
  }, IDLE_MS);
}

const remembered = new Map<string, HumanMove[]>();
const askKey = (key: string, rating: number, o: HumanMovesOptions) => `${rating}|${o.opponent ?? rating}|${key}|${(o.before ?? []).slice(-7).join('|')}`;

/** What `humanMoves` said for this before, without waiting. */
export const knownHumanMoves = (key: string, rating: number, options: HumanMovesOptions = {}): HumanMove[] | undefined => remembered.get(askKey(key, rating, options));

/**
 * Every legal move of a position (`key`: the app's position key, or a FEN) with how likely a human of `rating` (a
 * Lichess blitz rating, lib/ratings toLichessRating) is to play it, the likeliest first. The first question on a
 * device downloads the net. Rejects if the net can't be had; an empty list for a position that's over.
 */
export async function humanMoves(key: string, rating: number, options: HumanMovesOptions = {}): Promise<HumanMove[]> {
  const id = askKey(key, rating, options);
  const known = remembered.get(id);
  if (known) return known;
  const pos = posFromFen(key);
  const moves = pos ? legalMoves(pos) : [];
  if (!moves.length) return [];
  const black = turnOfKey(key) === 'black';
  const w = await start();
  const scores = await new Promise<Float32Array>((resolve, reject) => {
    const n = ++lastId;
    waiting.set(n, { resolve, reject });
    w.postMessage({
      type: 'moves',
      id: n,
      boards: maiaBoards(key, options.before),
      self: rating,
      other: options.opponent ?? rating,
      at: Uint16Array.from(moves, (m) => maiaIndex(m.uci, black)),
    } satisfies MaiaAsk);
  });
  restSoon();
  const shares = maiaShares(scores);
  const out = moves.map((m, i) => ({ san: m.san, uci: m.uci, share: shares[i] })).sort((a, b) => b.share - a.share);
  if (remembered.size >= REMEMBERED) remembered.delete(remembered.keys().next().value!);
  remembered.set(id, out);
  return out;
}

/** The net is on this device: asking downloads nothing. */
export async function maiaOnDevice(): Promise<boolean> {
  try {
    return (await caches.has(MAIA_CACHE)) && !!(await (await caches.open(MAIA_CACHE)).match(fileUrl()));
  } catch {
    return false;
  }
}
