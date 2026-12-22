import { describe, expect, it } from 'vitest';
import {
  afterAnswer,
  capturesIn,
  currentLevel,
  isDue,
  judgeCandidate,
  levelOf,
  mainTimeClass,
  minuteOptions,
  minutesFor,
  passedFen,
  pickSession,
  scoreMove,
  stableDepth,
  type TestCard,
} from '../lib/positionTests';
import { posFromFen } from '../lib/chess';

// A Carlsbad middlegame, White to move (quiet: no captures hanging).
const CARLSBAD = 'r1bq1rk1/pp1nbppp/2p2n2/3p2B1/3P4/2NBP3/PPQ2PPP/R3K1NR w KQ - 4 9';

describe('choosing test positions', () => {
  const pos = posFromFen(CARLSBAD)!;
  it('takes a quiet best move that stands out, in a position not decided', () => {
    // Nge2 (quiet) 0.6 ahead of the second best.
    expect(judgeCandidate(pos, [{ moves: ['g1e2', 'f8e8', 'e1g1'], cp: 40 }, { moves: ['g1f3', 'f8e8'], cp: -20 }])).toEqual({ ok: true, kind: 'quiet' });
  });
  it('leaves out several moves about as good, decided positions, and captures', () => {
    expect(judgeCandidate(pos, [{ moves: ['g1e2'], cp: 40 }, { moves: ['g1f3'], cp: 35 }]).why).toBe('no-gap');
    expect(judgeCandidate(pos, [{ moves: ['g1e2'], cp: 420 }, { moves: ['g1f3'], cp: 100 }]).why).toBe('decided');
    expect(judgeCandidate(pos, [{ moves: ['g1e2'], mate: 5 }, { moves: ['g1f3'], cp: 100 }]).why).toBe('decided');
    // Bxf6 takes: not a quiet move.
    expect(judgeCandidate(pos, [{ moves: ['g5f6', 'e7f6'], cp: 60 }, { moves: ['g1f3'], cp: -20 }]).why).toBe('not-quiet');
    // A quiet first move but a capture soon in its line.
    expect(judgeCandidate(pos, [{ moves: ['g1e2', 'f8e8', 'g5f6'], cp: 60 }, { moves: ['g1f3'], cp: -20 }]).why).toBe('not-quiet');
    expect(judgeCandidate(pos, [{ moves: ['g1e2'], cp: 40 }]).why).toBe('lines');
  });
  it('knows a threat: passing would give a lot away', () => {
    // White to move, and passing would be −2: a threat to meet (even when the answer captures).
    expect(judgeCandidate(pos, [{ moves: ['g5f6'], cp: 60 }, { moves: ['g1f3'], cp: -20 }], { cp: -200 })).toEqual({ ok: true, kind: 'threat' });
    // Passing costs little: no threat, and the capture still isn't quiet.
    expect(judgeCandidate(pos, [{ moves: ['g5f6'], cp: 60 }, { moves: ['g1f3'], cp: -20 }], { cp: 30 }).why).toBe('not-quiet');
  });
  it('passes the move for the threat check, except in check', () => {
    expect(passedFen(pos)!.split(' ')[1]).toBe('b');
    expect(passedFen(posFromFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')!)).toBeUndefined();
    expect(capturesIn(pos, ['g1e2', 'f8e8'])).toBe(false);
    expect(capturesIn(pos, ['g5f6'])).toBe(true);
  });
  it('rates difficulty by the depth the best move settled at', () => {
    expect(stableDepth([{ depth: 1, move: 'a' }, { depth: 2, move: 'b' }, { depth: 3, move: 'b' }])).toBe(2);
    expect(stableDepth([])).toBeUndefined();
    expect(levelOf(3)).toBe(1);
    expect(levelOf(9)).toBe(3);
    expect(levelOf(14)).toBe(5);
    expect(levelOf(undefined)).toBe(3);
  });
});

describe('scoring your move', () => {
  it('uses Lichess’s lines against Stockfish’s best', () => {
    expect(scoreMove({ cp: 30 }, { cp: 20 }, 'white').verdict).toBe('good');
    expect(scoreMove({ cp: 30 }, { cp: -60 }, 'white').verdict).toBe('inaccuracy');
    expect(scoreMove({ cp: -30 }, { cp: 200 }, 'black').verdict).toBe('blunder');
  });
});

describe('misses come back spaced', () => {
  const card: TestCard = { id: 't:x', source: 'strong', fen: CARLSBAD, attempts: [], step: 0, streak: 0, due: 0, createdAt: 0 };
  const at = new Date(2026, 0, 10, 15).getTime();
  const DAY = 86_400_000;
  const att = (good: boolean, t = at) => ({ at: t, san: 'Nge2', verdict: good ? ('good' as const) : ('mistake' as const), loss: good ? 1 : 12, seconds: 60 });
  it('is done when answered well the first time', () => {
    expect(afterAnswer(card, att(true)).retired).toBe(true);
  });
  it('comes back tomorrow after a miss, then 3 days later, then done after two good answers', () => {
    const missed = afterAnswer(card, att(false));
    expect(missed.retired).toBe(false);
    expect(missed.due).toBe(new Date(2026, 0, 11).getTime());
    expect(isDue(missed, at)).toBe(false);
    expect(isDue(missed, missed.due + 1)).toBe(true);
    const once = afterAnswer(missed, att(true, missed.due + 1000));
    expect(once.retired).toBe(false);
    expect(once.due).toBe(new Date(2026, 0, 11).getTime() + 3 * DAY);
    expect(afterAnswer(once, att(true, once.due + 1000)).retired).toBe(true);
    // Missed again: tomorrow again.
    expect(afterAnswer(once, att(false, once.due + 1000)).step).toBe(0);
  });
  it('asks a position you added until you answer it', () => {
    expect(isDue({ ...card, source: 'own' })).toBe(true);
    expect(isDue(card)).toBe(false);
  });
});

describe('difficulty and sessions', () => {
  it('keeps you at 60–80%: up after more than 80% good, down under 60%', () => {
    expect(currentLevel([])).toBe(3);
    expect(currentLevel([true, true, true, true, true])).toBe(4);
    expect(currentLevel([true, true, true, true, false])).toBe(3); // 80%: stays
    expect(currentLevel([false, false, true, false, false])).toBe(2);
    expect(currentLevel(Array(30).fill(true))).toBe(5);
    expect(currentLevel(Array(30).fill(false))).toBe(1);
  });
  it('puts the misses back first, about one threat in five, both kinds of source, near your level', () => {
    const item = (key: string, source: 'mistake' | 'strong', level: number, threat = false) => ({ key, source, level, threat });
    const pool = [
      item('s1', 'strong', 3),
      item('s2', 'strong', 5),
      item('s3', 'strong', 3),
      item('m1', 'mistake', 3),
      item('m2', 'mistake', 1),
      item('t1', 'strong', 3, true),
      item('t2', 'strong', 3, true),
      item('done', 'strong', 3),
    ];
    const due = [item('d1', 'strong', 3), item('d2', 'mistake', 3), item('d3', 'strong', 3)];
    const s = pickSession(due, pool, 3, new Set(['done']));
    expect(s).toHaveLength(6);
    const keys = s.map((x) => x.key);
    expect(keys).toContain('d1');
    expect(keys).toContain('d2');
    expect(keys).not.toContain('d3');
    expect(keys).not.toContain('done');
    expect(s.filter((x) => x.threat)).toHaveLength(1);
    expect(s.some((x) => x.source === 'mistake' && x.key !== 'd2')).toBe(true);
    // Nearest the level: s2 (level 5) is left out for level-3 ones.
    expect(keys).not.toContain('s2');
  });
  it('times a position from your main time control, with shorter ones on offer', () => {
    expect(minutesFor('classical')).toBe(15);
    expect(minutesFor('rapid')).toBe(5);
    expect(minutesFor('blitz')).toBe(1);
    expect(minuteOptions(5)).toEqual([5, 3, 2, 1]);
    expect(mainTimeClass([{ timeClass: 'blitz' }, { timeClass: 'rapid' }, { timeClass: 'rapid' }])).toBe('rapid');
  });
});

describe('partial credit for suite positions', () => {
  it('turns points into a verdict and a session score', async () => {
    const { stsVerdict, sessionScore } = await import('../lib/positionTests');
    expect(stsVerdict(100)).toBe('good');
    expect(stsVerdict(70)).toBe('good');
    expect(stsVerdict(46)).toBe('inaccuracy');
    expect(stsVerdict(20)).toBe('mistake');
    expect(stsVerdict(0)).toBe('blunder');
    expect(sessionScore([{ verdict: 'good' }, { verdict: 'mistake' }, { verdict: 'inaccuracy', points: 46 }, { verdict: 'good', points: 100 }])).toBeCloseTo(2.46);
  });
});
