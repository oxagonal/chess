/**
 * The Repertoire tab's "In your games": does your prep pay off? For the scope's chapters, from your
 * games (the Games tab's period): how many you played in each, your score, how long your prep lasted,
 * how it ended (you forgot it, they left it, your line ran out) and the evaluation as you came out —
 * with what stands out, and the places your games leave your lines, each with one thing to do.
 */
import { useMemo, useState } from 'react';
import { useAllGraphs, useChapterGraphs, useRecentGames } from '../hooks';
import { useSettings } from '../db/settings';
import { colorName, type Scope } from '../db/scopes';
import { useOpeningIndex } from '../components/ChapterTree';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { catchAllOf, chapterPosition } from '../lib/chapters';
import { formatLine } from '../lib/chess';
import { rangeLabel } from '../lib/gameRange';
import {
  EXIT_LABEL,
  EXITS,
  exitGroups,
  fmtPawns,
  ownEval,
  pctOf,
  prepGames,
  prepStats,
  verdictOf,
  yourCp,
  CLEAR,
  type ChapterRef,
  type Exit,
  type ExitGroup,
  type PrepGame,
  type PrepStats,
} from '../lib/prepPayoff';
import type { Chapter } from '../lib/types';
import { knownEval, requestLocalEvals, usePrepEvals } from '../services/prepEvals';
import { href, navigate, openScope } from '../router';
import { fmtDate } from '../components/ui';
import { HowCounted } from '../components/HowCounted';

const FEW = 5;

/** Your games in prep, all colors (each sorted into its chapter), for the period set on the Games tab. */
export function usePrepGames(chapters: Chapter[]): PrepGame[] | undefined {
  const games = useRecentGames();
  const colorGraphs = useAllGraphs();
  const graphs = useChapterGraphs();
  const names = useOpeningIndex();
  return useMemo(() => {
    if (!games || !colorGraphs || !graphs || !names) return undefined;
    const refs: (ChapterRef & { color: Chapter['color'] })[] = [];
    for (const c of chapters) {
      const g = graphs.get(c.id);
      if (!g?.size) continue;
      refs.push({ id: c.id, color: c.color, graph: g, anchor: chapterPosition(g, names, c.name).key, catchAll: catchAllOf(c.name) !== undefined });
    }
    return prepGames(games, colorGraphs, refs);
  }, [games, colorGraphs, graphs, names, chapters]);
}

/** A game's evaluation where it left your prep: its own (review), else what was looked up. */
export const evalOf = (g: PrepGame) => ownEval(g) ?? (g.outKey ? (knownEval(g.outKey) ?? undefined) : undefined);

/** How often your games met each gap (`fromKey|san`, or a position where your line ends on your move). */
export function metInGames(games: readonly PrepGame[] | undefined, color: Chapter['color']): Map<string, number> {
  const out = new Map<string, number>();
  const add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1);
  for (const g of games ?? []) {
    if (g.game.userColor !== color || (g.kind !== 'opponent-deviated' && g.kind !== 'end-of-prep')) continue;
    if (g.played) add(`${g.key}|${g.played}`);
    if (g.kind === 'end-of-prep') add(g.key);
  }
  return out;
}

/** The games of a scope: its color's, in its chapters (and, for a whole color, those that left before any chapter). */
export const prepInScope = (all: readonly PrepGame[], scope: Scope) =>
  all.filter((g) => g.game.userColor === scope.color && (g.chapterId ? scope.chapterIds.includes(g.chapterId) : scope.kind === 'color'));

export function PrepPayoff({ scope, chapters, all, onOpen }: { scope: Scope; chapters: Chapter[]; all: PrepGame[] | undefined; onOpen: (sans: string[]) => void }) {
  const { gameRange } = useSettings();
  const [allExits, setAllExits] = useState(false);
  const inScope = useMemo(() => all && prepInScope(all, scope), [all, scope]);
  // The positions to look up: those without the game's own evaluation.
  const keys = useMemo(() => [...new Set((inScope ?? []).filter((g) => g.outKey && !ownEval(g)).map((g) => g.outKey!))], [inScope]);
  const { version, pending } = usePrepEvals(keys);
  const stats = useMemo(() => (inScope ? prepStats(inScope, evalOf) : undefined), [inScope, version]);
  const byChapter = useMemo(() => {
    if (!inScope) return [];
    const by = new Map<string | undefined, PrepGame[]>();
    for (const g of inScope) by.set(g.chapterId, [...(by.get(g.chapterId) ?? []), g]);
    return [...by].map(([id, games]) => ({ id, chapter: chapters.find((c) => c.id === id), games, stats: prepStats(games, evalOf) })).sort((a, b) => b.games.length - a.games.length);
  }, [inScope, chapters, version]);
  const exits = useMemo(() => (inScope ? exitGroups(inScope) : []), [inScope]);

  const title = (
    <div className="row">
      <h2 style={{ margin: 0 }}>In your games</h2>
      <span className="spacer" />
      <GameRangeSelect count={inScope?.length} />
    </div>
  );
  if (!inScope || !stats) return <div className="panel col view-panel results">{title}<div className="muted small">…</div></div>;
  if (!inScope.length)
    return (
      <div className="panel col view-panel results" style={{ gap: 8 }}>
        {title}
        <div className="muted small">
          No {colorName(scope.color)} games in these lines {rangeLabel(gameRange).toLowerCase()}. Sync your games on the <a href={href('games')}>Games</a> tab,
          or pick a longer period.
        </div>
      </div>
    );

  const unknown = keys.filter((k) => knownEval(k) === null);
  const one = scope.kind === 'chapter';
  const verdict = one ? verdictOf(stats) : undefined;
  const shownExits = allExits ? exits : exits.slice(0, FEW);

  return (
    <div className="panel col payoff view-panel results" style={{ gap: 12 }} id="map-games">
      {title}
      <Summary s={stats} />
      {verdict && <div className={`payoff-verdict ${verdict.tone}`}>{verdict.text}.</div>}

      {!one && (
        <ul className="payoff-list">
          {byChapter.map(({ id, chapter, games, stats: s }) => {
            const v = verdictOf(s);
            return (
              <li key={id ?? 'none'}>
                <div className="row payoff-row-head">
                  {chapter ? (
                    <button className="linklike payoff-name" onClick={() => openScope(chapter.id)} title="Open this chapter here: where its games leave your lines">
                      {chapter.name}
                    </button>
                  ) : (
                    <span className="payoff-name" title="Games that left your prep on move 1, or in moves several chapters share before any one of them starts">
                      Before any chapter
                    </span>
                  )}
                  <span className="muted small">
                    {games.length} game{games.length === 1 ? '' : 's'}
                  </span>
                  <span className="spacer" />
                  <b title="Your score">{pctOf(s.points / s.games)}</b>
                </div>
                <div className="row payoff-row-sub">
                  <span className="muted small">
                    prep to move {Math.ceil(s.avgBookPlies / 2) || 1}
                    {s.avgEval !== undefined && (
                      <>
                        {' '}
                        · out at <EvalText cp={s.avgEval} />
                      </>
                    )}
                  </span>
                  <span className="spacer" />
                  <ExitBar s={s} />
                </div>
                {v && <div className={`payoff-verdict small ${v.tone}`}>{v.text}</div>}
              </li>
            );
          })}
        </ul>
      )}

      <div className="col" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Where they leave your lines</h3>
        {!exits.length ? (
          <div className="muted small">Every game stayed in your prep to the end.</div>
        ) : (
          <>
            <ul className="todo-list">
              {shownExits.map((x) => (
                <ExitItem key={`${x.kind}|${x.key}|${x.played ?? ''}`} x={x} scope={scope} chapters={chapters} onOpen={onOpen} />
              ))}
            </ul>
            {exits.length > FEW && (
              <button className="linklike small" style={{ alignSelf: 'flex-start' }} onClick={() => setAllExits(!allExits)}>
                {allExits ? 'Show fewer' : `Show all ${exits.length}`}
              </button>
            )}
          </>
        )}
      </div>

      {one && <RecentGames games={inScope} />}

      <div className="how-row">
        {pending > 0 && <span className="muted small">Looking up {pending} evaluation{pending === 1 ? '' : 's'}…</span>}
        {!pending && unknown.length > 0 && (
          <span className="muted small">
            The cloud doesn't know {unknown.length} of the evaluations.{' '}
            <button className="linklike" onClick={() => requestLocalEvals(unknown)}>
              Check {unknown.length === 1 ? 'it' : 'them'} with Stockfish
            </button>
          </span>
        )}
        <HowCounted label="Where does the evaluation come from?">
          From your side, as the game left your prep (after the move that left it, or at the end of your line): from the game's review, else
          Lichess's cloud analysis, else Stockfish when you ask.
        </HowCounted>
      </div>
    </div>
  );
}

/** The scope in two sentences. */
function Summary({ s }: { s: PrepStats }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="payoff-head">
        <span className="payoff-num">{pctOf(s.points / s.games)}</span>
        <span>
          your score in {s.games} game{s.games === 1 ? '' : 's'}. Your prep lasts to move {Math.ceil(s.avgBookPlies / 2) || 1} on average
          {s.avgEval !== undefined ? (
            <>
              , and you come out of it at <EvalText cp={s.avgEval} />
              {s.worse ? ` (clearly worse in ${s.worse})` : ''}
            </>
          ) : null}
          .
        </span>
      </div>
      <ExitBar s={s} wide />
      <div className="payoff-legend small">
        {EXITS.filter((k) => s.byKind[k]).map((k) => (
          <span key={k} title={kindHint(k)}>
            <span className={`payoff-swatch ${k}`} /> {EXIT_LABEL[k]} <b>{s.byKind[k]}</b>
            <span className="muted"> · scored {pctOf(s.pointsByKind[k] / s.byKind[k])}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function kindHint(k: Exit): string {
  switch (k) {
    case 'you-deviated':
      return 'You played something else where you had a move prepared';
    case 'opponent-deviated':
      return 'Your opponent played a move your lines have no answer to';
    case 'end-of-prep':
      return 'Your line ran out: the game went on past its last move';
    default:
      return 'The game ended while still in your lines';
  }
}

/** How the games left your prep, as one bar. */
export function ExitBar({ s, wide = false }: { s: PrepStats; wide?: boolean }) {
  return (
    <div className={`payoff-bar ${wide ? 'wide' : ''}`} aria-hidden="true">
      {EXITS.filter((k) => s.byKind[k]).map((k) => (
        <span key={k} className={`payoff-seg ${k}`} style={{ flexGrow: s.byKind[k] }} title={`${EXIT_LABEL[k]}: ${s.byKind[k]}`} />
      ))}
    </div>
  );
}

function EvalText({ cp }: { cp: number }) {
  return <b className={cp <= -CLEAR / 2 ? 'warn-text' : cp >= CLEAR / 2 ? 'good-text' : ''}>{fmtPawns(cp)}</b>;
}

/** One place games leave your lines: what happened there, and what to do. */
function ExitItem({ x, scope, chapters, onOpen }: { x: ExitGroup; scope: Scope; chapters: Chapter[]; onOpen: (sans: string[]) => void }) {
  const { gameRange } = useSettings();
  const n = x.games.length;
  const evals = x.games.map(evalOf).filter((e): e is NonNullable<typeof e> => !!e);
  const avg = evals.length ? evals.reduce((a, e) => a + yourCp(e, scope.color), 0) / evals.length : undefined;
  const chapter = scope.kind !== 'chapter' && x.chapterId ? chapters.find((c) => c.id === x.chapterId) : undefined;
  const line = formatLine(x.played ? [...x.path, x.played] : x.path);
  const gamesHref = href('games', { at: x.key, ...(x.played ? { move: x.played } : {}), color: scope.color, range: gameRange });
  const what =
    x.kind === 'you-deviated'
      ? `you played ${x.played} instead of ${x.expected?.join(' or ') || 'your move'}`
      : x.kind === 'opponent-deviated'
        ? 'no answer in your lines'
        : 'your line ends here';
  return (
    <li>
      <span className="todo-what">
        <span className="mono small">{line}</span>
        <span className="muted small">
          {what} · <a href={gamesHref}>{n} game{n === 1 ? '' : 's'}</a> · {pctOf(x.points / n)}
          {avg !== undefined && (
            <>
              {' '}
              · out at <EvalText cp={avg} />
            </>
          )}
          {chapter ? ` · ${chapter.name}` : ''}
        </span>
      </span>
      {x.kind === 'you-deviated' ? (
        <button
          className="small"
          title="Practice the line through this position now"
          onClick={() => navigate('train', { rep: x.chapterId ?? scope.color, mode: 'drill', at: x.key, t: String(Date.now()) })}
        >
          Drill
        </button>
      ) : x.kind === 'opponent-deviated' ? (
        <button className="small primary" title="Open the builder here to add your answer" onClick={() => onOpen([...x.path, x.played!])}>
          Answer
        </button>
      ) : (
        <button className="small" title="Open the end of your line in the builder to take it further" onClick={() => onOpen(x.path)}>
          Extend
        </button>
      )}
    </li>
  );
}

/** A chapter's latest games, each with how it left your prep. */
function RecentGames({ games }: { games: PrepGame[] }) {
  const latest = [...games].sort((a, b) => b.game.playedAt - a.game.playedAt).slice(0, FEW);
  return (
    <div className="col" style={{ gap: 6 }}>
      <h3 style={{ margin: 0 }}>Latest games</h3>
      <ul className="todo-list">
        {latest.map((g) => {
          const e = evalOf(g);
          const opp = g.game.userColor === 'white' ? g.game.black : g.game.white;
          const s = g.game.userScore;
          return (
            <li key={g.game.id}>
              <span className="todo-what">
                <a href={href(`games/${encodeURIComponent(g.game.id)}`, { ply: String(g.path.length) })}>
                  {s === 1 ? 'Won' : s === 0 ? 'Lost' : s === 0.5 ? 'Drew' : 'Played'} against {opp}
                </a>
                <span className="muted small">
                  {fmtDate(g.game.playedAt)} · {EXIT_LABEL[g.kind]} at move {Math.floor(g.path.length / 2) + 1}
                  {e && (
                    <>
                      {' '}
                      · out at <EvalText cp={yourCp(e, g.game.userColor)} />
                    </>
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
