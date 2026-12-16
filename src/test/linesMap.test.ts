import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keysAlong } from '../lib/pgn';
import { START_KEY } from '../lib/chess';
import { branchPath, crossPath, linesMapLayout } from '../lib/linesMap';

const keyAfter = (line: string) => keysAlong(line.split(' ')).keys.at(-1)!;

describe('the map of your lines', () => {
  const g = new RepGraph('white', movesFromLines('w', 'white', ['d4 d5 c4 e6 Nc3', 'd4 e6 c4 d5 Nc3', 'e4 e5 Nf3']));

  it('draws each position once, with every other move order into it as a transposition', () => {
    const m = linesMapLayout(g, { maxDepth: 10 });
    const qgd = keyAfter('d4 d5 c4 e6');
    expect(m.nodes.filter((n) => n.key === qgd)).toHaveLength(1);
    expect(m.transpositions).toContainEqual({ from: keyAfter('d4 e6 c4'), to: qgd, san: 'd5' });
    // Its branch is the first way in found (the shallowest, then the first move order).
    expect(m.nodes.find((n) => n.key === qgd)!.sans).toEqual(['d4', 'd5', 'c4', 'e6']);
  });

  it('shares the circle out by lines, and weighs positions by how often you meet them', () => {
    const m = linesMapLayout(g, { maxDepth: 10 });
    const e4 = m.nodes.find((n) => n.san === 'e4' && n.depth === 1)!;
    const d4 = m.nodes.find((n) => n.san === 'd4' && n.depth === 1)!;
    expect(d4.lines).toBe(2);
    expect(e4.weight).toBeCloseTo(1 / 3);
    const probs: Record<string, number> = { [START_KEY]: 1, [keyAfter('e4')]: 0.6, [keyAfter('d4')]: 0.4 };
    const byProb = linesMapLayout(g, { maxDepth: 10, prob: (k) => probs[k] });
    expect(byProb.byProb).toBe(true);
    expect(byProb.nodes.find((n) => n.san === 'e4' && n.depth === 1)!.weight).toBeCloseTo(0.6);
  });

  it('stops at the depth asked for, and draws its curves', () => {
    expect(linesMapLayout(g, { maxDepth: 3 }).depth).toBe(3);
    expect(branchPath(10, 0, 20, 0.1)).toMatch(/^M.* C/);
    expect(crossPath(20, 0.1, 30, 0.9)).toMatch(/ Q/);
  });
});
