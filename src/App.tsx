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
import { SyncIndicator } from './components/SyncPanel';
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
  // Your chapters, how ready they are and training them (it took over the Map tab); a chapter's builder.
  { path: 'repertoire', label: 'Repertoire', page: RepertoirePage },
  // Exercises: puzzles (Lichess's, the ones you missed, your games' mistakes) and endgames. (Still #/puzzles.)
  { path: 'puzzles', label: 'Exercises', page: PuzzlesPage },
  // Training sessions (#/train?mode=…) are started from the Repertoire tab.
  { path: 'train', label: 'Train', page: TrainPage, under: 'repertoire' },
  // Playing a chapter's model game through (#/model/<id>), opened from the Repertoire tab.
  { path: 'model', label: 'Model game', page: ModelGamePage, under: 'repertoire' },
  { path: 'games', label: 'Games', page: GamesPage },
  // Your training time against the 1/3 rule, and your week's plan.
  { path: 'plan', label: 'Plan', page: PlanPage },
  // Endgame practice against the tablebase (counts as study): one of the Exercises (also opened from the Plan tab).
  { path: 'endgames', label: 'Endgames', page: EndgamesPage, under: 'puzzles' },
  // Reading positions after an opponent's rare reply in your openings, checked by the engine: one of the Exercises.
  { path: 'outofbook', label: 'Out of book', page: OutOfBookPage, under: 'puzzles' },
  { path: 'settings', label: 'Settings', page: SettingsPage },
];

/**
 * Where you were in Games (the game you were reviewing, or a filtered list), in Repertoire (the
 * chapter and the position you were on in the builder, the scope you were looking at, or a training
 * session) and in Exercises (a puzzle block, an endgame drill), so their tabs take you back there
 * after you've been elsewhere. Kept for the session. Tapping a tab you're already on goes to its
 * start (the games list, the Repertoire overview, the Exercises home).
 */
const LAST_KEY = (tab: string) => `chess-prep:last:${tab}`;
/** A training session's address names it by its `t`. */
const sessionKey = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '').get('t');
const REMEMBERED = ['games', 'repertoire', 'puzzles'];

/**
 * Old addresses: Coverage and Insights were tabs of their own, then the Map tab — which is the
 * Repertoire tab now, with its scope in `?scope=` (bookmarks and links keep working).
 */
function movedTo(route: Route): string | undefined {
  const [top, sub] = route.path;
  if (top === 'map' || top === 'coverage' || top === 'insights') return scopeHref(sub);
  // The Train tab is part of the Repertoire tab: only sessions stay at #/train.
  if (top === 'train' && !route.query.get('mode')) {
    const rep = route.query.get('rep');
    return scopeHref(rep && rep !== 'all' ? rep : undefined);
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
    // A page under a tab (a training session, an endgame drill) is that tab's place.
    const tab = TABS.find((t) => t.path === top);
    const key = tab?.under ?? top;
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
  const now = useNow();
  // Phones: the main buttons on the right, for your right thumb.
  const thumbRight = useSettings().thumbRight;
  // What a review would actually have — not a due card of a move you've taken out of training.
  const due = useLiveQuery(() => loadDueCount(now), [now]);
  // On the Exercises tab: positions to solve again today (missed puzzles, your games' mistakes) and
  // endgame drills that are due (or new from your games).
  const toSolve = useLiveQuery(async () => {
    const cards = await db.tacticCards.where('due').belowOrEqual(now).filter((c) => !c.retired).count();
    const endgames = await db.endgames.filter((p) => endgameDue(p, now)).count();
    return cards + endgames;
  }, [now]);
  const moved = movedTo(route);
  useEffect(() => {
    if (moved) window.location.replace(moved);
  }, [moved]);
  const tab = TABS.find((t) => t.path === (moved ? 'repertoire' : (route.path[0] ?? ''))) ?? TABS[0];
  const Page = tab.page;
  // The tab lit in the bar (a session lights the Repertoire tab, where it was started).
  const shownTab = (tab.under && TABS.find((t) => t.path === tab.under)) || tab;
  const lastPlaces = useLastPlaces(route);
  // Is "Tell me while I play" still going on this device? Mended here if it stopped.
  useWatchCheck();
  const tabHref = (t: Tab) => {
    const last = shownTab !== t ? lastPlaces[t.path] : undefined;
    // A training session you've finished or ended isn't a place to go back to: the overview is.
    if (last?.startsWith('#/train')) {
      const session = currentTrainSession();
      if (!session || sessionKey(session.href) !== sessionKey(last)) return href(t.path);
    }
    return last || href(t.path);
  };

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
          {TABS.filter((t) => !t.under).map((t) => (
            <a key={t.path} href={tabHref(t)} className={t === shownTab ? 'active' : ''} aria-current={t === shownTab ? 'page' : undefined}>
              <span className="nav-icon">{NAV_ICONS[t.path]}</span>
              <span className="nav-label">{t.label}</span>
              {t.path === 'repertoire' && !!due && <span className="badge due">{due}</span>}
              {t.path === 'puzzles' && !!toSolve && <span className="badge due">{toSolve}</span>}
              {t.path === 'settings' && <SyncIndicator inNav />}
            </a>
          ))}
        </nav>
        <span className="spacer" />
        <SyncIndicator />
      </header>
      <main className="main">{!moved && <Page route={route} />}</main>
    </div>
  );
}
