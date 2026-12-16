/**
 * The evaluation of every position along the line on the board (for the builder's ?! / ? / ?? marks):
 * the Stockfish box's lines where it has looked, else Lichess's cloud analysis, asked a position at a
 * time (nearest the board's position first, a little apart so a long line doesn't meet the cloud's rate
 * limit), and kept for the visit. Positions the cloud doesn't know get no mark.
 */
import { useEffect, useState } from 'react';
import { cloudLines, engineLinesFor } from './engine';
import type { LineEval } from '../lib/judgeLine';

const known = new Map<string, LineEval | null>();
const GAP_MS = 250;

function fromLines(lines: { eval: { cp?: number; mate?: number }; moves: string[] }[] | undefined): LineEval | undefined {
  const top = lines?.[0];
  return top ? { cp: top.eval.cp, mate: top.eval.mate, best: top.moves[0] } : undefined;
}

/** Evaluations for `keys` (positions along a line); `near`: the index to start from. */
export function useLineEvals(keys: readonly string[], near: number, on: boolean): (LineEval | undefined)[] {
  const [, bump] = useState(0);
  const sig = keys.join('|');
  useEffect(() => {
    if (!on || !keys.length) return;
    const ctrl = new AbortController();
    // Nearest first: the board's position, then outward.
    const order = keys.map((_, i) => i).sort((a, b) => Math.abs(a - near) - Math.abs(b - near));
    (async () => {
      for (const i of order) {
        if (ctrl.signal.aborted) return;
        const key = keys[i];
        if (known.has(key)) continue;
        const live = fromLines(engineLinesFor(key));
        if (live) {
          known.set(key, live);
          bump((n) => n + 1);
          continue;
        }
        try {
          const lines = await cloudLines(key, ctrl.signal);
          known.set(key, fromLines(lines) ?? null);
          bump((n) => n + 1);
        } catch {
          return; // canceled
        }
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, on]);
  return keys.map((k) => known.get(k) ?? fromLines(engineLinesFor(k)) ?? undefined);
}
