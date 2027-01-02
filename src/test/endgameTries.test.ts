import { describe, expect, it } from 'vitest';
import { judgeChances, judgeOutcomes, judgedMoves, marksText, tryMarkTitle, tryMoments, tryReviewed, type EndgameTry } from '../lib/endgameTries';

const base: EndgameTry = { id: 'd|1', drillId: 'd', title: 'Test', fen: '8/8/8/8/8/8/8/8 w - - 0 1', you: 'white', goal: 'win', moves: ['a1a2', 'h8h7', 'a2a3', 'h7h6'], at: 1, result: 'done' };

describe('endgame tries', () => {
  it('judges the tablebase’s verdicts: a result thrown one step is a mistake, two a blunder', () => {
    expect(judgeOutcomes('win', 'win')).toEqual({ loss: 0 });
    expect(judgeOutcomes('win', 'draw')).toEqual({ judgement: 'mistake', loss: 50 });
    expect(judgeOutcomes('win', 'loss')).toEqual({ judgement: 'blunder', loss: 100 });
    expect(judgeOutcomes('draw', 'win')).toEqual({ loss: 0 });
    expect(judgeChances(80, 40).judgement).toBe('blunder');
    expect(judgeChances(60, 58).judgement).toBeUndefined();
  });

  it('lists judged moves in the order played, a slip before the move kept in its place', () => {
    const t: EndgameTry = {
      ...base,
      marks: { '2': { judgement: 'inaccuracy', loss: 6 }, '0': { loss: 0 } },
      slips: [
        { at: 2, uci: 'a2b3', mark: { judgement: 'blunder', loss: 100 } },
        { at: 0, uci: 'a1b1', mark: { judgement: 'mistake', loss: 50 } },
      ],
    };
    expect(judgedMoves(t).map((m) => m.key)).toEqual(['s1', 's0', '2']);
    expect(tryMoments(t).map((m) => m.key)).toEqual(['s1', 's0']);
    expect(marksText(t)).toBe('1 blunder, 1 mistake, 1 inaccuracy');
    expect(marksText({ ...base, marks: {} })).toBe('no mistakes');
  });

  it('says a mark in words, and who says so', () => {
    expect(tryMarkTitle({ judgement: 'mistake', loss: 50, had: 'win', left: 'draw' }, 'Rg3')).toBe('A mistake, by the tablebase (a win became a draw; best was Rg3)');
    expect(tryMarkTitle({ judgement: 'blunder', loss: 30, bestEval: { cp: 30 }, playedEval: { cp: -210 } }, 'Rg3')).toBe('A blunder, by Stockfish (+0.3 → −2.1; best was Rg3)');
    expect(tryMarkTitle({ judgement: 'mistake', loss: 50 }, 'Kd5')).toBe('A mistake (best was Kd5)');
    expect(tryMarkTitle({ loss: 0 })).toBeUndefined();
  });

  it('is reviewed once every mistake and blunder has its answers, or was skipped or set aside', () => {
    const t: EndgameTry = { ...base, slips: [{ at: 0, uci: 'a1b1', mark: { judgement: 'mistake', loss: 50 } }, { at: 2, uci: 'a2b3', mark: { judgement: 'blunder', loss: 100 } }] };
    expect(tryReviewed(t)).toBe(false);
    const full = { note: 'a', wrong: 'b', works: 'c', next: 'd' };
    expect(tryReviewed({ ...t, thinking: { s0: full } })).toBe(false);
    expect(tryReviewed({ ...t, thinking: { s0: full, s1: { skipped: true } } })).toBe(true);
    expect(tryReviewed({ ...t, thinking: { s0: { dropped: true }, s1: full } })).toBe(true);
  });
});
