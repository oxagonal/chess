import { describe, expect, it } from 'vitest';
import { parseFen } from 'chessops/fen';
import { Board } from 'chessops/board';
import { divide } from '../lib/divider';

const board = (fen: string) => (parseFen(fen).unwrap().board as Board);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Pieces traded down to 10 or fewer besides kings and pawns (here 8): a middlegame.
const MIDDLE = 'r2q1rk1/pp3ppp/4pn2/3p4/3P4/4PN2/PP3PPP/R2Q1RK1 w - - 0 12';
// Twelve pieces besides kings and pawns, both back ranks full: still the opening.
const DEVELOPED = 'r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2N1PN2/PP2BPPP/R2Q1RK1 w - - 0 10';
// Six pieces besides kings and pawns: an endgame.
const END = '3r2k1/5ppp/4pn2/8/8/4PN2/5PPP/3R2K1 w - - 0 30';

describe("a game's phases, as Lichess divides them", () => {
  it('the start is the opening; the middlegame and the endgame start where the pieces say', () => {
    expect(divide([board(START)])).toEqual({});
    expect(divide([board(START), board(DEVELOPED), board(MIDDLE), board(END)])).toEqual({ middle: 2, end: 3 });
  });
  it('a game that goes straight to an endgame has no middlegame of its own', () => {
    expect(divide([board(START), board(END)])).toEqual({ end: 1 });
  });
});
