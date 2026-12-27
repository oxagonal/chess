/**
 * Positions you tagged in YouTube videos by hand (when Tabiya had a player of its own): position key → second, one small
 * row per video, synced and in backups. They're yours, so they stay, and the Videos pane shows them among the videos your
 * list finds. Pure: no DOM, no database.
 */

/** A position in a video: its key (the FEN's first four fields), the second, and the move that got there ("6.Bg5"). */
export type TagMark = [key: string, sec: number, label?: string];

/** One row per video in the `videoTags` table (synced, in backups). */
export interface VideoTagRow {
  /** The YouTube video id. */
  id: string;
  /** Sorted by the second. */
  marks: TagMark[];
  createdAt: number;
  updatedAt: number;
  /** Stamped on every write (for sync). */
  modifiedAt?: number;
}

/** A video opens this many seconds before the position shows, so you see it come. */
export const TAG_LEAD = 2;

/** A video you tagged at a position. */
export interface TagHit {
  videoId: string;
  sec: number;
  label?: string;
  /** When the video's tags were last saved. */
  updatedAt: number;
}

/** Every tagged position → the videos tagged there (most recently tagged first). */
export function tagIndex(rows: readonly VideoTagRow[]): Map<string, TagHit[]> {
  const out = new Map<string, TagHit[]>();
  for (const row of rows)
    for (const [key, sec, label] of row.marks ?? []) {
      const hit: TagHit = { videoId: row.id, sec, updatedAt: row.updatedAt ?? row.createdAt ?? 0, ...(label ? { label } : {}) };
      const list = out.get(key);
      if (!list) out.set(key, [hit]);
      else if (!list.some((h) => h.videoId === row.id)) list.push(hit);
    }
  for (const list of out.values()) list.sort((a, b) => b.updatedAt - a.updatedAt || a.videoId.localeCompare(b.videoId));
  return out;
}
