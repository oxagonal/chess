import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { keyOf, playSan, startPos } from '../lib/chess';
import { depthAfter, linesAfter, opensPicker, orderedChoices, pickerPlace, pickerRows, shareText, siblingMove, moveShares } from '../lib/variationPicker';
import { depthText } from '../components/VariationPicker';

/** The position after some moves, as a key. */
function at(sans: string): string {
  let pos = startPos();
  for (const s of sans.split(' ').filter(Boolean)) pos = playSan(pos, s)!.pos;
  return keyOf(pos);
}

// A White chapter: after 1.e4 three replies (c5 with two lines, e5 with one, e6 with none after 2.d4), and a
// position where you play two moves (2.Nf3 and 2.Nc3 against 1...c5).
const graph = new RepGraph(
  'white',
  movesFromLines('ch', 'white', ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3', 'e4 c5 Nf3 Nc6 d4', 'e4 c5 Nc3 Nc6', 'e4 e5 Nf3 Nc6 Bb5', 'e4 e6 d4']),
);
// How often each position comes up (as a coverage run says): 1...c5 in half the games, 1...e5 a third, 1...e6 the rest.
const reach: Record<string, number> = {
  [at('')]: 1,
  [at('e4')]: 1,
  [at('e4 c5')]: 0.5,
  [at('e4 e5')]: 0.33,
  [at('e4 e6')]: 0.17,
  [at('e4 c5 Nf3')]: 0.35,
  [at('e4 c5 Nc3')]: 0.15,
};

describe('the variation picker: when → opens it', () => {
  it('opens at a branch you have not gone down', () => {
    expect(opensPicker({ cursor: 1, lineLength: 1, choices: 3, memory: false })).toBe(true);
    // At the end of a longer line it's the same: the line you're on stops here.
    expect(opensPicker({ cursor: 4, lineLength: 4, choices: 2, memory: false })).toBe(true);
  });
  it('follows the line you are on when it goes on past the branch', () => {
    expect(opensPicker({ cursor: 1, lineLength: 5, choices: 3, memory: false })).toBe(false);
  });
  it('just plays the move where there is only one (or none)', () => {
    expect(opensPicker({ cursor: 2, lineLength: 2, choices: 1, memory: false })).toBe(false);
    expect(opensPicker({ cursor: 2, lineLength: 2, choices: 0, memory: false })).toBe(false);
  });
  it('never opens while you play from memory (it would give the answers away)', () => {
    expect(opensPicker({ cursor: 1, lineLength: 1, choices: 3, memory: true })).toBe(false);
  });
});

describe('the variation picker: its rows', () => {
  it('lists the commonest move first (the one → → plays), ties in the chapter’s order', () => {
    const kids = graph.childrenOf(at('e4'));
    expect(orderedChoices(kids, reach).map((m) => m.san)).toEqual(['c5', 'e5', 'e6']);
    // Without a coverage run: the chapter's own order.
    expect(orderedChoices(kids, undefined).map((m) => m.san)).toEqual(kids.map((m) => m.san));
    const reversed = { ...reach, [at('e4 e6')]: 0.6 };
    expect(orderedChoices(kids, reversed).map((m) => m.san)).toEqual(['e6', 'c5', 'e5']);
  });

  it('says how often each is played and how far your lines go after it', () => {
    const rows = pickerRows(graph, at('e4'), reach, 1);
    expect(rows.map((r) => r.san)).toEqual(['c5', 'e5', 'e6']);
    expect(rows.map((r) => shareText(r.share))).toEqual(['50%', '33%', '17%']);
    // 1...c5: the longest line goes 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3, seven moves after it, to move 5; three line ends.
    expect(rows[0]).toMatchObject({ mine: false, plies: 7, toMove: 5, lines: 3 });
    expect(rows[1]).toMatchObject({ plies: 3, toMove: 3, lines: 1 });
    // 1...e6 2.d4: your move ends the line.
    expect(rows[2]).toMatchObject({ plies: 1, toMove: 2, lines: 1 });
    // On average: 1...c5's three lines go on 7, 3 and 2 plies (4, two moves); 1...e5's one goes on 3 plies.
    expect(rows[0].avgPlies).toBe(4);
    expect(rows.map((r) => depthText(r))).toEqual(['avg 2 moves · 3 lines', '2 moves · 1 line', '1 move · 1 line']);
    expect(depthText({ plies: 0, mine: false, lines: 0, avgPlies: 0 })).toBe('no answer yet');
  });

  it('gives your own moves as often as you play each', () => {
    const rows = pickerRows(graph, at('e4 c5'), reach, 2);
    expect(rows.map((r) => [r.san, r.mine, shareText(r.share)])).toEqual([
      ['Nf3', true, '70%'],
      ['Nc3', true, '30%'],
    ]);
  });

  it('counts a line that stops at the move as going nowhere', () => {
    expect(depthAfter(graph, at('e4 e6 d4'))).toBe(0);
    expect(linesAfter(graph, at('e4 e6 d4'))).toBe(1);
    expect(shareText(undefined)).toBe('');
    expect(shareText(0.001)).toBe('<1%');
  });
});

describe('↑↓ outside the picker: the other moves from the same position', () => {
  const e5 = graph.edge(at('e4'), 'e5')!;
  it('goes to the move before or after, in the picker’s order', () => {
    expect(siblingMove(graph, reach, e5, 1)?.san).toBe('e6');
    expect(siblingMove(graph, reach, e5, -1)?.san).toBe('c5');
  });
  it('stops at the ends, and for a move the chapter does not have', () => {
    expect(siblingMove(graph, reach, graph.edge(at('e4'), 'c5'), -1)).toBeUndefined();
    expect(siblingMove(graph, reach, graph.edge(at('e4'), 'e6'), 1)).toBeUndefined();
    expect(siblingMove(graph, reach, { fromKey: at('e4'), san: 'd5' }, 1)).toBeUndefined();
    expect(siblingMove(graph, reach, undefined, 1)).toBeUndefined();
  });
});

describe('where the picker goes over the board', () => {
  it('over the lower part, unless the arrows are mostly there', () => {
    // Black's replies (White's board): near the top.
    expect(pickerPlace(['c7c5', 'e7e5', 'e7e6'], 'white')).toBe('bottom');
    // Your own moves as White: from the foot of the board.
    expect(pickerPlace(['g1f3', 'b1c3'], 'white')).toBe('top');
    // The same moves on Black's board are near the top.
    expect(pickerPlace(['g1f3', 'b1c3'], 'black')).toBe('bottom');
  });
});

describe("how often each move is played (its arrow's weight)", () => {
  const theirs = [{ toKey: 'a', mine: false }, { toKey: 'b', mine: false }, { toKey: 'c', mine: false }];
  it('theirs: by how often the position after it is reached', () => {
    expect(moveShares(theirs, 'here', { here: 0.5, a: 0.25, b: 0.05 })).toEqual([0.5, 0.1, undefined]);
    expect(moveShares(theirs, 'here', undefined)).toEqual([undefined, undefined, undefined]);
  });
  it('yours: by the shares you set, not the games', () => {
    const yours = [{ toKey: 'a', mine: true, share: 0.7 }, { toKey: 'b', mine: true }];
    expect(moveShares(yours, 'here', { here: 1, a: 0.1, b: 0.9 }).map((x) => x!.toFixed(2))).toEqual(['0.70', '0.30']);
    expect(moveShares([{ toKey: 'a', mine: true }, { toKey: 'b', mine: true }], 'here', { here: 1, a: 1, b: 1 })).toEqual([undefined, undefined]);
  });
});
