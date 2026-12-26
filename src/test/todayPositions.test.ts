import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { cachedQueue, pickGameMistake, pickSolveAgain, playedMove, puzzlePosition, reviewPosition } from '../components/TodayPositions';
import { gameCards, missedCard, reviewed, type TacticCard } from '../lib/tacticCards';
import type { LichessPuzzle } from '../lib/puzzle';
import type { StoredGame } from '../lib/types';
import type { Block } from '../services/exercises';

const DAY = 86_400_000;
const noon = new Date(2026, 10, 22, 12, 0).getTime();
const puzzle = (id: string, pgn = 'e4 e5 Nf3', initialPly = 2): LichessPuzzle => ({
  game: { id: 'x', pgn },
  puzzle: { id, rating: 1500, plays: 1, solution: ['b8c6'], themes: [], initialPly },
});
const gameCard = (id: string, part: Partial<TacticCard> & { missed?: boolean } = {}): TacticCard =>
  ({
    id: `g:${id}:5`,
    source: 'game',
    puzzle: puzzle(id),
    game: { id, played: 'Nf6', you: 'black', opponent: 'Opp', playedAt: 1, kind: 'best', ...(part.missed ? { missed: true } : {}) },
    step: 0,
    streak: 0,
    due: noon - DAY,
    createdAt: 1,
    ...part,
  }) as TacticCard;

describe("Today's game mistake: the first due, as the solver serves them", () => {
  it('the ones missed in a review first, then by when they came due; not yet due or done ones never', () => {
    const cards = [
      gameCard('a', { due: noon - 3 * DAY }),
      gameCard('b', { due: noon - DAY, missed: true }),
      gameCard('c', { due: noon + DAY, missed: true }),
      gameCard('d', { due: noon - 5 * DAY, retired: true, missed: true }),
      missedCard(puzzle('p'), noon - 9 * DAY),
    ];
    expect(pickGameMistake(cards, noon)?.id).toBe('g:b:5');
    expect(pickGameMistake(cards.filter((c) => c.id !== 'g:b:5'), noon)?.id).toBe('g:a:5');
    expect(pickGameMistake([], noon)).toBeUndefined();
  });
  it("tactics' solve again takes the puzzles you missed, not your games' mistakes", () => {
    const old = missedCard(puzzle('old'), noon - 4 * DAY);
    const recent = missedCard(puzzle('new'), noon - 2 * DAY);
    expect(pickSolveAgain([gameCard('a', { due: noon - 9 * DAY }), recent, old], noon)?.id).toBe('p:old');
    expect(pickSolveAgain([gameCard('a')], noon)).toBeUndefined();
  });
});

describe('a position for the row', () => {
  // 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#. You are Black.
  const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
  const cp = (v: number) => ({ cp: v });
  const game = {
    id: 'lichess:abc', white: 'Opp', black: 'Me', userColor: 'black', timeClass: 'blitz', playedAt: 5, sans,
    review: { depth: 18, analyzedAt: 1, complete: true, evals: [cp(30), cp(30), cp(20), cp(-50), cp(0), cp(10), { mate: 1 }, { mate: 0 }], best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d3', 'g7g6', 'h5f7', null] },
  } as unknown as StoredGame;

  it('a game to review: its first moment, before your move; how it ended without a computer review', () => {
    const at = reviewPosition(game, '#/games/x')!;
    // (Before 3...Nf6, 3.Bc4 the last move, from Black's side.)
    expect(at.fen.split(' ')[0]).toBe('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR');
    expect(at).toMatchObject({ lastMove: 'f1c4', orientation: 'black', caption: 'One moment to look at', href: '#/games/x' });
    expect(reviewPosition({ ...game, review: undefined }, '#/games/x')).toMatchObject({ lastMove: 'h5f7', caption: 'How it ended' });
    expect(reviewPosition({ ...game, sans: [], review: undefined }, '#/games/x')).toBeUndefined();
  });

  it('a mistake from your game, as the solver puts it: before your move, their move the last one, only "your move"', () => {
    const [card] = gameCards(game, noon);
    expect(playedMove(card)).toBe('3...Nf6');
    const p = puzzlePosition(card.puzzle, card, '#/solve', noon)!;
    expect(p).toMatchObject({ orientation: 'black', lastMove: 'f1c4', caption: 'Your move, as in your game', href: '#/solve' });
    expect(p.fen.split(' ')[1]).toBe('b');
  });
  it('an older punishment card the same way', () => {
    const old = gameCard('lichess:abc', {
      puzzle: { game: { id: 'lichess:abc', pgn: sans.slice(0, 6).join(' ') }, puzzle: { id: 'g:lichess:abc:5', rating: 0, solution: ['h5f7'], themes: [], initialPly: 5 } },
      game: { id: 'lichess:abc', played: 'Nf6', you: 'black', opponent: 'Opp', playedAt: 5, kind: 'punish', betterMove: 'g7g6' },
    });
    expect(playedMove(old)).toBe('3...Nf6');
    const p = puzzlePosition(old.puzzle, old, '#/solve', noon)!;
    expect(p).toMatchObject({ orientation: 'black', lastMove: 'f1c4', caption: 'Your move, as in your game' });
    expect(p.fen.split(' ')[1]).toBe('b');
  });
  it('a puzzle: from the side to move; one you missed says when', () => {
    const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
    expect(puzzlePosition(puzzle('n'), undefined, '#/puzzles', noon)).toMatchObject({ orientation: 'black', lastMove: 'g1f3', caption: 'Solve this one' });
    const missed = missedCard(puzzle('m'), noon - 2 * DAY);
    expect(puzzlePosition(missed.puzzle, missed, '#/puzzles', noon)?.caption).toBe(`Try it again: you missed it on ${day.format(noon - 2 * DAY)}`);
    // Solved once since: the miss known is the first.
    const solved = reviewed(missed, true, noon - DAY);
    expect(puzzlePosition(solved.puzzle, solved, '#/puzzles', noon)?.caption).toBe(`Try it again: you missed it on ${day.format(noon - 2 * DAY)}`);
    expect(puzzlePosition(puzzle('bad', 'e4 e4'), undefined, '#/puzzles', noon)).toBeUndefined();
  });
});

describe("the next puzzle that's already here", () => {
  const queue = [puzzle('q1'), puzzle('q2')];
  const block = (part: Partial<Block>): Block => ({ mode: 'all', size: 10, startedAt: noon, attempts: [], resumeAt: 0, stage: 'summary', queues: { angle: 'mix', byLevel: { normal: queue } }, ...part });
  const at = { angle: 'mix', level: 'normal' as const, run: false };
  it("the last block's queue, for a new block of the same angle and level", () => {
    expect(cachedQueue(block({}), at)).toEqual(queue);
    expect(cachedQueue(block({}), { ...at, angle: 'fork' })).toEqual([]);
    expect(cachedQueue(block({}), { ...at, level: 'harder' })).toEqual([]);
    expect(cachedQueue(null, at)).toEqual([]);
  });
  it("none for a run (Lichess's streak is fetched as it goes) or a block of only cards under way", () => {
    expect(cachedQueue(block({}), { ...at, run: true })).toEqual([]);
    const attempts = [{ puzzle: queue[0], win: true, ms: 1, rated: false }];
    expect(cachedQueue(block({ stage: 'solve', attempts, run: true }), at)).toEqual([]);
    expect(cachedQueue(block({ stage: 'solve', attempts, mode: 'games' }), at)).toEqual([]);
    // A block under way carries on with its queue, whatever a new one would be.
    expect(cachedQueue(block({ stage: 'solve', attempts }), { ...at, run: true })).toEqual(queue);
  });
});
