import { describe, expect, it } from 'vitest';
import { evalWords, GOOD_GUESS, isPawnBreak, judgeGuess, MAX_STOPS, MIN_STOPS, pickStops, pieceTarget, STOP_GAP, threatensMate } from '../lib/modelStudy';
import { playSan, posFromFen, startPos } from '../lib/chess';

const after = (line: string) => {
  let pos = startPos();
  for (const san of line.split(' ').filter(Boolean)) pos = playSan(pos, san)!.pos;
  return pos;
};

// A French Advance with ...c5 (a break), ...Qb6, ...f6 later.
const FRENCH = 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 Bd7 b4 cxd4 cxd4 Rc8 Bb2 Na5 Nbd2 Nc4 Nxc4 dxc4 Be2 Ne7 O-O Nd5 Qd2 f6 exf6 gxf6 Rfe1 Bd6 Bf1 Kf7 Re4 Rhg8 Rae1 Rg7'.split(' ');

describe('a guess scored by Stockfish', () => {
  it('counts a move within less than an inaccuracy of the game’s move as good', () => {
    // Level, a tenth of a pawn apart: good.
    expect(judgeGuess({ cp: 30 }, { cp: 20 }, 'white')!.good).toBe(true);
    // Better than the game's move: good.
    expect(judgeGuess({ cp: 30 }, { cp: 80 }, 'white')!.good).toBe(true);
    // A pawn worse: not.
    const worse = judgeGuess({ cp: 30 }, { cp: -70 }, 'white')!;
    expect(worse.good).toBe(false);
    expect(worse.loss).toBeGreaterThan(GOOD_GUESS);
    // For Black, lower is better (evaluations stay White's view).
    expect(judgeGuess({ cp: -40 }, { cp: -30 }, 'black')!.good).toBe(true);
    expect(judgeGuess({ cp: -40 }, { cp: 80 }, 'black')!.good).toBe(false);
    // Missing an evaluation: no verdict.
    expect(judgeGuess(undefined, { cp: 0 }, 'white')).toBeUndefined();
  });

  it('reads an evaluation in five words, from White’s side', () => {
    expect(evalWords({ cp: 20 })).toBe('level');
    expect(evalWords({ cp: 90 })).toBe('white');
    expect(evalWords({ cp: -200 })).toBe('black+');
    expect(evalWords({ mate: -3 })).toBe('black+');
  });
});

describe('stops at the key moments', () => {
  it('knows a pawn break and a piece’s square', () => {
    expect(isPawnBreak(after('e4 e6 d4 d5 e5'), 'c5')).toBe(true); // ...c5 hits d4
    expect(isPawnBreak(after('e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 Bd7 b4'), 'cxd4')).toBe(true);
    expect(isPawnBreak(after('e4 e6 d4 d5 e5 c5 c3'), 'Nc6')).toBe(false);
    expect(isPawnBreak(after('e4'), 'a6')).toBe(false);
    expect(pieceTarget('Nxc4+')).toBe('Nc4');
    expect(pieceTarget('O-O')).toBeUndefined();
    expect(pieceTarget('exf6')).toBeUndefined();
  });

  it('picks 3 to 5 of your moves, breaks first, spaced out', () => {
    const stops = pickStops({ sans: FRENCH, start: 10, color: 'black', targets: new Set(['Nd5', 'Na5']) });
    expect(stops.length).toBeGreaterThanOrEqual(MIN_STOPS);
    expect(stops.length).toBeLessThanOrEqual(MAX_STOPS);
    // All Black's moves, from the start on, in order and spaced.
    for (const s of stops) expect(s.ply % 2).toBe(1);
    for (const s of stops) expect(s.ply).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < stops.length; i++) expect(stops[i].ply - stops[i - 1].ply).toBeGreaterThanOrEqual(STOP_GAP);
    // 13...cxd4 (ply 13) is a break; 27...f6 (ply 27) is one too.
    expect(stops.some((s) => s.ply === 13 && s.kind === 'break')).toBe(true);
    expect(stops.some((s) => s.ply === 27 && s.kind === 'break')).toBe(true);
  });

  it('stops where the opponent’s move swung the evaluation', () => {
    const evals = FRENCH.map(() => ({ cp: 0 }) as { cp: number });
    evals.push({ cp: 0 });
    evals[33] = { cp: -300 }; // White's 17th move (ply 32) gave something away: Black to play at ply 33
    const stops = pickStops({ sans: FRENCH, start: 10, color: 'black', evals });
    expect(stops.find((s) => s.ply === 33)?.kind).toBe('swing');
  });

  it('makes up three with the start and spread-out moves in a quiet game', () => {
    const quiet = 'Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d3 d6 Nbd2 Nbd7 Re1 Re8 Nf1 Nf8 Ne3 Ne6 Nd5 Nd4 Nh4 Nh5 Ne3 Ne6'.split(' ');
    const stops = pickStops({ sans: quiet, start: 6, color: 'white' });
    expect(stops.length).toBe(MIN_STOPS);
    expect(stops[0]).toEqual({ ply: 6, kind: 'start' });
  });
});

describe('a stop under a mate threat', () => {
  // Black to move; White threatens Nh6 mate (the queen on f6 covers g7 and h8).
  const threat = posFromFen('5rk1/pp1r1p1p/1q2nQp1/8/6N1/7P/PP3PP1/2R1R1K1 b - -')!;
  it('knows the threat', () => {
    expect(threatensMate(threat)).toBe(true);
    expect(threatensMate(posFromFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -')!)).toBe(false);
  });
  it('a game stops there, as "they threaten mate", never as a quiet moment', () => {
    // Scholar's mate set up: after 3.Qf3 (threatening Qxf7#), Black to move.
    const sans = ['e4', 'e5', 'Bc4', 'Nc6', 'Qf3', 'a6', 'Qb3', 'Nf6', 'd3', 'h6', 'Nf3', 'd6'];
    const stops = pickStops({ sans, start: 1, color: 'black' });
    expect(stops.find((s) => s.ply === 5)?.kind).toBe('threat');
    expect(stops.every((s) => s.kind !== 'step' || s.ply !== 5)).toBe(true);
  });
});
