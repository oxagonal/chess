/**
 * Speedrun accounts: saved as players (their games are downloaded and counted the same way), but shown in the Videos
 * pane instead of the Players tab. The accounts of the speedrun series older versions had were saved as ordinary
 * players: they're moved once, by themselves.
 */
import { db } from '../db/db';
import { keyOf, playSan, startPos } from '../lib/chess';
import { accountsOf } from '../lib/players';
import type { Player, PlayerGame } from '../lib/types';
import { playerGamesAt } from './playerIndex';
import { downloadPlayerGames, hasSources } from './players';

/** At most this many games are read for a position (the newest). */
export const MAX_GAMES = 30;
const DAY = 86_400_000;
const REFRESHED = 'chess-prep:speedrunsRefreshed:';

/** Shows a player's games in the Videos pane (`on`), or puts them back in Players. */
export async function setSpeedrun(id: string, on: boolean): Promise<void> {
  await db.players.update(id, { speedrun: on });
}

/** A speedrun series as older versions kept it, in the settings. */
interface OldSeries {
  name?: string;
  site?: string;
  account?: string;
}

/**
 * Whether a player was saved for a speedrun series: under the series' name, with its account (as "Add its games" did),
 * or, if the series is gone from the settings, named a speedrun with all its games asked for in every time control.
 * Never one you've moved yourself, either way.
 */
export function wasSeries(p: Player, series: readonly OldSeries[]): boolean {
  if (p.speedrun !== undefined || p.pgn || p.dbLinks?.length) return false;
  const accounts = accountsOf(p);
  if (accounts.length !== 1) return false;
  const [a] = accounts;
  const same = (x: string | undefined, y: string) => x?.trim().toLowerCase() === y.trim().toLowerCase();
  if (series.some((s) => s.site === a.site && same(s.account, a.account) && same(s.name || s.account, p.name))) return true;
  return /\b(speed|slow)[ -]?runs?\b/i.test(p.name) && p.since === '' && p.timeClasses?.length === 4;
}

/** At start-up, once this device is up to date: the old series' players go to the Videos pane. */
export async function moveOldSpeedruns(): Promise<void> {
  const row = await db.kv.get('settings');
  const kept = (row?.value as { youtubeSeries?: unknown } | undefined)?.youtubeSeries;
  const series = Array.isArray(kept) ? (kept as OldSeries[]) : [];
  for (const p of await db.players.toArray()) if (wasSeries(p, series)) await setSpeedrun(p.id, true);
}

/** Their new games, looked for once a day on each device (the first time, all of them). */
export function refreshSpeedruns(players: readonly Player[]) {
  for (const p of players) {
    if (!hasSources(p)) continue;
    try {
      const last = Number(localStorage.getItem(REFRESHED + p.id));
      if (Date.now() - last < DAY) continue;
      localStorage.setItem(REFRESHED + p.id, String(Date.now()));
    } catch {
      /* private mode: once per visit */
    }
    downloadPlayerGames(p.id);
  }
}

export interface SpeedrunGame {
  game: PlayerGame;
  series: string;
  /** Moves (plies) played when the game first reached the position, and the move it went on with. */
  ply: number;
  next?: string;
}

/** When `sans` first reach the position `key`, and the move played there. */
export function reaches(sans: readonly string[], key: string): { ply: number; next?: string } | undefined {
  let pos = startPos();
  if (keyOf(pos) === key) return { ply: 0, next: sans[0] };
  for (let i = 0; i < sans.length; i++) {
    const r = playSan(pos, sans[i]);
    if (!r) return undefined;
    if (r.key === key) return { ply: i + 1, next: sans[i + 1] };
    pos = r.pos;
  }
  return undefined;
}

/** The speedruns' games that reached the position: how many, and the newest of them. */
export async function speedrunGamesAt(players: readonly Player[], key: string): Promise<{ total: number; games: SpeedrunGame[] }> {
  const found = (await Promise.all(players.map((p) => playerGamesAt(p.id, key)))).flat();
  const newest = found.sort((a, b) => b.playedAt - a.playedAt).slice(0, MAX_GAMES);
  const names = new Map(players.map((p) => [p.id, p.name]));
  const rows = await db.playerGames.bulkGet(newest.map((g) => g.id));
  const games = rows.flatMap((game): SpeedrunGame[] => {
    const at = game && reaches(game.sans, key);
    return game && at ? [{ game, series: names.get(game.playerId) ?? '', ...at }] : [];
  });
  return { total: found.length, games };
}
