/**
 * The Repertoire tab's "In games" view: does your prep pay off? For the scope's chapters, from your
 * games (the Games tab's period): how many you played and how they went (a bar in the explorer's
 * colors, White's wins · draws · Black's wins, with the number of games in each part), how long your
 * prep lasted, how it ended (you forgot it, they left it, your line ran out) and the evaluation as you
 * came out. Evaluations are White's, as everywhere (−0.7: Black better), shaded green when that's good
 * for you and red when it's bad. A card per chapter with all of that, its position on a small board
 * and its moves at your level (Weighed: score against the average, the engine's check, how much to
 * know, recall), then the places your games leave your lines, each with one thing to do.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useAllGraphs, useChapterGraphs, useRecentGames } from '../hooks';
import { MiniBoard } from '../components/MiniBoard';
import { useSettings } from '../db/settings';
import { colorName, type Scope } from '../db/scopes';
import { useOpeningIndex } from '../components/ChapterTree';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { catchAllOf, chapterPosition } from '../lib/chapters';
import { formatLine, posFromFen, startPos, type Color } from '../lib/chess';
import type { RepGraph } from '../lib/graph';
import { rangeLabel } from '../lib/gameRange';
import {
  depthCheck,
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
  type DepthCheck,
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
import { LevelText, QualityFacts, type ChapterWeighed, type WeighedData } from './Weighed';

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

export function PrepPayoff({
  scope,
  chapters,
  all,
  weighed,
  onOpen,
}: {
  scope: Scope;
  chapters: Chapter[];
  all: PrepGame[] | undefined;
  /** The chapters' moves at your level, for their cards. */
  weighed?: WeighedData;
  onOpen: (sans: string[]) => void;
}) {
  const { gameRange, lichessToken } = useSettings();
  const [allExits, setAllExits] = useState(false);
  const inScope = useMemo(() => all && prepInScope(all, scope), [all, scope]);
  // The positions to look up: those without the game's own evaluation.
  const keys = useMemo(() => [...new Set((inScope ?? []).filter((g) => g.outKey && !ownEval(g)).map((g) => g.outKey!))], [inScope]);
  const { version, pending } = usePrepEvals(keys);
  const stats = useMemo(() => (inScope ? prepStats(inScope, evalOf) : undefined), [inScope, version]);
  const graphs = useChapterGraphs();
  const names = useOpeningIndex();
  // A card for each of the scope's chapters (with games or not), and for the games that left before any.
  const byChapter = useMemo(() => {
    if (!inScope) return [];
    const by = new Map<string | undefined, PrepGame[]>();
    for (const c of chapters) if (scope.chapterIds.includes(c.id) && graphs?.get(c.id)?.size) by.set(c.id, []);
    for (const g of inScope) by.set(g.chapterId, [...(by.get(g.chapterId) ?? []), g]);
    const order = (id?: string) => (id ? chapters.findIndex((c) => c.id === id) : -1);
    const rank = (s?: PrepStats) => ({ bad: 0, warn: 1, good: 2 })[(s && verdictOf(s)?.tone) || 'good'];
    return [...by]
      .map(([id, games]) => {
        const chapter = chapters.find((c) => c.id === id);
        const graph = id ? graphs?.get(id) : undefined;
        // The position that defines the chapter's opening (its board on the card).
        const at = chapter && graph?.size ? chapterPosition(graph, names, chapter.name) : undefined;
        return {
          id,
          chapter,
          games,
          stats: games.length ? prepStats(games, evalOf) : undefined,
          pos: (at && posFromFen(at.key)) ?? startPos(),
          lastMove: at?.moves.at(-1)?.uci,
          depth: graph?.size && games.length ? depthCheck(graph, games) : undefined,
        };
      })
      // What needs work first (you forgot it, you come out worse), then the rest by games played.
      .sort((a, b) => rank(a.stats) - rank(b.stats) || b.games.length - a.games.length || order(a.id) - order(b.id));
  }, [inScope, chapters, scope, graphs, names, version]);
  // The places to work on: those still open in your lines (not the ones you've answered since).
  const exits = useMemo(() => (inScope ? exitGroups(inScope.filter((g) => !g.answeredSince)) : []), [inScope]);
  const answered = inScope?.filter((g) => g.answeredSince).length ?? 0;
  const title = (
    <div className="row">
      <h2 style={{ margin: 0 }}>In your games</h2>
      <span className="spacer" />
      <GameRangeSelect count={inScope?.length} />
    </div>
  );
  if (!inScope || !stats) return <div className="panel col view-panel results">{title}<div className="muted small">…</div></div>;
  const one = scope.kind === 'chapter';
  const cards = !one && byChapter.length > 0 && (
    <div className="col" style={{ gap: 6 }}>
      <h3 style={{ margin: 0 }}>By chapter</h3>
      <div className="chapter-cards">
        {byChapter.map((c) => (
          <ChapterCard key={c.id ?? 'none'} {...c} color={scope.color} weighed={c.id ? weighed?.byChapter.get(c.id) : undefined} />
        ))}
      </div>
    </div>
  );
  // The scope's moves at your level: the whole color's score, or one chapter's facts as on its card.
  const ownWeighed = one && scope.chapterIds[0] ? weighed?.byChapter.get(scope.chapterIds[0]) : undefined;
  const level = weighed && !weighed.waiting && (
    <>
      {ownWeighed ? (
        <QualityFacts c={ownWeighed} />
      ) : (
        !one && (
          <div className="small">
            All your {colorName(scope.color)} chapters: <LevelText w={weighed.overall} /> at your level
          </div>
        )
      )}
      {/* (Asked about Lichess only where it isn't connected: connected, the gap is rare positions or lookups still to come.) */}
      {weighed.noData && (
        <div className="muted small">
          {lichessToken
            ? 'Some chapters have no games at your level to compare with yet (a rare position, or still being looked up).'
            : 'Some positions have no results at your level yet: connect Lichess (Settings → Accounts) for its explorer.'}
        </div>
      )}
    </>
  );
  if (!inScope.length)
    return (
      <div className="panel col view-panel results" style={{ gap: 12 }}>
        {title}
        <div className="muted small">
          No {colorName(scope.color)} games in these lines {rangeLabel(gameRange).toLowerCase()}. Sync your games on the <a href={href('games')}>Games</a> tab,
          or pick a longer period.
        </div>
        {level}
        {cards}
      </div>
    );

  const unknown = keys.filter((k) => knownEval(k) === null);
  const verdict = one ? verdictOf(stats) : undefined;
  const shownExits = allExits ? exits : exits.slice(0, FEW);

  return (
    <div className="panel col payoff view-panel results" style={{ gap: 12 }} id="map-games">
      {title}
      <Summary s={stats} color={scope.color}>
        {level}
      </Summary>
      {verdict && <div className={`payoff-verdict ${verdict.tone}`}>{verdict.text}.</div>}

      {cards}

      <div className="col" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Where they leave your lines</h3>
        {!exits.length ? (
          <div className="muted small">{answered ? "You've answered every place your games left your lines." : 'Every game stayed in your prep to the end.'}</div>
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
        {answered > 0 && exits.length > 0 && (
          <div className="muted small">
            Not listed: {answered} game{answered === 1 ? '' : 's'} that left your lines where you've added your answer since.
          </div>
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
        <HowCounted label="How is this counted?">
          <b>Prep ended</b>: how each game left your lines. <i>You forgot</i>: you played something else where you had a move (you don't know
          it yet). <i>They left</i>: your opponent played a move your lines had no answer to. <i>Line ended</i>: the game went on past your
          line's last move. <i>In book</i>: the game ended still in your lines. Each game is checked against your lines as they were when you
          played it, so answering a move after the game doesn't turn that game into one where you forgot; the places you've answered since
          are left out of the list to work on. <b>The bars</b> are your games in the explorer's colors, with how many in each part: White's
          wins in white, draws in gray, Black's wins in black (so your wins are the white part in a White chapter, the black part in a Black
          one). <b>Out at</b>: the evaluation where the game left your prep (after the move that left it, or at the end of your line), from
          the game's review, else Lichess's cloud analysis, else Stockfish when you ask. It's White's, as on Lichess and Chess.com and
          everywhere else in the app (+ good for White, − good for Black), shaded green when you're clearly better (0.4 or more) and red
          when you're clearly worse: red where they left your lines means they knew more than you there.
        </HowCounted>
      </div>
    </div>
  );
}

/** The bar's parts in the explorer's order (White's wins, draws, Black's wins), each in your terms. */
const PARTS: Record<Color, readonly (readonly ['white' | 'draw' | 'black', keyof Wdl])[]> = {
  white: [['white', 'won'], ['draw', 'drawn'], ['black', 'lost']],
  black: [['white', 'lost'], ['draw', 'drawn'], ['black', 'won']],
};

/**
 * Your games as one bar in the explorer's colors and order: White's wins in white, draws in gray,
 * Black's wins in black (your wins are the white part in a White chapter, the black part in a Black
 * one), with the number of games inside each part. A part too narrow for its number leaves it to the
 * tooltip. `big`: the scope's own bar.
 */
export function ResultsBar({ wdl, color, big = false }: { wdl: Wdl; color: Color; big?: boolean }) {
  const n = wdl.won + wdl.drawn + wdl.lost || 1;
  return (
    <span className={`results-bar${big ? ' big' : ''}`} role="img" aria-label={wdlText(wdl)} title={`Won ${wdl.won} · drawn ${wdl.drawn} · lost ${wdl.lost}`}>
      {PARTS[color]
        .filter(([, k]) => wdl[k] > 0)
        .map(([part, k]) => {
          const fits = wdl[k] / n >= 0.06 * String(wdl[k]).length + 0.02;
          return (
            <span key={part} className={part} style={{ flexGrow: wdl[k] }}>
              {fits ? wdl[k] : ''}
            </span>
          );
        })}
    </span>
  );
}

/** What the bar's colors are, in your terms: won, drawn, lost (lost, drawn, won for Black). */
export function WdlKey({ color }: { color: Color }) {
  return (
    <span className="wdl-legend">
      {PARTS[color].map(([part, k]) => (
        <span key={part}>
          <span className={`wdl-dot ${part}`} />
          {k}
        </span>
      ))}
    </span>
  );
}

const barHead = (color: Color) => PARTS[color].map(([, k]) => k[0].toUpperCase() + k.slice(1)).join(' · ');

interface ResultsRow {
  key: string;
  name: ReactNode;
  title?: string;
  wdl: Wdl;
  games: number;
  /** The evaluation coming out (with `out`). */
  out?: ReactNode;
}

/**
 * Rows of games with their results: one line each, the bars lined up in one column. `out`: a column
 * for the evaluation coming out. `compact`: smaller, inside a chapter's card.
 */
function ResultsTable({ head, rows, color, out = false, compact = false }: { head: string; rows: ResultsRow[]; color: Color; out?: boolean; compact?: boolean }) {
  return (
    <div className={`rt${out ? ' with-out' : ''}${compact ? ' compact' : ''}`} role="table" aria-label={head}>
      <div className="rt-row rt-head" role="row">
        <h3 role="columnheader">{head}</h3>
        <span role="columnheader" className="num">
          Games
        </span>
        {out && (
          <span role="columnheader" className="rt-out">
            Out at
          </span>
        )}
        <span role="columnheader" className="rt-bar-head">
          {barHead(color)}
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
          {out && (
            <span className="rt-out" role="cell">
              {r.out}
            </span>
          )}
          <span role="cell">
            <ResultsBar wdl={r.wdl} color={color} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Each way of leaving your prep, in a few words, and its evaluation coming out (none for in book to the end). */
const outCell = (s: PrepStats, k: Exit, color: Color): ReactNode =>
  k === 'still-in-book' ? '' : s.evalByKind[k] !== undefined ? <EvalText cp={s.evalByKind[k]!} color={color} /> : <span className="muted">—</span>;

/** How each way of leaving your prep reads on a chapter's card. */
const EXIT_SHORT: Record<Exit, string> = {
  'you-deviated': 'You forgot',
  'opponent-deviated': 'They left',
  'end-of-prep': 'Line ended',
  'still-in-book': 'In book',
};

/**
 * Everything about a chapter on one card: its position on a small board, its games and how they went,
 * how long the prep lasts, the evaluation coming out of it, when you last played it, how the games left
 * it, its moves at your level (score against the average, the engine's check, how much to know,
 * recall), and what stands out.
 */
function ChapterCard({
  chapter,
  games,
  stats: s,
  pos,
  lastMove,
  color,
  weighed: w,
  depth,
}: {
  chapter?: Chapter;
  games: PrepGame[];
  stats?: PrepStats;
  pos: ReturnType<typeof startPos>;
  lastMove?: string;
  color: Color;
  weighed?: ChapterWeighed;
  depth?: DepthCheck;
}) {
  const { gameRange } = useSettings();
  const v = s && verdictOf(s);
  const open = chapter ? () => openScope(chapter.id) : undefined;
  const tip = chapter ? 'Open this chapter here: how long your prep lasts, where its games leave your lines' : undefined;
  return (
    <div className="chapter-card">
      {open ? (
        <button className="cc-board" data-count="Open a chapter" onClick={open} title={tip} aria-label={`Open ${chapter!.name}`}>
          <MiniBoard pos={pos} orientation={color} lastMove={lastMove} size="fill" />
        </button>
      ) : (
        <span className="cc-board">
          <MiniBoard pos={pos} orientation={color} size="fill" />
        </span>
      )}
      <div className="cc-head">
        <div className="cc-title">
          {open ? (
            <button className="linklike cc-name" data-count="Open a chapter" onClick={open} title={tip}>
              {chapter!.name}
            </button>
          ) : (
            <span className="cc-name" title="Games that left your prep on move 1, or in moves several chapters share before any one of them starts">
              Before any chapter
            </span>
          )}
          {games.length > 0 && (
            <span className="cc-games">
              <b>{games.length}</b> game{games.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {s ? <ResultsBar wdl={s.wdl} color={color} /> : <span className="muted small">No games in it {rangeLabel(gameRange).toLowerCase()}</span>}
        {s && (
          <dl className="cc-facts">
            <div>
              <dt>Prep to</dt>
              <dd>move {Math.ceil(s.avgBookPlies / 2) || 1}</dd>
            </div>
            {depth && (
              <div title="Where the chapter's lines end (the middle one)">
                <dt>Lines to</dt>
                <dd>move {depth.lineMove}</dd>
              </div>
            )}
            <div>
              <dt>Last</dt>
              <dd>{agoShort(Math.max(...games.map((g) => g.game.playedAt)))}</dd>
            </div>
          </dl>
        )}
      </div>
      <div className="cc-rest">
        {s && (
          <ResultsTable
            compact
            out
            head="Prep ended"
            color={color}
            rows={EXITS.filter((k) => s.byKind[k]).map((k) => ({
              key: k,
              name: <span className={k === 'you-deviated' ? 'forgot' : undefined}>{EXIT_SHORT[k]}</span>,
              title: kindHint(k),
              games: s.byKind[k],
              wdl: s.wdlByKind[k],
              out: outCell(s, k, color),
            }))}
          />
        )}
        {w && <QualityFacts c={w} />}
        {v && <div className={`payoff-verdict small ${v.tone}`}>{v.text}</div>}
        {depth?.tooDeep && <div className="payoff-verdict small warn">{depthText(depth)}</div>}
      </div>
    </div>
  );
}

const depthText = (d: DepthCheck) =>
  `Your lines go to about move ${d.lineMove}, but your games leave them around move ${d.leaveMove}. What they play early is worth more than going deeper.`;

/** A chapter's lines go far past where its games leave them (see depthCheck): said on its page. */
export function DepthNote({ graph, games }: { graph: RepGraph; games: readonly PrepGame[] }) {
  const d = useMemo(() => depthCheck(graph, games), [graph, games]);
  if (!d?.tooDeep) return null;
  return (
    <div className="panel depth-note small">
      {depthText(d)} <span className="muted">(The middle of {d.games} games that left your lines.)</span>
    </div>
  );
}

/** The scope's games: won, drawn and lost; how long the prep lasts; how the games left it. */
function Summary({ s, color, children }: { s: PrepStats; color: Color; children?: ReactNode }) {
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 6 }}>
        <ResultsBar wdl={s.wdl} color={color} big />
        <WdlKey color={color} />
      </div>
      <div className="col" style={{ gap: 4 }}>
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
        {children}
      </div>
      <ResultsTable
        head="Prep ended"
        color={color}
        out
        rows={EXITS.filter((k) => s.byKind[k]).map((k) => ({
          key: k,
          name: <span className={k === 'you-deviated' ? 'forgot' : undefined}>{EXIT_SHORT[k]}</span>,
          title: kindHint(k),
          games: s.byKind[k],
          wdl: s.wdlByKind[k],
          out: outCell(s, k, color),
        }))}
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
