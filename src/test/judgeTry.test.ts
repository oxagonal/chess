import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { playUci, posFromFen } from '../lib/chess';
import type { EndgameTry } from '../lib/endgameTries';

// Stockfish, as far as these need it: what it says of a position, by its board (0.00 elsewhere), and what it was asked.
const said: Record<string, { cp: number; best: string }> = {};
const asked: string[] = [];
vi.mock('../services/engine', async (orig) => ({
  ...(await orig<typeof import('../services/engine')>()),
  evaluatePosition: async (fen: string) => {
    asked.push(fen.split(' ')[0]);
    const s = said[fen.split(' ')[0]] ?? { cp: 0, best: 'a1a1' };
    return { eval: { cp: s.cp, depth: 20, source: 'local' }, best: s.best };
  },
}));
const { db } = await import('../db/db');
const { judgeMove, judgeTry, knowTry, saveTry, verdictOn, wantsJudging } = await import('../services/endgameTries');

// A rook ending with 8 pieces, White to move.
const KEY = '8/5pk1/6p1/3P4/r7/4K2P/R6P/8 w - -';
const MOVES = ['a2a4', 'g7f6', 'a4a7', 'g6g5'];
const at = (n: number) => MOVES.slice(0, n).reduce((p, u) => playUci(p, u)!.pos as Chess, posFromFen(KEY)! as Chess);
const base: Omit<EndgameTry, 'id'> = { drillId: 'p:test', title: 'Test', fen: `${KEY} 0 40`, you: 'white', goal: 'win', moves: MOVES, at: 1, result: 'slipped' };

beforeEach(async () => {
  await db.endgameTries.clear();
  asked.length = 0;
});

describe('judging a try', () => {
  it('both sides’ moves, each position asked once, the same verdicts for the board and the try', async () => {
    const b = (n: number) => makeFen(at(n).toSetup()).split(' ')[0];
    said[b(0)] = { cp: 300, best: 'a2a4' };
    said[b(1)] = { cp: 300, best: 'f7f5' };
    said[b(2)] = { cp: 900, best: 'a4a6' };
    said[b(3)] = { cp: 0, best: 'f6e5' };
    said[b(4)] = { cp: 0, best: 'a7a8' };
    // The board asks about a move first: the try takes the same answer.
    const live = await judgeMove(at(2), 'a4a7');
    expect(live).toMatchObject({ judgement: 'blunder', best: 'a4a6', bestEval: { cp: 900 }, playedEval: { cp: 0 } });
    const id = await saveTry(base);
    await judgeTry(id);
    const t = (await db.endgameTries.get(id))!;
    expect(Object.fromEntries(Object.entries(t.marks!).map(([k, m]) => [k, m.judgement]))).toEqual({ 0: undefined, 2: 'blunder' });
    expect(Object.keys(t.theirs!)).toEqual(['1']);
    expect(t.theirs!['1'].judgement).toBe('blunder');
    expect(new Set(asked).size).toBe(asked.length);
    expect(wantsJudging(t)).toBe(false);
  });

  it('judges one from before again, unless you wrote about it; a drill’s and a lesson’s stand', () => {
    const t = { ...base, id: 'x', marks: { 0: { loss: 0 } } } as EndgameTry;
    expect(wantsJudging(t)).toBe(true);
    expect(wantsJudging({ ...t, thinking: { '0': { note: 'a' } } })).toBe(false);
    expect(wantsJudging({ ...t, slips: [] })).toBe(false);
    expect(wantsJudging({ ...t, drillId: 'v:lesson:1:w' })).toBe(false);
    expect(wantsJudging({ ...t, marks: undefined, thinking: {} })).toBe(true);
  });

  it('a drill against the tablebase: what it kept needs no asking, and the move you took back keeps its mark', () => {
    const start = at(0);
    knowTry({ ...base, id: 'y', moves: ['a2b2', 'a4a3'], marks: {}, slips: [{ at: 0, uci: 'a2c2', mark: { judgement: 'mistake', loss: 50, had: 'win', left: 'draw' } }] });
    expect(verdictOn(start, 'a2b2')).toEqual({ loss: 0 });
    expect(verdictOn(playUci(start, 'a2b2')!.pos as Chess, 'a4a3')).toEqual({ loss: 0 });
    expect(verdictOn(start, 'a2c2')?.judgement).toBe('mistake');
    expect(asked).toEqual([]);
  });
});
