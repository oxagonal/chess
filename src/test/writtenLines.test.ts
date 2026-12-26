import { describe, expect, it } from 'vitest';
import { noteLines, noteSegments, writtenLineAt, writtenLines, type NoteContext } from '../lib/noteMoves';
import { positionsOf } from '../lib/chess';

/** A note's place: after the last of `sans`, or before it. */
const at = (sans: string): NoteContext => {
  const game = positionsOf(sans.split(' '));
  const n = game.length - 1;
  return { bases: [game[n], game[n - 1]], basePlies: [n, n - 1], game };
};
const london = at('Nf3 d5 d4 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 cxd4 exd4 Nh5 Be3 Bd6 Ne5 Nf6 f4 Qb6 Qb3 Ng8');
// (Made-up words around the moves, as everywhere in these tests.)
const text =
  'Black wants to push the knight away with ...f6. The other one comes to h6 or e7.A game from last year: 12.Bd3 Nh6 13.Qxb6 axb6 14.g3 f6 with an open a-file 15.Nef3 Bd7, and Black was fine.';
const lines = (t: string, c = london) => writtenLines(noteSegments(t, c));
const plain = (t: string, c = london) => lines(t, c).map((l) => l.sans.join(' '));

describe('lines and ideas in a note', () => {
  it('has the line that was played, and leaves the plan out', () => {
    const [l, ...more] = lines(text);
    expect(more).toEqual([]);
    expect(l.sans.join(' ')).toBe('Bd3 Nh6 Qxb6 axb6 g3 f6 Nef3 Bd7');
    expect([l.first, l.last]).toEqual(['12.Bd3', '15...Bd7']);
    expect(l.from).toBe(london.bases[0]);
    // The words after a move go with it.
    expect(l.edges.map((e) => e.comment)).toEqual([undefined, undefined, undefined, undefined, undefined, 'with an open a-file', undefined, 'and Black was fine.']);
    // Every move goes on from the one before it.
    l.edges.slice(1).forEach((e, i) => expect(e.fromKey).toBe(l.edges[i].toKey));
  });

  it('turning a whole note into lines leaves the plan in the words too', () => {
    const { lead, edges } = noteLines(noteSegments(text, london));
    expect(edges).toHaveLength(8);
    expect(lead).toBe('Black wants to push the knight away with ...f6. The other one comes to h6 or e7. A game from last year:');
  });

  it('a move only mentioned is an idea; moves with a number, or two in a row, are a line', () => {
    expect(plain('White can start with Bd3 or Be2.')).toEqual([]);
    expect(plain('White can start with 12.Bd3 or with Be2.')).toEqual(['Bd3']);
    expect(plain('Then Bd3 Nh6 is common.')).toEqual(['Bd3 Nh6']);
    expect(plain('Then 12. Bd3 Nh6 13. Qxb6 is common.')).toEqual(['Bd3 Nh6 Qxb6']);
    // An idea at the end of a line isn't part of it.
    expect(plain('12.Bd3 Nh6 13.Qxb6 axb6. Now g3 makes sense.')).toEqual(['Bd3 Nh6 Qxb6 axb6']);
  });

  it('two tries are two lines, in brackets or not', () => {
    expect(plain('12.Bd3 Nh6 (12...Nge7 13.O-O) 13.Qxb6')).toEqual(['Bd3 Nge7 O-O', 'Bd3 Nh6 Qxb6']);
    expect(plain('12.Bd3 Nh6 13.Qxb6 12.Be2 Nge7')).toEqual(['Bd3 Nh6 Qxb6', 'Be2 Nge7']);
    expect(plain('12.Bd3 Nh6 12.Bd3 Nh6 13.Qxb6')).toEqual(['Bd3 Nh6 Qxb6']);
  });

  it('a move pointed at: the line up to it, and the whole line when it goes on', () => {
    const segs = noteSegments(text, london);
    const on = (san: string, n = 0) => writtenLineAt(segs, segs.filter((s) => s.move?.san === san)[n].move!);
    const last = on('Bd7')!;
    expect(last.upTo.sans).toHaveLength(8);
    expect(last.whole).toBeUndefined();
    const mid = on('axb6')!;
    expect(mid.upTo.sans.join(' ')).toBe('Bd3 Nh6 Qxb6 axb6');
    expect(mid.upTo.last).toBe('13...axb6');
    expect(mid.whole!.last).toBe('15...Bd7');
    // The plan has nothing to add: it's White's move there.
    expect(on('f6')).toBeUndefined();
    // An idea that can be played now can still be added.
    const idea = noteSegments('White can start with Bd3 or Be2.', london);
    expect(writtenLineAt(idea, idea.filter((s) => s.move)[1].move!)!.upTo.edges).toHaveLength(1);
  });

  it('without the move numbers of the note’s place, the moves have none', () => {
    const l = lines('Then Bd3 Nh6 is common.', { bases: london.bases })[0];
    expect([l.first, l.last]).toEqual(['Bd3', 'Nh6']);
  });
});
