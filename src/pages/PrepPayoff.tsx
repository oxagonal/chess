/**
 * The Repertoire tab's "In games" view: does your prep pay off? For the scope's chapters, from your
 * games (the Games tab's period): how many you played in each and how many you won, drew and lost (a
 * bar with the number of games in each part, lined up in a table as on Chessstalker),
 * how long your prep lasted, how it ended (you forgot it, they left it, your line ran out) and the
 * evaluation as you came out. Evaluations are White's, as everywhere (−0.7: Black better), shaded green
 * when that's good for you and red when it's bad. With what stands out, and the places your games
 * leave your lines, each with one thing to do.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useAllGraphs, useChapterGraphs, useRecentGames } from '../hooks';
import { useSettings } from '../db/settings';
import { colorName, type Scope } from '../db/scopes';
import { useOpeningIndex } from '../components/ChapterTree';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { catchAllOf, chapterPosition } from '../lib/chapters';
import { formatLine, type Color } from '../lib/chess';
import { rangeLabel } from '../lib/gameRange';
import {
  EXIT_LABEL,
  EXITS,
  exitGroups,
  fmtPawns,
  ownEval,
  prepGames,
  prepStats,
  verdictOf,
  wdlOf,
  wdlText,
  yourCp,
  CLEAR,
  type ChapterRef,
  type Exit,
  type ExitGroup,
  type PrepGame,
  type PrepStats,
  type Wdl,
} from '../lib/prepPayoff';
import type { Chapter } from '../lib/types';
import { knownEval, requestLocalEvals, usePrepEvals } from '../services/prepEvals';
import { href, navigate, openScope } from '../router';
import { agoShort, fmtDate } from '../components/ui';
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
      <Summary s={stats} color={scope.color} />
      {verdict && <div className={`payoff-verdict ${verdict.tone}`}>{verdict.text}.</div>}

      {!one && (
        <ResultsTable
          head="By chapter"
          rows={byChapter.map(({ id, chapter, games, stats: s }) => {
            const v = verdictOf(s);
            const last = Math.max(...games.map((g) => g.game.playedAt));
            const ago = agoShort(last);
            return {
              key: id ?? 'none',
              name: chapter ? (
                <button className="linklike payoff-name" onClick={() => openScope(chapter.id)} title="Open this chapter here: where its games leave your lines">
                  {chapter.name}
                </button>
              ) : (
                <span className="payoff-name" title="Games that left your prep on move 1, or in moves several chapters share before any one of them starts">
                  Before any chapter
                </span>
              ),
              games: games.length,
              wdl: s.wdl,
              sub: (
                <>
                  prep lasts to move {Math.ceil(s.avgBookPlies / 2) || 1}
                  {s.byKind['you-deviated'] > 0 && (
                    <>
                      {' '}
                      · <b className="warn-text">you forgot it in {s.byKind['you-deviated']}</b>
                    </>
                  )}
                  {s.avgEval !== undefined && (
                    <>
                      {' '}
                      · out at <EvalText cp={s.avgEval} color={scope.color} />
                    </>
                  )}
                  {' · '}
                  {ago === 'today' ? 'played today' : `last played ${ago} ago`}
                  {v && v.act !== 'drill' && <span className={`payoff-verdict ${v.tone}`}> · {v.text}</span>}
                </>
              ),
            };
          })}
        />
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
        <HowCounted label="What do the colors mean?">
          The bars are your games, with how many in each part: won in green, drawn in light gray, lost in red. Evaluations are White's, as on Lichess and Chess.com and
          everywhere else in the app: + is good for White, − good for Black. The shading says how it is for you: green when you're clearly
          better (0.4 or more), red when you're clearly worse, none when it's about level. Each is taken where the game left your prep (after
          the move that left it, or at the end of your line), from the game's review, else Lichess's cloud analysis, else Stockfish when you ask.
        </HowCounted>
      </div>
    </div>
  );
}

/** How each way of leaving your prep reads as a row. */
const EXIT_ROW: Record<Exit, string> = {
  'you-deviated': 'You forgot your move',
  'opponent-deviated': 'They left your lines',
  'end-of-prep': 'Your line ended',
  'still-in-book': 'In book to the end',
};

/**
 * Your games won · drawn · lost as one bar with the number of games in each part (as Chessstalker
 * shows them, but counts rather than percentages): deep green, a light draw, wine — validated for
 * color blindness on the panel, the numbers inside doing the rest. A part too narrow for its number
 * leaves it to the tooltip. `big`: the scope's own bar.
 */
export function ResultsBar({ wdl, big = false }: { wdl: Wdl; big?: boolean }) {
  const n = wdl.won + wdl.drawn + wdl.lost || 1;
  const parts = (['won', 'drawn', 'lost'] as const).filter((k) => wdl[k] > 0);
  return (
    <span className={`results-bar${big ? ' big' : ''}`} role="img" aria-label={wdlText(wdl)} title={`Won ${wdl.won} · drawn ${wdl.drawn} · lost ${wdl.lost}`}>
      {parts.map((k) => {
        const share = wdl[k] / n;
        const fits = share >= 0.06 * String(wdl[k]).length + 0.02;
        return (
          <span key={k} className={k} style={{ flexGrow: wdl[k] }}>
            {fits ? wdl[k] : ''}
          </span>
        );
      })}
    </span>
  );
}

/** What the bar's colors are: won, drawn, lost. */
export function WdlKey() {
  return (
    <span className="wdl-legend">
      {(['won', 'drawn', 'lost'] as const).map((k) => (
        <span key={k}>
          <span className={`wdl-dot ${k}`} />
          {k}
        </span>
      ))}
    </span>
  );
}

interface ResultsRow {
  key: string;
  name: ReactNode;
  title?: string;
  wdl: Wdl;
  games: number;
  /** A line under it: how long the prep lasts, the evaluation, what stands out. */
  sub?: ReactNode;
}

/** Rows of games with their results, the bars lined up in one column (a table, as on Chessstalker). */
function ResultsTable({ head, rows }: { head: string; rows: ResultsRow[] }) {
  return (
    <div className="rt" role="table" aria-label={head}>
      <h3 className="rt-title">{head}</h3>
      <div className="rt-row rt-head" role="row">
        <span role="columnheader" />
        <span role="columnheader" className="num">
          Games
        </span>
        <span role="columnheader" className="rt-bar-head">
          Won · Drawn · Lost
        </span>
      </div>
      {rows.map((r) => (
        <div className="rt-row" role="row" key={r.key} title={r.title}>
          <span className="rt-name" role="cell">
            {r.name}
          </span>
          <span className="num" role="cell">
            {r.games.toLocaleString()}
          </span>
          <span role="cell">
            <ResultsBar wdl={r.wdl} />
          </span>
          {r.sub && <div className="rt-sub muted small">{r.sub}</div>}
        </div>
      ))}
    </div>
  );
}

/** The scope's games: won, drawn and lost; how long the prep lasts; how the games left it. */
function Summary({ s, color }: { s: PrepStats; color: Color }) {
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 8 }}>
        <div className="payoff-head">
          <span className="payoff-num">{s.games}</span>
          <span>
            game{s.games === 1 ? '' : 's'} in your lines: <b>{s.wdl.won}</b> won, <b>{s.wdl.drawn}</b> drawn, <b>{s.wdl.lost}</b> lost
          </span>
        </div>
        <ResultsBar wdl={s.wdl} big />
        <WdlKey />
      </div>
      <div className="small">
        Your prep lasts to move <b>{Math.ceil(s.avgBookPlies / 2) || 1}</b> on average
        {s.avgEval !== undefined ? (
          <>
            , and you come out of it at <EvalText cp={s.avgEval} color={color} /> on average
            {s.worse ? ` (clearly worse in ${s.worse})` : ''}
          </>
        ) : null}
        .
      </div>
      <ResultsTable
        head="How they left your prep"
        rows={EXITS.filter((k) => s.byKind[k]).map((k) => ({ key: k, name: EXIT_ROW[k], title: kindHint(k), games: s.byKind[k], wdl: s.wdlByKind[k] }))}
      />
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

/**
 * An evaluation as everywhere else (White's: −0.7 is Black better), shaded for you: green when you're
 * clearly better, red when clearly worse. `cp` is from your side; `color` is yours.
 */
function EvalText({ cp, color }: { cp: number; color: Color }) {
  const tone = cp <= -CLEAR / 2 ? 'bad' : cp >= CLEAR / 2 ? 'good' : 'level';
  const how = tone === 'good' ? 'good for you' : tone === 'bad' ? 'bad for you' : 'about level';
  return (
    <b className={`eval-chip ${tone}`} title={`White's view, as on Lichess (+ White better, − Black better): ${how}`}>
      {fmtPawns(color === 'white' ? cp : -cp)}
    </b>
  );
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
          {what} · <a href={gamesHref}>{n} game{n === 1 ? '' : 's'}</a> ({wdlText(wdlOf(x.games))})
          {avg !== undefined && (
            <>
              {' '}
              · out at <EvalText cp={avg} color={scope.color} />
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
                      · out at <EvalText cp={yourCp(e, g.game.userColor)} color={g.game.userColor} />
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
