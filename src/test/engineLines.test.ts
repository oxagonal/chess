import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LineSet } from '../lib/engineLines';
import { analyseInBackground } from '../services/engine';

/** What's shown after each line heard: only when it says so. */
const heard = (said: [number, string | undefined][]) => {
  const set = new LineSet<string>();
  return said.flatMap(([slot, line]) => (set.hear(slot, line) ? [set.lines.join(' ')] : []));
};

describe('a set of lines', () => {
  it('grows line by line the first time, then changes only when all of it has been said again', () => {
    expect(heard([[1, 'a'], [2, 'b'], [3, 'c'], [1, 'b'], [2, 'a'], [3, 'c']])).toEqual(['a', 'a b', 'a b c', 'b a c']);
  });
  it('never has a move on its new row and its old one', () => {
    const shown = heard([[1, 'x'], [2, 'h6'], [3, 'Kb8'], [1, 'h6'], [2, 'x'], [3, 'Kb8'], [1, 'Kb8'], [2, 'h6'], [3, 'x']]);
    for (const s of shown) expect(new Set(s.split(' ')).size).toBe(s.split(' ').length);
  });
  it('passes over a set with only a bound for one of its lines', () => {
    expect(heard([[1, 'a'], [2, 'b'], [1, undefined], [2, 'a'], [1, 'b'], [2, 'a']])).toEqual(['a', 'a b', 'b a']);
  });
});

/* A stand-in for Stockfish's worker: two moves that change places at the next depth, and a last set cut short by its limit. */
class Swapping {
  onmessage?: (e: { data: string }) => void;
  terminate() {}
  postMessage(m: string) {
    const say = (...lines: string[]) => lines.forEach((data) => setTimeout(() => this.onmessage?.({ data })));
    if (m === 'uci') say('uciok');
    if (m === 'isready') say('readyok');
    if (m.startsWith('go'))
      say(
        'info depth 11 multipv 1 score cp 30 nodes 9 pv e2e4 e7e5',
        'info depth 11 multipv 2 score cp 28 nodes 9 pv d2d4 d7d5',
        'info depth 12 multipv 1 score cp 33 nodes 9 pv d2d4 g8f6',
        'info depth 12 multipv 2 score cp 29 nodes 9 pv e2e4 c7c5',
        'info depth 13 multipv 1 score cp 21 upperbound nodes 9 pv d2d4 g8f6',
        'info depth 13 multipv 2 score cp 29 nodes 9 pv d2d4 c7c5',
        'bestmove d2d4',
      );
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('the engine box', () => {
  it('shows every first move once, however the lines change places', async () => {
    vi.stubGlobal('Worker', Swapping);
    const shown: string[] = [];
    const last = await analyseInBackground('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', 14, 2, undefined, (lines) => shown.push(lines.map((l) => l.moves[0]).join(' ')));
    expect(shown).toEqual(['e2e4', 'e2e4 d2d4', 'd2d4 e2e4']);
    expect(last.map((l) => l.moves[0])).toEqual(['d2d4', 'e2e4']);
  });
});
