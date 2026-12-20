/**
 * Follow-along tags: while a video plays in the finder's embedded player, you play its moves on a board
 * and each position is stamped with the second the player was at (YouTube's IFrame Player API gives the
 * time). Saved, they become the video's timeline, position key → second, and the finder lists a video
 * you tagged at a position first, starting it there.
 *
 * What's kept is yours: the video's id, your positions and the seconds. Nothing from YouTube's Data API
 * (titles and the rest come from the 30-day index when shown). One small row per video, synced.
 * Pure: no DOM, no database.
 */
import { fenOf, keyOf, moveNumberPrefix, playSan, playUci, posFromFen, startPos, START_FEN } from './chess';
import type { Chess } from 'chessops/chess';
import { formatTimestamp } from './videoText';
import type { VideoDoc, VideoHit } from './videoMatch';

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

/** Opening a video at a tag starts it this many seconds early: you play a move a moment after the video shows it. */
export const TAG_LEAD = 2;

// ───────────────────────── tagging ─────────────────────────

export interface TagStep {
  san: string;
  uci: string;
  /** The position after the move: its key, FEN and label ("6.Bg5", "6...e6"). */
  key: string;
  fen: string;
  label: string;
  /** The second this move stamped its position with, when it made the mark (take back removes only that). */
  stamped?: number;
}

export interface TagSession {
  startFen: string;
  startKey: string;
  /** Plies from the game's start to the start position (for the move numbers). */
  startPly: number;
  /** The start position's label: the move that reached it, if known. */
  startLabel?: string;
  /** The moves played from the start, in order. */
  steps: TagStep[];
  /** How many of them are on the board (stepping back leaves the rest until a new move replaces them). */
  cursor: number;
  /** Every position marked in this video: those saved before and this session's. */
  marks: Map<string, { sec: number; label?: string }>;
}

const whole = (sec: number) => Math.max(0, Math.floor(sec));

/** The ply a FEN's move counters say it's at. */
function plyOfFen(fen: string): number {
  const f = fen.trim().split(/\s+/);
  const full = Number(f[5] ?? 1);
  return Math.max(0, ((Number.isFinite(full) && full > 0 ? full : 1) - 1) * 2 + (f[1] === 'b' ? 1 : 0));
}

const labelOf = (ply: number, san: string) => `${moveNumberPrefix(ply, true)}${san}`;

/**
 * Start tagging from the standard start, a FEN, or the position reached by `sans` (the one the finder
 * was at). The marks saved before come along. With `sec`, the start position is marked at that second
 * unless it already has a mark. Undefined for a FEN or moves that don't make a position.
 */
export function startTagging(opts: { fen?: string; sans?: readonly string[]; existing?: readonly TagMark[]; sec?: number } = {}): TagSession | undefined {
  let pos: Chess;
  let startPly = 0;
  let startLabel: string | undefined;
  if (opts.sans?.length) {
    pos = startPos();
    for (const [i, san] of opts.sans.entries()) {
      const r = playSan(pos, san);
      if (!r) return undefined;
      pos = r.pos;
      startLabel = labelOf(i, r.san);
    }
    startPly = opts.sans.length;
  } else if (opts.fen?.trim() && opts.fen.trim() !== START_FEN) {
    const p = posFromFen(opts.fen);
    if (!p) return undefined;
    pos = p;
    startPly = plyOfFen(opts.fen);
  } else pos = startPos();
  const startFen = fenOf(pos);
  const startKey = keyOf(pos);
  const marks = new Map<string, { sec: number; label?: string }>();
  for (const [key, sec, label] of opts.existing ?? []) if (!marks.has(key)) marks.set(key, { sec, ...(label ? { label } : {}) });
  if (opts.sec !== undefined && !marks.has(startKey)) marks.set(startKey, { sec: whole(opts.sec), ...(startLabel ? { label: startLabel } : {}) });
  return { startFen, startKey, startPly, startLabel, steps: [], cursor: 0, marks };
}

/** The position on the board. */
export function tagPosition(s: TagSession): Chess {
  const fen = s.cursor ? s.steps[s.cursor - 1].fen : s.startFen;
  return posFromFen(fen) ?? startPos();
}

/** The board's position key. */
export const tagKey = (s: TagSession) => (s.cursor ? s.steps[s.cursor - 1].key : s.startKey);

/**
 * Play a move (UCI or SAN) at the video's second: the moves after the board's position give way to it,
 * and its position is marked at that second unless it already has a mark (the first time the video
 * reaches a position is the one kept; "Mark here" sets it again). An illegal move changes nothing.
 */
export function playTagMove(s: TagSession, move: string, sec: number): TagSession {
  const pos = tagPosition(s);
  const r = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move) ? playUci(pos, move) : playSan(pos, move);
  if (!r) return s;
  const ply = s.startPly + s.cursor;
  const label = labelOf(ply, r.san);
  const marks = new Map(s.marks);
  let stamped: number | undefined;
  if (!marks.has(r.key)) {
    stamped = whole(sec);
    marks.set(r.key, { sec: stamped, label });
  }
  const step: TagStep = { san: r.san, uci: r.uci, key: r.key, fen: fenOf(r.pos), label, ...(stamped !== undefined ? { stamped } : {}) };
  return { ...s, steps: [...s.steps.slice(0, s.cursor), step], cursor: s.cursor + 1, marks };
}

/** Take back the move before the board's position (a wrong one): it goes, and so do the marks it and the moves after it made. */
export function takeBackTag(s: TagSession): TagSession {
  if (!s.cursor) return s;
  const marks = new Map(s.marks);
  for (const st of s.steps.slice(s.cursor - 1)) {
    const m = marks.get(st.key);
    if (st.stamped !== undefined && m?.sec === st.stamped) marks.delete(st.key);
  }
  return { ...s, steps: s.steps.slice(0, s.cursor - 1), cursor: s.cursor - 1, marks };
}

/** Step back or forward along the moves played, keeping their marks (to play another line from an earlier position). */
export function stepTag(s: TagSession, by: number): TagSession {
  const cursor = Math.max(0, Math.min(s.steps.length, s.cursor + by));
  return cursor === s.cursor ? s : { ...s, cursor };
}

/** Mark the board's position at this second (again, if it had a mark). */
export function markHere(s: TagSession, sec: number): TagSession {
  const key = tagKey(s);
  const label = s.cursor ? s.steps[s.cursor - 1].label : s.startLabel;
  const marks = new Map(s.marks);
  marks.set(key, { sec: whole(sec), ...(label ? { label } : {}) });
  return { ...s, marks };
}

/** Remove a position's mark. */
export function unmark(s: TagSession, key: string): TagSession {
  if (!s.marks.has(key)) return s;
  const marks = new Map(s.marks);
  marks.delete(key);
  // A move that made it no longer has one of its own to take back.
  const steps = s.steps.map((st) => (st.key === key && st.stamped !== undefined ? { ...st, stamped: undefined } : st));
  return { ...s, marks, steps };
}

/** The marks to save: by the second, then by key (the same marks always give the same row). */
export function sessionMarks(s: TagSession): TagMark[] {
  return [...s.marks]
    .map(([key, m]): TagMark => (m.label ? [key, m.sec, m.label] : [key, m.sec]))
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The row to save for a video (none when nothing is marked: the row is deleted). */
export function tagRow(videoId: string, s: TagSession, had: VideoTagRow | undefined, now: number): VideoTagRow | undefined {
  const marks = sessionMarks(s);
  if (!marks.length) return undefined;
  return { id: videoId, marks, createdAt: had?.createdAt ?? now, updatedAt: now };
}

/** Whether the session has changes to save. */
export function tagChanged(s: TagSession, had: readonly TagMark[] | undefined): boolean {
  const a = sessionMarks(s);
  const b = [...(had ?? [])].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return a.length !== b.length || a.some((m, i) => m[0] !== b[i][0] || m[1] !== b[i][1] || (m[2] ?? '') !== (b[i][2] ?? ''));
}

// ───────────────────────── finding them ─────────────────────────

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

/** A finder hit for a tagged video: starts at the tag (a little early), and says so. */
export interface TaggedHit extends VideoHit {
  tagged: TagHit;
}

/**
 * The finder's list with your tags: the videos you tagged at this position first (each starting at its
 * tag, with "at 12:34"), then the matched videos without them. A tagged video not in the index (it's
 * kept 30 days) has only its id: the embedded player shows its title.
 */
export function withTags(hits: readonly VideoHit[], tagged: readonly TagHit[] | undefined, docOf: (id: string) => VideoDoc | undefined): (VideoHit | TaggedHit)[] {
  if (!tagged?.length) return [...hits];
  const first: TaggedHit[] = tagged.map((t) => {
    const matched = hits.find((h) => h.video.id === t.videoId);
    const video = matched?.video ?? docOf(t.videoId) ?? unknownVideo(t.videoId);
    return { video, score: Infinity, start: Math.max(0, t.sec - TAG_LEAD), why: `You tagged this position${t.label ? ` (after ${t.label})` : ''} at ${formatTimestamp(t.sec)}.`, tagged: t };
  });
  const ids = new Set(tagged.map((t) => t.videoId));
  return [...first, ...hits.filter((h) => !ids.has(h.video.id))];
}

export const isTagged = (h: VideoHit): h is TaggedHit => 'tagged' in h;

/** A video known only by its id (not in the index now). */
export function unknownVideo(id: string): VideoDoc {
  return { id, channelId: '', title: '', description: '', publishedAt: 0, durationSec: 0, chapters: [] };
}
