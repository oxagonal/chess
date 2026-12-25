/**
 * How an exercise screen is laid out on each device (components/ExerciseFrame): on a computer, how big the board can
 * be with the side column right beside it and nothing scrolling; on a phone, which of the frame bar's things stay in
 * the bar and which go into ⋯'s sheet.
 */

/** What the board's size on a computer is worked out from, all in CSS pixels. */
export interface BoardRoom {
  /** The window's height. */
  viewH: number;
  /** How far down the page the exercise's board column starts (the header, the frame bar, a run's combo line…). */
  top: number;
  /** The board column's height besides the board (the players' strips and their gaps). */
  around: number;
  /** Room kept under the board column (the page's own padding at its foot). */
  bottom: number;
  /** The width the board and the side column share. */
  width: number;
  /** The gap between the board and the side column. */
  gap: number;
  /** The narrowest the side column may be. */
  sideMin: number;
}

/** No smaller than this, however short the window (it scrolls then), and no bigger, however tall. */
export const EXERCISE_BOARD_MIN = 280;
export const EXERCISE_BOARD_MAX = 880;

/**
 * The exercise board's size on a computer: as tall as the window leaves room for under what's above it, as wide as
 * leaves the side column its least width, in whole squares (a multiple of 8, so each square is a whole number of
 * pixels and the board stays crisp).
 */
export function exerciseBoardSize(r: BoardRoom): number {
  const byHeight = r.viewH - r.top - r.around - r.bottom;
  const byWidth = r.width - r.gap - r.sideMin;
  const fit = Math.min(byHeight, byWidth, EXERCISE_BOARD_MAX);
  return Math.max(EXERCISE_BOARD_MIN, Math.floor(fit / 8) * 8);
}

/** Where one of the frame bar's things goes: in the bar, in ⋯'s sheet, or nowhere (this exercise has none). */
export type BarPlace = 'bar' | 'sheet' | 'none';

/** The frame bar's things, and where each goes. */
export interface BarItems {
  /** Where the way back goes, said beside ‹ ("‹ Tactics"); a phone has ‹ alone. */
  backLabel: boolean;
  /** More about what you're doing ("Queen's Gambit"), where there's room. */
  detail: boolean;
  /** The day's three parts. */
  day: BarPlace;
  /** Ending the exercise early (End early, in a block of puzzles). */
  quit: BarPlace;
  /** The exercise's settings (⚙ on a computer). */
  settings: BarPlace;
  /** ⋯, which opens the sheet with the day, End early and the settings (a phone). */
  more: boolean;
}

/**
 * Which of the bar's things show where. A computer has room for all of them in the bar: ‹ with where it goes, the
 * title and its detail, the exercise's own small things, End early, the day's parts and ⚙. A phone keeps the bar to
 * ‹, the title in full, the exercise's progress (a run's misses left, a clock) and ⋯; the day's parts, End early
 * and the settings go into ⋯'s sheet, in that order.
 */
export function barItems(phone: boolean, has: { quit: boolean; settings: boolean }): BarItems {
  if (phone)
    return {
      backLabel: false,
      detail: false,
      day: 'sheet',
      quit: has.quit ? 'sheet' : 'none',
      settings: has.settings ? 'sheet' : 'none',
      more: true,
    };
  return {
    backLabel: true,
    detail: true,
    day: 'bar',
    quit: has.quit ? 'bar' : 'none',
    settings: has.settings ? 'bar' : 'none',
    more: false,
  };
}
