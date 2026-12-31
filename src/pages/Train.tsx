import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ThumbChoice } from '../components/ThumbChoice';
import { MoveStrip, StripButton } from '../components/MoveStrip';
import { San } from '../components/PieceIcon';
import { BAR_ICONS } from '../components/icons';
import { TodayContinue, useTodayOn } from '../components/TodayCard';
import { FeedbackSheet, FrameBar, FrameSettings, useExerciseBoard, type FrameBack, type FrameQuit, type SheetKind } from '../components/ExerciseFrame';
import { SessionEnd, saidFacts, useFact, type EndFix } from '../components/SessionEnd';
import { moveToFix, openingFacts, sessionFact, USUAL_DAYS } from '../lib/sessionEnd';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Chess } from 'chessops/chess';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { getSettings, updateSettings, useSettings, type AppSettings } from '../db/settings';
import { gradeAnswer, markRightAgain } from '../db/repertoire';
import { MoveNote } from '../components/MoveNote';
import { useBoardScale } from '../components/BoardGrip';
import { SIDE_BUTTONS_COL, SIDE_WHEEL } from '../components/PhoneStudio';
import { BoardBar, useBoardLayout } from '../components/BoardButtons';
import { BoardControls, StepButtons } from '../components/BoardControls';
import { afterMove, MasterGames, PlanNote, useAllPlans } from '../components/PlanBox';
import { setPlanStill } from '../db/repertoire';
import { planAhead, planCover, type PlanRef } from '../lib/plans';
import { AnswerTimerInput } from '../components/AnswerTimerInput';
import { Board, type Arrow } from '../components/Board';
import { FenButton, PositionMenuItems, PositionTools } from '../components/PositionTools';
import { Empty, ProgressBar } from '../components/ui';
import { PHONE_QUERY, useActivityClock, useCards, useLearnedToday, useMediaQuery, startOfToday } from '../hooks';
import { LineCard } from '../components/LineCard';
import { mapLine } from '../lib/map';
import { loadScopeGraph, scopeIdsFor, useChaptersAndSets, type Scope } from '../db/scopes';
import { dayKey } from '../lib/buttonUsage';
import { coverageFor, lastMissed, learnedTodayCount, loadScopeCounts, metPositions, trainedCards } from '../db/training';
import { EXTRA_BATCH, startSession } from '../components/SessionButtons';
import { REVIEW_CAP } from '../lib/dayParts';
import { SavedText } from '../components/NoteText';
import { SquareWords } from '../components/SquareWords';
import { cardsOf, chapterOfMoveId, sourcesOf } from '../lib/chapters';
import { href, navigate, previousHash, replaceHash, scopeHref } from '../router';
import { compactLine, formatLine, moveNumberPrefix, playUci, posFromFen, startPos, type Color } from '../lib/chess';
import { sideArrow } from '../lib/lineTrail';
import type { RepGraph } from '../lib/graph';
import { asQuiz, metFirst, moveOrders, newMovesQuiz, orderCards, ordersFor, planLine, trainsAt, usefulFirst, type PlannedStep, type StepKind } from '../lib/trainer';
import { Builder } from './Repertoire';
import { computeInsights, movesForLine, movesUnder, weakestAcross, type MoveInsight } from '../lib/insights';
import { formatInterval, isDue, isNew, Rating, srsOf, type Grade } from '../lib/srs';
import type { RepMove, ReviewCard, ReviewLogEntry } from '../lib/types';
import { onControl, typingIn } from '../lib/typing';
import { dropTrainSession, loadTrainSession, saveTrainSession, type SavedTrainSession, type SessionMode } from '../services/trainSession';

/** Where a session goes back to: the Openings overview of what it trained ('all': as you left it). */
const mapHref = (rep: string) => scopeHref(rep === 'all' ? undefined : rep);

/**
 * Where a session goes back to when it ends: the page you started it from (the overview you were
 * scrolled down, a chapter's builder, Home), noted when it first opens and kept for the browser
 * session under its `t`, so a reload or Resume later still goes back there. Else `fallback`.
 */
const backLabel = (h: string) => {
  const top = h.replace(/^#\/?/, '').split(/[/?]/)[0];
  if (!top) return 'Back to Home';
  if (top === 'repertoire') return /^#?\/?repertoire\/[^?]/.test(h) ? 'Back to the builder' : 'Back to Openings';
  if (top === 'plan') return 'Back to Plan';
  return 'Back';
};

/** The frame's way back to where a session was started ("‹ Openings", "‹ Home"). */
function frameBack(h: string): FrameBack {
  const text = backLabel(h);
  return { href: h, label: text === 'Back' ? 'Back' : text.replace(/^Back to (the )?/, '').replace(/^./, (c) => c.toUpperCase()), title: text };
}

function sessionBack(t: string, fallback: string): string {
  const key = (t: string) => `chess-prep:trainFrom:${t}`;
  try {
    let from = sessionStorage.getItem(key(t));
    if (from === null) {
      const prev = previousHash();
      // Started from another session's end (Learn more, Drill what you missed): where that one goes back to.
      const prevT = prev.startsWith('#/train') ? new URLSearchParams(prev.split('?')[1] ?? '').get('t') : null;
      from = prev.startsWith('#/train') ? (prevT && sessionStorage.getItem(key(prevT))) || '' : prev;
      sessionStorage.setItem(key(t), from);
    }
    return from || fallback;
  } catch {
    return fallback;
  }
}

export function TrainPage({ route }: PageProps) {
  const mode = route.query.get('mode') as SessionMode | null;
  const isSession = mode === 'review' || mode === 'learn' || mode === 'drill';
  const rep = route.query.get('rep') ?? 'all';
  const under = route.query.get('under') ?? undefined;
  const at = route.query.get('at') ?? undefined;
  const t = route.query.get('t');
  // A session's place is kept under its `t` (when it was started), so a link without one gets one:
  // in place, so Back and the Repertoire tab come back to this session, not a new one.
  useEffect(() => {
    if (isSession && !t) replaceHash(href('train', { ...Object.fromEntries(route.query), t: String(Date.now()) }));
  }, [isSession, t, route]);
  if (isSession && t)
    return (
      <SessionLoader
        key={route.query.toString()}
        mode={mode}
        repParam={rep}
        under={under}
        at={at}
        extra={Number(route.query.get('extra')) || undefined}
        max={Number(route.query.get('max')) || undefined}
        missedFrom={route.query.get('missed') ?? undefined}
        t={t}
        address={href('train', Object.fromEntries(route.query))}
      />
    );
  if (isSession) return <div className="muted">Preparing session…</div>;
  // The Train tab is part of the Repertoire tab now (App sends #/train there): only sessions are shown here.
  return null;
}

/* ---------------------------------------------------------------- session */

interface SessionSetup {
  mode: SessionMode;
  /** What's trained, as the address has it ('all', a color, `set:<id>` or a chapter). */
  repParam: string;
  /** The session's start (its address's `t`) and address: its place is kept under them. */
  t: string;
  address: string;
  /** The scopes trained (one per color), by id; lines and graphs are keyed by scope id. */
  reps: Map<string, Scope>;
  graphs: Map<string, RepGraph>;
  queue: ReviewCard[];
  settings: AppSettings;
  notes: string[];
  /** Each repertoire's last coverage run: how often positions come up (orders move orders). */
  probs: Map<string, Record<string, number>>;
  /** Your moves never learned (card ids = scope move ids): a review or drill line teaches them where it meets them. */
  unlearned: Set<string>;
  /**
   * Reviews with "Only train positions as common as your goal" on: each scope's trained positions
   * (trainsAt). Lines stop before a rarer one instead of running on to the end of the branch.
   */
  within: Map<string, (key: string) => boolean>;
  /** Where you were, when this session's address was opened before (left for another tab, Back, a reload). */
  resume?: SavedTrainSession;
}

const WEAK_DRILL_SIZE = 20;

function SessionLoader({
  mode,
  repParam,
  under,
  at,
  extra,
  max,
  missedFrom,
  t,
  address,
}: {
  mode: SessionMode;
  repParam: string;
  under?: string;
  at?: string;
  extra?: number;
  /** At most this many moves (the day's share on Home's Today): a review's most useful, or new ones. */
  max?: number;
  /** Drill what you missed: the `t` of the session whose misses to drill. */
  missedFrom?: string;
  t: string;
  address: string;
}) {
  const [setup, setSetup] = useState<SessionSetup | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await getSettings();
      const reps: Scope[] = [];
      const graphs = new Map<string, RepGraph>();
      const probs = new Map<string, Record<string, number>>();
      const queue: ReviewCard[] = [];
      const notes: string[] = [];
      const unlearned = new Set<string>();
      const now = Date.now();
      const runs = await db.coverage.toArray();
      // Positions from your games: Learn takes their moves first. (A move you added after a game, in a
      // position rarer than your goal, stays in your file without being trained: the one-move rule is
      // about adding it, not drilling it.)
      const met = mode === 'learn' ? await metPositions(s) : undefined;
      const within = new Map<string, (key: string) => boolean>();
      // Reviews: a line goes on through positions common enough, or where you've
      // learned your move, and stops before a rare one where you haven't.
      const limit = async (scope: Scope, graph: RepGraph) => {
        const cov = s.trainOnlyLikely && mode === 'review' ? coverageFor(scope, runs) : undefined;
        if (!cov) return;
        const common = trainsAt(cov);
        const colorCards = await db.cards.where('color').equals(scope.color).toArray();
        const known = new Set(cardsOf(graph, colorCards).filter((c) => !isNew(c)).map((c) => c.fromKey));
        within.set(scope.id, (key) => common(key) || known.has(key));
      };
      const resume = loadTrainSession(t);
      if (resume && resume.mode === mode) {
        // Carry on: the same queue, in the same order, with the cards as they are now.
        for (const id of resume.scopes) {
          const loaded = await loadScopeGraph(id);
          if (!loaded) continue;
          reps.push(loaded.scope);
          graphs.set(loaded.scope.id, loaded.graph);
          const cov = coverageFor(loaded.scope, runs);
          if (cov) probs.set(loaded.scope.id, cov.probs);
          await limit(loaded.scope, loaded.graph);
        }
        const cards = (await db.cards.bulkGet(resume.queue)).filter((c): c is ReviewCard => !!c);
        if (!cancelled)
          setSetup({
            mode,
            repParam,
            t,
            address,
            reps: new Map(reps.map((r) => [r.id, r])),
            graphs,
            queue: cards,
            settings: s,
            notes: resume.notes,
            probs,
            unlearned: new Set(resume.teach),
            within,
            resume,
          });
        return;
      }
      // Drill what you missed: the moves that session's counts say you missed.
      const missedIds = missedFrom ? new Set(loadTrainSession(missedFrom)?.answered.filter(([, , missed]) => missed).map(([id]) => id)) : undefined;
      // Drilling your weakest moves: each scope's candidates, to pick the weakest of them all together.
      const weakest: { pool: ReviewCard[]; graph: RepGraph; probs?: Record<string, number>; moves: MoveInsight[] }[] = [];
      // The scopes whose rare moves can't be left out yet (one note for all of them, not one each).
      const unweighed: string[] = [];
      for (const id of scopeIdsFor(repParam)) {
        const loaded = await loadScopeGraph(id);
        if (!loaded) continue;
        const { scope: rep, graph } = loaded;
        reps.push(rep);
        graphs.set(rep.id, graph);
        const colorCards = await db.cards.where('color').equals(rep.color).toArray();
        const cards = cardsOf(graph, colorCards);
        // A review line teaches the moves you never learned that it meets: only those you'd learn (a
        // drill, of a line you chose, teaches every one).
        const teachable = mode === 'review' ? trainedCards(rep, graph, colorCards, s, runs) : cards;
        for (const c of teachable) if (isNew(c)) unlearned.add(c.id);
        const cov = coverageFor(rep, runs);
        if (cov) probs.set(rep.id, cov.probs);
        await limit(rep, graph);
        if (mode === 'drill') {
          // Drilling a chosen line or move takes every move in it, learned or not (drilling one counts as
          // learning it); the weakest-moves drill only has learned moves to choose from.
          let pool = cards.filter((c) => (at || under || missedIds?.size ? true : !isNew(c)));
          if (at) {
            const ids = movesForLine(graph, at);
            pool = pool.filter((c) => ids.has(c.id));
          } else if (under) {
            const ids = movesUnder(graph, under);
            pool = pool.filter((c) => ids.has(c.id));
          } else if (missedIds?.size) {
            pool = pool.filter((c) => missedIds.has(c.id));
          } else {
            const inScope = new Set(cards.map((c) => c.id));
            const logs = (await db.reviewLog.where('color').equals(rep.color).toArray()).filter((l) => inScope.has(l.cardId));
            weakest.push({ pool, graph, probs: cov?.probs, moves: computeInsights({ graph, cards, logs, srs: srsOf(s) }).moves });
            continue;
          }
          queue.push(...orderCards(pool, graph, cov?.probs));
          continue;
        }
        // The same cards the due and new counts everywhere are taken from — or, from a position you picked
        // (`at`: the line to it and everything after it), every move in that line: you chose it, so new moves
        // rarer than your goal come too (as the builder's Train from here counts them), as the daily limit
        // doesn't apply either.
        let pool = (at ? cards : trainedCards(rep, graph, colorCards, s, runs)).filter((c) => (mode === 'review' ? isDue(c, now) : isNew(c)));
        if (at) {
          const ids = movesForLine(graph, at);
          pool = pool.filter((c) => ids.has(c.id));
        }
        // (Only where it has moves for this session: an empty color's note would only puzzle someone new.)
        if (s.trainOnlyLikely && !cov && pool.length) unweighed.push(`“${rep.name}”`);
        queue.push(...orderCards(pool, graph, cov?.probs));
      }
      if (unweighed.length)
        notes.push(
          `Every move of ${unweighed.join(' and ')} is included, rare ones too: Tabiya hasn't looked up yet how often ${unweighed.length > 1 ? 'their' : 'its'} lines come up in games.`,
        );
      if (weakest.length) {
        // The weakest of all of them (both colors, when training everything), as the Repertoire tab lists them.
        const ids = new Set(weakestAcross(weakest.map((w) => w.moves)).slice(0, WEAK_DRILL_SIZE).map((m) => m.card.id));
        for (const w of weakest) queue.push(...orderCards(w.pool.filter((c) => ids.has(c.id)), w.graph, w.probs));
      }
      let finalQueue = queue;
      if (mode === 'learn') {
        // extra: a batch on top of the daily limit, when you ask for more. Learning from a position you
        // picked: a batch, even when today's are done.
        const left = extra ?? (at ? s.newPerDay : Math.max(0, s.newPerDay - (await learnedTodayCount())));
        const fromGames = new Set(reps.flatMap((r) => [...(met?.[r.color] ?? [])]));
        finalQueue = metFirst(queue, fromGames).slice(0, max ? Math.min(left, max) : left);
      } else if (mode === 'review' && max && queue.length > max) {
        // The day's share (Home's Today): the most useful of what's due, whichever color (the queue is White's, then
        // Black's), then in the session's own order. How often each comes up is known once every color has a
        // coverage run; a position the run doesn't have is rarer than its goal.
        const covs = new Map(reps.map((r) => [r.color, coverageFor(r, runs)]));
        const known = [...covs.values()].every((c) => !!c);
        const reach = (c: ReviewCard) => {
          const cov = known ? covs.get(c.color) : undefined;
          return cov && (cov.probs[c.fromKey] ?? cov.threshold / 2);
        };
        const keep = new Set(usefulFirst(queue, reach, now, srsOf(s)).slice(0, max).map((c) => c.id));
        finalQueue = queue.filter((c) => keep.has(c.id));
      }
      if (!cancelled)
        setSetup({ mode, repParam, t, address, reps: new Map(reps.map((r) => [r.id, r])), graphs, queue: finalQueue, settings: s, notes, probs, unlearned, within });
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, repParam, under, at, extra, max, missedFrom, t, address]);

  if (!setup) return <div className="muted">Preparing session…</div>;
  if (!setup.queue.length && !setup.resume?.finished)
    return (
      <Empty>
        {mode === 'review'
          ? 'Nothing due right now 🎉'
          : mode === 'learn'
            ? 'No new moves to learn: there are no lines here yet, or today’s new moves are done (how many a day: Settings → Training).'
            : 'Nothing to drill here yet — learn some moves first.'}
        <div style={{ marginTop: 12 }}>
          <a className="btn" href={mapHref(repParam)}>
            Back to Openings
          </a>
        </div>
      </Empty>
    );
  return <Session setup={setup} />;
}

interface LineState {
  repId: string;
  steps: PlannedStep[];
  phase: 'show' | 'quiz';
  /** The trained position can be reached by several move orders: which one this is (0-based) of how many. */
  order?: { index: number; count: number };
  /** A missed position again, at the end of the session (practice only: it was graded already). */
  repeat?: boolean;
  /** The replay after a review line that taught you new moves: just those, from memory (graded as learning them). */
  newMoves?: boolean;
}

/** A random order (Fisher–Yates). */
function shuffled<T>(xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

type Feedback = { kind: 'good' | 'bad' | 'hint' | 'show' | 'info'; text: ReactNode } | null;

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** After a timed answer: how the answer timer graded it, when it wasn't plain Good. */
function Speed({ grade, ms }: { grade: Grade; ms?: number }) {
  if (ms === undefined || (grade !== Rating.Easy && grade !== Rating.Hard)) return null;
  return (
    <span className="muted">
      {' '}
      · {grade === Rating.Easy ? 'quick' : 'slow'} ({seconds(ms)}): <b className={grade === Rating.Easy ? 'good-text' : 'warn-text'}>{grade === Rating.Easy ? 'Easy' : 'Hard'}</b>
    </span>
  );
}

/**
 * The answer timer on a question: a bar running down over the time you have. It reads the session's
 * clock (which only runs while the app is on screen); green while an answer would still be Easy.
 */
function AnswerClock({ limitMs, elapsed }: { limitMs: number; elapsed: () => number }) {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    setMs(elapsed());
    const t = setInterval(() => setMs(elapsed()), 200);
    return () => clearInterval(t);
  }, [elapsed]);
  const left = Math.max(0, limitMs - ms);
  const phase = ms > limitMs ? 'over' : 'ok';
  // No room of its own: the seconds sit at the end of the first line, the bar along the box's top.
  return (
    <span
      className={`answer-clock ${phase}`}
      role="timer"
      title="Answer timer (⚙ Settings): a right answer in time is Good, slower Hard (and Easy when quick on a move you know well)"
    >
      <span className="answer-clock-bar" aria-hidden="true">
        <span style={{ width: `${(left / limitMs) * 100}%` }} />
      </span>
      <span className="answer-clock-time small">{phase === 'over' ? 'over time · Hard' : `${Math.ceil(left / 1000)} s`}</span>
    </span>
  );
}

/** The note to show for a move you missed: its first chapter's (a union move can stand for several). */
const noteFor = (m: RepMove) => ({ id: sourcesOf(m)[0], san: m.san, card: m.id });
/** How long a line with a miss stays before the next one starts by itself (ms), and without one. */
const AFTER_MISS_MS = 2000;
const AFTER_LINE_MS = 800;

/** Steps the app plays for you: the opponent's moves, and your moves that aren't being asked. */
function playedForYou(step: PlannedStep): boolean {
  return step.kind === 'auto';
}

/** Moves of a scope's graph by id (a saved line or path); undefined when one is gone (its chapter changed since). */
function movesById(graph: RepGraph | undefined, ids: readonly string[]): RepMove[] | undefined {
  if (!graph) return undefined;
  const out: RepMove[] = [];
  for (const id of ids) {
    const m = graph.byId.get(id);
    if (!m) return undefined;
    out.push(m);
  }
  return out;
}

/** The board after the first `n` moves of a line. */
function positionAfter(moves: readonly RepMove[], n: number): Chess {
  let p: Chess = startPos();
  for (const m of moves.slice(0, n)) {
    const r = playUci(p, m.uci);
    if (!r) break;
    p = r.pos;
  }
  return p;
}

type Answered = Map<string, { san: string; missed: boolean }>;

/** The session's counts: every move you've answered, once each (wherever it came up), and the ones you missed. */
function countAnswers(answered: Answered) {
  let failed = 0;
  for (const a of answered.values()) if (a.missed) failed++;
  return { done: answered.size, correct: answered.size - failed, failed };
}

/** Where a session was, back from a saved place (see services/trainSession), with the moves looked up again. */
function restoreSession(setup: SessionSetup) {
  const s = setup.resume;
  const graphs = setup.graphs;
  const missedPos = new Map<string, { scopeId: string; path: RepMove[] }>();
  for (const [id, scopeId, ids] of s?.missedPos ?? []) {
    const path = movesById(graphs.get(scopeId), ids);
    if (path) missedPos.set(id, { scopeId, path });
  }
  const played = new Map<string, { scopeId: string; path: RepMove[]; missed: Set<string> }>();
  for (const p of s?.played ?? []) {
    const path = movesById(graphs.get(p.scopeId), p.path);
    if (path) played.set(p.path.join(' '), { scopeId: p.scopeId, path, missed: new Set(p.missed) });
  }
  const saved = s?.line;
  const moves = saved && movesById(graphs.get(saved.repId), saved.steps.map(([id]) => id));
  let line: { state: LineState; idx: number } | undefined;
  if (saved && moves?.length) {
    const steps = moves.map((move, i) => ({ move, kind: saved.steps[i][1] as StepKind }));
    const { repId, phase, order, repeat, newMoves } = saved;
    line = { state: { repId, steps, phase, order, repeat, newMoves }, idx: Math.min(saved.idx, steps.length) };
  }
  return {
    pending: new Set(s ? s.pending : setup.queue.map((c) => c.id)),
    seen: new Set(s?.seen),
    graded: new Set(s?.graded),
    answered: new Map(s?.answered.map(([id, san, missed]) => [id, { san, missed }])) as Answered,
    missedPos,
    repeat: s?.repeat ?? { started: false, queue: [] as string[], round: 0, roundMissed: false },
    played,
    line,
    lineSaved: line ? saved : undefined,
  };
}

function Session({ setup }: { setup: SessionSetup }) {
  const { mode, reps, queue, settings } = setup;
  // Opening training: the study third (the Plan tab).
  useActivityClock({ third: 'study', topic: 'openings', what: `train-${mode}` });
  // Back to a session you'd left: everything as it was (once, when it opens).
  const [restored] = useState(() => restoreSession(setup));
  const resumed = restored.line?.state;
  // Graphs are refreshed after you edit a line mid-session (Edit line), so keep them in a ref.
  const graphsRef = useRef(setup.graphs);
  const [editing, setEditing] = useState<{ repId: string; chapterId: string; line: string } | null>(setup.resume?.editing ?? null);
  // Cards are per color; each color has one scope in a session.
  const scopeIdOf = useMemo(() => new Map([...reps.values()].map((r) => [r.color, r.id])), [reps]);
  const pendingRef = useRef(restored.pending);
  // Moves you've never learned, until a line teaches them (then they're learning, like any other).
  const teachRef = useRef(new Set(setup.unlearned));
  const [line, setLine] = useState<LineState | null>(resumed ?? null);
  const [idx, setIdx] = useState(restored.line?.idx ?? 0);
  const [pos, setPos] = useState<Chess>(() => (resumed ? positionAfter(resumed.steps.map((s) => s.move), restored.line!.idx) : startPos()));
  const [lastMove, setLastMove] = useState<string | undefined>(() => (resumed && restored.line!.idx ? resumed.steps[restored.line!.idx - 1].move.uci : undefined));
  const [wrong, setWrong] = useState(restored.lineSaved?.wrong ?? 0);
  const [hint, setHint] = useState(restored.lineSaved?.hint ?? false);
  const [feedback, setFeedback] = useState<Feedback>(resumed ? { kind: 'info', text: 'Back where you left off.' } : null);
  const [flash, setFlash] = useState<'good' | 'bad' | 'hint' | null>(null);
  // Every move you've answered this session, once each, and whether you missed it: the counts
  // during the session and at its end, the same moves the cards at the end list.
  const answeredRef = useRef(restored.answered);
  const [stats, setStats] = useState(() => countAnswers(restored.answered));
  const answer = (move: RepMove, missed: boolean) => {
    const had = answeredRef.current.get(move.id);
    answeredRef.current.set(move.id, { san: move.san, missed: missed || !!had?.missed });
    setStats(countAnswers(answeredRef.current));
  };
  const [finished, setFinished] = useState(!!setup.resume?.finished);
  const feedbackToken = useRef(0);
  // Trainer options (⚙): read live, so a change applies from the next line.
  const live = useSettings();
  // The buttons around the board (Settings → Board): at the strip's end (compact) or in a bar at the foot.
  const layout = useBoardLayout();
  const bars = layout !== 'compact';
  // Phones: the board's size, chosen with the grip under it (like the builder's).
  const boardSize = useBoardScale(
    'train',
    () => {
      // (Soft stops where the move strip just fits beside the board: buttons under it, or in a column of their own.)
      const w = phoneBox.current?.clientWidth;
      return w ? [w - 8 - SIDE_WHEEL, ...(bars ? [] : [w - 8 - SIDE_WHEEL - 8 - SIDE_BUTTONS_COL])] : [];
    },
    () => phoneBox.current?.clientWidth,
  );
  // A computer: the board as big as the window allows, the side column right beside it.
  const exerciseBoard = useExerciseBoard();
  // …and made small enough, the buttons go beside it (on your thumb's side) instead of under everything.
  const phoneBox = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState(false);
  // (…and with room for its buttons in a column of their own beside it, rather than under it.)
  const [besideWide, setBesideWide] = useState(false);
  useLayoutEffect(() => {
    const box = phoneBox.current;
    const board = boardSize.boardRef.current;
    if (!box || !board) return setBeside(false);
    // (Room for the move strip, upright, with its buttons under it, and the gap.)
    const check = () => {
      const room = box.clientWidth - board.getBoundingClientRect().width;
      // (Room for the strip and the gap; then also for the buttons' own column and its gap.)
      setBeside(room >= 8 + SIDE_WHEEL);
      setBesideWide(room >= 8 + SIDE_WHEEL + 8 + SIDE_BUTTONS_COL);
    };
    const ro = new ResizeObserver(check);
    ro.observe(box);
    ro.observe(board);
    check();
    return () => ro.disconnect();
  });
  const [showOptions, setShowOptions] = useState(false);
  const askRef = useRef<'all' | 'skip' | 'due'>('skip');
  askRef.current = live.trainMoves;
  const untilRightRef = useRef(false);
  untilRightRef.current = live.trainRepeatUntilRight;
  // Positions you missed (by card), with the moves to them — they come back at the end of the session
  // (learn, review or drill), in random order; with "until right", until a whole round goes without a miss.
  const missedPosRef = useRef(restored.missedPos);
  const repeatRef = useRef(restored.repeat);
  const [repeatInfo, setRepeatInfo] = useState<{ left: number; total: number; round: number } | null>(setup.resume?.repeatInfo ?? null);
  // Your moves played so far in this session (Skip repeats). A new session starts empty.
  const seenRef = useRef(restored.seen);
  // Moves graded this session: a drill grades each move you play once, wherever it comes up.
  const gradedRef = useRef(restored.graded);

  // The answer timer (⚙): time spent on the question you're on, counting only while the app is on
  // screen — so switching away doesn't make an answer slow. It restarts with every position.
  const clockRef = useRef<{ spent: number; since: number | null }>({ spent: 0, since: null });
  const answerMs = useCallback(() => {
    const c = clockRef.current;
    return c.spent + (c.since === null ? 0 : performance.now() - c.since);
  }, []);
  useEffect(() => {
    const onVisibility = () => {
      const c = clockRef.current;
      const now = performance.now();
      if (document.hidden) {
        if (c.since !== null) (c.spent += now - c.since), (c.since = null);
      } else if (c.since === null) c.since = now;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useEffect(() => {
    clockRef.current = { spent: 0, since: document.hidden ? null : performance.now() };
  }, [line, idx]);

  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flashFor = (f: 'good' | 'bad' | 'hint') => {
    clearTimeout(flashTimer.current);
    setFlash(f);
    flashTimer.current = setTimeout(() => setFlash(null), 600);
  };

  const nextLine = useCallback(() => {
    const pending = pendingRef.current;
    for (const card of queue) {
      if (!pending.has(card.id)) continue;
      const scopeId = scopeIdOf.get(card.color) ?? '';
      const graph = graphsRef.current.get(scopeId);
      const move = graph?.byId.get(card.id);
      if (!graph || !move) {
        pending.delete(card.id);
        continue;
      }
      // A transposed position: each review takes the next move order into it (most common first),
      // so over time you practice reaching it every way your repertoire allows.
      const orders = ordersFor(moveOrders(graph, move.fromKey, setup.probs.get(scopeId), 16), move).slice(0, 8);
      let index = orders.length ? card.reps % orders.length : 0;
      const learn = mode === 'learn';
      const seen = !learn && askRef.current === 'skip' ? seenRef.current : undefined;
      const dueOnly = !learn && askRef.current === 'due';
      if (seen && orders.length > 1) {
        // Skip repeats: take the move order with the most of your moves not yet played this session
        // (ties keep the rotation), e.g. into the Four Knights via 2.Nc3 once 2.Nf3 has been played.
        const fresh = (o: RepMove[]) => o.filter((m) => m.mine && !seen.has(m.id)).length;
        let best = index;
        for (let k = 1; k < orders.length; k++) {
          const i = (index + k) % orders.length;
          if (fresh(orders[i]) > fresh(orders[best])) best = i;
        }
        index = best;
      }
      // Review and drills: every line is played from move 1 (your earlier moves too) to the end of the
      // branch — with Skip repeats, minus what you've already played this session; with Due only, just
      // the due moves (the rest is played for you). Learn: only the new moves are asked; the moves you
      // already know are played for you.
      const steps = planLine(graph, move, pending, learn ? 'learn' : 'review', {
        leadIn: !learn && !dueOnly,
        via: orders[index],
        seen,
        dueOnly,
        teach: learn ? undefined : teachRef.current,
        within: setup.within.get(scopeId),
      });
      if (!steps.some((s) => s.kind === 'quiz' || s.kind === 'show')) {
        pending.delete(card.id);
        continue;
      }
      setLine({
        repId: scopeId,
        steps,
        phase: mode === 'learn' ? 'show' : 'quiz',
        order: orders.length > 1 ? { index, count: orders.length } : undefined,
      });
      setIdx(0);
      setPos(startPos());
      setLastMove(undefined);
      setWrong(0);
      setHint(false);
      setFeedback(null);
      return;
    }
    // Then the positions you missed, again.
    const rr = repeatRef.current;
    const missed = [...missedPosRef.current.keys()];
    if (missed.length) {
      if (!rr.started) {
        rr.started = true;
        rr.queue = shuffled(missed);
        rr.round = 1;
        rr.roundMissed = false;
      } else if (!rr.queue.length && untilRightRef.current && rr.roundMissed) {
        rr.queue = shuffled(missed);
        rr.round++;
        rr.roundMissed = false;
      }
      const id = rr.queue.shift();
      const item = id ? missedPosRef.current.get(id) : undefined;
      if (item) {
        // Straight to the position: the moves before it are already on the board.
        setLine({ repId: item.scopeId, steps: item.path.map((m, i) => ({ move: m, kind: i === item.path.length - 1 ? 'practice' : 'auto' })), phase: 'quiz', repeat: true });
        setIdx(item.path.length - 1);
        setPos(positionAfter(item.path, item.path.length - 1));
        setLastMove(item.path.length > 1 ? item.path[item.path.length - 2].uci : undefined);
        setWrong(0);
        setHint(false);
        setFeedback(null);
        setRepeatInfo({ left: rr.queue.length + 1, total: missed.length, round: rr.round });
        return;
      }
    }
    setLine(null);
    setFinished(true);
  }, [mode, queue, setup.probs, setup.within, scopeIdOf]);

  // Switching which moves are asked (All / Skip repeats / Due only) takes effect at once on a line you
  // haven't played a move in yet: it's planned again (the same card, the new way).
  const askedMode = useRef(live.trainMoves);
  useEffect(() => {
    if (askedMode.current === live.trainMoves) return;
    askedMode.current = live.trainMoves;
    if (!live.loaded || mode === 'learn' || !line || line.repeat) return;
    if (line.steps.slice(0, idx).every((st) => st.kind === 'auto')) nextLine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.trainMoves]);

  // The first line — unless you're back in a session, where you are already. Once your trainer options
  // are read (before that they're the defaults, and the first line would ignore Due only, say).
  const resumedRef = useRef(!!resumed || finished);
  useEffect(() => {
    if (!resumedRef.current && live.loaded) nextLine();
  }, [nextLine, live.loaded]);

  // The move you last missed — its note opens for reading/editing once the answer is revealed.
  const [noteMove, setNoteMove] = useState<{ id: string; san: string; card?: string } | undefined>(restored.lineSaved?.noteMove);
  // A finished line waits for Continue (so you can edit it or its note) — unless Auto-advance is on: then one with a
  // miss stays a moment, and waits only for a move you'd missed before this month, or once you touch the note or the board.
  // (Missed positions again go straight on when you get them right.)
  // A review line that taught you new moves isn't over: their replay comes next.
  const teaching = !!line && line.phase === 'quiz' && !line.repeat && !line.newMoves && line.steps.some((s) => s.kind === 'show');
  // Plans: at the line's end (its last pass — not before the replay of new moves, not missed
  // positions), its plan to recall, or a box to write one when it's a line end without any.
  const plans = useAllPlans();
  const [planShown, setPlanShown] = useState(false);
  const linePath = line ? line.steps.map((st) => st.move) : [];
  const lineGraph = line ? graphsRef.current.get(line.repId) : undefined;
  const atLineEnd = !!line && line.phase === 'quiz' && idx >= line.steps.length && !line.repeat && !teaching;
  const cover = plans && linePath.length ? planCover(linePath, plans) : undefined;
  const endMove = linePath[linePath.length - 1];
  const isLineEnd = !!endMove && endMove.mine && !!lineGraph && lineGraph.childrenOf(endMove.toKey).length === 0;
  const planAtEnd = atLineEnd && cover && (cover.plan || isLineEnd) ? cover : undefined;
  // Recalling a plan waits for Continue, even with Auto-advance.
  const planHold = !!planAtEnd?.plan && live.trainRecallPlans;
  const holdAtEnd =
    !!line &&
    line.phase === 'quiz' &&
    idx >= line.steps.length &&
    ((teaching ? !!noteMove : (!live.trainAutoNext && !line.repeat) || !!noteMove) || planHold);
  const lineSince = useRef(restored.lineSaved?.since ?? Date.now());
  const missedCard = noteMove?.card ?? noteMove?.id;
  const [missedBefore, setMissedBefore] = useState<{ card: string; at?: number }>();
  useEffect(() => {
    if (!missedCard) return;
    let on = true;
    void lastMissed(missedCard, lineSince.current).then((at) => on && setMissedBefore({ card: missedCard, at }));
    return () => {
      on = false;
    };
  }, [missedCard]);
  // (Missed again as one of the missed positions: that's twice today.)
  const lastMiss = missedBefore?.card === missedCard ? missedBefore?.at : undefined;
  const again = !!line?.repeat || lastMiss !== undefined;
  const missedOn = lastMiss === undefined || dayKey(lastMiss) === dayKey(Date.now()) ? 'earlier today' : `on ${new Date(lastMiss).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  const [stay, setStay] = useState(false);
  const goesOn = holdAtEnd && live.trainAutoNext && !!noteMove && !planHold && !again && missedBefore?.card === missedCard && !stay;
  // A touch of the note any time after the miss, or of anything once the line is over, and it stays.
  const overRef = useRef(false);
  overRef.current = holdAtEnd;
  const asksNote = !!noteMove;
  useEffect(() => {
    if (!asksNote) return;
    const touched = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.key === 'Enter' || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))) return;
      if (overRef.current || (e.target instanceof Element && e.target.closest('.movenote'))) setStay(true);
    };
    const kinds = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const k of kinds) window.addEventListener(k, touched, { capture: true, passive: true });
    return () => {
      for (const k of kinds) window.removeEventListener(k, touched, { capture: true });
    };
  }, [asksNote]);
  // Learn: where a new line is going, up front.
  const planUpFront = line?.phase === 'show' && plans && lineGraph ? planAhead(lineGraph, linePath, plans) : undefined;
  // The lines you played (with the moves you missed), for the cards at the end of the session.
  const playedRef = useRef(restored.played);
  const missedRef = useRef(new Set<string>(restored.lineSaved?.missed));
  const recordLine = () => {
    if (!line || line.phase !== 'quiz' || !line.steps.length || line.repeat) return;
    const path = line.steps.map((s) => s.move);
    const key = path.map((m) => m.id).join(' ');
    const had = playedRef.current.get(key);
    playedRef.current.set(key, { scopeId: line.repId, path, missed: new Set([...(had?.missed ?? []), ...missedRef.current]) });
  };
  /** The new moves a review line just taught you, from memory: the line again from move 1, quizzing only them. */
  const replayNewMoves = () => {
    if (!line) return;
    recordLine();
    setLine({ ...line, steps: newMovesQuiz(line.steps), newMoves: true });
    setIdx(0);
    setPos(startPos());
    setLastMove(undefined);
    setWrong(0);
    setHint(false);
    setFeedback({ kind: 'info', text: 'Now the new moves from memory — the rest is played for you.' });
  };
  const continueAfterLine = () => {
    if (teaching) return replayNewMoves();
    recordLine();
    nextLine();
  };
  // Edit line opens the line in the chapter its last move comes from.
  const editLine = () => {
    const last = line?.steps[line.steps.length - 1];
    if (!line || !last) return;
    setEditing({ repId: line.repId, chapterId: chapterOfMoveId(sourcesOf(last.move)[0]), line: line.steps.map((s) => s.move.san).join(' ') });
  };
  // Back from the builder: reload what's being trained (moves may have been added or deleted), then go on.
  const finishEditing = async () => {
    if (!editing) return;
    const loaded = await loadScopeGraph(editing.repId);
    if (loaded) graphsRef.current = new Map(graphsRef.current).set(editing.repId, loaded.graph);
    setEditing(null);
    continueAfterLine();
  };

  // Auto-play opponent moves and moves that are not being tested; handle end of line.
  useEffect(() => {
    if (!line || finished) return;
    if (idx >= line.steps.length) {
      if (holdAtEnd && !goesOn) return;
      const t = setTimeout(() => {
        if (line.phase === 'show') {
          setLine({ ...line, steps: asQuiz(line.steps), phase: 'quiz' });
          setIdx(0);
          setPos(startPos());
          setLastMove(undefined);
          setFeedback({ kind: 'info', text: 'Now play the line from memory.' });
        } else if (teaching) {
          replayNewMoves();
        } else {
          recordLine();
          nextLine();
        }
      }, goesOn ? AFTER_MISS_MS : AFTER_LINE_MS);
      return () => clearTimeout(t);
    }
    const step = line.steps[idx];
    if (!playedForYou(step)) return;
    const beforeUser = line.steps[idx + 1] && !playedForYou(line.steps[idx + 1]);
    const delay = idx === 0 ? 350 : beforeUser ? settings.autoPlayDelayMs : Math.min(140, settings.autoPlayDelayMs);
    const t = setTimeout(() => {
      const r = playUci(pos, step.move.uci);
      if (!r) {
        nextLine();
        return;
      }
      setPos(r.pos);
      setLastMove(r.uci);
      setIdx(idx + 1);
    }, delay);
    return () => clearTimeout(t);
  }, [line, idx, pos, finished, nextLine, settings.autoPlayDelayMs, holdAtEnd, goesOn]);

  const step = line && idx < line.steps.length ? line.steps[idx] : undefined;
  const waiting = !!step && !!line && !playedForYou(step);
  // Timed: a question that's graded, in a review or drill (Learn has just shown you the line; missed
  // positions coming back are practice).
  const limitMs = Math.max(0, live.trainAnswerSeconds || 0) * 1000;
  const timed =
    !!limitMs &&
    !!line &&
    !!step &&
    waiting &&
    line.phase === 'quiz' &&
    !line.repeat &&
    !line.newMoves &&
    mode !== 'learn' &&
    (step.kind === 'quiz' || (mode === 'drill' && step.kind === 'practice' && !gradedRef.current.has(step.move.id)));
  const rep = line ? reps.get(line.repId) : undefined;
  const graph = line ? graphsRef.current.get(line.repId) : undefined;

  // Your whole repertoire of a color (all its chapters), to tell a transposition from a mistake.
  const colorGraphs = useRef(new Map<string, Promise<RepGraph | undefined>>());
  const transposesInto = async (key: string, color: string | undefined): Promise<string[] | undefined> => {
    if (!color) return undefined;
    if (!colorGraphs.current.has(color)) colorGraphs.current.set(color, loadScopeGraph(color).then((l) => l?.graph));
    const g = (graph?.has(key) ? graph : undefined) ?? (await colorGraphs.current.get(color));
    return g?.has(key) ? (g.pathTo(key) ?? []).map((m) => m.san) : undefined;
  };

  // (Loaded ahead, so the first move that isn't your prep doesn't wait for it.)
  const lineColor = rep?.color ?? graph?.color;
  useEffect(() => {
    if (lineColor) void transposesInto('', lineColor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineColor]);

  const onMove = async (uci: string) => {
    if (!line || !step || !waiting) return;
    const r = playUci(pos, uci);
    if (!r) return;
    const expected = step.move;
    if (r.san === expected.san) {
      const ms = timed ? answerMs() : undefined;
      seenRef.current.add(expected.id);
      // Move the board first so the piece never jumps back while the grade is being saved.
      flashFor('good');
      setPos(r.pos);
      setLastMove(r.uci);
      setIdx(idx + 1);
      setWrong(0);
      setHint(false);
      if (line.phase !== 'quiz' || step.kind === 'show') {
        setFeedback({ kind: 'good', text: <b>✓ {expected.san}</b> });
        return;
      }
      if (step.kind === 'practice') {
        const missed = wrong > 0 || hint;
        if (missed) {
          setNoteMove(noteFor(expected));
          missedRef.current.add(expected.san);
          if (line.repeat) repeatRef.current.roundMissed = true;
          else missedPosRef.current.set(expected.id, { scopeId: line.repId, path: line.steps.slice(0, idx + 1).map((s) => s.move) });
        } else if (line.repeat) void markRightAgain(expected.id);
        const token = ++feedbackToken.current;
        // A drill counts every move you play as reviewed: one that isn't due yet has its interval
        // restarted from today (never grown — see gradeAhead). In a review line the moves around the
        // due ones are practice only.
        const graded = mode === 'drill' && !gradedRef.current.has(expected.id);
        const show = (g?: Grade) =>
          setFeedback({
            kind: missed ? 'hint' : 'good',
            text: (
              <>
                <b>{missed ? `${expected.san} — keep it in mind.` : `✓ ${expected.san}`}</b>
                {g !== undefined && <Speed grade={g} ms={ms} />}
              </>
            ),
          });
        show();
        // Counted like the asked moves (a missed lead-in is a miss too); missed positions again aren't.
        if (!line.repeat) answer(expected, missed);
        if (graded) {
          gradedRef.current.add(expected.id);
          void gradeAnswer(expected.id, { missed, ms, limitMs }, 'review', { ahead: true }).then(({ rating }) => token === feedbackToken.current && show(rating));
        }
        return;
      }
      gradedRef.current.add(expected.id);
      const failed = wrong > 0 || hint;
      if (failed) {
        setNoteMove(noteFor(expected));
        missedRef.current.add(expected.san);
        missedPosRef.current.set(expected.id, { scopeId: line.repId, path: line.steps.slice(0, idx + 1).map((s) => s.move) });
      }
      pendingRef.current.delete(expected.id);
      answer(expected, failed);
      // The grade (and so whether a quick answer is Easy) is settled where it's saved: gradeAnswer.
      const body = (g?: Grade, interval?: string) => (
        <>
          <b>{failed ? `${expected.san} — keep practicing it.` : `✓ ${expected.san}`}</b>
          {g !== undefined && <Speed grade={g} ms={ms} />}
          {interval && <span className="muted"> · next review in {interval}</span>}
          {/* No note after a correct answer: a missed move opens its note beside what to do instead. */}
        </>
      );
      const token = ++feedbackToken.current;
      setFeedback({ kind: failed ? 'hint' : 'good', text: body() });
      // The new moves' replay is learning them, as in Learn.
      if (line.newMoves) teachRef.current.delete(expected.id);
      const { card: updated, rating } = await gradeAnswer(expected.id, { missed: failed, ms, limitMs }, mode === 'learn' || line.newMoves ? 'learn' : 'review', {
        ahead: mode === 'drill' && !line.newMoves,
      });
      if (updated && token === feedbackToken.current) {
        setFeedback({ kind: failed ? 'hint' : 'good', text: body(rating, formatInterval(updated.due - Date.now())) });
      }
      return;
    }
    feedbackToken.current++;
    const alt = graph?.childrenOf(expected.fromKey).find((m) => m.mine && m.san === r.san);
    if (alt) {
      setFeedback({ kind: 'info', text: `${r.san} is also in your repertoire — here we're training your other move.` });
      return;
    }
    // Not your move here, but it gets to a position that is in your repertoire (1.d4 g6 2.e4 = 1.e4 g6
    // 2.d4): not a mistake, though it's the move you've prepared here that's being trained.
    const into = await transposesInto(r.key, rep?.color ?? graph?.color);
    if (into) {
      setFeedback({
        kind: 'info',
        text: (
          <>
            {r.san} gets you to a position from your repertoire ({formatLine(into)}), so it's not wrong. Here you've prepared something
            else, though. Try again.
          </>
        ),
      });
      return;
    }
    flashFor('bad');
    if (line.phase === 'show' || step.kind === 'show') {
      // "Play …" is already said above it: just what went wrong.
      setFeedback({ kind: 'hint', text: `Not ${r.san}: follow the arrow.` });
      return;
    }
    const w = wrong + 1;
    setWrong(w);
    if (w >= 2) {
      setHint(true);
      setNoteMove(noteFor(expected));
    }
    setFeedback({ kind: 'bad', text: <>✗ {r.san} is not your prep. {w >= 2 ? 'The arrow shows your move.' : 'Try again.'}</> });
  };

  const showAnswer = () => {
    setHint(true);
    if (step && waiting) setNoteMove(noteFor(step.move));
    setWrong((w) => Math.max(1, w));
  };

  const skipLine = () => {
    if (!line) return;
    for (const s of line.steps) if (s.kind !== 'auto') pendingRef.current.delete(s.move.id);
    nextLine();
  };

  // Phones get their own arrangement (see the end of this component).
  const phone = useMediaQuery(PHONE_QUERY);

  const arrows: Arrow[] = useMemo(() => {
    if (!step || !waiting) return [];
    if (line?.phase === 'show' || step.kind === 'show' || hint) return [{ uci: step.move.uci, paint: sideArrow(step.move.mine) }];
    return [];
  }, [step, line?.phase, hint]);

  // Looking back through the line: `view` = moves shown (null: the live position). The board is
  // read-only while you look; stepping forward to the end (or ⏭) takes you back to play.
  const [view, setView] = useState<number | null>(null);
  // A new line (or the next pass of one): no note, plan or misses from the last, and the live board.
  // (Not when the session opens: a line you come back to keeps them.)
  const shownLine = useRef(line);
  useEffect(() => {
    if (shownLine.current === line) return;
    shownLine.current = line;
    setNoteMove(undefined);
    setStay(false);
    lineSince.current = Date.now();
    setPlanShown(false);
    missedRef.current = new Set();
    setView(null);
  }, [line]);
  const viewed = useMemo(() => {
    if (view === null || !line) return undefined;
    return { pos: positionAfter(line.steps.map((s) => s.move), view), lastMove: view > 0 ? line.steps[view - 1].move.uci : undefined };
  }, [view, line]);
  const stepBack = useCallback(() => setView((v) => Math.max(0, (v ?? idx) - 1)), [idx]);
  const stepForward = useCallback(() => setView((v) => (v === null || v + 1 >= idx ? null : v + 1)), [idx]);
  // The keys every board screen shares (lib/boardKeys, ? lists them): ← → Home End, Enter to go on, h for the move.
  const keys = useRef({ cont: () => {}, show: () => {} });
  keys.current = {
    cont: () => holdAtEnd && continueAfterLine(),
    show: () => line?.phase === 'quiz' && waiting && !hint && step?.kind !== 'show' && showAnswer(),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While a line is being edited the builder's own keys move through it.
      if (editing || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'ArrowLeft') stepBack();
      else if (e.key === 'ArrowRight') stepForward();
      else if (e.key === 'Home') setView(0);
      else if (e.key === 'End') setView(null);
      else if (e.key === 'Enter' && !onControl(e.target)) keys.current.cont();
      else if (e.key === 'h' || e.key === 'H') keys.current.show();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepBack, stepForward, editing]);

  // Keep the session's place for this tab, so its address opens it where you are: after the Repertoire
  // tab, another tab, Back or a reload (services/trainSession). Not once it's been ended.
  const endedRef = useRef(false);
  useEffect(() => {
    if (endedRef.current) return;
    const ids = (ms: readonly RepMove[]) => ms.map((m) => m.id);
    saveTrainSession({
      v: 1,
      t: setup.t,
      href: setup.address,
      mode,
      rep: setup.repParam,
      name: reps.size === 1 ? [...reps.values()][0].name : 'All chapters',
      savedAt: Date.now(),
      scopes: [...reps.keys()],
      queue: queue.map((c) => c.id),
      pending: [...pendingRef.current],
      notes: setup.notes,
      teach: [...teachRef.current],
      seen: [...seenRef.current],
      graded: [...gradedRef.current],
      answered: [...answeredRef.current].map(([id, a]) => [id, a.san, a.missed]),
      missedPos: [...missedPosRef.current].map(([id, p]) => [id, p.scopeId, ids(p.path)]),
      repeat: repeatRef.current,
      repeatInfo: repeatInfo ?? undefined,
      played: [...playedRef.current.values()].map((p) => ({ scopeId: p.scopeId, path: ids(p.path), missed: [...p.missed] })),
      line:
        line && !finished
          ? {
              repId: line.repId,
              steps: line.steps.map((st) => [st.move.id, st.kind]),
              phase: line.phase,
              order: line.order,
              repeat: line.repeat,
              newMoves: line.newMoves,
              idx,
              wrong,
              hint,
              noteMove,
              missed: [...missedRef.current],
              since: lineSince.current,
            }
          : undefined,
      editing: editing ?? undefined,
      finished,
    });
    // (Refs change together with these.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line, idx, wrong, hint, stats, finished, repeatInfo, noteMove, editing]);

  const total = queue.length;
  const progress = total ? (total - pendingRef.current.size) / total : 1;
  const [backHref] = useState(() => sessionBack(setup.t, mapHref(reps.size === 1 ? [...reps.keys()][0] : 'all')));

  if (finished) return <SessionDone setup={setup} answered={answeredRef.current} played={[...playedRef.current.values()]} backHref={backHref} phone={phone} total={total} />;

  const prevStep = line && idx > 0 ? line.steps[idx - 1] : undefined;
  const pathSoFar = line ? line.steps.slice(0, idx).map((s) => s.move.san) : [];

  if (editing) return <Builder key={editing.line} repId={editing.chapterId} initialLine={editing.line} onDone={() => void finishEditing()} />;

  const modeName = line?.repeat ? 'Missed positions' : mode === 'learn' ? 'Learn' : mode === 'drill' ? 'Drill' : 'Review';
  const barCount =
    line?.repeat && repeatInfo
      ? `${repeatInfo.left} of ${repeatInfo.total} left${repeatInfo.round > 1 ? ` · round ${repeatInfo.round}` : ''}`
      : `${total - pendingRef.current.size} of ${total}`;
  // End drops the session (its address starts afresh); in the middle of a line it asks first.
  const midLine = !!line && !line.repeat && idx > 0 && idx < line.steps.length;
  const endSession = () => {
    if (midLine && !confirm('End the session in the middle of this line? What you’ve answered so far is saved.')) return;
    leaveSession();
  };
  const leaveSession = () => {
    endedRef.current = true;
    dropTrainSession(setup.t);
    window.location.hash = backHref;
  };
  const endButton = (
    <button className="small" onClick={endSession}>
      End
    </button>
  );
  // ⚙ on the frame's bar: the session's options, in a sheet over the board (nothing under it moves).
  const optionsPanel = (
    <div className="col train-options" style={{ gap: 10 }}>
      <b className="fb-pop-head">Training options</b>
      <label className="check">
        <input type="checkbox" checked={live.trainAutoNext} onChange={(e) => updateSettings({ trainAutoNext: e.target.checked })} />
        <span>
          <b>Auto-advance.</b> Next line without Continue. After a miss it gives you 2 seconds to tap the note or the board, and waits
          if you missed that move in the last 30 days too.
        </span>
      </label>
      <div className="col train-moves" style={{ gap: 6 }}>
        <div className="segmented" role="group" aria-label="Moves you play">
          {(
            [
              ['all', 'All moves'],
              ['skip', 'Skip repeats'],
              ['due', 'Due only'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={`small ${live.trainMoves === v ? 'active' : ''}`} onClick={() => updateSettings({ trainMoves: v })}>
              {label}
            </button>
          ))}
        </div>
        <span className="small">
          {live.trainMoves === 'all' ? (
            <>
              <b>All moves.</b> You play every move of yours in the line, from move 1 to the end of the branch.
            </>
          ) : live.trainMoves === 'skip' ? (
            <>
              <b>Skip repeats.</b> Moves you've played this session are played for you. Due moves are always asked.
            </>
          ) : (
            <>
              <b>Due only.</b> Only the due moves are asked: the rest of the line plays itself, quickly, up to them. To get through a pile.
            </>
          )}
        </span>
      </div>
      <label className="check">
        <input type="checkbox" checked={live.trainRepeatUntilRight} onChange={(e) => updateSettings({ trainRepeatUntilRight: e.target.checked })} />
        <span>
          <b>Missed positions until right.</b> At the end, your misses come back until you get them all right (off: once).
        </span>
      </label>
      {/* On a phone: the main buttons on that side (beside the board, when it's small enough). */}
      <ThumbChoice />
      <label className="check">
        <input type="checkbox" checked={live.trainRecallPlans} onChange={(e) => updateSettings({ trainRecallPlans: e.target.checked })} />
        <span>
          <b>Recall plans.</b> At a line's end, say the plan before it's shown.
        </span>
      </label>
      <label
        className="answer-timer"
        title="A right answer in time is Good, slower Hard, and Easy when you play it at once (in the first quarter of the time, 2 s at most) on a move that's in regular reviews and that you didn't miss last time. Moves you know cold come back later, ones you have to dig for sooner."
      >
        <AnswerTimerInput />
        <span>
          <b>Answer timer.</b> Seconds per move (0 = off). In time is Good, slower Hard, at once Easy on a move you know well.
        </span>
      </label>
      <div className="muted small">Changes apply from the next line (which moves are asked: at once, if you haven’t played a move in this line yet).</div>
    </div>
  );
  const looking = viewed !== undefined;
  // The frame's bar, the same on every exercise screen: the way back, what this is ("Review · 4 of 7"), the day's
  // parts with Study lit, ⚙; the session's progress as its track.
  const back = frameBack(backHref);
  // A phone's ⋯: skipping and ending, off the moves' strip, where a thumb turning it could press them. (Its row says
  // what's kept, so ending from there doesn't ask again. The other two layouts have them in their bar.)
  const skipRest = () => (setLine(null), setFinished(true));
  const phoneMore: FrameQuit[] | undefined =
    phone && !bars
      ? [
          ...(holdAtEnd ? [] : [line?.repeat ? { label: 'Skip the rest', note: 'Straight to how it went.', onClick: skipRest } : { label: 'Skip line', note: 'On to the next line.', onClick: skipLine }]),
          { label: 'End the session', note: 'What you’ve answered is saved.', onClick: leaveSession },
        ]
      : undefined;
  const frameBar = (
    <FrameBar
      part="study"
      more={phoneMore}
      back={back}
      title={`${modeName} · ${barCount}`}
      detail={rep?.name}
      extras={
        <span className="muted small" title="Right · missed">
          ✓ {stats.correct} ✗ {stats.failed}
        </span>
      }
      track={<ProgressBar value={progress} />}
      settings={
        <FrameSettings label="Training options" open={showOptions} onOpen={setShowOptions}>
          {optionsPanel}
        </FrameSettings>
      }
    />
  );
  const board = (
    <Board
      pos={viewed?.pos ?? pos}
      orientation={rep?.color ?? 'white'}
      interactive={waiting && !looking}
      lastMove={looking ? viewed.lastMove : lastMove}
      onMove={onMove}
      arrows={looking ? [] : arrows}
      flash={looking ? undefined : flash}
    />
  );
  // Always there (grayed out before the first move), so nothing around it moves when it's played. On a computer
  // the studio's move buttons (start, back, forward, back to where you are), under the line beside the board.
  const navBar = (
    <>
      <BoardControls
        moves={
          <StepButtons
            first={() => setView(0)}
            back={stepBack}
            forward={stepForward}
            last={() => setView(null)}
            atStart={!idx || view === 0}
            atEnd={!looking}
            firstTitle="Start of the line"
            lastTitle="Back to where you are"
          />
        }
      />
      {looking && (
        <span className="muted small">
          Looking back: {!view ? 'the starting position' : `after ${compactLine([pathSoFar[view - 1]], view - 1)}`}. ▶ or ⏭ to carry on.
        </span>
      )}
    </>
  );
  // A phone has the line as Chess.com's apps show it: a strip, upright beside a smaller board, else sideways
  // under it; tap a move to look back at it, the last (or ⌄) to carry on. Scroll it for the start.
  const phoneStrip = (vertical: boolean) => (
    <MoveStrip
      vertical={vertical}
      moves={pathSoFar.map((san, i) => ({ san, className: view !== null && i >= view ? 'later' : undefined }))}
      current={view ?? idx}
      onSelect={(n) => setView(n >= idx ? null : n)}
      onBack={stepBack}
      onForward={stepForward}
      canBack={idx > 0 && view !== 0}
      canForward={looking}
    />
  );
  // Lichess analysis and the FEN to copy (e.g. into Chessable) — only once the line is over and waits
  // for Continue, so they can't give a move away. Of the position on the board: stepping back through
  // the line (◀) shows that position's FEN, not the line's end.
  const tools = holdAtEnd && (
    <PositionTools pos={viewed?.pos ?? pos} ply={view ?? pathSoFar.length} orientation={rep?.color ?? 'white'} />
  );
  const note = noteMove && <MoveNote key={noteMove.id} id={noteMove.id} san={noteMove.san} label="(missed)" prompt compact={phone} onGoOn={holdAtEnd ? continueAfterLine : undefined} />;
  // The plan at the line's end: recall it, then see it (with where it was written) — or, at a line end
  // without one, write it.
  const planWhere = (p: PlanRef) => {
    const i = linePath.findIndex((m) => m.toKey === p.move.toKey);
    return i >= 0 ? afterMove(linePath[i], i) : 'from a transposed line';
  };
  /** What's written on a move, its moves as links on the board (read along this line, or the way to it). */
  const written = (text: string, m: RepMove) => {
    const way = linePath.some((x) => x.id === m.id) ? linePath : lineGraph?.pathTo(m.fromKey);
    return <SavedText text={text} move={m} line={way === linePath ? way : way && [...way, m]} orientation={rep?.color ?? 'white'} />;
  };
  // The plan asked for at a line's end is the next step; Continue takes the green once it's shown.
  const planAsked = !!planAtEnd?.plan && !!endMove && !!live.trainRecallPlans && !planShown;
  const planPanel = planAtEnd && endMove && (planAtEnd.plan || holdAtEnd) && (
    <div className="train-plan" data-typing-with>
      {planAtEnd.plan ? (
        planAsked ? (
          <>
            <div>
              <b>What's the plan here?</b> <span className="muted small">Put it in words — then check.</span>
            </div>
            <button className="small primary" onClick={() => setPlanShown(true)}>
              Show the plan
            </button>
          </>
        ) : (
          <>
            <div>
              <b>Plan</b>{' '}
              <span className="muted small">
                {planWhere(planAtEnd.plan)}
                {planAtEnd.status === 'far' ? ` — ${Math.ceil(planAtEnd.back! / 2)} moves back` : ''}
              </span>
            </div>
            <div className="plan-text">{written(planAtEnd.plan.text, planAtEnd.plan.move)}</div>
            {planAtEnd.status === 'far' && isLineEnd && (
              <div className="row" style={{ gap: 6 }}>
                <button className="small" onClick={() => void setPlanStill(sourcesOf(endMove), true)} title="Counts as this line's plan">
                  Still applies
                </button>
                <span className="muted small">or write one for this line with Edit line</span>
              </div>
            )}
          </>
        )
      ) : (
        <>
          <div>
            <b>No plan for this line yet</b> <span className="muted small">— what are you aiming for once the moves run out?</span>
          </div>
          {/* (Written just now, it isn't asked back: it's shown.) */}
          <PlanNote id={sourcesOf(endMove)[0]} placeholder="Pawn breaks, where the pieces go, what to attack…" rows={2} onSave={() => setPlanShown(true)} />
        </>
      )}
      {holdAtEnd && (planShown || !planAtEnd.plan || !live.trainRecallPlans) && <MasterGames fenKey={endMove.toKey} max={3} />}
    </div>
  );
  const lineLabel = <h3 style={{ margin: 0 }}>{line?.phase === 'show' ? 'New line' : line?.newMoves ? 'New moves, from memory' : 'Line'}</h3>;
  const orderBadge = line?.order && (
    <span
      className="badge"
      title="This position can be reached by more than one move order. Each review takes the next one (most common first), so you practice them all."
    >
      {phone ? 'Order' : 'Move order'} {line.order.index + 1} {phone ? '/' : 'of'} {line.order.count}
    </span>
  );
  // One span per move: looking back, the moves after the position shown are dimmed.
  const lineText = pathSoFar.length ? (
    pathSoFar.map((san, i) => {
      const n = moveNumberPrefix(i);
      return (
        <span key={i} className={view !== null && i >= view ? 'line-later' : undefined}>
          {i ? ' ' : ''}
          {n ? `${n} ` : ''}
          <San san={san} white={i % 2 === 0} />
        </span>
      );
    })
  ) : (
    <span className="muted">Starting position</span>
  );
  // (What a session leaves in or out: a tap away, behind ⓘ, not a box over the work.)
  const notes = setup.notes.length
    ? [
        <details key="notes" className="session-note small muted">
          <summary aria-label="About this session">ⓘ About this session</summary>
          {setup.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </details>,
      ]
    : [];
  // A review's one switch, on the screen rather than in ⚙: only the due moves (the rest of the line plays itself up
  // to them, so you still see the moves that lead there), or the whole line. From the next line on.
  const dueSwitch = mode === 'review' && (
    <label className="check small due-switch" title="On: you play your moves from move 1 (Skip repeats; ⚙ has every move). From the next line on.">
      <input type="checkbox" checked={live.trainMoves !== 'due'} onChange={(e) => void updateSettings({ trainMoves: e.target.checked ? 'skip' : 'due' })} />
      <span>Play the whole line myself</span>
    </label>
  );
  // What to do and how it went: the frame's feedback sheet says it (below), the same on every exercise.
  const sheetKind: SheetKind = waiting && !feedback ? '' : feedback?.kind === 'show' ? 'info' : (feedback?.kind ?? '');
  const feedbackBox = (
    <>
      {phone && looking && <div className="muted small">Looking back. Turn the moves to the last (or ⌄) to carry on.</div>}
      {planUpFront && (
        <div className="train-plan ahead small">
          <span className="muted">Where this line is going:</span> {written(planUpFront.text, planUpFront.move)}
        </div>
      )}
      {waiting && (line?.phase === 'show' || step?.kind === 'show') && (
        <div>
          <b>{line?.phase === 'quiz' ? `New move — you haven't learned this one yet. Play ${step!.move.san}` : `Play ${step!.move.san}`}</b>
          {step!.move.comment && <div style={{ marginTop: 4 }}>{written(step!.move.comment, step!.move)}</div>}
        </div>
      )}
      {feedback && <div style={{ marginBottom: 4, marginTop: waiting && (line?.phase === 'show' || step?.kind === 'show') ? 6 : 0 }}>{feedback.text}</div>}
      {timed && <AnswerClock key={`${line?.steps.map((x) => x.move.id).join()}|${idx}`} limitMs={limitMs} elapsed={answerMs} />}
      {waiting && line?.phase === 'quiz' && step?.kind !== 'show' && feedback?.kind !== 'bad' && <b>Your move — what's your prep here?</b>}
      {waiting && prevStep && !prevStep.move.mine && prevStep.move.comment && (
        <div className="muted small" style={{ marginTop: 6 }}>
          {/* (Its moves not as links: while you're asked, a blue one would point at the answer.) */}
          After {prevStep.move.san}: <SquareWords text={prevStep.move.comment} />
        </div>
      )}
      {!waiting && !feedback && <span className="muted">…</span>}
      {holdAtEnd && (!phone || (noteMove && live.trainAutoNext)) && (
        <div className="muted small" style={{ marginTop: 6 }}>
          {!noteMove
            ? 'Line done. Continue (Enter), or Edit line to change it.'
            : goesOn
              ? `Next line in a moment. ${phone ? 'Tap' : 'Click'} the note or the board to stay.`
              : again && live.trainAutoNext
                ? `You missed ${noteMove.san} ${missedOn} too. ${phone ? 'Write why, or Continue.' : 'Write down why, or Continue (Enter).'}`
                : phone
                  ? 'Write your note, or Continue.'
                  : 'Line done. Write your note below, or just Continue (Enter).'}
        </div>
      )}
      {planPanel}
      {/* A missed move's note goes with what to do, as every board keeps notes beside the moves, never under the board: on
          a phone inside the feedback, on a computer right under it. */}
      {phone && note}
    </>
  );
  const actions = (
    <>
      {holdAtEnd ? (
        <>
          <button className={planAsked ? undefined : 'primary'} onClick={continueAfterLine} autoFocus={false} title="Enter (after writing a note, Ctrl/⌘+Enter)">
            Continue →
          </button>
          <button onClick={editLine} title="Open this line in the builder — add, change or delete moves and notes — then continue training">
            Edit line
          </button>
        </>
      ) : (
        <>
          {line?.phase === 'quiz' && (
            <button onClick={showAnswer} disabled={!waiting || hint || step?.kind === 'show'}>
              Show move
            </button>
          )}
          {line?.repeat ? (
            <button onClick={skipRest} title="End the session here">
              Skip the rest
            </button>
          ) : (
            <button onClick={skipLine}>Skip line</button>
          )}
        </>
      )}
      <span className="spacer" />
      {endButton}
    </>
  );

  // On a phone, slim icon buttons with the move strip (on your thumb's side): no bottom bar. The main one under it,
  // where the thumb comes from; at a line's end, the rest above it. (Skip and End are in the frame bar's ⋯.)
  const phoneButtons = holdAtEnd ? (
    <div className="ps-strip-buttons ps-main tp-buttons">
      <StripButton icon={BAR_ICONS.next} label="Continue" onClick={continueAfterLine} />
    </div>
  ) : line?.phase === 'quiz' ? (
    <div className="ps-strip-buttons ps-main tp-buttons">
      <StripButton icon={BAR_ICONS.hint} label="Show move" onClick={showAnswer} disabled={!waiting || hint || step?.kind === 'show'} />
    </div>
  ) : null;
  const phoneExtras = holdAtEnd ? (
    <div className="ps-strip-buttons ps-extras">
      <StripButton icon={BAR_ICONS.edit} label="Edit line: open it in the builder, then continue training" onClick={editLine} />
      {/* Chessable / Copy FEN in one tap, of the position on the board (only once the line is over). */}
      <FenButton slim pos={viewed?.pos ?? pos} ply={view ?? pathSoFar.length} />
    </div>
  ) : null;

  // The bottom-bar layouts (Settings → Board): the same buttons named, with ⋯ (End, or at a line's end Edit line
  // and the position elsewhere) and the arrows, in a bar at the foot; the strip alone under or beside the board.
  const bar = bars && (
    <BoardBar
      layout={layout}
      className="tp-bar"
      steps={{
        first: () => setView(0),
        back: stepBack,
        forward: stepForward,
        last: () => setView(null),
        canBack: idx > 0 && view !== 0,
        canForward: looking,
        firstTitle: 'Start of the line',
        lastTitle: 'Back to where you are',
      }}
      actions={
        holdAtEnd
          ? [
              // Out of ⋯ More at a line's end: Edit line, beside Continue.
              { id: 'edit', label: 'Edit line (in the builder, then carry on)', short: 'Edit line', icon: BAR_ICONS.edit, side: true, onClick: editLine },
              { id: 'continue', label: 'Continue', icon: BAR_ICONS.next, primary: !planAsked, onClick: continueAfterLine },
            ]
          : [
              line?.phase === 'quiz' && { id: 'show', label: 'Show move', icon: BAR_ICONS.hint, onClick: showAnswer, disabled: !waiting || hint || step?.kind === 'show' },
              line?.repeat
                ? { id: 'skip', label: 'Skip the rest: end the session here', short: 'Skip the rest', icon: BAR_ICONS.skip, side: true, onClick: skipRest }
                : { id: 'skip', label: 'Skip line', icon: BAR_ICONS.skip, side: true, onClick: skipLine },
            ]
      }
      menu={
        holdAtEnd ? (
          <>
            <PositionMenuItems pos={viewed?.pos ?? pos} ply={view ?? pathSoFar.length} orientation={rep?.color ?? 'white'} />
            <button onClick={endSession}>End the session</button>
          </>
        ) : (
          <button onClick={endSession}>End the session</button>
        )
      }
    />
  );

  // Phones: one screen between the header and the tab bar. The board's size depends only on the
  // screen (styles.css, .tp-board), never on what's under it, so it doesn't jump while you play;
  // the line is one sideways-scrolling row, and feedback + note share a fixed box above the buttons.
  if (phone)
    return (
      <div className={`train-phone bb-${layout}`} ref={phoneBox}>
        {frameBar}
        {/* (⚙ hangs from the bar over the board: the board stays where it is.) */}
        {
          <>
            <div className={`tp-board-row ${beside ? (live.thumbRight ? 'right' : 'left') : ''}`}>
              {/* Beside a smaller board: the move strip on your thumb's side, its buttons above it; with room for both, the
                  buttons in a column on the board's other side, low down (the board nearer your thumb), as in the builder. */}
              {beside && besideWide && !bars && (
                <div className="tp-far-buttons">
                  {phoneExtras}
                  {phoneButtons}
                </div>
              )}
              <div className="tp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
                {board}
              </div>
              {beside && (
                <div className="tp-side-strip">
                  {!besideWide && !bars && phoneExtras}
                  {!besideWide && !bars && phoneButtons}
                  {phoneStrip(true)}
                </div>
              )}
            </div>
            {boardSize.grip}
          </>
        }
        {!beside && (
          <div className="tp-strip">
            {phoneStrip(false)}
            {!bars && phoneExtras}
            {!bars && phoneButtons}
          </div>
        )}
        {/* The frame's feedback sheet: what the line is, what to do and how it went (a missed move's note with it), and
            in Compact the main button of the moment (Continue, at a line's end) at its foot under your thumb. */}
        <FeedbackSheet
          kind={sheetKind}
          kicker={
            <>
              {lineLabel}
              {orderBadge}
            </>
          }
          say={feedbackBox}
          bodyClass="tp-info"
          main={
            !bars &&
            holdAtEnd && (
              <button className={planAsked ? undefined : 'primary'} onClick={continueAfterLine}>
                Continue →
              </button>
            )
          }
        >
          {tools}
          {(dueSwitch || notes.length > 0) && (
            <div className="row tp-foot">
              {notes}
              <span className="spacer" />
              {dueSwitch}
            </div>
          )}
        </FeedbackSheet>
        {bar}
      </div>
    );

  return (
    <div className="col train-frame" style={{ gap: 8 }}>
      {frameBar}
    <div className="board-layout ex-layout" ref={exerciseBoard}>
      <div className="board-col col">{board}</div>
      <div className="col frame-side">
        <div className="panel">
          <div className="row" style={{ marginBottom: 8 }}>
            {lineLabel}
            {orderBadge}
          </div>
          <div className="mono" style={{ minHeight: 22 }}>
            {lineText}
          </div>
          {(notes.length > 0 || dueSwitch) && (
            <div className="row" style={{ marginTop: 10, gap: 12 }}>
              {dueSwitch}
              <span className="spacer" />
              {notes}
            </div>
          )}
        </div>
        {navBar}
        {tools}

        {/* The frame's feedback sheet, right under the line and its buttons: what to do and how it went, a missed
            move's note, and the buttons of the moment, the main one first. */}
        <FeedbackSheet kind={sheetKind} say={feedbackBox} main={actions}>
          {note}
        </FeedbackSheet>
      </div>
    </div>
    </div>
  );
}

/**
 * The end of a session, in the frame like every exercise's end (the same bar, on a phone full screen): how it went
 * in one line, the part done and what's next on today's list, and at the foot Continue (today's next part, or Home
 * once the day is done), then the one thing to do next here (review what's due, else learn new moves, else drill
 * what you missed) and the way back. The lines you played as cards: in the sheet on a phone, under it on a computer.
 */
function SessionDone({
  setup,
  answered,
  played,
  backHref,
  phone,
  total,
}: {
  setup: SessionSetup;
  answered: Answered;
  played: { scopeId: string; path: RepMove[]; missed: Set<string> }[];
  backHref: string;
  phone: boolean;
  total: number;
}) {
  const { mode, repParam, t } = setup;
  const counts = useLiveQuery(() => loadScopeCounts(repParam), [repParam]);
  const learnedToday = useLearnedToday();
  const settings = useSettings();
  const missed = [...answered.values()].filter((a) => a.missed).map((a) => a.san);
  const ready = !!counts && learnedToday !== undefined && settings.loaded;
  let next: { label: string; go: () => void } | undefined;
  if (counts && ready) {
    const fresh = Math.min(counts.fresh, Math.max(0, settings.newPerDay - learnedToday));
    // (A pile of them: the most useful, a day's share at a time.)
    if (counts.due > REVIEW_CAP) next = { label: `Review ${REVIEW_CAP} more`, go: () => startSession(repParam, 'review', undefined, REVIEW_CAP) };
    else if (counts.due) next = { label: `Review ${counts.due} due`, go: () => startSession(repParam, 'review') };
    else if (fresh) next = { label: `Learn ${fresh} new`, go: () => startSession(repParam, 'learn') };
    // Past today's limit, only right after learning: another batch is what you were doing.
    else if (mode === 'learn' && counts.fresh)
      next = { label: `Learn ${Math.min(EXTRA_BATCH, counts.fresh)} more`, go: () => startSession(repParam, 'learn', EXTRA_BATCH) };
    else if (missed.length)
      next = { label: 'Drill what you missed', go: () => navigate('train', { rep: repParam, mode: 'drill', missed: t, t: String(Date.now()) }) };
  }
  const modeName = mode === 'learn' ? 'Learn' : mode === 'drill' ? 'Drill' : 'Review';
  const reps = [...setup.reps.values()];
  // What beat your usual, and a move that keeps being missed: a review's only (learning and drills aren't graded).
  const at = Number(t);
  const moves = playedMoves(played);
  const [log, setLog] = useState<ReviewLogEntry[]>();
  const { ready: known, fact } = useFact(at, async () => {
    if (mode !== 'review' || !at) return undefined;
    const rows = await db.reviewLog.where('reviewedAt').above(at - 400 * 86_400_000).toArray();
    setLog(rows);
    return sessionFact(openingFacts(at, rows, (id) => moves.get(id)?.name), saidFacts());
  });
  const missedIds = [...new Set([...moves].filter(([, m]) => answered.get(m.moveId)?.missed).map(([id]) => id))];
  const again = log && moveToFix(at, missedIds, log);
  const move = again && moves.get(again.cardId);
  const pos = move && posFromFen(`${move.fromKey} 0 1`);
  const drill = () => navigate('train', { rep: repParam, mode: 'drill', missed: t, t: String(Date.now()) });
  const fix: EndFix | undefined = move
    ? {
        // (Which move, not what it is: the drill is for finding it.)
        what: `Move ${move.no}`,
        why: `Missed ${again.times} times in ${USUAL_DAYS} days`,
        board: pos ? { pos, orientation: move.color } : undefined,
        button: { label: missedIds.length === 1 ? 'Drill it' : `Drill the ${missedIds.length} missed`, onClick: drill },
      }
    : undefined;
  // (The green one is today's Continue, first; while it stays in the openings, what's next here is where it goes.)
  const on = useTodayOn('study');
  const actions = (
    <>
      <TodayContinue after="study" />
      {next && on?.partDone && !(fix && next.label === 'Drill what you missed') && (
        <button className="ghost" onClick={next.go}>
          {next.label}
        </button>
      )}
    </>
  );
  return (
    <div className={`col session-end ${phone ? 'frame-page' : ''}`} style={{ gap: 8 }}>
      <FrameBar
        part="study"
        back={frameBack(backHref)}
        title={`${modeName} · done`}
        detail={reps.length === 1 ? reps[0].name : undefined}
        extras={
          <span className="muted small">
            {total} of {total}
          </span>
        }
        track={<ProgressBar value={1} />}
      />
      <SessionEnd className="session-end-sheet" ready={known} fact={fact} fix={fix} count={`${answered.size} move${answered.size === 1 ? '' : 's'} · ${missed.length} missed`} main={actions}>
        <SessionCards played={played} reps={setup.reps} />
      </SessionEnd>
    </div>
  );
}

/** Your moves in the lines played, by their card: "12.O-O", and where each is played from. */
function playedMoves(played: { path: RepMove[] }[]) {
  const out = new Map<string, { name: string; no: number; moveId: string; fromKey: string; color: Color }>();
  for (const { path } of played)
    path.forEach((m, i) => {
      const id = `${m.fromKey}|${m.san}`;
      if (!out.has(id)) out.set(id, { no: Math.floor(i / 2) + 1, name: `${moveNumberPrefix(i, true)}${m.san}`, moveId: m.id, fromKey: m.fromKey, color: i % 2 ? 'black' : 'white' });
    });
  return out;
}

/**
 * The lines you played this session as cards (like the Repertoire overview's): what you missed, and where each line
 * stands now that this session's grades are in.
 */
function SessionCards({ played, reps }: { played: { scopeId: string; path: RepMove[]; missed: Set<string> }[]; reps: Map<string, Scope> }) {
  const cards = useCards();
  const { chapters } = useChaptersAndSets();
  if (!played.length || !cards || !chapters) return null;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const now = Date.now();
  const today = startOfToday();
  // The lines with a miss are the ones to look at; the others are only counted.
  const sorted = played.filter((p) => p.missed.size);
  const rest = played.length - sorted.length;
  return (
    <div className="col" style={{ gap: 10 }}>
      <p className="small muted se-line">
        {sorted.length ? `${sorted.length} line${sorted.length === 1 ? '' : 's'} with a miss` : ''}
        {sorted.length && rest ? ' · ' : ''}
        {rest ? `${rest} all right` : ''}
      </p>
      <div className="session-cards">
        {sorted.map(({ scopeId, path, missed }) => {
          const last = path[path.length - 1];
          const chapterId = chapterOfMoveId(sourcesOf(last)[0]);
          const chapter = chapters.find((c) => c.id === chapterId);
          const color = reps.get(scopeId)?.color ?? chapter?.color ?? 'white';
          const line = mapLine(path, byId, now, today);
          return (
            <LineCard
              key={path.map((m) => m.id).join(' ')}
              className="panel missed"
              eyebrow={chapter?.name ?? 'Line'}
              title={<span className="warn-text">✗ Missed {[...missed].join(', ')}</span>}
              line={line}
              color={color}
              actions={
                <a className="btn small" href={href(`repertoire/${chapterId}`, { line: path.map((m) => m.san).join(' ') })}>
                  Open in builder
                </a>
              }
            />
          );
        })}
      </div>
    </div>
  );
}
