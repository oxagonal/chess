/**
 * Your own games' moves, counted: what the explorer's My games tab and Your choices show. Counted once per color for
 * everything on screen, a few milliseconds at a time (replaying years of games at the tap held the page up for over a
 * tenth of a second), and kept until a game's moves or result change: a review saves as it goes, and that isn't one.
 */
import { useEffect, useReducer } from 'react';
import type { Color } from '../lib/chess';
import { GameStatsIndex } from '../lib/mygames';
import type { StoredGame } from '../lib/types';
import { useRecentGames } from '../hooks';

interface Counted {
  sig: string;
  /** Undefined while it's being counted. */
  idx?: GameStatsIndex;
  ready: Promise<void>;
}
const counted = new Map<Color, Counted>();
const sigs = new WeakMap<readonly StoredGame[], string>();

/** The count of these games with a color: the one there is, or a new one, on its way (the last one's shown meanwhile). */
export function countOf(games: readonly StoredGame[], color: Color): Counted {
  let sig = sigs.get(games);
  if (sig === undefined) sigs.set(games, (sig = games.map((g) => `${g.id}:${g.sans.length}:${g.result}:${g.userColor}:${g.playedAt}`).join('|')));
  const now = counted.get(color);
  if (now?.sig === sig) return now;
  const next: Counted = { sig, idx: now?.idx, ready: GameStatsIndex.build(games, { color }).then((idx) => void (next.idx = idx)) };
  counted.set(color, next);
  return next;
}

/** Your games' moves with a color, over the period opponents are counted in. Undefined until counted, or while `on` is false. */
export function useYourIndex(color: Color, on = true): GameStatsIndex | undefined {
  const games = useRecentGames('opponentRange');
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on || !games) return;
    let off = false;
    void countOf(games, color).ready.then(() => !off && redraw());
    return () => {
      off = true;
    };
  }, [games, color, on]);
  return on && games ? counted.get(color)?.idx : undefined;
}
