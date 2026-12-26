import { describe, expect, it } from 'vitest';
import { keyOf, playSan, playUci, posFromFen } from '../lib/chess';
import { gradeLines, MoveTree, type Picks } from '../lib/moveTree';
import { MAX_LINES, onlyAnswer, plainRecapture, solutionTree, testingReplies, type Line } from '../lib/solutionTree';
import { needsLine, solutionLines, type TacticCard } from '../lib/tacticCards';
import { QUEENS, QUEENS_ENGINE, recordedLine, type Recorded } from './fixtures/criticalReplies';

/** The engine, from the recording; a position it wasn't asked about when recorded fails the test. */
const engine = (rec: Recorded) => {
  const asked: string[] = [];
  return {
    asked,
    ask: async (pos: Parameters<typeof keyOf>[0], n: number) => {
      const key = keyOf(pos);
      asked.push(key);
      if (!rec[key]) throw new Error(`Not recorded: ${key}`);
      return rec[key].slice(0, n).map(recordedLine);
    },
  };
};
const uci = (fen: string, sans: string[]) => {
  let pos = posFromFen(fen)!;
  return sans.map((san) => {
    const r = playSan(pos, san)!;
    pos = r.pos;
    return r.uci;
  });
};
const sans = (fen: string, ucis: readonly string[]) => {
  let pos = posFromFen(fen)!;
  return ucis
    .map((u) => {
      const r = playUci(pos, u)!;
      pos = r.pos;
      return r.san;
    })
    .join(' ');
};

describe('a game card’s solution: the replies you must have seen', () => {
  it('20...Bxd3: taking the bishop and taking the queen are both asked, the knight thrown in with check isn’t', async () => {
    const { ask, asked } = engine(QUEENS_ENGINE);
    const tree = await solutionTree(posFromFen(QUEENS)!, 'f5d3', ask);
    expect(sans(QUEENS, tree.solution)).toBe('Bxd3 Qxd3 Qxf6');
    expect(tree.variations.map((v) => sans(QUEENS, v))).toEqual(['Bxd3 gxf4 Bxe2']);
    // (21.cxd3 and 21.Qd1 have the answer 21.Qxd3 has: not even looked at.)
    expect(asked).toHaveLength(8);
  });

  it('taking your queen is looked at however bad the engine thinks it is; a piece that can simply be taken isn’t', () => {
    const after = playUci(posFromFen(QUEENS)!, 'f5d3')!.pos;
    const testing = testingReplies(after);
    expect(testing).toContain('g3f4');
    expect(testing).toContain('e2d3');
    expect(testing).not.toContain('f6h5'); // a check, answered by taking the knight
    expect(testing[0]).toBe('g3f4'); // what takes most first
    // 1.e4 e5 2.Nf3: nothing to take, no check.
    expect(testingReplies(posFromFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -')!)).toEqual([]);
  });

  it('a check is met by the piece that can take the checker, or it’s a check to answer', () => {
    // 1.e4 e5 2.Bc4 Bc5 3.Nc3 (Black to play): 3...Bxf2+ is taken by the king; it isn't a testing reply.
    expect(testingReplies(posFromFen('rnbqk1nr/pppp1ppp/8/2b1p3/2B1P3/2N5/PPPP1PPP/R1BQK1NR b KQkq -')!)).toEqual([]);
    // 1.f4 e5 2.fxe5: 2...Qh4+ can't be taken.
    expect(testingReplies(posFromFen('rnbqkbnr/pppp1ppp/8/4P3/8/8/PPPPP1PP/RNBQKBNR b KQkq -')!)).toContain('d8h4');
  });

  it('only one answer: the next best gives back a mistake’s worth of what the solution is worth', () => {
    const l = (cp: number): Line => ({ eval: { cp }, moves: ['e2e4'] });
    expect(onlyAnswer([l(400), l(100)], 'white', 80)).toBe(true);
    expect(onlyAnswer([l(-400), l(-100)], 'black', 80)).toBe(true);
    // They threw a queen in and you're winning even more: a second move that keeps what you had is fine.
    expect(onlyAnswer([l(900), l(400)], 'white', 80)).toBe(false);
    // The best wins a queen, the next a piece: both win.
    expect(onlyAnswer([l(1000), l(350)], 'white', 97)).toBe(false);
    expect(onlyAnswer([l(1000), l(250)], 'white', 97)).toBe(true);
    // The only legal move: nothing to find.
    expect(onlyAnswer([l(400)], 'white', 80)).toBe(false);
  });

  it('taking back the piece that just took isn’t asked when there’s one way to do it, and is when there are two', () => {
    // White's rook has taken on d5, the e-pawn takes back.
    const one = posFromFen('4k3/8/4p3/3R4/8/8/8/4K3 b - -')!;
    expect(plainRecapture(one, 'd1d5', 'e6d5')).toBe(true);
    const two = posFromFen('4k3/8/2p1p3/3R4/8/8/8/4K3 b - -')!;
    expect(plainRecapture(two, 'd1d5', 'e6d5')).toBe(false);
    expect(plainRecapture(two, 'd1d5', 'e8e7')).toBe(false);
  });

  it('a move that mates is the whole solution, and nothing is asked of the engine', async () => {
    const { ask, asked } = engine({});
    const mate = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq -';
    expect(await solutionTree(posFromFen(mate)!, 'h5f7', ask)).toEqual({ solution: ['h5f7'], variations: [] });
    expect(asked).toEqual([]);
  });

  it('never more than the most lines, and no answer from the engine is not a solution', async () => {
    const { ask } = engine(QUEENS_ENGINE);
    const tree = await solutionTree(posFromFen(QUEENS)!, 'f5d3', ask);
    expect(1 + tree.variations.length).toBeLessThanOrEqual(MAX_LINES);
    await expect(solutionTree(posFromFen(QUEENS)!, 'f5d3', async () => [])).rejects.toThrow();
  });
});

describe('your written answer against every line of the solution', () => {
  const start = posFromFen(QUEENS)!;
  const main = uci(QUEENS, ['Bxd3', 'Qxd3', 'Qxf6']);
  const queen = uci(QUEENS, ['Bxd3', 'gxf4', 'Bxe2']);
  const lines = [main, queen];
  const write = (...written: string[][]) => {
    const tree = new MoveTree(start);
    for (const w of written) uci(QUEENS, w).reduce((id, u) => tree.add(id, u, 'mine')!, tree.root as string);
    return tree;
  };

  it('both replies answered: right; what you wrote after them, and other replies, are your own business', () => {
    const tree = write(['Bxd3', 'Qxd3', 'Qxf6'], ['Bxd3', 'gxf4', 'Bxe2', 'Rfe1', 'Kxf6'], ['Bxd3', 'cxd3', 'Qg4']);
    expect(gradeLines(tree, 'root', lines)).toEqual({ win: true, missing: [] });
  });

  it('a reply you didn’t write is still to be answered; two of them, both, in order', () => {
    const one = gradeLines(write(['Bxd3', 'Qxd3', 'Qxf6']), 'root', lines);
    expect(one).toEqual({ win: false, missing: [{ line: queen, nodeId: `root ${main[0]}` }] });
    const none = gradeLines(write(['Bxd3']), 'root', lines);
    expect(none.win).toBe(false);
    expect(none.missing.map((m) => m.line)).toEqual([main, queen]);
  });

  it('a wrong answer to either is a miss, even with the other still missing', () => {
    const tree = write(['Bxd3', 'gxf4', 'Kxf6']);
    const g = gradeLines(tree, 'root', lines);
    const at = `root ${queen[0]} ${queen[1]}`;
    expect(g).toEqual({ win: false, wrong: { nodeId: at, mine: `${at} g7f6`, expected: 'd3e2' }, missing: [] });
    // Stockfish says it holds after all: that line is done, the other is still to be answered.
    expect(gradeLines(tree, 'root', lines, undefined, { holds: new Set([`${at} g7f6`]) })).toEqual({ win: false, missing: [{ line: main, nodeId: `root ${main[0]}` }] });
  });

  it('a line that stops at their reply is asked on from there on a game card, and is wrong on a Lichess puzzle', () => {
    const tree = write(['Bxd3', 'Qxd3', 'Qxf6'], ['Bxd3', 'gxf4']);
    expect(gradeLines(tree, 'root', lines, undefined, { more: true })).toEqual({ win: false, missing: [{ line: queen, nodeId: `root ${queen[0]}`, stopped: true }] });
    expect(gradeLines(tree, 'root', lines).wrong).toEqual({ nodeId: `root ${queen[0]} ${queen[1]}`, expected: 'd3e2' });
  });

  it('where you wrote two answers, the one you picked is checked in every line', () => {
    const tree = write(['Bxd3', 'Qxd3', 'Qxf6'], ['Bxd3', 'gxf4', 'Kxf6'], ['Bxd3', 'gxf4', 'Bxe2']);
    const at = `root ${queen[0]} ${queen[1]}`;
    const picks = (move: string): Picks => new Map([[at, `${at} ${move}`]]);
    expect(gradeLines(tree, 'root', lines, picks('d3e2')).win).toBe(true);
    expect(gradeLines(tree, 'root', lines, picks('g7f6')).wrong?.mine).toBe(`${at} g7f6`);
  });
});

describe('a card’s lines', () => {
  const card = (game: Partial<NonNullable<TacticCard['game']>>): TacticCard =>
    ({ id: 'g:x:1', source: 'game', puzzle: { game: { id: 'x', pgn: '' }, puzzle: { id: 'x', rating: 0, solution: ['f5d3', 'e2d3', 'f4f6'], themes: [], initialPly: 0 } }, game: { id: 'x', played: 'Qg5', you: 'black', opponent: '', playedAt: 0, ...game }, step: 0, streak: 0, due: 0, createdAt: 0 }) as TacticCard;

  it('the puzzle’s solution first, then the others; one left over for another first move is dropped', () => {
    expect(solutionLines(card({}))).toEqual([['f5d3', 'e2d3', 'f4f6']]);
    expect(solutionLines(card({ variations: [['f5d3', 'g3f4', 'd3e2'], ['f4g5', 'f6e4']] }))).toEqual([['f5d3', 'e2d3', 'f4f6'], ['f5d3', 'g3f4', 'd3e2']]);
  });

  it('worked out an older way: done again; a newer version of the app’s is left alone', () => {
    expect([undefined, true, 3].map((lineChecked) => needsLine(card({ lineChecked })))).toEqual([true, true, true]);
    expect([4, 5].map((lineChecked) => needsLine(card({ lineChecked })))).toEqual([false, false]);
  });
});
