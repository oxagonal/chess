/**
 * Which video of a speedrun series a game is in, and where in it. Speedrunners play on a public
 * Lichess or Chess.com account, and each video of the series shows a run of consecutive games, but
 * the videos come out when they come out, not right after the games. In order of how sure it is:
 *
 *  1. A game linked in a video's description (lichess.org/abcd1234, chess.com/game/live/123) is in
 *     that video (at the timestamp on the link's line, if there is one). So is a game whose
 *     opponent's username a chapter of the video names.
 *  2. For an account used only for the series, the games are lined up with the videos: the videos in
 *     order, the games in order, each video taking a block of consecutive games whose total time
 *     fits its length, played before it came out (a live stream's recording: while it ran). Every
 *     way of cutting the games into blocks gets a cost (how badly the times fit, a block starting or
 *     ending in the middle of a sitting, games left out, a video with no games, a long wait before
 *     the video came out), and dynamic programming adds up all of them, weighted by their cost, so
 *     each game gets the chance it's in each video, not just one best guess (forward–backward).
 *     Where a game starts in its video is worked out from the games before it in its block.
 *  3. Anything else stays unlinked.
 *
 * Pure: no DOM, no database, no network.
 */
import { moveTimes } from './clocks';
import { gameChapterNumber, gameIdFromUrl, type Chapter, type GameLink } from './videoText';

export interface SeriesVideo {
  id: string;
  title?: string;
  /** Epoch ms. */
  publishedAt: number;
  durationSec: number;
  /** For the recording of a live stream: when it started and ended (epoch ms). */
  live?: { start: number; end?: number };
  chapters?: Chapter[];
  gameLinks?: GameLink[];
}

export interface SeriesGame {
  id: string;
  /** Its id as a description's link would have it. */
  link?: GameLink;
  /** When it started (epoch ms; for Chess.com, which gives the end, worked out from its length). */
  start: number;
  /** Its time in a recording (seconds): the game and the pause next to it, as far as the times tell. */
  secs: number;
  /** The first game after a long pause: a new sitting. */
  sessionStart: boolean;
  opponent?: string;
}

/** A game as the app stores it (StoredGame / PlayerGame), what of it is needed here. */
export interface GameRow {
  id: string;
  url: string;
  source: string;
  /** Lichess: when the game started; Chess.com: when it ended. */
  playedAt: number;
  timeClass: string;
  white: string;
  black: string;
  /** The account's color in the game. */
  userColor: 'white' | 'black';
  clocks?: number[];
}

/** How long games usually take, and at most (seconds), by time control. */
const TYPICAL: Record<string, number> = { bullet: 150, blitz: 420, rapid: 1100, classical: 2700 };
const LONGEST: Record<string, number> = { bullet: 330, blitz: 1080, rapid: 3000, classical: 9000 };
/** The longest pause between two games of one sitting that's still counted in (seconds). */
const PAUSE = 300;
/** A longer gap than this between games starts a new sitting. */
const SESSION_GAP = 45 * 60;

/** A game's length from its clocks: every move's time, both players. */
function clockSecs(clocks: number[] | undefined): number | undefined {
  if (!clocks || clocks.length < 6) return undefined;
  const t = moveTimes(clocks).reduce<number>((s, x) => s + (x ?? 0), 0);
  return t > 0 ? t + 10 : undefined;
}

/**
 * The account's games in order, with their time in a recording. A game's own length is known from
 * its clocks when they're kept; otherwise from when the next game started (Lichess gives when a game
 * started) or when the one before ended (Chess.com gives when it ended), which also takes in the
 * pause between them — as a recording does. Where there's no game next to it in the same sitting, a
 * usual length for the time control is used. Daily games are left out.
 */
export function seriesGamesFrom(rows: readonly GameRow[]): SeriesGame[] {
  const games = rows.filter((g) => TYPICAL[g.timeClass] !== undefined).sort((a, b) => a.playedAt - b.playedAt);
  const out: SeriesGame[] = [];
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    const own = clockSecs(g.clocks);
    const longest = (LONGEST[g.timeClass] ?? 1080) + PAUSE;
    const opponent = g.userColor === 'white' ? g.black : g.white;
    const link = gameIdFromUrl(g.url);
    let secs: number;
    let start: number;
    let sessionStart: boolean;
    if (g.source === 'chesscom') {
      // From the end of the game before (its pause, then this game).
      const prev = games[i - 1];
      const gap = prev ? (g.playedAt - prev.playedAt) / 1000 : Infinity;
      const length = own ?? TYPICAL[g.timeClass];
      secs = gap <= longest ? gap : length;
      start = g.playedAt - Math.min(length, secs) * 1000;
      sessionStart = !prev || (start - prev.playedAt) / 1000 > SESSION_GAP;
    } else {
      // To the start of the next game (this game, then the pause after it).
      const next = games[i + 1];
      const gap = next ? (next.playedAt - g.playedAt) / 1000 : Infinity;
      secs = gap <= longest ? gap : (own ?? TYPICAL[g.timeClass]);
      start = g.playedAt;
      const prev = out[out.length - 1];
      sessionStart = !prev || (start - (prev.start + prev.secs * 1000)) / 1000 > SESSION_GAP;
    }
    out.push({ id: g.id, start, secs: Math.max(30, secs), sessionStart, ...(link ? { link } : {}), ...(opponent ? { opponent } : {}) });
  }
  return out;
}

export type LinkLevel = 'high' | 'medium' | 'low';

export interface GameVideoLink {
  gameId: string;
  videoId: string;
  /** The game's place in the video (0 = its first game). */
  index: number;
  /** Where the game starts in the video (seconds), the best guess. */
  offset: number;
  /** How far off that may be (seconds). */
  spread: number;
  /** The chance the game is in this video (0–1). */
  confidence: number;
  level: LinkLevel;
  /** What it rests on: a link in the description, a chapter, a live stream's times, or lining up the times. */
  method: 'link' | 'chapter' | 'live' | 'alignment';
}

export interface VideoBlock {
  videoId: string;
  /** The video's likeliest block of games (indexes into the games given), and its chance. */
  first: number;
  last: number;
  confidence: number;
}

export interface AlignOptions {
  /**
   * Whether the account is used only for the series: then games are lined up with the videos by their
   * times. Otherwise only links and chapters naming the opponent count.
   */
  dedicated?: boolean;
  /** How long before a video's release its games can have been played (days). */
  maxLagDays?: number;
  /** Larger: less sure of everything (the costs are divided by it). */
  temperature?: number;
}

/** The time a video spends on other things than games: its start and its end (seconds). */
const INTRO = 60;
const OUTRO = 30;
const DAY = 86_400_000;

/** Below this chance a game isn't linked to a video at all. */
export const MIN_CONFIDENCE = 0.3;

const NEG = -Infinity;
function lse(a: number, b: number): number {
  if (a === NEG) return b;
  if (b === NEG) return a;
  return a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b));
}

/** Videos in series order: by episode number when most have one, else by release. */
export function seriesOrder<T extends SeriesVideo>(videos: readonly T[], episode: (v: T) => number | undefined): T[] {
  const withNo = videos.filter((v) => episode(v) !== undefined);
  const when = (v: T) => v.live?.start ?? v.publishedAt;
  if (withNo.length >= Math.max(2, videos.length * 0.7) && new Set(withNo.map(episode)).size === withNo.length)
    return [...videos].sort((a, b) => (episode(a) ?? Infinity) - (episode(b) ?? Infinity) || when(a) - when(b));
  return [...videos].sort((a, b) => when(a) - when(b));
}

interface Anchor {
  video: number;
  /** Where in the video, when the link's line or a chapter says. */
  at?: number;
  method: 'link' | 'chapter';
}

/** Games pinned to a video: linked in its description, or their opponent named by one of its chapters. */
function findAnchors(videos: readonly SeriesVideo[], games: readonly SeriesGame[], window: (j: number, g: SeriesGame) => boolean): Map<number, Anchor> {
  const byLink = new Map<string, number>();
  games.forEach((g, i) => g.link && byLink.set(`${g.link.site}:${g.link.id}`, i));
  const found = new Map<number, Anchor>();
  const clash = new Set<number>();
  const pin = (i: number, a: Anchor) => {
    const had = found.get(i);
    if (had && had.video !== a.video) clash.add(i);
    else if (!had || (had.method === 'chapter' && a.method === 'link')) found.set(i, a);
  };
  videos.forEach((v, j) => {
    for (const l of v.gameLinks ?? []) {
      const i = byLink.get(`${l.site}:${l.id}`);
      if (i !== undefined) pin(i, { video: j, ...(l.start !== undefined ? { at: l.start } : {}), method: 'link' });
    }
    for (const c of v.chapters ?? []) {
      const title = c.title.toLowerCase();
      const hits = games
        .map((g, i) => ({ g, i }))
        .filter(({ g }) => {
          const o = g.opponent?.toLowerCase();
          if (!o || o.length < 4 || !window(j, g)) return false;
          const at = title.indexOf(o);
          // The whole username, not part of a longer word.
          return at >= 0 && !/[a-z0-9_-]/.test(title[at - 1] ?? '') && !/[a-z0-9_-]/.test(title[at + o.length] ?? '');
        });
      // A rematch: the name doesn't say which game.
      if (hits.length === 1) pin(hits[0].i, { video: j, at: c.start, method: 'chapter' });
    }
  });
  for (const i of clash) found.delete(i);
  return found;
}

/**
 * Link the account's games (in the order of `seriesGamesFrom`) to the series' videos (in series
 * order, see `seriesOrder`). Each link has the chance that the game is in that video; games without a
 * video at MIN_CONFIDENCE or more aren't linked.
 */
export function alignSeries(videosIn: readonly SeriesVideo[], games: readonly SeriesGame[], opts: AlignOptions = {}): { links: GameVideoLink[]; blocks: VideoBlock[] } {
  const videos = videosIn.filter((v) => v.durationSec >= 120);
  const m = videos.length;
  const n = games.length;
  if (!m || !n) return { links: [], blocks: [] };
  const tau = opts.temperature ?? 1;
  const maxLag = (opts.maxLagDays ?? 540) * DAY;

  // When each video's games can have been played.
  const upper = videos.map((v) => (v.live?.end ?? (v.live ? v.live.start + v.durationSec * 1000 : v.publishedAt)) + 10 * 60_000);
  const lower = videos.map((v) => (v.live ? v.live.start - 10 * 60_000 : v.publishedAt - maxLag));
  const fits = (j: number, g: SeriesGame) => g.start >= lower[j] && g.start + Math.min(g.secs, 120) * 1000 <= upper[j];
  const found = findAnchors(videos, games, fits);

  // Without a dedicated account, only what's pinned.
  if (!opts.dedicated) return pinnedOnly(videos, games, found);

  const pre = new Float64Array(n + 1);
  const sess = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    pre[i + 1] = pre[i] + games[i].secs;
    sess[i + 1] = sess[i] + (games[i].sessionStart ? 1 : 0);
  }
  /** The most game time a video can show (an edited video is shorter than its games; never this much). */
  const room = (j: number) => videos[j].durationSec * 2.5 + 600;
  // A video's pinned games must fit in it together: the largest group of them that does is kept for
  // lining up; a pin far from the rest doesn't drag every game in between into the video. Of those left
  // over, a description's link is still sure (linked on its own); a chapter naming an opponent that far
  // off is more likely another player with that name, and is dropped.
  const anchors = new Map<number, Anchor>();
  const loose = new Map<number, Anchor>();
  for (let j = 0; j < m; j++) {
    const mine = [...found].filter(([, a]) => a.video === j).map(([i]) => i).sort((x, y) => x - y);
    // The group with the most pins (a description's link counting more than a chapter's name); on a
    // tie, the later one (closer to the video's release).
    const worth = (x: number, y: number) => {
      let w = 0;
      for (let k = x; k <= y; k++) w += found.get(mine[k])!.method === 'link' ? 1.5 : 1;
      return w;
    };
    let best = [0, -1];
    let bestWorth = 0;
    for (let x = 0, y = 0; y < mine.length; y++) {
      while (pre[mine[y] + 1] - pre[mine[x]] > room(j)) x++;
      const w = worth(x, y);
      if (w >= bestWorth) [best, bestWorth] = [[x, y], w];
    }
    mine.forEach((i, k) => {
      const a = found.get(i)!;
      if (k >= best[0] && k <= best[1]) anchors.set(i, a);
      else if (a.method === 'link') loose.set(i, a);
    });
  }
  // The last game of the sitting each game starts.
  const sessionEnd = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (!games[i].sessionStart) continue;
    let e = i;
    while (e + 1 < n && !games[e + 1].sessionStart) e++;
    sessionEnd[i] = e;
  }
  const anchorOf = new Int32Array(n).fill(-1);
  const minA = new Array<number>(m).fill(Infinity);
  const maxA = new Array<number>(m).fill(-1);
  for (const [i, a] of anchors) {
    anchorOf[i] = a.video;
    minA[a.video] = Math.min(minA[a.video], i);
    maxA[a.video] = Math.max(maxA[a.video], i);
  }
  const anchoredBetween = (a: number, b: number) => {
    for (let i = a; i <= b; i++) if (anchorOf[i] >= 0) return true;
    return false;
  };
  // The games each video's window allows: lo..hi.
  const lo = new Int32Array(m);
  const hi = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    let l = 0;
    while (l < n && games[l].start < lower[j]) l++;
    let h = n - 1;
    while (h >= 0 && !fits(j, games[h])) h--;
    lo[j] = Math.min(l, minA[j]);
    hi[j] = Math.max(h, maxA[j]);
  }
  // "Game 1", "Game 2"… chapters: how many games the video says it has, and where each starts.
  const gameChapters = videos.map((v) => {
    const cs = (v.chapters ?? []).filter((c) => gameChapterNumber(c.title) !== undefined);
    const nums = cs.map((c) => gameChapterNumber(c.title)!);
    return cs.length >= 2 && nums.every((x, k) => x === nums[0] + k) ? cs.map((c) => c.start) : undefined;
  });

  const lastUpper = Math.max(...upper);
  const skipGame = (i: number, j: number) => {
    if (anchorOf[i] >= 0) return Infinity;
    if (j === 0) return 0.4;
    if (j === m) return games[i].start > lastUpper ? 0 : 0.4;
    return 0.9 + 1.1 * Math.min(1, games[i].secs / 600);
  };
  const skipSession = (i: number, e: number) => (anchoredBetween(i, e) ? Infinity : 2.5 + 0.15 * (e - i + 1));
  const skipVideo = (j: number) => (maxA[j] >= 0 ? Infinity : 5);
  /** Cost of video j showing games a..b. */
  const blockCost = (j: number, a: number, b: number) => {
    const v = videos[j];
    const content = pre[b + 1] - pre[a];
    const x = Math.log(v.durationSec / (content + INTRO + OUTRO));
    // A video shorter than its games was cut; much longer is unlikely.
    const sigma = x < 0 ? 0.22 : 0.12;
    let c = (x * x) / (2 * sigma * sigma);
    if (v.live) c *= 0.3;
    c += 1.2 * (sess[b + 1] - sess[a + 1]);
    if (a > 0 && !games[a].sessionStart) c += 1.5;
    if (b + 1 < n && !games[b + 1].sessionStart) c += 1.5;
    const end = games[b].start + games[b].secs * 1000;
    c += 0.25 * Math.log1p(Math.max(0, upper[j] - end) / DAY);
    const k = gameChapters[j];
    if (k) c += 3 * Math.abs(b - a + 1 - k.length);
    return c;
  };
  /** Calls `f(b, cost)` for each block a..b video j can take. */
  const eachBlock = (j: number, a: number, f: (b: number, cost: number) => void) => {
    if (a < lo[j] || a > minA[j]) return;
    const most = room(j);
    for (let b = a; b < n && b <= hi[j]; b++) {
      if (anchorOf[b] >= 0 && anchorOf[b] !== j) return;
      if (pre[b + 1] - pre[a] > most) return;
      if (!fits(j, games[b]) && anchorOf[b] !== j) {
        if (games[b].start > upper[j]) return;
        continue;
      }
      if (b < maxA[j]) continue;
      f(b, blockCost(j, a, b));
    }
  };

  // Forward: Fv = after a video (or the start), Fg = after a game left out. Video skips go before
  // game skips, so each way of cutting the games is counted once.
  const W = n + 1;
  const size = (m + 1) * W;
  const Fv = new Float32Array(size).fill(NEG);
  const Fg = new Float32Array(size).fill(NEG);
  Fv[0] = 0;
  const BEAM = 30;
  for (let j = 0; j <= m; j++) {
    const base = j * W;
    for (let i = 0; i <= n; i++) {
      const f = lse(Fv[base + i], Fg[base + i]);
      if (f === NEG || i === n) continue;
      Fg[base + i + 1] = lse(Fg[base + i + 1], f - skipGame(i, j) / tau);
      const e = sessionEnd[i];
      if (j > 0 && j < m && e >= 0) Fg[base + e + 1] = lse(Fg[base + e + 1], f - skipSession(i, e) / tau);
    }
    let best = NEG;
    for (let i = 0; i <= n; i++) best = Math.max(best, Fv[base + i], Fg[base + i]);
    for (let i = 0; i <= n; i++) {
      if (Fv[base + i] < best - BEAM) Fv[base + i] = NEG;
      if (Fg[base + i] < best - BEAM) Fg[base + i] = NEG;
    }
    if (j === m) break;
    const next = (j + 1) * W;
    for (let i = 0; i < n; i++) {
      const f = lse(Fv[base + i], Fg[base + i]);
      if (f === NEG) continue;
      if (Fv[base + i] !== NEG) Fv[next + i] = lse(Fv[next + i], Fv[base + i] - skipVideo(j) / tau);
      eachBlock(j, i, (b, c) => {
        Fv[next + b + 1] = lse(Fv[next + b + 1], f - c / tau);
      });
    }
    if (Fv[base + n] !== NEG) Fv[next + n] = lse(Fv[next + n], Fv[base + n] - skipVideo(j) / tau);
  }
  const Z = lse(Fv[m * W + n], Fg[m * W + n]);
  if (Z === NEG) return pinnedOnly(videos, games, found);

  // Backward: the same, from the end.
  const Bv = new Float32Array(size).fill(NEG);
  const Bg = new Float32Array(size).fill(NEG);
  for (let j = m; j >= 0; j--) {
    const base = j * W;
    for (let i = n; i >= 0; i--) {
      if (j === m && i === n) {
        Bv[base + i] = Bg[base + i] = 0;
        continue;
      }
      if (lse(Fv[base + i], Fg[base + i]) === NEG) continue;
      let t = NEG;
      if (i < n) t = lse(t, Bg[base + i + 1] - skipGame(i, j) / tau);
      const e = i < n ? sessionEnd[i] : -1;
      if (j > 0 && j < m && e >= 0) t = lse(t, Bg[base + e + 1] - skipSession(i, e) / tau);
      if (j < m && i < n) eachBlock(j, i, (b, c) => (t = lse(t, Bv[(j + 1) * W + b + 1] - c / tau)));
      Bg[base + i] = t;
      Bv[base + i] = j < m ? lse(t, Bv[(j + 1) * W + i] - skipVideo(j) / tau) : t;
    }
  }

  // Each block's chance, and from them each game's: the chance it's in each video, and where in it
  // by the likeliest block (a spread over the others).
  interface Seen {
    p: number;
    off: number;
    off2: number;
    top: number;
    at: { at: number; spread: number; method: GameVideoLink['method'] };
    index: number;
  }
  const perGame: Map<number, Seen>[] = Array.from({ length: n }, () => new Map());
  const bestBlock: (VideoBlock & { p: number })[] = [];
  for (let j = 0; j < m; j++) {
    const base = j * W;
    for (let i = 0; i < n; i++) {
      const f = lse(Fv[base + i], Fg[base + i]);
      if (f === NEG) continue;
      eachBlock(j, i, (b, c) => {
        const p = Math.exp(f - c / tau + Bv[(j + 1) * W + b + 1] - Z);
        if (!(p > 1e-3)) return;
        if (!bestBlock[j] || p > bestBlock[j].p) bestBlock[j] = { videoId: videos[j].id, first: i, last: b, confidence: Math.min(1, p), p };
        for (let t = i; t <= b; t++) {
          const o = offsetIn(videos[j], j, games, pre, anchors, gameChapters[j], i, b, t);
          const s = perGame[t].get(j);
          if (!s) {
            perGame[t].set(j, { p, off: p * o.at, off2: p * o.at * o.at, top: p, at: o, index: t - i });
            continue;
          }
          s.p += p;
          s.off += p * o.at;
          s.off2 += p * o.at * o.at;
          if (p > s.top) Object.assign(s, { top: p, at: o, index: t - i });
        }
      });
    }
  }

  const links: GameVideoLink[] = [];
  perGame.forEach((byVideo, t) => {
    let best: [number, Seen] | undefined;
    for (const e of byVideo) if (!best || e[1].p > best[1].p) best = e;
    if (!best) return;
    const [j, s] = best;
    const a = anchors.get(t);
    const pinned = a?.video === j;
    const confidence = pinned ? Math.max(0.98, Math.min(1, s.p)) : Math.min(1, s.p);
    if (confidence < MIN_CONFIDENCE) return;
    const mean = s.off / s.p;
    const spread = Math.sqrt(Math.max(0, s.off2 / s.p - mean * mean)) + s.at.spread;
    // Past the end of the video: the times don't add up, so it isn't this video.
    if (!pinned && s.at.method === 'alignment' && s.at.at > videos[j].durationSec) return;
    links.push({
      gameId: games[t].id,
      videoId: videos[j].id,
      index: s.index,
      offset: Math.max(0, Math.round(s.at.at)),
      spread: Math.round(spread),
      confidence,
      level: levelOf(confidence, spread, videos[j].durationSec),
      method: pinned ? a.method : s.at.method,
    });
  });
  // The sure links left out of the lining up (far from the video's other games): on their own.
  for (const [t, a] of loose) {
    if (links.some((l) => l.gameId === games[t].id)) continue;
    links.push({
      gameId: games[t].id,
      videoId: videos[a.video].id,
      index: 0,
      offset: a.at ?? 0,
      spread: a.at !== undefined ? 5 : videos[a.video].durationSec,
      confidence: 0.98,
      level: a.at !== undefined ? 'high' : 'medium',
      method: a.method,
    });
  }
  return { links, blocks: bestBlock.filter(Boolean).map(({ p: _p, ...b }) => b) };
}

/** How sure a link is: "likely" needs the chance and a place in the video worth having (off by less than a third of it). */
function levelOf(confidence: number, spread: number, duration: number): LinkLevel {
  if (confidence >= 0.9 && spread <= 90) return 'high';
  if (confidence >= 0.65 && spread <= duration / 3) return 'medium';
  return 'low';
}

/**
 * Where game t starts in video j showing games a..b: at its link's timestamp or its chapter; at its
 * "Game N" chapter when the video has one per game; from a live stream's start; else after the games
 * before it (from the nearest game whose place is known), the video's cuts spread evenly.
 */
function offsetIn(
  v: SeriesVideo,
  j: number,
  games: readonly SeriesGame[],
  pre: Float64Array,
  anchors: Map<number, Anchor>,
  chapters: number[] | undefined,
  a: number,
  b: number,
  t: number,
): { at: number; spread: number; method: GameVideoLink['method'] } {
  const own = anchors.get(t);
  if (own?.video === j && own.at !== undefined) return { at: own.at, spread: 5, method: own.method };
  if (chapters && chapters.length === b - a + 1) return { at: chapters[t - a], spread: 5, method: 'chapter' };
  if (v.live) return { at: Math.max(0, (games[t].start - v.live.start) / 1000), spread: 30, method: 'live' };
  const content = pre[b + 1] - pre[a];
  const r = Math.min(1.3, Math.max(0.5, (v.durationSec - INTRO - OUTRO) / Math.max(1, content)));
  // The nearest game of the block whose place is known.
  let ref: { i: number; at: number } | undefined;
  for (let i = a; i <= b; i++) {
    const x = anchors.get(i);
    if (x?.video === j && x.at !== undefined && (!ref || Math.abs(i - t) < Math.abs(ref.i - t))) ref = { i, at: x.at };
  }
  const from = ref ?? { i: a, at: INTRO };
  const at = from.at + r * (pre[t] - pre[from.i]);
  return { at, spread: 20 + 0.08 * Math.abs(pre[t] - pre[from.i]), method: 'alignment' };
}

/** Only the pinned games: linked from a description or named by a chapter. */
function pinnedOnly(videos: readonly SeriesVideo[], games: readonly SeriesGame[], anchors: Map<number, Anchor>): { links: GameVideoLink[]; blocks: VideoBlock[] } {
  const links: GameVideoLink[] = [];
  // Games of one video in order, for their place in it.
  const byVideo = new Map<number, number[]>();
  for (const [i, a] of anchors) byVideo.set(a.video, [...(byVideo.get(a.video) ?? []), i].sort((x, y) => x - y));
  for (const [j, list] of byVideo)
    list.forEach((i, index) => {
      const a = anchors.get(i)!;
      links.push({
        gameId: games[i].id,
        videoId: videos[j].id,
        index,
        offset: a.at ?? 0,
        spread: a.at !== undefined ? 5 : videos[j].durationSec,
        confidence: 0.98,
        level: a.at !== undefined ? 'high' : 'medium',
        method: a.method,
      });
    });
  return { links, blocks: [] };
}
