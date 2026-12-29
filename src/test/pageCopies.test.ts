import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Route } from '../router';
import { canKeep, isLive } from '../services/pageCopies';

const at = (hash: string): Route => {
  const [p, q] = hash.split('?');
  return { path: p.split('/').filter(Boolean), query: new URLSearchParams(q ?? '') };
};
/** The window's width, and the builder last used on this device. */
function device(phone: boolean, last?: object) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: phone }) });
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'chess-prep:lastBuilder' && last ? JSON.stringify(last) : null) });
}
afterEach(() => vi.unstubAllGlobals());

describe('which pages are shown as they were while they are drawn', () => {
  it('keeps the pages you come back to, a chapter in the builder and a game’s review', () => {
    device(false);
    for (const h of ['', 'study', 'games', 'puzzles', 'plan', 'repertoire/abc', 'games/lichess:x']) expect(canKeep(at(h)), h).toBe(true);
    for (const h of ['train', 'solve', 'playout', 'games/new', 'fix']) expect(canKeep(at(h)), h).toBe(false);
  });

  it('keeps a builder and a review as they were left, never past a restart', () => {
    device(false, { id: 'abc' });
    expect(['repertoire/abc', 'games/lichess:x'].map((h) => isLive(at(h)))).toEqual([true, true]);
    expect(['games', 'plan', 'repertoire'].map((h) => isLive(at(h)))).toEqual([false, false, false]);
  });

  it('takes Openings on a phone for the builder it opens, unless a scope is asked for', () => {
    device(true, { id: 'abc', line: 'd4 d5' });
    expect(isLive(at('repertoire'))).toBe(true);
    expect(isLive(at('repertoire?scope=white'))).toBe(false);
    device(true);
    expect(isLive(at('repertoire'))).toBe(false);
  });
});
