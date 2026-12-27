/**
 * Your video list: which videos show which position, and when. A program on your own computer keeps the list and
 * answers for it (services/videoList.ts); here it's turned into what the Videos pane needs, for each position of a
 * video the second it first shows, how long it stays on the board and the move played next, and packed small.
 *
 * Packed: PACK_VIDEOS videos to a pack, a position as a 64-bit hash of its key with its numbers beside it (16 bytes),
 * sorted, so a lookup is a binary search in each pack and nothing has to be unpacked into objects. 5,000 videos are about
 * 50 packs. A pack is also what's synced (a file of its own in your account): a night's new videos change one pack, not
 * the whole list. Pure: no DOM, no database, no network.
 *
 * Beside its positions a video has its kinds: the pawn structures and the kinds of endgame (lib/endgameKind) that are on its
 * board for a while. They find the videos about positions like yours when none shows yours exactly.
 */
import { legalMoves, playSan, posFromFen } from './chess';
import { endgameKind, isEndgameKind } from './endgameKind';
import { structureDistance, structureKey } from './structureKey';

/** What the program knows of a video, as it gives it (`steps`: every change of the board: second, position key or '', label). */
export interface ProgramVideo {
  id: string;
  title: string;
  channel: string;
  seconds: number | null;
  /** When it was read (epoch seconds): a video read again comes again, with a later one. */
  read: number;
  steps: [sec: number, key: string, label: string][];
}

/** A video on the list. */
export interface ListedVideo {
  id: string;
  title: string;
  channel: string;
  seconds: number;
  read: number;
}

/** A position in a video, by its key. */
export interface Stay {
  key: string;
  /** The second it first shows. */
  first: number;
  /** How long it's on the board, all its times together. */
  stay: number;
  /** The move played from it after its longest time there; none when the board goes back, or away. */
  next?: string;
}

/** A position as packed: its hash's two halves, and the rest of a Stay. */
export interface PackedStay {
  hi: number;
  lo: number;
  first: number;
  stay: number;
  next?: string;
}
/** A pawn structure (lib/structureKey) or a kind of endgame (lib/endgameKind) in a video. */
export interface KindStay {
  kind: string;
  /** The second it first shows. */
  first: number;
  /** How long it's on the board, all its times together. */
  stay: number;
}
export interface PackedVideo extends ListedVideo {
  stays: PackedStay[];
  /** Missing in a video that was put on the list before kinds were kept. */
  kinds?: KindStay[];
}

/** A structure or an endgame on the board for less than this in a video is only passed through. */
const KIND_STAYS = 20;

export const PACK_VIDEOS = 100;
/** A pack is also full at this many positions (long videos), so each stays under a megabyte. */
const PACK_STAYS = 50_000;
/** Seconds and stays are stored in two bytes: 18 hours. */
const MAX_SEC = 65535;

/** A position key's hash, 64 bits in two halves (two multiplicative hashes mixed at the end). */
export function hashKey(key: string): [hi: number, lo: number] {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [b >>> 0, a >>> 0];
}

/** How many squares differ between two position keys: more than four, and no move leads from one to the other. */
function squaresApart(a: string, b: string): number {
  const wide = (k: string) => k.slice(0, k.indexOf(' ')).replace(/\d/g, (d) => '.'.repeat(Number(d)));
  const [x, y] = [wide(a), wide(b)];
  let n = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) n++;
  return n;
}

/** The move from one position to another: the one the program names, else (reached by another order) the one that fits. */
function moveBetween(from: string, to: string, label: string): string | undefined {
  if (from.split(' ')[1] === to.split(' ')[1] || squaresApart(from, to) > 4) return undefined;
  const pos = posFromFen(from);
  if (!pos) return undefined;
  const named = /^\d/.test(label) ? playSan(pos, label) : undefined;
  if (named?.key === to) return named.san;
  return legalMoves(pos).find((m) => m.key === to)?.san;
}

/** Every position of a video, from the changes of its board. */
export function staysOf(video: Pick<ProgramVideo, 'steps' | 'seconds'>): Stay[] {
  const out = new Map<string, Stay & { longest: number }>();
  const { steps } = video;
  steps.forEach(([sec, key], i) => {
    if (!key) return;
    const then = steps[i + 1];
    const stay = Math.max(0, (then?.[0] ?? video.seconds ?? sec) - sec);
    let s = out.get(key);
    if (!s) out.set(key, (s = { key, first: sec, stay: 0, longest: -1 }));
    s.stay += stay;
    if (then?.[1] && stay > s.longest) {
      const next = moveBetween(key, then[1], then[2]);
      if (next) Object.assign(s, { next, longest: stay });
    }
  });
  return [...out.values()].map(({ longest: _longest, ...s }) => s);
}

/** The pawn structures and kinds of endgame a video stays with, the first to show first. */
export function kindsOf(video: Pick<ProgramVideo, 'steps' | 'seconds'>): KindStay[] {
  const out = new Map<string, KindStay>();
  const known = new Map<string, string[]>();
  const { steps } = video;
  steps.forEach(([sec, key], i) => {
    if (!key) return;
    let kinds = known.get(key);
    if (!kinds) {
      const pos = posFromFen(key);
      const end = pos && endgameKind(pos);
      known.set(key, (kinds = pos ? [structureKey(pos), ...(end ? [end] : [])] : []));
    }
    const stay = Math.max(0, (steps[i + 1]?.[0] ?? video.seconds ?? sec) - sec);
    for (const kind of kinds) {
      const k = out.get(kind);
      if (k) k.stay += stay;
      else out.set(kind, { kind, first: Math.floor(sec), stay });
    }
  });
  return [...out.values()].filter((k) => k.stay >= KIND_STAYS).map((k) => ({ ...k, stay: Math.round(k.stay) }));
}

/** A video from the program, ready to pack. */
export function readVideo(v: ProgramVideo): PackedVideo {
  const { id, title, channel, read } = v;
  const seconds = v.seconds ?? v.steps[v.steps.length - 1]?.[0] ?? 0;
  const stays = staysOf(v).map(({ key, ...s }) => {
    const [hi, lo] = hashKey(key);
    return { hi, lo, ...s };
  });
  return { id, title: title || 'A video without a title', channel: channel || '', seconds: Math.round(seconds), read, stays, kinds: kindsOf(v) };
}

// ───────────────────────── packs ─────────────────────────

/** A pack opened: its videos, and its positions in columns, sorted by hash. */
export interface Pack {
  videos: ListedVideo[];
  /** Each video's kinds, in the videos' order. */
  kinds: (KindStay[] | undefined)[];
  sans: string[];
  hi: Uint32Array;
  lo: Uint32Array;
  video: Uint16Array;
  first: Uint16Array;
  stay: Uint16Array;
  /** Which of `sans`, and 0 for none. */
  next: Uint16Array;
}

const FORMAT = 1;

/** The same videos always give the same bytes (so the same hash, on every device). */
export function packVideos(videos: readonly PackedVideo[]): Uint8Array<ArrayBuffer> {
  const rows = videos.flatMap((v, i) => v.stays.map((s) => ({ ...s, i })));
  rows.sort((a, b) => a.hi - b.hi || a.lo - b.lo || a.i - b.i);
  const sans = [...new Set(rows.flatMap((r) => (r.next ? [r.next] : [])))].sort();
  const sanAt = new Map(sans.map((s, i) => [s, i + 1]));
  // (Beside the rest of the head, so a Tabiya from before kinds still opens the pack.)
  const names = [...new Set(videos.flatMap((v) => v.kinds?.map((k) => k.kind) ?? []))].sort();
  const nameAt = new Map(names.map((k, i) => [k, i]));
  const kinds = videos.some((v) => v.kinds) ? { names, kinds: videos.map((v) => v.kinds?.map((k) => [nameAt.get(k.kind)!, k.first, k.stay]) ?? null) } : {};
  const head = new TextEncoder().encode(
    JSON.stringify({ f: FORMAT, n: rows.length, sans, videos: videos.map((v) => [v.id, v.title, v.channel, v.seconds, v.read]), ...kinds }),
  );
  const n = rows.length;
  const cap = (x: number) => Math.min(MAX_SEC, Math.max(0, Math.round(x)));
  const wide = new Uint32Array(n * 2);
  const small = new Uint16Array(n * 4);
  rows.forEach((r, i) => {
    wide[i] = r.hi;
    wide[n + i] = r.lo;
    small[i] = r.i;
    small[n + i] = cap(Math.floor(r.first));
    small[2 * n + i] = cap(Math.max(1, r.stay));
    small[3 * n + i] = r.next ? sanAt.get(r.next)! : 0;
  });
  const out = new Uint8Array(4 + head.length + n * 16);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(new Uint8Array(wide.buffer), 4 + head.length);
  out.set(new Uint8Array(small.buffer), 4 + head.length + n * 8);
  return out;
}

export function openPack(bytes: Uint8Array): Pack {
  const headLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLen))) as { f: number; n: number; sans: string[]; videos: [string, string, string, number, number][]; names?: string[]; kinds?: ([number, number, number][] | null)[] };
  if (head.f !== FORMAT) throw new Error('Your video list was saved by a newer version of Tabiya. Reload the app to update.');
  const { n } = head;
  // (Copied out: the numbers start wherever the text before them ended, and columns need to start on an even spot.)
  const at = 4 + headLen;
  const wide = new Uint32Array(bytes.slice(at, at + n * 8).buffer);
  const small = new Uint16Array(bytes.slice(at + n * 8, at + n * 16).buffer);
  const col = (i: number) => small.subarray(i * n, (i + 1) * n);
  return {
    videos: head.videos.map(([id, title, channel, seconds, read]) => ({ id, title, channel, seconds, read })),
    kinds: head.videos.map((_, i) => head.kinds?.[i]?.map(([k, first, stay]) => ({ kind: head.names![k], first, stay }))),
    sans: head.sans,
    hi: wide.subarray(0, n),
    lo: wide.subarray(n),
    video: col(0),
    first: col(1),
    stay: col(2),
    next: col(3),
  };
}

/** A pack's videos with their positions, to change it. */
export function unpackVideos(p: Pack): PackedVideo[] {
  const out = p.videos.map((v, i): PackedVideo => ({ ...v, stays: [], ...(p.kinds[i] ? { kinds: p.kinds[i] } : {}) }));
  for (let i = 0; i < p.hi.length; i++)
    out[p.video[i]].stays.push({ hi: p.hi[i], lo: p.lo[i], first: p.first[i], stay: p.stay[i], ...(p.next[i] ? { next: p.sans[p.next[i] - 1] } : {}) });
  return out;
}

/**
 * New videos into the packs: one that's on the list already takes its old one's place, the others fill the last pack and
 * start new ones. An older reading of a video never replaces a newer one; the same one does when it brings the kinds. Gives the packs that changed, by their number.
 */
export function addVideos(packs: readonly Pack[], videos: readonly PackedVideo[]): Map<number, PackedVideo[]> {
  const where = new Map<string, [pack: number, at: number]>();
  packs.forEach((p, i) => p.videos.forEach((v, j) => where.set(v.id, [i, j])));
  const changed = new Map<number, PackedVideo[]>();
  const open = (i: number) => {
    const had = changed.get(i);
    if (had) return had;
    const list = packs[i] ? unpackVideos(packs[i]) : [];
    changed.set(i, list);
    return list;
  };
  const full = (i: number) => {
    const list = changed.get(i);
    if (list) return list.length >= PACK_VIDEOS || list.reduce((n, v) => n + v.stays.length, 0) >= PACK_STAYS;
    return (packs[i]?.videos.length ?? 0) >= PACK_VIDEOS || (packs[i]?.hi.length ?? 0) >= PACK_STAYS;
  };
  let last = Math.max(0, packs.length - 1);
  for (const v of videos) {
    const at = where.get(v.id);
    if (at) {
      const now = changed.get(at[0])?.[at[1]];
      const was = now ?? packs[at[0]].videos[at[1]];
      const kinds = now ? now.kinds : packs[at[0]].kinds[at[1]];
      if (v.read > was.read || (v.read === was.read && v.kinds && !kinds)) open(at[0])[at[1]] = v;
      continue;
    }
    if (full(last)) last++;
    const list = open(last);
    where.set(v.id, [last, list.length]);
    list.push(v);
  }
  return changed;
}

// ───────────────────────── looking a position up ─────────────────────────

/** A video that shows the position. */
export interface PositionHit {
  video: ListedVideo;
  first: number;
  stay: number;
  next?: string;
}

/** Where the position's rows are in a pack: from (inclusive) and to (exclusive). */
function rowsOf(p: Pack, hi: number, lo: number): [number, number] {
  let a = 0;
  let b = p.hi.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (p.hi[m] < hi || (p.hi[m] === hi && p.lo[m] < lo)) a = m + 1;
    else b = m;
  }
  let end = a;
  while (end < p.hi.length && p.hi[end] === hi && p.lo[end] === lo) end++;
  return [a, end];
}

/** Every video that shows the position, the longest stay first. */
export function videosAt(packs: readonly Pack[], key: string): PositionHit[] {
  const [hi, lo] = hashKey(key);
  const out: PositionHit[] = [];
  for (const p of packs) {
    const [from, to] = rowsOf(p, hi, lo);
    for (let i = from; i < to; i++) out.push({ video: p.videos[p.video[i]], first: p.first[i], stay: p.stay[i], ...(p.next[i] ? { next: p.sans[p.next[i] - 1] } : {}) });
  }
  return out.sort((a, b) => b.stay - a.stay || b.video.read - a.video.read);
}

/** How many videos show it. */
export function countAt(packs: readonly Pack[], key: string): number {
  const [hi, lo] = hashKey(key);
  return packs.reduce((n, p) => {
    const [from, to] = rowsOf(p, hi, lo);
    return n + to - from;
  }, 0);
}

/** A video with a position like yours: the same pawns, or the same kind of endgame. */
export interface KindHit {
  video: ListedVideo;
  first: number;
  stay: number;
  /** 0: the very same; more: nearly the same pawns (lib/structureKey's distance). */
  distance: number;
}

/** Pawns this far apart or less are still the same plans: one c- or f-pawn a square on, or a flank pawn or two more or less. */
const NEAR = 2;

/** The videos with this structure or kind of endgame, the closest first, then the longest stay. One row per video. */
export function videosLike(packs: readonly Pack[], kind: string): KindHit[] {
  const out: KindHit[] = [];
  const apart = new Map<string, number>();
  const distance = (k: string) => {
    if (k === kind) return 0;
    if (isEndgameKind(k) || isEndgameKind(kind)) return Infinity;
    let d = apart.get(k);
    if (d === undefined) apart.set(k, (d = structureDistance(kind, k)));
    return d;
  };
  for (const p of packs)
    p.kinds.forEach((kinds, i) => {
      let best: KindHit | undefined;
      for (const k of kinds ?? []) {
        const d = distance(k.kind);
        if (d <= NEAR && (!best || d < best.distance || (d === best.distance && k.stay > best.stay))) best = { video: p.videos[i], first: k.first, stay: k.stay, distance: d };
      }
      if (best) out.push(best);
    });
  return out.sort((a, b) => a.distance - b.distance || b.stay - a.stay || b.video.read - a.video.read);
}

/** Pawns say something about the plans from here on (plies); before that every opening still shares them. */
const PAWNS_FROM = 12;

/** What to look for when no video shows the position itself: its kind of endgame, else its pawns (undefined in the opening's first moves). */
export function kindAt(key: string, ply: number): string | undefined {
  const pos = posFromFen(key);
  if (!pos) return undefined;
  return endgameKind(pos) ?? (ply >= PAWNS_FROM && pos.board.pawn.nonEmpty() ? structureKey(pos) : undefined);
}

/** The moves played next in those videos, the most common first. */
export function movesNext(hits: readonly PositionHit[]): [san: string, videos: number][] {
  const n = new Map<string, number>();
  for (const h of hits) if (h.next) n.set(h.next, (n.get(h.next) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}

// ───────────────────────── thumbnails ─────────────────────────

/** A pack's thumbnails in one file: how long each is, by video, then the pictures one after the other. */
export function packThumbs(thumbs: readonly [id: string, picture: Uint8Array][]): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(JSON.stringify(thumbs.map(([id, b]) => [id, b.length])));
  const out = new Uint8Array(4 + head.length + thumbs.reduce((n, [, b]) => n + b.length, 0));
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let at = 4 + head.length;
  for (const [, b] of thumbs) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

export function openThumbs(bytes: Uint8Array): [id: string, picture: Uint8Array<ArrayBuffer>][] {
  const headLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLen))) as [string, number][];
  let at = 4 + headLen;
  return head.map(([id, n]) => {
    const b = bytes.slice(at, at + n) as Uint8Array<ArrayBuffer>;
    at += n;
    return [id, b];
  });
}
