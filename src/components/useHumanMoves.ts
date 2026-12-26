import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSettings } from '../db/settings';
import { yourMaiaRating } from '../lib/maia';
import { humanMoves, knownHumanMoves, maiaState, onMaiaState, type HumanMove, type MaiaState } from '../services/maia';

/** Another position this soon after the last one: you're stepping through a line, and the guess waits a moment. */
const STEPPING_MS = 250;
const STEP_WAIT_MS = 80;

/**
 * The moves players of the picked rating play in a position, for a page to draw: asked for when `on`, and not before
 * (the first question on a device downloads Maia). After a failure it's asked again when it's turned on again or
 * with `retry`, not at every move.
 */
export function useHumanMoves(fenKey: string, path: readonly string[] | undefined, on: boolean): { moves?: HumanMove[]; state: MaiaState; rating: number; retry: () => void } {
  const settings = useSettings();
  const rating = settings.maiaRating || yourMaiaRating(settings);
  const state = useSyncExternalStore(onMaiaState, maiaState);
  const before = path?.slice(-7).join('|') ?? '';
  const options = useMemo(() => ({ before: before ? before.split('|') : [] }), [before]);
  const ask = `${rating}|${before}|${fenKey}`;
  const [found, setFound] = useState<{ ask: string; moves: HumanMove[] }>();
  const again = useRef(true);
  const [tries, setTries] = useState(0);
  const changedAt = useRef(-Infinity);

  useEffect(() => {
    if (!on) {
      again.current = true;
      return;
    }
    if (!settings.loaded) return;
    const now = performance.now();
    const stepping = now - changedAt.current < STEPPING_MS;
    changedAt.current = now;
    if (maiaState().status === 'failed' && !again.current) return;
    again.current = false;
    let live = true;
    const t = setTimeout(() => {
      humanMoves(fenKey, rating, options).then(
        (m) => live && setFound({ ask, moves: m }),
        () => undefined, // (the state says why)
      );
    }, stepping ? STEP_WAIT_MS : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // (`tries`: asked again after a failure.)
  }, [ask, fenKey, rating, options, on, settings.loaded, tries]);

  return {
    moves: on ? (found?.ask === ask ? found.moves : knownHumanMoves(fenKey, rating, options)) : undefined,
    state,
    rating,
    retry: () => {
      again.current = true;
      setTries((n) => n + 1);
    },
  };
}
