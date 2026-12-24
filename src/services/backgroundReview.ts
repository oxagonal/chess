/**
 * The computer review of your recent games, in the background while the app is open and on screen:
 * the last two days' games at the speeds you train at, newest first, at depth 10 — so the games worth
 * reviewing (lib/gamePicks) are picked without you opening each one. It steps aside while a game's
 * review is open (that uses the same Stockfish), stops while the page is hidden, and can be turned off
 * (Settings). When a game it finishes is one of its session's picks, the game's mistakes become
 * puzzles (as "Done reviewing" does).
 */
import { useEffect, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { getSettings } from '../db/settings';
import { fenOf, playSan, startPos } from '../lib/chess';
import { analyzed, recentPicks } from '../lib/gamePicks';
import type { Score } from '../lib/review';
import type { StoredGame } from '../lib/types';
import { evaluatePosition } from './engine';
import { addGameCards } from './tactics';
import { checkPracticalGame } from './endgames';
import { crumb } from './crashGuard';

/** Quick: enough to tell the swings and the missed chances in a blitz game. */
const DEPTH = 10;
/** Games this recent are analyzed in the background. */
export const RECENT_MS = 2 * 86_400_000;
/** Save the analysis every this many positions (stopping loses at most a few). */
const SAVE_EVERY = 8;
/** With nothing to do, look again after this long (new games come in with sync). */
const IDLE_MS = 60_000;

export interface BackgroundState {
  /** Analyzing now (a game's id), and how many of the recent games are still to do. */
  gameId?: string;
  left: number;
}

let state: BackgroundState = { left: 0 };
const listeners = new Set<() => void>();
const set = (s: BackgroundState) => {
  state = s;
  listeners.forEach((f) => f());
};

/** Game reviews open: the background waits for them. */
let held = 0;
/** While a game's review is open: the background steps aside (call the function it returns to let it go on). */
export function holdForReview(): () => void {
  held++;
  let released = false;
  return () => {
    if (!released) held--;
    released = true;
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function positionsOf(game: StoredGame): Chess[] {
  let pos: Chess = startPos();
  const out = [pos];
  for (const s of game.sans) {
    const r = playSan(pos, s);
    if (!r) break;
    pos = r.pos;
    out.push(pos);
  }
  return out;
}

/** Recent games without a finished computer review, newest first. */
async function toAnalyze(speeds: readonly string[]): Promise<StoredGame[]> {
  const games = await db.games.where('playedAt').aboveOrEqual(Date.now() - RECENT_MS).toArray();
  return games.filter((g) => g.source !== 'otb' && speeds.includes(g.timeClass) && g.sans.length > 0 && !analyzed(g)).sort((a, b) => b.playedAt - a.playedAt);
}

/** Goes through a game (or carries on where it stopped). True when it's done; false when it stepped aside. */
async function analyzeGame(game: StoredGame): Promise<boolean> {
  const positions = positionsOf(game);
  const resume = game.review?.complete === false ? game.review : undefined;
  const depth = resume?.depth ?? DEPTH;
  const total = positions.length;
  const evals: (Score | null)[] = resume ? resume.evals.slice(0, total) : [];
  const best: (string | null)[] = resume ? resume.best.slice(0, total) : [];
  const second: (Score | null)[] = resume ? (resume.second ?? []).slice(0, total) : [];
  const lines: (string[] | null)[] = resume ? (resume.lines ?? []).slice(0, total) : [];
  while (second.length < evals.length) second.push(null);
  while (lines.length < evals.length) lines.push(null);
  const save = async (complete: boolean) => {
    // A review opened meanwhile owns the game: leave what it has.
    const now = await db.games.get(game.id);
    if (now?.review && now.review.complete !== false) return;
    await db.games.update(game.id, { review: { depth, analyzedAt: Date.now(), evals: [...evals], best: [...best], second: [...second], lines: [...lines], ...(complete ? {} : { complete: false }) } });
  };
  for (let i = evals.length; i < total; i++) {
    if (held > 0 || hidden()) {
      await save(false);
      return false;
    }
    const pos = positions[i];
    if (pos.isEnd()) {
      evals.push(pos.isCheckmate() ? { mate: pos.turn === 'white' ? -1 : 1 } : { cp: 0 });
      best.push(null);
      second.push(null);
      lines.push(null);
    } else {
      const r = await evaluatePosition(fenOf(pos), depth, 2);
      evals.push(r ? { cp: r.eval.cp, mate: r.eval.mate } : null);
      best.push(r?.best ?? null);
      second.push(r?.second ? { cp: r.second.cp, mate: r.second.mate } : null);
      lines.push(r?.line?.length ? r.line : null);
    }
    if ((i + 1) % SAVE_EVERY === 0 && i + 1 < total) await save(false);
  }
  await save(true);
  return true;
}

/** A game just analyzed that's one of its session's picks: its mistakes as puzzles. */
async function puzzlesIfPicked(gameId: string, speeds: readonly string[]) {
  const games = await db.games.where('playedAt').aboveOrEqual(Date.now() - RECENT_MS).toArray();
  const picked = recentPicks(games, speeds, Date.now()).some((s) => s.picks.some((p) => p.game.id === gameId));
  const game = games.find((g) => g.id === gameId);
  if (picked && game) await addGameCards(game).catch(() => 0);
}

let started = false;

/** Start the background review (once; it runs while the app is open). */
export function startBackgroundReview() {
  if (started || typeof window === 'undefined') return;
  started = true;
  void (async () => {
    for (;;) {
      try {
        const s = await getSettings();
        if (!s.autoAnalyze || held > 0 || hidden()) {
          if (state.gameId) set({ ...state, gameId: undefined });
          await sleep(s.autoAnalyze ? 3000 : IDLE_MS);
          continue;
        }
        const todo = await toAnalyze(s.trainingSpeeds);
        if (!todo.length) {
          set({ left: 0 });
          await sleep(IDLE_MS);
          continue;
        }
        const game = todo[0];
        set({ gameId: game.id, left: todo.length });
        crumb(`analyzing a game (${todo.length} to go)`);
        const done = await analyzeGame(game);
        crumb('analyzed it');
        if (done) {
          await puzzlesIfPicked(game.id, s.trainingSpeeds);
          await checkPracticalGame(game.id);
        }
        else await sleep(3000);
      } catch {
        await sleep(IDLE_MS);
      }
    }
  })();
}

/** The background review's state, kept up to date. */
export function useBackgroundReview(): BackgroundState {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  return state;
}
