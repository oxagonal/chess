import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyseOnce } from '../services/engine';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

/* A stand-in for Stockfish's worker: the first one never loads (a bad connection), the next one answers. */
class Flaky {
  static made = 0;
  static ended = 0;
  onmessage?: (e: { data: string }) => void;
  onerror?: (e: { message: string }) => void;
  private broken = Flaky.made++ === 0;
  terminate() {
    Flaky.ended++;
  }
  postMessage(m: string) {
    const say = (data: string) => setTimeout(() => this.onmessage?.({ data }));
    if (this.broken) return void (m === 'uci' && setTimeout(() => this.onerror?.({ message: 'no network' })));
    if (m === 'uci') say('uciok');
    if (m === 'isready') say('readyok');
    if (m.startsWith('go')) {
      say('info depth 12 seldepth 14 multipv 1 score cp 31 nodes 9 pv e2e4 e7e5');
      say('bestmove e2e4');
    }
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('a Stockfish that failed to load', () => {
  it('is started again for the next question, instead of staying dead until the page is reloaded', async () => {
    vi.stubGlobal('Worker', Flaky);
    const first = await analyseOnce(FEN, 12, 1).catch(() => []);
    expect(first).toEqual([]);
    expect(Flaky.ended).toBe(1);
    const lines = await analyseOnce(FEN, 12, 1);
    expect(Flaky.made).toBe(2);
    expect(lines[0]?.moves[0]).toBe('e2e4');
  });
});
