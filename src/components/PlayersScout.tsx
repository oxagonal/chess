import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { deletePlayer, downloadPlayerGames, getDownloads, hasSources, isDownloading, onDownloads, savePlayer, stopDownloads, type PlayerProgress } from '../services/players';
import { setSpeedrun } from '../services/speedrunPlayers';
import { accountsOf, defaultPlayerSince, inWindow, onlineWindow, otbGamesVs, parseAccounts, pgnGamesOf, siteName, type Account } from '../lib/players';
import { useSettings } from '../db/settings';
import { TIME_CLASSES, type TimeClass } from '../lib/importers/common';
import { readPgnGames, sameName, similarNames } from '../lib/otb';
import { href } from '../router';
import type { Color } from '../lib/chess';
import type { DbLink, Player, StoredGame } from '../lib/types';
import type { NameEntry } from '../lib/gamesdb';
import { searchPlayers } from '../services/gamesdb';
import { MoreMenu, fmtDate, timeAgo } from './ui';
import { scoutGamesStore, type HeldGames } from '../services/scoutGames';
import { playerIndexStore, type PlayerIndexState } from '../services/playerIndex';
import { buildPart, countParts, type GameFilter, type Part } from '../lib/positionIndex';
import { friendlyError } from '../lib/friendlyError';

const STORE_KEY = 'chess-prep:scoutPlayer';

/** The player picked in the Players tab, remembered on this device. */
export function useScoutPlayerId(): [string | undefined, (id: string | undefined) => void] {
  const [id, setId] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem(STORE_KEY) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const set = useCallback((next: string | undefined) => {
    setId(next);
    try {
      if (next) localStorage.setItem(STORE_KEY, next);
      else localStorage.removeItem(STORE_KEY);
    } catch {
      /* private mode: just not remembered */
    }
  }, []);
  return [id, set];
}

/** What the player bar shows of a scouted player. */
export interface ScoutSummary {
  player: Player;
  /**
   * online = downloaded from Lichess / Chess.com (alt: of those, from their other accounts), db = from
   * the over-the-board database, otb = yours vs them, pgn = pasted. Not yet while their downloaded
   * games are first counted into their position index.
   */
  counts?: { online: number; alt: number; db: number; otb: number; pgn: number; lichess: number; chesscom: number };
  newest?: number;
  /** With other accounts: which games are from them (counted apart in the explorer), and a key naming them. */
  alts?: { key: string; isAlt: (g: StoredGame) => boolean };
}

export interface ScoutGames extends ScoutSummary {
  /** Every known game, `userColor` = the player's color. */
  games: StoredGame[];
}

/** Which of a player's games are from their other accounts. */
export function altsOf(player: Player): ScoutGames['alts'] {
  const keys = accountsOf(player)
    .filter((a) => a.alt)
    .map((a) => a.key);
  if (!keys.length) return undefined;
  const set = new Set(keys);
  return { key: keys.join(','), isAlt: (g) => g.source !== 'otb' && set.has(`${g.source}:${g.account}`) };
}

/** `${site}:${account}` of a player's other accounts (whose games are counted apart). */
export const altKeysOf = (player: Player): string[] =>
  accountsOf(player)
    .filter((a) => a.alt)
    .map((a) => a.key);


export interface ScoutIndex {
  /** For the player bar (null: no such player; undefined: not ready yet). */
  summary: ScoutSummary | undefined | null;
  /** Their downloaded games' position index (services/playerIndex). */
  index: PlayerIndexState;
  /** Their online games' period and time controls. */
  win?: { since: number; timeClasses: TimeClass[] };
  /** Their games that aren't downloaded, counted here (few). */
  extra?: Part;
}

/**
 * A scouted player for the explorer: what the bar shows and their games' position index, which
 * answers a position without reading their games (a player can have 150,000).
 */
export function useScoutIndex(playerId: string | undefined): ScoutIndex {
  const found = useLiveQuery(async () => ({ id: playerId, player: playerId ? ((await db.players.get(playerId)) ?? null) : null }), [playerId]);
  const store = useMemo(() => playerIndexStore(playerId), [playerId]);
  const index = useSyncExternalStore(store.subscribe, store.get);
  const myOtb = useLiveQuery(() => db.games.where('source').equals('otb').toArray(), []);
  const { importTimeClasses, loaded } = useSettings();
  const player = found && found.id === playerId ? found.player : undefined;
  const extra = useMemo(() => {
    if (!player || !myOtb) return undefined;
    const otb = otbGamesVs(player, myOtb);
    const pgn = pgnGamesOf(player).games;
    // (Each once, as the explorer counted them before.)
    const seen = new Set<string>();
    const games = [...otb, ...pgn].filter((g) => !seen.has(g.id) && !!seen.add(g.id));
    return { part: buildPart(games), otb: otb.length, pgn: pgn.length };
  }, [player, myOtb]);
  // Online games in the period and time controls chosen for the player (narrowing it hides the rest).
  const win = useMemo(() => (player && loaded ? onlineWindow(player, importTimeClasses) : undefined), [player, importTimeClasses, loaded]);
  const summary = useMemo((): ScoutSummary | undefined | null => {
    if (player === null) return null;
    if (!player || !extra || !win) return undefined;
    const alts = altsOf(player);
    if (!index.ready) return { player, alts };
    const c = countParts(index.ready.metas, { since: win.since, timeClasses: win.timeClasses, alts: altKeysOf(player) });
    return { player, counts: { online: c.online, alt: alts ? c.alt : 0, db: c.db, otb: extra.otb, pgn: extra.pgn, lichess: c.bySite.lichess ?? 0, chesscom: c.bySite.chesscom ?? 0 }, newest: c.newest || undefined, alts };
  }, [player, extra, win, index.ready]);
  return { summary, index, win, extra: extra?.part };
}

/** Which of a scouted player's games the explorer counts: their color, and which games. */
export function scoutFilter(player: Player, win: { since: number; timeClasses: readonly string[] }, as: Color, source: ScoutSource): GameFilter {
  const site = source === 'lichess' || source === 'chesscom';
  return {
    color: as,
    online: source !== 'otb',
    db: source === 'all' || source === 'otb',
    since: win.since,
    timeClasses: win.timeClasses,
    alts: altKeysOf(player),
    ...(site ? { sites: [source] } : {}),
  };
}

/** All games we know of a player: downloaded, your over-the-board games against them, pasted PGN. */
export function usePlayerGames(playerId: string | undefined): ScoutGames | undefined | null {
  // Each answer says which player it's for: when `playerId` changes (the Players tab shown again after
  // another), a live query goes on returning its last answer until the new one is in.
  const found = useLiveQuery(async () => ({ id: playerId, player: playerId ? ((await db.players.get(playerId)) ?? null) : null }), [playerId]);
  // Their downloaded games: held once for every explorer and page (see scoutGames), not read again
  // whenever a download saves more.
  const cached = useHeldGames(playerId).games as StoredGame[] | undefined;
  const myOtb = useLiveQuery(() => db.games.where('source').equals('otb').toArray(), []);
  const { importTimeClasses, loaded } = useSettings();
  const player = found && found.id === playerId ? found.player : undefined;
  return useMemo(() => {
    if (player === null) return null;
    if (!player || !cached || !myOtb || !loaded) return undefined;
    // Online games in the period and time controls chosen for the player (narrowing it hides the rest).
    const win = onlineWindow(player, importTimeClasses);
    const online = cached.filter((g) => g.source !== 'otb' && inWindow(g, win));
    const fromDb = cached.filter((g) => g.source === 'otb');
    const otb = otbGamesVs(player, myOtb);
    const pgn = pgnGamesOf(player).games;
    const newest = online.reduce((m, g) => Math.max(m, g.playedAt), 0) || undefined;
    const alts = altsOf(player);
    return {
      player,
      games: [...online, ...fromDb, ...otb, ...pgn],
      counts: {
        online: online.length,
        alt: alts ? online.filter(alts.isAlt).length : 0,
        db: fromDb.length,
        otb: otb.length,
        pgn: pgn.length,
        lichess: online.filter((g) => g.source === 'lichess').length,
        chesscom: online.filter((g) => g.source === 'chesscom').length,
      },
      newest,
      alts,
    };
  }, [player, cached, myOtb, importTimeClasses, loaded]);
}

/** A player's downloaded games as held in memory, and how far reading them has got. */
export function useHeldGames(playerId: string | undefined): HeldGames {
  const store = useMemo(() => scoutGamesStore(playerId), [playerId]);
  return useSyncExternalStore(store.subscribe, store.get);
}

/**
 * Which of a player's games to show: everything, their online games (or one site's: Lichess, Chess.com), or
 * over-the-board ones (yours vs them + PGN).
 */
export type ScoutSource = 'all' | 'online' | 'lichess' | 'chesscom' | 'otb';
export const SCOUT_SOURCES: readonly ScoutSource[] = ['all', 'online', 'lichess', 'chesscom', 'otb'];

export function filterBySource(games: StoredGame[], source: ScoutSource): StoredGame[] {
  if (source === 'all') return games;
  if (source === 'lichess' || source === 'chesscom') return games.filter((g) => g.source === source);
  return games.filter((g) => (source === 'otb') === (g.source === 'otb'));
}

interface BarProps {
  playerId: string | undefined;
  onSelect: (id: string | undefined) => void;
  /** The color the player has in the games shown. */
  as: Color;
  onAs: (c: Color) => void;
  source: ScoutSource;
  onSource: (s: ScoutSource) => void;
  scout: ScoutSummary | undefined | null;
}

/** Controls above the Players tab: pick, add, edit and update players. */
export function PlayersBar({ playerId, onSelect, as, onAs, source, onSource, scout }: BarProps) {
  const players = useLiveQuery(() => db.players.orderBy('name').filter((p) => !p.speedrun).toArray(), []);
  const [editing, setEditing] = useState<Player | 'new' | null>(null);
  // Downloads run in the background: leaving the panel doesn't stop them.
  const downloads = useSyncExternalStore(onDownloads, getDownloads);
  // Where their games come from (accounts, the games database, PGN): shown when asked.
  const [detail, setDetail] = useState(false);

  // Pick the first player when none (or a deleted one) is selected.
  useEffect(() => {
    if (!players) return;
    if (!players.length) {
      if (playerId) onSelect(undefined);
    } else if (!playerId || !players.some((p) => p.id === playerId)) onSelect(players[0].id);
  }, [players, playerId, onSelect]);

  // Fetch new games once per visit for the selected player.
  useEffect(() => {
    const p = scout?.player;
    if (p && hasSources(p)) downloadPlayerGames(p.id);
  }, [scout?.player]);

  if (!players) return null;
  if (editing) {
    return (
      <PlayerEditor
        player={editing === 'new' ? undefined : editing}
        onDone={(saved) => {
          setEditing(null);
          if (saved) {
            onSelect(saved.id);
            // Download what the player's (new) period and time controls ask for.
            if (hasSources(saved)) downloadPlayerGames(saved.id, { again: true });
          }
        }}
      />
    );
  }
  if (!players.length) {
    return (
      <div className="scout-intro col" style={{ gap: 8 }}>
        <div className="muted small">
          Prepare for an opponent: add them with their Lichess or Chess.com username to see what they play in this position. For
          over-the-board opponents a name is enough — your games against them and any PGN you paste are used.
        </div>
        <div>
          <button className="primary small" onClick={() => setEditing('new')}>
            + Add a player
          </button>
        </div>
      </div>
    );
  }
  const p = scout?.player;
  const c = scout?.counts;
  const cur = p && downloads.current?.playerId === p.id ? downloads.current : undefined;
  const busy = !!p && isDownloading(downloads, p.id);
  const errors = cur && !cur.running ? cur.errors : [];
  const otbCount = c ? c.db + c.otb + c.pgn : 0;
  const total = c ? c.online + otbCount : 0;
  const all = p ? accountsOf(p) : [];
  const accounts = all.filter((a) => !a.alt).map(accountLabel).join(', ');
  const alts = all.filter((a) => a.alt);
  return (
    <div className="col scout-bar" style={{ gap: 6 }}>
      {/* One row: who, their color, which games, the details (ⓘ) and the actions (⋯). */}
      <div className="scout-row">
        <select className="scout-pick" value={playerId ?? ''} onChange={(e) => onSelect(e.target.value)} aria-label="Player">
          {players.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <div className="segmented scout-as" role="group" aria-label="Their color in the games shown">
          {(['white', 'black'] as Color[]).map((col) => (
            <button key={col} className={`small ${as === col ? 'active' : ''}`} onClick={() => onAs(col)} title={`Their games as ${col === 'white' ? 'White' : 'Black'}`} aria-pressed={as === col}>
              <span className={`scout-as-dot ${col}`} aria-hidden />
              <span className="scout-as-long">as {col === 'white' ? 'White' : 'Black'}</span>
            </button>
          ))}
        </div>
        {c && total > 0 && (
          <select className="scout-source" value={source} onChange={(e) => onSource(e.target.value as ScoutSource)} aria-label="Which games">
            <option value="all">All {total}</option>
            <option value="online" disabled={!c.online}>
              Online {c.online}
            </option>
            {/* (One site's games, where they play on both.) */}
            {c.lichess > 0 && c.chesscom > 0 && (
              <>
                <option value="lichess">Lichess {c.lichess}</option>
                <option value="chesscom">Chess.com {c.chesscom}</option>
              </>
            )}
            <option value="otb" disabled={!otbCount}>
              Over the board {otbCount}
            </option>
          </select>
        )}
        <button className={`small ghost scout-info ${detail ? 'is-open' : ''}`} onClick={() => setDetail(!detail)} title="Where their games come from" aria-expanded={detail}>
          ⓘ
        </button>
        <MoreMenu label="Player actions">
          <button onClick={() => setEditing('new')}>Add a player…</button>
          {p && <button data-count="Edit a player" onClick={() => setEditing(p)}>Edit {p.name}…</button>}
          {p && hasSources(p) && (
            <button disabled={busy} onClick={() => downloadPlayerGames(p.id, { again: true })}>
              Download new games
            </button>
          )}
          {p && accountsOf(p).length > 0 && (
            <button data-count="Move a player to Videos" title="For a speedrun’s account: its games show in the Videos pane instead (Settings, Videos puts it back)" onClick={() => void setSpeedrun(p.id, true)}>
              Move to Videos
            </button>
          )}
          {p && (
            <button className="danger" data-count="Remove a player" onClick={() => confirm(`Remove ${p.name}?`) && deletePlayer(p.id)}>
              Remove {p.name}
            </button>
          )}
        </MoreMenu>
      </div>
      {(detail || busy || !c || total === 0) && (
      <div className="muted small scout-detail">
        {busy && p ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span>{cur?.running ? progressText(p.name, cur.progress) : `${p.name}’s games download after ${downloads.current?.name ?? 'the one running'}’s.`}</span>
            <button className="linklike" onClick={stopDownloads} title="What’s downloaded is kept; next time it goes on from there">
              Stop
            </button>
          </div>
        ) : p && c ? (
          <>
            <div>
              <b>Online:</b>{' '}
              {all.length ? (
                <>
                  {c.online} game{c.online === 1 ? '' : 's'} from {accounts || 'their other accounts'} ({windowLabel(p)})
                  {alts.length > 0 && (
                    <>
                      {' · '}
                      <span className="alt-games">
                        <span className="alt-dot" aria-hidden /> {accounts ? `${c.alt.toLocaleString()} of them from ` : ''}
                        {alts.map(accountLabel).join(', ')}
                      </span>
                    </>
                  )}
                  {scout?.newest ? ` · latest ${timeAgo(scout.newest)}` : ''}{' '}
                  <button className="linklike" onClick={() => setEditing(p)}>
                    change
                  </button>
                </>
              ) : (
                <>
                  no username —{' '}
                  <button className="linklike" onClick={() => setEditing(p)}>
                    add their Lichess or Chess.com
                  </button>
                </>
              )}
            </div>
            <div>
              <b>Over the board:</b> {c.db ? `${c.db} from the games database, ` : ''}
              {c.otb} game{c.otb === 1 ? '' : 's'} you entered against “{p.name}”
              {c.pgn ? `, ${c.pgn} from pasted PGN` : ''}
              {!p.dbLinks?.length && (
                <>
                  {' · '}
                  <button className="linklike" onClick={() => setEditing(p)}>
                    find them in the games database
                  </button>
                </>
              )}
              {' · '}
              <a href={href('games/new', { opponent: p.name })}>add a game vs {p.name}</a>
            </div>
          </>
        ) : (
          'Loading…'
        )}
      </div>
      )}
      {p && c && !busy && total === 0 && (
        <div className="note col" style={{ gap: 6 }}>
          <b>No games for {p.name} yet.</b>
          <span>
            Their games can come from:
          </span>
          <ul className="steps">
            <li>
              the over-the-board games database (13 million games) —{' '}
              <button className="linklike" data-count="Find a player" onClick={() => setEditing(p)}>
                find {p.name}
              </button>
            </li>
            <li>
              games you played against them — <a href={href('games/new', { opponent: p.name })}>add one</a> (Games → ⋯ → + Over-the-board game)
            </li>
            <li>
              their games as PGN, e.g. from a tournament —{' '}
              <button className="linklike" onClick={() => setEditing(p)}>
                paste PGN
              </button>
            </li>
            <li>
              their online games —{' '}
              <button className="linklike" onClick={() => setEditing(p)}>
                add a Lichess or Chess.com username
              </button>
              {all.length > 0 && ' (none found in the time controls chosen in Settings)'}
            </li>
          </ul>
        </div>
      )}
      {errors.map((e) => (
        <div key={e} className="error small">
          {e}
        </div>
      ))}
    </div>
  );
}

function PlayerEditor({ player, onDone }: { player?: Player; onDone: (saved?: Player) => void }) {
  const [name, setName] = useState(player?.name ?? '');
  const [lichess, setLichess] = useState(player?.lichess ?? '');
  const [chesscom, setChesscom] = useState(player?.chesscom ?? '');
  // Their other accounts, as typed (commas between).
  const [altLichess, setAltLichess] = useState((player?.alts?.lichess ?? []).join(', '));
  const [altChesscom, setAltChesscom] = useState((player?.alts?.chesscom ?? []).join(', '));
  const anyAccount = !!(lichess.trim() || chesscom.trim() || altLichess.trim() || altChesscom.trim());
  const [pgn, setPgn] = useState(player?.pgn ?? '');
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<DbLink[]>(player?.dbLinks ?? []);
  const { importTimeClasses } = useSettings();
  // Their online games: since when ('' = all of them) and which time controls.
  const [since, setSince] = useState(player?.since ?? defaultPlayerSince());
  const [classes, setClasses] = useState<TimeClass[] | undefined>(player?.timeClasses);
  const tcs = classes ?? importTimeClasses;
  const opponents = useLiveQuery(async () => {
    const games = await db.games.where('source').equals('otb').toArray();
    return games.map((g) => (g.userColor === 'white' ? g.black : g.white));
  }, []);
  const match = useMemo(() => {
    if (!opponents || !name.trim()) return null;
    const count = opponents.filter((o) => sameName(o, name)).length;
    const counts = new Map<string, number>();
    for (const o of opponents) counts.set(o, (counts.get(o) ?? 0) + 1);
    return { count, suggestions: similarNames(name, [...counts.keys()]).map((n) => ({ name: n, games: counts.get(n) ?? 0 })) };
  }, [opponents, name]);
  const pgnInfo = useMemo(() => {
    if (!pgn.trim()) return null;
    const { games } = readPgnGames(pgn);
    const named = pgnGamesOf({ id: '', name: name || lichess || chesscom, pgn, createdAt: 0 }).games.length;
    return `${games.length} game${games.length === 1 ? '' : 's'} in the PGN, ${named} with “${name || '…'}” as White or Black.`;
  }, [pgn, name, lichess, chesscom]);
  const save = async () => {
    setBusy(true);
    onDone(
      await savePlayer({
        id: player?.id,
        name: name.trim() || lichess.trim() || chesscom.trim() || parseAccounts(`${altLichess} ${altChesscom}`)[0],
        lichess,
        chesscom,
        alts: { lichess: parseAccounts(altLichess), chesscom: parseAccounts(altChesscom) },
        pgn,
        dbLinks: links,
        since,
        timeClasses: tcs,
      }),
    );
  };
  return (
    <div className="col scout-editor" style={{ gap: 10 }}>
      <b>{player ? `Edit ${player.name}` : 'Add a player'}</b>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="As on their score sheet or in PGN files" autoFocus />
      </label>
      {match && (
        <div className="small" style={{ marginTop: -4 }}>
          {match.count > 0 ? (
            <span style={{ color: 'var(--good)' }}>
              ✓ {match.count} of the over-the-board games you entered {match.count === 1 ? 'is' : 'are'} against this name.
            </span>
          ) : match.suggestions.length ? (
            <span className="muted">
              None of your over-the-board games are against this exact name. Did you mean{' '}
              {match.suggestions.map((sug, i) => (
                <span key={sug.name}>
                  {i > 0 && ', '}
                  <button className="linklike" data-count="Use a name you played" onClick={() => setName(sug.name)}>
                    {sug.name}
                  </button>{' '}
                  ({sug.games})
                </span>
              ))}
              ?
            </span>
          ) : (
            <span className="muted">
              You haven’t entered any over-the-board games against this name (Games → ⋯ → + Over-the-board game).
            </span>
          )}
        </div>
      )}
      <div className="row">
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Lichess username</span>
          <input value={lichess} onChange={(e) => setLichess(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Chess.com username</span>
          <input value={chesscom} onChange={(e) => setChesscom(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
      </div>
      <div className="row">
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Other Lichess accounts</span>
          <input value={altLichess} onChange={(e) => setAltLichess(e.target.value)} placeholder="A speedrun account…" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Other Chess.com accounts</span>
          <input value={altChesscom} onChange={(e) => setAltChesscom(e.target.value)} placeholder="A speedrun account…" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
      </div>
      {(altLichess.trim() || altChesscom.trim()) && (
        <div className="muted small" style={{ marginTop: -4 }}>
          <span className="alt-dot" aria-hidden /> Their games from these show in their own color in the explorer. Commas between several.
        </div>
      )}
      {anyAccount && (
        <div className="col player-window" style={{ gap: 6 }}>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field">
              <span>Download their online games since</span>
              <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
            </label>
            <button className={`small ${since === '' ? 'blue' : ''}`} onClick={() => setSince('')} title="Every game they've played — big accounts take a few minutes the first time">
              All their games
            </button>
          </div>
          <div className="row">
            <span className="muted small">Time controls:</span>
            {TIME_CLASSES.map((t) => (
              <label key={t} className="check small">
                <input
                  type="checkbox"
                  checked={tcs.includes(t)}
                  onChange={() => setClasses(tcs.includes(t) ? tcs.filter((x) => x !== t) : TIME_CLASSES.filter((x) => x === t || tcs.includes(x)))}
                />
                {t}
              </label>
            ))}
          </div>
          <div className="muted small">
            {since === '' ? 'All their games' : `Games since ${dayLabel(since)}`} — an earlier date or more time controls
            downloads the older games; a later one just hides them. Over-the-board database games always come in full.
          </div>
        </div>
      )}
      <DbLinker name={name} links={links} onChange={setLinks} />
      <label className="field">
        <span>Their games as PGN (optional)</span>
        <textarea rows={3} value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder="Paste their games — exported from a games database, a tournament bulletin…" />
      </label>
      {pgnInfo && <div className="muted small">{pgnInfo}</div>}
      <div className="row">
        <button className="primary small" disabled={busy || !(name.trim() || anyAccount)} onClick={save}>
          {player ? 'Save' : 'Add player'}
        </button>
        <button className="ghost small" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const accountLabel = (a: Account) => `${siteName(a.site)} ${a.username}`;

/** "Downloading Marc’s Lichess games, newest first: 12,400 so far, back to Mar 3, 2021." */
function progressText(name: string, x: PlayerProgress | undefined): string {
  if (!x) return `Downloading ${name}’s games…`;
  const site = x.source === 'otb' ? 'games database' : `${siteName(x.source)}${x.alt ? ` ${x.username}` : ''}`;
  const n = x.games.toLocaleString();
  if (x.pass === 'db') return `Downloading ${name}’s games from the games database: ${n} so far.`;
  if (x.pass === 'new') return `Looking for ${name}’s new ${site} games${x.games ? `: ${n} so far` : '…'}`;
  return `Downloading ${name}’s ${site} games, newest first: ${n} so far${x.reached ? `, back to ${fmtDate(x.reached)}` : ''}. You can leave this page; it keeps going while Tabiya is open.`;
}

/** "Nov 18, 2025" for "2025-11-18" (that calendar day, whatever the time zone). */
const dayLabel = (iso: string) => fmtDate(new Date(`${iso}T00:00:00`).getTime());

/** "since Nov 18, 2025 · blitz, rapid" or "all games · every time control". */
function windowLabel(p: Player): string {
  const when = p.since === '' ? 'all games' : `since ${dayLabel(p.since || defaultPlayerSince())}`;
  const tc = p.timeClasses?.length ? (p.timeClasses.length === TIME_CLASSES.length ? 'every time control' : p.timeClasses.join(', ')) : 'your time controls';
  return `${when} · ${tc}`;
}

/** Search the over-the-board games database and check the names that are this player. */
function DbLinker({ name, links, onChange }: { name: string; links: DbLink[]; onChange: (l: DbLink[]) => void }) {
  const [query, setQuery] = useState(name);
  const [edited, setEdited] = useState(false);
  const [results, setResults] = useState<NameEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preselected, setPreselected] = useState(false);
  const linksRef = useRef(links);
  linksRef.current = links;
  // Follow the name field until the search box is edited.
  useEffect(() => {
    if (!edited) setQuery(name);
  }, [name, edited]);
  // Search as you type (shards are cached, so most keystrokes cost nothing).
  useEffect(() => {
    if (!query.trim() || !/\p{L}{3}/u.test(query)) {
      setResults(null);
      return;
    }
    let stale = false;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const found = (await searchPlayers(query)).slice(0, 40);
        if (stale) return;
        setResults(found);
        setError(null);
        // First search for a player with no links: check the spellings that are clearly the same name.
        if (!linksRef.current.length && !preselected) {
          const same = found.filter(([n]) => sameName(n, name));
          if (same.length) {
            onChange(same.map(([n, id, games]) => ({ id, name: n, games })));
            setPreselected(true);
          }
        }
      } catch (e) {
        if (!stale) setError(friendlyError(e, 'the players’ database'));
      } finally {
        if (!stale) setBusy(false);
      }
    }, 450);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const linked = new Set(links.map((l) => l.id));
  const toggle = ([n, id, games]: NameEntry) =>
    onChange(linked.has(id) ? links.filter((l) => l.id !== id) : [...links, { id, name: n, games }]);
  const total = links.reduce((s, l) => s + l.games, 0);
  return (
    <div className="field db-linker">
      <span>Over-the-board games database</span>
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setEdited(true);
        }}
        placeholder="Search a name, e.g. Iinuma"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {busy && !results && <div className="muted small">Searching…</div>}
      {error && <div className="muted small">{error}</div>}
      {results && !results.length && <div className="muted small">No players with that name in the database.</div>}
      {results && results.length > 0 && (
        <div className="db-results">
          {results.map((r) => (
            <label key={r[1]} className="check db-result">
              <input type="checkbox" checked={linked.has(r[1])} onChange={() => toggle(r)} />
              <span>
                <b>{r[0]}</b>{' '}
                <span className="muted">
                  {r[2]} game{r[2] === 1 ? '' : 's'}
                  {r[3] ? ` · ${r[3] === r[4] ? r[3] : `${r[3]}–${r[4]}`}` : ''}
                  {r[5] ? ` · FIDE ${r[5]}` : ''}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="small" style={{ color: 'var(--good)' }}>
          ✓ {links.length === 1 ? links[0].name : `${links.length} names`} linked · {total} game{total === 1 ? '' : 's'}
          {preselected && ' — the spellings matching the name are checked; uncheck any that are someone else.'}
        </div>
      )}
      <div className="muted small">
        From Lumbra’s Gigabase (13 million over-the-board games). Check every spelling of this player’s name.
      </div>
    </div>
  );
}
