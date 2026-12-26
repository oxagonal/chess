import { describe, expect, it } from 'vitest';
import type { Position } from 'chessops/chess';
import { keyOf, playSan, posFromFen, startPos } from '../lib/chess';
import { keysTo, lineMoveContext, noteLines, noteSegments } from '../lib/noteMoves';

const after = (sans: string) => {
  const ps: Position[] = [startPos()];
  for (const s of sans.split(' ')) ps.push(playSan(ps[ps.length - 1], s)!.pos);
  return ps;
};
// A note on 3...a6 of a Ruy Lopez.
const game = after('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6');
const ctx = { bases: [game[6], game[5]], game };
const moves = (text: string) => noteSegments(text, ctx).filter((s) => s.move).map((s) => s.move!.san);

describe('moves in a note', () => {
  it('finds a line written in a sentence, and leaves the words alone', () => {
    const segs = noteSegments('I expected Bxc6 dxc6 O-O and then f6 holds.', ctx);
    expect(segs.map((s) => s.text).join('')).toBe('I expected Bxc6 dxc6 O-O and then f6 holds.');
    expect(segs.filter((s) => s.move).map((s) => s.move!.san)).toEqual(['Bxc6', 'dxc6', 'O-O', 'f6']);
    // f6 goes on from where the line left off (after O-O, Black's move).
    const f6 = segs.find((s) => s.move?.san === 'f6')!.move!;
    expect(f6.line).toEqual(['Bxc6', 'dxc6', 'O-O', 'f6']);
  });

  it('tries the position before the note’s move too, and takes only the legal part of a run', () => {
    // 3...a6 was the note's move; "Nf6" is Black's other try there (the Berlin), from before it.
    expect(moves('Better was Nf6 instead.')).toEqual(['Nf6']);
    // Qh5 isn't legal after Ba4: it stays a word.
    expect(moves('After Ba4 Qh5 nothing.')).toEqual(['Ba4']);
  });

  it('uses move numbers for the game’s own moves, ends a run at a comma, and starts again on a new line', () => {
    expect(noteSegments('Here 4...Nf6 was the move.', ctx).find((s) => s.move)?.move?.before).toBe(game[7]);
    // A list: each its own idea from the note's position.
    expect(moves('Simple moves: Ba4, Bxc6, d4.')).toEqual(['Ba4', 'Bxc6', 'd4']);
    const two = noteSegments('Bxc6 dxc6\nO-O', ctx).filter((s) => s.move);
    expect(two[2].move!.line).toEqual(['O-O']);
  });

  it('keeps the punctuation and marks around a move outside the link', () => {
    const segs = noteSegments('(Bxc6!?) and Ba4.', ctx);
    expect(segs.map((s) => (s.move ? `[${s.text}]` : s.text)).join('')).toBe('([Bxc6!?]) and [Ba4].');
    expect(moves('in 1990, a year')).toEqual([]);
  });
});

describe('variations in brackets', () => {
  it('reads ( … ) as instead of the last move, and goes back to the line after it', () => {
    const segs = noteSegments('Bxc6 dxc6 (bxc6 d4 exd4) O-O and Black is fine.', ctx).filter((s) => s.move);
    expect(segs.map((s) => s.move!.san)).toEqual(['Bxc6', 'dxc6', 'bxc6', 'd4', 'exd4', 'O-O']);
    expect(segs[2].move!.line).toEqual(['Bxc6', 'bxc6']);
    expect(segs[4].move!.line).toEqual(['Bxc6', 'bxc6', 'd4', 'exd4']);
    expect(segs[5].move!.line).toEqual(['Bxc6', 'dxc6', 'O-O']);
  });

  it('nests, and leaves brackets around words alone', () => {
    const segs = noteSegments('Bxc6 dxc6 (bxc6 d4 (O-O Nf6) exd4) O-O', ctx).filter((s) => s.move);
    expect(segs.map((s) => s.move!.line.join(' '))).toEqual(['Bxc6', 'Bxc6 dxc6', 'Bxc6 bxc6', 'Bxc6 bxc6 d4', 'Bxc6 bxc6 O-O', 'Bxc6 bxc6 O-O Nf6', 'Bxc6 bxc6 d4 exd4', 'Bxc6 dxc6 O-O']);
    // "(a quiet move)" isn't a variation: O-O goes on after Ba4.
    const plain = noteSegments('Ba4 (a quiet move) Be7', ctx).filter((s) => s.move);
    expect(plain.map((s) => s.move!.line.join(' '))).toEqual(['Ba4', 'Ba4 Be7']);
    // Words in brackets inside a variation don't close it.
    const inside = noteSegments('Bxc6 dxc6 (bxc6 (a mistake) d4) O-O', ctx).filter((s) => s.move);
    expect(inside.map((s) => s.move!.line.join(' '))).toEqual(['Bxc6', 'Bxc6 dxc6', 'Bxc6 bxc6', 'Bxc6 bxc6 d4', 'Bxc6 dxc6 O-O']);
  });
});

describe('Chessable’s way: numbers going back in the line, and turning a note into lines', () => {
  // A made-up note on 3...a6: the Berlin instead, with two tries for White written one after the other.
  const text = 'The Berlin: 3...Nf6 4.O-O Nxe4 4.d3 Bc5 5.c3 is slower and quieter.';

  it('reads a move number that goes back as instead of the move there, with or without the game’s numbers', () => {
    for (const c of [ctx, { bases: ctx.bases }]) {
      const segs = noteSegments(text, c).filter((s) => s.move);
      expect(segs.map((s) => s.move!.line.join(' '))).toEqual(['Nf6', 'Nf6 O-O', 'Nf6 O-O Nxe4', 'Nf6 d3', 'Nf6 d3 Bc5', 'Nf6 d3 Bc5 c3']);
    }
  });

  it('turns the note into moves with the words after each as its comment, and keeps the words before', () => {
    const { lead, edges } = noteLines(noteSegments(text, ctx));
    expect(lead).toBe('The Berlin:');
    expect(edges.map((e) => e.san)).toEqual(['Nf6', 'O-O', 'Nxe4', 'd3', 'Bc5', 'c3']);
    expect(edges.find((e) => e.san === 'c3')?.comment).toBe('is slower and quieter.');
    expect(edges.find((e) => e.san === 'Nxe4')?.comment).toBeUndefined();
    // The tries start where they branch: both from the position after 3...Nf6.
    const o = edges.find((e) => e.san === 'O-O')!;
    const d3 = edges.find((e) => e.san === 'd3')!;
    expect(o.fromKey).toBe(d3.fromKey);
    // Brackets work the same.
    const br = noteLines(noteSegments('Bxc6 dxc6 (bxc6 d4) O-O wins a pawn back.', ctx));
    expect(br.edges.map((e) => e.san)).toEqual(['Bxc6', 'dxc6', 'bxc6', 'd4', 'O-O']);
    expect(br.edges.find((e) => e.san === 'O-O')?.comment).toBe('wins a pawn back.');
  });
});

describe('a reply left out', () => {
  it('fills in the recapture when the next move written is the same side’s again', () => {
    // After 4...Nf6 (made-up): "Bxc6 still. Then d4" leaves out ...dxc6 or ...bxc6: two recaptures, so no guess.
    expect(moves('Bxc6 still. Then d4.')).toEqual(['Bxc6', 'd4']);
    const unclear = noteSegments('Bxc6 still. Then d4.', ctx).filter((s) => s.move);
    expect(unclear[1].move!.line).toEqual(['d4']);
    // A forced recapture: after Rxf8+ only Kxf8 is legal, so "Then Qxh7" goes on after it.
    const forced = posFromFen('5rk1/6pp/8/8/8/3Q4/8/5RK1 w - - 0 1')!;
    const segs = noteSegments('Rxf8+ is simple. Then Qxh7 wins.', { bases: [forced] }).filter((s) => s.move);
    expect(segs.map((s) => s.move!.line.join(' '))).toEqual(['Rxf8+', 'Rxf8+ Kxf8 Qxh7']);
  });
});

describe('stepping through a note’s line', () => {
  it('knows the whole line each move is part of', () => {
    const segs = noteSegments('Bxc6 dxc6 (bxc6 d4) O-O and Black is fine.', ctx).filter((s) => s.move);
    expect(segs[0].move!.full).toEqual(['Bxc6', 'dxc6', 'O-O']);
    expect(segs[2].move!.full).toEqual(['Bxc6', 'bxc6', 'd4']);
  });
});

describe('whose move, and when: move numbers, "...", and plans for later', () => {
  // A Closed Catalan, the note on 13.Qc2 (ply 24): Black to move after it.
  const cat = after('d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O c6 Qc2 Nbd7 Nbd2 b6 e4 dxe4 Nxe4 Nxe4 Qxe4 Bb7 Rd1 Nf6 Qc2');
  const onQc2 = { bases: [cat[25], cat[24]], basePlies: [25, 24], game: cat };
  const found = (text: string, c = onQc2) => noteSegments(text, c).filter((s) => s.move).map((s) => s.move!);

  it('"an eventual c5 (compared to 13.Qe2)": White’s c5 later, and 13.Qe2 instead of 13.Qc2', () => {
    const [c5, qe2] = found('This makes it easier to support an eventual c5 (compared to 13.Qe2)');
    expect(c5.san).toBe('c5');
    expect(c5.later).toBe(true);
    expect(c5.from.turn).toBe('white');
    expect(c5.pos.board.get(34)?.color).toBe('white'); // a pawn of White's on c5
    expect(qe2.san).toBe('Qe2');
    expect(qe2.later).toBeUndefined();
    // From the position before 13.Qc2: the queen goes from e4, not on after c5.
    expect(qe2.before).toBe(cat[24]);
    expect(qe2.line).toEqual(['Qe2']);
  });

  it('"...c5" is Black’s, now; with "better" a bare White move is instead of the note’s move', () => {
    const [b] = found('Now ...c5 frees the bishop.');
    expect(b.san).toBe('c5');
    expect(b.later).toBeUndefined();
    expect(b.before.turn).toBe('black');
    const [w] = found('Better was Qe2, keeping e4 covered.');
    expect(w.later).toBeUndefined();
    expect(w.before).toBe(cat[24]);
  });

  it('the reply, or a move only Black can make: Black’s move now, as before', () => {
    expect(found('The reply Nd5 is forced.')[0].before.turn).toBe('black');
    // (White has no knight move to e4 here: Black's ...Ne4.)
    const [ne4] = found('Ne4 hits the queen.');
    expect(ne4.later).toBeUndefined();
    expect(ne4.before.turn).toBe('black');
  });

  it('a run after a numbered move goes on by turns, not by the convention', () => {
    const line = found('13.Qe2 c5 14.dxc5 Bxc5');
    expect(line.map((m) => m.san)).toEqual(['Qe2', 'c5', 'dxc5', 'Bxc5']);
    expect(line.every((m) => !m.later)).toBe(true);
    expect(line[1].before.turn).toBe('black');
  });
});

describe('a plan on a saved line', () => {
  // The Exchange Queen's Gambit, its plan written on 6.e3.
  const at = after('d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3');
  const keys = at.map((p) => keyOf(p));
  const line = keys.slice(1).map((toKey, i) => ({ fromKey: keys[i], toKey }));
  const last = line[line.length - 1];

  it('reads its move numbers along the line', () => {
    expect(keysTo(line, last)).toEqual(keys.slice(0, -1));
    expect(keysTo(line, { fromKey: 'x', toKey: 'y' })).toBeUndefined();
    const plan = lineMoveContext(last, keysTo(line, last))!;
    expect(plan.basePlies).toEqual([11, 10]);
    const found = noteSegments('If 6...Ne4 7.Bxe7 Qxe7 8.Nxd5 we win a pawn.', plan).flatMap((s) => (s.move ? [s.move] : []));
    expect(found.map((m) => m.san)).toEqual(['Ne4', 'Bxe7', 'Qxe7', 'Nxd5']);
    expect(keyOf(found[0].before)).toBe(last.toKey);
  });

  it('reads your own next moves as ideas for later, and works without the line', () => {
    const plan = lineMoveContext(last)!;
    expect(plan.game).toBeUndefined();
    const found = noteSegments('Bd3 and Qc2, then castle.', plan).flatMap((s) => (s.move ? [s.move] : []));
    expect(found.map((m) => [m.san, !!m.later])).toEqual([['Bd3', true], ['Qc2', true]]);
  });
});
