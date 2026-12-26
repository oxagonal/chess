import { describe, expect, it } from 'vitest';
import { BOARD_KEYS, builderKey, enterInNote, keyScreen } from '../lib/boardKeys';

describe('the board screens’ keys', () => {
  it('knows which board screen an address is', () => {
    expect(keyScreen('#/train?mode=review&rep=all&t=1')).toBe('train');
    expect(keyScreen('#/repertoire/abc')).toBe('builder');
    expect(keyScreen('#/repertoire')).toBeUndefined();
    expect(keyScreen('#/games/g1')).toBe('review');
    expect(keyScreen('#/games')).toBeUndefined();
    expect(keyScreen('#/puzzles?go=all&as=run')).toBe('puzzle');
    expect(keyScreen('#/puzzles')).toBeUndefined();
    expect(keyScreen('#/mistakes?start=1&size=5')).toBe('puzzle');
    expect(keyScreen('#/endgames?drill=next')).toBe('endgame');
    expect(keyScreen('')).toBeUndefined();
  });
  it('gives the same keys the same job on every screen', () => {
    for (const s of BOARD_KEYS) expect(s.rows[0].keys).toEqual(['←', '→']);
    const jobs = new Map<string, Set<string>>();
    for (const s of BOARD_KEYS) for (const r of s.rows) for (const k of r.keys) jobs.set(k, (jobs.get(k) ?? new Set()).add(s.screen));
    // Every screen steps with the arrows and goes to the ends with Home and End.
    for (const k of ['←', '→', 'Home', 'End']) expect(jobs.get(k)?.size).toBe(BOARD_KEYS.length);
  });
  it('adds the line with a and goes to the next gap with g, in the builder', () => {
    const on = { closed: false, unsaved: true, gapsLeft: 3 };
    expect(builderKey({ key: 'a' }, on)).toBe('add');
    expect(builderKey({ key: 'A' }, on)).toBe('add');
    expect(builderKey({ key: 'g' }, on)).toBe('gap');
    expect(builderKey({ key: 'z' }, on)).toBeUndefined();
    // Nothing to add, no gaps down to the goal: the key does nothing, as there's no button.
    expect(builderKey({ key: 'a' }, { ...on, unsaved: false })).toBeUndefined();
    expect(builderKey({ key: 'g' }, { ...on, gapsLeft: 0 })).toBeUndefined();
    // Playing from memory, or a question is open; a held key doesn't run through the gaps.
    for (const key of ['a', 'g']) {
      expect(builderKey({ key }, { ...on, closed: true })).toBeUndefined();
      expect(builderKey({ key, repeat: true }, on)).toBeUndefined();
    }
    // ? lists both.
    const listed = BOARD_KEYS.find((s) => s.screen === 'builder')!.rows.flatMap((r) => r.keys);
    expect(listed).toEqual(expect.arrayContaining(['a', 'g']));
  });
  it('goes on from an empty note with Enter, and from a written one only with Ctrl or ⌘', () => {
    const press = (o: object = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, ...o });
    expect(enterInNote(press(), '')).toBe('go');
    expect(enterInNote(press(), ' \n')).toBe('go');
    expect(enterInNote(press(), 'stops the pin')).toBeUndefined();
    expect(enterInNote(press({ ctrlKey: true }), 'stops the pin')).toBe('save');
    expect(enterInNote(press({ metaKey: true }), 'stops the pin')).toBe('save');
    expect(enterInNote(press({ shiftKey: true }), '')).toBeUndefined();
    // (Enter that picks a word on a Japanese or Chinese keyboard isn't one.)
    expect(enterInNote(press({ isComposing: true }), '')).toBeUndefined();
    expect(enterInNote(press({ key: 'a' }), '')).toBeUndefined();
  });
});
