import { Fragment, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { updateSettings, useSettings } from '../db/settings';
import { lineTarget, markForgotten } from '../db/repertoire';
import { sourcesOf } from '../lib/chapters';
import { useAllGraphs, useGames, usePositionSearch } from '../hooks';
import { syncSource, lastSync, type SyncResult } from '../services/sync';
import { reasonTally, THINK_REASONS } from '../lib/thinkFirst';
import { analyzeGame, summarize, PREP_LABEL, type PrepKind, type PrepResult, type RepWithGraph } from '../lib/prep';
import { formatLine } from '../lib/chess';
import type { GameSource, StoredGame } from '../lib/types';
import type { ImportProgress } from '../lib/importers/common';
import { MoveNote } from '../components/MoveNote';
import { ColorPill, Empty, Stat, TableWrap, fmtDate, timeAgo } from '../components/ui';
import { href, navigate } from '../router';
import { GAME_RANGES, rangeCutoff, type GameRange } from '../lib/gameRange';
import { PlayerGames } from './PlayerGames';
import { PositionFilterNote, PositionSearchProgress } from '../components/PositionFilterNote';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { LichessAccount } from '../components/LichessConnect';
import { OtbGameEditor } from './OtbGame';
import { GameReview } from './GameReview';

/** "Lichess", "Chess.com" or "Over the board". */
export function sourceName(source: GameSource): string {
  return source === 'lichess' ? 'Lichess' : source === 'chesscom' ? 'Chess.com' : 'Over the board';
}

export function GamesPage({ route }: PageProps) {
  const id = route.path[1];
  if (id === 'new') return <OtbGameEditor key="new" initialOpponent={route.query.get('opponent') ?? undefined} />;
  if (id === 'edit' && route.path[2]) return <OtbGameEditor key={route.path[2]} editId={route.path[2]} />;
  // ?ply= opens the game at a position (e.g. from a list of the games that reached it).
  const ply = Number(route.query.get('ply') ?? NaN);
  const initialPly = Number.isInteger(ply) && ply >= 0 ? ply : undefined;
  if (id) return <GameReview key={`${id}|${initialPly ?? ''}`} id={id} initialPly={initialPly} />;
  // From the explorer's Players tab: a scouted player's games (in a position).
  if (route.query.get('player')) return <PlayerGames key={route.query.toString()} query={route.query} />;
  return <GamesOverview key={route.query.toString()} query={route.query} />;
}

/** A period from a link (?range=), if it's one we know. */
function rangeParam(v: string | null): GameRange | undefined {
  return GAME_RANGES.some((r) => r.value === v) ? (v as GameRange) : undefined;
}

function usePrepResults(games: StoredGame[] | undefined, graphs: RepWithGraph[] | undefined) {
  return useMemo(() => {
    const out = new Map<string, PrepResult>();
    if (!games || !graphs) return out;
    for (const g of games) out.set(g.id, analyzeGame(g, graphs));
    return out;
  }, [games, graphs]);
}

const KIND_BADGE: Record<PrepKind, string> = {
  'you-deviated': 'bad',
  'opponent-deviated': 'due',
  'end-of-prep': 'good',
  'still-in-book': 'good',
  'other-opening': '',
  'no-repertoire': '',
};

/* ---------------------------------------------------------------- sync */

function SyncPanel() {
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<(ImportProgress & { source: GameSource }) | null>(null);
  const [results, setResults] = useState<SyncResult[]>([]);
  const ctrl = useRef<AbortController | null>(null);
  const last = useLiveQuery(
    async () => ({
      lichess: await lastSync('lichess', settings.lichessUsername),
      chesscom: await lastSync('chesscom', settings.chesscomUsername),
    }),
    [settings.lichessUsername, settings.chesscomUsername],
  );

  const run = async (sources: GameSource[]) => {
    setBusy(true);
    setResults([]);
    ctrl.current = new AbortController();
    const out: SyncResult[] = [];
    try {
      for (const s of sources) out.push(await syncSource(s, { signal: ctrl.current.signal, onProgress: setProgress }));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') out.push({ source: sources[0], added: 0, error: (e as Error).message });
    } finally {
      setResults(out);
      setProgress(null);
      setBusy(false);
    }
  };

  const sources: GameSource[] = [];
  if (settings.lichessUsername.trim()) sources.push('lichess');
  if (settings.chesscomUsername.trim()) sources.push('chesscom');

  return (
    <div className="panel">
      <div className="row">
        <h2 style={{ margin: 0 }}>Import games</h2>
        <span className="spacer" />
        {busy ? (
          <button onClick={() => ctrl.current?.abort()}>Stop</button>
        ) : (
          <button className="primary" disabled={!sources.length} onClick={() => run(sources)}>
            Sync games
          </button>
        )}
      </div>
      <div style={{ marginTop: 10 }}>
        <LichessAccount />
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="field">
          <span>Chess.com username</span>
          <input defaultValue={settings.chesscomUsername} key={`c${settings.loaded}`} onBlur={(e) => updateSettings({ chesscomUsername: e.target.value.trim() })} />
        </label>
        <div className="muted small" style={{ alignSelf: 'flex-end', paddingBottom: 6 }}>
          Since {settings.importSince} · {settings.importTimeClasses.join(', ')} · <a href={href('settings')}>change</a>
          <br />
          {last?.lichess && `Lichess synced ${timeAgo(last.lichess)}. `}
          {last?.chesscom && `Chess.com synced ${timeAgo(last.chesscom)}.`}
        </div>
      </div>
      {progress && (
        <div className="note" style={{ marginTop: 8 }}>
          {progress.source === 'lichess' ? 'Lichess' : 'Chess.com'}: {progress.phase} — {progress.games} games {progress.detail ? `(${progress.detail})` : ''}
        </div>
      )}
      {results.map((r) => (
        <div key={r.source} className={r.error ? 'error' : 'note'} style={{ marginTop: 8 }}>
          {r.source === 'lichess' ? 'Lichess' : 'Chess.com'}: {r.added} new game{r.added === 1 ? '' : 's'}
          {r.error ? ` — ${r.error}` : ''}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- overview */

function GamesOverview({ query }: { query: URLSearchParams }) {
  const games = useGames();
  const graphs = useAllGraphs();
  const [source, setSource] = useState<'all' | GameSource>('all');
  const [color, setColor] = useState<'all' | 'white' | 'black'>(() => {
    const c = query.get('color');
    return c === 'white' || c === 'black' ? c : 'all';
  });
  const [tc, setTc] = useState('all');
  const { gameRange: rangeSetting } = useSettings();
  // Opened from the explorer's 🔍: only games that reached its position (and played its move), over
  // the explorer's period, so the list matches the count you clicked.
  const at = query.get('at') ?? undefined;
  const atMove = query.get('move') ?? undefined;
  const [rangeHere, setRangeHere] = useState<GameRange | undefined>(() => rangeParam(query.get('range')));
  const gameRange = rangeHere ?? rangeSetting;
  // Found a slice at a time, with progress showing meanwhile (thousands of games take a moment).
  const search = usePositionSearch(games, at, atMove);
  const paths = search.paths;
  const searching = at !== undefined && !paths;
  const [kind, setKind] = useState<'all' | PrepKind>('all');
  const [limit, setLimit] = useState(100);
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const [openNote, setOpenNote] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!games) return [];
    const cutoff = rangeCutoff(gameRange);
    return games.filter(
      (g) =>
        (source === 'all' || g.source === source) &&
        (color === 'all' || g.userColor === color) &&
        (tc === 'all' || g.timeClass === tc) &&
        (at === undefined || !!paths?.has(g.id)) &&
        g.playedAt >= cutoff,
    );
  }, [games, source, color, tc, gameRange, at, paths]);
  // Your prep in just the games listed.
  const results = usePrepResults(filtered, graphs);
  const summary = useMemo(() => summarize(filtered, results), [filtered, results]);
  const shown = filtered.filter((g) => kind === 'all' || results.get(g.id)?.kind === kind);

  if (!games || !graphs) return at !== undefined ? <PositionSearchProgress /> : <SyncPanel />;

  const graphOf = (repId: string) => graphs.find((x) => x.rep.id === repId);
  const pathOf = (repId: string, key: string) => (graphOf(repId)?.graph.pathTo(key) ?? []).map((m) => m.san);
  const expectedCardIds = (repId: string, key: string) =>
    (graphOf(repId)?.graph.childrenOf(key) ?? []).filter((m) => m.mine).map((m) => m.id);

  /**
   * Drill the line through the position you left prep in — new (never learned) moves included, which
   * a review would skip. Moves you had learned count as forgotten first.
   */
  const drill = async (repId: string, key: string) => {
    await markForgotten(expectedCardIds(repId, key));
    navigate('train', { rep: repId, mode: 'drill', at: key, t: String(Date.now()) });
  };

  const applyAll = async () => {
    const cardsToFail = new Set<string>();
    const gameIds: string[] = [];
    for (const g of filtered) {
      const r = results.get(g.id);
      if (g.prepApplied || r?.kind !== 'you-deviated' || !r.repId || !r.key) continue;
      for (const id of expectedCardIds(r.repId, r.key)) {
        const card = await db.cards.get(id);
        if (card && card.state !== 0 && card.createdAt < g.playedAt) cardsToFail.add(id);
      }
      gameIds.push(g.id);
    }
    await markForgotten([...cardsToFail]);
    await db.games.bulkUpdate(gameIds.map((id) => ({ key: id, changes: { prepApplied: true } })));
    setApplyMsg(
      cardsToFail.size
        ? `${cardsToFail.size} forgotten move${cardsToFail.size === 1 ? ' is' : 's are'} now due for review.`
        : 'Nothing new to schedule (moves must have been learned before the game was played).',
    );
  };

  const pendingApply = filtered.filter((g) => !g.prepApplied && results.get(g.id)?.kind === 'you-deviated').length;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row">
        <h1 style={{ margin: 0 }}>Games</h1>
        <span className="spacer" />
        <a className="btn" href={href('games/new')}>
          + Over-the-board game
        </a>
      </div>
      {games.length === 0 ? (
        <>
          <SyncPanel />
          <Empty>
            No games yet. Connect Lichess or enter your usernames above and press “Sync games”, or{' '}
            <a href={href('games/new')}>add a game you played over the board</a>.
          </Empty>
        </>
      ) : (
        <>
          <div className="row">
            <select value={source} onChange={(e) => setSource(e.target.value as never)}>
              <option value="all">All sites</option>
              <option value="lichess">Lichess</option>
              <option value="chesscom">Chess.com</option>
              <option value="otb">Over the board</option>
            </select>
            <select value={color} onChange={(e) => setColor(e.target.value as never)}>
              <option value="all">Both colors</option>
              <option value="white">As White</option>
              <option value="black">As Black</option>
            </select>
            <select value={tc} onChange={(e) => setTc(e.target.value)}>
              <option value="all">All time controls</option>
              {['bullet', 'blitz', 'rapid', 'classical', 'correspondence'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <GameRangeSelect value={rangeHere} onChange={rangeHere ? setRangeHere : undefined} />
          </div>
          {searching ? (
            <PositionSearchProgress done={search.done} total={search.total} />
          ) : (
            paths && <PositionFilterNote path={filtered.length ? paths.get(filtered[0].id) : undefined} move={atMove} count={filtered.length} clearHref={href('games')} />
          )}

          {!searching && (
            <>
              <WhyWrong games={filtered} />
              <div className="panel">
                <div className="row">
                  <h2 style={{ margin: 0 }}>Recent games</h2>
                  <span className="spacer" />
                  <select value={kind} onChange={(e) => setKind(e.target.value as never)}>
                    <option value="all">Any prep outcome</option>
                    {(Object.keys(PREP_LABEL) as PrepKind[]).map((k) => (
                      <option key={k} value={k}>
                        {PREP_LABEL[k]} ({summary.byKind[k]})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="recent-games">
                <TableWrap>
                <table className="data" style={{ marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="hide-sm" />
                      <th>Opponent</th>
                      <th>Result</th>
                      <th title="✓ = review done, with what the game says to work on">Review</th>
                      <th className="hide-sm">Type</th>
                      <th className="hide-sm">Opening</th>
                      <th>Prep</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.slice(0, limit).map((g) => {
                      const r = results.get(g.id);
                      const opp = g.userColor === 'white' ? g.black : g.white;
                      const oppElo = g.userColor === 'white' ? g.blackElo : g.whiteElo;
                      return (
                        <tr
                          key={g.id}
                          className="clickable"
                          onClick={() => navigate(`games/${encodeURIComponent(g.id)}`, paths?.has(g.id) ? { ply: String(paths.get(g.id)!.length) } : undefined)}
                        >
                          <td className="small nowrap">
                            <span className="hide-sm">{fmtDate(g.playedAt)}</span>
                            <span className="show-sm">{shortDate(g.playedAt)}</span>
                          </td>
                          <td className="hide-sm">
                            <ColorPill color={g.userColor} />
                          </td>
                          <td>
                            {opp} {g.source === 'otb' && <span className="badge otb" title="Over the board">OTB</span>}{' '}
                            {oppElo ? <span className="muted small">({oppElo})</span> : null}
                          </td>
                          <td>
                            <span className={`badge ${g.userScore === 1 ? 'good' : g.userScore === 0 ? 'bad' : ''}`}>
                              {g.userScore === 1 ? 'Won' : g.userScore === 0 ? 'Lost' : g.userScore === 0.5 ? 'Draw' : '—'}
                            </span>
                          </td>
                          <td className="review-cell">
                            {g.reviewedAt && (
                              <span className="reviewed-check" title={`Reviewed ${fmtDate(g.reviewedAt)}${g.takeaways ? ` — ${g.takeaways}` : ''}`}>
                                ✓
                              </span>
                            )}
                            {g.workOn?.map((t) => (
                              <span key={t} className="badge work-tag">
                                {t}
                              </span>
                            ))}
                          </td>
                          <td className="small muted hide-sm">
                            {g.source === 'otb' ? 'OTB' : sourceName(g.source)} · {g.timeClass}
                          </td>
                          <td className="small hide-sm">{g.opening ?? ''}</td>
                          <td>
                            {r && (
                              <span className={`badge wrap ${KIND_BADGE[r.kind]}`} title={r.ply !== undefined ? `Move ${Math.floor(r.ply / 2) + 1}` : ''}>
                                {PREP_LABEL[r.kind]}
                                {r.ply !== undefined && r.kind !== 'other-opening' ? ` · m${Math.floor(r.ply / 2) + 1}` : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </TableWrap>
                {!shown.length && <Empty>No games match these filters.</Empty>}
                </div>
                {shown.length > limit && (
                  <div style={{ textAlign: 'center', marginTop: 8 }}>
                    <button onClick={() => setLimit(limit + 200)}>Show more ({shown.length - limit} left)</button>
                  </div>
                )}
              </div>

              <SyncPanel />

              <div className="grid3">
                <Stat value={summary.games} label="Games" />
                <Stat value={summary.byKind['you-deviated']} label="Forgot prep" hint="Games where you left your repertoire while it had a move for you" />
                <Stat value={summary.byKind['opponent-deviated']} label="Opponent left book" hint="Opponent played a move your repertoire does not cover" />
                <Stat value={(summary.avgBookPlies / 2).toFixed(1)} label="Avg moves in book" hint="Full moves played inside your repertoire (games with a matching repertoire)" />
              </div>

              <div className="grid2">
                <div className="panel">
                  <div className="row">
                    <h2 style={{ margin: 0 }}>Where you forget your prep</h2>
                    <span className="spacer" />
                    {pendingApply > 0 && (
                      <button className="primary small" onClick={applyAll} title="Grade each forgotten move as 'Again' so it comes back for review">
                        Schedule forgotten moves ({pendingApply})
                      </button>
                    )}
                  </div>
                  {applyMsg && <div className="note" style={{ marginTop: 6 }}>{applyMsg}</div>}
                  {summary.forgotten.length === 0 ? (
                    <Empty>No forgotten prep in these games. 💪</Empty>
                  ) : (
                    <TableWrap>
                    <table className="data" style={{ marginTop: 6 }}>
                      <thead>
                        <tr>
                          <th>Position</th>
                          <th>Prep</th>
                          <th>You played</th>
                          <th className="num hide-sm">×</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {summary.forgotten.slice(0, 25).map((f) => (
                          <Fragment key={f.repId + f.key}>
                          <tr>
                            <td className="mono small line-cell">{formatLine(pathOf(f.repId, f.key)) || 'Start'}</td>
                            <td>
                              <b style={{ color: 'var(--mine)' }}>{f.expected.join(', ')}</b>
                            </td>
                            <td>
                              {Object.entries(f.played)
                                .map(([san, n]) => (n > 1 ? `${san} ×${n}` : san))
                                .join(', ')}
                            </td>
                            <td className="num hide-sm">{f.count}</td>
                            <td>
                              <div className="list-actions">
                                <button className="small primary" onClick={() => drill(f.repId, f.key)}>
                                  Drill
                                </button>
                                <button
                                  className={`small ${openNote === f.repId + f.key ? 'blue' : ''}`}
                                  title="Read or edit the note on your prepared move"
                                  onClick={() => setOpenNote(openNote === f.repId + f.key ? null : f.repId + f.key)}
                                >
                                  Note
                                </button>
                                <a className="btn small" href={href(`games/${encodeURIComponent(f.gameIds[0])}`)}>
                                  Game
                                </a>
                              </div>
                            </td>
                          </tr>
                          {openNote === f.repId + f.key && (
                            <tr>
                              <td colSpan={5}>
                                {(graphOf(f.repId)?.graph.childrenOf(f.key) ?? [])
                                  .filter((m) => m.mine)
                                  .map((m) => (
                                    <MoveNote key={m.id} id={sourcesOf(m)[0]} san={m.san} compact autoFocus prompt />
                                  ))}
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                    </TableWrap>
                  )}
                </div>

                <div className="panel">
                  <h2>Opponent moves you weren't ready for</h2>
                  {summary.surprises.length === 0 ? (
                    <Empty>Your opponents stayed inside your repertoire.</Empty>
                  ) : (
                    <TableWrap>
                    <table className="data" style={{ marginTop: 6 }}>
                      <thead>
                        <tr>
                          <th>After</th>
                          <th>They played</th>
                          <th className="num hide-sm">×</th>
                          <th className="num">Score</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {summary.surprises.slice(0, 25).map((s) => {
                          const path = pathOf(s.repId, s.key);
                          return (
                            <tr key={s.repId + s.key + s.san}>
                              <td className="mono small line-cell">{formatLine(path) || 'Start'}</td>
                              <td>
                                <b>{s.san}</b>
                              </td>
                              <td className="num hide-sm">{s.count}</td>
                              <td className="num">{Math.round(s.score * 100)}%</td>
                              <td>
                                <button
                                  className="small primary"
                                  onClick={async () => {
                                    const g = graphOf(s.repId);
                                    if (!g) return;
                                    const line = [...path, s.san];
                                    navigate(`repertoire/${await lineTarget(g.rep.color, line)}`, { line: line.join(' ') });
                                  }}
                                >
                                  Prepare
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </TableWrap>
                  )}
                </div>
              </div>

            </>
          )}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- viewer */

/** "Nov 16" this year, "Nov 16, 2025" before. */
function shortDate(ts: number): string {
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: '2-digit' });
}

/**
 * Think first, added up: why you went wrong at the mistakes you thought through (in the games listed),
 * most common first, with what to do about the top one.
 */
function WhyWrong({ games }: { games: StoredGame[] }) {
  const thoughts = games.flatMap((g) => Object.values(g.thinking ?? {}));
  const tally = reasonTally(thoughts);
  const total = tally.reduce((a, t) => a + t.count, 0);
  if (!total) return null;
  const top = THINK_REASONS.find((r) => r.key === tally[0].reason)!;
  const label = (k: string) => THINK_REASONS.find((r) => r.key === k)?.label ?? k;
  return (
    <div className="panel col" style={{ gap: 6 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>Why you go wrong</h2>
        <span className="muted small">
          {total} mistake{total === 1 ? '' : 's'} you thought through (Think first)
        </span>
      </div>
      <div className="small">
        {tally.map((t, i) => (
          <span key={t.reason}>
            {i > 0 && ' · '}
            {i === 0 ? <b>{label(t.reason)}</b> : label(t.reason)} {t.count}
          </span>
        ))}
      </div>
      <div className="muted small">{top.tip}</div>
    </div>
  );
}
