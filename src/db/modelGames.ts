import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { appendPlan, type ModelGame } from '../lib/modelGames';
import type { StopNote } from '../lib/modelStudy';

/** Every model game, oldest first; undefined while loading. */
export function useModelGames(): ModelGame[] | undefined {
  return useLiveQuery(async () => (await db.modelGames.toArray()).sort((a, b) => a.createdAt - b.createdAt), []);
}

/** One model game; null when there's none with that id, undefined while loading. */
export function useModelGame(id: string | undefined): ModelGame | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.modelGames.get(id)) ?? null) : null), [id]);
}

/** Keep a game with its chapter (a game it already has stays as it is). */
export async function addModelGame(game: Omit<ModelGame, 'modifiedAt'>): Promise<void> {
  await db.transaction('rw', db.modelGames, async () => {
    if (!(await db.modelGames.get(game.id))) await db.modelGames.add(game);
  });
}

export async function removeModelGame(id: string): Promise<void> {
  await db.modelGames.delete(id);
}

export async function updateModelGame(id: string, patch: Partial<Pick<ModelGame, 'plan' | 'studiedAt' | 'guesses' | 'stops'>>): Promise<void> {
  await db.modelGames.update(id, patch);
}

/** What you wrote at one of a game's stops (kept as you go, so leaving halfway loses nothing). */
export async function saveStop(id: string, ply: number, note: StopNote): Promise<void> {
  await db.transaction('rw', db.modelGames, async () => {
    const g = await db.modelGames.get(id);
    if (g) await db.modelGames.update(id, { stops: { ...g.stops, [ply]: note } });
  });
}

/**
 * Change what you keep with a model game: its notes, symbols, variations and introduction; and, for a game you
 * entered yourself, its moves and who played it.
 */
export async function editModelGame(
  id: string,
  patch: Partial<Pick<ModelGame, 'notes' | 'glyphs' | 'variations' | 'intro' | 'sans' | 'white' | 'black' | 'whiteElo' | 'blackElo' | 'year' | 'result' | 'winner' | 'engine' | 'plan'>>,
): Promise<void> {
  await db.modelGames.update(id, patch);
}

/**
 * The end of playing a game through: when, how many of your moves you guessed (kept from last time
 * when you guessed none), and what it teaches (its ideas, one a line). With `lineEnd` (one of the chapter's moves the
 * game reached the end of a line with), the plan also goes on that move, after any plan it has.
 */
export async function saveStudy(id: string, study: { plan: string; guesses?: { right: number; total: number; good?: number }; lineEnd?: string }): Promise<void> {
  const plan = study.plan.trim();
  await db.transaction('rw', [db.modelGames, db.moves], async () => {
    await db.modelGames.update(id, { studiedAt: Date.now(), ...(study.guesses?.total ? { guesses: study.guesses } : {}), plan: plan || undefined });
    if (!plan || !study.lineEnd) return;
    const move = await db.moves.get(study.lineEnd);
    if (!move) return;
    const next = appendPlan(move.plan, plan);
    if (next !== move.plan) await db.moves.update(move.id, { plan: next, planStill: undefined });
  });
}
