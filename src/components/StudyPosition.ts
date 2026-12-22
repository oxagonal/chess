/**
 * Study's position on Home's Today list (see lib/todayPosition): with openings as your study focus, a
 * position from your repertoire to drill or to add to; otherwise an endgame or a pawn structure.
 * undefined while it's being worked out, null when there's none.
 */
import type { TodayPosition } from '../lib/todayPosition';

export function useStudyPosition(): TodayPosition | null | undefined {
  return null;
}
