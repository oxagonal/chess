import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { fenOf, playUci, posFromFen } from '../lib/chess';
import { finished, materialLost, pickReply, queeningTrapped, type TbAnswer, type TbMove } from '../lib/endgame';
import { SAAVEDRA } from './fixtures/saavedraTb';

const answer = (fen: string): TbAnswer | undefined => {
  const a = SAAVEDRA[fen.split(' ').slice(0, 2).join(' ')];
  return a && ({ category: a[0], moves: a[1].map(([uci, san, category, dtz, dtm]) => ({ uci, san, category, dtz, dtm })) } as unknown as TbAnswer);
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

const after = (moves: string) => moves.split(' ').reduce((pos, uci) => playUci(pos, uci)!.pos, posFromFen('8/8/1KP5/3r4/8/8/8/k7 w - - 0 1')!);
const reply = async (moves: string) => (await chooseReply(after(moves), 'win', { ends: () => false }))?.move.san;

describe('the defender in a lost endgame', () => {
  it('goes on with the checks instead of letting the pawn queen, though rook against queen takes longer to mate', async () => {
    expect(await reply('c6c7 d5d6 b6b5 d6d5 b5b4')).toBe('Rd4+');
  });

  it('comes to the stalemate trick: Saavedra’s 5...Rd4', async () => {
    expect(await reply('c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2')).toBe('Rd4');
  });

  it('sees the trap on the device: a check every answer to which loses the queen or is stalemate', () => {
    const line = 'c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2';
    expect(queeningTrapped(after(`${line} d3d4`))).toBe(true);
    expect(queeningTrapped(after(`${line} d3f3`))).toBe(false);
  });

  it('a rook left where taking it keeps the win is no trick', () => {
    const pos = after('c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2');
    const lost = (uci: string) => {
      const next = playUci(pos, uci)!.pos;
      return materialLost(pos, uci, next, answer(fenOf(next))!, 'win');
    };
    expect(lost('d3d2')).toBe(5);
    expect(lost('d3d4')).toBe(0);
  });

  it('a rook promotion isn’t the end of the drill: rook against rook still has to be won', () => {
    const line = 'c6c7 d5d6 b6b5 d6d5 b5b4 d5d4 b4b3 d4d3 b3c2 d3d4';
    expect(finished({ pos: after(`${line} c7c8r`), you: 'white', goal: 'win', yourMoves: 6, promoted: 'c7c8r' })).toBeUndefined();
    const taken = after(`${line} c7c8r d4a4 c2b3 a4b4 b3b4`);
    expect(finished({ pos: taken, you: 'white', goal: 'win', yourMoves: 8 })).toMatch(/basic mate/);
  });

  it('of equally testing replies: the least played, then the king nearest the pawns, then the first', () => {
    const m = (uci: string, category = 'loss') => ({ uci, san: uci, category, dtz: 1, dtm: 9 }) as unknown as TbMove;
    const one = { category: 'win', moves: [m('x')] } as unknown as TbAnswer;
    const two = { category: 'win', moves: [m('x'), m('y')] } as unknown as TbAnswer;
    const options = [{ move: m('a'), after: two }, { move: m('b'), after: one }, { move: m('c'), after: one }];
    expect(pickReply(options, 'win')?.uci).toBe('b');
    expect(pickReply([options[0], { ...options[1], times: 1 }, options[2]], 'win')?.uci).toBe('c');
    expect(pickReply([{ ...options[1], far: 3 }, { ...options[2], far: 2 }], 'win')?.uci).toBe('c');
    // (One that tests more comes first, however often it was played.)
    expect(pickReply([options[0], { ...options[1], times: 5 }], 'win')?.uci).toBe('b');
  });
});
