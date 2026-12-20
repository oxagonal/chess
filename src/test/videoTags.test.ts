import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { deleteVideoTags, saveVideoTags } from '../db/videoTags';
import { keyOf, playSan, startPos, START_KEY } from '../lib/chess';
import type { VideoDoc, VideoHit } from '../lib/videoMatch';
import {
  isTagged,
  markHere,
  playTagMove,
  sessionMarks,
  startTagging,
  stepTag,
  tagChanged,
  tagIndex,
  tagKey,
  takeBackTag,
  TAG_LEAD,
  unmark,
  withTags,
  type TagSession,
  type VideoTagRow,
} from '../lib/videoTags';
import { exportBackup, importBackup } from '../services/backup';

/** The key after a line of moves from the start. */
function keyAfter(...sans: string[]): string {
  let pos = startPos();
  for (const s of sans) pos = playSan(pos, s)!.pos;
  return keyOf(pos);
}

/** Play moves, each at its second. */
function play(s: TagSession, ...moves: [string, number][]): TagSession {
  for (const [m, sec] of moves) s = playTagMove(s, m, sec);
  return s;
}

const NAJDORF = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'];

describe('tagging a video as it plays', () => {
  it('stamps each position with the second the video was at, and the start when you begin', () => {
    let s = startTagging({ sans: NAJDORF, sec: 130.7 })!;
    expect(s.startKey).toBe(keyAfter(...NAJDORF));
    expect(s.marks.get(s.startKey)).toEqual({ sec: 130, label: '5...a6' });
    s = play(s, ['Bg5', 221.4], ['e6', 225], ['f4', 240.9]);
    expect(sessionMarks(s)).toEqual([
      [keyAfter(...NAJDORF), 130, '5...a6'],
      [keyAfter(...NAJDORF, 'Bg5'), 221, '6.Bg5'],
      [keyAfter(...NAJDORF, 'Bg5', 'e6'), 225, '6...e6'],
      [keyAfter(...NAJDORF, 'Bg5', 'e6', 'f4'), 240, '7.f4'],
    ]);
    expect(tagKey(s)).toBe(keyAfter(...NAJDORF, 'Bg5', 'e6', 'f4'));
  });

  it('takes UCI from the board and SAN alike, and ignores an illegal move', () => {
    let s = startTagging({ sec: 0 })!;
    s = play(s, ['e2e4', 5], ['c5', 7]);
    expect(s.steps.map((st) => st.san)).toEqual(['e4', 'c5']);
    expect(playTagMove(s, 'e2e4', 9)).toBe(s);
    expect(playTagMove(s, 'Ke3', 9)).toBe(s);
  });

  it('keeps the first time the video reaches a position; Mark here sets it again', () => {
    let s = startTagging({ sec: 0 })!;
    // 1.Nf3 Nf6 2.Ng1 Ng8: the start position again, later in the video.
    s = play(s, ['Nf3', 10], ['Nf6', 11], ['Ng1', 12], ['Ng8', 13]);
    expect(s.marks.get(START_KEY)!.sec).toBe(0);
    s = markHere(s, 99);
    expect(s.marks.get(START_KEY)!.sec).toBe(99);
  });

  it('take back removes a wrong move and its time, never a time saved before', () => {
    const existing = [[keyAfter('e4'), 50, '1.e4'] as [string, number, string]];
    let s = startTagging({ existing, sec: 3 })!;
    s = play(s, ['e4', 60], ['e5', 62]);
    // 1.e4 kept its saved time; 1...e5 is new.
    expect(s.marks.get(keyAfter('e4'))!.sec).toBe(50);
    expect(s.marks.get(keyAfter('e4', 'e5'))!.sec).toBe(62);
    s = takeBackTag(s);
    expect(s.marks.has(keyAfter('e4', 'e5'))).toBe(false);
    s = takeBackTag(s);
    expect(s.marks.get(keyAfter('e4'))!.sec).toBe(50);
    expect(s.cursor).toBe(0);
    expect(takeBackTag(s)).toBe(s);
  });

  it('stepping back keeps the times; a new move there replaces the moves after it, and their times stay', () => {
    let s = startTagging({ sans: NAJDORF, sec: 100 })!;
    s = play(s, ['Be3', 110], ['e5', 115], ['Nb3', 120]);
    s = stepTag(s, -3);
    expect(tagKey(s)).toBe(s.startKey);
    s = playTagMove(s, 'Bg5', 300);
    expect(s.steps.map((st) => st.label)).toEqual(['6.Bg5']);
    expect(s.marks.get(keyAfter(...NAJDORF, 'Be3', 'e5', 'Nb3'))!.sec).toBe(120);
    expect(s.marks.get(keyAfter(...NAJDORF, 'Bg5'))!.sec).toBe(300);
    expect(sessionMarks(s)).toHaveLength(5);
    // Take back after stepping back: the move before the board and the ones after it go, with the times they made.
    s = play(s, ['e6', 305], ['f4', 310]);
    s = stepTag(s, -1);
    s = takeBackTag(s);
    expect(s.steps.map((st) => st.label)).toEqual(['6.Bg5']);
    expect(s.marks.has(keyAfter(...NAJDORF, 'Bg5', 'e6'))).toBe(false);
    expect(s.marks.has(keyAfter(...NAJDORF, 'Bg5', 'e6', 'f4'))).toBe(false);
  });

  it('starts from a FEN with its move numbers, or the start position; a bad FEN starts nothing', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    let s = startTagging({ fen, sec: 12 })!;
    s = play(s, ['Ng5', 20], ['d5', 25]);
    expect(s.steps.map((st) => st.label)).toEqual(['4.Ng5', '4...d5']);
    expect(startTagging({ fen: 'not a fen' })).toBeUndefined();
    expect(startTagging({ sans: ['e4', 'e4'] })).toBeUndefined();
    expect(startTagging()!.startKey).toBe(START_KEY);
  });

  it('unmark removes a position, and a move that made it has nothing left to take back', () => {
    let s = startTagging({ sec: 0 })!;
    s = play(s, ['d4', 4]);
    s = unmark(s, keyAfter('d4'));
    expect(s.marks.has(keyAfter('d4'))).toBe(false);
    s = markHere(s, 8);
    s = takeBackTag(s);
    // (The mark made by Mark here isn't the move's: it stays.)
    expect(s.marks.get(keyAfter('d4'))!.sec).toBe(8);
  });

  it('knows when there is something to save', () => {
    let s = startTagging({ sec: 5 })!;
    expect(tagChanged(s, undefined)).toBe(true);
    const saved = sessionMarks(s);
    expect(tagChanged(startTagging({ existing: saved })!, saved)).toBe(false);
    s = playTagMove(startTagging({ existing: saved })!, 'e4', 9);
    expect(tagChanged(s, saved)).toBe(true);
  });
});

describe('saving tags', () => {
  beforeEach(async () => {
    await db.videoTags.clear();
  });

  it('saves one small row per video (its id, the positions and seconds), stamped for sync; nothing left deletes it', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    let s = startTagging({ sans: ['e4', 'c5'], sec: 61 })!;
    s = play(s, ['Nf3', 70], ['d6', 75]);
    const row = await saveVideoTags('dQw4w9WgXcQ', s, 1_000);
    expect(row).toMatchObject({ id: 'dQw4w9WgXcQ', createdAt: 1_000, updatedAt: 1_000 });
    const stored = (await db.videoTags.get('dQw4w9WgXcQ'))!;
    expect(Object.keys(stored).sort()).toEqual(['createdAt', 'id', 'marks', 'modifiedAt', 'updatedAt']);
    expect(stored.marks.map((m) => [m[1], m[2]])).toEqual([
      [61, '1...c5'],
      [70, '2.Nf3'],
      [75, '2...d6'],
    ]);
    expect(stored.modifiedAt).toBe(1_800_000_000_000);
    expect(JSON.stringify(stored).length).toBeLessThan(400);

    // Saving again keeps when it was first made.
    s = playTagMove(s, 'd4', 80);
    expect(await saveVideoTags('dQw4w9WgXcQ', s, 2_000)).toMatchObject({ createdAt: 1_000, updatedAt: 2_000 });
    expect((await db.videoTags.get('dQw4w9WgXcQ'))!.marks).toHaveLength(4);

    // Every mark removed: the row goes.
    for (const [k] of sessionMarks(s)) s = unmark(s, k);
    expect(await saveVideoTags('dQw4w9WgXcQ', s, 3_000)).toBeUndefined();
    expect(await db.videoTags.count()).toBe(0);
    vi.restoreAllMocks();
  });

  it('are in backups and come back on a restore', async () => {
    const s = play(startTagging({ sec: 1 })!, ['e4', 4]);
    await saveVideoTags('abcdefghijk', s);
    const json = await exportBackup();
    await deleteVideoTags('abcdefghijk');
    await importBackup(json);
    expect((await db.videoTags.get('abcdefghijk'))!.marks).toHaveLength(2);
  });
});

describe('finding tagged videos', () => {
  const row = (id: string, marks: [string, number, string?][], updatedAt: number): VideoTagRow => ({ id, marks, createdAt: 0, updatedAt });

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

  it('puts the videos you tagged here first, starting at the tag, then the matched ones without them', () => {
    const doc = (id: string, title: string): VideoDoc => ({ id, channelId: 'UC1', title, description: '', publishedAt: 0, durationSec: 600, chapters: [] });
    const hits: VideoHit[] = [
      { video: doc('a', 'Najdorf in 10 minutes'), score: 5, why: 'The title names the Najdorf.', start: 60 },
      { video: doc('b', 'Sicilian basics'), score: 3, why: 'The title names the opening.' },
      { video: doc('c', 'Speedrun #12'), score: 1, why: '' },
    ];
    const tags = tagIndex([row('c', [[START_KEY, 754, '5...a6']], 2), row('z', [[START_KEY, 40]], 1)]).get(START_KEY);
    const out = withTags(hits, tags, (id) => (id === 'z' ? undefined : undefined));
    expect(out.map((h) => h.video.id)).toEqual(['c', 'z', 'a', 'b']);
    const [c, z] = out;
    expect(isTagged(c) && c.tagged.sec).toBe(754);
    expect(c.start).toBe(754 - TAG_LEAD);
    expect(c.why).toBe('You tagged this position (after 5...a6) at 12:34.');
    expect(c.video.title).toBe('Speedrun #12');
    // Not in the index (it's kept 30 days): only its id; the player shows the rest.
    expect(z.video).toMatchObject({ id: 'z', title: '' });
    expect(out.filter(isTagged)).toHaveLength(2);
    // No tags here: the list as matched.
    expect(withTags(hits, undefined, () => undefined)).toEqual(hits);
  });

  it('takes a tagged video’s details from the index when the matcher didn’t list it', () => {
    const tags = tagIndex([row('q', [[START_KEY, 0]], 1)]).get(START_KEY);
    const out = withTags([], tags, (id) => ({ id, channelId: 'UC1', channelTitle: 'A channel', title: 'From the index', description: '', publishedAt: 0, durationSec: 60, chapters: [] }));
    expect(out[0].video.title).toBe('From the index');
    expect(out[0].start).toBe(0);
  });
});
