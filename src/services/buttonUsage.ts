/**
 * Counting buttons (lib/buttonUsage): one listener for presses and a look at what's on the page after each
 * address change; kept in memory and written to this device's own row (`buttons:<device>` in kv, synced like
 * the rest, so What you use adds up your devices) every half minute and when the app goes to the background:
 * quietly, so it goes up with the next sync rather than starting one.
 */
import { db } from '../db/db';
import { markQuiet } from '../db/changes';
import { addCounts, buttonWords, dayKey, pageOf, type ButtonCounts, type DayCounts } from '../lib/buttonUsage';

const DEVICE_KEY = 'chess-prep:deviceId';
export const BUTTONS_PREFIX = 'buttons:';
const FLUSH_MS = 30_000;
/** How long after an address change the page counts as shown (its buttons have come in). */
const SETTLE_MS = 1500;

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

function bump(key: string, i: 0 | 1) {
  const c = (pending[key] ??= [0, 0]);
  c[i]++;
  dirty = true;
}

const keyOf = (el: Element): string | undefined => {
  const words = buttonWords((el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').slice(0, 200));
  return words ? `${pageOf(location.hash)}|${words}` : undefined;
};

const shown = (el: Element) => {
  const h = el as HTMLElement;
  if (!h.isConnected || h.closest('[hidden], [aria-hidden="true"]')) return false;
  const r = h.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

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
  // A press: the button it landed in.
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element | null)?.closest?.(BUTTON);
      // A tap on a checkbox's label clicks the label, then the box: counted once, at the box.
      if (el instanceof HTMLLabelElement && el.control && e.target !== el.control) return;
      const k = el && keyOf(el);
      if (k) bump(k, 1);
    },
    { capture: true, passive: true },
  );
  // What's on the page, once a little after each address change (each button once per visit).
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const seen = new Set<string>();
      for (const el of document.querySelectorAll(BUTTON)) {
        if (!shown(el)) continue;
        const k = keyOf(el);
        if (k && !seen.has(k)) {
          seen.add(k);
          bump(k, 0);
        }
      }
    }, SETTLE_MS);
  };
  window.addEventListener('hashchange', look);
  look();
  setInterval(() => void flush(), FLUSH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });
  window.addEventListener('pagehide', () => void flush());
}
