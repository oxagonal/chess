/**
 * Lichess's endgame tablebase (positions with up to 7 pieces): the result with best play, and of every
 * move. Answers are kept for the session; after "too many requests" it waits a minute.
 */
import type { TbAnswer } from '../lib/endgame';

const cache = new Map<string, TbAnswer>();
let pausedUntil = 0;

/** The FEN's board, turn, castling, en passant and halfmove clock (the 50-move rule counts). */
const cacheKey = (fen: string) => fen.trim().split(/\s+/).slice(0, 5).join(' ');

export class TablebaseError extends Error {}

export async function probe(fen: string, signal?: AbortSignal): Promise<TbAnswer> {
  const k = cacheKey(fen);
  const known = cache.get(k);
  if (known) return known;
  const wait = pausedUntil - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const res = await fetch(`https://tablebase.lichess.ovh/standard?${new URLSearchParams({ fen })}`, { signal }).catch((e) => {
    if ((e as Error).name === 'AbortError') throw e;
    throw new TablebaseError('Couldn’t reach Lichess’s tablebase. Check your connection.');
  });
  if (res.status === 429) {
    pausedUntil = Date.now() + 60_000;
    throw new TablebaseError('Lichess’s tablebase asks to slow down. Try again in a minute.');
  }
  if (!res.ok) throw new TablebaseError(`Lichess’s tablebase said ${res.status}.`);
  const tb = (await res.json()) as TbAnswer;
  cache.set(k, tb);
  return tb;
}
