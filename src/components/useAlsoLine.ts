import { useEffect, useRef, useState } from 'react';
import { ALSO_FROM_DEPTH } from '../lib/alsoLine';
import { searchMove, stopSearchMove, type EngineLine } from '../services/engine';

/** The search waits this long after a move, so stepping through a line doesn't start one per position. */
const WAIT_MS = 300;
/** Not as deep as the lines after this long at one go: that's as deep as it gets here. */
const LONGEST_MS = 25_000;

/** What was found for a move of a position, for when you step back to it. */
const known = new Map<string, EngineLine>();

/**
 * One move of a position (`uci`; undefined: none) searched on its own, as deep as Stockfish's lines are (`linesDepth`),
 * and deeper as they go deeper. `over`: it won't go deeper.
 */
export function useAlsoLine(key: string, uci: string | undefined, linesDepth: number): { line?: EngineLine; over: boolean } {
  const id = uci && `${key}|${uci}`;
  const [found, setFound] = useState<{ id: string; line: EngineLine; over: boolean }>();
  const goal = Math.max(ALSO_FROM_DEPTH, linesDepth);
  const goalNow = useRef(goal);
  const wake = useRef<() => void>(undefined);
  useEffect(() => {
    goalNow.current = goal;
    wake.current?.();
  }, [goal]);
  useEffect(() => {
    if (!id || !uci) return;
    let live = true;
    let line = known.get(id);
    const put = (l: EngineLine) => {
      if (!live || !l.moves.length || l.eval.depth <= (line?.eval.depth ?? 0)) return;
      line = l;
      known.delete(id);
      known.set(id, l);
      if (known.size > 200) known.delete(known.keys().next().value!);
      setFound({ id, line: l, over: false });
    };
    const run = async () => {
      while (live) {
        const to = goalNow.current;
        if ((line?.eval.depth ?? 0) >= to) {
          await new Promise<void>((resolve) => (wake.current = resolve));
          continue;
        }
        const last = await searchMove(key, uci, to, LONGEST_MS, put);
        if (!live || !last) return;
        put(last);
        if (line && line.eval.depth < to) return setFound({ id, line, over: true });
      }
    };
    if (line) setFound({ id, line, over: false });
    const t = setTimeout(() => void run(), WAIT_MS);
    return () => {
      live = false;
      clearTimeout(t);
      wake.current?.();
      stopSearchMove();
    };
  }, [id, key, uci]);
  return found && found.id === id ? { line: found.line, over: found.over } : { over: false };
}
