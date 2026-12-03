import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';

/** Your names for positions (openings' nicknames), by position key; undefined while loading. */
export function useNicknames(): ReadonlyMap<string, string> | undefined {
  return useLiveQuery(async () => new Map((await db.nicknames.toArray()).map((n) => [n.id, n.name])), []);
}

/** Name a position (an empty name takes yours away). */
export async function setNickname(key: string, name: string): Promise<void> {
  const n = name.trim();
  if (n) await db.nicknames.put({ id: key, name: n });
  else await db.nicknames.delete(key);
}
