/**
 * The sealed move of a review: the better move you played at one of your mistakes, in its envelope until you open
 * it beside Stockfish's (GameReview, components/SealedMove). One left unopened waits, with the idea you wrote, and
 * Home says so (Adjourned, under Your games).
 *
 * Kept on this device (localStorage, not synced): it's a try under way, and what comes of it (found or not, your
 * idea) is saved with the game when it's opened.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db } from '../db/db';
import type { Color } from '../lib/chess';
import { winChanceOf, type Score } from '../lib/review';
import { BETTER_MOVE_OK_LOSS } from '../lib/tacticCards';
import type { MomentThought } from '../lib/threeWhys';
import { judgeAgainstBest } from './tactics';

const KEY = 'tabiya:sealedMoves';
/** More than anyone leaves unopened: the oldest go first. */
const KEEP = 40;

export interface SealedMove {
  gameId: string;
  /** The moment: your move there is the game's move of this index. */
  ply: number;
  /** The better move you played (standard UCI), and as it's written. */
  uci: string;
  san: string;
  /** Your idea ('' when you didn't write one). */
  why: string;
  at: number;
}

const isSealed = (x: unknown): x is SealedMove => {
  const s = x as SealedMove | null;
  return !!s && typeof s === 'object' && typeof s.gameId === 'string' && Number.isInteger(s.ply) && typeof s.uci === 'string' && typeof s.san === 'string' && typeof s.why === 'string';
};

function read(): SealedMove[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(isSealed) : [];
  } catch {
    return [];
  }
}

let current = read();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** (Read again first: another tab may have sealed or opened one meanwhile.) */
function update(change: (all: SealedMove[]) => SealedMove[]) {
  current = change(read()).slice(-KEEP);
  try {
    if (current.length) localStorage.setItem(KEY, JSON.stringify(current));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable (or full): sealed until the page reloads */
  }
  changed();
}

const isAt = (gameId: string, ply: number) => (s: SealedMove) => s.gameId === gameId && s.ply === ply;

export const sealedMoves = (): SealedMove[] => current;

/** Seal a move (in place of another one sealed there; the same move again keeps the idea you wrote). */
export function sealMove(s: Omit<SealedMove, 'why' | 'at'>, now = Date.now()) {
  update((all) => {
    const was = all.find(isAt(s.gameId, s.ply));
    return [...all.filter((x) => x !== was), { ...s, why: was?.uci === s.uci ? was.why : '', at: now }];
  });
}

export function writeIdea(gameId: string, ply: number, why: string) {
  update((all) => all.map((s) => (isAt(gameId, ply)(s) ? { ...s, why } : s)));
}

/** Taken back, or opened. */
export function unseal(gameId: string, ply: number) {
  update((all) => all.filter((s) => !isAt(gameId, ply)(s)));
}

function subscribe(l: () => void) {
  const other = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    current = read();
    l();
  };
  listeners.add(l);
  window.addEventListener('storage', other);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', other);
  };
}

export function useSealedMoves(): SealedMove[] {
  return useSyncExternalStore(subscribe, sealedMoves);
}

/** What's in the envelope, beside Stockfish's move (evaluations from White's side). */
export interface OpenedMove extends SealedMove {
  /** Yours holds up: the engine's own move, or one that gives back less than 5 points of win chance against it, as when it's solved again. */
  ok: boolean;
  /** It is the engine's move. */
  same: boolean;
  /** It's the move you played in the game. */
  again: boolean;
  mine?: Score;
  /** The engine's move (UCI), and what it's worth. */
  best: string;
  ref?: Score;
}

/** Opens it: your move judged against the engine's. Throws when nobody can say (it stays sealed then). */
export async function openMove(
  s: SealedMove,
  at: { key: string; you: Color; best: string; bestEval?: Score; played: string; playedEval?: Score },
  judge = judgeAgainstBest,
): Promise<OpenedMove> {
  const { best } = at;
  if (s.uci === best) return { ...s, best, ok: true, same: true, again: false, mine: at.bestEval, ref: at.bestEval };
  if (s.uci === at.played) return { ...s, best, ok: false, same: false, again: true, mine: at.playedEval, ref: at.bestEval };
  const j = await judge(at.key, s.uci, at.bestEval, at.you, best, BETTER_MOVE_OK_LOSS);
  // (Judged against another move than the one shown: that one's number isn't Stockfish's move's.)
  const ref = j.refMove && j.refMove !== best ? (at.bestEval ?? j.ref) : (j.ref ?? at.bestEval);
  return { ...s, best, ok: j.ok, same: false, again: false, mine: j.mine, ref };
}

/**
 * The points of win chance (of 100, yours) your move gives back against Stockfish's, by the two numbers shown; undefined
 * when there's nothing to say: a number is missing, it's under a point, or it doesn't match the verdict (judged by a
 * closer look than the number on Stockfish's slip).
 */
export function givesBack(o: Pick<OpenedMove, 'ok' | 'same' | 'mine' | 'ref'>, you: Color): number | undefined {
  if (o.same || !o.mine || !o.ref) return undefined;
  const lost = (winChanceOf(o.ref) - winChanceOf(o.mine)) * (you === 'white' ? 1 : -1);
  if (lost < BETTER_MOVE_OK_LOSS !== o.ok) return undefined;
  const points = o.ok ? Math.floor(lost) : Math.round(lost);
  return points >= 1 ? points : undefined;
}

/**
 * What opening it saves with the game: found or not; and when yours holds, the questions are about your move
 * ("Why is Ne4 better?"), with what it's worth and the idea you wrote as the answer. A miss keeps the question empty: the idea was
 * about a move that doesn't work.
 */
export function openedThought(o: OpenedMove): Partial<MomentThought> {
  if (!o.ok) return { found: false };
  const why = o.why.trim();
  const own = !o.same && o.mine && (o.mine.mate !== undefined ? { mate: o.mine.mate } : { cp: o.mine.cp });
  return { found: true, better: o.uci, ...(own ? { betterEval: own } : {}), ...(why ? { works: why } : {}) };
}

/** The newest move still sealed whose game is here and whose moment hasn't been answered since; and how many wait. */
export async function adjournedMove(all: readonly SealedMove[]): Promise<{ move: SealedMove; vs: string; count: number } | undefined> {
  if (!all.length) return undefined;
  const games = await db.games.bulkGet(all.map((s) => s.gameId));
  const waiting = all.flatMap((move, i) => {
    const g = games[i];
    const t = g?.thinking?.[String(move.ply)];
    return g && t?.found === undefined && !t?.skipped && !t?.dropped ? [{ move, vs: g.userColor === 'white' ? g.black : g.white }] : [];
  });
  const newest = waiting.sort((a, b) => b.move.at - a.move.at)[0];
  return newest && { ...newest, count: waiting.length };
}

/** adjournedMove, kept up to date (`on`: the review asks for a better move first, Settings → Training). */
export function useAdjourned(on: boolean) {
  const all = useSealedMoves();
  return useLiveQuery(() => (on ? adjournedMove(all) : undefined), [all, on]);
}
