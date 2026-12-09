/**
 * "Play from memory": walk the opening tree the way your games would go — your saved moves on your
 * turn, opponent replies in order of popularity — and find the first position (depth-first, most
 * common line first) where it's your move and nothing is saved yet. That's where you get asked next.
 *
 * How often a position comes up is taken from the coverage analysis's forward pass, which adds up
 * every move order that reaches it. Following just the current line would undercount transpositions
 * (1.d4 Nf6 2.c4 e6 = 1.d4 e6 2.c4 Nf6), leaving gaps that coverage reports but this never asks.
 */
import { playUci, posFromFen, turnOfKey, type Color } from './chess';
import type { RepGraph } from './graph';
import { reachProbabilities, deeperFactor, myShares, type SharpProvider } from './coverage';
import { moveGames, type PositionStats } from './types';

export interface MemoryStep {
  san: string;
  uci: string;
  fromKey: string;
  key: string;
}

export interface MemoryTarget {
  /** Moves from the start of the search to the position that needs your move. */
  path: MemoryStep[];
  /** How often this position comes up (1 = every game). */
  prob: number;
}

export async function nextMemoryTarget(opts: {
  graph: RepGraph;
  color: Color;
  /** Where the search starts and how often that position is reached. */
  startKey: string;
  startPath: MemoryStep[];
  startProb: number;
  threshold: number;
  provider: (key: string) => Promise<PositionStats | undefined>;
  /** Positions you said you don't know (skipped for this session). */
  skip: Set<string>;
  /** Find sharp lines with the engine and go deeper there (as the coverage run does). */
  sharp?: SharpProvider;
  /** How much deeper sharp lines go (settings.deeperFactor; see coverage DEEPER). */
  deeper?: number;
  signal?: AbortSignal;
}): Promise<MemoryTarget | undefined> {
  const { graph, color, threshold, provider, skip, signal } = opts;
  const DEEP = deeperFactor(opts.deeper);
  const visited = new Set<string>();
  // Positions in the repertoire: probability over all move orders. Elsewhere (off-repertoire
  // positions, or a start position the repertoire doesn't reach) fall back to the line's own.
  const { prob: total, boost, required, statsAt } = await reachProbabilities(graph, provider, { threshold, signal, sharp: opts.sharp, deeper: DEEP });

  // `b`: how much deeper this line is prepared (after a move marked "prepare deeper"; see coverage DEEPER).
  const explore = async (key: string, path: MemoryStep[], linePr: number, b: number): Promise<MemoryTarget | undefined> => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const p = Math.max(linePr, total.get(key) ?? 0);
    const bk = Math.max(b, boost.get(key) ?? 1);
    if (p * bk < threshold || visited.has(key) || skip.has(key)) return undefined;
    visited.add(key);
    const pos = posFromFen(key);
    if (!pos || pos.isEnd()) return undefined;

    if (turnOfKey(key) === color) {
      const mine = graph.childrenOf(key).filter((m) => m.mine);
      if (!mine.length) return { path, prob: p };
      const shares = myShares(mine);
      for (const [i, m] of mine.entries()) {
        const r = await explore(m.toKey, [...path, { san: m.san, uci: m.uci, fromKey: key, key: m.toKey }], p * shares[i], m.deeper ? DEEP : bk);
        if (r) return r;
      }
      return undefined;
    }

    const stats = await provider(key);
    if (!stats || stats.total <= 0) return undefined;
    const replies = [...stats.moves].sort((a, b) => moveGames(b) - moveGames(a));
    for (const ms of replies) {
      const q = (p * moveGames(ms)) / stats.total;
      const bc = graph.edge(key, ms.san)?.deeper ? DEEP : bk;
      // In your lines the coverage pass has already settled which replies need an answer (sharp ones too).
      if (statsAt.has(key) ? !required.has(`${key}|${ms.san}`) : q * bc < threshold) continue;
      const next = playUci(pos, ms.uci);
      if (!next) continue;
      const r = await explore(next.key, [...path, { san: next.san, uci: next.uci, fromKey: key, key: next.key }], q, bc);
      if (r) return r;
    }
    return undefined;
  };

  return explore(opts.startKey, opts.startPath, opts.startProb, 1);
}
