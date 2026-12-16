import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { ENDGAME_DRILLS } from '../data/endgames';
import { attackedPieces, mapSquare, mapText, noNewTargets, plainText, randomPlacement, randomVariant, transformFen, SAME } from '../lib/endgameVariants';
import type { TbAnswer, TbMove } from '../lib/endgame';
import { parseSquare } from 'chessops/util';

/** The tablebase, scripted: every position a win with one winning move out of two, 40 plies from mate. */
const asked: string[] = [];
vi.mock('../services/tablebase', () => ({
  probe: async (fen: string): Promise<TbAnswer> => {
    asked.push(fen);
    const move = (category: TbMove['category']): TbMove => ({ uci: 'a1a2', san: 'x', category, dtz: 1, dtm: 1, checkmate: false, stalemate: false });
    return { category: 'win', dtz: 9, dtm: 40, checkmate: false, stalemate: false, insufficient_material: false, moves: [move('loss'), move('draw')] };
  },
}));

const seeded = (seed: number) => {
  let s = seed;
  return () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
};
const position = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

describe('setting a drill up another way', () => {
  it("never leaves a piece hanging that the textbook position doesn't (a Lucena won by taking a free rook)", async () => {
    const lucena = ENDGAME_DRILLS.find((d) => d.id === 'lucena')!;
    // Rooks slid to c4 and a4: on one rank, nothing between, White to move takes one.
    const hanging = transformFen(lucena.fen, SAME, { c1: 'c4', a2: 'a4' })!;
    expect([attackedPieces(lucena.fen), attackedPieces(hanging)]).toEqual([0, 2]);
    expect(noNewTargets(hanging, lucena.fen)).toBe(false);
    expect(noNewTargets(transformFen(lucena.fen, SAME, { c1: 'c3', a2: 'a4' })!, lucena.fen)).toBe(true);
    // A trade drill's rooks face each other in the textbook position: its setups may too.
    const trade = ENDGAME_DRILLS.find((d) => d.id === 'trade-kp')!;
    expect(noNewTargets(transformFen(trade.fen, { shift: 0, mirror: true, flip: true })!, trade.fen)).toBe(true);
    // And the setups the drills hand out never have one.
    const { variantOf } = await import('../services/endgames');
    for (let i = 0; i < 25; i++) {
      const v = await variantOf(lucena);
      if (v) expect(noNewTargets(v.fen, lucena.fen)).toBe(true);
    }
  });

  it('moves squares and the squares a hint names', () => {
    const sq = (s: string) => parseSquare(s)!;
    expect(mapSquare(sq('c4'), { shift: 0, mirror: true, flip: false })).toBe(sq('f4'));
    expect(mapSquare(sq('c4'), { shift: 2, mirror: false, flip: false })).toBe(sq('e4'));
    expect(mapSquare(sq('c4'), { shift: 0, mirror: false, flip: true })).toBe(sq('c5'));
    expect(mapSquare(sq('g4'), { shift: 2, mirror: false, flip: false })).toBeUndefined();
    expect(mapText('Their king wants {c4} or {e4}; the {a}-file.', { shift: 1, mirror: true, flip: true })).toBe('Their king wants e5 or c5; the g-file.');
    expect(mapText('the {g}-file', { shift: 2, mirror: false, flip: false })).toBeUndefined();
    expect(plainText('guards {c7} and the {a}-file')).toBe('guards c7 and the a-file');
  });

  it('mirrors, shifts and swaps the colors of a position', () => {
    const lucena = ENDGAME_DRILLS.find((d) => d.id === 'lucena')!.fen;
    expect(transformFen(lucena, SAME)).toBe(lucena);
    expect(transformFen(lucena, { shift: 1, mirror: false, flip: false })).toBe('2K5/2P1k3/8/8/8/8/1r6/3R4 w - - 0 1');
    // Colors swapped: Black to play, pushing the pawn down the board.
    expect(transformFen(lucena, { shift: 0, mirror: true, flip: true })).toBe('5r2/7R/8/8/8/8/4K1p1/6k1 b - - 0 1');
    // A rook moved along its file.
    expect(transformFen(lucena, SAME, { c1: 'c4' })).toBe('1K6/1P1k4/8/8/2R5/8/r7/8 w - - 0 1');
    // Not a position: a piece onto another, or the side not to move in check.
    expect(transformFen(lucena, SAME, { c1: 'b8' })).toBeUndefined();
    expect(transformFen(lucena, SAME, { c1: 'd1' })).toBeUndefined();
  });

  it('gives every drill that varies legal positions, with its pieces, the right side to play, and plain text', () => {
    const rnd = seeded(3);
    for (const d of ENDGAME_DRILLS.filter((x) => x.vary)) {
      const pieces = position(d.fen).board.occupied.size();
      let made = 0;
      for (let i = 0; i < 60; i++) {
        const v = randomVariant(d, rnd);
        if (!v) continue;
        made++;
        const pos = position(v.fen);
        expect(pos.board.occupied.size()).toBe(pieces);
        expect(pos.isEnd()).toBe(false);
        expect(v.hint).not.toMatch(/[{}]/);
        expect(v.title).not.toMatch(/[{}]/);
      }
      expect(made, d.id).toBeGreaterThan(10);
    }
  });

  it('puts a mate’s pieces anywhere: their king near the middle, the kings apart, a bishop pair on both colors', () => {
    const rnd = seeded(11);
    const bb = ENDGAME_DRILLS.find((d) => d.id === 'mate-bb')!;
    for (let i = 0; i < 200; i++) {
      const fen = randomPlacement(bb.fen, rnd);
      if (!fen) continue;
      const pos = position(fen);
      const them = pos.board.kingOf(pos.turn === 'white' ? 'black' : 'white')!;
      const us = pos.board.kingOf(pos.turn)!;
      expect([them & 7, them >> 3].every((x) => x >= 2 && x <= 5)).toBe(true);
      expect(Math.max(Math.abs((us & 7) - (them & 7)), Math.abs((us >> 3) - (them >> 3)))).toBeGreaterThanOrEqual(2);
      const colors = [...pos.board.bishop].map((s) => ((s & 7) + (s >> 3)) % 2);
      expect(new Set(colors).size).toBe(2);
    }
  });

  it('checks a candidate with the tablebase before using it', async () => {
    const { variantHolds, variantOf } = await import('../services/endgames');
    const move = (category: TbMove['category']): TbMove => ({ uci: 'a1a2', san: 'x', category, dtz: 1, dtm: 1, checkmate: false, stalemate: false });
    const answer = (category: TbMove['category'], moves: TbMove[], dtm = 40): TbAnswer => ({ category, dtz: 9, dtm, checkmate: false, stalemate: false, insufficient_material: false, moves });
    // A win with a move that throws it away: a test.
    expect(variantHolds(answer('win', [move('loss'), move('draw')]), 'win')).toBe(true);
    // Every move wins: nothing to get wrong.
    expect(variantHolds(answer('win', [move('loss'), move('loss')]), 'win')).toBe(false);
    // A draw drill that turns out a win, or a mate too close.
    expect(variantHolds(answer('win', [move('loss'), move('draw')]), 'draw')).toBe(false);
    expect(variantHolds(answer('win', [move('loss'), move('draw')], 9), 'win', 15)).toBe(false);
    const lucena = ENDGAME_DRILLS.find((d) => d.id === 'lucena')!;
    const v = await variantOf(lucena, undefined, undefined);
    expect(v).toBeDefined();
    expect(v!.fen).not.toBe(lucena.fen);
    expect(asked).toContain(v!.fen);
  });
});
