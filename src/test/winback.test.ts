import { describe, expect, it } from 'vitest';
import { findThrown, OPENING_PLIES } from '../lib/endgameGames';
import { BEST_DEFENSE, newProgress, thrownId } from '../lib/endgame';
import { finishVerdict, isFinishPuzzle, puzzleEnd, slipIndex, slipPuzzle, worthFinishing } from '../lib/finishIt';
import { halvesText, pointsOf, isWinBackRow, levelCount, levelsWon, levelText, slipText, tally, winLevels, worthOf } from '../lib/winback';

// A quiet Italian, all the pieces still on: a middlegame from move 9 on. White's moves are the even plies.
const SANS = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8 Nf1 Be6'.split(' ');
const game = (score: number, at: Record<number, [number, number]>, color: 'white' | 'black' = 'white') => {
  const cps = Array.from({ length: SANS.length + 1 }, () => 20);
  for (const [ply, [before, after]] of Object.entries(at)) {
    cps[Number(ply)] = before;
    cps[Number(ply) + 1] = after;
  }
  return { sans: SANS, userColor: color, userScore: score, review: { evals: cps.map((cp) => ({ cp })), best: [] as (string | null)[] } };
};

describe('where the result slipped before the endgame', () => {
  it('the first winning position you let go after the opening (a slip in the opening is left out)', () => {
    const f = findThrown(game(0.5, { 4: [300, 40], 18: [320, 60] }));
    expect(f).toMatchObject({ ply: 18, goal: 'win', kind: 'conversion', played: 'Nbd2', before: 320, after: 60 });
    expect(OPENING_PLIES).toBeLessThanOrEqual(18);
  });
  it('lost from level: where it went wrong; nothing when you won, or for the other color', () => {
    expect(findThrown(game(0, { 20: [0, -350] }))).toMatchObject({ ply: 20, goal: 'draw', kind: 'hold' });
    expect(findThrown(game(1, { 18: [320, 60] }))).toBeUndefined();
    // A level game slipping is only worth a look if you lost it.
    expect(findThrown(game(0.5, { 20: [0, -350] }))).toBeUndefined();
    // As Black only your own moves count: the jump to +3.2 came after your 9...h6 (−0.2 to +3.2, White's view).
    expect(findThrown(game(0, { 18: [320, 60] }, 'black'))).toMatchObject({ ply: 17, kind: 'hold', played: 'h6' });
  });
});

describe('what each slip cost', () => {
  const row = (id: string, ply: number, goal: 'win' | 'draw') => ({ id, goal, game: { id: 'g', opponent: 'x', playedAt: 0, you: 'white' as const, ply, played: 'e4', best: [] } });
  it('from what its goal was worth to what was still there next (or the result)', () => {
    // Won, thrown to level, then a level endgame lost: half a point each.
    expect([...worthOf([row('p', 70, 'draw'), row('w', 30, 'win')], 0)]).toEqual([
      ['w', 1],
      ['p', 1],
    ]);
    // Won and lost with nothing after: the whole point.
    expect(worthOf([row('w', 30, 'win')], 0).get('w')).toBe(2);
    // Winning again later: the first slip cost nothing, the second the half-point.
    expect([...worthOf([row('w', 30, 'win'), row('p', 70, 'win')], 0.5).values()]).toEqual([0, 1]);
  });
  it('in words, and the tally (only what cost something counts)', () => {
    expect([1, 2, 3, 4, 0].map(halvesText)).toEqual(['½ point', '1 point', '1½ points', '2 points', '0 points']);
    expect([0, 1, 9, 31].map(pointsOf)).toEqual(['0', '½', '4½', '15½']);
    expect(slipText('win', 0.5)).toBe('Winning → drew');
    expect(slipText('draw', 0)).toBe('Level → lost');
    expect(
      tally([
        { worth: 2, won: true },
        { worth: 1, won: false },
        { worth: 0, won: false },
      ]),
    ).toEqual({ thrown: 3, won: 2, open: 1 });
  });
});

describe('the levels', () => {
  it('your opponent’s strength, then on your clock, then the best defense', () => {
    const [a, b, c] = winLevels(1850, 42, BEST_DEFENSE);
    expect(a).toMatchObject({ n: 1, elo: 1850 });
    expect(a.clock).toBeUndefined();
    // A minute at least: the game's 42 seconds becomes 1:00.
    expect(b).toMatchObject({ n: 2, elo: 1850, clock: { base: 60, inc: 2 } });
    expect(c).toMatchObject({ n: 3, elo: BEST_DEFENSE, clock: { base: 60, inc: 2 } });
    // No rating known: your endgame setting, or club strength when that's the best defense.
    expect(winLevels(undefined, 200, 1600)[0].elo).toBe(1600);
    expect(winLevels(undefined, 200, BEST_DEFENSE)[0].elo).toBe(2000);
    expect(winLevels(900, undefined, 1600)[0].elo).toBe(1400);
  });
  it('words without a rating when ratings are hidden', () => {
    const [a, b] = winLevels(1850, 200, BEST_DEFENSE);
    expect(levelText(a, true, true)).toBe('Stockfish at about your opponent’s strength, no clock');
    expect(levelText(a, false, true)).toMatch(/1850/);
    expect(levelText(b, true, true)).toMatch(/3:20 \+ 2s a move/);
  });
  it('three levels against Stockfish, one at the tablebase; a clean finish from before counts as the first', () => {
    const w = { ...newProgress(thrownId('g'), 'thrown'), fen: 'x', goal: 'win' as const, game: { id: 'g', opponent: 'x', playedAt: 0, you: 'white' as const, ply: 1, played: 'e4', best: [] } };
    expect(isWinBackRow(w)).toBe(true);
    expect(isWinBackRow(newProgress('wscan:g', 'game'))).toBe(false);
    expect(levelCount(w)).toBe(3);
    expect(levelCount({ source: 'game' })).toBe(1);
    expect(levelCount({ source: 'game', practical: true })).toBe(3);
    expect(levelsWon({ clean: 1 })).toBe(1);
    expect(levelsWon({ clean: 1, winLevels: 3 })).toBe(3);
    expect(levelsWon({ clean: 0 })).toBe(0);
  });
});

describe('Finish it', () => {
  it('done at a forced mate, an overwhelming edge twice, or 15 moves still clearly better; slipped once the edge is gone', () => {
    expect(finishVerdict([400, 10_000], 2, 'white')?.result).toBe('done');
    expect(finishVerdict([1600, 1700], 2, 'white')?.result).toBe('done');
    expect(finishVerdict([900, 950], 2, 'white')).toBeUndefined();
    expect(finishVerdict([400, 300], 15, 'white')?.result).toBe('done');
    expect(finishVerdict([400, 30], 3, 'white')?.result).toBe('slipped');
    expect(finishVerdict([400, 120, 140], 3, 'white')?.result).toBe('slipped');
    expect(finishVerdict([400, 120], 2, 'white')).toBeUndefined();
    // From White's side, like every evaluation: Black's lost edge reads +0.3.
    expect(finishVerdict([400, -30], 2, 'black')?.why).toBe('The edge is gone (+0.3).');
    expect(worthFinishing(250)).toBe(true);
    expect(worthFinishing(120)).toBe(false);
  });
  it('the slip is the biggest drop, if one was big enough; it comes back as a puzzle from that position', () => {
    expect(slipIndex(500, [480, 200, 220])).toBe(1);
    expect(slipIndex(900, [880, 870])).toBeUndefined();
    // Won either way: +9.5 to +7 is no slip; +9 to +4 is.
    expect(slipIndex(950, [700, 690])).toBeUndefined();
    expect(slipIndex(900, [880, 400])).toBe(1);
    const from = { game: { id: 'g', pgn: 'e4 e5 Nf3 Qh4' }, puzzle: { id: 'Fq001', rating: 1500, solution: ['f3h4'], themes: [], initialPly: 3 } };
    const end = puzzleEnd(from)!;
    expect(end.sans).toEqual(['e4', 'e5', 'Nf3', 'Qh4', 'Nxh4']);
    expect(end.pos.turn).toBe('black');
    const p = slipPuzzle(from, [...end.sans, 'Nc6'], 'b1c3', 9);
    expect(p.puzzle).toMatchObject({ id: 'finish-Fq001-9', solution: ['b1c3'], initialPly: 5 });
    expect(isFinishPuzzle(p)).toBe(true);
    expect(isFinishPuzzle(from)).toBe(false);
  });
});
