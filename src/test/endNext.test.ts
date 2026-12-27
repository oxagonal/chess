import { describe, expect, it } from 'vitest';
import { endNext } from '../lib/endNext';

describe('the one next button at the end of a review or a drill', () => {
  it('goes on with where you came from', () => {
    expect(endNext({ fromToday: true, hasOwn: true })).toBe('today');
    expect(endNext({ fromToday: false, hasOwn: true })).toBe('own');
    // The day's part being done doesn't take you out of the list you're working through.
    expect(endNext({ fromToday: false, hasOwn: true, partDone: true })).toBe('own');
  });

  it('is what’s next today when there’s nothing more of its own, so the end is never a dead end', () => {
    expect(endNext({ fromToday: false, hasOwn: false })).toBe('today');
    expect(endNext({ fromToday: false, hasOwn: false, inSession: true })).toBe('today');
  });

  it('goes on with Win back’s session until that part of the day is done', () => {
    expect(endNext({ fromToday: true, hasOwn: true, inSession: true })).toBe('own');
    expect(endNext({ fromToday: true, hasOwn: true, inSession: true, partDone: true })).toBe('today');
    expect(endNext({ fromToday: false, hasOwn: true, inSession: true, partDone: true })).toBe('own');
  });
});
