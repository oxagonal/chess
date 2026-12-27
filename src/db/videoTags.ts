import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { tagIndex, type TagHit } from '../lib/videoTags';

/** The positions you tagged in videos, by position. */
export function useTagIndex(): Map<string, TagHit[]> | undefined {
  return useLiveQuery(async () => tagIndex(await db.videoTags.toArray()), []);
}
