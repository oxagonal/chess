import { describe, expect, it } from 'vitest';
import { posFromFen } from '../lib/chess';
import { againAt, againHere, countKinds, earlierHere, leanCount, leanOf, leanSays, leansNext, mistakesIn, motifOf, wishLean, wishOn, wishWaits, withWish, type Before, type Wish } from '../lib/slipPattern';
import { momentFrom, momentPath } from '../lib/momentLink';
import { replayOf } from '../lib/winback';
import type { StoredGame } from '../lib/types';

const at = (fen: string) => posFromFen(fen)!;

describe('what the first move of a line does', () => {
  it('takes a piece for free', () => {
    // The knight on e5 has no defender.
    expect(motifOf(at('4k3/8/8/4n3/8/8/4R3/4K3 w - - 0 1'), ['e2e5'])).toBe('hanging');
    // (Defended by a pawn, a rook for a knight isn't free.)
    expect(motifOf(at('4k3/8/3p4/4n3/8/8/4R3/4K3 w - - 0 1'), ['e2e5', 'd6e5'])).toBeUndefined();
  });
  it('attacks two things at once, and wins one', () => {
    expect(motifOf(at('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1'), ['d5c7', 'e8d8', 'c7a8'])).toBe('fork');
    // (The same check with nothing won along the line isn't one.)
    expect(motifOf(at('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1'), ['d5c7', 'e8d8'])).toBeUndefined();
  });
  it('mates, in the line or past it by the evaluation', () => {
    expect(motifOf(at('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'), ['a1a8'])).toBe('mate');
    expect(motifOf(at('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'), ['a1b1'], { mate: 3 })).toBe('mate');
    expect(motifOf(at('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'), ['a1b1'], { mate: -3 })).toBeUndefined();
  });
  it('starts with a check that wins something later', () => {
    // Rook check, the king steps aside, and the rook behind it falls.
    expect(motifOf(at('7r/8/8/4k3/8/8/8/K6Q w - - 0 1'), ['h1e1', 'e5d6', 'e1h1'])).toBeUndefined();
    expect(motifOf(at('4r3/4k3/8/8/8/8/8/K2R4 w - - 0 1'), ['d1e1', 'e7d7', 'e1e8'])).toBe('check');
  });
});

describe('your mistakes in a game', () => {
  // 1.e4 e5 2.Nf3 Nc6 3.Nxe5: the knight goes for a pawn.
  const game = {
    id: 'x',
    sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Nxe5', 'Nxe5'],
    userColor: 'white',
    review: {
      depth: 10,
      analyzedAt: 1,
      complete: true,
      evals: [{ cp: 30 }, { cp: 30 }, { cp: 30 }, { cp: 30 }, { cp: 30 }, { cp: -350 }, { cp: -350 }],
      best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'c6e5', 'd2d4'],
      second: [{ cp: 25 }, { cp: 35 }, { cp: 25 }, { cp: 35 }, { cp: 25 }, { cp: -20 }, { cp: -360 }],
      lines: [null, null, null, null, ['f1b5', 'a7a6', 'b5a4'], ['c6e5', 'd2d4', 'e5g6'], ['d2d4', 'e5g6']],
    },
  } as unknown as StoredGame;
  it('says what the move that punished it did', () => {
    const [m, ...more] = mistakesIn(game, replayOf(game));
    expect(more).toEqual([]);
    // (3.Nxe5 took something: a line of yours that lost, so it has no pattern.)
    expect(m).toEqual({ ply: 4, how: 'miscalc', phase: 'middlegame' });
  });
  it('goes by your own answer where the lines can’t tell, and isn’t an opening mistake once a side is clearly ahead', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 d6 5.h3 b5: 5.h3 costs, with nothing won or lost along the lines.
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'h3', 'b5'];
    const at = (from: number, thinking?: StoredGame['thinking'], cost = 160) => {
      const g = {
        id: 'y',
        sans,
        userColor: 'white',
        thinking,
        review: {
          depth: 10,
          analyzedAt: 1,
          complete: true,
          evals: [...sans, ''].map((_, i) => ({ cp: i > 8 ? from - cost : from })),
          best: sans.map((_, i) => (i === 8 ? 'e1g1' : i === 9 ? 'g8f6' : null)),
          second: sans.map((_, i) => (i === 8 ? { cp: from - 10 } : i === 9 ? { cp: from - 150 } : null)),
          lines: sans.map((_, i) => (i === 8 ? ['e1g1', 'g8f6', 'f1e1'] : i === 9 ? ['g8f6', 'e1g1', 'f8e7'] : null)),
        },
      } as unknown as StoredGame;
      return mistakesIn(g, { ...replayOf(g), division: { middle: 30 } });
    };
    expect(at(40)).toEqual([{ ply: 8, how: 'positional', phase: 'opening' }]);
    expect(at(-300, undefined, 300)[0].phase).toBe('middlegame');
    expect(at(40, { 8: { reason: 'defence' } })[0].how).toBe('allowed');
    expect(at(40, { 8: { reason: 'rushed' } })[0].how).toBe('positional');
    expect(at(40, { 8: { reason: 'defence', dropped: true } })[0].how).toBe('positional');
    // (Where the lines do tell, they go first.)
    expect(mistakesIn({ ...game, thinking: { 4: { reason: 'eval' } } }, replayOf(game))[0].how).toBe('miscalc');
  });
  it('leaves out the other side, and time trouble', () => {
    expect(mistakesIn({ ...game, userColor: 'black' }, replayOf(game))).toEqual([]);
    expect(mistakesIn({ ...game, clocks: [60, 60, 5, 60, 4, 60] }, replayOf(game))).toEqual([]);
  });
});

describe('a mistake made before', () => {
  const b = (gameId: string, playedAt: number): Before => ({ gameId, ply: 10, playedAt, what: '' });
  it('is said from the third time on, with the latest three linked', () => {
    expect(againAt('allowed:hanging', [b('a', 1)])).toBeUndefined();
    expect(againAt('allowed:hanging', [b('a', 1), b('b', 2)])?.says).toBe("You've hung a piece before");
    const many = againAt('allowed:fork', [b('a', 1), b('d', 4), b('b', 2), b('c', 3)])!;
    expect(many.says).toBe("You've walked into a fork before");
    expect(many.links.map((x) => x.gameId)).toEqual(['d', 'c', 'b']);
    expect(againAt(undefined, [b('a', 1), b('b', 2)])).toBeUndefined();
  });
  it('says so when it happened earlier in the same game, from the second time', () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4 a6 4.Nc3 b5 5.Nf3: Qxf7# missed on moves 4 and 5.
    const mate = (i: number) => i === 6 || i === 8;
    const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'a6', 'Nc3', 'b5', 'Nf3', 'g6'];
    const plies = [...sans, ''].map((_, i) => i);
    const game = {
      id: 'x',
      sans,
      userColor: 'white',
      review: {
        depth: 10,
        analyzedAt: 1,
        complete: true,
        evals: plies.map((i) => (mate(i) ? { mate: 1 } : { cp: 10 })),
        best: plies.map((i) => (mate(i) ? 'h5f7' : null)),
        second: plies.map(() => ({ cp: 0 })),
        lines: plies.map((i) => (mate(i) ? ['h5f7'] : i === 7 ? ['g7g6'] : i === 9 ? ['g7g6'] : null)),
      },
    } as unknown as StoredGame;
    const mistakes = mistakesIn(game, replayOf(game));
    expect(mistakes).toEqual([
      { ply: 6, how: 'missed', pattern: 'missed:mate', phase: 'middlegame' },
      { ply: 8, how: 'missed', pattern: 'missed:mate', phase: 'middlegame' },
    ]);
    expect(earlierHere(mistakes, 6)).toEqual([]);
    expect(earlierHere(mistakes, 8)).toEqual([6]);
    // (A mistake of another kind in between isn't the same one, nor is one without a pattern.)
    expect(earlierHere([{ ply: 2, how: 'missed', phase: 'opening', pattern: 'missed:fork' }, { ply: 4, how: 'positional', phase: 'opening' }, ...mistakes], 8)).toEqual([6]);
    expect(earlierHere([{ ply: 2, how: 'positional', phase: 'opening' }, { ply: 4, how: 'positional', phase: 'opening' }], 4)).toEqual([]);
    expect(againHere('missed:mate', [])).toBeUndefined();
    expect(againHere('missed:mate', [b('x', 1)])).toMatchObject({ over: 'game', says: 'You missed a mate earlier this game too' });
  });
  it('links to the moment, and back', () => {
    const back = { gameId: 'lichess:ab~c', ply: 30, today: true };
    const { path, query } = momentPath('chesscom:1', 12, back);
    expect(path).toBe('games/chesscom%3A1');
    expect(query.ply).toBe('12');
    expect(momentFrom(query.back)).toEqual(back);
    expect(momentFrom('nothing')).toBeUndefined();
  });
});

describe('a few puzzles after a mistake made before', () => {
  const day = 86_400_000;
  const mate = (from: string, at: number): Wish => ({ from, pattern: 'missed:mate', at });
  const solved = (angle: string, startedAt: number) => ({ angle, startedAt });
  it('is asked once a moment, and once while the kind is on its way', () => {
    const one = withWish([], mate('a|10', 100), [])!;
    expect(one).toHaveLength(1);
    expect(withWish(one, mate('a|10', 200), [])).toBeUndefined();
    expect(withWish(one, mate('b|10', 200), [])).toBeUndefined();
    // All three done: another moment asks again, this one doesn't.
    const done = [110, 120, 130].map((t) => solved('mate', t));
    expect(withWish(one, mate('b|10', 200), done)).toHaveLength(2);
    expect(withWish(one, mate('a|10', 200), done)).toBeUndefined();
    // Another kind goes beside it; a check that wins has no theme of its own.
    expect(withWish(one, { from: 'b|4', pattern: 'allowed:fork', at: 200 }, [])).toHaveLength(2);
    expect(withWish(one, { from: 'b|4', pattern: 'missed:check', at: 200 }, [])).toBeUndefined();
  });
  it('leans the next block until three are done, or a month is over', () => {
    const wishes: Wish[] = [mate('a|10', 100), { from: 'b|4', pattern: 'allowed:hanging', at: 150 }];
    expect(wishLean(wishes, [solved('mate', 50), solved('mix', 120)], 200)).toMatchObject({ theme: 'mate', left: 3 });
    expect(wishLean(wishes, [solved('mate', 120)], 200)).toMatchObject({ theme: 'mate', left: 2 });
    const done = [110, 120, 130].map((t) => solved('mate', t));
    expect(wishLean(wishes, done, 200)).toMatchObject({ theme: 'defensiveMove', left: 3 });
    expect(wishOn(wishes, 'missed:mate', done, 200)).toBe(false);
    expect(wishOn(wishes, 'allowed:fork', done, 200)).toBe(true);
    expect(wishLean(wishes, [], 200 + 31 * day)).toBeUndefined();
  });
  it('says so before a block, and never more than are left', () => {
    const lean = wishLean([mate('a|10', 100)], [], 200)!;
    expect(leanSays(lean, 10)).toBe('3 new ones are mates: in your games you missed a mate again.');
    expect(leanSays({ ...lean, left: 1 }, 10)).toBe('1 new one is a mate: in your games you missed a mate again.');
    expect(leanSays(lean, 1)).toBeUndefined();
    // (With a run picked: a run mixes nothing in.)
    expect(wishWaits(lean)).toBe('3 mates');
    expect(wishWaits({ ...lean, left: 1 })).toBe('1 mate');
    expect(wishWaits(undefined)).toBeUndefined();
  });
});

describe('which way new puzzles lean', () => {
  it('goes by what you do more than miss your own tactics', () => {
    expect(leanOf({ allowed: 20, missed: 10, miscalc: 5 })?.theme).toBe('defensiveMove');
    expect(leanOf({ allowed: 5, missed: 8, miscalc: 14 })?.theme).toBe('long');
    // Missing your own: every puzzle trains that. Too few to say: neither.
    expect(leanOf({ allowed: 10, missed: 20, miscalc: 5 })).toBeUndefined();
    expect(leanOf({ allowed: 10, missed: 2, miscalc: 1 })).toBeUndefined();
    expect(countKinds([{ how: 'allowed' }, { how: 'allowed' }, { how: 'positional' }, { how: 'missed' }])).toEqual({ allowed: 2, missed: 1, miscalc: 0 });
  });
  it('is about a third of the new ones, never the first, and catches up', () => {
    expect([0, 1, 2, 5, 8, 10].map(leanCount)).toEqual([0, 0, 1, 2, 3, 3]);
    let leaned = 0;
    const order = Array.from({ length: 8 }, (_, i) => (leansNext(i, leaned) ? (leaned++, 'L') : '.')).join('');
    expect(order).toBe('.L..L..L');
    // The theme's puzzles came late: the next new one takes the place.
    expect(leansNext(3, 0)).toBe(true);
  });
  it('says how many and why', () => {
    const lean = leanOf({ allowed: 20, missed: 10, miscalc: 5 })!;
    expect(leanSays(lean, 8)).toBe('3 of the new ones are defensive: in your games you allow more tactics than you miss.');
    expect(leanSays(lean, 2)).toBe('1 of the new ones is defensive: in your games you allow more tactics than you miss.');
    expect(leanSays(lean, 1)).toBeUndefined();
  });
});
