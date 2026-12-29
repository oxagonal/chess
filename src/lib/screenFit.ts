/**
 * A home-screen app on newer iPhones can get a screen that's short by the status bar's height, with an empty strip
 * at the foot that nothing can be drawn in (WebKit bug 313800; it depends on when the icon was added). The tab bar
 * then floats: the strip, plus the room the bar keeps for the home indicator, which is in the strip already. So
 * where the strip is, that room goes (`foot-short`).
 *
 * The strip, and a blur over the top that no page can stop, come with icons added while index.html asked for a
 * black-translucent status bar (until Dec 25, 2026): iOS reads that only when the icon is added. Added again without
 * it, the app starts under the status bar (top 0) and is sharp. So Settings asks for that (`oldIcon`).
 *
 * And iOS can go on treating the screen as ending above the keyboard after it has closed: what's held to the foot of the
 * screen then floats halfway up, while what's held to its top is right. So the tab bar is placed from the top, by the
 * app's own height (`--app-h`), and pages as tall as the screen get that height while iOS has it wrong (`--dvh`).
 */

/** The strip's height: how much shorter than the screen the app is, when that's the status bar's height; else 0. */
export function footStrip(s: { screen: number; inner: number; width: number; safeTop: number }): number {
  // (Held sideways the status bar is gone; under a small one there's nothing to win back.)
  if (s.width > s.inner || s.safeTop < 20) return 0;
  const short = s.screen - s.inner;
  return Math.abs(short - s.safeTop) <= 3 ? short : 0;
}

/** More than this off the screen's height isn't the status bar: it's a keyboard, up or left behind. */
const KEYBOARD = 120;

/**
 * The height an iPhone's home-screen app has in portrait, whatever a keyboard makes of it: what the browser says while
 * that's about the screen's, else what it last said (`known`), else the screen's.
 */
export const appHeight = (s: { screen: number; inner: number; known?: number }): number => (s.screen - s.inner <= KEYBOARD ? s.inner : (s.known ?? s.screen));

const KEY = 'tabiya:foot-short';
/** The last time the screen stayed short after the keyboard had closed, for Settings' note. */
const STUCK_KEY = 'tabiya:foot-stuck';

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
  let stuck: string | null = null;
  try {
    stuck = localStorage.getItem(STUCK_KEY);
  } catch {
    /* no storage */
  }
  return `${window.innerHeight} of ${screenHeight()} px, top ${Math.round(safeInset('top'))}, foot ${Math.round(safeInset('bottom'))}${stuck ? `, keyboard left ${stuck}` : ''}`;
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
  const style = document.documentElement.style;
  const iphone = Math.min(window.screen.width, window.screen.height) <= 500;
  let known: number | undefined;
  /** Where the app ends, for the tab bar; true while iOS has it wrong with no keyboard up. */
  const place = (typing: boolean): boolean => {
    // (Not on an iPad, whose windows can be any height, nor held sideways.)
    if (!iphone || window.innerWidth > 500) {
      root.remove('app-height');
      style.removeProperty('--app-h');
      style.removeProperty('--dvh');
      known = undefined;
      return false;
    }
    const inner = window.innerHeight;
    const short = root.contains('foot-short') ? safeInset('top') : 0;
    const h = appHeight({ screen: screenHeight(), inner, known: known ?? screenHeight() - short });
    known = h;
    style.setProperty('--app-h', `${h}px`);
    root.add('app-height');
    const stuck = !typing && h - inner > KEYBOARD;
    if (stuck) {
      style.setProperty('--dvh', `${h}px`);
      try {
        localStorage.setItem(STUCK_KEY, `${inner} (${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`);
      } catch {
        /* no storage */
      }
    } else style.removeProperty('--dvh');
    return stuck;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    const typing = !!document.activeElement?.matches('input, textarea, select, [contenteditable]');
    const stuck = place(typing);
    // (With the keyboard up the app is shorter for another reason.)
    if (typing || stuck) return;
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
  // (The keyboard takes a moment to go, and iOS doesn't always say so.)
  document.addEventListener('focusout', () => setTimeout(soon, 500));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon());
}
