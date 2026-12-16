/**
 * Speedrun series: the games of the account a series is played on (downloaded like any scouted
 * player's, under Builder → Players, into `playerGames`, on each device) lined up with the series'
 * videos in the index (lib/speedrunAlign), and the games that reach the position on the board, each
 * with the video it's in and where. Worked out on the device when needed, kept in memory only.
 */
import { db } from '../db/db';
import type { SpeedrunSeries } from '../db/settings';
import { playSan, startPos } from '../lib/chess';
import { accountsOf } from '../lib/players';
import { alignSeries, seriesGamesFrom, seriesOrder, type GameVideoLink } from '../lib/speedrunAlign';
import type { Player, PlayerGame } from '../lib/types';
import { words } from '../lib/videoMatch';
import { episodeNumber, parseChannelRef, parsePlaylistRef } from '../lib/videoText';
import { downloadPlayerGames, savePlayer } from './players';
import { indexVersion, videoDb, type VideoRow } from './youtube';

/** A game of the series that reaches the position, and where to watch it. */
export interface SpeedrunHit {
  series: SpeedrunSeries;
  video: VideoRow;
  link: GameVideoLink;
  game: Pick<PlayerGame, 'id' | 'url' | 'white' | 'black' | 'whiteElo' | 'blackElo' | 'result' | 'playedAt' | 'userColor'>;
  /** How many moves in (plies) the game reached the position. */
  ply: number;
}

export interface SeriesStatus {
  /** The scouted player with the series' account. */
  player?: Player;
  games: number;
  videos: number;
  /** Games linked to a video. */
  linked: number;
}

/** How far into a game a position is looked for (plies): openings and early middlegames. */
const PLIES = 40;
/** The largest alignment worked out at once (videos × games); beyond it, the newest videos. */
const MAX_CELLS = 4_000_000;

/** The scouted player who has the series' account (as their main account or one of their others). */
export async function seriesPlayer(s: Pick<SpeedrunSeries, 'site' | 'account'>): Promise<Player | undefined> {
  const acct = s.account.trim().toLowerCase();
  if (!acct) return undefined;
  for (const p of await db.players.toArray()) if (accountsOf(p).some((a) => a.site === s.site && a.account === acct)) return p;
  return undefined;
}

/**
 * The account as a scouted player of its own (all its games, every speed but daily), downloading
 * now and kept up to date like any other player's.
 */
export async function addSeriesPlayer(s: SpeedrunSeries): Promise<Player> {
  const p = await savePlayer({
    name: s.name || s.account,
    ...(s.site === 'lichess' ? { lichess: s.account.trim() } : { chesscom: s.account.trim() }),
    since: '',
    timeClasses: ['bullet', 'blitz', 'rapid', 'classical'],
  });
  downloadPlayerGames(p.id, { again: true });
  return p;
}

/** The series' videos in the index: its playlist's, or the channel's with every word of `match` in the title. */
export async function seriesVideos(s: SpeedrunSeries): Promise<VideoRow[]> {
  const pl = parsePlaylistRef(s.match);
  if (pl) {
    const row = await videoDb.playlists.get(pl);
    return row ? ((await videoDb.videos.bulkGet(row.videoIds)).filter(Boolean) as VideoRow[]) : [];
  }
  const ref = parseChannelRef(s.channel);
  const channels = await videoDb.channels.toArray();
  const c = channels.find(
    (x) => x.ref === s.channel || (ref && ('id' in ref ? x.id === ref.id : x.handle?.toLowerCase() === ref.handle.toLowerCase())),
  );
  if (!c) return [];
  const want = words(s.match);
  if (!want.length) return [];
  return (await videoDb.videos.where('channelId').equals(c.id).toArray()).filter((v) => {
    const t = words(v.title);
    return want.every((w) => t.includes(w));
  });
}

interface Worked {
  key: string;
  links: GameVideoLink[];
  videos: Map<string, VideoRow>;
  games: Map<string, PlayerGame>;
  /** Position → the linked games reaching it, and when. */
  positions: Map<string, { gameId: string; ply: number }[]>;
}

const worked = new Map<string, Promise<Worked | undefined>>();
const workedKey = new Map<string, string>();

async function gamesOf(s: SpeedrunSeries, player: Player): Promise<PlayerGame[]> {
  const acct = s.account.trim().toLowerCase();
  return db.playerGames
    .where('[playerId+source]')
    .equals([player.id, s.site])
    .filter((g) => g.account === acct)
    .toArray();
}

/** The series lined up (once per change of its videos, its games or its settings). */
async function work(s: SpeedrunSeries): Promise<Worked | undefined> {
  const player = await seriesPlayer(s);
  if (!player) return undefined;
  const count = await db.playerGames.where('[playerId+source]').equals([player.id, s.site]).count();
  const key = `${JSON.stringify(s)}|${await indexVersion()}|${player.id}|${count}`;
  if (workedKey.get(s.id) === key && worked.has(s.id)) return worked.get(s.id);
  workedKey.set(s.id, key);
  const p = (async (): Promise<Worked> => {
    let rows = await gamesOf(s, player);
    let vids = seriesOrder(await seriesVideos(s), (v) => episodeNumber(v.title));
    // Only games that can be in one of the videos, and not more than can be worked out at once.
    const latest = Math.max(0, ...vids.map((v) => v.live?.end ?? v.publishedAt));
    rows = rows.filter((g) => g.playedAt <= latest + 86_400_000);
    while (vids.length > 1 && (vids.length + 1) * (rows.length + 1) > MAX_CELLS) {
      vids = vids.slice(1);
      const from = Math.min(...vids.map((v) => v.live?.start ?? v.publishedAt)) - 540 * 86_400_000;
      rows = rows.filter((g) => g.playedAt >= from);
    }
    const { links } = alignSeries(vids, seriesGamesFrom(rows), { dedicated: s.dedicated });
    const games = new Map(rows.map((g) => [g.id, g]));
    const positions = new Map<string, { gameId: string; ply: number }[]>();
    let done = 0;
    for (const l of links) {
      const g = games.get(l.gameId);
      if (!g) continue;
      let pos = startPos();
      const seen = new Set<string>();
      for (let ply = 0; ply < Math.min(PLIES, g.sans.length); ply++) {
        const next = playSan(pos, g.sans[ply]);
        if (!next) break;
        pos = next.pos;
        if (seen.has(next.key)) continue;
        seen.add(next.key);
        const list = positions.get(next.key);
        const entry = { gameId: g.id, ply: ply + 1 };
        if (list) list.push(entry);
        else positions.set(next.key, [entry]);
      }
      // Let the page breathe.
      if (++done % 100 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    return { key, links, videos: new Map(vids.map((v) => [v.id, v])), games, positions };
  })();
  worked.set(s.id, p);
  return p;
}

/** The series' games that reach the position, each with its video: the surest first. */
export async function speedrunHits(fenKey: string, series: readonly SpeedrunSeries[], limit = 12): Promise<SpeedrunHit[]> {
  const out: SpeedrunHit[] = [];
  for (const s of series) {
    const w = await work(s);
    if (!w) continue;
    const byGame = new Map(w.links.map((l) => [l.gameId, l]));
    for (const { gameId, ply } of w.positions.get(fenKey) ?? []) {
      const link = byGame.get(gameId);
      const game = w.games.get(gameId);
      const video = link && w.videos.get(link.videoId);
      if (!link || !game || !video) continue;
      out.push({ series: s, video, link, game, ply });
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  out.sort((a, b) => rank[a.link.level] - rank[b.link.level] || b.link.confidence - a.link.confidence || b.video.publishedAt - a.video.publishedAt);
  return out.slice(0, limit);
}

/** What Settings says about a series: its player, games, videos and links. */
export async function seriesStatus(s: SpeedrunSeries): Promise<SeriesStatus> {
  const player = await seriesPlayer(s);
  const videos = (await seriesVideos(s)).length;
  if (!player) return { videos, games: 0, linked: 0 };
  const games = (await gamesOf(s, player)).length;
  const w = await work(s);
  return { player, games, videos, linked: w?.links.length ?? 0 };
}
