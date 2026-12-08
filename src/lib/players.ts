/**
 * Scouting other players (Builder → Players): the games we know of a player, each seen from *their*
 * side (`userColor` = the player's color). Pure: no DOM, no database.
 */
import { hashString, readPgnGames, sameName } from './otb';
import { opposite } from './chess';
import type { Player, StoredGame } from './types';
import type { TimeClass } from './importers/common';

const YEAR = 365 * 86_400_000;

export type Site = 'lichess' | 'chesscom';
export const SITES: readonly Site[] = ['lichess', 'chesscom'];
export const siteName = (s: Site) => (s === 'lichess' ? 'Lichess' : 'Chess.com');

/** One of a player's online accounts. */
export interface Account {
  site: Site;
  username: string;
  /** Lowercase, as their downloaded games have it (StoredGame.account). */
  account: string;
  /** Where what's been downloaded of it is kept (Player.covered). */
  key: string;
  /** One of their other accounts (a speedrun account and the like), not the main one. */
  alt: boolean;
}

const accountKey = (site: Site, username: string) => `${site}:${username.toLowerCase()}`;

/** A player's online accounts: the main ones, then their other accounts (each once). */
export function accountsOf(p: Pick<Player, 'lichess' | 'chesscom' | 'alts'>): Account[] {
  const out: Account[] = [];
  const seen = new Set<string>();
  const add = (site: Site, username: string | undefined, alt: boolean) => {
    const u = username?.trim();
    if (!u) return;
    const key = accountKey(site, u);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ site, username: u, account: u.toLowerCase(), key, alt });
  };
  for (const s of SITES) add(s, p[s], false);
  for (const s of SITES) for (const u of p.alts?.[s] ?? []) add(s, u, true);
  return out;
}

/**
 * After a player's accounts change: the downloaded games that are no longer theirs (by site, the
 * accounts whose games go), and what's been downloaded of each account still theirs.
 */
export function accountChanges(
  before: Pick<Player, 'lichess' | 'chesscom' | 'alts'>,
  after: Pick<Player, 'lichess' | 'chesscom' | 'alts'>,
  covered: Player['covered'],
): { gone: { site: Site; accounts: string[] }[]; covered: Player['covered'] } {
  const now = accountsOf(after);
  const keep = new Set(now.map((a) => a.key));
  const gone = SITES.map((site) => ({
    site,
    accounts: accountsOf(before)
      .filter((a) => a.site === site && !keep.has(a.key))
      .map((a) => a.account),
  })).filter((g) => g.accounts.length);
  const next: NonNullable<Player['covered']> = {};
  for (const [k, c] of Object.entries(covered ?? {})) {
    if (!c) continue;
    // The main accounts' old keys: still theirs while the main account is the same.
    const site = SITES.find((s) => s === k);
    if (site ? (before[site] ?? '').toLowerCase() === (after[site] ?? '').toLowerCase() && !!after[site] : keep.has(k)) next[k] = c;
  }
  return { gone, covered: Object.keys(next).length ? next : undefined };
}

/** "speedrunner, oldaccount" ⇄ ['speedrunner', 'oldaccount'] (commas or spaces between). */
export const parseAccounts = (s: string) => [...new Set(s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];

/** The date a year back (YYYY-MM-DD), where a new player's downloads start. */
export function defaultPlayerSince(now = Date.now()): string {
  return new Date(now - YEAR).toISOString().slice(0, 10);
}

/**
 * Which of a player's online games are wanted: played since `since` (epoch ms, 0 = all of them) in
 * `timeClasses` — the player's own choice, else a year back in the time controls you import.
 */
export function onlineWindow(
  player: Pick<Player, 'since' | 'timeClasses'>,
  yourTimeClasses: TimeClass[],
  now = Date.now(),
): { since: number; timeClasses: TimeClass[] } {
  const since = player.since === '' ? 0 : player.since ? new Date(`${player.since}T00:00:00Z`).getTime() || 0 : now - YEAR;
  return { since, timeClasses: player.timeClasses?.length ? player.timeClasses : yourTimeClasses };
}

/** Whether a downloaded online game falls in the window (narrowing it hides games at once). */
export function inWindow(g: Pick<StoredGame, 'playedAt' | 'timeClass'>, w: { since: number; timeClasses: TimeClass[] }): boolean {
  return g.playedAt >= w.since && w.timeClasses.includes(g.timeClass as TimeClass);
}

/** Your over-the-board games against this player, turned around so they're the "user". */
export function otbGamesVs(player: Player, myGames: readonly StoredGame[]): StoredGame[] {
  return myGames
    .filter((g) => g.source === 'otb' && sameName(g.userColor === 'white' ? g.black : g.white, player.name))
    .map((g) => ({ ...g, userColor: opposite(g.userColor), userScore: g.userScore === undefined ? undefined : 1 - g.userScore }));
}

/** Games pasted as PGN for this player — those where the player's name is White or Black. */
export function pgnGamesOf(player: Player): { games: StoredGame[]; skipped: number } {
  if (!player.pgn?.trim()) return { games: [], skipped: 0 };
  const { games } = readPgnGames(player.pgn);
  const out: StoredGame[] = [];
  for (const g of games) {
    const color = sameName(g.white, player.name) ? 'white' : sameName(g.black, player.name) ? 'black' : undefined;
    if (!color) continue;
    const score = g.result === '1/2-1/2' ? 0.5 : g.result === '*' ? undefined : (g.result === '1-0') === (color === 'white') ? 1 : 0;
    out.push({
      id: `pgn:${player.id}:${hashString(`${g.white}|${g.black}|${g.playedAt ?? ''}|${g.sans.join(' ')}`)}`,
      source: 'otb',
      account: 'pgn',
      url: '',
      white: g.white,
      black: g.black,
      whiteElo: g.whiteElo,
      blackElo: g.blackElo,
      userColor: color,
      result: g.result,
      userScore: score,
      timeClass: 'classical',
      rated: true,
      playedAt: g.playedAt ?? 0,
      sans: g.sans,
      event: g.event,
    });
  }
  return { games: out, skipped: games.length - out.length };
}
