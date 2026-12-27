import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { MoveTree, restoreTree, snapshotTree } from '../lib/moveTree';
import { ENDGAME_DRILLS } from '../data/endgames';
import { newProgress } from '../lib/endgame';
import type { LichessPuzzle } from '../lib/puzzle';
import { currentExercise, endgameDue, gameScope, inScope, keepDrill, puzzleBlockHref, setBlock, startPuzzlesHref, type Block, type DrillSnapshot } from '../services/exercises';

const DAY = 86_400_000;

describe('keeping a puzzle you were writing', () => {
  // The game's moves, then the puzzle's position after 1.e4 e5.
  const gameTree = () => {
    const t = new MoveTree();
    const a = t.add(t.root, 'e2e4', 'game')!;
    const b = t.add(a, 'e7e5', 'game')!;
    return { t, start: b };
  };

  it('takes your lines (branches in order) and the solution, and gives them back with the same ids', () => {
    const { t, start } = gameTree();
    const nf3 = t.add(start, 'g1f3', 'mine')!;
    const nc6 = t.add(nf3, 'b8c6', 'mine')!;
    t.add(nc6, 'f1b5', 'mine');
    const d6 = t.add(nf3, 'd7d6', 'mine')!; // another reply of theirs, a branch
    t.add(d6, 'd2d4', 'mine');
    t.add(start, 'g1f3', 'solution'); // the same move, tagged both ways
    t.add(start, 'f1c4', 'explore');
    const snap = snapshotTree(t, t.root, (n) => n.tags.filter((x) => x !== 'game'));
    // (The game's moves aren't kept: the puzzle brings them back.)
    expect(snap.some(([, tags]) => tags.includes('game'))).toBe(false);

    const { t: again, start: start2 } = gameTree();
    restoreTree(again, snap);
    expect(again.children(start2).map((k) => [k.san, k.tags])).toEqual([
      ['Nf3', ['mine', 'solution']],
      ['Bc4', ['explore']],
    ]);
    expect(again.children(nf3).map((k) => k.san)).toEqual(['Nc6', 'd6']);
    expect(again.has(`${nc6} f1b5`)).toBe(true);
    expect(again.get(d6).children.length).toBe(1);
  });

  it('leaves out what you choose (e.g. Lichess\'s line half played) and skips moves that no longer play', () => {
    const { t, start } = gameTree();
    const nf3 = t.add(start, 'g1f3', 'mine')!;
    t.add(nf3, 'b8c6', 'solution');
    const snap = snapshotTree(t, start, (n) => n.tags.filter((x) => x !== 'solution'));
    expect(snap.map(([id]) => id)).toEqual([nf3]);
    // A move whose position isn't in the tree any more is skipped.
    const other = new MoveTree();
    expect(restoreTree(other, snap)).toEqual([]);
  });
});

describe('endgames due', () => {
  const now = Date.UTC(2026, 11, 5, 12);
  const classic = ENDGAME_DRILLS[0].id;

  it('counts a classic due again, and a slip from your games not yet played', () => {
    expect(endgameDue({ ...newProgress(classic), tries: 1, due: now - DAY }, now)).toBe(true);
    expect(endgameDue({ ...newProgress(classic), tries: 1, due: now + DAY }, now)).toBe(false);
    // Never played: not due (it's "the next one", not a review).
    expect(endgameDue(newProgress(classic), now)).toBe(false);
    // A drill that's no longer in the list doesn't count.
    expect(endgameDue({ ...newProgress('gone'), tries: 1, due: now - DAY }, now)).toBe(false);

    const game = { id: 'g', opponent: 'x', playedAt: now - DAY, you: 'white' as const, ply: 80, played: 'Kd3', best: ['Ra1+'] };
    expect(endgameDue({ ...newProgress('g:a', 'game'), fen: '8/8/8/8/8/8/8/8 w - - 0 1', goal: 'win', game }, now)).toBe(true);
    expect(endgameDue({ ...newProgress('g:a', 'game'), fen: '8/8/8/8/8/8/8/8 w - - 0 1', goal: 'win', game, tries: 1, due: now + DAY }, now)).toBe(false);
    // A game checked with nothing to practice.
    expect(endgameDue(newProgress('scan:a', 'game'), now)).toBe(false);
  });
});

describe('picking up where you were in the Exercises', () => {
  const puzzle = { game: { id: 'g', pgn: 'e4 e5' }, puzzle: { id: 'p1', rating: 1500, solution: ['g1f3'], themes: [], initialPly: 1 } } as LichessPuzzle;
  const block = (over: Partial<Block> = {}): Block => ({ mode: 'all', size: 5, startedAt: 1, attempts: [], resumeAt: 0, stage: 'solve', ...over });
  const drill = (over: Partial<DrillSnapshot> = {}): Omit<DrillSnapshot, 'touchedAt'> => ({
    id: 'lucena',
    title: 'Lucena position',
    fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
    moves: ['c1d1'],
    feedback: { kind: 'info', text: '' },
    slips: 0,
    help: false,
    helped: false,
    hint: false,
    ...over,
  });

  it('offers nothing when nothing is under way', () => {
    setBlock(null);
    keepDrill(null);
    expect(currentExercise()).toBeUndefined();
    // A block with nothing done or on the board yet isn't under way either.
    setBlock(block());
    expect(currentExercise()).toBeUndefined();
    expect(startPuzzlesHref()).toBe('#/puzzles?go=all&start=1');
  });

  it('offers the block under way, with how many are left', () => {
    keepDrill(null);
    setBlock(block({ attempts: [{ puzzle, startedAt: 2, win: true, ms: 1000, rated: false }], current: { puzzle, startedAt: 3 } }));
    expect(currentExercise()).toEqual({ href: '#/puzzles?go=all', label: "Today's puzzles: puzzle 2 of 5", left: 4 });
    expect(startPuzzlesHref()).toBe('#/puzzles?go=all');
    // At its summary, it's over.
    setBlock(block({ stage: 'summary', attempts: [{ puzzle, startedAt: 2, win: true, ms: 1000, rated: false }] }));
    expect(currentExercise()).toBeUndefined();
  });

  it('offers the endgame drill if it came later, not once it is done', async () => {
    setBlock(block({ mode: 'missed', current: { puzzle, startedAt: 3 } }));
    await new Promise((r) => setTimeout(r, 5));
    keepDrill(drill());
    expect(currentExercise()).toEqual({ href: '#/endgames?drill=lucena', label: 'Endgame: Lucena position' });
    // Left before saying its result: not named, since the name gives it away.
    keepDrill(drill({ moves: [], unasked: true }));
    expect(currentExercise()?.label).toBe('Endgame: what’s the result?');
    keepDrill(drill({ over: true }));
    expect(currentExercise()).toEqual({ href: '#/puzzles?go=missed', label: 'Puzzles you missed: puzzle 1 of 5', left: 5 });
    setBlock(null);
    keepDrill(null);
  });
});

describe('one game’s mistakes (from the line at the top of its review)', () => {
  it('keeps a block to the game’s cards, or to one of them, whatever colons the game’s id has', () => {
    const scope = gameScope('chesscom:5f57f106-f9e2');
    expect([inScope('g:chesscom:5f57f106-f9e2:19', scope), inScope('g:chesscom:5f57f106-f9e2:27', scope), inScope('g:lichess:abc:19', scope), inScope('p:00Abc', undefined)]).toEqual([true, true, false, true]);
    expect([inScope('g:chesscom:5f57f106-f9e2:19', `${scope}:19`), inScope('g:chesscom:5f57f106-f9e2:190', `${scope}:19`)]).toEqual([true, false]);
    // Carried on from Home: on the mistakes page, kept to the game.
    expect(puzzleBlockHref('games', scope)).toBe('#/mistakes?only=g%3Achesscom%3A5f57f106-f9e2');
    expect(puzzleBlockHref('games')).toBe('#/puzzles?go=games');
  });
});
