import { describe, expect, it } from 'vitest';
import { allAnswered, isDone, pickMoments, stillToAnswer, thoughtText, whysLeft } from '../lib/threeWhys';
import { mergeGame } from '../lib/syncMerge';
import type { GameReview } from '../lib/review';

describe('3×3 review', () => {
  // White's moves (0, 2, 4, 6) each give away more; Black hands it back every time.
  const review: GameReview = {
    depth: 18,
    analyzedAt: 1,
    evals: [{ cp: 0 }, { cp: -150 }, { cp: 0 }, { cp: -160 }, { cp: 0 }, { cp: -220 }, { cp: 0 }, { cp: -300 }, { cp: 0 }],
    best: ['d2d4', null, 'g1f3', null, 'b1c3', null, 'f1c4', null],
  };

  const asked = (ms: ReturnType<typeof pickMoments>) => ms.filter((m) => !m.extra).map((m) => m.ply);

  it('asks for your three costliest, and leaves the other mistakes there to open', () => {
    // Four mistakes: the cheapest (move 0) is extra.
    expect(asked(pickMoments(review, 'white'))).toEqual([2, 4, 6]);
    // One taken out: the next costliest takes its place.
    expect(asked(pickMoments(review, 'white', { '6': { dropped: true } }))).toEqual([0, 2, 4]);
    // One you pick is asked for too, without pushing out one of the three.
    expect(asked(pickMoments(review, 'white', { '1': { picked: true } }))).toEqual([1, 2, 4, 6]);
    // Writing about the extra one keeps the three as they were.
    expect(asked(pickMoments(review, 'white', { '0': { note: 'wanted the center' } }))).toEqual([0, 2, 4, 6]);
  });

  it('knows every mistake and blunder of yours, in game order — and the ones you pick or keep', () => {
    expect(pickMoments(review, 'white').map((m) => m.ply)).toEqual([0, 2, 4, 6]);
    expect(pickMoments(review, 'white')[1].best).toBe('g1f3');
    // Take one out: it stays out.
    expect(pickMoments(review, 'white', { '6': { dropped: true } }).map((m) => m.ply)).toEqual([0, 2, 4]);
    // Pick one yourself (a move the engine says little about): it joins.
    expect(pickMoments(review, 'white', { '1': { picked: true } }).map((m) => m.ply)).toEqual([0, 1, 2, 4, 6]);
    expect(pickMoments(undefined, 'white')).toEqual([]);
  });

  it('leaves out what you played in time trouble, whatever it cost, unless it’s all there is', () => {
    const clock = (at: Record<number, number>) => Array.from({ length: 8 }, (_, i) => at[i + 2] ?? 60);
    // The costliest (move 6) with 0.4 seconds left: the other three are asked, and it's there to open, with its clock.
    const ms = pickMoments(review, 'white', {}, clock({ 6: 0.4 }));
    expect(asked(ms)).toEqual([0, 2, 4]);
    expect(ms[3]).toMatchObject({ ply: 6, extra: true, clock: 0.4 });
    // Ten seconds is time enough.
    expect(asked(pickMoments(review, 'white', {}, clock({ 6: 10 })))).toEqual([2, 4, 6]);
    // Two of them: two moments are asked, no third to fill up.
    expect(asked(pickMoments(review, 'white', {}, clock({ 4: 8, 6: 0.4 })))).toEqual([0, 2]);
    // Written about before (or anyway): it's one of the three.
    expect(asked(pickMoments(review, 'white', { '6': { note: 'no time' } }, clock({ 6: 0.4 })))).toEqual([2, 4, 6]);
    // One you picked yourself is asked for too, as any other.
    expect(asked(pickMoments(review, 'white', { '6': { picked: true } }, clock({ 6: 0.4 })))).toEqual([0, 2, 4, 6]);
    // Nothing else went wrong: the costliest of them.
    expect(asked(pickMoments(review, 'white', { '0': { dropped: true } }, clock({ 2: 9, 4: 5, 6: 0.4 })))).toEqual([6]);
  });

  it('makes up three with your biggest inaccuracies in a cleaner game', () => {
    // One mistake (move 0), then three inaccuracies, the last two the bigger.
    const clean: GameReview = { ...review, evals: [{ cp: 0 }, { cp: -150 }, { cp: 0 }, { cp: -70 }, { cp: 0 }, { cp: -80 }, { cp: 0 }, { cp: -90 }, { cp: 0 }] };
    expect(pickMoments(clean, 'white').map((m) => m.ply)).toEqual([0, 4, 6]);
    // One you've written about stays, even when it isn't among the biggest.
    expect(pickMoments(clean, 'white', { '2': { note: 'wanted the center' } }).map((m) => m.ply)).toEqual([0, 2, 6]);
  });

  it('keeps the better move your answers were written about, whatever a deeper search says later', () => {
    // A deeper search now prefers another move at move 2 (g1f3 at first).
    const deeper: GameReview = { ...review, best: ['d2d4', null, 'b1c3', null, 'b1c3', null, 'f1c4', null] };
    expect(pickMoments(deeper, 'white')[1].best).toBe('b1c3');
    expect(pickMoments(deeper, 'white', { '2': { note: 'wanted the center', better: 'g1f3' } })[1].best).toBe('g1f3');
  });

  it('is done with all three whys, or skipped', () => {
    expect(isDone({ note: 'a', wrong: 'b' })).toBe(false);
    expect(isDone({ note: 'a', wrong: 'b', works: 'c' })).toBe(true);
    expect(isDone({ skipped: true })).toBe(true);
    // A reason tapped answers why it isn't ideal (the words under it are optional).
    expect(isDone({ note: 'a', reason: 'calc', works: 'c' })).toBe(true);
    expect(isDone({ note: 'a', reason: 'calc' })).toBe(false);
  });

  it('says what keeps a review from being done: its moments, then the questions of the last one', () => {
    const m = (ply: number, extra?: boolean) => ({ ply, extra }) as Parameters<typeof stillToAnswer>[0][number];
    const full = { note: 'a', reason: 'calc', works: 'c' } as const;
    expect(whysLeft(undefined)).toBe(3);
    expect(stillToAnswer([m(2), m(6), m(10)])).toBe('3 moments left');
    expect(stillToAnswer([m(2), m(6), m(10)], { '2': full, '6': { note: 'a' } })).toBe('2 moments left');
    expect(stillToAnswer([m(2), m(6), m(10)], { '2': full, '6': { note: 'a' }, '10': { skipped: true } })).toBe('2 questions left');
    // The last one in: neither what you'll do next time nor the extra moments are needed.
    expect(stillToAnswer([m(2), m(6), m(12, true)], { '2': full, '6': { ...full, next: undefined } })).toBeUndefined();
    // A clean game has nothing to answer.
    expect(stillToAnswer([])).toBeUndefined();
  });

  it('wins a slip back with all four answered, a reason tapped counting for why it is not ideal', () => {
    expect(allAnswered({ note: 'a', wrong: 'b', works: 'c', next: 'd' })).toBe(true);
    // The words under the reason are optional: the reason answers it.
    expect(allAnswered({ note: 'a', reason: 'calc', works: 'c', next: 'd' })).toBe(true);
    expect(allAnswered({ note: 'a', reason: 'calc', works: 'c' })).toBe(false);
    expect(allAnswered({ note: 'a', works: 'c', next: 'd' })).toBe(false);
    expect(allAnswered({ skipped: true })).toBe(false);
    expect(allAnswered(undefined)).toBe(false);
  });

  it('puts the whys under the move, with next time', () => {
    expect(thoughtText({ note: 'defend b4', wrong: 'too passive', works: 'wins b2 by force', next: 'look for attacking moves first' }, 'Rb8', 'Ra2')).toBe(
      "Why I played Rb8: defend b4\nWhy it's not ideal: too passive\nWhy Ra2 is better: wins b2 by force\nNext time: look for attacking moves first",
    );
    expect(thoughtText({ dropped: true }, 'Rb8')).toBeUndefined();
    expect(thoughtText({ reason: 'defence' }, 'Rb8')).toBe("Why it's not ideal: Missed their reply");
    expect(thoughtText({ reason: 'doubted' }, 'Rb8')).toBe("Why it's not ideal: Saw it, talked myself out of it");
    expect(thoughtText({ reason: 'calc', wrong: 'missed Qxb2' }, 'Rb8')).toBe("Why it's not ideal: Miscalculated. missed Qxb2");
  });

  it('keeps what you wrote on either device when they sync', () => {
    const merged = mergeGame({ id: 'g', thinking: { '12': { note: 'x' } }, modifiedAt: 9 }, { id: 'g', thinking: { '4': { wrong: 'y' } }, modifiedAt: 5 });
    expect(Object.keys(merged.thinking).sort()).toEqual(['12', '4']);
  });

  it('keeps "I left my prep on purpose" when the other device touched the game last', () => {
    expect(mergeGame({ id: 'g', prepOnPurpose: true, modifiedAt: 5 }, { id: 'g', reviewed: true, modifiedAt: 9 }).prepOnPurpose).toBe(true);
    expect(mergeGame({ id: 'g', reviewed: true, modifiedAt: 9 }, { id: 'g', prepOnPurpose: true, modifiedAt: 5 }).prepOnPurpose).toBe(true);
  });
});
