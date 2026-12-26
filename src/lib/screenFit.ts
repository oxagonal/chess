/**
 * A home-screen app on newer iPhones can get a screen that's short by the status bar's height, with an empty strip
 * at the foot that nothing can be drawn in (WebKit bug 313800; it depends on when the icon was added). The tab bar
 * then floats: the strip, plus the room the bar keeps for the home indicator, which is in the strip already. So
 * where the strip is, that room goes (`foot-short`).
 *
 * The strip, and a blur over the top that no page can stop, come with icons added while index.html asked for a
 * black-translucent status bar (until Dec 25, 2026): iOS reads that only when the icon is added. Added again without
 * it, the app starts under the status bar (top 0) and is sharp. So Settings asks for that (`oldIcon`).
 */

/** The strip's height: how much shorter than the screen the app is, when that's the status bar's height; else 0. */
export function footStrip(s: { screen: number; inner: number; width: number; safeTop: number }): number {
  // (Held sideways the status bar is gone; under a small one there's nothing to win back.)
  if (s.width > s.inner || s.safeTop < 20) return 0;
  const short = s.screen - s.inner;
  return Math.abs(short - s.safeTop) <= 3 ? short : 0;
}

const KEY = 'tabiya:foot-short';

const installed = () => (navigator as Navigator & { standalone?: boolean }).standalone === true;
const screenHeight = () => Math.max(window.screen.width, window.screen.height);

function safeInset(side: 'top' | 'bottom'): number {
  const probe = document.createElement('i');
  probe.style.cssText = `position:fixed;visibility:hidden;padding-top:env(safe-area-inset-${side})`;
  document.documentElement.append(probe);
  const px = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return px;
}

const strip = () => footStrip({ screen: screenHeight(), inner: window.innerHeight, width: window.innerWidth, safeTop: safeInset('top') });

/** An iPhone's home-screen icon from when the app was drawn under the status bar: its top is blurred until it's added again. */
export function oldIcon(): boolean {
  return installed() && window.innerWidth < window.innerHeight && window.innerWidth < 500 && safeInset('top') >= 20;
}

/** For Settings, on a home-screen app: the screen iOS gives it ("793 of 852 px, top 59, foot 34"). */
export function screenNote(): string | undefined {
  if (!installed()) return undefined;
  return `${window.innerHeight} of ${screenHeight()} px, top ${Math.round(safeInset('top'))}, foot ${Math.round(safeInset('bottom'))}`;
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    // (With the keyboard up the app is shorter for another reason.)
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    if (window.innerWidth > window.innerHeight) return root.remove('foot-short');
    remember(!!strip());
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(check, 100);
  };
  check();
  window.addEventListener('resize', soon);
  window.addEventListener('pageshow', soon);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon());
}
