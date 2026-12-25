import { describe, expect, it } from 'vitest';
import { parseSquare } from 'chessops/util';
import { playSan, posFromFen, startPos } from '../lib/chess';
import {
  agreement,
  clearWinPawns,
  expectedAt,
  isForcing,
  isThrownWin,
  kindOf,
  kindsOver,
  KINDS,
  middlegameSplit,
  onLichessScale,
  ratingIn,
  settle,
  tagKind,
  tellGameSlips,
  tellSlip,
  type SlipFacts,
} from '../lib/slipKinds';
import type { Score } from '../lib/review';
import type { Slip } from '../lib/winback';

const cp = (n: number): Score => ({ cp: n });
const at = (fen: string) => posFromFen(fen)!;

// White: Kg1 Qd2 Nc3, pawns a2 f2 g2 h2. Black: Kg8 Qe7 Bb4, pawns a7 f7 g7 h7. The knight on c3 is pinned on
// nothing but held only by the queen: move the queen away and …Bxc3 wins it.
const HANGS = at('6k1/p3qppp/8/8/1b6/2N5/P2Q1PPP/6K1 w - - 0 1');
// White: Kg1 Nd5, pawns a2 b2 g2 h2. Black: Ke8 Ra8, pawns a7 b7 g7 h7. Nc7+ forks the king and the rook.
const FORK = at('r3k3/pp4pp/8/3N4/8/8/PP4PP/6K1 w - - 0 1');
// 1.e4 e5 2.Nf3 Nc6: a quiet position.
const QUIET = at('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');

const facts = (f: Partial<SlipFacts> & Pick<SlipFacts, 'before' | 'played'>): SlipFacts => ({ base: 0, evalBefore: cp(50), evalAfter: cp(-150), ...f });

describe('material along a line', () => {
  it('counts an exchange once it is over, and a capture left at the end of the line', () => {
    // a3 Bxc3 Qxc3 Qe2: a bishop for a knight.
    expect(settle(HANGS, ['a2a3', 'b4c3', 'd2c3', 'e7e2'], 'white')).toEqual({ material: 0 });
    // Qd1 Bxc3 h3: a knight down.
    expect(settle(HANGS, ['d2d1', 'b4c3', 'h2h3'], 'white')).toEqual({ material: -3 });
    // Stopped in the middle of the exchange (the next move takes back): the point before it.
    expect(settle(HANGS, ['a2a3', 'b4c3', 'd2c3'], 'white', 2)).toEqual({ material: 0 });
    expect(settle(HANGS, ['e2e4'], 'white')).toBeUndefined();
  });
});

describe('telling a slip', () => {
  it('allowed their tactic: a quiet move that leaves a piece to be taken', () => {
    const f = facts({ before: HANGS, played: 'd2d1', best: 'a2a3', bestLine: ['a2a3', 'b4c3', 'd2c3', 'e7e2'], replyLine: ['b4c3', 'h2h3', 'c3e5'] });
    expect(tellSlip(f)).toBe('allowed');
  });

  it('miscalculated: a forcing move (a check) whose line loses material', () => {
    const f = facts({ before: HANGS, played: 'd2d8', best: 'a2a3', bestLine: ['a2a3', 'b4c3', 'd2c3', 'e7e2'], replyLine: ['e7d8', 'h2h3', 'b4c3'] });
    expect(tellSlip(f)).toBe('miscalc');
  });

  it('missed your tactic: the fork that stood out from the second-best move', () => {
    const f = facts({ before: FORK, played: 'h2h3', evalBefore: cp(400), evalAfter: cp(-150), best: 'd5c7', bestLine: ['d5c7', 'e8d7', 'c7a8', 'd7c8'], second: cp(0), replyLine: ['a8c8', 'd5e3'], base: -2 });
    expect(tellSlip(f)).toBe('missed');
    // Another move as good as the fork: not one to find.
    expect(tellSlip({ ...f, second: cp(380) })).toBe('unclear');
  });

  it('positional: no material between the lines, a quiet better move, others about as good', () => {
    const f = facts({ before: QUIET, played: 'h2h4', evalBefore: cp(40), evalAfter: cp(-60), best: 'f1b5', bestLine: ['f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1'], second: cp(30), replyLine: ['g8f6', 'b1c3', 'f8c5'] });
    expect(tellSlip(f)).toBe('positional');
    // The better move stood out (an only move), its cost to show later: unclear.
    expect(tellSlip({ ...f, second: cp(-120) })).toBe('unclear');
    // Without the second-best's evaluation, "others about as good" can't be told.
    expect(tellSlip({ ...f, second: null })).toBe('unclear');
  });

  it("untold without the engine's lines", () => {
    const f = facts({ before: QUIET, played: 'h2h4', best: 'f1b5', bestLine: ['f1b5', 'a7a6'] });
    expect(tellSlip(f)).toBe('untold');
    expect(tellSlip({ ...f, replyLine: ['g8f6'], bestLine: ['d2d4'] })).toBe('untold');
  });

  it('a forcing move: a check, a capture or a new threat, but taking back is not', () => {
    expect(isForcing(HANGS, 'd2d8')).toBe(true);
    expect(isForcing(HANGS, 'a2a3')).toBe(true); // attacks the bishop with a pawn
    expect(isForcing(HANGS, 'd2d1')).toBe(false);
    expect(isForcing(QUIET, 'f1b5')).toBe(false); // the knight is held by its pawns
  });

  it('a slip in the middle of an exchange: the material before it started, and taking back is the expected move', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6 Nf6? (not taking back).
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'Nf6'];
    const positions = [startPos()];
    const ucis: string[] = [];
    for (const san of sans) {
      const r = playSan(positions[positions.length - 1], san)!;
      ucis.push(r.uci);
      positions.push(r.pos);
    }
    const evals = positions.map(() => cp(0));
    const best = positions.map(() => null as string | null);
    const lines = positions.map(() => null as string[] | null);
    best[7] = 'd7c6';
    lines[7] = ['d7c6', 'e1g1', 'f7f6'];
    lines[8] = ['c6a4', 'f8e7', 'e1g1'];
    const slip: Slip = { ply: 7, value: 0.25, before: cp(0), after: cp(280), phase: 'middlegame', scramble: false, counts: true };
    const told = tellGameSlips({ positions, ucis, review: { depth: 12, analyzedAt: 0, evals, best, lines } }, [slip, { ...slip, ply: 5, phase: 'opening' }]);
    expect(told.get(7)).toBe('allowed');
    expect(told.has(5)).toBe(false);
    expect(isForcing(positions[7], 'd7c6', parseSquare('c6'))).toBe(false);
    expect(isForcing(positions[7], 'd7c6')).toBe(true);
  });
});

describe('a thrown win depends on your rating', () => {
  it('reads the clear-win line off the rating bands', () => {
    expect(clearWinPawns(1200)).toBe(5);
    expect(clearWinPawns(1550)).toBe(5);
    expect(clearWinPawns(2150)).toBeCloseTo(4.1);
    expect(clearWinPawns(2300)).toBeCloseTo(3.95);
    expect(clearWinPawns(2900)).toBe(3.2);
    expect(clearWinPawns(undefined)).toBe(3);
    // 75% on your rating's curve exactly at the line.
    expect(expectedAt(cp(410), 'white', 2150)).toBeCloseTo(75, 5);
    expect(expectedAt(cp(-410), 'black', 2150)).toBeCloseTo(75, 5);
    expect(expectedAt({ mate: -3 }, 'black')).toBe(100);
  });

  it('+4.5 is clearly winning at 2300 but not at 1200; +3.5 at 2700 but not at 2000', () => {
    expect(isThrownWin(cp(450), cp(100), 'white', 2300)).toBe(true);
    expect(isThrownWin(cp(450), cp(100), 'white', 1200)).toBe(false);
    expect(isThrownWin(cp(350), cp(100), 'white', 2700)).toBe(true);
    expect(isThrownWin(cp(350), cp(100), 'white', 2000)).toBe(false);
    // Still clearly winning after the move: not thrown.
    expect(isThrownWin(cp(900), cp(500), 'white', 2700)).toBe(false);
    // From Black's side, and from a mate.
    expect(isThrownWin(cp(-600), cp(-150), 'black', 1500)).toBe(true);
    expect(isThrownWin({ mate: 4 }, cp(200), 'white', 1500)).toBe(true);
  });

  it("puts Chess.com ratings on Lichess's scale", () => {
    expect(onLichessScale(1200, 'chesscom')).toBe(1555);
    expect(onLichessScale(1300, 'chesscom')).toBe(1620);
    expect(onLichessScale(1500, 'lichess')).toBe(1500);
    expect(onLichessScale(600, 'chesscom')).toBeLessThan(1290);
    expect(ratingIn({ userColor: 'black', whiteElo: 2000, blackElo: 1200, source: 'chesscom' })).toBe(1555);
    expect(ratingIn({ userColor: 'white', source: 'otb' })).toBeUndefined();
  });

  it('a thrown win overrides how it went', () => {
    expect(kindOf({ before: cp(700), after: cp(0) }, 'allowed', 'white', 1500)).toBe('thrown');
    expect(kindOf({ before: cp(100), after: cp(-200) }, 'allowed', 'white', 1500)).toBe('allowed');
  });
});

const slip = (ply: number, value: number, before = cp(0), after = cp(-200), phase: Slip['phase'] = 'middlegame', scramble = false): Slip => ({ ply, value, before, after, phase, scramble, counts: !scramble });

describe("the middlegame's split", () => {
  it('sums the kinds in their order, leaves out other phases and time trouble, and finds the newest thrown win', () => {
    const newer = { id: 'b', you: 'white' as const, rating: 1500, slips: [slip(31, 0.3), slip(41, 0.4, cp(700), cp(0)), slip(51, 0.2, cp(0), cp(-200), 'endgame')], told: new Map([[31, 'positional' as const], [41, 'allowed' as const]]) };
    const older = { id: 'a', you: 'white' as const, slips: [slip(21, 0.25), slip(23, 0.15), slip(25, 0.5, cp(0), cp(-500), 'middlegame', true), slip(27, 0.3, cp(900), cp(0))], told: new Map([[21, 'allowed' as const]]) };
    const { parts, thrown } = middlegameSplit([newer, older]);
    expect(parts.map((p) => p.kind)).toEqual(KINDS.filter((k) => ['allowed', 'thrown', 'positional', 'untold'].includes(k)));
    expect(parts.find((p) => p.kind === 'thrown')).toMatchObject({ value: 0.7, count: 2 });
    expect(parts.find((p) => p.kind === 'untold')).toMatchObject({ value: 0.15, count: 1 });
    expect(thrown).toEqual({ gameId: 'b', ply: 41 });
  });
});

describe('against your own tags', () => {
  it('maps the reasons that clearly say how it went', () => {
    expect(tagKind({ why: 'defence' })).toBe('allowed');
    expect(tagKind({ why: 'calc' })).toBe('miscalc');
    expect(tagKind({ why: 'short' })).toBe('miscalc');
    expect(tagKind({ why: 'unseen' })).toBeUndefined();
    expect(tagKind({ why: 'eval' })).toBeUndefined();
    expect(tagKind({ miss: 'unseen', card: 'best' })).toBe('missed');
    expect(tagKind({ miss: 'unseen', card: 'punish' })).toBe('allowed');
    expect(tagKind({ miss: 'calc', card: 'punish' })).toBeUndefined();
    expect(tagKind({ miss: 'unseen' })).toBeUndefined();
    // The review's reason first.
    expect(tagKind({ why: 'defence', miss: 'unseen', card: 'best' })).toBe('allowed');
    expect(tagKind({ why: 'rushed', miss: 'unseen', card: 'best' })).toBe('missed');
  });

  it('counts the tagged moments, a thrown win by how it went, unclear as a miss, untold left out', () => {
    expect(
      agreement([
        { kind: 'allowed', tag: 'allowed' },
        { kind: 'miscalc', tag: 'allowed' },
        { kind: 'thrown', how: 'missed', tag: 'missed' },
        { kind: 'unclear', tag: 'missed' },
        { kind: 'untold', tag: 'allowed' },
        { kind: 'thrown', how: 'untold', tag: 'allowed' },
        { kind: 'positional' },
      ]),
    ).toEqual({ agree: 2, tagged: 4 });
  });

  it('over your games: your tags at each slip, your usual rating for a game without one', () => {
    const games = [
      { game: { id: 'x', userColor: 'white' as const, source: 'lichess' as const, whiteElo: 1500, thinking: { '31': { reason: 'defence' as const }, '33': { reason: 'calc' as const, dropped: true } } }, points: { slips: [slip(31, 0.3), slip(33, 0.2)] }, told: new Map([[31, 'allowed' as const], [33, 'miscalc' as const]]) },
      { game: { id: 'y', userColor: 'white' as const, source: 'otb' as const }, points: { slips: [slip(21, 0.4, cp(700), cp(0))] }, told: new Map([[21, 'missed' as const]]) },
      { game: { id: 'z', userColor: 'black' as const, source: 'chesscom' as const, blackElo: 1200 }, points: { slips: [slip(11, 0.2, cp(0), cp(200))] }, told: new Map() },
    ];
    const cards = new Map([['g:y:21', { reason: 'unseen' as const, game: { kind: 'best' as const } }]]);
    const k = kindsOver(games as never, (id) => cards.get(id) as never);
    // Ratings 1500 and 1555 (Chess.com 1200): the usual one is the upper middle, 1555 — a thrown win at +7 there.
    expect(k.rating).toBe(1555);
    expect(k.parts.find((p) => p.kind === 'thrown')?.count).toBe(1);
    expect(k.agreement).toEqual({ agree: 2, tagged: 2 });
  });
});
