/**
 * The other half of a mistake from your game: once you've found a better move, what your opponent had after the one you
 * played, as a puzzle solved from their side (seeing it is what keeps you from playing the move again). Only where
 * their line wins something: a mistake that only lost a little has nothing there to find. Pure.
 */
import type { Position } from 'chessops/chess';
import { playSan } from './chess';
import { lineWins, solutionLine } from './lineGain';
import { tokenizeMoveText } from './pgn';
import { puzzleStart, type LichessPuzzle } from './puzzle';
import type { TacticCard } from './tacticCards';

/** The card's position, your move there in the game (UCI, SAN), and the position after it, them to move. */
export function afterGameMove(card: TacticCard): { before: Position; uci: string; san: string; pos: Position } | undefined {
  const start = puzzleStart(card.puzzle);
  const played = start && card.game?.played ? playSan(start.pos, card.game.played) : undefined;
  if (!start || !played || played.pos.isEnd()) return undefined;
  return { before: start.pos, uci: played.uci, san: played.san, pos: played.pos };
}

/** Their `line` after your move (standard UCI, from their reply on) as a puzzle, as far as it goes to win something; undefined when it doesn't. */
export function theirPuzzle(card: TacticCard, line: readonly string[]): LichessPuzzle | undefined {
  const at = afterGameMove(card);
  if (!at || !lineWins(at.pos, line)) return undefined;
  const { game, puzzle } = card.puzzle;
  // (An older card's game can go on past its position.)
  const upTo = tokenizeMoveText(game.pgn).slice(0, puzzle.initialPly + 1);
  return {
    game: { ...game, pgn: [...upTo, at.san].join(' ') },
    puzzle: { ...puzzle, id: `${puzzle.id}:theirs`, solution: solutionLine(at.pos, line), initialPly: puzzle.initialPly + 1 },
  };
}
