import { describe, expect, it } from 'vitest';
import { CORE_DRILLS, ENDGAME_DRILLS, methodChoices } from '../data/endgames';
import { afterTry, BEST_DEFENSE, clockFor, fmtClock, moverScore, newProgress, pickOpponentMove, practicalByTablebase, practicalVerdict, REVIEW_DAYS, slipMargin, timedNow, evalFor } from '../lib/endgame';
import { clockAt, endedBy, endgameStats, endgamesMatter, findPractical, fmtSeconds } from '../lib/endgameGames';
import { normalizeFen, parseLine, parsePositionInput, positionOf, videoTime } from '../lib/endgameInput';

const DAY = 86_400_000;
// A rook ending with pawns: 11 pieces, more than the tablebase knows.
const ROOKS = 'r5k1/5ppp/8/8/8/8/P4PPP/R5K1 w - - 0 1';

describe('practical endgames: judged by the result', () => {
  it('a win is done once clearly won for two replies, slips once the edge is gone or it turns', () => {
    expect(practicalVerdict([300, 520], 'win', 2)).toBeUndefined();
    expect(practicalVerdict([300, 520, 610], 'win', 3)?.result).toBe('done');
    expect(practicalVerdict([300, 60, 50, 70], 'win', 4)?.result).toBe('slipped');
    // (Three under the bar in a row: two isn't enough.)
    expect(practicalVerdict([300, 60, 50], 'win', 3)).toBeUndefined();
    expect(practicalVerdict([300, 60, 150], 'win', 3)).toBeUndefined();
    expect(practicalVerdict([100, -400, -500], 'win', 3)?.why).toBe('It’s turned against you (−5.0).'.replace('’', "'"));
    // From White's side, like every evaluation: the same verdict as Black reads +5.0.
    expect(practicalVerdict([100, -400, -500], 'win', 3, 'black')?.why).toBe("It's turned against you (+5.0).");
    expect(practicalVerdict([300, 10_000, 10_000], 'win', 3)?.why).toMatch(/forced mate/);
  });
  it('a draw is held after 20 moves about level, slips once clearly lost', () => {
    expect(practicalVerdict([-50, -80], 'draw', 19)).toBeUndefined();
    expect(practicalVerdict([-50, -80], 'draw', 20)?.result).toBe('done');
    expect(practicalVerdict([-50, -400], 'draw', 20)?.result).toBeUndefined();
    expect(practicalVerdict([-50, -400, -350], 'draw', 5)?.result).toBe('slipped');
  });
  it('down to 7 pieces, the tablebase settles it; evaluations are read as yours', () => {
    expect(practicalByTablebase('win', 'win')?.result).toBe('done');
    expect(practicalByTablebase('draw', 'win')?.result).toBe('slipped');
    expect(practicalByTablebase('draw', 'draw')?.result).toBe('done');
    expect(practicalByTablebase('loss', 'draw')?.why).toMatch(/lost/);
    expect([evalFor({ cp: 120 }, 'black'), evalFor({ mate: -3 }, 'black'), evalFor({ mate: 2 }, 'white')]).toEqual([-120, 10_000, 10_000]);
  });
});

describe('the opponent in a practical endgame', () => {
  // Black to move: recapture the rook (−0.4 for Black, i.e. White +0.4), a small slip, or leave the rook (lost).
  const cands = [
    { uci: 'b6a5', eval: { cp: 40 } },
    { uci: 'g1f2', eval: { cp: 120 } },
    { uci: 'b6b5', eval: { cp: 900 } },
  ];
  it('at its best, the most testing move every time', () => {
    for (const r of [0, 0.5, 0.99]) expect(pickOpponentMove(cands, 'black', BEST_DEFENSE, () => r)?.uci).toBe('b6a5');
  });
  it('weaker, small slips now and then, but never a hung rook', () => {
    expect(slipMargin(2000)).toBe(112.5);
    const picks = new Set<string>();
    for (let i = 0; i < 50; i++) picks.add(pickOpponentMove(cands, 'black', 2000, () => (i % 10) / 10)!.uci);
    expect([...picks].sort()).toEqual(['b6a5', 'g1f2']);
    expect(pickOpponentMove(cands, 'black', 1400, () => 0.99)?.uci).toBe('g1f2');
  });
  it('scores mates for the side to move: quicker mates and slower defeats are better', () => {
    expect(moverScore({ mate: 3 }, 'white')).toBeGreaterThan(moverScore({ mate: 8 }, 'white'));
    expect(moverScore({ mate: 8 }, 'black')).toBeGreaterThan(moverScore({ mate: 3 }, 'black'));
    expect(moverScore({ cp: 150 }, 'black')).toBe(-150);
  });
});

describe('learn it, then keep it: the clock and the longer gaps', () => {
  it('drills you know (2 clean in a row) are timed: a minute and 3 seconds a move, more for the long ones', () => {
    expect([timedNow(undefined), timedNow({ streak: 1 }), timedNow({ streak: 2 })]).toEqual([false, false, true]);
    expect([clockFor({}), clockFor({ hard: true }), clockFor({ practical: true })]).toEqual([
      { base: 60, inc: 3 },
      { base: 150, inc: 3 },
      { base: 240, inc: 3 },
    ]);
    expect([fmtClock(65_000), fmtClock(9_100), fmtClock(-5)]).toEqual(['1:05', '0:10', '0:00']);
  });
  it('past two months the gaps keep growing, up to a year', () => {
    expect(REVIEW_DAYS.slice(-3)).toEqual([60, 150, 365]);
    let p = newProgress('lucena');
    const now = 1_000 * DAY;
    for (let i = 0; i < 8; i++) p = afterTry(p, true, now);
    expect(p.step).toBe(REVIEW_DAYS.length - 1);
    expect(p.due! - now).toBeGreaterThan(300 * DAY);
    expect(afterTry(p, false, now).step).toBe(0);
  });
});

describe('the catalog: methods, core, the new drills', () => {
  it('every drill has a method, a legal position, and the core is the short list', () => {
    for (const d of ENDGAME_DRILLS) {
      expect(d.method.length, d.id).toBeGreaterThan(3);
      expect(positionOf(d.fen).error, d.id).toBeUndefined();
    }
    expect(CORE_DRILLS.map((d) => d.id)).toEqual(expect.arrayContaining(['mate-q', 'mate-r', 'lucena', 'philidor', 'vancura', 'short-side']));
    expect(CORE_DRILLS.some((d) => d.group === 'Studies' || d.id === 'mate-bn')).toBe(false);
  });
  it('the method question: the right one and two others, the same kind first', () => {
    let i = 0;
    const rnd = () => [0.1, 0.7, 0.3, 0.9, 0.5][i++ % 5];
    const lucena = ENDGAME_DRILLS.find((d) => d.id === 'lucena')!;
    const choices = methodChoices(lucena, rnd);
    expect(choices).toHaveLength(3);
    expect(new Set(choices).size).toBe(3);
    expect(choices).toContain('Build a bridge');
    const rook = new Set(ENDGAME_DRILLS.filter((d) => d.group === 'Rook endings').map((d) => d.method));
    expect(choices.every((c) => rook.has(c))).toBe(true);
  });
});

describe('endgames from your games, beyond the tablebase', () => {
  const game = (userScore: 0 | 0.5 | 1, cps: number[], userColor: 'white' | 'black' = 'white') => ({
    startFen: ROOKS,
    sans: ['Rb1', 'Rb8', 'Rc1', 'Rc8'],
    userColor,
    userScore,
    review: { evals: cps.map((cp) => ({ cp })), best: ['a1b1', 'a8b8', 'a2a4', null, null] },
  });
  it('not won from clearly winning: the move where the win stopped being simple', () => {
    const f = findPractical(game(0.5, [300, 280, 260, 60, 60]));
    expect(f).toMatchObject({ ply: 2, goal: 'win', kind: 'conversion', played: 'Rc1', best: 'a4', before: 260, after: 60 });
    expect(f!.fen.startsWith('1r4k1/')).toBe(true);
  });
  it('lost from level: where it went wrong; nothing when you won, or with your color', () => {
    expect(findPractical(game(0, [0, 0, -20, -300, -300]))).toMatchObject({ ply: 2, goal: 'draw', kind: 'hold' });
    expect(findPractical(game(1, [300, 280, 260, 60, 60]))).toBeUndefined();
    // As Black the same evaluations are good for you: no drop on your moves.
    expect(findPractical(game(0, [0, 0, -20, -300, -300], 'black'))).toBeUndefined();
  });
  it('do endgames decide your games: where the biggest drop came, and winning endgames won', () => {
    const s = endgameStats([game(0.5, [300, 280, 260, 60, 60]), game(1, [300, 300, 320, 400, 500]), game(0, [0, 0, -20, -300, -300])]);
    expect(s).toMatchObject({ analyzed: 3, reached: 3, decided: 2, decidedBefore: 0, winning: 2, converted: 1 });
    expect(endgamesMatter({ analyzed: 40, reached: 30, decided: 2, decidedBefore: 18, winning: 4, converted: 4 })).toBe(false);
    expect(endgamesMatter({ analyzed: 40, reached: 30, decided: 5, decidedBefore: 10, winning: 4, converted: 4 })).toBe(true);
    expect(endgamesMatter({ analyzed: 40, reached: 30, decided: 1, decidedBefore: 10, winning: 9, converted: 5 })).toBe(true);
  });
  it('how the game ended, and your clock at the move', () => {
    expect([endedBy('resigned'), endedBy('resign'), endedBy('agreed'), endedBy('draw'), endedBy('outoftime'), endedBy(undefined)]).toEqual([
      'resigned',
      'resigned',
      'agreed',
      'agreed',
      undefined,
      undefined,
    ]);
    expect([clockAt([180, 178, 170, 165], 2), clockAt([180, 178], 1), clockAt(undefined, 4)]).toEqual([180, undefined, undefined]);
    expect([fmtSeconds(125), fmtSeconds(9.4)]).toEqual(['2:05', '0:09']);
  });
});

describe('adding a position from a video', () => {
  const FEN = '8/8/3rk3/8/3RK3/4P3/8/8 w - - 0 1';
  it('a FEN (with what it left out filled in), a Lichess link, a ?fen= link', () => {
    expect(normalizeFen('8/8/3rk3/8/3RK3/4P3/8/8 w')).toBe(FEN);
    expect(parsePositionInput('8/8/3rk3/8/3RK3/4P3/8/8 w').fen).toBe(FEN);
    expect(parsePositionInput('https://lichess.org/analysis/standard/8/8/3rk3/8/3RK3/4P3/8/8_w_-_-_0_1').fen).toBe(FEN);
    expect(parsePositionInput(`https://www.chess.com/analysis?fen=${encodeURIComponent(FEN)}`).fen).toBe(FEN);
    expect(parsePositionInput('https://youtu.be/abc').error).toMatch(/no position/);
  });
  it('a PGN from the position: its moves, without numbers, comments or side lines', () => {
    const r = parsePositionInput(`[FEN "${FEN}"]\n[SetUp "1"]\n\n1. Rxd6+ Kxd6 2. Kf5 {the key square} (2. Kd4 Ke6) Ke7 *`);
    expect(r.fen).toBe(FEN);
    expect(r.line).toEqual(['Rxd6+', 'Kxd6', 'Kf5', 'Ke7']);
    expect(parseLine(FEN, '1. Rxd6+ Kxd6 2. Kd7').error).toMatch(/Kd7/);
  });
  it('says what’s wrong with a position', () => {
    expect(parsePositionInput('hello').error).toMatch(/FEN/);
    expect(positionOf('8/8/8/8/8/8/8/K6K w - - 0 1').error).toMatch(/one king/);
    expect(positionOf('k7/8/8/8/8/8/8/K6P w - - 0 1').error).toMatch(/first or last rank/);
  });
  it('reads a video link’s time', () => {
    expect([videoTime('https://youtu.be/abc?t=754'), videoTime('https://www.youtube.com/watch?v=x&t=1h2m3s'), videoTime('https://youtu.be/abc'), videoTime(undefined)]).toEqual([
      '12:34',
      '1:02:03',
      undefined,
      undefined,
    ]);
  });
});
