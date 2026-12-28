import { describe, expect, it } from 'vitest';
import { askedByDay, changes, gotIt, knownAt, monthFromId, monthOf, monthOffered, nextUp, stillSlips } from '../lib/month';
import { DEFAULT_SRS, grade, newCard } from '../lib/srs';

const DAY = 86_400_000;
const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime();
const dec = monthFromId('2026-12')!;
const nov = monthOf(dec.from, -1);
const log = (cardId: string, month: number, day: number, right: boolean, state = 2, hour = 12) => ({ cardId, rating: right ? 3 : 1, state, reviewedAt: at(month, day, hour) });

describe('a month', () => {
  it('is a calendar month, also over a new year', () => {
    expect([dec.days, dec.from, dec.to]).toEqual([31, at(12, 1, 0), new Date(2027, 0, 1).getTime()]);
    expect(monthOf(dec.to).id).toBe('2027-01');
    expect(nov.id).toBe('2026-11');
    expect(monthFromId('2026-13')).toBeUndefined();
  });
  it('is offered once it’s over, until looked at, for two weeks', () => {
    expect(monthOffered(at(12, 28), undefined)?.id).toBeUndefined(); // (November’s two weeks are over.)
    const jan = (d: number) => new Date(2027, 0, d, 9).getTime();
    expect(monthOffered(jan(1), '2026-11')?.id).toBe('2026-12');
    expect(monthOffered(jan(1), '2026-12')).toBeUndefined();
    expect(monthOffered(jan(16), '2026-11')).toBeUndefined();
  });
});

describe('the moves it names', () => {
  it('counts a day once, by its first answer, and never the very first ever', () => {
    const days = askedByDay([log('a', 12, 2, false), log('a', 12, 2, true, 3, 13), log('a', 12, 1, false, 0), log('a', 12, 5, true)]).get('a')!;
    expect(days.map((d) => d.right)).toEqual([false, true]);
  });
  const got = [log('a', 11, 5, false), log('a', 11, 12, false), log('a', 11, 20, false), log('a', 12, 8, false), log('a', 12, 9, true), log('a', 12, 14, true), log('a', 12, 22, true)];
  it('one you finally got: missed often, then right every time since', () => {
    expect(gotIt(askedByDay(got), dec, nov)).toEqual({ cardId: 'a', missed: 4, lastMiss: at(12, 8), right: 3 });
    // Missed again since (in January): not got after all.
    expect(gotIt(askedByDay([...got, { ...log('a', 12, 1, false), reviewedAt: dec.to + 2 * DAY }]), dec, nov)).toBeUndefined();
    // Two right answers are too few, and so is a miss a few days before the month's end.
    expect(gotIt(askedByDay(got.slice(0, -1)), dec, nov)).toBeUndefined();
    expect(gotIt(askedByDay([...got.slice(0, 3), log('a', 12, 26, false), log('a', 12, 27, true), log('a', 12, 29, true), log('a', 12, 31, true)]), dec, nov)).toBeUndefined();
  });
  it('one that still slips: missed most of its last six times, the latest in the month', () => {
    const slips = [log('b', 11, 1, false), log('b', 12, 1, false), log('b', 12, 3, true), log('b', 12, 6, false), log('b', 12, 9, true), log('b', 12, 15, false), log('b', 12, 28, false)];
    expect(stillSlips(askedByDay([...slips, log('c', 12, 4, false), log('c', 12, 6, false), log('c', 12, 10, true), log('c', 12, 20, true)]), dec)).toEqual({ cardId: 'b', missed: 4, of: 6 });
    // Right the last two times: it doesn't slip any more.
    expect(stillSlips(askedByDay([log('c', 12, 4, false), log('c', 12, 6, false), log('c', 12, 10, true), log('c', 12, 20, true)]), dec)).toBeUndefined();
  });
  it('knows a move from when its wait reached a week', () => {
    let card = newCard({ id: 'k|e4', color: 'white', fromKey: 'k', san: 'e4' }, at(11, 1));
    const logs = [];
    for (let t = at(11, 1); t < dec.to; t = card.due + 60_000) {
      logs.push({ rating: 3, reviewedAt: t });
      card = grade(card, 3, DEFAULT_SRS, t);
    }
    expect(knownAt(card, logs, [at(11, 2), dec.to], DEFAULT_SRS)).toEqual([false, true]);
    expect(knownAt({ ...card, createdAt: at(12, 5) }, [], [nov.to, dec.to], DEFAULT_SRS)).toEqual([false, true]);
  });
});

describe('what changed, and what’s next', () => {
  const n = { known: 340, puzzles: 100, solved: 66, games: 40, hung: 16 };
  it('sets each number beside the month before’s, where there’s enough of both', () => {
    expect(changes(n, { known: 212, puzzles: 50, solved: 29, games: 30, hung: 18 })).toEqual([
      { label: 'Opening moves you know well', before: '212', after: '340' },
      { label: 'New puzzles solved first time', before: '58%', after: '66%' },
      { label: 'Pieces hung, per 10 games', before: '6', after: '4' },
    ]);
    expect(changes({ ...n, puzzles: 12 }, { puzzles: 0, solved: 0, games: 3, hung: 9 })).toEqual([
      { label: 'Opening moves you know well', before: undefined, after: '340' },
      { label: 'Pieces hung, per 10 games', before: undefined, after: '4' },
    ]);
  });
  it('names the study topic that cost the most, also behind tactics', () => {
    expect(nextUp({ endgames: 0.6, tactics: 0.5, positional: 0.2 })).toMatchObject({ top: 'endgames', topic: 'endgames' });
    expect(nextUp({ endgames: 0.3, tactics: 0.9 })).toMatchObject({ top: 'tactics', topic: 'endgames' });
    expect(nextUp({ tactics: 0.9 })?.topic).toBeUndefined();
    expect(nextUp({ endgames: 0.1 })).toBeUndefined();
  });
});
