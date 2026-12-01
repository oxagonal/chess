import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

// Stockfish as it saw 7.b3 and 7.Qd1 in one search (depth 20); the cloud doesn't know the moves.
const searched: string[][] = [];
vi.mock('../services/engine', async (orig) => ({
  ...(await orig<typeof import('../services/engine')>()),
  cloudLines: async () => [{ eval: { cp: -35, depth: 24, source: 'cloud' }, moves: ['f3d1', 'b8c6'] }],
  analyseOnce: async (_key: string, _depth: number, _pv: number, moves?: string[]) => {
    searched.push(moves ?? []);
    const evals: Record<string, number> = { b2b3: -127, f3d1: -48, h2h3: -60 };
    return (moves ?? []).map((m) => ({ eval: { cp: evals[m], depth: 20, source: 'local' }, moves: [m] }));
  },
}));

const BEFORE = 'rnbqkb1r/1p4pp/p3pn2/2pp1p2/3P1B2/2NBPQ2/PPP2PPP/R3K1NR w KQkq -';

describe('a better move than your mistake', () => {
  it("is judged next to Stockfish's pick in one search, and must be no worse than an inaccuracy", async () => {
    const { judgeAgainstBest } = await import('../services/tactics');
    const { BETTER_MOVE_OK_LOSS } = await import('../lib/tacticCards');
    // 7.b3 walks into …c4: −1.27 against −0.48. It used to pass (a shallower look, and 10 points allowed).
    const b3 = await judgeAgainstBest(BEFORE, 'b2b3', { cp: -35 }, 'white', 'f3d1', BETTER_MOVE_OK_LOSS);
    expect(b3).toMatchObject({ ok: false, mine: { cp: -127 }, ref: { cp: -48 } });
    expect(searched.at(-1)).toEqual(['b2b3', 'f3d1']);
    // A quiet move a little worse still counts.
    expect((await judgeAgainstBest(BEFORE, 'h2h3', { cp: -35 }, 'white', 'f3d1', BETTER_MOVE_OK_LOSS)).ok).toBe(true);
    // Stockfish's own pick always does, without a search.
    const n = searched.length;
    expect((await judgeAgainstBest(BEFORE, 'f3d1', { cp: -35 }, 'white', 'f3d1', BETTER_MOVE_OK_LOSS)).ok).toBe(true);
    expect(searched.length).toBe(n);
  });
});
