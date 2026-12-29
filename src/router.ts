import { useEffect, useState } from 'react';

export interface Route {
  path: string[];
  query: URLSearchParams;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q ?? '') };
}

/** Sent when replaceHash changes the address (the browser sends no hashchange for that). */
const REPLACED = 'chess-prep:route-replaced';

/**
 * The address before this one (a change in place, replaceHash, updates the current one without moving
 * it back): where a training session returns to when it ends.
 */
let previous = '';
let current = typeof window === 'undefined' ? '' : window.location.hash;

/** A page's address without its query: "#/games?x=1" → "games". */
export const pageOf = (hash: string) => hash.replace(/^#\/?/, '').split('?')[0];

/**
 * The pages you came through, oldest first (each as you left it, query and all): where a page's own
 * back button goes (the full-screen builder on a phone). Kept for the tab's life (sessionStorage), so a
 * reload doesn't forget it.
 */
const TRAIL_KEY = 'chess-prep:trail';
let trail: string[] = [];
try {
  trail = typeof sessionStorage === 'undefined' ? [] : (JSON.parse(sessionStorage.getItem(TRAIL_KEY) ?? '[]') as string[]);
} catch {
  trail = [];
}
function leave(from: string, to: string) {
  // (Playing a position out is a side trip from a board: that board's own way back stays what it was.)
  if (pageOf(from) === pageOf(to) || pageOf(from) === 'playout') return;
  trail = [...trail.filter((h) => pageOf(h) !== pageOf(from)), from].slice(-30);
  try {
    sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail));
  } catch {
    /* not remembered across a reload */
  }
}
/** The last page you were on that `skip` doesn't rule out (e.g. other chapters of the builder). */
export function backTarget(skip: (hash: string) => boolean): string | undefined {
  for (let i = trail.length - 1; i >= 0; i--) if (!skip(trail[i]) && pageOf(trail[i]) !== pageOf(current)) return trail[i];
  return undefined;
}

/** What a page is called, for a back button ("Back to Games"). */
export function pageName(hash: string): string {
  const [top, sub] = pageOf(hash).split('/');
  if (!top) return 'Home';
  if (top === 'repertoire') return sub ? 'the builder' : 'Openings';
  if (top === 'games') return sub && sub !== 'new' ? 'the game' : 'Games';
  if (top === 'puzzles') return 'Tactics';
  if (top === 'mistakes') return 'your mistakes';
  if (top === 'solve') return 'Win back';
  if (top === 'train') return 'training';
  if (top === 'model') return 'the model game';
  if (top === 'library') return 'Model games';
  if (top === 'watch') return 'Lessons';
  if (top === 'fix') return 'openings to fix';
  if (top === 'playout') return 'playing it out';
  if (top === 'linesmap') return 'the map of your lines';
  return top[0].toUpperCase() + top.slice(1);
}

/** The page you're on was gone back (or forward) to: its step in the browser's history was there already, and is marked so. */
let back = false;
export const cameBack = () => back;
/** The address was changed by the page you're on (replaceHash): it's the same page still. */
let inPlace = false;
export const changedInPlace = () => inPlace;
function markStep() {
  const been = (history.state as { been?: boolean } | null)?.been === true;
  try {
    if (!been) history.replaceState({ ...(history.state as object | null), been: true }, '');
  } catch {
    /* Safari, too many in a row: going back to it counts as going there */
  }
  return been;
}

if (typeof window !== 'undefined') {
  markStep();
  window.addEventListener('hashchange', () => {
    back = markStep();
    inPlace = false;
    previous = current;
    current = window.location.hash;
    leave(previous, current);
  });
  window.addEventListener(REPLACED, () => {
    inPlace = true;
    current = window.location.hash;
  });
}
export const previousHash = () => previous;

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  const [start] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    window.addEventListener(REPLACED, on);
    // A page's effects run before this one on the first render, so an address it changed in place then
    // (a training link given its `t`, opened straight from a bookmark) went out before anyone listened.
    if (window.location.hash !== start) on();
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener(REPLACED, on);
    };
  }, [start]);
  return route;
}

/** Change the address in place: no new step for Back, and nothing reloads (where you are, kept in it). */
export function replaceHash(h: string) {
  if (window.location.hash === h) return;
  try {
    history.replaceState(history.state, '', h);
  } catch {
    return; // (Safari, too many in a row: the address just stays as it was)
  }
  window.dispatchEvent(new Event(REPLACED));
}

export function href(path: string, query?: Record<string, string | undefined>): string {
  const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined) as [string, string][]).toString() : '';
  return `#/${path.replace(/^\//, '')}${q ? `?${q}` : ''}`;
}

export function navigate(path: string, query?: Record<string, string | undefined>) {
  window.location.hash = href(path, query);
}

/**
 * The Openings overview on a scope — every chapter of a color ('white' / 'black'), a repertoire
 * (`set:<id>`) or one chapter (its id) — or, without one, on the scope you last looked at.
 */
export const scopeHref = (scope?: string) => href('repertoire', scope ? { scope } : undefined);
export const openScope = (scope?: string) => navigate('repertoire', scope ? { scope } : undefined);

/**
 * A builder (a chapter's id, or 'white' / 'black') opened from the overview: where you were in it, else at the
 * position you were on in the last builder you used, when this one has it (lib/builderPlace).
 */
export const builderHref = (id: string) => href(`repertoire/${id}`, { keep: '1' });
export const openBuilder = (id: string) => (window.location.hash = builderHref(id));
