import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useHideRatings } from '../db/settings';
import { START_KEY } from '../lib/chess';
import type { Player } from '../lib/types';
import { playerIndexStore } from '../services/playerIndex';
import { getDownloads, isDownloading, onDownloads } from '../services/players';
import { refreshSpeedruns, speedrunGamesAt, type SpeedrunGame } from '../services/speedrunPlayers';
import { fmtDate } from './ui';

const NO_PLAYERS: Player[] = [];
const gamesText = (n: number) => `${n.toLocaleString()} game${n === 1 ? '' : 's'}`;

/** Your speedrun accounts' games that reached the position on the board, newest first; a row opens the game on its site. */
export function SpeedrunGames({ positionKey: key, num, limit }: { positionKey: string; num: string; limit: number }) {
  const players = useLiveQuery(() => db.players.orderBy('name').filter((p) => !!p.speedrun).toArray(), []) ?? NO_PLAYERS;
  // (By their ids and names: a download notes its progress on the player, which changes nothing here.)
  const who = players.map((p) => `${p.id}:${p.name}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const runs = useMemo(() => players, [who]);
  const downloads = useSyncExternalStore(onDownloads, getDownloads);
  const hideRatings = useHideRatings();
  useEffect(() => refreshSpeedruns(runs), [runs]);

  // Their games' indexes stay read while this shows, and say when a download adds to them.
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setVersion((v) => v + 1), 100);
    };
    const offs = runs.map((p) => playerIndexStore(p.id).subscribe(changed));
    return () => {
      clearTimeout(timer);
      offs.forEach((off) => off());
    };
  }, [runs]);

  const [found, setFound] = useState<{ key: string; total: number; games: SpeedrunGame[] }>();
  useEffect(() => {
    // (Every game has the starting position.)
    if (!runs.length || key === START_KEY) return setFound(undefined);
    let off = false;
    void speedrunGamesAt(runs, key).then((r) => !off && setFound({ key, ...r }), () => undefined);
    return () => {
      off = true;
    };
  }, [runs, key, version]);

  const [all, setAll] = useState<string>();
  const busy = runs.some((p) => isDownloading(downloads, p.id));
  const here = found?.key === key ? found : undefined;
  if (!runs.length || (!here?.games.length && !busy)) return null;
  const games = here?.games ?? [];
  const shown = all === key || games.length <= limit + 1 ? games : games.slice(0, limit);
  return (
    <section>
      <h3>Speedrun games{here?.total ? ` · ${gamesText(here.total)}` : ''}</h3>
      {shown.length > 0 && (
        <ul className="pv-list">
          {shown.map(({ game: g, series, ply, next }) => {
            const white = g.userColor === 'white';
            const elo = white ? g.blackElo : g.whiteElo;
            const site = g.source === 'lichess' ? 'Lichess' : 'Chess.com';
            const result = g.result === '1/2-1/2' ? 'draw' : g.result === '*' ? '' : (g.result === '1-0') === white ? 'won' : 'lost';
            return (
              <li key={g.id}>
                <a className="pv-row pv-plain" href={g.source === 'lichess' ? `${g.url}#${ply}` : g.url} target="_blank" rel="noreferrer" title={`Opens the game on ${site}`}>
                  <span className="pv-body">
                    <span className="pv-title">
                      {series} vs {white ? g.black : g.white}
                      {elo && !hideRatings ? ` (${elo})` : ''}
                    </span>
                    <span className="pv-meta">
                      {white ? 'White' : 'Black'}
                      {result && `, ${result}`}
                      {next && <> · then <b>{num}{num && ' '}{next}</b></>}
                      {' · '}{fmtDate(g.playedAt)} · {site}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length < games.length && (
        <button className="small ghost pv-more" onClick={() => setAll(key)}>
          Show {games.length - shown.length} more
        </button>
      )}
      {(busy || (shown.length === games.length && (here?.total ?? 0) > games.length)) && (
        <div className="pv-foot">{busy ? 'Getting the speedruns’ games…' : `The newest ${games.length}.`}</div>
      )}
    </section>
  );
}
