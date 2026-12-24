/**
 * Solve again (#/solve): your games' one queue of things due to redo, run as one session. First a block of
 * your game mistakes that are due (capped at gameBlockSize, so 134 due is still a short one, or what Home's
 * Time today fitted), then the endgames from your games that are due, played out one by one in the endgame
 * drill, then its end: what it won back. "Another block" at the end carries on. (Reviewing a game is the other
 * path, apart: lib/solveAgain.)
 *
 * Kept on this device for the day it started (localStorage, not synced: it's a few minutes' plan, not data;
 * everything it counts lives in the synced tables). The pieces it strings together stay as they are: the
 * mistakes solver (#/mistakes, its block marked `then: 'winback'`, the points it wins back) and the endgame
 * drill (#/endgames?drill=…, which goes on with the session when its drill is one of the session's).
 */
import { useSyncExternalStore } from 'react';
import { href } from '../router';
import { blockOver, type Block } from './exercises';

const KEY = 'chess-prep:solveAgain';

/** A block of mistakes finished in the session: how many were solved of how many tried. */
export interface SessionBlock {
  startedAt: number;
  solved: number;
  tried: number;
}

export interface WinbackSession {
  startedAt: number;
  /** Its block of mistakes, how many (0: none, straight to the endgames). */
  mistakes: number;
  /** The endgames from your games it plays after the mistakes, in order (their drill ids), fixed when it starts. */
  endgames: string[];
  /** Endgames passed over with Next before they were played (left for another day). */
  skipped?: string[];
  /** Points won back, and solved once (coming back), across your games when it started: the end shows what it added. */
  wonAtStart: number;
  onceAtStart: number;
  /** The blocks of mistakes finished in it (see recordSessionBlock). */
  blocks: SessionBlock[];
  /** "Another block" asked for at the end: the next step is solving again. */
  more?: boolean;
  /** That block's size, when Today fitted one (Time today; else your usual block). */
  moreSize?: number;
}

export type SessionStep = { kind: 'solve' } | { kind: 'endgame'; id: string } | { kind: 'end' };

function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function load(): WinbackSession | null {
  try {
    const v = localStorage.getItem(KEY);
    const s = v ? (JSON.parse(v) as WinbackSession) : null;
    return s && Array.isArray(s.endgames) ? s : null;
  } catch {
    return null;
  }
}

let current: WinbackSession | null = load();
let version = 0;
const listeners = new Set<() => void>();

function save(s: WinbackSession | null) {
  current = s;
  version++;
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable (or full): kept in memory for now */
  }
  listeners.forEach((l) => l());
}

/** Today's session, or null (none, or one from an earlier day: a session is for the day it started). */
export function getSession(now = Date.now()): WinbackSession | null {
  return current && current.startedAt >= startOfDay(now) ? current : null;
}

/** A new session for today (replacing any other). */
export function startSession(s: Pick<WinbackSession, 'mistakes' | 'endgames' | 'wonAtStart' | 'onceAtStart'>, now = Date.now()): WinbackSession {
  const fresh: WinbackSession = { startedAt: now, mistakes: s.mistakes, endgames: s.endgames, wonAtStart: s.wonAtStart, onceAtStart: s.onceAtStart, blocks: [] };
  save(fresh);
  return fresh;
}

/** Changes to today's session (nothing without one). */
export function updateSession(patch: Partial<Omit<WinbackSession, 'startedAt'>>, now = Date.now()) {
  const s = getSession(now);
  if (s) save({ ...s, ...patch });
}

export function clearSession() {
  save(null);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Today's session, kept up to date. */
export function useWinbackSession(): WinbackSession | null {
  useSyncExternalStore(subscribe, () => version);
  return getSession();
}

/** A mistakes block of today's session: started from it (`then: 'winback'`) after the session began. */
export function inSessionBlock(b: Block | null | undefined, s: WinbackSession | null): b is Block {
  return !!b && !!s && b.mode === 'games' && b.then === 'winback' && b.startedAt >= s.startedAt;
}

/**
 * A session block at its end, counted into the session (once: called again for the same block, nothing
 * changes). Clears "Another block" asked for, since that block is this one. Called by the block's summary, by
 * the session's page (a block whose last puzzle was done but whose summary wasn't reached), and, with
 * `partial`, before another block takes its place half done (what was done counts, and the session moves on).
 */
export function recordSessionBlock(b: Block | null | undefined, now = Date.now(), partial = false) {
  const s = getSession(now);
  if (!inSessionBlock(b, s) || !(blockOver(b) || (partial && b.attempts.length > 0))) return;
  if (s!.blocks.some((x) => x.startedAt === b.startedAt)) return;
  const solved = b.attempts.filter((a) => a.win).length;
  save({ ...s!, blocks: [...s!.blocks, { startedAt: b.startedAt, solved, tried: b.attempts.length }], more: false, moreSize: undefined });
}

/** The session's endgames still to play: not played since it started (`played`), nor passed over. */
export function endgamesLeft(s: WinbackSession, played: (id: string) => boolean): string[] {
  return s.endgames.filter((id) => !s.skipped?.includes(id) && !played(id));
}

/**
 * Where Back from one of the session's endgames goes: once it's played, the session (its next step, or its end);
 * before that, the Games tab, where Solve again carries on. (The session's page would send you straight back to
 * an endgame not played yet: Back would open the same drill again.)
 */
export function sessionEndgameBackHref(s: WinbackSession, lastAt: number | undefined): string {
  return (lastAt ?? 0) >= s.startedAt ? sessionHref() : href('games');
}

/** An endgame passed over with Next before it was played: the session goes on without it. */
export function skipSessionEndgame(id: string, now = Date.now()) {
  const s = getSession(now);
  if (s && s.endgames.includes(id) && !s.skipped?.includes(id)) save({ ...s, skipped: [...(s.skipped ?? []), id] });
}

/**
 * Where the session goes next, from what's due and done:
 * - solve: a session block is under way, or game mistakes are due and its block hasn't been done yet (or
 *   "Another block" was asked for);
 * - endgame: the next of its endgames not played since it started (`played`: tried since `startedAt`);
 * - end: the summary.
 */
export function sessionStep(s: WinbackSession, at: { due: number; block: Block | null | undefined; played: (id: string) => boolean }): SessionStep {
  const b = at.block;
  // A session block not counted yet: under way (solve on), or over without its summary (it counts as done).
  const pending = inSessionBlock(b, s) && !s.blocks.some((x) => x.startedAt === b.startedAt);
  if (pending && !blockOver(b)) return { kind: 'solve' };
  const blocks = s.blocks.length + (pending ? 1 : 0);
  if (at.due > 0 && ((s.mistakes > 0 && blocks === 0) || (s.more && !pending))) return { kind: 'solve' };
  const next = endgamesLeft(s, at.played)[0];
  return next ? { kind: 'endgame', id: next } : { kind: 'end' };
}

/**
 * The size of the session's next block of mistakes: the one it started with, then your usual block (`usual`), or the
 * size Today fitted to another one it asked for (moreSize).
 */
export function sessionBlockSize(s: WinbackSession, usual: number): number {
  if (s.more && s.moreSize) return s.moreSize;
  return s.blocks.length ? usual : s.mistakes || usual;
}

/** Solved of tried, across the session's blocks. */
export function sessionSolved(s: WinbackSession): { solved: number; tried: number } {
  return s.blocks.reduce((t, b) => ({ solved: t.solved + b.solved, tried: t.tried + b.tried }), { solved: 0, tried: 0 });
}

/** The session's own page: it sends you on to the step that's next (see sessionStep), or shows its end. */
export const sessionHref = () => href('solve');
/** Its block of mistakes: the mistakes solver, starting a block marked as the session's (`size`: its block). */
export const sessionMistakesHref = (size?: number) => href('mistakes', { start: '1', then: 'winback', ...(size ? { size: String(size) } : {}) });
