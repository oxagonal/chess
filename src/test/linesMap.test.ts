import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keysAlong } from '../lib/pgn';
import { START_KEY } from '../lib/chess';
import { familiesFrom, linesMapLayout, pathTo, type MapNode } from '../lib/linesMap';
import type { CoverageGap } from '../lib/types';

const keyAfter = (line: string) => keysAlong(line.split(' ')).keys.at(-1)!;
const all = (m: ReturnType<typeof linesMapLayout>) => [...m.nodes.values()];

describe('the map of your lines', () => {
  const g = new RepGraph('white', movesFromLines('w', 'white', ['d4 d5 c4 e6 Nc3', 'd4 e6 c4 d5 Nc3', 'e4 e5 Nf3']));

  it('draws each position once, with every other move order into it as a join', () => {
    const m = linesMapLayout(g);
    const qgd = keyAfter('d4 d5 c4 e6');
    const bars = all(m).filter((n) => n.key === qgd);
    expect(bars.map((n) => n.kind).sort()).toEqual(['joins', 'move']);
    // Its own bar is the first way in found (the shallowest, then the first move order); the join comes from the other.
    expect(bars.find((n) => n.kind === 'move')!.sans).toEqual(['d4', 'd5', 'c4', 'e6']);
    expect(bars.find((n) => n.kind === 'joins')!.sans).toEqual(['d4', 'e6', 'c4', 'd5']);
    expect(m.ways.get(qgd)).toHaveLength(2);
  });

  it('shares each bar’s height out among its moves, by lines or by how often you meet them', () => {
    const m = linesMapLayout(g);
    const kids = (n: MapNode) => n.kids.map((id) => m.nodes.get(id)!);
    // Every bar's moves fill it exactly.
    for (const n of all(m))
      if (n.kids.length) {
        const ks = kids(n);
        expect(ks[0].y0).toBeCloseTo(n.y0);
        expect(ks.at(-1)!.y1).toBeCloseTo(n.y1);
      }
    const d4 = m.nodes.get(keyAfter('d4'))!;
    const e4 = m.nodes.get(keyAfter('e4'))!;
    expect(d4.lines).toBe(2);
    // d4 first (more lines), and taller.
    expect(m.root.kids[0]).toBe(d4.id);
    expect(d4.y1 - d4.y0).toBeGreaterThan(e4.y1 - e4.y0);
    const probs: Record<string, number> = { [START_KEY]: 1, [keyAfter('e4')]: 0.8, [keyAfter('d4')]: 0.2 };
    const byProb = linesMapLayout(g, { prob: (k) => probs[k], soften: 1 });
    expect(byProb.byProb).toBe(true);
    expect(byProb.root.kids[0]).toBe(keyAfter('e4'));
    const e4p = byProb.nodes.get(keyAfter('e4'))!;
    expect(e4p.y1 - e4p.y0).toBeCloseTo(0.8);
    // Softened, a rare line gets more than its share.
    const soft = linesMapLayout(g, { prob: (k) => probs[k] }).nodes.get(keyAfter('d4'))!;
    expect(soft.y1 - soft.y0).toBeGreaterThan(0.2);
  });

  it('shows the run’s holes where they are, and where your move is missing', () => {
    const at = keyAfter('e4 e5 Nf3');
    const gap: CoverageGap = { fromKey: at, san: 'Nc6', uci: 'b8c6', prob: 0.2, freq: 0.7, games: 100, path: ['e4', 'e5', 'Nf3'] };
    const m = linesMapLayout(g, { gaps: [gap], unanswered: [{ key: keyAfter('d4 d5 c4 e6 Nc3'), prob: 0.01, path: [], myTurn: false }] });
    const hole = all(m).find((n) => n.kind === 'hole')!;
    expect(hole).toMatchObject({ san: 'Nc6', sans: ['e4', 'e5', 'Nf3', 'Nc6'], key: keyAfter('e4 e5 Nf3 Nc6'), parent: at });
    // (After Nc3 it's their move: only a position with your move missing gets one.)
    expect(all(m).filter((n) => n.kind === 'unanswered')).toHaveLength(0);
    const black = new RepGraph('black', movesFromLines('b', 'black', ['e4 c5 Nf3']));
    const u = linesMapLayout(black, { unanswered: [{ key: keyAfter('e4 c5 Nf3'), prob: 0.3, path: [], myTurn: true }] });
    expect(all(u).find((n) => n.kind === 'unanswered')).toMatchObject({ parent: keyAfter('e4 c5 Nf3') });
  });

  it('colors by where the lines first split, and finds the way to a bar', () => {
    const one = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3', 'e4 c5 Nf3', 'e4 e6 d4']));
    const m = linesMapLayout(one);
    const f = familiesFrom(m, m.root.id);
    // 1.e4 is the trunk (no color); the three replies each get one, kept down their lines.
    expect(f.has(keyAfter('e4'))).toBe(false);
    expect(new Set([f.get(keyAfter('e4 e5')), f.get(keyAfter('e4 c5')), f.get(keyAfter('e4 e6'))]).size).toBe(3);
    expect(f.get(keyAfter('e4 c5 Nf3'))).toBe(f.get(keyAfter('e4 c5')));
    expect(pathTo(m, keyAfter('e4 c5 Nf3')).map((n) => n.san ?? 'start')).toEqual(['start', 'e4', 'c5', 'Nf3']);
  });
});
