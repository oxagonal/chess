/**
 * Win back's daily session (#/winback/session, the beta): one Start button runs a short session. First a
 * block of your game mistakes that are due (capped at gameBlockSize, so 134 due is still a short one),
 * then one picked game to review in the game review, then what the session won back. "Another block"
 * and "Another game" at the end carry on.
 *
 * Kept on this device for the day it started (localStorage, not synced: it's a few minutes' plan, not
 * data; everything it counts lives in the synced tables). The pieces it strings together stay as they
 * are: the mistakes solver (#/mistakes, its block marked `then: 'winback'`), the game review's studio
 * (its "Done reviewing" offers the way back here) and Win back's page.
 */
import { useSyncExternalStore } from 'react';
import { href } from '../router';
import { blockOver, type Block } from './exercises';

const KEY = 'chess-prep:winbackSession';

/** A block of mistakes finished in the session: how many were solved of how many tried. */
export interface SessionBlock {
  startedAt: number;
  solved: number;
  tried: number;
}

export interface WinbackSession {
  startedAt: number;
  /** The games picked to review in it, in order: the last is the one on now ("Another game" adds one). */
  games: string[];
  /** Today's game left for another day ("Skip the game"). */
  skipped?: boolean;
  /** Points won back, and solved once (coming back), across Win back's games when it started: the end shows what the session added. */
  wonAtStart: number;
  onceAtStart: number;
  /** The blocks of mistakes finished in it (see recordSessionBlock). */
  blocks: SessionBlock[];
  /** "Another block" asked for at the end: the next step is solving again. */
  more?: boolean;
}

export type SessionStep = 'solve' | 'review' | 'end';

function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function load(): WinbackSession | null {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as WinbackSession) : null;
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
export function startSession(s: Pick<WinbackSession, 'games' | 'wonAtStart' | 'onceAtStart'>, now = Date.now()): WinbackSession {
  const fresh: WinbackSession = { startedAt: now, games: s.games, wonAtStart: s.wonAtStart, onceAtStart: s.onceAtStart, blocks: [] };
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
  save({ ...s!, blocks: [...s!.blocks, { startedAt: b.startedAt, solved, tried: b.attempts.length }], more: false });
}

/** The game the session is on (the last picked), if any. */
export const sessionGame = (s: WinbackSession): string | undefined => s.games[s.games.length - 1];

/**
 * Where the session goes next, from what's due and done:
 * - solve: a session block is under way, or game mistakes are due and none has been done yet in it
 *   (or "Another block" was asked for);
 * - review: its game isn't reviewed yet (and wasn't skipped);
 * - end: the summary.
 */
export function sessionStep(s: WinbackSession, at: { due: number; block: Block | null | undefined; reviewed: (gameId: string) => boolean }): SessionStep {
  const b = at.block;
  // A session block not counted yet: under way (solve on), or over without its summary (it counts as done).
  const pending = inSessionBlock(b, s) && !s.blocks.some((x) => x.startedAt === b.startedAt);
  if (pending && !blockOver(b)) return 'solve';
  if (at.due > 0 && (s.blocks.length + (pending ? 1 : 0) === 0 || (s.more && !pending))) return 'solve';
  const g = sessionGame(s);
  if (g && !s.skipped && !at.reviewed(g)) return 'review';
  return 'end';
}

/** Solved of tried, across the session's blocks. */
export function sessionSolved(s: WinbackSession): { solved: number; tried: number } {
  return s.blocks.reduce((t, b) => ({ solved: t.solved + b.solved, tried: t.tried + b.tried }), { solved: 0, tried: 0 });
}

/** The session's own page: it sends you on to the step that's next (see sessionStep), or shows its end. */
export const sessionHref = () => href('winback/session');
/** Its block of mistakes: the mistakes solver, starting a block marked as the session's (`size`: Home's Time today). */
export const sessionMistakesHref = (size?: number) => href('mistakes', { start: '1', then: 'winback', ...(size ? { size: String(size) } : {}) });
