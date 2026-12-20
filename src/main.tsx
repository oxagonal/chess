import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
// The upright move wheel's condensed face (fetched only where it's used).
import '@fontsource/roboto-condensed/latin-600.css';
import './styles.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { reloadForNewVersion } from './lib/staleChunk';
import { completeLichessLogin } from './services/lichessAuth';
import { signIn, startAutoSync } from './services/cloudSync';
import { creditPracticedMoves } from './services/practiceCredit';
import { startAutoCoverage } from './services/autoCoverage';
import { startBackgroundReview } from './services/backgroundReview';
import { lowerChapterGoal } from './services/chapterGoal';
import { recoverGameReviews } from './services/recoverReviews';
import { resumePlayerDownloads } from './services/players';
import { watchConnection } from './db/idbHealth';
import { db } from './db/db';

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
// Ask the browser not to evict our IndexedDB data when the device is low on space.
navigator.storage?.persist?.().catch(() => {});
// Sync with your other devices (if connected in Settings) — then, up to date, one-time fixes.
void startAutoSync()
  .then((upToDate) => (upToDate ? Promise.all([creditPracticedMoves(), lowerChapterGoal(), recoverGameReviews().catch(() => 0)]) : undefined))
  .catch(() => {})
  // Then keep Coverage up to date in the background (Home's bars, the Map, the builder read it), and
  // go on with downloads of scouted players' games that didn't finish.
  .finally(() => {
    startAutoCoverage();
    void resumePlayerDownloads().catch(() => {});
    // And analyze your recent games, to pick the ones worth reviewing.
    startBackgroundReview();
  });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary whole>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
