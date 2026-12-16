/**
 * The Naroditsky Speedrun Opening Index (https://ookinizay.github.io/openings.html), a fan's table of
 * the openings in Danya's speedrun series (Sensei, Back to 3000, Masterclass, Top Gun, Beginner to
 * Master), recorded by hand while watching (its maker says there are some errors): each game's
 * series, episode, game number, Danya's color, the opening and where the game starts in the video.
 * Read here as chapters of the videos, so the video finder matches the openings by name like any
 * chapter, and each links to the game's time in the video. Nothing of it is kept in this repository:
 * the app reads the table from that site (it allows it).
 */
import type { VideoDoc } from './videoMatch';
import type { Color } from './chess';

export const SPEEDRUN_INDEX_PAGE = 'https://ookinizay.github.io/openings.html';
export const SPEEDRUN_INDEX_CSV = 'https://ookinizay.github.io/danya.csv';

export interface IndexGame {
  series: string;
  episode: number;
  game: number;
  /** Danya's color. */
  color?: Color;
  opening: string;
  videoId: string;
  /** Where the game starts in the video (seconds). */
  start: number;
  /** Danya's rating at the episode's start, when given. */
  rating?: number;
}

/** CSV rows (quoted fields with commas and "" inside, CRLF or LF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** "watch?v=ID&…", "youtu.be/ID" → ID. */
export function youtubeId(url: string): string | undefined {
  return url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/)?.[1];
}

/** "14.20" (minutes.seconds, as the table writes it) or "1:02:03" → seconds. */
export function startSeconds(s: string): number {
  const t = s.trim();
  if (t.includes(':')) return t.split(':').reduce((a, x) => a * 60 + (Number(x) || 0), 0);
  const [m, sec] = t.split('.');
  return (Number(m) || 0) * 60 + (Number((sec ?? '0').padEnd(2, '0').slice(0, 2)) || 0);
}

/**
 * The table's games. Only an episode's first game has the video's link; the others are in the same
 * video (the last link given for that series and episode).
 */
export function parseSpeedrunIndex(csv: string): IndexGame[] {
  const [head, ...rows] = parseCsv(csv);
  if (!head) return [];
  const col = (name: string) => head.findIndex((h) => h.trim().toLowerCase() === name);
  const c = { series: col('series'), episode: col('series_no'), game: col('game_no'), color: col('color'), opening: col('opening'), link: col('link'), start: col('start'), rating: col('rating') };
  if (c.series < 0 || c.opening < 0 || c.link < 0) return [];
  const lastVideo = new Map<string, string>();
  const out: IndexGame[] = [];
  for (const r of rows) {
    const series = (r[c.series] ?? '').trim();
    const episode = Number(r[c.episode]) || 0;
    const k = `${series}|${episode}`;
    const id = youtubeId(r[c.link] ?? '');
    if (id) lastVideo.set(k, id);
    const videoId = id ?? lastVideo.get(k);
    const opening = (r[c.opening] ?? '').replace(/\s+/g, ' ').trim();
    if (!videoId || !opening) continue;
    const color = (r[c.color] ?? '').trim().toUpperCase();
    out.push({
      series,
      episode,
      game: Number(r[c.game]) || 0,
      color: color === 'W' ? 'white' : color === 'B' ? 'black' : undefined,
      opening,
      videoId,
      start: startSeconds(r[c.start] ?? '0'),
      rating: Number(r[c.rating]) || undefined,
    });
  }
  return out;
}

/**
 * One video document per video, each game a chapter named by its opening, for the video finder's
 * matching. A video already in the index (its channel added in Settings) keeps its title, date, length
 * and thumbnail.
 */
export function indexDocs(games: readonly IndexGame[], known: ReadonlyMap<string, Omit<VideoDoc, 'chapters'>>): VideoDoc[] {
  const byVideo = new Map<string, IndexGame[]>();
  for (const g of games) byVideo.set(g.videoId, [...(byVideo.get(g.videoId) ?? []), g]);
  return [...byVideo].map(([id, list]) => {
    const first = list[0];
    const k = known.get(id);
    return {
      id,
      channelId: k?.channelId ?? '',
      channelTitle: k?.channelTitle ?? 'Daniel Naroditsky',
      title: k?.title ?? `${first.series} speedrun, episode ${first.episode}`,
      // Not the description or tags: only the games' openings say what's in it.
      description: '',
      publishedAt: k?.publishedAt ?? 0,
      durationSec: k?.durationSec ?? 0,
      thumb: k?.thumb,
      chapters: [...list].sort((a, b) => a.start - b.start).map((g) => ({ start: g.start, title: g.opening })),
    };
  });
}
