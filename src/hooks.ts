import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityClock, type ActivitySpec } from './services/activity';
import { checkWatch, currentWatchHealth, onWatchHealth, type WatchHealth } from './services/stopWatch';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { RepGraph } from './lib/graph';
import { moveGames, type Repertoire, type RepMove, type ReviewCard, type ReviewLogEntry, type StoredGame } from './lib/types';
import { positionFinder } from './lib/mygames';
import { trainable, unionGraph } from './lib/chapters';
import { COLORS, colorName } from './db/scopes';
import type { RepWithGraph } from './lib/prep';
import { useSettings } from './db/settings';
import { statsProvider } from './services/coverage';
import type { GameRange } from './lib/gameRange';
import { chaptersByColor, keepFor, liveCards, liveChapters, liveCollections, liveCoverage, liveMoves, movesByChapter, movesOfChapters, notYet, recentGames } from './db/live';
import { trainCountsAt, type TrainCounts, type TrainingData } from './db/training';
import { openingCap, planned } from './lib/dayParts';
import { todayCaps, useTodayMinutes } from './services/todayTime';

export function useRepertoires(): Repertoire[] | undefined {
  const chapters = liveChapters.use();
  return chapters && chaptersByColor(chapters);
}

/** A chapter and its graph (every move, those marked not to train too), from the reads everything shares. */
export function useRepGraph(repId: string | undefined) {
  const chapters = liveChapters.use();
  const all = liveMoves.use();
  const rep = repId ? chapters?.find((c) => c.id === repId) : undefined;
  // (The chapter's own moves: the same array until a move changes, whatever else is saved.)
  const moves = repId && all ? (movesByChapter(all).get(repId) ?? NO_MOVES) : undefined;
  const color = rep?.color;
  const graph = useMemo(() => (color && moves ? new RepGraph(color, moves) : undefined), [color, moves]);
  return { rep, graph, loading: !!repId && (!chapters || !all) };
}
const NO_MOVES: RepMove[] = [];

/**
 * Each color's chapters as one union graph (scope 'white' / 'black'), for checking games against
 * your prep: a game is in your prep if any chapter of your color has it.
 */
export function useAllGraphs(): RepWithGraph[] | undefined {
  const reps = liveChapters.use();
  const moves = liveMoves.use();
  return reps && moves ? allGraphs(reps, moves) : undefined;
}
// (Worked out once for every component that wants them, while the chapters and moves stay the same.)
const allGraphs = keepFor((reps: readonly Repertoire[], moves: readonly RepMove[]): RepWithGraph[] => {
  const colorOf = new Map(reps.map((r) => [r.id, r.color]));
  return COLORS.map((color) => ({
    rep: { id: color, name: `All ${colorName(color)} chapters`, color },
    graph: unionGraph(color, trainable(color, moves.filter((m: RepMove) => colorOf.get(m.repId) === color))),
  }));
});

/**
 * All your chapters of one color as one graph of trained moves: your move in a position, whichever
 * chapter has it (a game can transpose from one chapter's opening into another's).
 */
export function useColorGraph(color: Repertoire['color'] | undefined): RepGraph | undefined {
  // (From the reads everything shares, as useRepGraph.)
  const chapters = liveChapters.use();
  const all = liveMoves.use();
  return useMemo(
    () => (color && chapters && all ? unionGraph(color, trainable(color, movesOfChapters(all, chapters.filter((c) => c.color === color).map((c) => c.id)))) : undefined),
    [color, chapters, all],
  );
}

/** Each chapter's own graph, by chapter id (for per-chapter counts; cardsOf gives its cards). */
export function useChapterGraphs(): Map<string, RepGraph> | undefined {
  const reps = liveChapters.use();
  const moves = liveMoves.use();
  return reps && moves ? chapterGraphs(reps, moves) : undefined;
}
const chapterGraphs = keepFor((reps: readonly Repertoire[], moves: readonly RepMove[]): Map<string, RepGraph> => {
  const by = new Map<string, RepMove[]>();
  for (const m of moves) {
    const arr = by.get(m.repId);
    if (arr) arr.push(m);
    else by.set(m.repId, [m]);
  }
  // Trained moves only: these are for counts, the map and organizing (the builder reads its own).
  return new Map(reps.map((r) => [r.id, new RepGraph(r.color, trainable(r.color, by.get(r.id) ?? []))]));
});

/** Every card (filter to a graph's with cardsOf). */
export function useCards(): ReviewCard[] | undefined {
  return liveCards.use();
}

/**
 * What there is to train, everything and per color, as of `now` (db/training trainCountsAt): from the reads
 * everything on screen shares, so a new `now` (the clock ticking) only counts again.
 */
export function useTrainCounts(now: number): Record<'all' | Repertoire['color'], TrainCounts> | undefined {
  const settings = useSettings();
  const chapters = liveChapters.use();
  const collections = liveCollections.use();
  const moves = liveMoves.use();
  const cards = liveCards.use();
  const runs = liveCoverage.use();
  const data = settings.loaded && chapters && collections && moves && cards && runs ? trainingData(settings, chapters, collections, moves, cards, runs) : undefined;
  // (Counted again after what an edit changed is drawn, not before: counting every chapter's cards held up the
  // builder's redraw after each move added by a tenth of a second.)
  const later = useDeferredValue(data);
  return useMemo(() => later && trainCountsAt(later, now), [later, now]);
}
const trainingData = keepFor(
  (
    settings: TrainingData['settings'],
    chapters: TrainingData['chapters'],
    collections: TrainingData['collections'],
    moves: TrainingData['moves'],
    cards: TrainingData['cards'],
    runs: NonNullable<TrainingData['runs']>,
  ): TrainingData => ({ settings, chapters, collections, moves, cards, runs }),
);

/** The stored coverage run of a scope ('white', 'black', a chapter or `set:<id>`). */
export function useCoverage(scopeId: string | undefined) {
  return useLiveQuery(() => (scopeId ? db.coverage.get(scopeId) : undefined), [scopeId]);
}

/**
 * How often each reply is played at one position (by SAN, 0–1), from the explorer: for positions rarer than your goal,
 * where the coverage run stopped counting. Asked for behind everything else, once you've stayed a moment (going through
 * a line with the arrows asks nothing), and kept in the explorer's cache. Undefined without a key, and until it's known.
 */
export function useReplyRates(key: string | undefined, color: Repertoire['color'] | undefined): Readonly<Record<string, number>> | undefined {
  const settings = useSettings();
  const [got, setGot] = useState<{ key: string; rates: Record<string, number> }>();
  useEffect(() => {
    // (Your own games as the source: the run has already read them all, so there's nothing more to know.)
    if (!key || !color || !settings.loaded || settings.probabilitySource === 'mygames') return;
    const ctrl = new AbortController();
    const wait = setTimeout(async () => {
      // (Offline, or Lichess is making us wait: the arrows stay alike.)
      const stats = await statsProvider(settings, color, ctrl.signal, 'low').then((at) => at(key)).catch(() => undefined);
      if (stats?.total && !ctrl.signal.aborted) setGot({ key, rates: Object.fromEntries(stats.moves.map((m) => [m.san, moveGames(m) / stats.total])) });
    }, 250);
    return () => {
      clearTimeout(wait);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, color, settings.loaded, settings.probabilitySource]);
  return got && got.key === key ? got.rates : undefined;
}

/** Your games of a period, newest first (undefined while loading; another period's stay until its own are read). */
export function useGames(range: GameRange): StoredGame[] | undefined {
  const games = recentGames(range).use();
  const last = useRef(games);
  if (games) last.current = games;
  return games ?? last.current;
}

/** Your games within the shared date filter (Settings → gameRange), newest first. */
export function useRecentGames(which: 'gameRange' | 'opponentRange' = 'gameRange'): StoredGame[] | undefined {
  const s = useSettings();
  const games = (s.loaded ? recentGames(s[which]) : notYet).use();
  // (Another period: the last one's games until its own are read, as a live query keeps its last answer.)
  const last = useRef(games);
  if (games) last.current = games;
  return games ?? last.current;
}

export function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** How many new cards were introduced today (learn sessions), to honor the daily limit. */
export function useLearnedToday() {
  return useLiveQuery(async () => {
    const logs = await db.reviewLog.where('reviewedAt').aboveOrEqual(startOfToday()).toArray();
    return new Set(logs.filter((l) => l.state === 0).map((l) => l.cardId)).size;
  }, []);
}

/** Opening moves reviewed in training today, each once (not the ones counted from your games), and the misses. */
export const reviewedIn = (logs: readonly ReviewLogEntry[]) => {
  const reviews = logs.filter((l) => l.state !== 0 && l.source !== 'game');
  return { moves: new Set(reviews.map((l) => l.cardId)).size, missed: reviews.filter((l) => l.rating === 1).length };
};

export interface OpeningDose {
  /** Opening moves still to review today: the day's share of what's due, not the whole pile. */
  left: number;
  /** Everything that's due. */
  due: number;
  /** The share is done, and there's more due. */
  over: boolean;
}

/** The day's opening reviews: 40 at most, 20 with another study focus, or what Today fitted to your time. */
export function useOpeningDose(now: number): OpeningDose | undefined {
  const settings = useSettings();
  const due = useTrainCounts(now)?.all.due;
  useTodayMinutes(); // (another time picked: another share)
  const today = useLiveQuery(async () => reviewedIn(await db.reviewLog.where('reviewedAt').aboveOrEqual(startOfToday()).toArray()).moves, [now]);
  if (!settings.loaded || due === undefined || today === undefined) return undefined;
  const share = planned(today, due, todayCaps()?.reviews ?? openingCap(settings.studyFocus));
  const left = share.total - share.done;
  return { left, due, over: !left && due > 0 };
}

/** Whether a CSS media query matches, kept up to date (e.g. the phone layout: PHONE_QUERY). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/** Same breakpoint as the phone rules in styles.css. */
export const PHONE_QUERY = '(max-width: 700px)';

/** Searches already done this session (by position, move and the games searched). */
const positionSearches = new Map<string, Map<string, string[]>>();

/**
 * Which of `games` reach position `at` (and play `move` there), with how each got there — the list
 * behind an explorer's 🔍. Searched a slice at a time, so the page shows progress instead of
 * freezing; `paths` is undefined until done. Remembered for the session.
 */
export function usePositionSearch(
  games: readonly Pick<StoredGame, 'id' | 'sans' | 'modifiedAt'>[] | undefined,
  at: string | undefined,
  move?: string,
): { paths?: Map<string, string[]>; done: number; total: number } {
  const [state, setState] = useState<{ paths?: Map<string, string[]>; done: number; total: number }>({ done: 0, total: 0 });
  useEffect(() => {
    if (!games || at === undefined) {
      setState({ done: 0, total: 0 });
      return;
    }
    const total = games.length;
    const edited = games.reduce((m, g) => Math.max(m, g.modifiedAt ?? 0), 0);
    const key = `${at}|${move ?? ''}|${total}|${games[0]?.id ?? ''}|${games[total - 1]?.id ?? ''}|${edited}`;
    const known = positionSearches.get(key);
    if (known) {
      setState({ paths: known, done: total, total });
      return;
    }
    const find = positionFinder(at, move);
    const out = new Map<string, string[]>();
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    setState({ done: 0, total });
    const step = () => {
      const until = performance.now() + 12;
      while (i < total && performance.now() < until) {
        const g = games[i++];
        const p = find(g.sans);
        if (p) out.set(g.id, p);
      }
      if (i < total) {
        setState({ done: i, total });
        timer = setTimeout(step, 0);
        return;
      }
      positionSearches.set(key, out);
      if (positionSearches.size > 20) positionSearches.delete(positionSearches.keys().next().value!);
      setState({ paths: out, done: total, total });
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [games, at, move]);
  return state;
}

/** The time, ticking every `intervalMs` (so due counts follow the clock). */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/**
 * Record the time spent here (services/activity) while the component is mounted — one activity per
 * visit; returns the visit's clock (its id is its row's). The page doesn't re-render as it ticks: a
 * timer that shows it reads it with useClockMs. Undefined spec: nothing.
 */
export function useActivityClock(spec: ActivitySpec | undefined): ActivityClock | undefined {
  const [clock, setClock] = useState<ActivityClock>();
  const key = spec ? `${spec.third}|${spec.topic ?? ''}|${spec.what}|${spec.refId ?? ''}` : '';
  useEffect(() => {
    if (!spec) return;
    const c = new ActivityClock(spec);
    setClock(c);
    c.begin();
    return () => c.end();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return clock;
}

/** A clock's time so far (ms), every second. */
export function useClockMs(clock: ActivityClock | undefined): number {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    setMs(clock?.ms ?? 0);
    return clock?.subscribe(setMs);
  }, [clock]);
  return clock ? ms : 0;
}

/** How often coming back to the app asks the stop watcher how it's doing. */
const WATCH_CHECK_MS = 5 * 60_000;

/** The stop watcher on this device: how it's doing (checkWatch), kept up to date. */
export function useWatchHealth(): WatchHealth | undefined {
  const [h, setH] = useState(currentWatchHealth);
  useEffect(() => onWatchHealth(setH), []);
  return h;
}

/** Ask the stop watcher how it's doing when the app opens, and again when it comes back to the front. */
export function useWatchCheck() {
  useEffect(() => {
    let last = 0;
    const run = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < WATCH_CHECK_MS) return;
      last = Date.now();
      void checkWatch();
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, []);
}
