import { describe, expect, it } from 'vitest';
import { alignSeries, seriesGamesFrom, seriesOrder, type GameRow, type SeriesVideo } from '../lib/speedrunAlign';
import { episodeNumber } from '../lib/videoText';

/** A small seeded random number generator, so the synthetic series is the same every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const DAY = 86_400_000;
const T0 = Date.UTC(2025, 0, 6, 18);

interface Truth {
  rows: GameRow[];
  videos: SeriesVideo[];
  /** Game id → its video and where it starts in it (seconds). */
  where: Map<string, { video: string; at: number }>;
}

/**
 * A speedrun series: sittings of blitz games (each game 3–9 minutes, a pause of 20–120 s), most
 * sittings one video, some cut into two parts, a few games cut from the videos, the videos edited
 * down to 80–100% with an intro and an outro, released 1–40 days after (not in a rhythm).
 */
function series(seed: number, sittings = 30, opts: { site?: 'lichess' | 'chesscom'; split?: number; cut?: number } = {}): Truth {
  const r = rng(seed);
  const site = opts.site ?? 'lichess';
  const rows: GameRow[] = [];
  const videos: SeriesVideo[] = [];
  const where = new Map<string, { video: string; at: number }>();
  let day = T0;
  let lastRelease = T0;
  let n = 0;
  for (let s = 0; s < sittings; s++) {
    day += Math.floor(1 + r() * 4) * DAY;
    let t = day + Math.floor(r() * 3) * 3600_000;
    const games: { id: string; start: number; len: number; pause: number }[] = [];
    const count = 5 + Math.floor(r() * 8);
    for (let k = 0; k < count; k++) {
      const len = 180 + r() * 360;
      const pause = 20 + r() * 100;
      const id = `g${n++}`;
      games.push({ id, start: t, len, pause });
      rows.push({
        id,
        url: site === 'lichess' ? `https://lichess.org/${id.padEnd(8, 'X')}` : `https://www.chess.com/game/live/${1000000 + n}`,
        source: site,
        playedAt: site === 'lichess' ? t : t + len * 1000,
        timeClass: 'blitz',
        white: k % 2 ? `opp${n}` : 'runner',
        black: k % 2 ? 'runner' : `opp${n}`,
        userColor: k % 2 ? 'black' : 'white',
      });
      t += (len + pause) * 1000;
    }
    // One video, or two parts.
    const parts = r() < (opts.split ?? 0.2) ? [games.slice(0, Math.ceil(count / 2)), games.slice(Math.ceil(count / 2))] : [games];
    for (const part of parts) {
      const id = `v${videos.length}`;
      const ratio = 0.8 + r() * 0.2;
      const intro = 30 + r() * 90;
      let at = intro;
      let shown = 0;
      for (const g of part) {
        // A few games don't make it into the video.
        if (r() < (opts.cut ?? 0.03)) continue;
        where.set(g.id, { video: id, at });
        at += (g.len + g.pause) * ratio;
        shown += (g.len + g.pause) * ratio;
      }
      const end = part[part.length - 1].start + (part[part.length - 1].len + 60) * 1000;
      lastRelease = Math.max(lastRelease + (0.5 + r() * 4) * DAY, end + (1 + r() * 20) * DAY);
      videos.push({ id, title: `Speedrun Episode ${videos.length + 1}`, publishedAt: lastRelease, durationSec: Math.round(intro + shown + 20 + r() * 40) });
    }
  }
  return { rows, videos, where };
}

/** How the links compare with the truth. Games cut from the videos have no right answer and aren't counted. */
function score(t: Truth, links: ReturnType<typeof alignSeries>['links']) {
  let right = 0;
  let close = 0;
  let inSpread = 0;
  let wrong = 0;
  let sure = 0;
  let sureRight = 0;
  for (const l of links) {
    const truth = t.where.get(l.gameId);
    if (!truth) continue;
    const ok = truth.video === l.videoId;
    if (ok) right++;
    else wrong++;
    if (ok && Math.abs(truth.at - l.offset) <= 90) close++;
    if (ok && Math.abs(truth.at - l.offset) <= l.spread) inSpread++;
    if (l.confidence >= 0.95) {
      sure++;
      if (ok) sureRight++;
    }
  }
  return { right, close, inSpread, wrong, sure, sureRight, inVideos: t.where.size };
}

describe('speedrun series: lining up games with videos', () => {
  it('works out each game’s time in a recording from the next game’s start (Lichess) or the last one’s end (Chess.com)', () => {
    const rows: GameRow[] = [
      { id: 'a', url: 'https://lichess.org/abcd1234', source: 'lichess', playedAt: T0, timeClass: 'blitz', white: 'me', black: 'x', userColor: 'white' },
      { id: 'b', url: 'https://lichess.org/abcd1235', source: 'lichess', playedAt: T0 + 400_000, timeClass: 'blitz', white: 'y', black: 'me', userColor: 'black' },
      // Two hours later: a new sitting.
      { id: 'c', url: 'https://lichess.org/abcd1236', source: 'lichess', playedAt: T0 + 7_200_000, timeClass: 'blitz', white: 'me', black: 'z', userColor: 'white' },
    ];
    const g = seriesGamesFrom(rows);
    expect(g.map((x) => x.secs)).toEqual([400, 420, 420]);
    expect(g.map((x) => x.sessionStart)).toEqual([true, false, true]);
    expect(g[1].opponent).toBe('y');
    expect(g[0].link).toEqual({ site: 'lichess', id: 'abcd1234' });

    const cc = seriesGamesFrom(rows.map((r) => ({ ...r, source: 'chesscom', url: `https://www.chess.com/game/live/9${r.id.charCodeAt(0)}0000` })));
    // The first game of a sitting has no game before it: a usual blitz game's length.
    expect(cc.map((x) => x.secs)).toEqual([420, 400, 420]);
    expect(cc[0].start).toBe(T0 - 420_000);
    expect(cc[1].link).toEqual({ site: 'chesscom', id: '9980000' });
  });

  it('puts videos in episode order when most have a number', () => {
    const v = (id: string, title: string, publishedAt: number): SeriesVideo => ({ id, title, publishedAt, durationSec: 1000 });
    const order = seriesOrder([v('a', 'Speedrun Ep. 2', 3), v('b', 'Speedrun Ep. 1', 5), v('c', 'Speedrun Ep. 3', 1)], (x) => episodeNumber(x.title ?? ''));
    expect(order.map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });

  it('links nearly every game of a dedicated account to its video, and is right when it says it’s sure', () => {
    for (const seed of [1, 2, 3]) {
      const t = series(seed);
      const { links, blocks } = alignSeries(t.videos, seriesGamesFrom(t.rows), { dedicated: true });
      const s = score(t, links);
      expect(blocks.length).toBe(t.videos.length);
      // Nearly every game in a video is linked to the right one; most within a minute and a half of
      // where it starts, nearly all within the spread the link gives.
      expect(s.right / s.inVideos).toBeGreaterThan(0.95);
      expect(s.wrong).toBeLessThanOrEqual(3);
      expect(s.close / s.right).toBeGreaterThan(0.65);
      expect(s.inSpread / s.right).toBeGreaterThan(0.85);
      // Links at 95% or more are right.
      expect(s.sureRight / Math.max(1, s.sure)).toBeGreaterThan(0.98);
    }
  });

  it('does as well on Chess.com, which gives when games ended', () => {
    const t = series(7, 25, { site: 'chesscom' });
    const s = score(t, alignSeries(t.videos, seriesGamesFrom(t.rows), { dedicated: true }).links);
    expect(s.right / s.inVideos).toBeGreaterThan(0.9);
  });

  it('is less sure where a sitting is cut into two videos, and says so', () => {
    const t = series(11, 20, { split: 1 });
    const { links } = alignSeries(t.videos, seriesGamesFrom(t.rows), { dedicated: true });
    const s = score(t, links);
    expect(s.right / s.inVideos).toBeGreaterThan(0.75);
    // Wrong links are rarely sure.
    expect(s.sure - s.sureRight).toBeLessThanOrEqual(1);
    const atSplits = links.filter((l) => t.where.has(l.gameId) && l.confidence < 0.9).length;
    expect(atSplits).toBeGreaterThan(0);
  });

  it('trusts a game linked in the description, at its timestamp, and a chapter that names the opponent', () => {
    const t = series(5, 6, { split: 0, cut: 0 });
    const games = seriesGamesFrom(t.rows);
    // Video 2's description links its third game at 9:00; video 4 has a chapter naming an opponent.
    const third = [...t.where].filter(([, w]) => w.video === 'v2')[2][0];
    const g3 = games.find((g) => g.id === third)!;
    const fourth = [...t.where].filter(([, w]) => w.video === 'v4')[1][0];
    const g4 = games.find((g) => g.id === fourth)!;
    const videos = t.videos.map((v) =>
      v.id === 'v2' ? { ...v, gameLinks: [{ ...g3.link!, start: 540 }] } : v.id === 'v4' ? { ...v, chapters: [{ start: 0, title: 'Intro' }, { start: 777, title: `Game vs ${g4.opponent} (1850)` }] } : v,
    );
    const { links } = alignSeries(videos, games, { dedicated: true });
    const l3 = links.find((l) => l.gameId === third)!;
    expect(l3).toMatchObject({ videoId: 'v2', offset: 540, method: 'link', level: 'high' });
    const l4 = links.find((l) => l.gameId === fourth)!;
    expect(l4).toMatchObject({ videoId: 'v4', offset: 777, method: 'chapter' });

    // Not a dedicated account: only those two.
    const only = alignSeries(videos, games, { dedicated: false }).links;
    expect(only.map((l) => l.gameId).sort()).toEqual([third, fourth].sort());
  });

  it('doesn’t let a pin far from a video’s games drag every game in between into it (an 18-minute video with 50 games)', () => {
    const t = series(11, 12, { split: 0, cut: 0 });
    const games = seriesGamesFrom(t.rows);
    // Video 9's description links its own first game; one of its chapters names the opponent of a game
    // from the first sittings (another player with that name, months of games before).
    const own = [...t.where].filter(([, w]) => w.video === 'v9')[0][0];
    const gOwn = games.find((g) => g.id === own)!;
    const far = games[3];
    const videos = t.videos.map((v) => (v.id === 'v9' ? { ...v, gameLinks: [gOwn.link!], chapters: [{ start: 0, title: 'Intro' }, { start: 400, title: `Game vs ${far.opponent}` }] } : v));
    const { links } = alignSeries(videos, games, { dedicated: true });
    const inV9 = links.filter((l) => l.videoId === 'v9');
    const truth = [...t.where].filter(([, w]) => w.video === 'v9').length;
    expect(inV9.length).toBeLessThanOrEqual(truth + 2);
    expect(links.find((l) => l.gameId === far.id)?.videoId).not.toBe('v9');
    expect(links.find((l) => l.gameId === own)).toMatchObject({ videoId: 'v9', method: 'link' });
    // No game is placed past the end of its video.
    const length = new Map(videos.map((v) => [v.id, v.durationSec]));
    for (const l of links) expect(l.offset).toBeLessThanOrEqual(length.get(l.videoId)!);
  });

  it('uses "Game 1, Game 2…" chapters for where each game starts', () => {
    const t = series(9, 4, { split: 0, cut: 0 });
    const inV1 = [...t.where].filter(([, w]) => w.video === 'v1');
    const videos = t.videos.map((v) => (v.id === 'v1' ? { ...v, chapters: inV1.map(([, w], k) => ({ start: Math.round(w.at), title: `Game ${k + 1}` })) } : v));
    const { links } = alignSeries(videos, seriesGamesFrom(t.rows), { dedicated: true });
    for (const [id, w] of inV1) {
      const l = links.find((x) => x.gameId === id)!;
      expect(l.videoId).toBe('v1');
      expect(Math.abs(l.offset - w.at)).toBeLessThanOrEqual(1);
    }
  });

  it('places games in a live stream’s recording by the time they were played', () => {
    const t = series(13, 3, { split: 0, cut: 0 });
    const games = seriesGamesFrom(t.rows);
    const first = games.find((g) => t.where.get(g.id)?.video === 'v1')!;
    const startStream = first.start - 300_000;
    const videos = t.videos.map((v) => (v.id === 'v1' ? { ...v, live: { start: startStream, end: startStream + v.durationSec * 1000 + 3_600_000 }, durationSec: v.durationSec + 3600 } : v));
    const l = alignSeries(videos, games, { dedicated: true }).links.find((x) => x.gameId === first.id)!;
    expect(l).toMatchObject({ videoId: 'v1', method: 'live' });
    expect(l.offset).toBe(300);
  });

  it('leaves games played after the last video unlinked, and handles a thousand games quickly', () => {
    const t = series(21, 100);
    const games = seriesGamesFrom(t.rows);
    const late = { ...games[games.length - 1], id: 'late', start: games[games.length - 1].start + 400 * DAY };
    const begun = performance.now();
    const { links } = alignSeries(t.videos, [...games, late], { dedicated: true });
    expect(performance.now() - begun).toBeLessThan(5000);
    expect(links.find((l) => l.gameId === 'late')).toBeUndefined();
    expect(games.length).toBeGreaterThan(800);
  });
});
