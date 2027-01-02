import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { playUci } from '../lib/chess';
import type { TbAnswer, TbMove } from '../lib/endgame';
import type { StoredGame } from '../lib/types';

// Every position counts as one the tablebase knows, and the tablebase is scripted.
vi.mock('../lib/endgame', async (orig) => ({ ...(await orig<typeof import('../lib/endgame')>()), TB_PIECES: 32 }));
const answers = new Map<string, TbAnswer>();
let asked = 0;
/** A slow tablebase: each answer takes this long (ms). */
let delay = 0;
vi.mock('../services/tablebase', () => ({
  probe: async (fen: string) => {
    asked++;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    return (answers.get(fen) ?? answers.get(fen.split(' ').slice(0, 2).join(' ')))!;
  },
}));

const mv = (uci: string, san: string, category: TbMove['category']): TbMove => ({ uci, san, category, dtz: null, dtm: null, checkmate: false, stalemate: false });
const tb = (category: TbMove['category'], moves: TbMove[]): TbAnswer => ({ category, dtz: 0, dtm: 0, checkmate: false, stalemate: false, insufficient_material: false, moves });
const game = (score: number): StoredGame =>
  ({ id: 'g1', source: 'lichess', account: 'me', url: '', white: 'me', black: 'X', userColor: 'white', result: '*', userScore: score, timeClass: 'blitz', rated: true, playedAt: 1, sans: ['e4', 'e5', 'Nf3', 'Nc6'] }) as StoredGame;

describe('endgames from your games', () => {
  answers.set('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w', tb('win', [mv('e2e4', 'e4', 'loss')]));
  answers.set('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w', tb('win', [mv('d2d4', 'd4', 'loss'), mv('g1f3', 'Nf3', 'draw')]));

  it('finds the first of your moves that let the result slip, with what kept it', async () => {
    const { findSlip } = await import('../services/endgames');
    expect(await findSlip(game(0.5))).toMatchObject({ ply: 2, goal: 'win', played: 'Nf3', best: ['d4'] });
    // You won anyway: nothing to practice.
    expect(await findSlip(game(1))).toBeUndefined();
  });

  it('finds it in a long endgame with a few questions, not one per move', async () => {
    const { findSlip } = await import('../services/endgames');
    // Twenty moves of yours (knights out and back); the win slips to a draw at your 13th and stays one.
    const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
    let pos = Chess.default();
    const sans: string[] = [];
    for (let i = 0; i < 40; i++) {
      const uci = shuffle[i % 4];
      if (pos.turn === 'white') {
        const n = i / 2;
        answers.set(makeFen(pos.toSetup()), tb(n <= 12 ? 'win' : 'draw', [mv(uci, '?', n < 12 ? 'loss' : 'draw')]));
      }
      const r = playUci(pos, uci)!;
      sans.push(r.san);
      pos = r.pos;
    }
    asked = 0;
    expect(await findSlip({ ...game(0.5), id: 'g2', sans })).toMatchObject({ ply: 24, goal: 'win' });
    expect(asked).toBeLessThanOrEqual(8);
  });

  it('leaves a game whose last move still kept it (lost on time)', async () => {
    const { findSlip } = await import('../services/endgames');
    answers.set('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w', tb('win', [mv('d2d4', 'd4', 'loss'), mv('g1f3', 'Nf3', 'loss')]));
    expect(await findSlip(game(0))).toBeUndefined();
    answers.set('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w', tb('win', [mv('d2d4', 'd4', 'loss'), mv('g1f3', 'Nf3', 'draw')]));
  });

  it('a game you resigned (or agreed drawn) where the tablebase says you could hold it: from its last position', async () => {
    const { findSlip } = await import('../services/endgames');
    // Your moves kept the win; then you resigned on your move after 2…Nc6 (and the last position is still a win).
    answers.set('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w', tb('win', [mv('d2d4', 'd4', 'loss'), mv('g1f3', 'Nf3', 'loss')]));
    answers.set('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w', tb('win', [mv('f1b5', 'Bb5', 'loss'), mv('d2d3', 'd3', 'draw')]));
    expect(await findSlip({ ...game(0), termination: 'resigned' })).toMatchObject({ ply: 4, goal: 'win', kind: 'resigned', played: 'resigned', best: ['Bb5'] });
    expect(await findSlip({ ...game(0.5), termination: 'agreed' })).toMatchObject({ kind: 'agreed', goal: 'win' });
    // Lost on time: the result came off the board, nothing to practice.
    expect(await findSlip({ ...game(0), termination: 'outoftime' })).toBeUndefined();
    answers.set('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w', tb('win', [mv('d2d4', 'd4', 'loss'), mv('g1f3', 'Nf3', 'draw')]));
  });
});

describe('the check of your games', () => {
  it('reads only the games not checked yet and marks each one checked', async () => {
    const { scanGames } = await import('../services/endgames');
    const { gameDrillId, newProgress, scanId } = await import('../lib/endgame');
    const { db } = await import('../db/db');
    const now = Date.now();
    const day = 86_400_000;
    await db.games.bulkPut([
      { ...game(0.5), id: 'older', playedAt: now - 2 * day },
      { ...game(0.5), id: 'newer', playedAt: now - day },
      { ...game(1), id: 'won', playedAt: now },
      { ...game(0.5), id: 'checked', playedAt: now },
    ]);
    await db.endgames.put(newProgress(scanId('checked'), 'game'));
    const read = vi.spyOn(db.games, 'bulkGet');
    await scanGames();
    // (The checked one is read once more, for endgames with more than 7 pieces: it has no computer review, so no tablebase questions.)
    expect([...(read.mock.calls[0][0] as string[])].sort()).toEqual(['checked', 'newer', 'older', 'won']);
    // A slip in each drawn game (Nf3 let the win go); nothing to practice in the one you won.
    expect(await db.endgames.get(gameDrillId('newer'))).toMatchObject({ goal: 'win', game: { played: 'Nf3', best: ['d4'] } });
    expect(await db.endgames.get(gameDrillId('older'))).toBeDefined();
    expect(await db.endgames.get(scanId('won'))).toBeDefined();
    expect(await db.endgames.get(gameDrillId('checked'))).toBeUndefined();
    // Read again, nothing: each game is read once.
    read.mockClear();
    await scanGames();
    expect(read.mock.calls.flatMap((c) => c[0] as string[])).toEqual([]);
    read.mockRestore();
  });

  it('remembers a check cut off while it read your games, and clears it once one finishes', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    const { scanCutShort, scanGames } = await import('../services/endgames');
    expect(scanCutShort()).toBe(false);
    store.set('endgames.reading', '1');
    expect(scanCutShort()).toBe(true);
    await scanGames();
    expect(scanCutShort()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('reads a game that never gets to the tablebase once', async () => {
    const { scanGames } = await import('../services/endgames');
    const { db } = await import('../db/db');
    await db.games.put({ ...game(0.5), id: 'short', sans: [], playedAt: Date.now() });
    const read = vi.spyOn(db.games, 'bulkGet');
    await scanGames();
    expect(read.mock.calls.flatMap((c) => c[0] as string[])).toEqual(['short']);
    read.mockClear();
    await scanGames();
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });
});

describe('the other side in a drill', () => {
  it('plays, of its equal best moves, the one that leaves you the fewest that keep it', async () => {
    const { chooseReply } = await import('../services/endgames');
    // Take the opposition: you (Black) just played Ke7; White looks for the move that's hardest to answer.
    const pos = Chess.fromSetup(parseFen('8/4k3/8/4K3/4P3/8/8/8 w - - 1 2').unwrap()).unwrap();
    const key = (p: Chess) => makeFen(p.toSetup()).split(' ').slice(0, 2).join(' ');
    const after = (uci: string) => key(playUci(pos, uci)!.pos);
    answers.set(key(pos), tb('draw', [mv('e5d5', 'Kd5', 'draw'), mv('e5f5', 'Kf5', 'draw'), mv('e5d4', 'Kd4', 'draw')]));
    answers.set(after('e5d5'), tb('draw', [mv('e7d7', 'Kd7', 'draw'), mv('e7e8', 'Ke8', 'draw'), mv('e7f8', 'Kf8', 'draw'), mv('e7d8', 'Kd8', 'win')]));
    answers.set(after('e5f5'), tb('draw', [mv('e7f7', 'Kf7', 'draw'), mv('e7d6', 'Kd6', 'win')]));
    answers.set(after('e5d4'), tb('draw', [mv('e7d6', 'Kd6', 'draw'), mv('e7e6', 'Ke6', 'draw'), mv('e7f7', 'Kf7', 'win')]));
    const r = await chooseReply(pos, 'draw', { ends: () => false });
    expect(r?.move.san).toBe('Kf5');
    // With the answer for the position it leaves you.
    expect(r?.after?.moves.map((m) => m.san)).toEqual(['Kf7', 'Kd6']);
    // A move that would end the drill (here: Kf5) only if nothing else is as good.
    expect((await chooseReply(pos, 'draw', { ends: (p) => key(p) === after('e5f5') }))?.move.san).toBe('Kd4');

    // A slow tablebase: weighing stops after a moment, and the best weighed so far is played (the
    // drill looked frozen for 16 seconds weighing six replies one by one).
    const { WEIGH_MS } = await import('../services/endgames');
    delay = 500;
    try {
      const t0 = Date.now();
      const slow = await chooseReply(pos, 'draw', { ends: () => false });
      expect(Date.now() - t0).toBeLessThan(WEIGH_MS + 400);
      expect(slow?.move.san).toBe('Kd5');
      expect(slow?.after).toBeDefined();
    } finally {
      delay = 0;
    }
  });
});
