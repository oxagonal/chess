// First: notes this start, and puts aside what a crashed one was in (safe mode, services/crashGuard).
import { crumb, safeMode } from './services/crashGuard';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './styles.css';
import './look.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { reloadForNewVersion } from './lib/staleChunk';
import { applyRememberedContrast } from './lib/contrast';
import { startScreenFit } from './lib/screenFit';
import { completeLichessLogin } from './services/lichessAuth';
import { signIn, startAutoSync } from './services/cloudSync';
import { creditPracticedMoves } from './services/practiceCredit';
import { startGameCredit } from './services/gameCredit';
import { startMemoryFit } from './services/fsrsFit';
import { spaceRareMoves } from './services/rareSpacing';
import { startAutoCoverage } from './services/autoCoverage';
import { startBackgroundReview } from './services/backgroundReview';
import { startTimeShare } from './services/timeShare';
import { startButtonUsage } from './services/buttonUsage';
import { lowerChapterGoal } from './services/chapterGoal';
import { resumePlayerDownloads } from './services/players';
import { moveOldSpeedruns } from './services/speedrunPlayers';
import { watchConnection } from './db/idbHealth';
import { db } from './db/db';
import { forgetYouTubeKey } from './db/settings';

// Higher contrast, if this device had it, before the first paint (the settings load after).
applyRememberedContrast();
// A home-screen app that iOS gives less than the whole screen: win it back, or fit what there is.
startScreenFit();
// A file of an older version that's gone since a deploy (Vite says so before the import fails): reload into the new one.
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForNewVersion()) e.preventDefault();
});
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
// Safari can lose the connection to the database while the app is in the background: get it back.
watchConnection(db);
// Back from lichess.org's "Connect Lichess" page? Must run before the first render (it fixes the URL).
// From Sign in with Lichess: the new token signs this device in to sync too.
void completeLichessLogin().then((r) => (r?.then === 'signin' ? signIn(r.token).catch(() => {}) : undefined));
// A key older versions kept.
void forgetYouTubeKey().catch(() => {});
// Ask the browser not to evict our IndexedDB data when the device is low on space.
navigator.storage?.persist?.().catch(() => {});
// (None of the background jobs in safe mode: the app kept closing by itself as it started.)
if (!safeMode()) {
  // Your chess time, for a planner (only if you share it): sent after a sync.
  startTimeShare();
  // Sync with your other devices (if connected in Settings) — then, up to date, one-time fixes.
  crumb('syncing');
  void startAutoSync()
    .then((upToDate) => {
      crumb('synced');
      return upToDate ? Promise.all([creditPracticedMoves(), lowerChapterGoal(), moveOldSpeedruns()]).then(spaceRareMoves) : undefined;
    })
    .catch(() => {})
    // Then keep Coverage up to date in the background (Home's bars, the Map, the builder read it), and
    // go on with downloads of scouted players' games that didn't finish.
    .finally(() => {
      startAutoCoverage();
      crumb('player downloads');
      void resumePlayerDownloads().catch(() => {});
      // And analyze your recent games, to pick the ones worth reviewing.
      startBackgroundReview();
      // And count the prep moves you played right in them as reviews.
      startGameCredit();
      // And, about once a month, fit the reviews' spacing to how fast you forget.
      startMemoryFit();
    });

  // Which buttons you press, and which you never do (Settings → Data → What you use).
  startButtonUsage();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary whole>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
