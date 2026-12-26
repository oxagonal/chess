import { describe, expect, it } from 'vitest';
import { afterGameMove, theirPuzzle } from '../lib/theirTactic';
import { puzzleStart } from '../lib/puzzle';
import type { TacticCard } from '../lib/tacticCards';

/** A card for Black's (or White's) last move of these: the position before it, a better move as the solution. */
const card = (moves: string, better: string): TacticCard => {
  const sans = moves.split(' ');
  const ply = sans.length - 1;
  return {
    id: 'g:x:1',
    source: 'game',
    puzzle: {
      game: { id: 'x', pgn: sans.slice(0, ply).join(' ') },
      puzzle: { id: 'g:x:1', rating: 0, solution: [better], themes: ['your game'], initialPly: ply - 1 },
    },
    game: { id: 'x', played: sans[ply], you: ply % 2 ? 'black' : 'white', opponent: 'Sam', playedAt: 0, kind: 'best' },
    createdAt: 0,
    due: 0,
    streak: 0,
  } as unknown as TacticCard;
};

describe('their tactic after your move in the game', () => {
  it('is a puzzle from their side, on the position after your move', () => {
    const c = card('e4 e5 Qh5 Nc6 Bc4 Nf6', 'g7g6');
    const p = theirPuzzle(c, ['h5f7'])!;
    expect(p.puzzle.solution).toEqual(['h5f7']);
    expect(p.puzzle.id).not.toBe(c.puzzle.puzzle.id);
    const start = puzzleStart(p)!;
    expect(start.color).toBe('white');
    expect(start.lastMove).toBe('g8f6');
  });
  it('goes as far as it takes to win something', () => {
    // 4...Bxd1 5.Bxf7+ Ke7 6.Nd5#: the queen given up, then mate.
    const c = card('e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1', 'd6e5');
    expect(theirPuzzle(c, ['c4f7', 'e8e7', 'c3d5', 'd1c2'])?.puzzle.solution).toEqual(['c4f7', 'e8e7', 'c3d5']);
  });
  it("is nothing where their line wins nothing, or there's no such move", () => {
    const c = card('e4 e5 Nf3 h6', 'b8c6');
    expect(theirPuzzle(c, ['f1c4', 'b8c6', 'e1g1'])).toBeUndefined();
    expect(theirPuzzle(c, [])).toBeUndefined();
    const none = { ...c, game: { ...c.game!, played: 'Qa5' } };
    expect(afterGameMove(none as TacticCard)).toBeUndefined();
  });
  it("starts from the card's position when its game goes on past it", () => {
    const c = card('e4 e5 Qh5 Nc6 Bc4 Nf6', 'g7g6');
    const long = { ...c, puzzle: { ...c.puzzle, game: { ...c.puzzle.game, pgn: 'e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#' } } };
    expect(puzzleStart(theirPuzzle(long, ['h5f7'])!)!.lastMove).toBe('g8f6');
  });
});
