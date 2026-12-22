import { describe, expect, it } from 'vitest';
import { newProgress, type EndgameProgress } from '../lib/endgame';
import { backOn, oldWinBackPath, planSolveAgain, planText, reviewLine, type LineSlip } from '../lib/solveAgain';

const DAY = 86_400_000;
const noon = new Date(2026, 11, 22, 12).getTime();

const endgame = (id: string, due: number, playedAt = noon - 3 * DAY): EndgameProgress => ({
  ...newProgress(id, 'game'),
  fen: '8/8/4k3/8/4P3/4K3/8/8 w - - 0 1',
  goal: 'win',
  game: { id: id.slice(2), opponent: 'Rival', playedAt, you: 'white', ply: 60, played: 'Kd3', best: ['Kf4'] },
  due,
});

describe("Solve again's queue", () => {
  it('is a block of the mistakes due, then the endgames from your games, the longest waiting first', () => {
    const p = planSolveAgain({ mistakesDue: 134, blockSize: 10, endgames: [endgame('g:b', noon - DAY), endgame('p:a', noon - 3 * DAY), endgame('g:c', noon - 2 * DAY), endgame('g:d', noon)] });
    expect(p.mistakes).toBe(10);
    // Three a day at most.
    expect(p.endgames).toEqual(['p:a', 'g:c', 'g:b']);
    expect(planText({ mistakes: p.mistakes, endgames: p.endgames.length })).toBe('10 mistakes, then 3 endgames');
  });

  it("takes no more than what's due", () => {
    const p = planSolveAgain({ mistakesDue: 4, blockSize: 10, endgames: [endgame('g:a', noon)] });
    expect(p).toEqual({ mistakes: 4, endgames: ['g:a'] });
    expect(planSolveAgain({ mistakesDue: 0, blockSize: 10, endgames: [] })).toEqual({ mistakes: 0, endgames: [] });
    expect(planText({ mistakes: 0, endgames: 1 })).toBe('1 endgame');
    expect(planText({ mistakes: 1, endgames: 0 })).toBe('1 mistake');
  });

  it('fits Time today: the block and the endgames Today fitted', () => {
    const eg = [endgame('g:a', noon - DAY), endgame('g:b', noon)];
    expect(planSolveAgain({ mistakesDue: 30, blockSize: 10, endgames: eg, fit: { mistakes: 6, endgames: 1 } })).toEqual({ mistakes: 6, endgames: ['g:a'] });
    // A short day: the mistakes took the games' time, the endgames wait.
    expect(planSolveAgain({ mistakesDue: 30, blockSize: 10, endgames: eg, fit: { mistakes: 5, endgames: 0 } })).toEqual({ mistakes: 5, endgames: [] });
  });
});

describe('when, in words', () => {
  it('says the day, not the rule', () => {
    expect(backOn(noon + 2 * 3_600_000, noon)).toBe('later today');
    expect(backOn(noon + DAY, noon)).toBe('tomorrow');
    // Dec 22 2026 is a Tuesday.
    expect(backOn(noon + 2 * DAY, noon)).toBe('Thursday');
    expect(backOn(noon + 13 * DAY, noon)).toBe('Jan 4');
  });
});

describe("a game's line at the top of its review", () => {
  const slip = (part: Partial<LineSlip>): LineSlip => ({ ply: 41, label: '21...f5', value: 0.3, state: 'open', via: 'card', due: noon + DAY, streak: 0, ...part });

  it('before the review: what there is to win back, and that it comes back once reviewed', () => {
    const l = reviewLine({ toWinBack: 0.42, reviewed: false, slips: [slip({ state: 'none', via: 'answers', due: undefined }), slip({ ply: 51, label: '26...Qxa4', state: 'none', via: 'answers', due: undefined })], now: noon });
    expect(l.lead).toBe('0.42 to win back');
    expect(l.text).toBe("21...f5 and 26...Qxa4 come back to solve again once you're done reviewing");
    expect(l.go).toBeUndefined();
  });

  it('reviewed, nothing due: when the next one comes back, and how far it is', () => {
    const l = reviewLine({ toWinBack: 0.42, reviewed: true, slips: [slip({ value: 0.42 })], now: noon });
    expect(`${l.lead} · ${l.text}`).toBe('0.42 to win back · 21...f5 comes back tomorrow to solve again (0 of 2)');
  });

  it('a slip due now first, then the endgame to play out, then a slip to answer', () => {
    const due = reviewLine({ toWinBack: 0.6, reviewed: true, slips: [slip({}), slip({ ply: 27, label: '14.Nxe5', due: noon - 1, streak: 1 })], now: noon });
    expect(due.text).toBe('14.Nxe5 is due to solve again now');
    expect(due.go).toEqual({ kind: 'solve', ply: 27 });
    const eg = reviewLine({ toWinBack: 0.6, reviewed: true, slips: [slip({}), slip({ ply: 61, label: '31.Kd3', via: 'endgame', drill: 'g:x', due: noon - 1 })], now: noon });
    expect(eg).toMatchObject({ text: 'the endgame from 31.Kd3 is due to play out', go: { kind: 'endgame', drill: 'g:x' } });
    const answer = reviewLine({ toWinBack: 0.6, reviewed: true, slips: [slip({}), slip({ ply: 47, label: '24.Rd1', via: 'answers', state: 'none', due: undefined })], now: noon });
    expect(answer).toMatchObject({ text: 'answer the questions at 24.Rd1 to win it back', go: { kind: 'answer', ply: 47 } });
  });

  it('counts what is won back, and says so once it all is', () => {
    const part = reviewLine({ toWinBack: 0.5, reviewed: true, slips: [slip({ value: 0.2, state: 'won', due: undefined }), slip({ ply: 51, label: '26...Qxa4', value: 0.3, streak: 1, state: 'once', due: noon + 3 * DAY })], now: noon });
    expect(`${part.lead} · ${part.text}`).toBe('0.30 to win back (0.20 won back) · 26...Qxa4 comes back Friday to solve again (1 of 2)');
    const all = reviewLine({ toWinBack: 0.5, reviewed: true, slips: [slip({ value: 0.5, state: 'won' })], now: noon });
    expect(all.lead).toBe('0.50 won back');
    expect(reviewLine({ toWinBack: 0, reviewed: true, slips: [], now: noon }).lead).toBe('Nothing to win back');
  });
});

describe("Win back's old addresses", () => {
  it('go to the Games tab, the game’s review, and Solve again', () => {
    expect(oldWinBackPath(['winback'])).toBe('games');
    expect(oldWinBackPath(['winback', 'lichess:abc'])).toBe('games/lichess%3Aabc');
    expect(oldWinBackPath(['winback', 'session'])).toBe('solve');
  });
});
