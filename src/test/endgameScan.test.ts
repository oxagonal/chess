import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { TbAnswer, TbMove } from '../lib/endgame';
import type { StoredGame } from '../lib/types';

// Every position counts as one the tablebase knows, and the tablebase is scripted.
vi.mock('../lib/endgame', async (orig) => ({ ...(await orig<typeof import('../lib/endgame')>()), TB_PIECES: 32 }));
const answers = new Map<string, TbAnswer>();
vi.mock('../services/tablebase', () => ({ probe: async (fen: string) => answers.get(fen.split(' ').slice(0, 2).join(' '))! }));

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
    // You won anyway: nothing to practise.
    expect(await findSlip(game(1))).toBeUndefined();
  });
});
