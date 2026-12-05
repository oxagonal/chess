import { beforeEach, describe, expect, it } from 'vitest';
import { currentTrainSession, dropTrainSession, loadTrainSession, movesLeft, saveTrainSession, sessionSummary, type SavedTrainSession } from '../services/trainSession';

/** A tab's sessionStorage (the tests run in Node). */
class MemoryStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}

const NOW = 1_800_000_000_000;

function session(t: string, over: Partial<SavedTrainSession> = {}): SavedTrainSession {
  return {
    v: 1,
    t,
    href: `#/train?mode=review&rep=white&t=${t}`,
    mode: 'review',
    rep: 'white',
    name: 'All White chapters',
    savedAt: NOW,
    scopes: ['white'],
    queue: ['a', 'b', 'c'],
    pending: ['b', 'c'],
    notes: [],
    teach: [],
    seen: [],
    graded: [],
    answered: [['a', 'e4', false]],
    missedPos: [],
    repeat: { started: false, queue: [], round: 0, roundMissed: false },
    played: [],
    finished: false,
    ...over,
  };
}

beforeEach(() => {
  (globalThis as { sessionStorage?: unknown }).sessionStorage = new MemoryStorage();
});

describe('a session end in one line', () => {
  it('says what you missed, the same moves the cards list', () => {
    expect(sessionSummary(32, ['e4'])).toBe('32 moves, missed e4');
    expect(sessionSummary(12, [])).toBe('12 moves, all right first time');
    expect(sessionSummary(1, [])).toBe('1 move, all right first time');
    expect(sessionSummary(9, ['e4', 'Nf3'])).toBe('9 moves, missed e4 and Nf3');
    expect(sessionSummary(9, ['e4', 'Nf3', 'Bb5'])).toBe('9 moves, missed e4, Nf3 and Bb5');
    expect(sessionSummary(20, ['e4', 'Nf3', 'Bb5', 'O-O', 'Re1'])).toBe('20 moves, missed e4, Nf3, Bb5 and 2 more');
  });
});

describe('keeping your place in a session', () => {
  it('opens the same address where you were, until it is ended', () => {
    saveTrainSession(session('1'));
    expect(loadTrainSession('1', NOW)?.pending).toEqual(['b', 'c']);
    expect(currentTrainSession(NOW)).toEqual({ href: '#/train?mode=review&rep=white&t=1', label: 'Review', name: 'All White chapters', left: 2 });
    dropTrainSession('1');
    expect(loadTrainSession('1', NOW)).toBeUndefined();
    expect(currentTrainSession(NOW)).toBeUndefined();
  });

  it('offers no Resume for a finished session, though Back still shows its summary', () => {
    saveTrainSession(session('2', { finished: true, pending: [] }));
    expect(loadTrainSession('2', NOW)?.finished).toBe(true);
    expect(currentTrainSession(NOW)).toBeUndefined();
  });

  it('forgets a session left alone for half a day', () => {
    saveTrainSession(session('3'));
    expect(currentTrainSession(NOW + 11 * 3600_000)).toBeDefined();
    expect(currentTrainSession(NOW + 13 * 3600_000)).toBeUndefined();
  });

  it('keeps only the latest few sessions', () => {
    for (let i = 0; i < 9; i++) saveTrainSession(session(`s${i}`, { savedAt: NOW + i }));
    const kept = Array.from({ length: 9 }, (_, i) => !!loadTrainSession(`s${i}`, NOW + 9));
    expect(kept).toEqual([false, false, false, true, true, true, true, true, true]);
    expect(currentTrainSession(NOW + 9)?.href).toContain('t=s8');
  });

  it('counts the moves left: the queue, the rest of the line, and the misses coming back', () => {
    const line = { repId: 'white', steps: [['a', 'auto'], ['b', 'quiz'], ['x', 'auto'], ['y', 'practice']] as [string, string][], phase: 'quiz' as const, idx: 1, wrong: 0, hint: false, missed: [] };
    expect(movesLeft(session('4', { line }))).toBe(3); // b and c pending, y in the line
    expect(movesLeft(session('4', { line, missedPos: [['a', 'white', ['a']]] }))).toBe(4);
    const repeat = { started: true, queue: ['q1', 'q2'], round: 1, roundMissed: false };
    expect(movesLeft(session('4', { pending: [], repeat, line: { ...line, steps: [['a', 'auto'], ['q0', 'practice']], repeat: true } }))).toBe(3);
  });
});
