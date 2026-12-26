/**
 * A home-screen app on newer iPhones can get a screen that's short by the status bar's height, with an empty strip
 * at the foot that nothing can be drawn in (WebKit bug 313800; it depends on when the icon was added). The tab bar
 * then floats: the strip, plus the room the bar keeps for the home indicator, which is in the strip already.
 *
 * As the app starts: try a page a little taller than the screen (`fit-tall`), which gives the strip back on some
 * versions, and measure. If the strip is still there, undo that and drop the bar's extra room (`foot-short`).
 */

/** The strip's height: how much shorter than the screen the app is, when that's the status bar's height; else 0. */
export function footStrip(s: { screen: number; inner: number; width: number; safeTop: number }): number {
  // (Held sideways the status bar is gone; under a small one there's nothing to win back.)
  if (s.width > s.inner || s.safeTop < 20) return 0;
  const short = s.screen - s.inner;
  return Math.abs(short - s.safeTop) <= 3 ? short : 0;
}

const KEY = 'tabiya:foot-short';
const SETTLE_MS = 400;

const installed = () => (navigator as Navigator & { standalone?: boolean }).standalone === true;
const screenHeight = () => Math.max(window.screen.width, window.screen.height);

function safeTop(): number {
  const probe = document.createElement('i');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top)';
  document.documentElement.append(probe);
  const px = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return px;
}

const strip = () => footStrip({ screen: screenHeight(), inner: window.innerHeight, width: window.innerWidth, safeTop: safeTop() });

/** For Settings: the height the app has, of the screen's ("793 of 852 px"); undefined when it has it all. */
export function shortScreen(): string | undefined {
  return installed() && strip() ? `${window.innerHeight} of ${screenHeight()} px` : undefined;
}

export function startScreenFit(): void {
  if (typeof window === 'undefined' || !installed()) return;
  const root = document.documentElement.classList;
  const remember = (short: boolean) => {
    root.toggle('foot-short', short);
    try {
      if (short) localStorage.setItem(KEY, '1');
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode: measured again next time */
    }
  };
  // As it was last time, so the bar doesn't move a moment after the app opens.
  try {
    if (localStorage.getItem(KEY)) root.add('foot-short');
  } catch {
    /* no storage */
  }
  let tried = false;
  let settling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    // (With the keyboard up the app is shorter for another reason.)
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    if (window.innerWidth > window.innerHeight) return root.remove('foot-short');
    if (!strip()) return remember(false);
    if (tried) {
      // Not left on for nothing: a page taller than the app could be scrolled, and taps would land beside things.
      root.remove('fit-tall');
      window.scrollTo(0, 0);
      return remember(true);
    }
    tried = settling = true;
    root.add('fit-tall');
    timer = setTimeout(() => {
      settling = false;
      check();
    }, SETTLE_MS);
  };
  const soon = () => {
    // (The try's own look is on its way.)
    if (settling) return;
    clearTimeout(timer);
    timer = setTimeout(check, 100);
  };
  check();
  window.addEventListener('resize', soon);
  window.addEventListener('pageshow', soon);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon());
}
