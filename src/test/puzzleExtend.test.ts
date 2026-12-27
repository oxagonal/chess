import { describe, expect, it } from 'vitest';
import { keyOf, legalMoves, playSan, playUci, posFromFen, startPos } from '../lib/chess';
import { MoveTree, toAnswer } from '../lib/moveTree';
import { addedLines, MOST_FIND, plainAnswer, stillOnly, SURE_DEPTH } from '../lib/puzzleExtend';
import type { Ask, Line } from '../lib/solutionTree';

/** After 1.e4 e5 2.Nf3 Nc6 3.Bc4 d6 4.Nc3 Bg4 5.h3 Bh5: 6.Nxe5 (Lichess's way: 6...Bxd1 7.Bxf7+ Ke7 8.Nd5#). */
const line = (sans: string, from = startPos()) => {
  let pos: ReturnType<typeof startPos> = from;
  return sans.split(' ').map((san) => {
    const m = playSan(pos, san)!;
    pos = m.pos;
    return m;
  });
};
const START = line('e4 e5 Nf3 Nc6 Bc4 d6 Nc3 Bg4 h3 Bh5').at(-1)!.pos;
const uci = (sans: string) => line(sans, START).map((m) => m.uci);
const SOLUTION = uci('Nxe5 Bxd1 Bxf7+ Ke7 Nd5#');
const after = (sans: string) => (sans ? line(sans, START).at(-1)!.pos : START);

/** Stockfish, made up: what it says after each line (White's view), and in every other position two moves as good. */
const says: [string, [string, number][]][] = [
  ['Nxe5', [['Nxe5', 300], ['Bg6', 320], ['Bxd1', 900]]],
  ['Nxe5 Bxd1', [['Bxf7+', 900], ['Kxd1', -300]]],
  ['Nxe5 Nxe5', [['Qxh5', 300], ['Be2', -300]]],
];
const engine = (more: [string, [string, number][]][] = []): { ask: Ask; asked: { key: string; depth: number }[] } => {
  const book = new Map([...says, ...more].map(([at, lines]) => [keyOf(after(at)), lines]));
  const asked: { key: string; depth: number }[] = [];
  return {
    asked,
    ask: async (pos, n, depth): Promise<Line[]> => {
      asked.push({ key: keyOf(pos), depth });
      const lines = book.get(keyOf(pos)) ?? legalMoves(pos).slice(0, 2).map((m) => [m.san, 0] as [string, number]);
      return lines.slice(0, n).map(([san, cp]) => ({ eval: { cp }, moves: [playSan(pos, san)!.uci] }));
    },
  };
};

describe('what Lichess leaves out of a puzzle', () => {
  it('asks another reply whose answer players at your level miss, whole from the first move', async () => {
    const { ask, asked } = engine();
    expect(await addedLines(START, SOLUTION, ask, async () => 0.5)).toEqual([uci('Nxe5 Nxe5 Qxh5')]);
    // (The answer was looked at once more, deeper, before it's asked.)
    expect(asked).toContainEqual({ key: keyOf(after('Nxe5 Nxe5')), depth: SURE_DEPTH });
  });

  it('leaves out the ones most of them find', async () => {
    expect(await addedLines(START, SOLUTION, engine().ask, async () => MOST_FIND + 0.01)).toEqual([]);
  });

  it('leaves out an answer a deeper look has another move for', async () => {
    const { ask } = engine();
    const doubting: Ask = async (pos, n, depth) => (depth === SURE_DEPTH ? [{ eval: { cp: 400 }, moves: [uci('Nxe5 Nxe5 Bb5+')[2]] }, { eval: { cp: 0 }, moves: [uci('Nxe5 Nxe5 Qxh5')[2]] }] : ask(pos, n, depth));
    expect(await addedLines(START, SOLUTION, doubting, async () => 0.5)).toEqual([]);
  });

  it('never asks the reply Lichess has, nor one answered with the move Lichess asks for', async () => {
    const same: [string, [string, number][]][] = [['Nxe5 Bg6', [['Bxf7+', 900], ['d3', -300]]]];
    const lines = await addedLines(START, SOLUTION, engine(same).ask, async () => 0.1);
    expect(lines.map((l) => l[1])).toEqual([uci('Nxe5 Nxe5')[1]]);
  });

  it('goes on where the solution stops while there’s one move to find, and stops at a mate', async () => {
    // (Lichess stopping at 7.Bxf7+: 7...Ke7 8.Nd5# is still to find.)
    const on: [string, [string, number][]][] = [
      ['Nxe5 Bxd1 Bxf7+', [['Ke7', 900]]],
      ['Nxe5 Bxd1 Bxf7+ Ke7', [['Nd5#', 1000], ['Kxd1', -200]]],
    ];
    const lines = await addedLines(START, SOLUTION.slice(0, 3), engine(on).ask, async (_, u) => (u === SOLUTION[4] ? 0.4 : 0.9));
    expect(lines).toEqual([SOLUTION]);
    expect(await addedLines(START, SOLUTION, engine(on).ask, async (_, u) => (u === SOLUTION[4] ? 0.4 : 0.9))).toEqual([]);
  });

  it('without Maia, taking what your last move was attacking already isn’t worth asking', async () => {
    // 6...Nxe5 7.Qxh5: the queen's way to h5 opened with 6.Nxe5, so it was there before their reply.
    expect(plainAnswer(after('Nxe5'), uci('Nxe5 Nxe5')[1], uci('Nxe5 Nxe5 Qxh5')[2])).toBe(true);
    expect(await addedLines(START, SOLUTION, engine().ask)).toEqual([]);
    // Taking back is as plain; a quiet move, or a new target, isn't.
    expect(plainAnswer(after('Nxe5'), 'h5d1', 'e1d1')).toBe(true);
    expect(plainAnswer(after('Nxe5'), 'd8g5', 'e5g4')).toBe(false);
  });

  it('an engine that can’t say adds nothing by mistake: it throws', async () => {
    await expect(addedLines(START, SOLUTION, async () => [], async () => 0.5)).rejects.toThrow();
  });
});

describe('looked at deeper', () => {
  const l = (cp: number, move: string): Line => ({ eval: { cp }, moves: [move] });
  it('has to be the same move, still far better than the next', () => {
    expect(stillOnly([l(300, 'd1h5'), l(-100, 'c4b5')], 'd1h5', 'white')).toBe(true);
    expect(stillOnly([l(300, 'c4b5'), l(-100, 'd1h5')], 'd1h5', 'white')).toBe(false);
    expect(stillOnly([l(300, 'd1h5'), l(290, 'c4b5')], 'd1h5', 'white')).toBe(false);
    expect(stillOnly([l(-300, 'h5d1'), l(100, 'h5g6')], 'h5d1', 'black')).toBe(true);
    expect(stillOnly([l(300, 'd1h5')], 'd1h5', 'white')).toBe(true);
    expect(stillOnly([], 'd1h5', 'white')).toBe(false);
  });
});

describe('what’s still to answer of an added line', () => {
  const added = uci('Nxe5 Nxe5 Qxh5 Nxc4 Qb5+');
  const written = (...lines: string[]) => {
    const tree = new MoveTree(START);
    const put = (ucis: readonly string[], tag: 'mine' | 'solution' | 'extra') => ucis.reduce((id, u) => tree.add(id, u, tag)!, tree.root);
    lines.forEach((l) => put(uci(l), 'mine'));
    put(SOLUTION, 'solution');
    return { tree, put };
  };
  it('is your first move in it you didn’t write', () => {
    expect(toAnswer(written('Nxe5 Bxd1 Bxf7+ Ke7 Nd5#').tree, 'root', added)).toBe(2);
    expect(toAnswer(written('Nxe5 Nxe5').tree, 'root', added)).toBe(2);
    expect(toAnswer(written('Nxe5 Nxe5 Be2').tree, 'root', added)).toBe(2);
    expect(toAnswer(written('Nxe5 Nxe5 Qxh5').tree, 'root', added)).toBe(4);
    expect(toAnswer(written('Nxe5 Nxe5 Qxh5 Nxc4 Qb5+').tree, 'root', added)).toBeUndefined();
  });
  it('counts what you found on the board, their reply only shown', () => {
    const { tree, put } = written('Nxe5 Bxd1 Bxf7+ Ke7 Nd5#');
    const at = put(added.slice(0, 2), 'extra');
    tree.add(at, added[2], 'mine');
    expect(toAnswer(tree, 'root', added)).toBe(4);
    expect(toAnswer(tree, 'root', added.slice(0, 3))).toBeUndefined();
  });
  it('goes by the move you said was your answer', () => {
    const { tree } = written('Nxe5 Nxe5 Qxh5', 'Nxe5 Nxe5 Be2');
    const at = `root ${added[0]} ${added[1]}`;
    expect(toAnswer(tree, 'root', added.slice(0, 3), new Map([[at, `${at} ${playUci(tree.get(at).pos, 'c4e2')!.uci}`]]))).toBe(2);
    expect(toAnswer(tree, 'root', added.slice(0, 3), new Map([[at, `${at} ${added[2]}`]]))).toBeUndefined();
  });
});

it('the positions used are real', () => {
  expect(posFromFen(keyOf(START))).toBeTruthy();
});
