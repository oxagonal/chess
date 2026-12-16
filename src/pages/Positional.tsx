/**
 * Positional play (Study): the pawn structures your games reach, read between moves 8 and 20, each with
 * its plans for both sides and your games with it. Read on this device from your games (nothing extra
 * syncs). Structures with no name yet are counted here; the finder that groups them by their exact pawns
 * comes next, then reference games from any opening with the same structure.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import type { PageProps } from '../App';
import { MiniBoard } from '../components/MiniBoard';
import { useActivityClock, useRecentGames } from '../hooks';
import { useSettings } from '../db/settings';
import { rangeLabel } from '../lib/gameRange';
import { playSan, startPos, type Color } from '../lib/chess';
import { gameStructure, holderText, pawnsOnly, STRUCTURES, yourPlans, type GameStructure, type StructureId } from '../lib/structures';
import type { StoredGame } from '../lib/types';
import { fmtDate } from '../components/ui';
import { href } from '../router';

/** Read once per game per visit to the app (a game's moves don't change). */
const readCache = new Map<string, GameStructure | null>();

/** Your games' structures, read a slice at a time so the page stays responsive. */
function useStructures(games: readonly StoredGame[] | undefined) {
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (!games) return;
    let i = 0;
    let stop = false;
    const step = () => {
      if (stop) return;
      const end = Math.min(games.length, i + 60);
      for (; i < end; i++) {
        const g = games[i];
        if (!readCache.has(g.id)) readCache.set(g.id, gameStructure(g.sans) ?? null);
      }
      setDone(i);
      if (i < games.length) setTimeout(step, 0);
    };
    step();
    return () => {
      stop = true;
    };
  }, [games]);
  return { done, total: games?.length ?? 0 };
}

interface Group {
  id: StructureId;
  holder?: Color;
  /** Your games with it (newest first), each with the ply it first appears at. */
  games: { game: StoredGame; s: GameStructure }[];
}

function positionAt(sans: readonly string[], ply: number): Position {
  let pos: Position = startPos();
  for (let i = 0; i < ply && i < sans.length; i++) {
    const r: { pos: Position } | undefined = playSan(pos, sans[i]);
    if (!r) break;
    pos = r.pos;
  }
  return pos;
}

export function PositionalPage(_: PageProps) {
  useActivityClock({ third: 'study', topic: 'positional', what: 'structures' });
  const settings = useSettings();
  const games = useRecentGames();
  const read = useStructures(games);
  const [open, setOpen] = useState<string>();
  const { groups, unnamed } = useMemo(() => {
    const by = new Map<string, Group>();
    let unnamed = 0;
    for (const game of games ?? []) {
      const s = readCache.get(game.id);
      if (s === undefined) continue;
      if (!s) {
        unnamed++;
        continue;
      }
      // Grouped by structure and by who has it as seen from you (you with the IQP vs against it).
      const k = `${s.id}|${s.holder ? (s.holder === game.userColor ? 'you' : 'them') : ''}`;
      const g = by.get(k) ?? { id: s.id, holder: s.holder, games: [] };
      g.games.push({ game, s });
      by.set(k, g);
    }
    return { groups: [...by.entries()].sort((a, b) => b[1].games.length - a[1].games.length), unnamed };
    // `read.done` re-reads the cache as it fills.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, read.done]);
  if (!settings.loaded) return null;
  return (
    <div className="col positional-page" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 4 }}>
        <h1 style={{ margin: 0 }}>Positional</h1>
        <p className="muted" style={{ margin: 0 }}>
          The pawn structures your games reach from move 7 to move 20 ({rangeLabel(settings.gameRange).toLowerCase()}, as on the Games tab), with the plans
          for both sides. The pawns tell you the plan more reliably than any one position.
        </p>
      </div>
      {read.total > 0 && read.done < read.total && (
        <div className="muted small">
          Reading your games: {read.done.toLocaleString()} of {read.total.toLocaleString()}…
        </div>
      )}
      {games && !games.length && <div className="muted">No games in this period yet.</div>}
      <div className="col struct-list" style={{ gap: 10 }}>
        {groups.map(([k, g]) => {
          const info = STRUCTURES[g.id];
          const first = g.games[0];
          const you = first.game.userColor;
          const score = g.games.reduce((t, x) => t + (x.game.userScore ?? 0.5), 0);
          const plans = yourPlans(g, you);
          const whose = holderText(g, you);
          const isOpen = open === k;
          return (
            <div key={k} className={`panel struct-card ${isOpen ? 'open' : ''}`}>
              <button className="struct-head" onClick={() => setOpen(isOpen ? undefined : k)} aria-expanded={isOpen}>
                <span className="struct-board">
                  <MiniBoard pos={pawnsOnly(positionAt(first.game.sans, first.s.ply))} orientation={you} size={96} />
                </span>
                <span className="struct-text">
                  <b>{info.name}</b>
                  <span className="muted small">{info.shape}</span>
                  <span className="small">
                    {g.games.length} game{g.games.length === 1 ? '' : 's'} · you scored {Math.round((100 * score) / g.games.length)}%{whose ? ` · ${whose}` : ''}
                  </span>
                </span>
                <span className="struct-go" aria-hidden>
                  {isOpen ? '▾' : '▸'}
                </span>
              </button>
              {isOpen && (
                <div className="struct-body">
                  <div className="struct-plans">
                    <div>
                      <div className="struct-label">Your plans</div>
                      <ul>
                        {plans.yours.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="struct-label">What your opponent aims for</div>
                      <ul>
                        {plans.theirs.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="struct-label">Your games with it</div>
                  <div className="struct-games">
                    {g.games.slice(0, 8).map(({ game, s }) => (
                      <a key={game.id} className="struct-game small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(s.ply) })}>
                        <span className={`res ${game.userScore === 1 ? 'win' : game.userScore === 0 ? 'loss' : 'draw'}`}>
                          {game.userScore === 1 ? 'Won' : game.userScore === 0 ? 'Lost' : 'Drew'}
                        </span>{' '}
                        vs {game.userColor === 'white' ? game.black : game.white} · {fmtDate(game.playedAt)} · move {Math.ceil(s.ply / 2)}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {unnamed > 0 && read.done >= read.total && (
        <div className="note small">
          {unnamed} of your games reached structures without a name here (like the Sicilian Four Knights with e5 against c6–d5–e6, which only looks
          like a French). Grouping them by their exact pawns, with plans from master games that reached the same structure, is being built next.
        </div>
      )}
    </div>
  );
}
