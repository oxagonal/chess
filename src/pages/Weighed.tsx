/**
 * Your moves at your level (the Repertoire tab's In games view): per chapter, how you'd score with your choices at
 * your level against the database's average from where the chapter starts, the moves the engine says
 * give up the most (each one you can mark as played on purpose), how much there is to know and how
 * much you've learned, how well you actually recall it, and how it's gone in your games. Tradeoffs side
 * by side, not a grade: see lib/tradeoffs.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { colorName, type Scope } from '../db/scopes';
import { useCards } from '../hooks';
import { HowCounted } from '../components/HowCounted';
import { OnPurposeToggle, pctScore } from '../components/Weigh';
import { cardIdOf, chapterPosition } from '../lib/chapters';
import { formatLine, moveNumberPrefix, START_KEY } from '../lib/chess';
import { oneIn } from '../lib/coverage';
import type { RepGraph } from '../lib/graph';
import { wdlOf, wdlText, type PrepGame } from '../lib/prepPayoff';
import { isNew } from '../lib/srs';
import { givenUp, NOTABLE_LOSS, recallRate, scoreFor, shrink, weighFrom, yourCommonMoves, type Weighed, type YourMoveAt } from '../lib/tradeoffs';
import type { Chapter, CoverageResult, RepMove } from '../lib/types';
import { lichessParams } from '../services/coverage';
import { paramsLabel } from '../services/explorer';
import { knownLoss, prefetchResults, resultsLookup, useMoveLosses } from '../services/tradeoffs';
import { openScope } from '../router';
import type { MapData } from './RepertoireMap';

/** Recall is counted over this many days of reviews. */
const RECALL_DAYS = 90;
/** The moves that give up the most: this many shown, the rest on demand. */
const FEW = 5;

interface Row {
  chapter: Chapter;
  graph: RepGraph;
  /** Where the chapter starts (its opening's position). */
  anchor: string;
  reach?: number;
  /** Its goal: the overall one, or 1 in N of its own games if that goes deeper. */
  threshold: number;
  /** Your moves in it that come up that often, likeliest first. */
  moves: YourMoveAt[];
}

interface Walked {
  /** Your expected score through your lines, and the database's average from the same position. */
  score?: number;
  average?: number;
  weighed?: Weighed;
}

export function LinesWeighed({
  data,
  scope,
  chapters,
  graph,
  prepGames,
  onOpen,
}: {
  data: MapData;
  scope: Scope;
  chapters: Chapter[];
  /** The scope's chapters as one graph. */
  graph?: RepGraph;
  prepGames?: PrepGame[];
  onOpen: (sans: string[], tab?: 'explorer' | 'moves') => void;
}) {
  const settings = useSettings();
  const run: CoverageResult | undefined = data.cov ?? data.gapRun;
  const color = scope.color;
  const cards = useCards();
  const since = useMemo(() => Date.now() - RECALL_DAYS * 86400_000, []);
  const logs = useLiveQuery(() => db.reviewLog.where('reviewedAt').aboveOrEqual(since).filter((l) => l.color === color && l.source !== 'learn').toArray(), [color, since]);
  const learned = useMemo(() => new Set((cards ?? []).filter((c) => !isNew(c)).map((c) => c.id)), [cards]);
  const isLearned = (m: RepMove) => learned.has(cardIdOf(m));

  const rows = useMemo<Row[]>(() => {
    if (!run || !data.graphs) return [];
    return chapters
      .filter((c) => scope.chapterIds.includes(c.id) && !!data.graphs!.get(c.id)?.size)
      .map((chapter) => {
        const g = data.graphs!.get(chapter.id)!;
        const anchor = chapterPosition(g, data.names, chapter.name).key;
        const reach = run.probs[anchor];
        const own = settings.chapterOneInN > 0 && reach ? reach / settings.chapterOneInN : Infinity;
        const threshold = Math.min(run.threshold, own);
        return { chapter, graph: g, anchor, reach, threshold, moves: yourCommonMoves(g, run.probs, threshold, anchor) };
      });
  }, [run, data.graphs, data.names, chapters, scope, settings.chapterOneInN]);

  // Every move checked with the engine, likeliest first (each once: chapters share positions).
  const toCheck = useMemo(() => {
    const seen = new Set<string>();
    return rows
      .flatMap((r) => r.moves)
      .sort((a, b) => b.prob - a.prob)
      .filter((m) => !seen.has(`${m.move.fromKey}#${m.move.uci}`) && !!seen.add(`${m.move.fromKey}#${m.move.uci}`))
      .map((m) => ({ fromKey: m.move.fromKey, uci: m.move.uci }));
  }, [rows]);
  const { pending, version } = useMoveLosses(toCheck);
  const lossAt = (m: YourMoveAt) => knownLoss(m.move.fromKey, m.move.uci);

  // The walks through each chapter's lines (and the whole scope's): from the explorer's cache, mostly.
  const [walked, setWalked] = useState<{ sig: string; by: Map<string, Walked>; noData: boolean }>();
  const sig = `${run?.computedAt}|${rows.map((r) => `${r.chapter.id}:${r.graph.size}`).join()}|${graph?.size}|${learned.size}`;
  useEffect(() => {
    if (!run || !settings.loaded) return;
    const ctrl = new AbortController();
    (async () => {
      if (graph) await prefetchResults(settings, graph.reachableKeys());
      const lookup = resultsLookup(settings, { signal: ctrl.signal, budget: 60, priority: 'low' });
      const by = new Map<string, Walked>();
      let noData = false;
      const walk = async (id: string, g: RepGraph, from: string, reach: number, threshold: number) => {
        const here = await lookup(from);
        if (!here || here.total <= 0) {
          noData = true;
          by.set(id, {});
          return;
        }
        const average = shrink(scoreFor(here, color), here.total, 0.5);
        const weighed = await weighFrom(g, from, lookup, { color, reach, threshold, prior: average, isLearned, signal: ctrl.signal });
        by.set(id, { score: weighed.score, average, weighed });
        if (!ctrl.signal.aborted) setWalked({ sig, by: new Map(by), noData });
      };
      try {
        if (scope.kind !== 'chapter' && graph) await walk('*', graph, START_KEY, 1, run.threshold);
        for (const r of rows) await walk(r.chapter.id, r.graph, r.anchor, r.reach ?? run.threshold * 50, r.threshold);
        if (!ctrl.signal.aborted) setWalked({ sig, by: new Map(by), noData });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') console.warn(e);
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, settings.loaded, lichessParams(settings).ratings.join(), lichessParams(settings).speeds.join()]);
  // (While it's worked out again after an edit, the last one shows.)
  const by = walked?.by;

  const level = paramsLabel(lichessParams(settings));
  const recallOf = (g: RepGraph) => {
    if (!logs) return undefined;
    const ids = new Set([...g.byId.values()].filter((m) => m.mine).map(cardIdOf));
    const mine = logs.filter((l) => ids.has(l.cardId));
    return mine.length >= 10 ? { right: Math.round(recallRate(mine)! * mine.length), n: mine.length } : undefined;
  };
  const gamesOf = (id: string) => {
    const games = prepGames?.filter((g) => g.chapterId === id && g.game.userColor === color);
    if (!games?.length) return undefined;
    return { n: games.length, wdl: wdlOf(games) };
  };

  // The moves that give up the most, across the scope: how much, times how often (each once).
  const flagged = useMemo(() => {
    const seen = new Set<string>();
    const out: (YourMoveAt & { loss: number; chapter: Chapter })[] = [];
    for (const r of rows)
      for (const m of r.moves) {
        const loss = lossAt(m);
        const id = `${m.move.fromKey}#${m.move.san}`;
        if (loss === undefined || loss === null || loss < NOTABLE_LOSS || seen.has(id)) continue;
        seen.add(id);
        out.push({ ...m, loss, chapter: r.chapter });
      }
    return out.sort((a, b) => b.loss * b.prob - a.loss * a.prob);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, version]);
  const [showAll, setShowAll] = useState(false);
  const [showPurpose, setShowPurpose] = useState(false);
  const notPurpose = flagged.filter((m) => !m.move.onPurpose);
  const purpose = flagged.filter((m) => m.move.onPurpose);

  if (!run) return <div className="muted small">Waiting for a coverage run of your {colorName(color)} chapters (it updates by itself).</div>;
  if (!rows.length) return <div className="muted small">No lines here yet.</div>;

  const overall = by?.get('*');
  const one = scope.kind === 'chapter';
  // Against the average from the same position: an arrow and a word as well as a color.
  const diff = (w?: Walked) => {
    if (w?.score === undefined || w.average === undefined) return null;
    // In whole percentage points: "0.7 above" read like an evaluation.
    const d = Math.round(w.score * 100) - Math.round(w.average * 100);
    return d === 0 ? (
      <span className="muted"> · about the average ({pctScore(w.average)})</span>
    ) : (
      <>
        {' '}
        <b className={`delta ${d > 0 ? 'up' : 'down'}`}>
          {d > 0 ? '▲' : '▼'} {Math.abs(d)}% {d > 0 ? 'above' : 'below'}
        </b>
        <span className="muted"> the average of {pctScore(w.average)}</span>
      </>
    );
  };

  const moveRow = (m: (typeof flagged)[number]) => (
    <li key={`${m.move.fromKey}#${m.move.san}`} className="weighed-move">
      <button className="linklike mono" title="Open the position, with the explorer, where you play it" onClick={() => onOpen(m.path, 'explorer')}>
        {m.path.length > 4 ? '… ' : ''}
        {m.path.length ? `${formatLine(m.path.slice(-4), m.path.length - Math.min(4, m.path.length))} ` : ''}
        <b>
          {moveNumberPrefix(m.path.length, true)} {m.move.san}
        </b>
      </button>
      <span className="muted small">
        {' '}
        gives up {(m.loss / 100).toFixed(1)} · comes up {m.prob >= 1 / 1.05 ? 'every game' : `in ${oneIn(m.prob)} games`}
        {!one && ` · ${m.chapter.name}`}
      </span>{' '}
      <OnPurposeToggle move={m.move} compact />
    </li>
  );

  return (
    <div className="col weighed" style={{ gap: 10 }}>
      {!one && overall?.score !== undefined && (
        <div className="small">
          All {scope.kind === 'color' ? `your ${colorName(color)} chapters` : `of “${scope.name}”`}: <b>{pctScore(overall.score)}</b> at your level
          {diff(overall)}
          {overall.weighed && (
            <span className="muted">
              {' '}
              · {overall.weighed.know.toLocaleString()} moves to know, {overall.weighed.learned.toLocaleString()} learned
            </span>
          )}
        </div>
      )}
      {walked?.noData && <div className="muted small">Some positions have no results at your level yet (is your Lichess account connected?).</div>}
      <ul className="payoff-list">
        {rows.map((r) => {
          const w = by?.get(r.chapter.id);
          const engine = givenUp(r.moves.map((m) => ({ ...m, loss: lossAt(m) })));
          const recall = recallOf(r.graph);
          const games = gamesOf(r.chapter.id);
          return (
            <li key={r.chapter.id}>
              <div className="row payoff-row-head">
                {one ? (
                  <span className="payoff-name">{r.chapter.name}</span>
                ) : (
                  <button className="linklike payoff-name" onClick={() => openScope(r.chapter.id)} title="Open this chapter here">
                    {r.chapter.name}
                  </button>
                )}
                <span className="spacer" />
                <span className="small" title={`Your expected score through your lines from where the chapter starts, against ${level}; the average is everyone's from there`}>
                  {w?.score !== undefined ? <b>{pctScore(w.score)}</b> : <span className="muted">{w ? '—' : '…'}</span>}
                  {diff(w)}
                </span>
              </div>
              <div className="muted small weighed-sub">
                <span title="Your moves checked with Lichess's cloud analysis: those giving up 0.4 or more against the engine's best">
                  Engine{' '}
                  {engine.notable ? (
                    <b className="warn-text">
                      ! {engine.notable} move{engine.notable === 1 ? '' : 's'} give{engine.notable === 1 ? 's' : ''} up 0.4 or more
                      {engine.worst >= 50 ? ` (the most: ${(engine.worst / 100).toFixed(1)})` : ''}
                    </b>
                  ) : engine.checked ? (
                    <b className="good-text">✓ nothing gives up much</b>
                  ) : (
                    'checking…'
                  )}
                  {engine.onPurpose > 0 && `, ${engine.onPurpose} on purpose`}
                  {engine.checked > 0 && engine.checked < r.moves.length && ` (${engine.checked} of ${r.moves.length} checked)`}
                </span>
                <span title="Your moves in it that come up at least as often as its goal, and how many you've learned; open: replies still without an answer">
                  To know{' '}
                  {w?.weighed ? (
                    <>
                      <b>{w.weighed.know}</b> ({w.weighed.learned} learned{w.weighed.open ? `, ${w.weighed.open} open` : ''})
                    </>
                  ) : (
                    '…'
                  )}
                </span>
                {recall && (
                  <span title={`Answers right (not Again) in your reviews of its moves, the last ${RECALL_DAYS} days`}>
                    Recalled <b>{recall.right}</b> of {recall.n} reviews
                  </span>
                )}
                {games && (
                  <span title="Your games played in it (In your games, above)">
                    Your games <b>{games.n}</b>: {wdlText(games.wdl)}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="col" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Moves that give up the most</h3>
        {!notPurpose.length ? (
          <div className="muted small">
            {pending ? `Checking your moves with Lichess's cloud analysis: ${pending.toLocaleString()} to go…` : 'None of your moves gives up 0.4 or more, by the engine.'}
            {purpose.length > 0 && ` (${purpose.length} you play on purpose.)`}
          </div>
        ) : (
          <>
            <ul className="todo-list">{(showAll ? notPurpose : notPurpose.slice(0, FEW)).map(moveRow)}</ul>
            <div className="row" style={{ gap: 12 }}>
              {notPurpose.length > FEW && (
                <button className="linklike small" onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show fewer' : `Show all ${notPurpose.length}`}
                </button>
              )}
              {pending > 0 && <span className="muted small">Checking {pending.toLocaleString()} more…</span>}
            </div>
          </>
        )}
        {purpose.length > 0 && notPurpose.length > 0 && (
          <button className="linklike small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowPurpose(!showPurpose)}>
            {showPurpose ? 'Hide' : 'Show'} the {purpose.length} you play on purpose
          </button>
        )}
        {showPurpose && notPurpose.length > 0 && <ul className="todo-list">{purpose.map(moveRow)}</ul>}
      </div>

      <div className="how-row">
        <HowCounted>
          Side by side on purpose, not one grade: a line can score well at your level and give up evaluation (a gambit), or be sound and take
          twice the moves to know. <b>At your level</b>: the score you'd expect (wins plus half the draws, as in the explorer) against {level}, from where each chapter starts, following your lines (your
          moves as often as you play each, their replies as often as the database has them) and the database's result where your lines end or get
          rarer than your goal; small samples are pulled toward the average. The average is everyone's result from the same position. <b>Engine</b>:
          your moves in positions that come up at least as often as your goal, checked with Lichess's cloud analysis against its best move (a tenth of a
          pawn counts as equal, and +5 counts the same as +7). Mark a move <i>on purpose</i> when you play it for practical chances, and it stops
          being pointed out. <b>To know</b>: your moves that come up that often, and how many you've learned. <b>Recalled</b>: how many of your reviews of
          its moves over the last {RECALL_DAYS} days you got right (the reviews are spaced so you'd get about {Math.round(settings.requestRetention * 10)} in 10
          right). <b>Your games</b>: won, drawn and lost in it.
        </HowCounted>
      </div>
    </div>
  );
}
