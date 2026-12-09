import { describe, expect, it } from 'vitest';
import { unionGraph } from '../lib/chapters';
import { movesFromLines } from '../lib/lines';
import { choicePositions, movesWith, shareChange, sharesSettled } from '../lib/choices';

describe('your choices', () => {
  // Your Catalan plays 3.g3 after 1.d4 Nf6 2.c4 e6; a chapter filled from a player's games has 3.Nc3 there.
  const moves = [
    ...movesFromLines('cat', 'white', ['d4 Nf6 c4 e6 g3 d5 Bg2', 'e4 e5 Nf3']),
    ...movesFromLines('job', 'white', ['d4 Nf6 c4 e6 Nc3 Bb4 Qc2', 'd4 Nf6 c4 e6 Nc3 d5 cxd5', 'd4 d5 Nc3 Nf6 Bf4']),
  ];
  const g = unionGraph('white', moves);

  it('finds every position where you play more than one move, with the chapters', () => {
    const all = choicePositions(g);
    // (1.e4 or 1.d4 at the start; after 1.d4 Nf6 both play 2.c4.)
    expect(all.map((c) => c.path.map((m) => m.san).join(' '))).toEqual(['', 'd4 Nf6 c4 e6']);
    const catalan = all[1];
    expect(catalan.options.map((o) => [o.move.san, o.chapters])).toEqual([
      ['g3', ['cat']],
      ['Nc3', ['job']],
    ]);
    expect(catalan.settled).toBe(false);
    // Only those touching a chapter; the likeliest first.
    expect(choicePositions(g, { chapter: 'job' }).length).toBe(2);
    const byProb = choicePositions(g, { probs: { [catalan.key]: 0.5, [all[0].key]: 0.1 } });
    expect(byProb[0].key).toBe(catalan.key);
  });

  it('counts what goes with a move you drop', () => {
    const nc3 = g.edge(choicePositions(g)[1].key, 'Nc3')!;
    // 3.Nc3, and 3...Bb4 4.Qc2 and 3...d5 4.cxd5 after it.
    expect(movesWith(g, nc3.id)).toBe(5);
  });

  it('settles a position once you say how often you play each', () => {
    expect(sharesSettled([{}, {}])).toBe(false);
    expect(sharesSettled([{}, { share: 0.1 }])).toBe(true);
    expect(sharesSettled([{ share: 0.5 }, { share: 0.5 }])).toBe(true);
    // A move added after an even split: open again.
    expect(sharesSettled([{ share: 0.5 }, { share: 0.5 }, {}])).toBe(false);
    expect(sharesSettled([{ share: 0.1 }, {}, {}])).toBe(true);
  });

  it('keeps the shares adding up as you change one', () => {
    expect(shareChange([{}, {}], 1, 'even')).toEqual([0.5, 0.5]);
    expect(shareChange([{}, {}], 1, 0.2)).toEqual([undefined, 0.2]);
    // From an even split: the other takes the rest again.
    expect(shareChange([{ share: 0.5 }, { share: 0.5 }], 1, 0.2)).toEqual([undefined, 0.2]);
    expect(shareChange([{ share: 0.1 }, {}, {}], 2, 0.05)).toEqual([0.1, undefined, 0.05]);
    expect(shareChange([{ share: 0.5 }, {}], 0, undefined)).toEqual([undefined, undefined]);
  });
});
