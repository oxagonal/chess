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
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    previous = current;
    current = window.location.hash;
  });
  window.addEventListener(REPLACED, () => {
    current = window.location.hash;
  });
}
export const previousHash = () => previous;

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    window.addEventListener(REPLACED, on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener(REPLACED, on);
    };
  }, []);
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
 * The Repertoire tab on a scope — every chapter of a color ('white' / 'black'), a repertoire
 * (`set:<id>`) or one chapter (its id) — or, without one, on the scope you last looked at.
 */
export const scopeHref = (scope?: string) => href('repertoire', scope ? { scope } : undefined);
export const openScope = (scope?: string) => navigate('repertoire', scope ? { scope } : undefined);
