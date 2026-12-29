import { useRef } from 'react';

/** Two changes closer together than this: you're stepping through a line. */
const STEPPING_MS = 250;

/**
 * How long a lookup waits before it asks about the position you've come to: not at all for a move on its own, `wait` ms
 * while you step quickly through a line, so that doesn't send a request for every position on the way. Call it once
 * for each change.
 */
export function useStepPause(wait: number): () => number {
  const changedAt = useRef(-Infinity);
  return () => {
    const now = performance.now();
    const stepping = now - changedAt.current < STEPPING_MS;
    changedAt.current = now;
    return stepping ? wait : 0;
  };
}
