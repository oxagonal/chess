import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { forgetYouTubeKey, getSettings, updateSettings } from '../db/settings';
import { keyOf, playSan, startPos, START_KEY } from '../lib/chess';
import { tagIndex, type VideoTagRow } from '../lib/videoTags';
import { exportBackup, importBackup } from '../services/backup';

/** The key after a line of moves from the start. */
function keyAfter(...sans: string[]): string {
  let pos = startPos();
  for (const s of sans) pos = playSan(pos, s)!.pos;
  return keyOf(pos);
}
const NAJDORF = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'];
const row = (id: string, marks: VideoTagRow['marks'], updatedAt: number): VideoTagRow => ({ id, marks, createdAt: 0, updatedAt });

describe('positions you tagged in videos', () => {
  beforeEach(async () => {
    await db.videoTags.clear();
    await db.kv.clear();
  });

  it('looks a position up: the videos tagged there, most recently tagged first', () => {
    const najdorf = keyAfter(...NAJDORF);
    const index = tagIndex([row('older', [[najdorf, 754, '5...a6']], 10), row('newer', [[najdorf, 30], [START_KEY, 0]], 20), row('other', [[START_KEY, 5]], 5)]);
    expect(index.get(najdorf)!.map((t) => [t.videoId, t.sec])).toEqual([
      ['newer', 30],
      ['older', 754],
    ]);
    expect(index.get(START_KEY)!.map((t) => t.videoId)).toEqual(['newer', 'other']);
    expect(index.get(keyAfter('d4'))).toBeUndefined();
  });

  it('are in backups and come back on a restore', async () => {
    await db.videoTags.put(row('abcdefghijk', [[START_KEY, 1], [keyAfter('e4'), 4, '1.e4']], 10));
    const json = await exportBackup();
    await db.videoTags.clear();
    await importBackup(json);
    expect((await db.videoTags.get('abcdefghijk'))!.marks).toHaveLength(2);
  });

  it('a YouTube key saved by an older version goes, and the other settings stay as they were', async () => {
    await updateSettings({ boardTheme: 'green' } as never);
    const had = (await db.kv.get('settings'))!;
    await db.kv.put({ key: 'settings', value: { ...(had.value as object), youtubeApiKey: 'sample-key' } });
    await forgetYouTubeKey();
    expect((await db.kv.get('settings'))!.value).toEqual(had.value);
    expect(await getSettings()).toMatchObject({ boardTheme: 'green' });
    // (Nothing to remove: the row isn't written, so nothing syncs.)
    const before = (await db.kv.get('settings'))!.modifiedAt;
    await forgetYouTubeKey();
    expect((await db.kv.get('settings'))!.modifiedAt).toBe(before);
  });
});
