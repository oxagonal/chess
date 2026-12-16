import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keysAlong } from '../lib/pgn';
import { START_KEY } from '../lib/chess';
import { arcPath, sunburstLayout } from '../lib/sunburst';

const keyAfter = (line: string) => keysAlong(line.split(' ')).keys.at(-1)!;

describe('the repertoire sunburst', () => {
  // Two move orders into the same Queen's Gambit Declined position.
  const g = new RepGraph('white', movesFromLines('w', 'white', ['d4 d5 c4 e6 Nc3', 'd4 e6 c4 d5 Nc3', 'e4 e5 Nf3']));

  it('draws a position once, where it’s reached soonest, and links the other way in', () => {
    const s = sunburstLayout(g, { maxDepth: 10 });
    const qgd = keyAfter('d4 d5 c4 e6');
    const at = s.nodes.filter((n) => n.key === qgd);
    expect(at).toHaveLength(2);
    const stub = at.find((n) => n.transposedTo)!;
    const main = at.find((n) => !n.transposedTo)!;
    expect(stub.transposedTo).toBe(main.id);
    expect(s.links).toContainEqual([stub.id, main.id]);
    // The stub isn't expanded: Nc3 appears only under the main way in.
    expect(s.nodes.filter((n) => n.san === 'Nc3')).toHaveLength(1);
  });

  it('shares each slice out by lines, or by how often you reach the moves', () => {
    const byLines = sunburstLayout(g, { maxDepth: 10 });
    const d4 = byLines.nodes.find((n) => n.depth === 1 && n.san === 'd4')!;
    const e4 = byLines.nodes.find((n) => n.depth === 1 && n.san === 'e4')!;
    expect(d4.a1 - d4.a0).toBeCloseTo(2 / 3);
    expect(e4.a1 - e4.a0).toBeCloseTo(1 / 3);
    // With probabilities: after 1.d4, ...d5 is met 60% of the time and ...e6 10%: 30% of the ring is games leaving the lines.
    const probs: Record<string, number> = { [START_KEY]: 1, [keyAfter('d4')]: 0.5, [keyAfter('e4')]: 0.5, [keyAfter('d4 d5')]: 0.3, [keyAfter('d4 e6')]: 0.05, [keyAfter('e4 e5')]: 0.25 };
    const byProb = sunburstLayout(g, { maxDepth: 10, prob: (k) => probs[k] });
    expect(byProb.byProb).toBe(true);
    const d5 = byProb.nodes.find((n) => n.san === 'd5' && n.depth === 2)!;
    expect(d5.a1 - d5.a0).toBeCloseTo(0.5 * 0.6);
  });

  it('stops at the depth asked for, and draws arcs', () => {
    expect(sunburstLayout(g, { maxDepth: 2 }).depth).toBe(2);
    expect(arcPath(10, 20, 0, 0.25)).toMatch(/^M/);
    expect(arcPath(10, 20, 0, 1)).toContain('Z');
  });
});
