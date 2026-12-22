/**
 * Positional's project and its own settings: one row in the kv table (`positional`), synced with the rest.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { POSITIONAL_KV, type PositionalState } from '../lib/positionalProject';
import type { Color } from '../lib/chess';

/** Positional's state; undefined while loading ({} when there's none yet). */
export function usePositional(): PositionalState | undefined {
  return useLiveQuery(async () => ((await db.kv.get(POSITIONAL_KV))?.value as PositionalState | undefined) ?? {}, []);
}

export async function getPositional(): Promise<PositionalState> {
  return ((await db.kv.get(POSITIONAL_KV))?.value as PositionalState | undefined) ?? {};
}

export async function updatePositional(patch: Partial<PositionalState>): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const cur = await getPositional();
    await db.kv.put({ key: POSITIONAL_KV, value: { ...cur, ...patch } });
  });
}

/** Make a structure your project (from today). */
export function startProject(color: Color, key: string): Promise<void> {
  return updatePositional({ project: { color, key, startedAt: Date.now() } });
}

/** The project is done: kept among the finished ones, and the next costliest is proposed. */
export async function finishProject(): Promise<void> {
  const cur = await getPositional();
  if (!cur.project) return;
  await updatePositional({ project: undefined, finished: [...(cur.finished ?? []), { color: cur.project.color, key: cur.project.key, at: Date.now() }] });
}
