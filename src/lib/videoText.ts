/**
 * Reading what YouTube's Data API gives about a video: its ISO 8601 duration, the chapter timestamps
 * in its description ("12:30 Sicilian Four Knights"), the game links in it (lichess.org/abcd1234,
 * chess.com/game/live/123), an episode number in its title. Pure: no DOM, no database, no network.
 */

/** A timestamp in a video's description: where it starts (seconds) and what the line says. */
export interface Chapter {
  start: number;
  title: string;
}

/** A link to a game on Lichess or Chess.com found in a description, with the timestamp on its line if any. */
export interface GameLink {
  site: 'lichess' | 'chesscom';
  /** Lichess's 8-character game id, or Chess.com's number. */
  id: string;
  start?: number;
}

/** "PT1H2M3S" → 3723, "P1DT2H" → 93600, "P0D" → 0. Unreadable → 0. */
export function parseIsoDuration(s: string | undefined): number {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s ?? '');
  if (!m) return 0;
  const [, w, d, h, min, sec] = m.map((x) => Number(x ?? 0));
  return Math.round(((w * 7 + d) * 24 + h) * 3600 + min * 60 + sec);
}

/** "1:02:03" → 3723, "12:30" → 750. */
export function parseTimestamp(s: string): number | undefined {
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [h, m, sec] = parts.length === 3 ? parts : [0, ...parts];
  if (m >= 60 || sec >= 60) return undefined;
  return h * 3600 + m * 60 + sec;
}

/** 750 → "12:30", 3723 → "1:02:03". */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// A timestamp not inside a longer number or a URL ("12:30", "1:02:03", "(4:05)").
const TS = /(?<![\d:/.])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/g;
const URL_RE = /\bhttps?:\/\/\S+|\b(?:www\.)?[a-z0-9-]+\.(?:com|org|net|tv|gg|io|ly|be)\/\S*/gi;

/** Separators around a chapter's words: dashes, bars, brackets, bullets, colons. */
function cleanTitle(s: string): string {
  return s
    .replace(URL_RE, ' ')
    .replace(/^[\s\-–—|:•·.,)(\]\[]+|[\s\-–—|:•·,(\[]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The timestamps in a description, in order, each with the words on its line. A line can hold one
 * timestamp (before or after its words) or several ("0:00 Intro 2:30 Game 1 9:10 Game 2"). Those past
 * the video's end (when known) are dropped, and so are repeats of the same second.
 */
export function parseChapters(description: string | undefined, durationSec?: number): Chapter[] {
  const out: Chapter[] = [];
  for (const raw of (description ?? '').split(/\r?\n/)) {
    const line = raw.replace(URL_RE, (u) => ' '.repeat(u.length));
    const hits = [...line.matchAll(TS)];
    if (!hits.length) continue;
    const at = hits.map((h) => ({ start: parseTimestamp(h[1]), from: h.index!, to: h.index! + h[0].length }));
    if (at.length === 1) {
      const { start, from, to } = at[0];
      if (start === undefined) continue;
      // Words after the timestamp, else before it ("Najdorf - 12:30").
      const title = cleanTitle(raw.slice(to)) || cleanTitle(raw.slice(0, from));
      out.push({ start, title });
      continue;
    }
    for (let i = 0; i < at.length; i++) {
      const { start, to } = at[i];
      if (start === undefined) continue;
      out.push({ start, title: cleanTitle(raw.slice(to, i + 1 < at.length ? at[i + 1].from : raw.length)) });
    }
  }
  const seen = new Set<number>();
  return out
    .filter((c) => (durationSec ? c.start <= durationSec : true) && !seen.has(c.start) && seen.add(c.start))
    .sort((a, b) => a.start - b.start);
}

// Lichess game ids: 8 letters and digits right after the domain (12 with the player's suffix).
const LICHESS_RE = /lichess\.org\/([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?![a-zA-Z0-9])/g;
const CHESSCOM_RE = /chess\.com\/(?:[a-z]{2}\/)?(?:game\/(?:live|daily)\/|live\/game\/|daily\/game\/|analysis\/game\/(?:live|daily)\/|game\/|live#g=)(\d{5,})/gi;

/**
 * The game links in a description, each once, with the timestamp on the same line when there is one.
 * A Lichess "id" of only lowercase letters is a page (lichess.org/practice, /training…), not a game:
 * real ids are random and nearly always have a digit or a capital in them.
 */
export function parseGameLinks(description: string | undefined): GameLink[] {
  const out: GameLink[] = [];
  const seen = new Set<string>();
  for (const line of (description ?? '').split(/\r?\n/)) {
    const ts = [...line.replace(URL_RE, (u) => ' '.repeat(u.length)).matchAll(TS)][0];
    const start = ts ? parseTimestamp(ts[1]) : undefined;
    const add = (site: GameLink['site'], id: string) => {
      const key = `${site}:${id}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(start === undefined ? { site, id } : { site, id, start });
    };
    for (const m of line.matchAll(LICHESS_RE)) if (!/^[a-z]+$/.test(m[1])) add('lichess', m[1]);
    for (const m of line.matchAll(CHESSCOM_RE)) add('chesscom', m[1]);
  }
  return out;
}

/** A game's id as a link would have it, from its URL (lichess.org/abcd1234/black → abcd1234). */
export function gameIdFromUrl(url: string): GameLink | undefined {
  const l = [...url.matchAll(LICHESS_RE)][0];
  if (l) return { site: 'lichess', id: l[1] };
  const c = [...url.matchAll(CHESSCOM_RE)][0];
  if (c) return { site: 'chesscom', id: c[1] };
  return undefined;
}

/** "Speedrun Episode 12", "Ep. 12", "#12", "Part 12", "(12)" at the end → 12. */
export function episodeNumber(title: string): number | undefined {
  const m =
    /\b(?:episode|ep\.?|part|pt\.?|chapter|vol\.?|volume)\s*#?\s*(\d{1,4})\b/i.exec(title) ??
    /#\s?(\d{1,4})\b/.exec(title) ??
    /\((\d{1,4})\)\s*$/.exec(title);
  return m ? Number(m[1]) : undefined;
}

/** A chapter that's one game of the video ("Game 3", "Game #3 vs …") → its number. */
export function gameChapterNumber(title: string): number | undefined {
  const m = /\bgame\s*#?\s*(\d{1,3})\b/i.exec(title);
  return m ? Number(m[1]) : undefined;
}

/**
 * What's kept of a description for matching: without links, hashtags-only lines and the usual
 * channel boilerplate (sponsors, social media, merch), at most `max` characters. YouTube's rules ask
 * clients to keep only limited amounts of what the API returns.
 */
export function trimDescription(description: string | undefined, max = 1000): string {
  const keep: string[] = [];
  for (const raw of (description ?? '').split(/\r?\n/)) {
    const line = raw.replace(URL_RE, ' ').replace(/\s+/g, ' ').trim();
    if (!line || /^(#\S+\s*)+$/.test(line)) continue;
    // Timestamped lines are kept as chapters (parseChapters).
    if (line.match(TS)) continue;
    if (/\b(patreon|discord|twitter|instagram|tiktok|facebook|merch|sponsor|promo code|use code|affiliate|subscribe|membership|twitch\.tv)\b/i.test(line)) continue;
    keep.push(line);
  }
  const text = keep.join('\n');
  return text.length > max ? text.slice(0, max) : text;
}

/** A channel as you'd type or paste it: a handle, a channel id, or its address. */
export type ChannelRef = { handle: string } | { id: string };

/** "@danielnaroditskyGM", "danielnaroditskyGM", "youtube.com/@danielnaroditskyGM/videos", "UC…", "youtube.com/channel/UC…". */
export function parseChannelRef(s: string): ChannelRef | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const id = /(?:^|\/channel\/)(UC[\w-]{22})(?:[/?#]|$)/.exec(t);
  if (id) return { id: id[1] };
  const handle = /(?:^|youtube\.com\/)@([\w.-]{3,30})(?:[/?#]|$)/i.exec(t) ?? /^([\w.-]{3,30})$/.exec(t);
  return handle ? { handle: `@${handle[1]}` } : undefined;
}

/** A playlist's id from its address or the id itself ("PL…", "UU…", "OL…"). */
export function parsePlaylistRef(s: string): string | undefined {
  const t = s.trim();
  const fromUrl = /[?&]list=([\w-]{12,64})/.exec(t);
  if (fromUrl) return fromUrl[1];
  return /^(?:PL|UU|OL|FL|LL)[\w-]{10,62}$/.test(t) ? t : undefined;
}
