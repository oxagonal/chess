import { describe, expect, it } from 'vitest';
import { barItems, exerciseBoardSize, EXERCISE_BOARD_MAX, EXERCISE_BOARD_MIN, type BoardRoom } from '../lib/exerciseLayout';

/** A puzzle run at 1280×800: the board column starts 151 px down (header, frame bar, combo line), the players' strips take 72. */
const run1280: BoardRoom = { viewH: 800, top: 151, around: 72, bottom: 24, width: 1232, gap: 24, sideMin: 340 };

describe('the exercise board on a computer', () => {
  it('is as tall as the window leaves room for, in whole squares', () => {
    // 800 - 151 - 72 - 24 = 553: down to 552, a multiple of 8.
    expect(exerciseBoardSize(run1280)).toBe(552);
    // Win back (no combo line): 36 px higher up, so bigger.
    expect(exerciseBoardSize({ ...run1280, top: 115 })).toBe(584);
    // 1440×900.
    expect(exerciseBoardSize({ ...run1280, viewH: 900, width: 1392 })).toBe(648);
    expect(exerciseBoardSize({ ...run1280, viewH: 900, width: 1392, top: 115 })).toBe(688);
  });

  it('leaves the side column its least width in a narrow window', () => {
    // 900 wide and tall: the width decides (900 - 48 padding - 14 gap - 260 side = 578, down to 576).
    expect(exerciseBoardSize({ viewH: 1200, top: 151, around: 72, bottom: 24, width: 852, gap: 14, sideMin: 260 })).toBe(576);
  });

  it('keeps to its smallest in a very short window (the page scrolls then), and its biggest on a huge one', () => {
    expect(exerciseBoardSize({ ...run1280, viewH: 400 })).toBe(EXERCISE_BOARD_MIN);
    expect(exerciseBoardSize({ ...run1280, viewH: 1440, width: 2512 })).toBe(EXERCISE_BOARD_MAX);
  });

  it('gets smaller when something above it grows (a line under the bar), so nothing scrolls', () => {
    const before = exerciseBoardSize(run1280);
    const after = exerciseBoardSize({ ...run1280, top: run1280.top + 40 });
    expect(after).toBeLessThan(before);
    expect(run1280.top + 40 + run1280.around + after + run1280.bottom).toBeLessThanOrEqual(run1280.viewH);
  });
});

describe("the frame bar's things on each device", () => {
  it('a computer: everything in the bar, ⚙ for the settings, no ⋯', () => {
    expect(barItems(false, { quit: true, settings: true })).toEqual({ backLabel: true, detail: true, day: 'bar', quit: 'bar', settings: 'bar', more: false });
  });

  it('a phone: ‹ alone, no detail, and the day, End early and the settings in ⋯', () => {
    expect(barItems(true, { quit: true, settings: true })).toEqual({ backLabel: false, detail: false, day: 'sheet', quit: 'sheet', settings: 'sheet', more: true });
  });

  it("leaves out what the exercise doesn't have; a phone's ⋯ still has the day", () => {
    expect(barItems(true, { quit: false, settings: false })).toMatchObject({ day: 'sheet', quit: 'none', settings: 'none', more: true });
    expect(barItems(false, { quit: false, settings: false })).toMatchObject({ day: 'bar', quit: 'none', settings: 'none', more: false });
  });
});
