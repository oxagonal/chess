import { describe, expect, it } from 'vitest';
import { winChanceOf, type GameReview, type Score } from '../lib/review';
import { bestInReach, endgameAhead, endgameHasMove, endgameJudgement, measureGame, momentState, parLine, PAR_MIN_GAMES, phaseOf, tally, whereWent, type MeasureInput, type Slip } from '../lib/winback';

const cp = (n: number): Score => ({ cp: n });
const black = (n: number) => 100 - winChanceOf(cp(n));
const white = (n: number) => winChanceOf(cp(n));

// You have Black. Position i is the one before move i (White moves at even plies, you at odd ones).
// White blunders at ply 2 (−3.1), you slip at ply 7 (back to +0.8) and at ply 11 (−0.3 to +4.5), then
// lose more at ply 13 in a position already lost.
const EVALS = [0, 0, -20, -310, -310, -300, -310, -310, 80, 80, -30, -30, 450, 450, 800].map(cp);
const base: MeasureInput = { evals: EVALS, you: 'black', userScore: 0, division: { middle: 2 } };

describe('measureGame', () => {
  it('counts points dropped from the best result in reach, expected points and the big slips to win back', () => {
    const g = measureGame(base);
    expect(g.inReach).toBe(1);
    expect(g.raw).toBe(1);
    expect(g.slips.map((s) => s.ply)).toEqual([7, 11]);
    const s7 = (black(-310) - black(80)) / 100;
    const s11 = (black(-30) - black(450)) / 100;
    expect(g.toWinBack).toBeCloseTo(s7 + s11, 5);
    // Every loss after the opening, the one in the lost position too (a move that gained counts nothing).
    expect(g.expected).toBeCloseTo(s7 + s11 + (black(450) - black(800)) / 100, 5);
    expect(g.expected).toBeGreaterThan(g.toWinBack);
    // Par: White's slips under the same rule (the blunder at ply 2).
    expect(g.oppToWinBack).toBeCloseTo((white(-20) - white(-310)) / 100, 5);
  });

  it("leaves out the engine's own move and the opening", () => {
    const best = EVALS.map(() => null as string | null);
    const played = [...best];
    best[7] = played[7] = 'e7e5';
    const g = measureGame({ ...base, best, played });
    expect(g.slips.map((s) => s.ply)).toEqual([11]);
    const opening = measureGame({ ...base, division: { middle: 9 } });
    expect(opening.slips.find((s) => s.ply === 7)?.counts).toBe(false);
    expect(opening.slips.find((s) => s.ply === 7)?.phase).toBe('opening');
    expect(opening.toWinBack).toBeCloseTo((black(-30) - black(450)) / 100, 5);
  });

  it('puts slips with under 10 seconds apart, and a win needs time on the clock to be in reach', () => {
    // clocks[i]: seconds left after move i; your clock before ply 11 is clocks[9].
    const clocks = EVALS.map(() => 60);
    clocks[9] = 5;
    const g = measureGame({ ...base, clocks });
    const s11 = g.slips.find((s) => s.ply === 11)!;
    expect(s11.scramble).toBe(true);
    expect(s11.counts).toBe(false);
    expect(g.toWinBack).toBeCloseTo((black(-310) - black(80)) / 100, 5);
    // Under 15 seconds at plies 3 and 5: the win wasn't really in reach, a draw was (plies 7 and 9).
    const short = EVALS.map(() => 60);
    short[1] = short[3] = 12;
    expect(bestInReach({ ...base, clocks: short })).toBe(0.5);
  });

  it('caps a game at one point and needs two moves in a row for a result in reach', () => {
    const evals = [0, 0, -300, -300, 300, 300, -300, -300, 300, 300, -300, -300, 300].map(cp);
    const g = measureGame({ evals, you: 'black', userScore: 0, division: { middle: 0 } });
    expect(g.slips.length).toBeGreaterThan(2);
    expect(g.toWinBack).toBe(1);
    // One good moment isn't a win in reach.
    expect(bestInReach({ evals: [0, -300, 0, 0, 0].map(cp), you: 'white', division: {} })).toBe(0.5);
  });
});

describe('phases, where the points went, par', () => {
  it('phases by the division', () => {
    expect(phaseOf({ middle: 20, end: 60 }, 10)).toBe('opening');
    expect(phaseOf({ middle: 20, end: 60 }, 30)).toBe('middlegame');
    expect(phaseOf({ middle: 20, end: 60 }, 61)).toBe('endgame');
    expect(phaseOf({}, 5)).toBe('middlegame');
  });

  it('buckets slips by phase, with time trouble apart', () => {
    const slip = (phase: Slip['phase'], value: number, scramble = false): Slip => ({ ply: 1, value, before: cp(0), after: cp(0), phase, scramble, counts: !scramble });
    const w = whereWent([{ slips: [slip('middlegame', 0.3), slip('endgame', 0.1), slip('middlegame', 0.2, true)] }]);
    expect(w[0].bucket).toBe('middlegame');
    expect(w[0].share).toBeCloseTo(0.5);
    expect(w.find((b) => b.bucket === 'clock')?.value).toBe(0.2);
  });

  it('shows par only once there are enough games', () => {
    const g = { toWinBack: 0.4, oppToWinBack: 0.5 };
    expect(parLine(Array(PAR_MIN_GAMES - 1).fill(g))).toBeUndefined();
    const p = parLine(Array(PAR_MIN_GAMES + 5).fill(g))!;
    expect(p.you).toBeCloseTo(0.4);
    expect(p.par).toBeCloseTo(0.5);
    expect(p.line).toHaveLength(6);
  });
});

describe('winning it back', () => {
  it('counts a moment won back after two cold solves in a row', () => {
    expect(momentState(undefined)).toBe('none');
    expect(momentState({ streak: 0 })).toBe('open');
    expect(momentState({ streak: 1 })).toBe('once');
    expect(momentState({ streak: 2 })).toBe('won');
    expect(momentState({ streak: 0, retired: true })).toBe('won');
  });

  it('takes whichever is further along where a move has both a card and its endgame', () => {
    expect(endgameAhead({ streak: 0 }, { streak: 2 })).toBe(true);
    expect(endgameAhead({ streak: 1 }, { streak: 2 })).toBe(true);
    expect(endgameAhead({ streak: 1 }, { streak: 1 })).toBe(false);
    expect(endgameAhead({ streak: 0, retired: true }, { streak: 2 })).toBe(false);
    expect(endgameAhead({ streak: 0 }, { streak: 0 })).toBe(false);
  });

  it('marks an endgame from your game as its computer review does, else ??', () => {
    const at = (ply: number, kind?: 'slip' | 'resigned') => ({ game: { id: 'g', opponent: 'quiet.knight', playedAt: 0, you: 'white' as const, ply, played: 'Kd4', best: ['Ke4'], kind } });
    // (White to move at ply 2: from +1.4 to +0.0, a mistake; at ply 4 nothing lost by the engine's count.)
    const review = { evals: [0, 0, 140, 0, 0, 0].map(cp), best: [], analyzedAt: 0, depth: 12 } as unknown as GameReview;
    expect(endgameJudgement(at(2), { review })).toBe('mistake');
    expect(endgameJudgement(at(4), { review })).toBe('blunder');
    expect(endgameJudgement(at(2), undefined)).toBe('blunder');
    expect(endgameHasMove(at(2, 'slip'))).toBe(true);
    expect(endgameHasMove(at(2, 'resigned'))).toBe(false);
  });

  it('splits a game into won back, solved once and left, within its cap', () => {
    const t = tally(0.7, [
      { value: 0.33, counts: true, state: 'won' },
      { value: 0.37, counts: true, state: 'once' },
      { value: 0.2, counts: false, state: 'won' },
    ]);
    expect(t.won).toBeCloseTo(0.33);
    expect(t.once).toBeCloseTo(0.37);
    expect(t.left).toBeCloseTo(0);
  });
});
