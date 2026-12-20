import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { tagIndex, tagRow, type TagHit, type TagSession, type VideoTagRow } from '../lib/videoTags';

/** Your follow-along tags, by position (read again whenever they change). */
export function useTagIndex(): Map<string, TagHit[]> | undefined {
  return useLiveQuery(async () => tagIndex(await db.videoTags.toArray()), []);
}

/** One video's tags (null: none). */
export function useVideoTags(videoId: string | undefined): VideoTagRow | null | undefined {
  return useLiveQuery(async () => (videoId ? ((await db.videoTags.get(videoId)) ?? null) : null), [videoId]);
}

/** Save a tagging session as the video's row (a session with no marks left deletes it). */
export async function saveVideoTags(videoId: string, s: TagSession, now = Date.now()): Promise<VideoTagRow | undefined> {
  return db.transaction('rw', db.videoTags, async () => {
    const had = await db.videoTags.get(videoId);
    const row = tagRow(videoId, s, had, now);
    if (row) await db.videoTags.put(row);
    else if (had) await db.videoTags.delete(videoId);
    return row;
  });
}

export function deleteVideoTags(videoId: string): Promise<void> {
  return db.videoTags.delete(videoId);
}
