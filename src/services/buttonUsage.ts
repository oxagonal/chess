/**
 * Counting buttons (lib/buttonUsage): one listener for presses, one for the keys that act as buttons, and what's been
 * on screen, once a button per visit to a page. Kept in memory and written to this device's own row
 * (`buttons:<device>` in kv, synced like the rest, so What you use adds up your devices) every half minute and when
 * the app goes to the background: quietly, so it goes up with the next sync rather than starting one.
 *
 * On screen is the browser's own answer (IntersectionObserver): it works that out after drawing a frame, so nothing
 * here measures the page. New buttons are noticed by the page changing, and that watch switches itself off until
 * the next look, at most one a second, so a board drag or a stream of Stockfish lines costs next to nothing.
 */
import { db } from '../db/db';
import { markQuiet } from '../db/changes';
import { PHONE_QUERY } from '../hooks';
import { addCounts, buttonWords, dayKey, keyWords, pageOf, type ButtonCounts, type DayCounts } from '../lib/buttonUsage';
import { onControl, typingIn } from '../lib/typing';

const DEVICE_KEY = 'chess-prep:deviceId';
export const BUTTONS_PREFIX = 'buttons:';
const FLUSH_MS = 30_000;
/** How long after the page changes its new buttons are looked for: at most one look in this long. */
const LOOK_MS = 1000;
/** Away from the app this long: coming back is a new visit. */
const AWAY_MS = 30 * 60_000;

const BUTTON = 'button, a.btn, [role="button"], [role="tab"], summary, label.check';

function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'this-device';
  }
}

let pending: DayCounts = {};
let dirty = false;

let phone: MediaQueryList | undefined;

/** Counts a button as shown (0) or pressed (1), in all and on the layout it's on now; `first`: the first time this visit. */
function bump(key: string, i: 0 | 1, first: boolean) {
  const c = (pending[key] ??= [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const at = phone?.matches ? 0 : 2;
  c[i]++;
  c[2 + at + i]++;
  if (first) c[6 + at + i]++;
  dirty = true;
}

/** A button's name with its page; undefined to leave it out. `data-count` is what to count it as when its words hold a name. */
const keyOf = (el: Element): string | undefined => {
  const page = pageOf(location.hash);
  const words = buttonWords((el.getAttribute('data-count') || el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').slice(0, 200), page);
  return words ? `${page}|${words}` : undefined;
};

/** A page's address without what's after ? (stepping through a line changes that): another one is another visit. */
const visitOf = () => location.hash.split('?')[0];

/** What's been on screen this visit, and what's been pressed. */
let seen = new Set<string>();
let used = new Set<string>();
/** The buttons handed to the browser to watch this visit, with their words then: new words make it another button. */
let watched = new WeakMap<Element, string>();
let visit = '';

function countShown(key: string) {
  if (seen.has(key)) return;
  seen.add(key);
  bump(key, 0, true);
}

function countPressed(key: string) {
  // (Pressed before the look that would have found it: it was on screen.)
  countShown(key);
  const first = !used.has(key);
  used.add(key);
  bump(key, 1, first);
}

/** Notices the buttons that come on screen, whenever they do; returns what starts a new visit. */
function watchShown(): (() => void) | undefined {
  if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return undefined;
  const onScreen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.intersectionRatio < 0.5 || !e.boundingClientRect.width || !e.boundingClientRect.height) continue;
        const el = e.target as HTMLElement;
        onScreen.unobserve(el);
        if (!el.isConnected || visit !== visitOf()) continue;
        if (el.closest('[hidden], [aria-hidden="true"]') || el.checkVisibility?.({ visibilityProperty: true }) === false) {
          // (There but invisible: looked at again with the next look.)
          watched.delete(el);
          continue;
        }
        const k = keyOf(el);
        if (k) countShown(k);
      }
    },
    { threshold: 0.5 },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    timer = undefined;
    if (visit !== visitOf()) return newVisit();
    changed.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: ['aria-label', 'data-count'] });
    for (const el of document.querySelectorAll(BUTTON)) {
      // (textContent, not innerText: it doesn't lay the page out.)
      const words = el.getAttribute('data-count') || el.getAttribute('aria-label') || el.textContent || '';
      if (watched.get(el) === words) continue;
      watched.set(el, words);
      onScreen.observe(el);
    }
  };
  const later = () => {
    // Off until the look: what changes meanwhile is found then.
    changed.disconnect();
    timer ??= setTimeout(look, LOOK_MS);
  };
  const changed = new MutationObserver(later);
  const newVisit = () => {
    onScreen.disconnect();
    seen = new Set();
    used = new Set();
    watched = new WeakMap();
    visit = visitOf();
    later();
  };
  return newVisit;
}

async function flush() {
  if (!dirty) return;
  const add = pending;
  pending = {};
  dirty = false;
  const key = BUTTONS_PREFIX + deviceId();
  const now = Date.now();
  try {
    // Quietly: a press isn't a change worth a device sync of its own (one every half minute while you use the app).
    // The row is stamped here instead, so it goes up with the next sync something else starts.
    await db.transaction('rw', db.kv, async (tx) => {
      markQuiet(tx);
      const row = await db.kv.get(key);
      const counts = (row?.value as { days?: ButtonCounts } | undefined)?.days ?? {};
      await db.kv.put({ key, value: { since: (row?.value as { since?: number } | undefined)?.since ?? now, days: addCounts(counts, dayKey(now), add, now) }, modifiedAt: now });
    });
  } catch {
    /* storage unavailable: these counts are let go */
  }
}

let started = false;

/** Starts counting (once). */
export function startButtonUsage() {
  if (started || typeof window === 'undefined') return;
  started = true;
  phone = window.matchMedia?.(PHONE_QUERY);
  const newVisit = watchShown();
  // A press: the button it landed in.
  document.addEventListener(
    'click',
    (e) => {
      // (Pressed by the app itself, not by you.)
      if (!e.isTrusted) return;
      const el = (e.target as Element | null)?.closest?.(BUTTON);
      // A tap on a checkbox's label clicks the label, then the box: counted once, at the box.
      if (el instanceof HTMLLabelElement && el.control && e.target !== el.control) return;
      const k = el && keyOf(el);
      if (!k) return;
      // (Pressed before the next look: it was on screen, then.)
      if (newVisit) countShown(k);
      countPressed(k);
    },
    { capture: true, passive: true },
  );
  // A key that does what a button does (← → Home End…), counted by its name: only one from that short list, never
  // while typing, and only when the page used it (it says so by keeping the browser from acting on it).
  window.addEventListener(
    'keydown',
    (e) => {
      const words = keyWords(e.key);
      if (!words || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === 'Enter' && onControl(e.target)) return;
      const k = `${pageOf(location.hash)}|${words}`;
      setTimeout(() => {
        // (A key is never on screen, so no visit is counted against it.)
        if (e.defaultPrevented) bump(k, 1, false);
      });
    },
    { capture: true, passive: true },
  );
  window.addEventListener('hashchange', () => {
    if (visit !== visitOf()) newVisit?.();
  });
  newVisit?.();
  setInterval(() => void flush(), FLUSH_MS);
  let away = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      away = Date.now();
      void flush();
    } else if (away && Date.now() - away > AWAY_MS) newVisit?.();
  });
  window.addEventListener('pagehide', () => void flush());
}
