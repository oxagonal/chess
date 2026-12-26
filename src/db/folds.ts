import { useMemo } from 'react';
import { db } from './db';
import { sharedRead } from './live';
import type { Fold } from '../lib/types';

/** The positions with a folded corner, the newest first. */
export const foldsRead = sharedRead(async (): Promise<Fold[]> => (await db.folds.toArray()).sort((a, b) => b.createdAt - a.createdAt));

/** Which positions have a folded corner, by id (lib/folds); none while loading. */
export function useFolded(): ReadonlySet<string> {
  const folds = foldsRead.use();
  return useMemo(() => new Set(folds?.map((f) => f.id)), [folds]);
}

/** Fold a position's corner, to come back to it, or unfold it (it's forgotten). */
export async function setFold(id: string, fold: Omit<Fold, 'id' | 'createdAt' | 'modifiedAt'> | undefined): Promise<void> {
  if (fold) await db.folds.put({ ...fold, id, createdAt: Date.now() });
  else await db.folds.delete(id);
}
