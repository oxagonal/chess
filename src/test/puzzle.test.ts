import 'fake-indexeddb/auto';
import { answerEnd, gradeWritten, lastWritten, MoveTree, openChoice, rewriteLast, sameAnswer } from '../lib/moveTree';
import { describe, expect, it } from 'vitest';
import { difficultyAdvice, judgeMove, openingAngle, puzzleStart, runCombo, runState, RUN_STRIKES, stepDifficulty, withoutPuzzles, type LichessPuzzle } from '../lib/puzzle';
import { fenOf, playUci, posFromFen } from '../lib/chess';

// The daily puzzle of 2026-11-20, as /api/puzzle/daily sent it (its fen and lastMove are what the
// batch endpoint leaves out — the start must be worked out from the game's moves).
const DAILY = {"pgn": "e4 c5 Nf3 Nc6 c3 e6 d4 cxd4 cxd4 d5 e5 a6 a3 Bd7 Nc3 b5 Na2 Rc8 Bd2 Nge7 Bd3 Ng6 O-O Be7 Nb4 Qb6 Nxc6 Rxc6 b4 O-O Qe2 Rfc8 Rac1 Rxc1 Rxc1 Rxc1+ Bxc1 Nh4 Be3 Nxf3+ Qxf3 a5 Qh5 h6 Bxh6 Qxd4 Bxg7 Qh4 Qxh4 Bxh4 Bf6 Bxf6 exf6 axb4 axb4 Kf8 h4 Kg8 h5 e5 f3 d4 Kf2 Bc6 Kg3 Kh8 Kf2 Kg8 g4 Kf8 g5 Kg8 g6 fxg6 hxg6 Bd7 Kg3 Bc6 Kf2 Bd7 Be4 Be6 Kg3 Kf8 Kh4 Bc4 Kg5 d3 Bxd3 Bxd3 Kh6 e4", "initialPly": 91, "solution": ["g6g7", "f8f7", "h6h7", "f7f6", "g7g8q"], "fen": "5k2/8/5PPK/1p6/1P2p3/3b1P2/8/8 w - - 0 1", "lastMove": "e5e4", "id": "GjqO9", "rating": 1715, "themes": ["endgame", "advancedPawn", "crushing", "long", "promotion", "bishopEndgame"]};
const daily: LichessPuzzle = {
  game: { id: 'g', pgn: DAILY.pgn },
  puzzle: { id: DAILY.id, rating: DAILY.rating, solution: DAILY.solution, themes: DAILY.themes, initialPly: DAILY.initialPly },
};

describe('puzzles still to come', () => {
  const p = (id: string): LichessPuzzle => ({ ...daily, puzzle: { ...daily.puzzle, id } });
  const ids = (l: LichessPuzzle[]) => l.map((x) => x.puzzle.id);

  it('takes a solved one off a list that came back from the device as new objects (a reload mid-block)', () => {
    const block = { on: p('a'), queue: [p('a'), p('b'), p('c')] };
    const back = JSON.parse(JSON.stringify(block)) as typeof block;
    expect(ids(withoutPuzzles(back.queue, [back.on.puzzle.id]))).toEqual(['b', 'c']);
  });

  it('has each puzzle once, and stays the same list when nothing goes', () => {
    expect(ids(withoutPuzzles([p('a'), p('b'), p('a')], []))).toEqual(['a', 'b']);
    const list = [p('a'), p('b')];
    expect(withoutPuzzles(list, ['x'])).toBe(list);
  });
});

describe('puzzles', () => {
  it('sets a puzzle up from its game: after the opponent’s move, your turn', () => {
    const s = puzzleStart(daily)!;
    expect(fenOf(s.pos).split(' ').slice(0, 4)).toEqual(DAILY.fen.split(' ').slice(0, 4));
    expect(s.lastMove).toBe(DAILY.lastMove);
    expect(s.color).toBe('white');
  });

  it('judges your moves against the solution, the last one solving it', () => {
    let pos = puzzleStart(daily)!.pos;
    const sol = daily.puzzle.solution;
    expect(judgeMove(pos, sol, 0, 'h6h7')).toBe('wrong');
    for (let i = 0; i < sol.length; i += 2) {
      expect(judgeMove(pos, sol, i, sol[i])).toBe(i + 1 >= sol.length ? 'solved' : 'right');
      pos = playUci(pos, sol[i])!.pos;
      if (sol[i + 1]) pos = playUci(pos, sol[i + 1])!.pos;
    }
  });

  it('accepts any mate, like Lichess', () => {
    // Scholar's mate: Qxf7 mates (the solution); Bxf7+ is only a check.
    const p: LichessPuzzle = {
      game: { id: 'g', pgn: 'e4 e5 Qh5 Nc6 Bc4 Nf6' },
      puzzle: { id: 'x', rating: 600, solution: ['h5f7'], themes: ['mateIn1'], initialPly: 5 },
    };
    const s = puzzleStart(p)!;
    expect(judgeMove(s.pos, p.puzzle.solution, 0, 'h5f7')).toBe('solved');
    expect(judgeMove(s.pos, p.puzzle.solution, 0, 'c4f7')).toBe('wrong'); // a check, not mate
  });

  it('turns opening names into Lichess puzzle keys', () => {
    expect(openingAngle('Sicilian Defense: Najdorf Variation')).toBe('Sicilian_Defense_Najdorf_Variation');
    expect(openingAngle("Queen's Gambit Accepted")).toBe('Queens_Gambit_Accepted');
    expect(openingAngle('Caro-Kann Defense: Advance Variation')).toBe('Caro-Kann_Defense_Advance_Variation');
  });
});

describe('the Lichess puzzle calls', () => {
  it('fetch anonymously without a puzzle permission, and report with the token and the right body', async () => {
    const { updateSettings } = await import('../db/settings');
    const { fetchPuzzles, reportPuzzles } = await import('../services/puzzles');
    const calls: { url: string; init: RequestInit }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ puzzles: [], rounds: [{ id: 'abc', win: true, ratingDiff: 7 }], glicko: { rating: 1712, deviation: 60 } }), { status: 200 });
    }) as typeof fetch;
    try {
      // Connected before puzzles: the token has study:read only — it mustn't go along (Lichess refuses it).
      await updateSettings({ lichessToken: 'tok', lichessScopes: 'study:read' });
      await fetchPuzzles('Sicilian_Defense', { nb: 5, difficulty: 'harder' });
      expect(calls[0].url).toBe('https://lichess.org/api/puzzle/batch/Sicilian_Defense?nb=5&difficulty=harder');
      expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();

      await updateSettings({ lichessScopes: 'study:read puzzle:read puzzle:write' });
      await fetchPuzzles('mix');
      expect((calls[1].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
      const r = await reportPuzzles('mix', [{ id: 'abc', win: true, rated: true }]);
      expect(calls[2].init.method).toBe('POST');
      expect(calls[2].url).toBe('https://lichess.org/api/puzzle/batch/mix?nb=0');
      expect(JSON.parse(calls[2].init.body as string)).toEqual({ solutions: [{ id: 'abc', win: true, rated: true }] });
      expect(r.rounds[0].ratingDiff).toBe(7);
      expect(r.glicko?.rating).toBe(1712);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('writing a puzzle solution', () => {
  // A stand-in puzzle from the start: 1.e4 (yours) e5 (theirs) 2.Nf3 (yours).
  const solution = ['e2e4', 'e7e5', 'g1f3'];
  const write = (lines: string[][]) => {
    const tree = new MoveTree();
    for (const line of lines) {
      let id: string | undefined = tree.root;
      for (const uci of line) id = id && tree.add(id, uci, 'mine');
    }
    return tree;
  };
  it('writes the same answer against their other moves: the same piece, or everything', () => {
    // You (Black) check with Qb7+; the rook on a7 can take the queen. You answer Kh2 with Qxa7.
    const write2 = () => {
      const tree = new MoveTree(posFromFen('1q4k1/R7/8/8/8/8/6K1/8 b - - 0 1')!);
      const qb7 = tree.add(tree.root, 'b8b7', 'mine')!;
      const kh2 = tree.add(qb7, 'g2h2', 'mine')!;
      return { tree, answer: tree.add(kh2, 'b7a7', 'mine')! };
    };
    const a = write2();
    const king = sameAnswer(a.tree, a.answer, 'piece');
    // The king's other moves out of check: f1, g1, f2, g3, h3 (f3 and h1 stay on the diagonal).
    expect(king.added.map((id) => a.tree.get(id).san).sort()).toEqual(['Kf1', 'Kf2', 'Kg1', 'Kg3', 'Kh3']);
    expect(king.skipped).toEqual([]);
    expect(a.tree.children(king.added[0])[0].san).toBe('Qxa7');
    // Everything: Rxb7 takes the queen, so Qxa7 isn't possible there — left for you to think about.
    const b = write2();
    const all = sameAnswer(b.tree, b.answer, 'all');
    expect(all.added.length).toBe(5);
    expect(all.skipped).toEqual(['Rxb7']);
  });
  it('is right when your lines contain the solution, their best defense included', () => {
    expect(gradeWritten(write([['e2e4', 'e7e5', 'g1f3'], ['e2e4', 'c7c5', 'g1f3']]), 'root', solution)).toEqual({ win: true });
    // Their move wasn't considered.
    expect(gradeWritten(write([['e2e4', 'c7c5', 'g1f3']]), 'root', solution)).toEqual({ win: false, wrongAt: { nodeId: 'root e2e4', expected: 'e7e5', yours: false } });
    // Your first move was wrong.
    expect(gradeWritten(write([['d2d4']]), 'root', solution).wrongAt).toEqual({ nodeId: 'root', expected: 'e2e4', yours: true });
  });
  it('asks which move is your answer wherever you wrote several, and grades only that one', () => {
    const tree = write([['d2d4', 'd7d5'], ['e2e4', 'e7e5', 'g1f3'], ['e2e4', 'e7e5', 'f1c4'], ['e2e4', 'c7c5', 'g1f3']]);
    const none = new Map<string, string>();
    expect(openChoice(tree, 'root', none)).toBe('root');
    // d4 it is: nothing else to ask, and the right move beside it doesn't count.
    const d4 = new Map([['root', 'root d2d4']]);
    expect(openChoice(tree, 'root', d4)).toBeUndefined();
    expect(answerEnd(tree, 'root', d4)).toBe('root d2d4 d7d5');
    expect(gradeWritten(tree, 'root', solution, d4)).toEqual({ win: false, wrongAt: { nodeId: 'root', expected: 'e2e4', yours: true } });
    // e4 it is: after 1...e5 you wrote two moves again.
    const e4 = new Map([['root', 'root e2e4']]);
    expect(openChoice(tree, 'root', e4)).toBe('root e2e4 e7e5');
    const nf3 = new Map(e4).set('root e2e4 e7e5', 'root e2e4 e7e5 g1f3');
    expect(openChoice(tree, 'root', nf3)).toBeUndefined();
    expect(gradeWritten(tree, 'root', solution, nf3)).toEqual({ win: true });
    const bc4 = new Map(e4).set('root e2e4 e7e5', 'root e2e4 e7e5 f1c4');
    expect(gradeWritten(tree, 'root', solution, bc4).wrongAt).toEqual({ nodeId: 'root e2e4 e7e5', expected: 'g1f3', yours: true });
    // Their several replies are no question, and one move at each of your turns asks nothing.
    expect(openChoice(write([['e2e4', 'e7e5', 'g1f3'], ['e2e4', 'c7c5', 'g1f3']]), 'root', none)).toBeUndefined();
  });
  it('takes any mate, as Lichess does', () => {
    const tree = new MoveTree();
    let id: string = tree.root;
    for (const san of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']) id = tree.addSan(id, san, 'game')!;
    tree.add(id, 'h5f7', 'mine');
    expect(gradeWritten(tree, id, ['h5f7'])).toEqual({ win: true });
    expect(tree.path(`${id} h5f7`).map((n) => n.san).join(' ')).toBe('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#');
    tree.remove(`${id} h5f7`);
    expect(tree.children(id)).toEqual([]);
  });
});

describe('puzzle difficulty from your numbers', () => {
  const MIN = 60_000;
  const a = (win: boolean, mins: number, budget = 5) => ({ win, ms: mins * MIN, overTime: mins * MIN > budget * MIN });
  it('a step easier under 60% solved in time, harder over 85% with time to spare, else about right', () => {
    expect(difficultyAdvice([a(true, 2), a(false, 3), a(true, 6), a(false, 4), a(true, 1)], 5 * MIN)).toMatchObject({ inTime: 2, step: -1 });
    expect(difficultyAdvice([a(true, 1), a(true, 2), a(true, 1), a(true, 2), a(true, 1)], 5 * MIN).step).toBe(1);
    // All solved but slowly: no reason to go harder.
    expect(difficultyAdvice([a(true, 4), a(true, 4), a(true, 4), a(true, 4)], 5 * MIN).step).toBe(0);
    expect(difficultyAdvice([a(true, 2), a(true, 3), a(false, 3), a(true, 4)], 5 * MIN).step).toBe(0);
    // Too few to say.
    expect(difficultyAdvice([a(false, 2), a(false, 2)], 5 * MIN).step).toBe(0);
    expect([stepDifficulty('normal', -1), stepDifficulty('hardest', 1)]).toEqual(['easier', undefined]);

  });
});

describe('a run of puzzles', () => {
  const won = { win: true };
  const lost = { win: false };
  it('starts at the easiest and steps up a level every two solved in a row', () => {
    expect(runState([])).toMatchObject({ level: 0, strikes: 0, top: 0, over: false });
    expect(runState([won]).level).toBe(0);
    expect(runState([won, won]).level).toBe(1);
    expect(runState([won, won, won, won]).level).toBe(2);
    // Never past the hardest.
    expect(runState(Array(20).fill(won)).level).toBe(4);
  });
  it('a miss starts it easy again, and three misses end it', () => {
    const s = runState([won, won, won, won, lost]);
    expect(s).toMatchObject({ level: 0, strikes: 1, top: 2, over: false });
    expect(runState([lost, won, lost, won, won, lost]).over).toBe(true);
    expect(runState([lost, lost]).strikes).toBe(RUN_STRIKES - 1);
  });
  it('a card you solve again doesn’t move the level, but missing it is a strike', () => {
    const card = { id: 'c' };
    expect(runState([won, { win: true, card }, won]).level).toBe(1);
    expect(runState([won, won, { win: false, card }])).toMatchObject({ level: 1, strikes: 1 });
  });
});

describe("a run's combo", () => {
  const clean = { win: true };
  const soft = { win: true, soft: true };
  const slow = { win: true, overTime: true };
  const miss = { win: false };
  it('counts clean solves in a row; a soft pass or a slow solve neither adds nor breaks; a miss breaks it', () => {
    expect(runCombo([clean, clean, soft, clean, slow, clean])).toMatchObject({ combo: 4, best: 4 });
    expect(runCombo([clean, clean, clean, miss, clean])).toMatchObject({ combo: 1, best: 3, broke: 0 });
    expect(runCombo([clean, clean, clean, miss])).toMatchObject({ combo: 0, broke: 3 });
  });
  it('every 5 in a row gives back a miss, only if one was lost, and the run ends when the misses left run out', () => {
    expect(runCombo([clean, clean, clean, clean, clean])).toMatchObject({ livesBack: 0, left: RUN_STRIKES, gaveLife: false });
    const r = runCombo([miss, clean, clean, clean, clean, clean]);
    expect(r).toMatchObject({ livesBack: 1, left: RUN_STRIKES, gaveLife: true });
    expect(runCombo([miss, miss, miss]).over).toBe(true);
    expect(runCombo([miss, miss, clean, clean, clean, clean, clean, miss]).over).toBe(false);
    expect(runCombo([miss], 1).over).toBe(true);
  });
});

describe('putting the last written move right', () => {
  const line = (...ucis: string[]) => {
    const tree = new MoveTree();
    let id = tree.root;
    for (const u of ucis) id = tree.add(id, u, 'mine')!;
    return { tree, id };
  };
  const sans = (tree: MoveTree) => tree.mainline(tree.root).map((n) => n.san);

  it('its piece, from where it stood, goes somewhere else: the move is replaced, the ones before it kept', () => {
    const { tree, id } = line('e2e4', 'e7e5', 'g1h3');
    expect(lastWritten(tree, id)?.from).toBe('g1');
    const next = rewriteLast(tree, id, 'g1f3')!;
    expect(sans(tree)).toEqual(['e4', 'e5', 'Nf3']);
    expect(tree.has(id)).toBe(false);
    expect(lastWritten(tree, next)?.from).toBe('g1');
  });
  it('the reply you wrote for them, too', () => {
    const { tree, id } = line('e2e4', 'e7e5');
    rewriteLast(tree, id, 'e7e6');
    expect(sans(tree)).toEqual(['e4', 'e6']);
  });
  it('an illegal move, or the same one again, changes nothing', () => {
    const { tree, id } = line('e2e4', 'e7e5', 'g1h3');
    expect(rewriteLast(tree, id, 'g1g3')).toBeUndefined();
    expect(rewriteLast(tree, id, 'g1h3')).toBe(id);
    expect(sans(tree)).toEqual(['e4', 'e5', 'Nh3']);
  });
  it('keeps its place among your branches, and never doubles one already written', () => {
    const { tree, id } = line('e2e4');
    const other = tree.add(tree.root, 'd2d4', 'mine')!;
    const next = rewriteLast(tree, id, 'e2e3')!;
    expect(tree.children(tree.root).map((n) => n.san)).toEqual(['e3', 'd4']);
    // (Into a branch that's there: that one is where you go on.)
    tree.add(tree.root, 'e2e4', 'mine');
    expect(rewriteLast(tree, next, 'e2e4')).toBe('root e2e4');
    expect(tree.children(tree.root).map((n) => n.san).sort()).toEqual(['d4', 'e4']);
    expect(tree.has(other)).toBe(true);
  });
  it('only the last move: not one with moves after it, nor one from the game or the solution', () => {
    const { tree, id } = line('e2e4', 'e7e5');
    expect(lastWritten(tree, tree.get(id).parent!)).toBeUndefined();
    expect(lastWritten(tree, tree.root)).toBeUndefined();
    const game = new MoveTree();
    expect(lastWritten(game, game.add(game.root, 'e2e4', 'game')!)).toBeUndefined();
  });
  it('checking is as before: a corrected line is graded as the line it now is', () => {
    const tree = new MoveTree(posFromFen(DAILY.fen));
    let id = tree.root;
    for (const u of ['g6g7', 'f8f7', 'h6h5']) id = tree.add(id, u, 'mine')!;
    expect(gradeWritten(tree, tree.root, DAILY.solution).win).toBe(false);
    id = rewriteLast(tree, id, 'h6h7')!;
    for (const u of ['f7f6', 'g7g8q']) id = tree.add(id, u, 'mine')!;
    expect(gradeWritten(tree, tree.root, DAILY.solution).win).toBe(true);
  });
});
