import { useEffect, useState, type ComponentType } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { loadDueCount } from './db/training';
import { endgameDue } from './services/exercises';
import { currentTrainSession } from './services/trainSession';
import { setDueBadge } from './services/appBadge';
import { useNow, useWatchCheck } from './hooks';
import { useSettings } from './db/settings';
import { useRoute, href, scopeHref, type Route } from './router';
import { HomePage } from './pages/Home';
import { RepertoirePage } from './pages/Repertoire';
import { TrainPage } from './pages/Train';
import { ModelGamePage } from './pages/ModelGame';
import { PuzzlesPage } from './pages/Puzzles';
import { GamesPage } from './pages/Games';
import { PlanPage } from './pages/Plan';
import { EndgamesPage } from './pages/Endgames';
import { OutOfBookPage } from './pages/OutOfBook';
import { SettingsPage } from './pages/Settings';
import { MistakesPage } from './pages/Mistakes';
import { WinBackPage } from './pages/WinBack';
import { PositionalPage } from './pages/Positional';
import { LinesMapPage } from './pages/LinesMapPage';
import { StudyMenu, StudyPage, STUDY_PARTS, studyPartOf } from './components/StudyMenu';
import { SyncIndicator } from './components/SyncPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NAV_ICONS } from './components/icons';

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
  // The map of your lines: the whole repertoire as branches (the circle unwrapped), zooming in on one.
  { path: 'linesmap', label: 'Map of your lines', page: LinesMapPage, under: 'study' },
  // Reading positions after an opponent's rare reply in your openings, checked by the engine.
  { path: 'outofbook', label: 'Out of book', page: OutOfBookPage, under: 'study' },
  // Positional play: the pawn structures your games reach and their plans.
  { path: 'positional', label: 'Positional', page: PositionalPage, under: 'study' },
  // Endgame practice against the tablebase.
  { path: 'endgames', label: 'Endgames', page: EndgamesPage, under: 'study' },
  // Tactics, a third of their own: Lichess puzzles and the ones you missed. (Still #/puzzles.)
  { path: 'puzzles', label: 'Tactics', page: PuzzlesPage },
  // Your games, a third of their own: playing and reviewing them, and their mistakes to solve again.
  { path: 'games', label: 'Games', page: GamesPage },
  { path: 'mistakes', label: 'Your mistakes', page: MistakesPage, under: 'games' },
  // Win back your points (beta, Settings → Data): the points that slipped in your games, to win back.
  { path: 'winback', label: 'Win back your points', page: WinBackPage, under: 'games' },
  // Your training time against the 1/3 rule, and your week's plan.
  { path: 'plan', label: 'Plan', page: PlanPage },
  { path: 'settings', label: 'Settings', page: SettingsPage },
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
        if (v) out[t] = v;
      } catch {
        /* storage unavailable: just not remembered */
      }
    }
    return out;
  });
  useEffect(() => {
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

/**
 * The installed app on a phone scrolls inside its own fixed layer (styles.css), never the page under it.
 * iOS can leave the page scrolled after the screen turns (or the keyboard goes), and with the page
 * scrolled under the layer every tap lands off target: put it back after any change of size.
 */
function useNoScrollUnderLayer() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      const app = document.querySelector('.app');
      if (app && getComputedStyle(app).position === 'fixed' && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
    };
    // (iOS settles the new size a moment after it says it changed.)
    const soon = () => {
      reset();
      clearTimeout(t);
      t = setTimeout(reset, 400);
    };
    window.addEventListener('resize', soon);
    window.addEventListener('orientationchange', soon);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', soon);
      window.removeEventListener('orientationchange', soon);
    };
  }, []);
}

export function App() {
  const route = useRoute();
  const now = useNow();
  // Phones: the main buttons on the right, for your right thumb.
  const thumbRight = useSettings().thumbRight;
  // What a review would actually have — not a due card of a move you've taken out of training.
  const due = useLiveQuery(() => loadDueCount(now), [now]);
  // Due today, by where it is: missed puzzles (Tactics), your games' mistakes (Games), endgame drills
  // (Study's Endgames; reviews, `due`, are Study's Openings).
  const counts = useLiveQuery(async () => {
    const cards = await db.tacticCards.where('due').belowOrEqual(now).filter((c) => !c.retired).toArray();
    const endgames = await db.endgames.filter((p) => endgameDue(p, now)).count();
    // Your plans for pawn structures due for recall (Study's Positional).
    const notes = await db.structureNotes.where('due').belowOrEqual(now).count();
    return { puzzles: cards.filter((c) => c.source !== 'game').length, mistakes: cards.filter((c) => c.source === 'game').length, endgames, notes };
  }, [now]);
  const moved = movedTo(route);
  useEffect(() => {
    if (moved) window.location.replace(moved);
  }, [moved]);
  const tab = TABS.find((t) => t.path === (moved ? 'repertoire' : (route.path[0] ?? ''))) ?? TABS[0];
  const Page = tab.page;
  // The tab lit in the bar (a training session lights Study, where it was started).
  const shownTab = (tab.under && TABS.find((t) => t.path === tab.under)) || tab;
  const lastPlaces = useLastPlaces(route);
  // Is "Tell me while I play" still going on this device? Mended here if it stopped.
  useWatchCheck();
  useNoScrollUnderLayer();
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
    document.title = due ? `(${due}) Tabiya` : 'Tabiya';
    // And on the installed app's icon, where the browser supports it.
    if (due !== undefined) setDueBadge(due);
  }, [due]);

  return (
    <div className={`app ${thumbRight ? 'thumb-right' : ''}`}>
      <header className="topbar">
        <a className="brand" href={href('')}>
          <span>♞</span> Tabiya
        </a>
        <nav className="nav row" style={{ flexWrap: 'nowrap' }}>
          {TABS.filter((t) => !t.under).map((t) =>
            t.path === 'study' ? (
              <StudyMenu key="study" active={t === shownTab} counts={{ openings: due ?? 0, positional: counts?.notes ?? 0, endgames: counts?.endgames ?? 0 }} hrefOf={partHref} current={here} />
            ) : (
              <a key={t.path} href={tabHref(t)} className={t === shownTab ? 'active' : ''} aria-current={t === shownTab ? 'page' : undefined}>
                <span className="nav-icon">{NAV_ICONS[t.path]}</span>
                <span className="nav-label">{t.label}</span>
                {t.path === 'puzzles' && !!counts?.puzzles && <span className="badge due">{counts.puzzles}</span>}
                {t.path === 'games' && !!counts?.mistakes && <span className="badge due">{counts.mistakes}</span>}
                {t.path === 'settings' && <SyncIndicator inNav />}
              </a>
            ),
          )}
        </nav>
        <span className="spacer" />
        <SyncIndicator />
      </header>
      <main className="main">
        {/* A page that breaks shows the error, and the tab bar still works (a new page starts clean). */}
        <ErrorBoundary key={route.path[0] ?? ''}>{!moved && <Page route={route} />}</ErrorBoundary>
      </main>
    </div>
  );
}
