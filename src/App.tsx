import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType } from 'react';
import { KeysHelp } from './components/KeysHelp';
import { currentTrainSession } from './services/trainSession';
import { setDueBadge } from './services/appBadge';
import { useWatchCheck } from './hooks';
import { useSettings } from './db/settings';
import { useRoute, href, pageOf, scopeHref, type Route } from './router';
import { HomePage } from './pages/Home';
import { StudyMenu, STUDY_PARTS, studyPartOf } from './components/StudyMenu';
import { SyncIndicator } from './components/SyncPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BoardLayoutAsk } from './components/BoardButtons';
import { BrandMark, NAV_ICONS } from './components/icons';
import { usePageTurn } from './components/usePageTurn';
import { useTypingView } from './components/useTypingView';
import { SafeModeNote } from './components/SafeModeNote';
import { safeMode } from './services/crashGuard';
import { leftFromToday } from './services/fromToday';
import { useTodayLeft } from './services/todayLeft';
import { TodayLeft } from './components/TodayLeft';
import { alwaysSmall } from './lib/boardPeek';
import { applyContrast } from './lib/contrast';

export interface PageProps {
  route: Route;
}

interface Tab {
  path: string;
  label: string;
  page: ComponentType<PageProps>;
  /** Not in the tab bar: reached from another tab, which stays highlighted (`under`). */
  under?: string;
}

/**
 * The pages but Home, each in a chunk of its own: the app opens on Home with only what Home needs to
 * parse (on a phone the whole app took a few hundred ms of script before anything showed), and the rest
 * are fetched in the background once it's up (preloadPages), so a tab still opens at once, and offline
 * too (the service worker keeps what's fetched).
 */
const loaders: (() => Promise<unknown>)[] = [];
function page<K extends string>(load: () => Promise<Record<K, ComponentType<PageProps>>>, name: K): ComponentType<PageProps> {
  let loaded: ComponentType<PageProps> | undefined;
  const fetchIt = () => load().then((m) => (loaded = m[name] as ComponentType<PageProps>));
  loaders.push(fetchIt);
  const Lazy = lazy(() => fetchIt().then((C) => ({ default: C })));
  // Once fetched, rendered as it is: through Suspense every switch to it waited 300 ms (React holds a
  // fallback that long). Fixed for the page's life, so it never mounts again half way.
  return function Page(props: PageProps) {
    const [C] = useState<ComponentType<PageProps>>(() => loaded ?? (Lazy as unknown as ComponentType<PageProps>));
    return <C {...props} />;
  };
}
const RepertoirePage = page(() => import('./pages/Repertoire'), 'RepertoirePage');
const TrainPage = page(() => import('./pages/Train'), 'TrainPage');
const ModelGamePage = page(() => import('./pages/ModelGame'), 'ModelGamePage');
const PuzzlesPage = page(() => import('./pages/Puzzles'), 'PuzzlesPage');
const GamesPage = page(() => import('./pages/Games'), 'GamesPage');
const PlanPage = page(() => import('./pages/Plan'), 'PlanPage');
const MonthPage = page(() => import('./pages/Month'), 'MonthPage');
const EndgamesPage = page(() => import('./pages/Endgames'), 'EndgamesPage');
const WatchPage = page(() => import('./pages/Watch'), 'WatchPage');
const FixOpeningsPage = page(() => import('./pages/FixOpenings'), 'FixOpeningsPage');
const OutOfBookPage = page(() => import('./pages/OutOfBook'), 'OutOfBookPage');
const SettingsPage = page(() => import('./pages/Settings'), 'SettingsPage');
const MistakesPage = page(() => import('./pages/Mistakes'), 'MistakesPage');
const WinBackPage = page(() => import('./pages/WinBack'), 'WinBackPage');
const SolveAgainPage = page(() => import('./pages/WinBack'), 'SolveAgainPage');
const PlayOutPage = page(() => import('./pages/PlayOut'), 'PlayOutPage');
const PositionalPage = page(() => import('./pages/Positional'), 'PositionalPage');
const ModelLibraryPage = page(() => import('./pages/ModelLibrary'), 'ModelLibraryPage');
const LinesMapPage = page(() => import('./pages/LinesMapPage'), 'LinesMapPage');
const StudyPage = page(() => import('./pages/Study'), 'StudyPage');

/** Fetches every page's chunk once the first page has had time to show (and the page is idle). */
function usePreloadPages() {
  useEffect(() => {
    // (Not in safe mode: as little as can be while the app keeps closing by itself.)
    if (safeMode()) return;
    let idle: number | undefined;
    const go = () => {
      for (const load of loaders) void load().catch(() => undefined);
    };
    const t = setTimeout(() => {
      if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(go, { timeout: 3000 });
      else go();
    }, PRELOAD_AFTER_MS);
    return () => {
      clearTimeout(t);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, []);
}
/** How long after the app opens the other pages are fetched (the first one's data comes first). */
const PRELOAD_AFTER_MS = 2000;

/**
 * Top-level tabs. To add a feature area (e.g. an engine-powered "Review" tab for analyzing games),
 * create a page component under src/pages and register it here.
 */
const TABS: Tab[] = [
  { path: '', label: 'Home', page: HomePage },
  // Study, a third of your training (the 1/3 rule): its parts are pages of their own, chosen from the
  // Study menu in the tab bar (#/study itself lists them).
  { path: 'study', label: 'Study', page: StudyPage },
  // Openings: your chapters, how ready they are and training them; a chapter's builder.
  { path: 'repertoire', label: 'Openings', page: RepertoirePage, under: 'study' },
  // Training sessions (#/train?mode=…) are started from the openings page.
  { path: 'train', label: 'Train', page: TrainPage, under: 'study' },
  // Playing a chapter's model game through (#/model/<id>).
  { path: 'model', label: 'Model game', page: ModelGamePage, under: 'study' },
  // Every model game in one library (a chapter's, with your pawns, in your prep, your own), the next one picked.
  { path: 'library', label: 'Model games', page: ModelLibraryPage, under: 'study' },
  // The map of your lines: the whole repertoire as branches (the circle unwrapped), zooming in on one.
  { path: 'linesmap', label: 'Map of your lines', page: LinesMapPage, under: 'study' },
  // Today's openings to fix: the likeliest positions without an answer, a few a day, one after another.
  { path: 'fix', label: 'Openings to fix', page: FixOpeningsPage, under: 'study' },
  // Reading positions after an opponent's rare reply in your openings, checked by the engine.
  { path: 'outofbook', label: 'Out of book', page: OutOfBookPage, under: 'study' },
  // Positional play: the pawn structures your games reach and their plans.
  { path: 'positional', label: 'Positional', page: PositionalPage, under: 'study' },
  // A position of the builder or of a game's review, played on against Maia or Stockfish.
  { path: 'playout', label: 'Play it out', page: PlayOutPage, under: 'study' },
  // Endgame practice against the tablebase.
  { path: 'endgames', label: 'Endgames', page: EndgamesPage, under: 'study' },
  // Lessons: videos that stop at each position for you to solve first. (Still #/watch, from its first name.)
  { path: 'watch', label: 'Lessons', page: WatchPage, under: 'study' },
  // Tactics, a third of their own: Lichess puzzles and the ones you missed. (Still #/puzzles.)
  { path: 'puzzles', label: 'Tactics', page: PuzzlesPage },
  // Your games, a third of their own: playing and reviewing them, and their mistakes to solve again.
  { path: 'games', label: 'Games', page: GamesPage },
  { path: 'mistakes', label: 'Your mistakes', page: MistakesPage, under: 'games' },
  // Win back: your games' mistakes and endgames that are due, as one session.
  { path: 'solve', label: 'Win back', page: SolveAgainPage, under: 'games' },
  // Win back your points' old pages (#/winback…), sent on to the Games tab, a game's review or Win back.
  { path: 'winback', label: 'Games', page: WinBackPage, under: 'games' },
  // Your training time against the 1/3 rule, and your week's plan.
  { path: 'plan', label: 'Plan', page: PlanPage },
  // What a month came to, once it's over.
  { path: 'month', label: 'Your month', page: MonthPage, under: 'plan' },
  { path: 'settings', label: 'Settings', page: SettingsPage },
  // Which setup keeps iOS from blurring the top of the home-screen app (temporary; from the foot of Settings).
];

/**
 * Where you were in Games (the game you were reviewing, or a filtered list), in Repertoire (the
 * chapter and the position you were on in the builder, the scope you were looking at, or a training
 * session), in Tactics (a puzzle block) and in each part of Study (an endgame drill…), so their tabs take you back there
 * after you've been elsewhere. Kept for the session. Tapping a tab you're already on goes to its
 * start (the games list, the openings overview, the Tactics home).
 */
const LAST_KEY = (tab: string) => `chess-prep:last:${tab}`;
/** A training session's address names it by its `t`. */
const sessionKey = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '').get('t');
const REMEMBERED = ['games', 'puzzles', ...STUDY_PARTS.map((p) => p.id)];

/**
 * Old addresses: Coverage and Insights were tabs of their own, then the Map tab — which is the
 * Repertoire tab now, with its scope in `?scope=` (bookmarks and links keep working).
 */
function movedTo(route: Route): string | undefined {
  const [top, sub] = route.path;
  if (top === 'map' || top === 'coverage' || top === 'insights') return scopeHref(sub);
  // The Train tab is part of the Repertoire tab: only sessions stay at #/train.
  if (top === 'train' && !route.query.get('mode')) {
    // (Everything, 'all', is the Repertoire tab's All chapters.)
    return scopeHref(route.query.get('rep') || undefined);
  }
  if (top === 'repertoire' && !sub && !route.query.get('scope')) {
    const set = route.query.get('set');
    const color = route.query.get('color');
    if (set || color) return scopeHref(set ? `set:${set}` : color!);
  }
  return undefined;
}

function useLastPlaces(route: Route): Record<string, string> {
  const [last, setLast] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const t of REMEMBERED) {
      try {
        const v = sessionStorage.getItem(LAST_KEY(t));
        // (A page that has moved to another part of Study since, as lessons did from Endgames, isn't this one's place.)
        const part = v ? studyPartOf(pageOf(v).split('/')[0]) : undefined;
        if (v && (!part || part === t)) out[t] = v;
      } catch {
        /* storage unavailable: just not remembered */
      }
    }
    return out;
  });
  useEffect(() => {
    // (A page opened from Today stays Today's only until you go on to another.)
    // (Playing its position out is a step to the side: the way back is the page, still Today's.)
    if (route.path[0] !== 'playout') leftFromToday(window.location.hash);
    const [top, sub] = route.path;
    // A page under a tab (a training session, an endgame drill) is that tab's place; a part of Study is its part's.
    const tab = TABS.find((t) => t.path === top);
    const key = studyPartOf(top) ?? tab?.under ?? top;
    if (!REMEMBERED.includes(key)) return;
    // Not the over-the-board editor: what you typed there isn't kept anyway.
    const here = top === 'games' && (sub === 'new' || sub === 'edit') ? '' : window.location.hash;
    setLast((l) => (l[key] === here ? l : { ...l, [key]: here }));
    try {
      if (here) sessionStorage.setItem(LAST_KEY(key), here);
      else sessionStorage.removeItem(LAST_KEY(key));
    } catch {
      /* storage unavailable: just not remembered */
    }
  }, [route]);
  return last;
}

export function App() {
  const route = useRoute();
  // Phones: the main buttons on the right, for your right thumb.
  const { thumbRight, tabBadges, highContrast, smallPreview, loaded } = useSettings();
  // Settings → Board → Higher contrast (lib/contrast.ts), once the settings have loaded.
  useEffect(() => {
    if (loaded) applyContrast(highContrast);
  }, [loaded, highContrast]);
  // Settings → Board → Moves you point at: on the page's board, or a small one.
  useEffect(() => alwaysSmall(smallPreview), [smallPreview]);
  // What's left of Today, all together and by where it is: gone once Today is done, however much is still waiting.
  const left = useTodayLeft();
  const moved = movedTo(route);
  useEffect(() => {
    if (moved) window.location.replace(moved);
  }, [moved]);
  const tabAt = (r: Route) => TABS.find((t) => t.path === (moved ? 'repertoire' : (r.path[0] ?? ''))) ?? TABS[0];
  const tab = tabAt(route);
  // The page drawn: the address's, or for a moment the one before it, while a copy of the new one is shown.
  const turn = usePageTurn(route);
  const drawn = tabAt(turn.page);
  const Page = drawn.page;
  const page = useMemo(() => <Page route={turn.page} />, [Page, turn.page]);
  // The tab lit in the bar (a training session lights Study, where it was started).
  const shownTab = (tab.under && TABS.find((t) => t.path === tab.under)) || tab;
  const lastPlaces = useLastPlaces(route);
  // Is "Notify me when to stop" still going on this device? Mended here if it stopped.
  useWatchCheck();
  usePreloadPages();
  useTypingView();
  // A place to go back to: a training session you've finished or ended isn't one (its overview is).
  const placeOr = (last: string | undefined, fallback: string) => {
    if (last?.startsWith('#/train')) {
      const session = currentTrainSession();
      if (!session || sessionKey(session.href) !== sessionKey(last)) return fallback;
    }
    return last || fallback;
  };
  const tabHref = (t: Tab) => placeOr(shownTab !== t ? lastPlaces[t.path] : undefined, href(t.path));
  // Study's parts, each back where you were in it (or its start when you're on it already).
  const here = studyPartOf(route.path[0] ?? '');
  const partHref = (id: string, start: string) => placeOr(here !== id ? lastPlaces[id] : undefined, start);

  useEffect(() => {
    document.title = left?.all ? `(${left.all}) Tabiya` : 'Tabiya';
    // And on the installed app's icon, where the browser supports it.
    if (left) setDueBadge(left.all);
  }, [left]);

  return (
    <div className={`app ${thumbRight ? 'thumb-right' : ''}`}>
      {/* Behind the clock on a phone. An element, not .app::before: iOS looks for a solid fixed one there (styles.css, .top-strip). */}
      <div className="top-strip" aria-hidden="true" />
      <header className="topbar">
        <a className="brand" href={href('')}>
          <BrandMark /> Tabiya
        </a>
        <nav className="nav row" style={{ flexWrap: 'nowrap' }}>
          {TABS.filter((t) => !t.under).map((t) =>
            t.path === 'study' ? (
              <StudyMenu
                key="study"
                active={t === shownTab}
                counts={left}
                hrefOf={partHref}
                current={here}
                badge={tabBadges === 'tabs'}
              />
            ) : (
              <a key={t.path} href={tabHref(t)} className={t === shownTab ? 'active' : ''} aria-current={t === shownTab ? 'page' : undefined}>
                <span className="nav-icon">{NAV_ICONS[t.path]}</span>
                <span className="nav-label">{t.label}</span>
                {/* What's left of today: one count on Home, or each part's on its tab (Settings → Training). */}
                {t.path === '' && tabBadges === 'home' && !!left?.all && <span className="badge due">{left.all}</span>}
                {t.path === 'puzzles' && tabBadges === 'tabs' && !!left?.tactics && <span className="badge due">{left.tactics}</span>}
                {t.path === 'games' && tabBadges === 'tabs' && !!left?.games && <span className="badge due">{left.games}</span>}
                {t.path === 'settings' && <SyncIndicator inNav />}
              </a>
            ),
          )}
        </nav>
        <span className="spacer" />
        <SyncIndicator />
      </header>
      <main className="main" ref={turn.main}>
        {safeMode() && <SafeModeNote />}
        {/* A page that breaks shows the error, and the tab bar still works (a new page starts clean). */}
        <ErrorBoundary key={turn.page.path[0] ?? ''}>
          <Suspense fallback={null}>{!moved && page}</Suspense>
        </ErrorBoundary>
      </main>
      <div className="main page-copy" ref={turn.copy} onClickCapture={turn.onCopyPress} aria-hidden="true" hidden />
      {/* (Home's Today has them worked out already.) */}
      {drawn.path !== '' && <TodayLeft />}
      <BoardLayoutAsk />
      <KeysHelp />
    </div>
  );
}
