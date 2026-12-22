import { beforeEach, describe, expect, it } from 'vitest';
import type { Block, BlockAttempt } from '../services/exercises';
import { clearSession, getSession, recordSessionBlock, sessionGame, sessionSolved, sessionStep, startSession, updateSession } from '../services/winbackSession';

const HOUR = 3_600_000;
// Noon today, so an hour either way stays on the same day.
const noon = new Date().setHours(12, 0, 0, 0);

const attempt = (win: boolean): BlockAttempt => ({ win, ms: 1000, rated: false }) as BlockAttempt;
const block = (part: Partial<Block>): Block => ({ mode: 'games', size: 10, startedAt: noon + 1000, attempts: [], resumeAt: 0, stage: 'solve', then: 'winback', ...part });

beforeEach(() => clearSession());

describe("Win back's daily session", () => {
  it('is for the day it started', () => {
    startSession({ games: ['g1'], wonAtStart: 1, onceAtStart: 0 }, noon);
    expect(getSession(noon + HOUR)?.games).toEqual(['g1']);
    expect(getSession(noon + 24 * HOUR)).toBeNull();
  });

  it('solves first while mistakes are due, then reviews its game, then ends', () => {
    const s = startSession({ games: ['g1'], wonAtStart: 0, onceAtStart: 0 }, noon);
    const reviewed = new Set<string>();
    const at = (due: number, b: Block | null) => sessionStep(getSession(noon)!, { due, block: b, reviewed: (id) => reviewed.has(id) });
    expect(at(12, null)).toBe('solve');
    // Under way, even with the last one on the board (nothing else due).
    expect(at(0, block({ attempts: [attempt(true)] }))).toBe('solve');
    // Its end, counted: on to the game, though more are due.
    const done = block({ attempts: [attempt(true), attempt(false)], stage: 'summary' });
    recordSessionBlock(done, noon);
    expect(at(10, done)).toBe('review');
    reviewed.add('g1');
    expect(at(10, done)).toBe('end');
    expect(sessionGame(s)).toBe('g1');
  });

  it('counts a block once, and only its own', () => {
    startSession({ games: [], wonAtStart: 0, onceAtStart: 0 }, noon);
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

  it('goes straight to the game with nothing due, and ends with no game', () => {
    startSession({ games: ['g1'], wonAtStart: 0, onceAtStart: 0 }, noon);
    const step = () => sessionStep(getSession(noon)!, { due: 0, block: null, reviewed: () => false });
    expect(step()).toBe('review');
    updateSession({ skipped: true }, noon);
    expect(step()).toBe('end');
    startSession({ games: [], wonAtStart: 0, onceAtStart: 0 }, noon);
    expect(step()).toBe('end');
  });

  it('another block: solving again until that block ends', () => {
    startSession({ games: [], wonAtStart: 0, onceAtStart: 0 }, noon);
    const first = block({ attempts: [attempt(true)], stage: 'summary' });
    recordSessionBlock(first, noon);
    const step = (due: number, b: Block | null) => sessionStep(getSession(noon)!, { due, block: b, reviewed: () => true });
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
});

describe('a session block left without its summary', () => {
  it('counts once its last puzzle is done, and the session moves on', () => {
    startSession({ games: ['g1'], wonAtStart: 0, onceAtStart: 0 }, noon);
    // Ten of ten done, the summary never reached (the app closed, or Back).
    const over = block({ size: 2, attempts: [attempt(true), attempt(false)] });
    expect(sessionStep(getSession(noon)!, { due: 8, block: over, reviewed: () => false })).toBe('review');
    recordSessionBlock(over, noon);
    expect(sessionSolved(getSession(noon)!)).toEqual({ solved: 1, tried: 2 });
  });

  it('counts what was done when another block takes its place half done', () => {
    startSession({ games: ['g1'], wonAtStart: 0, onceAtStart: 0 }, noon);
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
