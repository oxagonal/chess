/**
 * The Repertoire tab: your chapters and how ready they are, for a scope (all your chapters, all of a
 * color, a repertoire, or one chapter), short enough to take in on a phone —
 *   today       what's due and new across all your chapters, with the one Review / Learn;
 *   then four views of the scope (RepertoireViews), one at a time:
 *   overview    three rows — memory, coverage, in games — each leading to its view; to do (a few gaps
 *               to fill, weakest moves to drill and plans to write); the chapters, each as a strip of
 *               its lines with its training buttons and a ⋯ menu (edit, drill, split, merge, import,
 *               export, rename, delete);
 *   memory      your lines by strength, the last four weeks, reviews coming up, your training, the
 *               lines as a tree;
 *   coverage    where your games go, the goal and the run, the gaps, the positions to know, how it's
 *               measured;
 *   results     ("In games") how your prep does in your games (won, drawn, lost; evaluations White's,
 *               shaded for you), and your moves weighed at your level.
 * Plus making chapters (new, imported) and your repertoires (sets of chapters). Each explanation waits
 * behind a small "How is this counted?" link. It took over the Map tab, and before it the Coverage,
 * Insights and Train tabs (their old addresses lead here).
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PracticeCreditNote } from '../components/PracticeCreditNote';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { PageProps } from '../App';
import { ALL_SCOPE, colorName, colorsWithChapters, scopeOf, useChaptersAndSets, type Scope } from '../db/scopes';
import { updateSettings, useSettings } from '../db/settings';
import { learnedTodayCount, loadTrainingData, trainCounts, type TrainCounts, type TrainingData } from '../db/training';
import { SessionButtons } from '../components/SessionButtons';
import { SampleButton } from '../components/GettingStarted';
import { gapTarget } from '../db/repertoire';
import { defaultScope, ScopeSelect } from '../components/ScopeSelect';
import { ColorHead, Empty } from '../components/ui';
import { HowCounted } from '../components/HowCounted';
import { TodayResume } from '../components/TodayResume';
import { choosePhoneTab } from '../components/PhoneStudio';
import { PHONE_QUERY, useMediaQuery, useNow, useOpeningDose } from '../hooks';
import { chapterParts, chapterPosition, holeChapter, sourcesOf } from '../lib/chapters';
import { lineEnds, needsPlan, type PlanRef } from '../lib/plans';
import { setPlanStill } from '../db/repertoire';
import { usePlans } from '../components/PlanBox';
import { formatLine, START_KEY, type Color } from '../lib/chess';
import { deeperFactor, oneIn } from '../lib/coverage';
import { STRENGTH_LABEL, strengthOf } from '../lib/map';
import { weakestAcross, type MoveInsight } from '../lib/insights';
import { likeliestAcross } from '../lib/byColor';
import type { Chapter, Collection, GapBoost } from '../lib/types';
import type { RepGraph } from '../lib/graph';
import type { PrepGame } from '../lib/prepPayoff';
import { href, navigate, openBuilder, openScope, replaceHash } from '../router';
import { ChapterMenu, ChapterPanelView, RepertoireActions, RepertoireSets, type ChapterPanel } from './RepertoireHome';
import { ImportWizard } from '../components/ImportWizard';
import { ChapterSection, CoverageHeadline, MemoryHeadline, runScopeOf, useMapData, type MapData } from './RepertoireMap';
import { CoverageDetails, CoverageRunBar, scopeGaps, type ScopeGap } from './Coverage';
import { TrainingDetails, useScopeInsights, type ScopeInsights } from './Insights';
import { DepthNote, metInGames, PrepPayoff, usePrepGames } from './PrepPayoff';
import { ModelGamesPanel } from '../components/ModelGames';
import { openIn, type InboxRow } from '../lib/prepPayoff';
import { barTitle, LinesBelowBar, useLinesWeighed } from './Weighed';
import { DetailLinks, DueForecast, isView, StrengthHistory, ViewTabs, type ViewKind } from './RepertoireViews';
import { FromYourGames, useInboxRows } from './FromYourGames';

const SCOPE_KEY = 'chess-prep:mapScope';
const VIEW_KEY = 'chess-prep:mapView';
/** How many items each to-do shows before "Show all". */
const FEW = 3;

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: just not remembered */
  }
}

/** A part of the overview (To do | Chapters | Progress), or all of it ('all': in the phone's overview over the builder). */
export type HubPart = 'todo' | 'chapters' | 'progress' | 'all';

/**
 * The openings overview. `part` (the phone's sheet over the builder, the builder's Overview pane): just that part
 * of it, for the scope `scope` (the builder's), and the scope picker opens the builder there (`onPick`, else the
 * phone's way); without it, the whole page.
 */
export function RepertoireHub({
  route,
  part,
  scope: forced,
  onPick,
  builder,
  picker = true,
}: PageProps & {
  part?: HubPart;
  scope?: string;
  onPick?: (scope: string) => void;
  /** The builder it's over (the phone's pull-down, the Overview pane). */
  builder?: string;
  /** Its own chapter picker (not in the computer's Overview pane: the builder's header has one already). */
  picker?: boolean;
}) {
  const { chapters, collections } = useChaptersAndSets();
  const settings = useSettings();
  // (#/repertoire?import=1, Home's Paste PGN: the import open from the start.)
  const [wizard, setWizard] = useState(() => route.query.get('import') === '1');
  // The view: the one in the address, else the one you last looked at (on this device).
  const askedView = route.query.get('view');
  const [view, setView] = useState<ViewKind>(() => (isView(askedView) ? askedView : (remembered(VIEW_KEY) as ViewKind | null) ?? 'overview'));
  // (Progress, in the sheet: one of memory, coverage and in games; the rest of the overview is To do and Chapters.)
  const progressView: ViewKind = view === 'overview' ? 'memory' : view;
  useEffect(() => {
    if (isView(askedView)) setView(askedView);
  }, [askedView]);
  if (!chapters || !collections || !settings.loaded) return null;
  // The scope in the address, else the one you last looked at (on this device), else the first color.
  const valid = (id: string | null | undefined): id is string => !!id && (id === ALL_SCOPE ? chapters.length > 0 : !!scopeOf(id, chapters, collections, settings));
  const asked = forced ?? route.query.get('scope');
  const scopeId = !chapters.length ? undefined : valid(asked) ? asked : valid(remembered(SCOPE_KEY)) ? remembered(SCOPE_KEY)! : defaultScope(chapters)!;
  if (scopeId && asked === scopeId && !part) remember(SCOPE_KEY, scopeId);
  const scope = scopeId && scopeId !== ALL_SCOPE ? scopeOf(scopeId, chapters, collections, settings) : undefined;
  const color = scope?.color || 'white';
  // All chapters: both colors' (each its own tree in the builder).
  const allColors = scopeId === ALL_SCOPE ? colorsWithChapters(chapters) : undefined;
  const chapter = scope?.kind === 'chapter' ? chapters.find((c) => c.id === scope.id) : undefined;
  const bothColors = new Set(chapters.map((c) => c.color)).size > 1;
  const shown = part === 'progress' ? progressView : part && part !== 'all' ? 'overview' : isView(view) ? view : 'overview';
  // Every part of it: the page, or the phone's overview (which shows all of it too).
  const whole = !part || part === 'all';
  // Another view: kept in the address (Back from the builder comes back to it) and remembered; the
  // tabs come back into sight if you'd scrolled past them.
  const changeView = (v: ViewKind) => {
    setView(v);
    remember(VIEW_KEY, v);
    if (part) return;
    if (scopeId) replaceHash(href('repertoire', { scope: scopeId, view: v }));
    requestAnimationFrame(() => {
      const tabs = document.querySelector('.view-tabs');
      if (tabs && tabs.getBoundingClientRect().top < 0) tabs.scrollIntoView({ block: 'start' });
    });
  };
  // In the sheet, the scope picker takes the builder there (a collection or all chapters: the sheet's own).
  const pick = (id: string) => (onPick ? onPick(id) : part ? onPickInSheet(id, part) : openScope(id));
  return (
    <div className={`col map-page ${part ? `sheet-part part-${part}` : ''}`} style={{ gap: 16 }}>
      {(whole || part === 'chapters') && (
        <div className="row rep-head">
          {!part && <h1 style={{ margin: 0 }}>Openings</h1>}
          <RepertoireActions
            color={color}
            colors={allColors}
            chapter={chapter}
            here={builder}
            empty={chapters.length === 0}
            onImport={() => setWizard(true)}
            newOpen={route.query.get('new') === '1'}
          />
        </div>
      )}
      {wizard && <ImportWizard chapters={chapters} onClose={() => setWizard(false)} />}
      {!scopeId ? (
        <Empty>
          No chapters yet. Paste your moves as PGN or bring in a Lichess study with Import, or make a New chapter and play its moves on the board.
          <div className="row empty-go">
            <SampleButton className="primary">Try a sample opening</SampleButton>
          </div>
        </Empty>
      ) : (
        <MapTraining>
          {(train) => (
            <GamesInbox chapters={chapters}>
              {(prepGames, rows) => (
                <>
                  {/* What your games say to do (all your chapters; on a chapter's page, its own), then today's reviews: the overview's top. */}
                  {shown === 'overview' && (whole || part === 'todo') && (
                    <FromYourGames
                      games={chapter ? prepGames?.filter((g) => g.chapterId === chapter.id) : prepGames}
                      rows={chapter ? rows?.filter((x) => x.chapterId === chapter.id) : rows}
                      chapters={chapters}
                      inChapter={!!chapter}
                    />
                  )}
                  {(whole || part === 'todo') && <TodayPanel train={train} bothColors={bothColors} />}
                  {part !== 'todo' && picker && (
                    <div className="row map-scope">
                      <ScopeSelect value={scopeId} onChange={pick} chapters={chapters} collections={collections} />
                    </div>
                  )}
                  {scopeId === ALL_SCOPE ? (
                    <AllView key={scopeId} chapters={chapters} collections={collections} train={train} view={shown} onView={changeView} prepGames={prepGames} rows={rows} part={part === 'all' ? undefined : part} />
                  ) : (
                    <MapView
                      key={scopeId}
                      scopeId={scopeId}
                      chapters={chapters}
                      collections={collections}
                      train={train}
                      view={shown}
                      onView={changeView}
                      prepGames={prepGames}
                      rows={rows}
                      part={part === 'all' ? undefined : part}
                    />
                  )}
                  {!part && <KeepScroll scopeId={scopeId} />}
                </>
              )}
            </GamesInbox>
          )}
        </MapTraining>
      )}
    </div>
  );
}

/**
 * The scope picker in the phone's sheet: the builder opens on it (a chapter's, or its color's for a color or a
 * set; all chapters stays on the builder you're in), with the sheet still open on the same part, for that scope.
 */
function onPickInSheet(id: string, part: HubPart) {
  remember(SCOPE_KEY, id);
  navigate('repertoire', { scope: id, sheet: part });
}
/** A scope picked at the top of the phone's overview (its picker sits by ‹, as the builder's does). */
export const pickInOverviewSheet = (id: string) => onPickInSheet(id, 'all');

/* ------------------------------------------------------- where you'd scrolled */

const SCROLL_KEY = 'chess-prep:mapScroll';
/** The overview's addresses (#/repertoire, with or without ?scope=): not a chapter's builder. */
const onOverview = () => /^#\/repertoire\/?(\?|$)/.test(window.location.hash);

/** What the page scrolls in. */
function scroller(): { box: Element; events: Window } {
  return { box: document.scrollingElement ?? document.documentElement, events: window };
}

function scrolls(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Where you'd scrolled the overview of a scope, kept for the session: coming back to it (from the
 * builder after Prepare, a session's End, another tab, Back) puts you there again, once the page has
 * grown back to that height — unless you scroll or tap first. Picking another scope above doesn't move you.
 */
function KeepScroll({ scopeId }: { scopeId: string }) {
  const scope = useRef(scopeId);
  scope.current = scopeId;
  useEffect(() => {
    const { box, events } = scroller();
    const want = scrolls()[scope.current] ?? 0;
    let restoring = want > 0;
    let frame = 0;
    let poll = 0;
    const started = Date.now();
    const record = () => {
      // (Not while putting you back, nor once you've left: the page that replaces it scrolls too.)
      if (restoring || !onOverview()) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!onOverview()) return;
        try {
          sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ ...scrolls(), [scope.current]: Math.round(box.scrollTop) }));
        } catch {
          /* storage unavailable: just not remembered */
        }
      });
    };
    const leave = () => {
      restoring = false;
    };
    // The page fills in as its data loads: wait until it's tall enough (a few seconds at most).
    const restore = () => {
      if (!restoring) return;
      const room = box.scrollHeight - box.clientHeight;
      if (room >= want || Date.now() - started > 3000) {
        box.scrollTop = Math.min(want, room);
        restoring = false;
      } else poll = requestAnimationFrame(restore);
    };
    restore();
    const yours = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    events.addEventListener('scroll', record, { passive: true });
    for (const e of yours) window.addEventListener(e, leave, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(poll);
      events.removeEventListener('scroll', record);
      for (const e of yours) window.removeEventListener(e, leave);
    };
  }, []);
  return null;
}

/* ---------------------------------------------------------- from your games */

/** Your games in your lines (the Games tab's period), and the places they left open. */
function GamesInbox({ chapters, children }: { chapters: Chapter[]; children: (games: PrepGame[] | undefined, rows: InboxRow[] | undefined) => ReactNode }) {
  const games = usePrepGames(chapters);
  const rows = useInboxRows(games);
  return <>{children(games, rows)}</>;
}

/* -------------------------------------------------------------------- today */

/**
 * What there is to train — the Train tab's counts, here now: worked out live from the database with
 * the same rule as every session (db/training), for any scope, with today's new-move allowance.
 */
interface Training {
  data?: TrainingData;
  now: number;
  /** New moves today's limit still allows (none while reviews have piled up: see BACKLOG). */
  newLeft: number;
  /** Reviews have piled up past BACKLOG: catch up before learning anything new. */
  backlog: boolean;
  learnedToday?: number;
  countsOf: (scopeId: string, chapterIds?: readonly string[]) => TrainCounts | undefined;
}

/**
 * More moves due than this (about ten minutes of reviewing) and Learn waits: keep reviews to a few
 * minutes a day, and when they pile up, add nothing new until you've caught up (Nate Solon's rule).
 */
const BACKLOG = 60;

function MapTraining({ children }: { children: (t: Training) => ReactNode }) {
  const settings = useSettings();
  const now = useNow();
  const data = useLiveQuery(() => loadTrainingData(), []);
  const learnedToday = useLiveQuery(learnedTodayCount, [now]);
  const countsOf = (scopeId: string, chapterIds?: readonly string[]) => (data ? trainCounts(scopeId, data, now, chapterIds) : undefined);
  const backlog = (countsOf('all')?.due ?? 0) > BACKLOG;
  const newLeft = backlog ? 0 : Math.max(0, settings.newPerDay - (learnedToday ?? 0));
  return <>{children({ data, now, newLeft, backlog, learnedToday, countsOf })}</>;
}

/**
 * Today, across everything (whatever scope is picked below it): what's due, what's new, and the one
 * Review / Learn for all of it — the same count as the tab's badge. A chapter's own are on its row.
 */
function TodayPanel({ train, bothColors }: { train: Training; bothColors: boolean }) {
  const settings = useSettings();
  const all = train.countsOf('all');
  const dose = useOpeningDose(train.now);
  // The moves you played right in this week's games, counted as reviewed (services/gameCredit).
  const fromGames = useLiveQuery(async () => (await db.reviewLog.where('reviewedAt').above(train.now - 7 * 86_400_000).toArray()).filter((l) => l.source === 'game' && l.rating > 1).length, [train.now]);
  return (
    <div className="panel col today" style={{ gap: 8 }}>
      {/* A session left part-way, to pick up again (when there is one). */}
      <TodayResume />
      <PracticeCreditNote />
      {/* (Today's session, on Home, does these: here a line saying so, and the buttons to do just your openings.) */}
      <div className="row">
        <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <b>
            {all && dose ? (
              <>
                {dose.left < all.due ? (dose.left ? `${dose.left} to review today, ${all.due} due in all` : `Today’s reviews are done, ${all.due} more due`) : `${all.due} due`} · {Math.min(train.newLeft, all.fresh)} new of {settings.newPerDay} a day
              </>
            ) : (
              '…'
            )}
          </b>
          <span className="muted small">
            {bothColors ? 'All your chapters, both colors' : 'All your chapters'} · in today's session ·{' '}
            <a href={href('')}>Today ›</a>
          </span>
          {!!fromGames && <span className="muted small">{fromGames === 1 ? '1 move' : `${fromGames} moves`} played right in your games this week, counted as reviewed</span>}
        </div>
        {all && dose && <SessionButtons rep="all" due={all.due} dose={dose.left} fresh={Math.min(all.fresh, train.newLeft)} unlearned={all.fresh} />}
      </div>
      {all && train.backlog && all.fresh > 0 && <div className="backlog-note small">Over {BACKLOG} reviews are waiting: catch up on them before learning new moves.</div>}
      <details className="how-it-works small">
        <summary>Learn and Review: how they work, and a setting</summary>
        {/* Learn to your coverage goal: a move 1 in 100,000 games deep isn't worth learning (what you know stays). */}
        <label className="check" title="Needs a Coverage run for the color or repertoire; without one, every new move is learned">
          <input type="checkbox" checked={settings.trainOnlyLikely} onChange={(e) => updateSettings({ trainOnlyLikely: e.target.checked })} />
          <span className="small">Only learn new moves as common as your goal</span>
        </label>
        <div className="muted small" style={{ marginTop: 4 }}>{train.learnedToday ?? 0} learned today.</div>
      <div className="how-row">
        <HowCounted label="How do Learn and Review work?">
          <b>Learn</b> shows you new moves line by line, then has you replay them from memory; moves you already know are played for you.
          Moves from positions you've reached in your own games (in your games range) come first.{' '}
          <b>Review</b> quizzes moves that are due: you play the whole line from move 1 to the end of the branch, so you meet them as they
          arise in a game, and a move on the way you haven't learned yet is taught right there. A day has a share of what's due (40 moves, 20
          when your study focus is something else), the most useful first: how often the position comes up, and how likely you are to have
          forgotten your move. A prep move you play right in a real game counts as its review (Settings → Training). <b>Drill</b> (on a chapter's row, or your
          weakest moves) practices whenever you like. Scheduling uses FSRS; the answer timer (⚙ in a session) makes slow answers Hard and
          instant ones on well-known moves Easy. When more than {BACKLOG} moves are due, Learn waits until you've caught up: a few
          minutes of reviews a day keeps what you know, and new moves on top of a pile only make it bigger.{' '}
          <b>Only learn new moves as common as your goal</b> leaves new moves in rarer positions out of Learn, also the ones
          you add after a game (the one-move rule: in your file, not drilled). Moves you've already learned keep coming up in Review however rare they are. A review line
          goes on as far as you know your moves and stops before a rare position whose move you haven't learned. The rarer
          moves stay in your file. Single moves you don't want trained at all: right-click them in the
          builder.
        </HowCounted>
      </div>
      </details>
    </div>
  );
}

/* ------------------------------------------------------------------ the scope */

function MapView({
  scopeId,
  chapters,
  collections,
  train,
  view,
  onView,
  prepGames,
  rows,
  part,
}: {
  scopeId: string;
  chapters: Chapter[];
  collections: Collection[];
  train: Training;
  view: ViewKind;
  onView: (v: ViewKind) => void;
  /** Your games in your lines (the Games tab's period): what In games is about, and which gaps you've met. */
  prepGames?: PrepGame[];
  /** The places they left open (From your games): each chapter's status. */
  rows?: InboxRow[];
  /** Just this part of the overview (the phone's sheet). */
  part?: HubPart;
}) {
  const data = useMapData(scopeId, chapters, collections);
  const insights = useScopeInsights(scopeId);
  const plans = usePlans(data.scope?.color);
  const todo = useTodo();
  const { scope, maps, graphs, names } = data;
  const scopeCards = useMemo(() => (insights ? [...insights.cardById.values()] : undefined), [insights]);
  const weakLists = useMemo(() => insights && [insights.insights.moves], [insights]);
  if (!scope || !maps || !graphs) return <div className="muted">Loading…</div>;

  const chapter = scope.kind === 'chapter' ? chapters.find((c) => c.id === scope.id) : undefined;
  const subject = scope.kind === 'color' ? colorName(scope.color) : `“${scope.name}”`;
  // A chapter's gaps are those past where its opening starts (as its "not covered" share counts them),
  // by position: a Slav position the run reached by 1.Nf3 is the Slav chapter's gap, not the Zukertort's
  // (see chapterHoles), reached the chapter's own way.
  const chapterGraph = chapter && graphs.get(chapter.id);
  const under = chapterGraph ? chapterPosition(chapterGraph, names, chapter.name).moves.map((m) => m.san) : undefined;
  const parts = chapter
    ? chapterParts(
        chapters.filter((c) => c.color === chapter.color && graphs.has(c.id)).map((c) => ({ id: c.id, name: c.name, graph: graphs.get(c.id)! })),
        names,
      )
    : [];
  const self = chapter && parts.find((p) => p.id === chapter.id);
  const gaps = scopeGaps(data.gapRun, under, self ? (key) => holeChapter(self, key, parts, names) : undefined);
  const met = metInGames(prepGames, scope.color);
  const chapterGames = chapter && prepGames?.filter((g) => g.chapterId === chapter.id);
  // A line in the builder, on the phone tab that suits it (the explorer, to answer a gap): in the
  // chapter whose position it is, that chapter's way.
  const openLine = async (sans: string[], tab?: 'explorer' | 'moves') => {
    if (tab) choosePhoneTab('builder', tab);
    const t = await gapTarget(scope.color, sans);
    navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
  };
  // The builder at the first gap: its Next gap, under the board, takes you through the rest — all of a
  // color's (everything here), or the chapter's.
  const fillGaps = async () => {
    const first = gaps[0];
    if (!first) return;
    const t = scope.kind === 'chapter' ? { id: scope.id, line: first.path } : scope.kind === 'color' ? { id: scope.color, line: first.path } : await gapTarget(scope.color, first.path);
    choosePhoneTab('builder', 'explorer');
    navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
  };
  const toGaps = () => {
    todo.show('gaps');
    setTimeout(() => document.getElementById('map-gaps')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  const chapterList = (plain: boolean) => <ChapterList data={data} plain={plain} train={train} prepGames={prepGames} rows={rows} />;
  // The overview lists chapters plainly; one chapter shows its lines (by strength), as before.
  const chapters_ = chapterList(scope.kind !== 'chapter');
  // Your repertoires: sets of this color's chapters.
  const sets = <RepertoireSets color={scope.color} />;

  if (!data.allLines.length)
    return (
      <>
        {chapter && <ModelGamesPanel chapter={chapter} />}
        <Empty>
          No lines here yet. Play the moves on the board in the <a href={href(`repertoire/${scope.kind === 'repertoire' ? scope.color : scope.id}`)}>builder</a> and
          press + Add line, or paste them as PGN with Import (at the top).
        </Empty>
        {chapters_}
        {sets}
      </>
    );

  const loading = <div className="muted">Loading…</div>;
  return (
    <>
      {view !== 'overview' && <ViewTabs view={view} onChange={onView} part={!!part} />}

      {view === 'overview' && !part && (
        <>
          {chapter && chapterGraph && chapterGames && <DepthNote graph={chapterGraph} games={chapterGames} />}
          {chapter && <ModelGamesPanel chapter={chapter} />}
          {chapters_}
          <CommonGaps gaps={gaps} run={!!data.gapRun} onOpen={(g) => openLine(g.path, 'explorer')} onAll={() => onView('coverage')} />
          <DetailLinks onView={onView} />
          <MoreLinks scopeId={scopeId} />
          {sets}
        </>
      )}
      {/* The sheet's To do: what to do in this scope (the commonest gaps), after From your games and Today. */}
      {view === 'overview' && part === 'todo' && (
        <>
          {chapter && chapterGraph && chapterGames && <DepthNote graph={chapterGraph} games={chapterGames} />}
          <CommonGaps gaps={gaps} run={!!data.gapRun} onOpen={(g) => openLine(g.path, 'explorer')} onAll={() => onView('coverage')} />
        </>
      )}
      {/* …its Chapters: the list, a chapter's model games, the map and the rest, your repertoires. */}
      {view === 'overview' && part === 'chapters' && (
        <>
          {chapter && <ModelGamesPanel chapter={chapter} />}
          {chapters_}
          <MoreLinks scopeId={scopeId} />
          {sets}
        </>
      )}

      {view === 'memory' && (
        <>
          <MemoryHeadline lines={data.allLines} today={data.today} colors={scope.color} subject={subject}>
            <StrengthHistory lines={data.allLines} color={scope.color} today={data.today} />
          </MemoryHeadline>
          <div className="panel col map-todo" role="region" aria-label="To do">
            <div className="todo-groups">
              <WeakTodo todo={todo} scopeId={scopeId} moves={weakLists} />
              <PlansTodo
                todo={todo}
                sources={insights && plans && [{ color: scope.color, graph: insights.graph, plans, probs: data.gapRun?.probs }]}
                onOpen={(sans) => openLine(sans, 'moves')}
              />
            </div>
          </div>
          {chapterList(false)}
          <Section title="Coming up">{scopeCards ? <DueForecast cards={scopeCards} today={data.today} /> : loading}</Section>
          <Section title="Your training">{insights ? <TrainingDetails scopeId={scopeId} data={insights} /> : loading}</Section>
        </>
      )}

      {view === 'coverage' && (
        <>
          <CoverageHeadline data={data} subject={subject} onGaps={data.gapRun ? toGaps : undefined}>
            <CoverageRunBar
              scopeId={runScopeOf(scope)}
              within={chapter ? `a chapter is measured within all ${colorName(scope.color)} chapters` : undefined}
            />
          </CoverageHeadline>
          <div className="panel col map-todo">
            <GapsTodo todo={ALL_OPEN} data={data} gaps={gaps} met={met} onOpen={(g) => openLine(g.path, 'explorer')} onFill={fillGaps} few={10} />
          </div>
          <Section title="Positions to know">
            {insights ? (
              <CoverageDetails
                runScopeId={runScopeOf(scope)}
                scope={scope}
                graph={insights.graph}
                run={data.gapRun}
                gaps={gaps}
                covered={data.uncovered ? 1 - data.uncovered.share : undefined}
                onOpen={openLine}
              />
            ) : (
              loading
            )}
          </Section>
        </>
      )}

      {view === 'results' && <InGames data={data} scope={scope} chapters={chapters} graph={insights?.graph} prepGames={prepGames} onOpen={openLine} />}
    </>
  );
}

/* ------------------------------------------------------------- all chapters */

/**
 * All chapters, both colors. The lists take both colors together, each item saying its color: the
 * commonest gaps, your weakest moves (ranked as one scope's are), the line ends without a plan, your
 * lines by strength and the reviews coming up. What's measured one color at a time shows White, then
 * Black: the chapters (grouped by first move, which depends on the color), coverage (each color has
 * its own run and goal), how your prep does in your games (its bars are in the explorer's colors) and
 * your training's tree. Each color is its own tree in the builder, so a line opens in its color.
 */
function AllView({
  chapters,
  collections,
  train,
  view,
  onView,
  prepGames,
  rows,
  part,
}: {
  chapters: Chapter[];
  collections: Collection[];
  train: Training;
  view: ViewKind;
  onView: (v: ViewKind) => void;
  prepGames?: PrepGame[];
  rows?: InboxRow[];
  part?: HubPart;
}) {
  const white = useMapData('white', chapters, collections);
  const black = useMapData('black', chapters, collections);
  const whiteInsights = useScopeInsights('white');
  const blackInsights = useScopeInsights('black');
  const whitePlans = usePlans('white');
  const blackPlans = usePlans('black');
  const todo = useTodo();
  const colors = colorsWithChapters(chapters);
  const parts = colors.map((color) =>
    color === 'white'
      ? { color, data: white, insights: whiteInsights, plans: whitePlans }
      : { color, data: black, insights: blackInsights, plans: blackPlans },
  );
  // Each color's insights, for the lists of both (undefined until every color's are in), and lines.
  const colorsKey = colors.join();
  const insights = useMemo(
    () => {
      const list = colors.map((c) => (c === 'white' ? whiteInsights : blackInsights));
      return list.every((x) => !!x) ? (list as ScopeInsights[]) : undefined;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [colorsKey, whiteInsights, blackInsights],
  );
  const weakLists = useMemo(() => insights?.map((x) => x.insights.moves), [insights]);
  const cards = useMemo(() => insights?.flatMap((x) => [...x.cardById.values()]), [insights]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allLines = useMemo(() => colors.flatMap((c) => (c === 'white' ? white : black).allLines), [colorsKey, white.allLines, black.allLines]);
  if (!parts.length || parts.some((p) => !p.data.scope || !p.data.maps || !p.data.graphs)) return <div className="muted">Loading…</div>;

  const today = parts[0].data.today;
  const gapsOf = new Map(parts.map((p) => [p.color, scopeGaps(p.data.gapRun)]));
  const gaps = likeliestAcross(parts.map((p) => ({ color: p.color, items: gapsOf.get(p.color) ?? [] })));
  // Your games that left your lines at a gap (keys are positions, so the colors' never clash).
  const met = new Map(parts.flatMap((p) => [...metInGames(prepGames, p.color)]));
  // A line in the builder, in its color's tree, on the phone tab that suits it (the explorer, to answer a gap).
  const openLine = async (color: Color, sans: string[], tab?: 'explorer' | 'moves') => {
    if (tab) choosePhoneTab('builder', tab);
    const t = await gapTarget(color, sans);
    navigate(`repertoire/${t.id}`, { line: t.line.join(' ') });
  };
  // The builder at a color's first gap: its Next gap takes you through the rest of that color's.
  const fillGaps = (color: Color) => {
    const first = gapsOf.get(color)?.[0];
    if (!first) return;
    choosePhoneTab('builder', 'explorer');
    navigate(`repertoire/${color}`, { line: first.path.join(' ') });
  };
  const toGaps = (color: Color) => {
    todo.show('gaps');
    setTimeout(() => document.getElementById(`map-gaps-${color}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };
  const both = parts.length > 1;
  const chapterLists = (plain: boolean) =>
    parts.map((p) => <ChapterList key={p.color} data={p.data} plain={plain} train={train} prepGames={prepGames} rows={rows} title={`${colorName(p.color)} chapters`} />);
  const sets = parts.map((p) => <RepertoireSets key={p.color} color={p.color} />);

  if (!allLines.length)
    return (
      <>
        <Empty>
          No lines here yet — add moves in the <a href={href(`repertoire/${colors[0]}`)}>builder</a>.
        </Empty>
        {chapterLists(true)}
        {sets}
      </>
    );

  const loading = <div className="muted">Loading…</div>;
  return (
    <>
      {view !== 'overview' && <ViewTabs view={view} onChange={onView} part={!!part} />}

      {view === 'overview' && (
        <>
          {part !== 'todo' && chapterLists(true)}
          {part !== 'chapters' && (
            <CommonGaps
              gaps={gaps}
              run={parts.some((p) => !!p.data.gapRun)}
              onOpen={(g) => openLine(g.color ?? colors[0], g.path, 'explorer')}
              onAll={() => onView('coverage')}
            />
          )}
          {!part && <DetailLinks onView={onView} />}
          {part !== 'todo' && <MoreLinks scopeId={ALL_SCOPE} />}
          {part !== 'todo' && sets}
        </>
      )}

      {view === 'memory' && (
        <>
          <MemoryHeadline lines={allLines} today={today} colors={colors}>
            <StrengthHistory lines={allLines} color={colors} today={today} />
          </MemoryHeadline>
          <div className="panel col map-todo" role="region" aria-label="To do">
            <div className="todo-groups">
              <WeakTodo todo={todo} scopeId={ALL_SCOPE} moves={weakLists} colors={both} />
              <PlansTodo
                todo={todo}
                sources={
                  parts.every((p) => p.insights && p.plans)
                    ? parts.map((p) => ({ color: p.color, graph: p.insights!.graph, plans: p.plans!, probs: p.data.gapRun?.probs }))
                    : undefined
                }
                onOpen={(sans, color) => openLine(color, sans, 'moves')}
              />
            </div>
          </div>
          {chapterLists(false)}
          <Section title="Coming up">{cards ? <DueForecast cards={cards} today={today} /> : loading}</Section>
          {parts.map((p) => (
            <Section key={p.color} title={both ? `Your training with ${colorName(p.color)}` : 'Your training'}>
              {p.insights ? <TrainingDetails scopeId={p.color} data={p.insights} /> : loading}
            </Section>
          ))}
        </>
      )}

      {view === 'coverage' &&
        parts.map((p) => {
          const own = gapsOf.get(p.color) ?? [];
          return (
            <Fragment key={p.color}>
              {both && <ColorHead color={p.color} />}
              <CoverageHeadline data={p.data} subject={colorName(p.color)} onGaps={p.data.gapRun ? () => toGaps(p.color) : undefined}>
                <CoverageRunBar scopeId={p.color} />
              </CoverageHeadline>
              <div className="panel col map-todo">
                <GapsTodo
                  todo={ALL_OPEN}
                  data={p.data}
                  gaps={own}
                  met={met}
                  onOpen={(g) => openLine(p.color, g.path, 'explorer')}
                  onFill={() => fillGaps(p.color)}
                  few={10}
                  id={`map-gaps-${p.color}`}
                />
              </div>
              <Section title="Positions to know">
                {p.insights ? (
                  <CoverageDetails
                    runScopeId={p.color}
                    scope={p.data.scope!}
                    graph={p.insights.graph}
                    run={p.data.gapRun}
                    gaps={own}
                    covered={p.data.uncovered ? 1 - p.data.uncovered.share : undefined}
                    onOpen={(sans) => openLine(p.color, sans)}
                  />
                ) : (
                  loading
                )}
              </Section>
            </Fragment>
          );
        })}

      {view === 'results' &&
        parts.map((p) => (
          <Fragment key={p.color}>
            {both && <ColorHead color={p.color} />}
            <InGames
              data={p.data}
              scope={p.data.scope!}
              chapters={chapters}
              graph={p.insights?.graph}
              prepGames={prepGames}
              onOpen={(sans, tab) => openLine(p.color, sans, tab)}
            />
          </Fragment>
        ))}
    </>
  );
}

/** The overview's last links: the map of the scope's lines, and Out of book. */
function MoreLinks({ scopeId }: { scopeId: string }) {
  return (
    <>
      {/* Your lines as a map: their shape, where move orders meet, weak patches. */}
      <a className="panel row oob-link" href={href('linesmap', { scope: scopeId })}>
        <span className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <b>Map of your lines</b>
          <span className="muted small">Your whole repertoire as branches, as thick as how often you meet them: where your games go, the holes, and weak patches.</span>
        </span>
        <span className="detail-link-go" aria-hidden>
          ›
        </span>
      </a>
      {/* Practice for where your lines end: an openings exercise, so it lives here. */}
      <a className="panel row oob-link" href={href('outofbook')}>
        <span className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <b>Out of book</b>
          <span className="muted small">Your openings right after a rare reply you have no line for: read it by five factors, then find a sound move.</span>
        </span>
        <span className="detail-link-go" aria-hidden>
          ›
        </span>
      </a>
    </>
  );
}

/**
 * A scope's chapters (ChapterSection) with what the Repertoire tab adds to each: its training buttons
 * and ⋯ menu, its status from your games, and each group's due and new counts. `plain`: the overview's
 * list of names; `title`: the heading, when it isn't "Chapters" (All chapters: "White chapters").
 */
function ChapterList({
  data,
  plain,
  train,
  prepGames,
  rows,
  title,
}: {
  data: MapData;
  plain: boolean;
  train: Training;
  prepGames?: PrepGame[];
  rows?: InboxRow[];
  title?: string;
}) {
  const [panel, setPanel] = useState<ChapterPanel>(null);
  const { scope, graphs } = data;
  if (!scope || !graphs) return null;
  // A chapter's status from your games: places to answer, moves to drill — or ✓ when they left nothing open.
  const gamesIn = (id: string) => prepGames?.filter((g) => g.chapterId === id).length ?? 0;
  const status = (ch: Chapter) => {
    if (!rows) return null;
    const { answer, drill } = openIn(rows, ch.id);
    const n = gamesIn(ch.id);
    if (!answer && !drill)
      return n ? (
        <span className="ch-status ok" title={`Nothing open from your ${n} recent game${n === 1 ? '' : 's'} in it`}>
          ✓ {n} game{n === 1 ? '' : 's'}
        </span>
      ) : null;
    return (
      <>
        {drill > 0 && (
          <span className="ch-status bad" title="Places your recent games show you forgot your move: drill them (From your games, above)">
            {drill} to drill
          </span>
        )}
        {answer > 0 && (
          <span className="ch-status warn" title="Places your recent games left your lines with no answer yet (From your games, above)">
            {answer} to answer
          </span>
        )}
      </>
    );
  };
  return (
    <>
      <ChapterSection
        data={data}
        plain={plain}
        title={title}
        status={plain ? status : undefined}
        actions={(ch) => {
          const c = train.countsOf(ch.id);
          // A chapter with no moves yet only has its menu.
          const has = !!graphs.get(ch.id)?.size;
          const drill = () => navigate('train', { rep: ch.id, mode: 'drill', at: START_KEY, t: String(Date.now()) });
          return (
            <span className="row map-row-actions">
              {c && has && <SessionButtons compact rep={ch.id} due={c.due} fresh={Math.min(c.fresh, train.newLeft)} unlearned={c.fresh} />}
              {c && has && !c.due && !c.fresh && (
                <button className="small" onClick={drill} title="Practice the whole chapter now, due or not — every move you play counts as reviewed">
                  Drill ▸
                </button>
              )}
              <ChapterMenu chapter={ch} onPanel={setPanel}>
                <button onClick={() => openBuilder(ch.id)}>Edit in the builder</button>
                {has && (c?.due || c?.fresh) ? <button onClick={drill}>Drill the whole chapter ▸</button> : null}
              </ChapterMenu>
            </span>
          );
        }}
        groupExtra={(ids) => {
          const c = train.countsOf(scope.color, ids);
          return (
            c && (
              <>
                {c.due > 0 && <span className="badge due">{c.due} due</span>}
                {c.fresh > 0 && <span className="badge new">{c.fresh} new</span>}
              </>
            )
          );
        }}
      />
      <ChapterPanelView panel={panel} onClose={() => setPanel(null)} />
    </>
  );
}

/** The In games view: your games and each chapter's card (with its moves at your level), then the moves that give up the most. */
function InGames({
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
  graph?: RepGraph;
  prepGames?: PrepGame[];
  onOpen: (sans: string[], tab?: 'explorer' | 'moves') => void;
}) {
  const weighed = useLinesWeighed({ data, scope, chapters, graph });
  return (
    <>
      <PrepPayoff scope={scope} chapters={chapters} all={prepGames} weighed={weighed} onOpen={onOpen} />
      <Section title={barTitle(scope.color)} className="weighed-panel">
        <LinesBelowBar w={weighed} scope={scope} onOpen={onOpen} />
      </Section>
    </>
  );
}

function Section({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={`panel col ${className}`} style={{ gap: 10 }}>
      <h2 style={{ margin: 0 }}>{title}</h2>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ to-dos */

/** A line's last few moves (all of a short one), for a list: the whole line is in its title. */
function lineTail(sans: readonly string[], keep = 6): string {
  if (!sans.length) return 'Start';
  if (sans.length <= keep) return formatLine([...sans]);
  return `… ${formatLine(sans.slice(-keep), sans.length - keep)}`;
}

/** A gap, with its color when a list has both (All chapters). */
type ColoredGap = ScopeGap & { color?: Color };

/** "White ·" before an item, in a list of both colors' (All chapters); nothing without a color. */
function ColorTag({ color }: { color?: Color }) {
  if (!color) return null;
  return (
    <>
      <span className={`color-tag ${color}`}>{colorName(color)}</span>
      {' · '}
    </>
  );
}

type TodoKind = 'gaps' | 'weak' | 'plans';
/** Which to-do shows its items: all of them side by side when there's room; on a phone, the one you opened. */
interface Todo {
  phone: boolean;
  open: TodoKind | null;
  toggle: (kind: TodoKind) => void;
}
const TODO_KEY = 'chess-prep:mapTodo';
/** Every to-do open, on any screen (the Coverage view's list of gaps). */
const ALL_OPEN: Todo = { phone: false, open: null, toggle: () => {} };

/**
 * To do: gaps to fill, weakest moves to drill and plans to write, in one card. Side by side when
 * there's room; on a phone, a row each (its count and main button), one of them open to its first few.
 */
function useTodo(): Todo & { show: (kind: TodoKind | null) => void } {
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState<TodoKind | null>(() => {
    const r = remembered(TODO_KEY);
    return r === 'none' ? null : r === 'weak' || r === 'plans' ? r : 'gaps';
  });
  const show = (kind: TodoKind | null) => {
    setOpen(kind);
    remember(TODO_KEY, kind ?? 'none');
  };
  return { phone, open, toggle: (kind) => show(open === kind ? null : kind), show };
}

/** One kind of to-do: its count and main button, a few items, then "Show all" and how it's counted. */
function TodoGroup({
  todo,
  kind,
  id,
  title,
  count,
  action,
  foot,
  children,
}: {
  todo: Todo;
  kind: TodoKind;
  id?: string;
  title: string;
  count?: number;
  action?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const open = !todo.phone || todo.open === kind;
  const name = (
    <>
      <span className={`todo-dot ${kind}`} aria-hidden />
      {title}
      {count !== undefined && <span className="todo-count">({count})</span>}
    </>
  );
  return (
    <section className={`todo-group ${kind} ${open ? 'open' : ''}`} id={id}>
      <div className="row todo-group-head">
        {todo.phone ? (
          <button className="todo-toggle" aria-expanded={open} onClick={() => todo.toggle(kind)}>
            <span className="todo-caret" aria-hidden>
              {open ? '▾' : '▸'}
            </span>
            <span className="todo-title">{name}</span>
          </button>
        ) : (
          <h3>{name}</h3>
        )}
        <span className="spacer" />
        {action}
      </div>
      {open && children}
      {open && foot && <div className="how-row">{foot}</div>}
    </section>
  );
}

const BOOST_LABEL: Record<GapBoost, string> = { deeper: '⚡ sharp line', sharp: '⚡ sharp', chapter: 'chapter goal' };
const boostHint = (deep: number): Record<GapBoost, string> => ({
  deeper: `Rarer than your goal, but in a line you marked to prepare ${deep}× deeper (⚡ in the builder)`,
  sharp: "Rarer than your goal, but only one or two of your moves hold after it: a sharp line, prepared until it's quiet",
  chapter: 'Rarer than your overall goal, but common within its chapter: each chapter covers at least 1 in N of its own games (Goal → change)',
});

/**
 * On the overview, after the chapters: the two commonest positions at your level your lines don't
 * answer yet (rare ones you can work out at the board), and a way to all of them.
 */
function CommonGaps({ gaps, run, onOpen, onAll }: { gaps: ColoredGap[]; run: boolean; onOpen: (gap: ColoredGap) => void; onAll: () => void }) {
  if (!run || !gaps.length) return null;
  return (
    <div className="panel col common-gaps" role="region" aria-label="Common gaps">
      <div className="row">
        <h2 style={{ margin: 0 }}>Common at your level, no answer yet</h2>
      </div>
      <ul className="todo-list">
        {gaps.slice(0, 2).map((g) => (
          <li key={g.key}>
            <span className="todo-what">
              <span className="mono small todo-line" title={g.path.length ? formatLine(g.path) : undefined}>
                {lineTail(g.path)}
              </span>
              <span className="muted small">
                <ColorTag color={g.color} />
                {g.san ? 'no answer' : 'your move'} · {oneIn(g.prob)} games
              </span>
            </span>
            <button className="small" onClick={() => onOpen(g)}>
              Add a move
            </button>
          </li>
        ))}
      </ul>
      {gaps.length > 2 && (
        <button className="linklike small" onClick={onAll}>
          All {gaps.length} gaps
        </button>
      )}
    </div>
  );
}

/** The common positions your lines don't answer, likeliest first — each opens where to add the move; Fill these, the first. */
function GapsTodo({
  todo,
  data,
  gaps,
  met,
  onOpen,
  onFill,
  few = FEW,
  id = 'map-gaps',
}: {
  todo: Todo;
  data: MapData;
  gaps: ColoredGap[];
  met: Map<string, number>;
  onOpen: (gap: ColoredGap) => void;
  onFill: () => void;
  /** How many show before "Show all". */
  few?: number;
  /** Its element's id, to scroll to (All chapters has a list for each color). */
  id?: string;
}) {
  const hint = boostHint(deeperFactor(useSettings().deeperFactor));
  const [all, setAll] = useState(false);
  const run = data.gapRun;
  const n = run ? Math.round(1 / run.threshold) : undefined;
  const shown = all ? gaps : gaps.slice(0, few);
  return (
    <TodoGroup
      todo={todo}
      kind="gaps"
      id={id}
      title="Gaps"
      count={run ? gaps.length : undefined}
      action={
        run &&
        gaps.length > 0 && (
          <button className="small" onClick={onFill} title="Opens the builder at the first gap; Next gap, under the board, takes you on to the others">
            Fill these
          </button>
        )
      }
      foot={
        run && (
          <>
            {gaps.length > few && (
              <button className="linklike small" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${gaps.length}`}
              </button>
            )}
            <HowCounted>
              A gap is a position you'll meet in at least 1 in {n} games (your goal) where your lines have no answer: an opponent move you
              don't answer, or your move with nothing prepared. Some are rarer but still count: sharp lines (prepared deeper) and each
              chapter's own goal. Likeliest first; “met” counts your games (the Games tab's period) that left your lines there.
            </HowCounted>
          </>
        )
      }
    >
      {!run ? (
        <p className="muted small">Run Coverage (above) to find the positions your lines don't answer yet.</p>
      ) : !gaps.length ? (
        <p className="small">
          <b className="good-text">✓ Done</b> <span className="muted">to your goal: everything you'll meet in 1 in {n} games has an answer.</span>
        </p>
      ) : (
        <ul className="todo-list">
          {shown.map((g) => (
            <li key={g.key}>
              <span className="todo-what">
                <span className="mono small todo-line" title={g.path.length ? formatLine(g.path) : undefined}>
                  {lineTail(g.path)}
                </span>
                <span className="muted small">
                  <ColorTag color={g.color} />
                  {g.san ? 'no answer' : 'your move'} · {oneIn(g.prob)} games
                  {met.get(g.key) ? (
                    <b className="warn-text" title="Your games (the Games tab's period) that left your lines here">
                      {' '}
                      · met in {met.get(g.key)}
                    </b>
                  ) : null}
                  {g.boost && (
                    <span className="sharp-tag" title={hint[g.boost]}>
                      {' '}
                      · {BOOST_LABEL[g.boost]}
                    </span>
                  )}
                </span>
              </span>
              <button className="small" onClick={() => onOpen(g)}>
                Prepare
              </button>
            </li>
          ))}
        </ul>
      )}
    </TodoGroup>
  );
}

/**
 * The moves you know least (training accuracy, recall, difficulty and slips in games) — to drill.
 * `moves`: the scope's insights, one list (or one per color, for All chapters, ranked together);
 * undefined while they load. `colors`: say each move's color.
 */
function WeakTodo({ todo, scopeId, moves, colors = false }: { todo: Todo; scopeId: string; moves?: readonly (readonly MoveInsight[])[]; colors?: boolean }) {
  const [all, setAll] = useState(false);
  const learned = !!moves?.some((l) => l.some((m) => m.mastery !== undefined));
  const ranked = useMemo(() => weakestAcross(moves ?? []), [moves]);
  const weak = ranked.slice(0, all ? 25 : FEW);
  const drill = (under?: string) => navigate('train', { rep: scopeId, mode: 'drill', under, t: String(Date.now()) });
  return (
    <TodoGroup
      todo={todo}
      kind="weak"
      title="Weakest moves"
      action={
        ranked.length > 0 && (
          <button className="small" onClick={() => drill()} title="Drill your weakest moves, weakest first">
            Drill them
          </button>
        )
      }
      foot={
        ranked.length > 0 && (
          <>
            {ranked.length > FEW && (
              <button className="linklike small" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : 'Show more'}
              </button>
            )}
            <HowCounted label="How are they ordered?">
              Weakest band first; within one, by how often you miss them, how likely you are to remember them now, and slips in your games.
            </HowCounted>
          </>
        )
      }
    >
      {!moves ? (
        <p className="muted small">…</p>
      ) : !learned ? (
        <p className="muted small">Nothing learned yet: learn some moves first.</p>
      ) : !ranked.length ? (
        <p className="muted small">Nothing weak: every move you've learned is solid, and you haven't missed one.</p>
      ) : (
        <ul className="todo-list">
          {weak.map((m) => {
            const s = strengthOf(m.card);
            const sans = [...m.path, m.move.san];
            return (
              <li key={m.move.id}>
                <span className="todo-what">
                  <span className="mono small todo-line" title={formatLine(sans)}>
                    {lineTail(sans)}
                  </span>
                  <span className="muted small">
                    {colors && <ColorTag color={m.card.color} />}
                    <span className={`str-swatch str-${s}`} /> {STRENGTH_LABEL[s]}
                    {m.attempts ? ` · missed ${m.misses} of ${m.attempts}` : ''}
                    {m.gameSlips ? ` · forgot ${m.gameSlips}× in games` : ''}
                  </span>
                </span>
                <button className="small" onClick={() => drill(m.move.id)} title="Drill this move and what follows it">
                  Drill
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </TodoGroup>
  );
}

/** What the Plans to-do reads for one color: its lines, their plans, and how often positions come up. */
interface PlanSource {
  color: Color;
  graph: RepGraph;
  plans: ReadonlyMap<string, PlanRef>;
  probs?: Record<string, number>;
}

/**
 * Your line ends without a plan — none on the line, or only one more than 5 moves back — likeliest
 * first: each opens the line's end in the builder to write one, or says the earlier one still applies.
 * `sources`: the scope's color (both, for All chapters, together); undefined while they load.
 */
function PlansTodo({ todo, sources, onOpen }: { todo: Todo; sources?: PlanSource[]; onOpen: (sans: string[], color: Color) => void }) {
  const [all, setAll] = useState(false);
  if (!sources)
    return (
      <TodoGroup todo={todo} kind="plans" title="Plans">
        <p className="muted small">…</p>
      </TodoGroup>
    );
  const colors = sources.length > 1;
  const perColor = sources.map((src) => {
    const ends = lineEnds(src.graph, src.plans);
    const items = ends.filter(needsPlan).map((e) => ({ e, prob: src.probs?.[e.path[e.path.length - 1].toKey] ?? 0 }));
    return { color: src.color, ends: ends.length, items };
  });
  const endCount = perColor.reduce((a, p) => a + p.ends, 0);
  const want = likeliestAcross(perColor, (a, b) => a.e.path.length - b.e.path.length);
  const shown = all ? want : want.slice(0, FEW);
  return (
    <TodoGroup
      todo={todo}
      kind="plans"
      id="map-plans"
      title="Plans"
      count={want.length}
      foot={
        endCount > 0 && (
          <>
            {want.length > FEW && (
              <button className="linklike small" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${want.length}`}
              </button>
            )}
            <HowCounted>
              A plan is what you're aiming for once a line's moves run out. A line end has one when there's a plan within 5 moves before it;{' '}
              {endCount - want.length} of your {endCount} line ends do. Likeliest lines first.
            </HowCounted>
          </>
        )
      }
    >
      {!endCount ? (
        <p className="muted small">No line ends yet.</p>
      ) : !want.length ? (
        <p className="muted small">Every line end has a plan.</p>
      ) : (
        <ul className="todo-list">
          {shown.map(({ e, prob: p, color }) => {
            const end = e.path[e.path.length - 1];
            const sans = e.path.map((m) => m.san);
            return (
              <li key={end.id}>
                <span className="todo-what">
                  <span className="mono small todo-line" title={formatLine(sans)}>
                    {lineTail(sans)}
                  </span>
                  <span className="muted small">
                    {colors && <ColorTag color={color} />}
                    {e.status === 'far' ? `nearest plan ${Math.ceil(e.back! / 2)} moves back` : 'no plan'}
                    {p ? ` · ${oneIn(p)} games` : ''}
                  </span>
                </span>
                <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  {e.status === 'far' && (
                    <button className="small" title={`The plan further back: ${e.plan!.text}`} onClick={() => void setPlanStill(sourcesOf(end), true)}>
                      Still applies
                    </button>
                  )}
                  <button className="small" onClick={() => onOpen(sans, color)}>
                    Write
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </TodoGroup>
  );
}
