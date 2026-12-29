/**
 * How the pages you come back to looked: a copy of each one's first screen, shown the moment you go to it while the page
 * itself is drawn (components/usePageTurn). Kept on this device too, for the day, so the first visit after the app opens
 * is as quick as the next one. Never synced or backed up.
 */
import { PHONE_QUERY } from '../hooks';
import { lastBuilder, type BuilderPlace } from '../lib/builderPlace';
import type { Route } from '../router';

/** The pages kept: the ones you come back to, by their first screens. */
const KEPT = new Set(['', 'study', 'repertoire', 'linesmap', 'library', 'puzzles', 'games', 'positional', 'endgames', 'watch', 'plan', 'settings']);
/** A chapter in the builder, a game's review: kept as you left them, at the place their address says (never past a restart). */
const LIVE = new Set(['repertoire', 'games']);
/** What's open over a page for a moment isn't there when you come back to it: left out of its copy. */
const OVER =
  ':is([role="menu"], [role="dialog"], [role="listbox"], .menu-pop, .pop-box, .fb-pop, .ps-popup, .map-pop, .otb-pop, .chapter-switch-pop, .anno-popover):not([aria-hidden="true"])';
/** It looks different from how it opens (playing from memory, a paste under way, a piece on its way): not copied. */
const OTHERWISE = '.memory-panel, .paste-panel, .choices-panel, piece.anim';
/** This many of them, the last ones you were on. */
const MOST = 16;
const PAGES_CACHE = 'tabiya-pages';

interface Copy {
  nodes: Node[];
  /** How far down the page it was taken (0: from the top). */
  top: number;
  /** The window's width: at another one the page is laid out differently. */
  width: number;
  /** Yesterday's would say what was left yesterday. */
  day: string;
}
const copies = new Map<string, Copy>();
/** Where you'd scrolled to on a page, and how it looked there: Back takes you to that place. */
const places = new Map<string, { top: number; copy?: Copy }>();
/** Scrolled less than this is the top. */
const TOP = 40;

export const pathOf = (r: Route) => r.path.join('/');
const addressOf = (r: Route) => {
  const b = lastPlace(r);
  if (!b) return `${pathOf(r)}?${r.query.toString()}`;
  return `repertoire/${b.id}?${new URLSearchParams([['line', b.line], ['at', b.at]].filter((x): x is [string, string] => !!x[1])).toString()}`;
};
/** An address that opens the builder "where you were in it": that place (on a phone Openings is one, by itself). */
function lastPlace(r: Route): BuilderPlace | undefined {
  if (r.path[0] !== 'repertoire' || r.query.get('line')) return undefined;
  const opens = r.path.length === 1 ? !r.query.size && window.matchMedia(PHONE_QUERY).matches : r.query.has('keep');
  const b = opens ? lastBuilder() : undefined;
  return b && (r.path.length === 1 || b.id === r.path[1]) ? b : undefined;
}
export const isLive = (r: Route) => (r.path.length === 2 && LIVE.has(r.path[0]) && r.path[1] !== 'new') || (r.path.length === 1 && !!lastPlace(r));
export const canKeep = (r: Route) => isLive(r) || (r.path.length <= 1 && KEPT.has(r.path[0] ?? ''));
const today = () => new Date().toDateString();

const fits = (c: Copy | undefined) => (c && c.width === window.innerWidth && c.day === today() ? c : undefined);
/** The copy to show for an address, when there's one that still fits: its top, or on the way back the place you left it at. */
export function copyOf(r: Route, back = false): Readonly<Copy> | undefined {
  if (!canKeep(r)) return undefined;
  const place = back ? places.get(addressOf(r)) : undefined;
  return place && place.top > TOP ? fits(place.copy) : fits(copies.get(addressOf(r)));
}

/** Keeps how a page looks now, by each address it goes by. (`left`: it's the one you've just gone from.) */
export function keepCopy(page: Element, addresses: readonly Route[], left = false) {
  if (page.querySelector(OTHERWISE)) return;
  const y = window.scrollY;
  const live = isLive(addresses[0]);
  const lists = live ? markScrolled(page) : [];
  const screen = oneScreen(page, -Infinity, window.innerHeight * 1.1 - y);
  for (const el of lists) el.removeAttribute(SCROLLED);
  for (const el of screen.querySelectorAll(OVER)) el.remove();
  const c: Copy = { nodes: [...screen.childNodes], top: 0, width: window.innerWidth, day: today() };
  // (A chapter or a game is kept as you left it, once: not at each move you went through, which pushed the other pages out.)
  if (live) {
    const its = `${addressOf(addresses[0]).split('?')[0]}?`;
    for (const k of [...copies.keys()]) if (k.startsWith(its)) copies.delete(k);
  }
  for (const r of addresses) {
    copies.delete(addressOf(r));
    copies.set(addressOf(r), c);
    if (!live) void store(addressOf(r), { html: screen.innerHTML, width: c.width, day: c.day, version: version() });
  }
  for (const k of copies.keys()) if (copies.size > MOST) copies.delete(k);
  if (y > TOP && !left) keepPlace(page, addresses[0]);
}

/** Lists in a page scroll on their own (a chapter's moves, the strip of moves on a phone), which a copy doesn't have. */
const SCROLLED = 'data-scrolled';
function markScrolled(page: Element): Element[] {
  const lists = [...page.querySelectorAll('div, ol, ul, section')].filter((el) => el.scrollTop > 0 || el.scrollLeft > 0);
  for (const el of lists) el.setAttribute(SCROLLED, `${el.scrollLeft},${el.scrollTop}`);
  return lists;
}
/** Puts the lists of a copy that's now on the page where they were. */
export function scrollLists(copy: Element) {
  for (const el of copy.querySelectorAll(`[${SCROLLED}]`)) [el.scrollLeft, el.scrollTop] = el.getAttribute(SCROLLED)!.split(',').map(Number);
}

/** It has changed since it was copied, and isn't settled yet. */
export function dropCopy(r: Route) {
  copies.delete(addressOf(r));
}

/** You've scrolled on it: the place, and once you've stopped there how it looks. */
export function keepPlace(page: Element | undefined, at: Route) {
  const top = window.scrollY;
  const copy: Copy | undefined =
    page && top > TOP ? { nodes: [...oneScreen(page, window.innerHeight * -0.1, window.innerHeight * 1.1).childNodes], top, width: window.innerWidth, day: today() } : undefined;
  places.delete(addressOf(at));
  places.set(addressOf(at), { top, copy });
  for (const k of places.keys()) if (places.size > MOST) places.delete(k);
}

/** A copy of an element and all in it (a copied list box forgets which choice was picked). */
function whole(n: Node): Node {
  const out = n.cloneNode(true);
  if (!(n instanceof Element) || !(out instanceof Element)) return out;
  const boxes = (x: Element) => [...(x instanceof HTMLSelectElement ? [x] : []), ...x.querySelectorAll('select')];
  const from = boxes(n);
  boxes(out).forEach((b, i) => [...b.options].forEach((o, j) => o.toggleAttribute('selected', j === from[i].selectedIndex)));
  return out;
}

/**
 * A copy of an element's part between two heights of the window: what's above and below (or off to the side) as empty
 * boxes of the same size, so the rest sits where it does. A list of 200 games took longer to lay out and paint than the
 * frame has; the ten in sight don't. (`head`: a table's first row, which its columns go by.)
 */
function oneScreen(el: Element, from: number, to: number, head?: Element): Element {
  const out = el.cloneNode(false) as Element;
  const right = window.innerWidth * 1.1;
  const first = el instanceof HTMLTableElement ? el.rows[0] : head;
  for (const n of el.childNodes) {
    if (!(n instanceof Element) || n === first) {
      out.append(whole(n));
      continue;
    }
    const r = n.getBoundingClientRect();
    const has = first && n.contains(first);
    if ((r.height || r.width) && (r.top > to || r.bottom < from || r.left > right) && !has) {
      const box = n.cloneNode(false) as Element;
      if (box instanceof HTMLElement) Object.assign(box.style, { boxSizing: 'border-box', width: `${r.width}px`, height: `${r.height}px`, minHeight: '0', flexShrink: '0' });
      out.append(box);
    } else if ((has || r.bottom > to || r.top < from || r.right > right) && !(n instanceof HTMLSelectElement)) out.append(oneScreen(n, from, to, first));
    else out.append(whole(n));
  }
  // (A table's columns are as wide as all its rows make them.)
  if (el instanceof HTMLTableElement && out instanceof HTMLTableElement && el.rows[0]) {
    Object.assign(out.style, { tableLayout: 'fixed', width: `${el.offsetWidth}px` });
    [...el.rows[0].cells].forEach((c, i) => Object.assign(out.rows[0].cells[i].style, { boxSizing: 'border-box', width: `${c.getBoundingClientRect().width}px` }));
  }
  return out;
}

interface Stored {
  html: string;
  width: number;
  day: string;
  /** The version that drew it: another one's styles may not fit it. */
  version: string;
}
const version = () => (typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '');
const urlOf = (address: string) => `./kept-page?${encodeURIComponent(address)}`;

async function store(address: string, c: Stored) {
  try {
    await (await caches.open(PAGES_CACHE)).put(urlOf(address), new Response(JSON.stringify(c)));
  } catch {
    /* no room, or no such storage: the first visit draws the page as it comes */
  }
}

/** The copies of an earlier start, today's, ready to show. */
export async function loadCopies() {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(PAGES_CACHE))) return;
    const cache = await caches.open(PAGES_CACHE);
    for (const req of await cache.keys()) {
      const address = decodeURIComponent(new URL(req.url).search.slice(1));
      const c = (await (await cache.match(req))?.json()) as Stored | undefined;
      if (!c || c.version !== version() || c.day !== today()) {
        await cache.delete(req);
        continue;
      }
      if (copies.has(address)) continue;
      const t = document.createElement('template');
      t.innerHTML = c.html;
      copies.set(address, { nodes: [...t.content.childNodes], top: 0, width: c.width, day: c.day });
    }
  } catch {
    /* as if there were none */
  }
}

/** Everything on this device is being erased. */
export async function forgetCopies() {
  copies.clear();
  places.clear();
  if (typeof caches !== 'undefined') await caches.delete(PAGES_CACHE).catch(() => undefined);
}
