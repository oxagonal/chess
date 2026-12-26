/** A position from a game (bare moves) and Stockfish's lines around it, recorded, for the tests of a card's critical replies. */

/** Recorded engine lines, by position: the evaluation (centipawns, White's view; "#n" a mate) and the moves, best first. */
export type Recorded = Record<string, [number | string, string][]>;
export const recordedLine = ([e, moves]: [number | string, string]) => ({ eval: typeof e === 'number' ? { cp: e } : { mate: Number(e.slice(1)) }, moves: moves.split(' ') });

// Black takes the bishop on d3 with their queen, knight and that bishop all hanging: the engine's own reply is a
// check that throws the knight in, which asks nothing; taking the queen and taking the bishop each need an answer.
export const QUEENS = 'r4r2/p4pkp/1pn2Np1/5b2/5q2/3B2P1/P1P1QP1P/1R3RK1 b - -';
export const QUEENS_ENGINE: Recorded = {
  'r4r2/p4pkp/1pn2Np1/8/5q2/3b2P1/P1P1QP1P/1R3RK1 w - -': [[-555, 'f6h5 g6h5 c2d3'], [-583, 'f6e8 f8e8 e2e8'], [-596, 'e2d3 f4f6 b1d1'], [-622, 'c2d3 f4f6 f1c1'], [-633, 'e2d1 f4f6 d1d3']],
  'r4r2/p4pkp/1pn3p1/7N/5q2/3b2P1/P1P1QP1P/1R3RK1 b - -': [[-538, 'g6h5 c2d3 f4f6'], [-55, 'g7g8 e2d3 f4d4']],
  'r4r2/p4pkp/1pn5/7p/5q2/3P2P1/P3QP1P/1R3RK1 b - -': [[-525, 'f4g4 e2g4 h5g4'], [-517, 'f4e5 e2d1 a8d8']],
  'r3Nr2/p4pkp/1pn3p1/8/5q2/3b2P1/P1P1QP1P/1R3RK1 b - -': [[-591, 'a8e8 e2e8 f8e8'], [-552, 'f8e8 e2e8 a8e8']],
  'r4r2/p4pkp/1pn2Np1/8/5q2/3Q2P1/P1P2P1P/1R3RK1 b - -': [[-579, 'f4f6 d3c4 a8c8'], [-77, 'f4d4 f6e4 d4d3']],
  'r4r2/p4pkp/1pn2qp1/8/2Q5/6P1/P1P2P1P/1R3RK1 b - -': [[-593, 'c6d4 f1d1 d4e6'], [-589, 'a8d8 b1d1 c6e7']],
  'r4r2/p4pkp/1pn2Np1/8/5P2/3b4/P1P1QP1P/1R3RK1 b - -': [[-630, 'd3e2 f1e1 c6d4'], [477, 'd3f5 f6h5 g7g8']],
  'r4r2/p4pkp/1pn2Np1/8/5P2/8/P1P1bP1P/1R2R1K1 b - -': [[-651, 'c6d4 c2c3 d4f3'], [-601, 'e2a6 b1d1 g7f6']],
};

/** A made-up game that reaches it, with the move played there. */
export const QUEENS_GAME =
  'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 d5 exd5 Nxd5 Nxd5 Qxd5 Be3 e5 Nb3 Bb4+ Bd2 Bxd2+ Nxd2 O-O Qe2 Qd4 Qxe5 Qxb2 Bd3 Bf5 O-O g6 Rab1 Qd4 Qe2 Qf4 g3 b6 Ne4 Kg7 Nf6 Qg5';
