/**
 * One position on a row of Home's Today list (the three thirds): what to do there, on a small board,
 * one tap to do it. Your games: a game mistake to solve; Tactics: one chosen puzzle; Study: an opening
 * position to drill or add to, or (another study focus) an endgame or a pawn structure.
 */
export interface TodayPosition {
  /** The position (FEN). */
  fen: string;
  /** From whose side the board is shown. */
  orientation: 'white' | 'black';
  /** The move that led to it, as UCI (e.g. "e2e4"), highlighted on the board. */
  lastMove?: string;
  /** What to do there, in a few words: "Find a better move than 26...Qxa4". */
  caption: string;
  /** Where the tap goes: that position, to work on. */
  href: string;
  onClick?: () => void;
}
