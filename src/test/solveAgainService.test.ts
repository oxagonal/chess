import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stockfish stood in for: the cloud knows nothing; a search after a move answers with a made-up line, unless told
// not to (offline).
const engine = { answers: true, searched: [] as string[] };
vi.mock('../services/engine', async (orig) => ({
  ...(await orig<typeof import('../services/engine')>()),
  cloudLines: async () => undefined,
  searchAhead: async () => [],
  analyseOnce: async (key: string, _depth: number, _pv: number, moves?: string[]) => {
    engine.searched.push(key);
    if (!engine.answers) return [];
    // (Your move first, then the engine's pick: from White's side, +3.0 for 3...Nf6 and −0.2 for 3...exd4.)
    if (moves?.length) return moves.map((m, i) => ({ eval: { cp: i ? -20 : 300, depth: 20, source: 'local' }, moves: [m, 'f3e5', 'c6e5'] }));
    return [{ eval: { cp: 300, depth: 18, source: 'local' }, moves: ['f3e5', 'c6e5', 'd4e5'] }];
  },
  analyseInBackground: async () => [],
}));

const { db } = await import('../db/db');
const { judgeAgainstBest, punishingLine, reformCards } = await import('../services/tactics');
type TacticCard = import('../lib/tacticCards').TacticCard;

beforeEach(async () => {
  await db.tacticCards.clear();
  engine.answers = true;
  engine.searched = [];
});

// After 1.e4 e5 2.Nf3 Nc6 3.d4, Black to move (made-up game).
const KEY = 'r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq -';

const oldCard = (modifiedAt: number): TacticCard =>
  ({
    id: 'g:lichess:abc:5',
    source: 'game',
    puzzle: { game: { id: 'lichess:abc', pgn: 'e4 e5 Qh5 Nc6 Bc4 Nf6' }, puzzle: { id: 'g:lichess:abc:5', rating: 0, plays: 0, solution: ['h5f7'], themes: ['your game'], initialPly: 5 } },
    game: { id: 'lichess:abc', played: 'Nf6', you: 'black', opponent: 'Opp', playedAt: 5, kind: 'punish', betterMove: 'g7g6', theyPlayed: 'Qxf7#' },
    step: 2,
    streak: 1,
    due: 1_000,
    createdAt: 10,
    reason: 'calc',
    modifiedAt,
  }) as TacticCard;

describe('older punishment cards, moved over', () => {
  it('are put the new way with their progress, stamped a millisecond after the copy they came from', async () => {
    // (Written without the change stamp, as a copy synced from another device arrives.)
    await db.transaction('rw', db.tacticCards, async (tx) => {
      (await import('../db/changes')).markQuiet(tx);
      await db.tacticCards.put(oldCard(5_000));
    });
    const [c] = await reformCards(['g:lichess:abc:5']);
    const stored = (await db.tacticCards.get('g:lichess:abc:5'))!;
    expect(stored).toEqual(c);
    expect([stored.game!.kind, stored.puzzle.puzzle.initialPly, stored.puzzle.puzzle.solution, stored.game!.punishLine]).toEqual(['best', 4, ['g7g6'], ['h5f7']]);
    // Newer than the old copy (it takes its place on every device), older than anything done to the card since.
    expect([stored.modifiedAt, stored.step, stored.streak, stored.due, stored.createdAt, stored.reason]).toEqual([5_001, 2, 1, 1_000, 10, 'calc']);
    // Again: nothing to do.
    await reformCards(['g:lichess:abc:5']);
    expect((await db.tacticCards.get('g:lichess:abc:5'))!.modifiedAt).toBe(5_001);
  });
});

describe('a move judged on a game card', () => {
  it("comes with its line (Stockfish's, from your move on), so a miss can play their reply", async () => {
    const v = await judgeAgainstBest(KEY, 'g8f6', { cp: 20 }, 'black', 'e5d4', 5);
    expect(v).toMatchObject({ ok: false, mine: { cp: 300 }, ref: { cp: -20 }, line: ['g8f6', 'f3e5', 'c6e5'] });
  });
  it("throws when Stockfish didn't answer: not the same as a move that doesn't hold", async () => {
    engine.answers = false;
    await expect(judgeAgainstBest(KEY, 'g8f6', { cp: 20 }, 'black', 'e5d4', 5)).rejects.toThrow();
    // (A move further on in your line, with only the solution's move to compare it with.)
    await expect(judgeAgainstBest(KEY, 'g8f6', undefined, 'black', 'e5d4')).rejects.toThrow();
  });
});

describe('their line after a move that does not hold', () => {
  it('the one kept with the card when it is long enough, else Stockfish after the move, else what is known', async () => {
    expect(await punishingLine(KEY, 'g8f6', ['f3e5', 'c6e5', 'd4e5'])).toEqual(['f3e5', 'c6e5', 'd4e5']);
    expect(engine.searched).toEqual([]);
    // Only their first move known: Stockfish is asked for more.
    expect(await punishingLine(KEY, 'g8f6', ['f3e5'])).toEqual(['f3e5', 'c6e5', 'd4e5']);
    // Offline: what's known, or nothing.
    engine.answers = false;
    expect(await punishingLine(KEY, 'g8f6', ['f3e5'])).toEqual(['f3e5']);
    expect(await punishingLine(KEY, 'g8f6')).toEqual([]);
  });
});
