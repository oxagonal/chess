import { beforeEach, describe, expect, it } from 'vitest';
import type { Block, BlockAttempt } from '../services/exercises';
import { clearSession, endgamesLeft, getSession, recordSessionBlock, sessionSolved, sessionStep, skipSessionEndgame, startSession, updateSession } from '../services/winbackSession';

const HOUR = 3_600_000;
// Noon today, so an hour either way stays on the same day.
const noon = new Date().setHours(12, 0, 0, 0);

const attempt = (win: boolean): BlockAttempt => ({ win, ms: 1000, rated: false }) as BlockAttempt;
const block = (part: Partial<Block>): Block => ({ mode: 'games', size: 10, startedAt: noon + 1000, attempts: [], resumeAt: 0, stage: 'solve', then: 'winback', ...part });
const start = (mistakes: number, endgames: string[] = []) => startSession({ mistakes, endgames, wonAtStart: 0, onceAtStart: 0 }, noon);
const kind = (s: ReturnType<typeof sessionStep>) => (s.kind === 'endgame' ? `endgame:${s.id}` : s.kind);

beforeEach(() => clearSession());

describe('Solve again, as one session', () => {
  it('is for the day it started', () => {
    start(10, ['g:a']);
    expect(getSession(noon + HOUR)?.endgames).toEqual(['g:a']);
    expect(getSession(noon + 24 * HOUR)).toBeNull();
  });

  it('solves the block of mistakes first, then plays the endgames one by one, then ends', () => {
    start(10, ['g:a', 'p:b']);
    const played = new Set<string>();
    const at = (due: number, b: Block | null) => kind(sessionStep(getSession(noon)!, { due, block: b, played: (id) => played.has(id) }));
    expect(at(12, null)).toBe('solve');
    // Under way, even with the last one on the board (nothing else due).
    expect(at(0, block({ attempts: [attempt(true)] }))).toBe('solve');
    // Its end, counted: on to the endgames, though more mistakes are due.
    const done = block({ attempts: [attempt(true), attempt(false)], stage: 'summary' });
    recordSessionBlock(done, noon);
    expect(at(10, done)).toBe('endgame:g:a');
    played.add('g:a');
    expect(at(10, done)).toBe('endgame:p:b');
    played.add('p:b');
    expect(at(10, done)).toBe('end');
  });

  it('goes straight to the endgames with no mistakes in it, and ends with nothing left', () => {
    start(0, ['g:a']);
    const step = (due: number) => kind(sessionStep(getSession(noon)!, { due, block: null, played: () => false }));
    // (No block in it: mistakes that came due since don't start one.)
    expect(step(3)).toBe('endgame:g:a');
    start(0, []);
    expect(step(3)).toBe('end');
  });

  it('goes on without an endgame passed over before it was played', () => {
    start(0, ['g:a', 'g:b']);
    skipSessionEndgame('g:a', noon);
    skipSessionEndgame('g:a', noon);
    // (Not one of the session's: nothing changes.)
    skipSessionEndgame('g:zzz', noon);
    const s = getSession(noon)!;
    expect(s.skipped).toEqual(['g:a']);
    expect(endgamesLeft(s, () => false)).toEqual(['g:b']);
    expect(kind(sessionStep(s, { due: 0, block: null, played: () => false }))).toBe('endgame:g:b');
  });

  it('counts a block once, and only its own', () => {
    start(10);
    const done = block({ attempts: [attempt(true), attempt(true), attempt(false)], stage: 'summary' });
    recordSessionBlock(done, noon);
    recordSessionBlock(done, noon);
    // Not the session's: no `then`, or started before it.
    recordSessionBlock(block({ then: undefined, startedAt: noon + 5000, attempts: [attempt(true)], stage: 'summary' }), noon);
    recordSessionBlock(block({ startedAt: noon - 5000, attempts: [attempt(true)], stage: 'summary' }), noon);
    // Not at its end yet.
    recordSessionBlock(block({ startedAt: noon + 9000, attempts: [attempt(true)] }), noon);
    expect(sessionSolved(getSession(noon)!)).toEqual({ solved: 2, tried: 3 });
  });

  it('another block: solving again until that block ends', () => {
    start(10, ['g:a']);
    const first = block({ attempts: [attempt(true)], stage: 'summary' });
    recordSessionBlock(first, noon);
    const step = (due: number, b: Block | null) => kind(sessionStep(getSession(noon)!, { due, block: b, played: () => true }));
    expect(step(5, first)).toBe('end');
    updateSession({ more: true }, noon);
    expect(step(5, first)).toBe('solve');
    const second = block({ startedAt: noon + 7000, attempts: [attempt(false)], stage: 'summary' });
    recordSessionBlock(second, noon);
    expect(getSession(noon)!.more).toBe(false);
    expect(step(4, second)).toBe('end');
    // Asked for with nothing due: nothing to solve.
    updateSession({ more: true }, noon);
    expect(step(0, second)).toBe('end');
  });

  it("takes another block's size from Today when it asked for one, else the usual block", async () => {
    const { sessionBlockSize } = await import('../services/winbackSession');
    start(4);
    expect(sessionBlockSize(getSession(noon)!, 10)).toBe(4);
    recordSessionBlock(block({ size: 4, attempts: [attempt(true)], stage: 'summary' }), noon);
    updateSession({ more: true }, noon);
    expect(sessionBlockSize(getSession(noon)!, 10)).toBe(10);
    updateSession({ more: true, moreSize: 3 }, noon);
    expect(sessionBlockSize(getSession(noon)!, 10)).toBe(3);
    // Counted: the next one asked for is the usual size again.
    recordSessionBlock(block({ startedAt: noon + 7000, size: 3, attempts: [attempt(true)], stage: 'summary' }), noon);
    expect(getSession(noon)!.moreSize).toBeUndefined();
    updateSession({ more: true }, noon);
    expect(sessionBlockSize(getSession(noon)!, 10)).toBe(10);
  });

  it('Back from one of its endgames not played yet leaves for the Games tab, not the same drill again', async () => {
    const { sessionEndgameBackHref } = await import('../services/winbackSession');
    start(0, ['g:a', 'g:b']);
    const s = getSession(noon)!;
    // The session would send you straight back to it: its next step is that endgame.
    expect(kind(sessionStep(s, { due: 0, block: null, played: () => false }))).toBe('endgame:g:a');
    expect(sessionEndgameBackHref(s, undefined)).toBe('#/games');
    expect(sessionEndgameBackHref(s, noon - HOUR)).toBe('#/games');
    // Played: back to the session, which goes on to the next.
    expect(sessionEndgameBackHref(s, noon + HOUR)).toBe('#/solve');
    expect(kind(sessionStep(s, { due: 0, block: null, played: (id) => id === 'g:a' }))).toBe('endgame:g:b');
  });
});

describe('where a block carries on', () => {
  it("is the session's address for a session block", async () => {
    const { blockHref } = await import('../services/exercises');
    expect(blockHref({ mode: 'games', then: 'winback' })).toBe('#/mistakes?then=winback');
    expect(blockHref({ mode: 'games', scope: 'g:x' })).toBe('#/mistakes?only=g%3Ax');
    expect(blockHref({ mode: 'all' })).toBe('#/puzzles?go=all');
    // (Your game mistakes carry on under Games, not Tactics.)
    expect(blockHref({ mode: 'games' })).toBe('#/mistakes');
  });

  it('is its own page for the session, and study has its own next endgame', async () => {
    const { sessionHref, sessionMistakesHref } = await import('../services/winbackSession');
    const { nextEndgameHref } = await import('../services/exercises');
    expect(sessionHref()).toBe('#/solve');
    expect(sessionMistakesHref(6)).toBe('#/mistakes?start=1&then=winback&size=6');
    expect(nextEndgameHref()).toBe('#/endgames?drill=next');
    expect(nextEndgameHref(true)).toBe('#/endgames?drill=next&of=study');
  });
});

describe('a session block left without its summary', () => {
  it('counts once its last puzzle is done, and the session moves on', () => {
    start(2, ['g:a']);
    // Two of two done, the summary never reached (the app closed, or Back).
    const over = block({ size: 2, attempts: [attempt(true), attempt(false)] });
    expect(kind(sessionStep(getSession(noon)!, { due: 8, block: over, played: () => false }))).toBe('endgame:g:a');
    recordSessionBlock(over, noon);
    expect(sessionSolved(getSession(noon)!)).toEqual({ solved: 1, tried: 2 });
  });

  it('counts what was done when another block takes its place half done', () => {
    start(10);
    const half = block({ attempts: [attempt(true), attempt(true), attempt(false)] });
    recordSessionBlock(half, noon);
    expect(getSession(noon)!.blocks).toEqual([]);
    recordSessionBlock(half, noon, true);
    expect(sessionSolved(getSession(noon)!)).toEqual({ solved: 2, tried: 3 });
    // (Nothing done: nothing to count.)
    recordSessionBlock(block({ startedAt: noon + 9000 }), noon, true);
    expect(getSession(noon)!.blocks.length).toBe(1);
  });
});
