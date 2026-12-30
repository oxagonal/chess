import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { fenOf, playUci, posFromFen } from '../lib/chess';
import { kingToPawns, materialLost, type TbAnswer } from '../lib/endgame';
import { playedReplies, sameKey, testsYou } from '../lib/endgameLines';
import { SAAVEDRA } from './fixtures/saavedraTb';

const answers = new Map<string, TbAnswer>();
const boardKey = (fen: string) => fen.split(' ').slice(0, 2).join(' ');
const answer = (fen: string): TbAnswer | undefined => {
  const a = SAAVEDRA[boardKey(fen)];
  return a ? ({ category: a[0], moves: a[1].map(([uci, san, category, dtz, dtm]) => ({ uci, san, category, dtz, dtm })) } as unknown as TbAnswer) : answers.get(boardKey(fen));
};
vi.mock('../services/tablebase', () => ({
  probe: async (fen: string) => {
    const a = answer(fen);
    if (!a) throw new Error(`not asked before: ${fen}`);
    return a;
  },
}));
vi.mock('../services/engine', () => ({ defenseLines: async () => [] }));
const { chooseReply } = await import('../services/endgames');
const { linesPlayed } = await import('../services/endgameTries');
const { db } = await import('../db/db');

const pos = (fen: string) => posFromFen(fen)!;
const START = '8/8/1KP5/3r4/8/8/8/k7 w - - 0 1';
const play = (moves: string, fen = START) => moves.split(' ').reduce((p, uci) => playUci(p, uci)!.pos, pos(fen));
/** A made-up answer: each move with how it leaves the side that plays it. */
const says = (category: string, moves: Record<string, 'win' | 'draw' | 'loss'>): TbAnswer =>
  ({ category, moves: Object.entries(moves).map(([uci, o]) => ({ uci, san: uci, category: o === 'win' ? 'loss' : o === 'loss' ? 'win' : 'draw', dtz: null, dtm: null })) }) as unknown as TbAnswer;

describe('lines of a drill you have played', () => {
  it('knows a position again mirrored, moved along the files and with the colors swapped', () => {
    const key = sameKey(pos('8/8/8/8/1k6/8/1p6/4K2R w - - 0 1'), 'white');
    expect(sameKey(pos('8/8/8/8/6k1/8/6p1/R2K4 w - - 0 1'), 'white')).toBe(key);
    expect(sameKey(pos('8/8/8/8/k7/8/p7/3K2R1 w - - 0 1'), 'white')).toBe(key);
    expect(sameKey(pos('4k2r/1P6/8/1K6/8/8/8/8 b - - 0 1'), 'black')).toBe(key);
    expect(sameKey(pos('8/8/8/8/2k5/8/1p6/4K2R w - - 0 1'), 'white')).not.toBe(key);
    expect(sameKey(pos('8/8/8/8/1k6/8/1p6/4K2R b - - 0 1'), 'white')).not.toBe(key);
  });

  it('counts the tries each of their replies came up in, once a try', () => {
    const tries = [
      { fen: START, you: 'white' as const, moves: ['c6c7', 'd5d6', 'b6b5', 'd6d5'] },
      { fen: START, you: 'white' as const, moves: ['c6c7', 'd5d6', 'b6b5', 'd6d1'] },
      { fen: START, you: 'white' as const, moves: ['c6c7', 'nonsense'] },
    ];
    const times = playedReplies(tries);
    expect(times.get(sameKey(play('c6c7 d5d6'), 'white'))).toBe(2);
    expect(times.get(sameKey(play('c6c7 d5d6 b6b5 d6d5'), 'white'))).toBe(1);
    // (Only positions they moved to.)
    expect(times.get(sameKey(play('c6c7'), 'white'))).toBeUndefined();
  });

  it('reads them from the kept tries, the ones that went wrong too, and the ones started again', async () => {
    const one = { you: 'white', goal: 'win', at: 1, clean: false, title: '', slips: [] };
    await db.endgameTries.bulkPut([
      { ...one, id: 'a', drillId: 'saavedra', fen: START, moves: ['c6c7', 'd5d6', 'b6c5'] },
      { ...one, id: 'b', drillId: 'other', fen: START, moves: ['c6c7', 'd5d6'] },
    ] as never[]);
    const key = sameKey(play('c6c7 d5d6'), 'white');
    expect((await linesPlayed('saavedra')).get(key)).toBe(1);
    expect((await linesPlayed('saavedra', [{ fen: START, you: 'white', moves: ['c6c7', 'd5d6'] }])).get(key)).toBe(2);
  });
});

describe('another line, as long as it tests you', () => {
  const line = 'c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2';
  const soFar = (...tries: string[]) => ({ ends: () => false, played: playedReplies(tries.map((t) => ({ fen: START, you: 'white' as const, moves: t.split(' ') }))) });

  it('Saavedra: the stalemate trick comes every time, since nothing else there tests you', async () => {
    expect((await chooseReply(play(line), 'win', soFar(`${line} d3d4 c7c8r`, `${line} d3d4 c7c8q`)))?.move.san).toBe('Rd4');
  });

  it('a pawn left to be taken and a fork both count as lost, unless taking it lets the goal slip', () => {
    // The king walks off and the pawn falls (1...Kc5 2.Kc2, then the pawn), or stays by it.
    const before = pos('8/8/8/8/1k6/8/1p1K4/7R b - - 0 1');
    const lost = (uci: string, after?: TbAnswer) => materialLost(before, uci, playUci(before, uci)!.pos, after, 'win');
    expect(lost('b4c5')).toBe(1);
    expect(lost('b4b3', says('win', { h1b1: 'win' }))).toBe(0);
    // A knight fork next move: king and rook.
    const fork = pos('8/8/8/4k3/7r/8/8/K3N3 b - - 0 1');
    expect(materialLost(fork, 'h4e4', playUci(fork, 'h4e4')!.pos, undefined, 'win')).toBe(0);
    expect(materialLost(fork, 'h4h2', playUci(fork, 'h4h2')!.pos, undefined, 'win')).toBe(5);
    expect(materialLost(fork, 'h4h2', playUci(fork, 'h4h2')!.pos, says('win', { a1a2: 'win', e1f3: 'draw' }), 'win')).toBe(0);
  });

  it('tests you: a choice of moves, few of them right, and more to it than taking something', () => {
    const next = pos('8/8/8/8/8/1k6/1p1K4/7R w - - 0 1');
    expect(testsYou(next, says('win', { d2d3: 'win', h1b1: 'win', h1h3: 'draw', d2e2: 'draw', d2e3: 'draw' }), 'win')).toBe(true);
    expect(testsYou(next, says('win', { d2d3: 'win', h1b1: 'win', h1h3: 'win', d2e2: 'draw', d2e3: 'draw' }), 'win')).toBe(false);
    expect(testsYou(next, says('win', { d2d3: 'win', h1b1: 'draw' }), 'win')).toBe(false);
  });

  it('the king has business with your pawns, or with none of those its own', () => {
    expect(kingToPawns(pos('8/5k2/8/8/p1K5/8/7P/8 b - - 0 1'), 'black')).toBe(5);
    expect(kingToPawns(pos('8/5k2/8/8/p1K5/8/8/8 b - - 0 1'), 'black')).toBe(5);
    expect(kingToPawns(pos('8/5k2/8/8/2K5/8/8/8 b - - 0 1'), 'black')).toBe(0);
  });

  it('goes to a line you haven’t had, but not one that drops the pawn or goes back to a position on the board', async () => {
    // Their king and pawn against yours, a draw with best play: five ways to go on.
    const now = pos('8/8/8/4k3/8/3P4/4K3/8 w - - 0 1');
    const of = (uci: string) => playUci(now, uci)!.pos;
    const set = (p: ReturnType<typeof of>, a: TbAnswer) => answers.set(boardKey(fenOf(p)), a);
    set(now, says('draw', { e2d2: 'draw', e2f3: 'draw', e2e3: 'draw', d3d4: 'draw', e2e1: 'draw' }));
    const hard = (...keep: string[]) => says('draw', Object.fromEntries(['e5d5', 'e5d4', 'e5f5', 'e5e6', 'e5d6', 'e5f6'].map((u) => [u, keep.includes(u) ? 'draw' : 'loss'])));
    set(of('e2d2'), hard('e5d5'));
    set(of('e2f3'), hard('e5f5'));
    set(of('e2e3'), hard('e5e6'));
    set(of('d3d4'), hard('e5d4', 'e5d5'));
    set(of('e2e1'), hard('e5d4', 'e5d5', 'e5f5', 'e5e6'));
    const go = async (played: string[], back: string[] = []) => {
      const boards = back.map((u) => boardKey(fenOf(of(u))));
      const tries = played.map((u) => ({ fen: fenOf(now), you: 'black' as const, moves: [u] }));
      return (await chooseReply(now, 'draw', { ends: () => false, again: (p) => boards.includes(boardKey(fenOf(p))), played: playedReplies(tries) }))?.move.uci;
    };
    // (The king nearest its pawn first.)
    expect(await go([])).toBe('e2d2');
    expect(await go(['e2d2'])).toBe('e2e3');
    expect(await go(['e2d2', 'e2e3'])).toBe('e2f3');
    // The easy one (four of six moves hold) and the pawn given away never come, however often the rest was played.
    expect(await go(['e2d2', 'e2e3', 'e2f3'])).toBe('e2d2');
    // One that goes back to a position they've had isn't another line.
    expect(await go(['e2d2'], ['e2e3'])).toBe('e2f3');
    expect(await go([], ['e2d2'])).toBe('e2e3');
  });
});
