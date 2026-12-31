import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { saveAnnotation } from '../db/annotations';
import { canPromote, glyphsFromNags, lineTree, moveGlyph, nagsOf, otherGlyphs, promoteLine, sanWithGlyphs, sortGlyphs, toggleGlyph, withLineNote, withSharedLineNote, type SavedLine } from '../lib/annotations';
import { biggestSwingsFor, formatEvalShort, swings, withLiveEvals, type GameReview } from '../lib/review';
import { clocksAt, formatClock, formatMoveTime, inferIncrement, moveTimes, timeSpent } from '../lib/clocks';
import { materialBalance } from '../lib/material';
import { countParts, mistakePart, mistakeSays, workOn } from '../lib/takeaways';
import { playSan, startPos } from '../lib/chess';
import { emptySnapshot, mergeSync } from '../lib/syncMerge';
import type { StoredGame } from '../lib/types';

describe('annotations', () => {
  it('keeps one move symbol and one position symbol, observations independent', () => {
    let g = toggleGlyph(undefined, '!?');
    g = toggleGlyph(g, '±');
    g = toggleGlyph(g, 'N');
    expect(g).toEqual(['!?', '±', 'N']);
    g = toggleGlyph(g, '??'); // replaces !?
    g = toggleGlyph(g, '∞'); // replaces ±
    g = toggleGlyph(g, '→');
    expect(g).toEqual(['??', '∞', 'N', '→']);
    expect(toggleGlyph(g, 'N')).toEqual(['??', '∞', '→']); // same again removes it
    expect(toggleGlyph(['□'], '□')).toEqual([]);
    expect(sortGlyphs(['N', '±', '!'])).toEqual(['!', '±', 'N']);
    expect(moveGlyph({ glyphs: ['□', '+−'] })).toBe('□');
    expect(otherGlyphs({ glyphs: ['□', '+−', 'N'] })).toEqual(['+−', 'N']);
  });

  it('saves per move on the game, and an empty annotation removes it', async () => {
    await db.games.clear();
    const game: StoredGame = { id: 'g1', source: 'lichess', account: 'me', url: '', white: 'a', black: 'b', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: 1, sans: ['e4', 'e5', 'Nf3'] };
    await db.games.add(game);
    await saveAnnotation('g1', 0, { glyphs: ['N', '!!'], comment: '  The big idea  ' });
    await saveAnnotation('g1', 2, { glyphs: ['?!'] });
    expect((await db.games.get('g1'))!.annotations).toEqual({ '0': { glyphs: ['!!', 'N'], comment: 'The big idea' }, '2': { glyphs: ['?!'] } });
    await saveAnnotation('g1', 2, { glyphs: [], comment: ' ' });
    await saveAnnotation('g1', 0, undefined);
    // Kept as an empty {} (not removed), so sync can't bring the old annotations back.
    expect((await db.games.get('g1'))!.annotations).toEqual({});
  });

  it('annotates side-line moves', () => {
    let line = { id: 'l1', from: 6, sans: ['Nxd4', 'exd4', 'O-O'] };
    line = withLineNote(line, 1, { glyphs: ['!', 'N'], comment: ' only move ' });
    expect(line).toEqual({ id: 'l1', from: 6, sans: ['Nxd4', 'exd4', 'O-O'], notes: { '1': { glyphs: ['!', 'N'], comment: 'only move' } } });
    expect(withLineNote(line, 1, { glyphs: [] })).toEqual({ id: 'l1', from: 6, sans: ['Nxd4', 'exd4', 'O-O'] });
  });

  it('survives sync when the newer copy of the game has none', () => {
    const base = { id: 'g', source: 'lichess', playedAt: 1, sans: ['e4'] };
    const local = emptySnapshot();
    local.games.set('g', { ...base, annotations: { '0': { glyphs: ['!'] } }, modifiedAt: 5 });
    const remote = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    remote.tables.games.rows = [{ ...base, prepApplied: true, modifiedAt: 9 }];
    const [g] = mergeSync({ local, remote, base: null, now: 10 }).doc.tables.games.rows;
    expect(g.annotations).toEqual({ '0': { glyphs: ['!'] } });
    expect(g.prepApplied).toBe(true);
  });

  it('doesn’t bring back annotations or side lines you cleared', () => {
    const base = { id: 'g', source: 'lichess', playedAt: 1, sans: ['e4'] };
    const local = emptySnapshot();
    local.games.set('g', { ...base, annotations: {}, lines: [], modifiedAt: 9 });
    const remote = mergeSync({ local: emptySnapshot(), remote: null, base: null, now: 0 }).doc;
    remote.tables.games.rows = [{ ...base, annotations: { '0': { glyphs: ['!'] } }, lines: [{ id: 'l', from: 0, sans: ['d4'] }], modifiedAt: 5 }];
    const [g] = mergeSync({ local, remote, base: null, now: 10 }).doc.tables.games.rows;
    expect(g.annotations).toEqual({});
    expect(g.lines).toEqual([]);
  });
});

describe('computer review', () => {
  it('finds each side’s biggest swings separately', () => {
    // White blunders at ply 2 and 4 (small), Black at ply 3 and 5.
    const cp = [0, 0, 0, -400, 300, 250, 900];
    const review: GameReview = { depth: 10, analyzedAt: 0, evals: cp.map((c) => ({ cp: c })), best: cp.map(() => null) };
    expect(biggestSwingsFor(review, 'white').map((s) => s.ply)).toEqual([2, 4]);
    expect(biggestSwingsFor(review, 'black').map((s) => s.ply)).toEqual([3, 5]);
    expect(biggestSwingsFor(review, 'white', 1)).toHaveLength(1);
  });
});

describe('symbols in PGN', () => {
  it('turns symbols into $n codes and back, and writes them after the move', () => {
    expect(nagsOf(['!?', '±', 'N'])).toEqual([5, 16, 146]);
    expect(glyphsFromNags([16, 5, 999, 146])).toEqual(['!?', '±', 'N']);
    expect(glyphsFromNags([1, 2])).toEqual(['?']); // one move symbol: the last wins
    expect(sanWithGlyphs('Nf3', ['!?', '±', 'N'])).toBe('Nf3!? ± N');
    expect(sanWithGlyphs('e4', undefined)).toBe('e4');
    // Miss: a move symbol like the others (it replaces ?), with no PGN code to export.
    expect(toggleGlyph(['?'], '✗')).toEqual(['✗']);
    expect(sanWithGlyphs('Nf3', ['✗'])).toBe('Nf3✗');
    expect(nagsOf(['✗', '±'])).toEqual([16]);
  });
});

describe('eval beside a move', () => {
  it('prints scores like Lichess', () => {
    expect(formatEvalShort({ cp: 118 })).toBe('+1.2');
    expect(formatEvalShort({ cp: -42 })).toBe('−0.4');
    expect(formatEvalShort({ cp: 4 })).toBe('0.0');
    expect(formatEvalShort({ mate: 3 })).toBe('#3');
    expect(formatEvalShort({ mate: -2 })).toBe('#−2');
  });
});

describe('clocks', () => {
  const clocks = [180, 179, 175, 170.5, 160, 9.4];
  it('shows each side’s clock at a position', () => {
    expect(clocksAt(clocks, 0)).toEqual({ white: 180, black: 179 });
    expect(clocksAt(clocks, 1)).toEqual({ white: 180, black: 179 });
    expect(clocksAt(clocks, 3)).toEqual({ white: 175, black: 179 }); // after White's 2nd move
    expect(clocksAt(clocks, 4)).toEqual({ white: 175, black: 170.5 });
    expect(clocksAt(clocks, 6)).toEqual({ white: 160, black: 9.4 });
    expect(clocksAt(undefined, 3)).toEqual({});
  });
  it('works out time spent and formats clocks', () => {
    expect(timeSpent(clocks, 2)).toBe(5);
    expect(timeSpent(clocks, 1)).toBeUndefined();
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(247)).toBe('4:07');
    expect(formatClock(9.44)).toBe('0:09.4');
  });
  it('lists move times with the increment worked out from the clocks', () => {
    // 3+2: White's 2nd move was a 0.1s premove (+1.9), Black's took 4s (+2 = −2).
    const inc = [180, 180, 181.9, 178, 172, 178.5];
    expect(inferIncrement(inc)).toBe(2);
    expect(moveTimes(inc)).toEqual([undefined, undefined, expect.closeTo(0.1), 4, expect.closeTo(11.9), expect.closeTo(1.5)]);
    expect(inferIncrement(clocks)).toBe(0);
    expect(moveTimes(clocks)[2]).toBe(5);
    expect(formatMoveTime(0.84)).toBe('0.8s');
    expect(formatMoveTime(10.5)).toBe('10.5s');
    expect(formatMoveTime(65)).toBe('1:05');
  });
});

describe('material balance', () => {
  const after = (sans: string[]) => sans.reduce((pos, san) => playSan(pos, san)!.pos, startPos());
  it('shows the pieces each side is up and the points ahead', () => {
    expect(materialBalance(startPos())).toEqual({ white: { up: [], plus: 0 }, black: { up: [], plus: 0 } });
    // 1. e4 d5 2. exd5 Qxd5 3. Nc3 Qxg2: White took a pawn, Black took two.
    const m = materialBalance(after(['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxg2']));
    expect(m).toEqual({ white: { up: [], plus: 0 }, black: { up: ['pawn'], plus: 1 } });
    // Trading a knight for a pawn and a bishop: pieces both ways, net points to one side.
    const t = materialBalance(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nd4', 'Nxd4', 'exd4', 'Bxd7+', 'Bxd7']));
    expect(t.white.up).toEqual(['pawn']);
    expect(t.black.up).toEqual(['bishop']);
    expect([t.white.plus, t.black.plus]).toEqual([0, 2]);
  });
});


describe('side lines in the game review', () => {
  // At move 3 (after 1. e4 c5): 2. c3 tried, then 2. d4, and a branch of the c3 line at its 3rd move.
  const c3: SavedLine = { id: 'a', from: 2, sans: ['c3', 'd5', 'exd5'] };
  const d4: SavedLine = { id: 'b', from: 2, sans: ['d4', 'cxd4'] };
  const c3e5: SavedLine = { id: 'c', from: 2, sans: ['c3', 'd5', 'e5'], notes: { '0': { glyphs: ['!'] } } };
  const lines = [c3, d4, c3e5];
  // Written like PGN: an alternative follows the move it replaces, in ( … ).
  type Node = ReturnType<typeof lineTree>[number];
  const write = (first: Node): string => {
    const out: string[] = [];
    for (let kids = [first]; kids.length; kids = kids[0].next) {
      const [main, ...alts] = kids;
      out.push(main.san, ...alts.map((x) => `(${write(x)})`));
    }
    return out.join(' ');
  };
  const show = (ls: SavedLine[]) => lineTree(ls).map((r) => `(${write(r)})`).join(' ');

  it('merges lines by the moves they share, nesting where they split', () => {
    // exd5 and e5 are alternatives at the same spot: e5 in ( … ) after exd5.
    expect(show(lines)).toBe('(c3 d5 exd5 (e5)) (d4 cxd4)');
    const [first] = lineTree(lines);
    expect(first.through).toEqual(['a', 'c']);
    expect(first.next[0].next.map((n) => n.ends.map((l) => l.id))).toEqual([['a'], ['c']]);
  });

  it('promotes a variation ahead of the others at its spot, never past the game', () => {
    expect(canPromote(lines, c3, 0)).toBe(false); // first already
    expect(canPromote(lines, d4, 0)).toBe(true);
    expect(show(promoteLine(lines, d4, 0))).toBe('(d4 cxd4) (c3 d5 exd5 (e5))');
    // Inside a line: e5 becomes the main continuation.
    expect(canPromote(lines, c3e5, 2)).toBe(true);
    expect(canPromote(lines, c3e5, 1)).toBe(false); // d5 is shared, not a branch
    expect(show(promoteLine(lines, c3e5, 2))).toBe('(c3 d5 e5 (exd5)) (d4 cxd4)');
  });

  it('annotates a shared move in every line through it', () => {
    const next = withSharedLineNote(lines, c3, 0, { glyphs: ['!?'] });
    expect(next.map((l) => l.notes?.['0']?.glyphs)).toEqual([['!?'], undefined, ['!?']]);
  });
});

describe('what a game says to work on', () => {
  it('sorts each mistake into a part of your training, by what it was and the phase', () => {
    expect(mistakePart({ how: 'allowed', phase: 'middlegame' })).toBe('tactics');
    expect(mistakePart({ how: 'miscalc', phase: 'middlegame' })).toBe('tactics');
    expect(mistakePart({ how: 'missed', phase: 'opening' })).toBe('tactics');
    expect(mistakePart({ how: 'miscalc', phase: 'opening' })).toBe('tactics');
    expect(mistakePart({ how: 'miscalc', phase: 'endgame' })).toBe('endgames');
    expect(mistakePart({ how: 'unclear', phase: 'opening' })).toBe('openings');
    expect(mistakePart({ how: 'positional', phase: 'middlegame' })).toBe('positional');
    expect(mistakePart({ how: 'missed', phase: 'endgame' })).toBe('endgames');
    // A mate is tactics in an endgame too; and nothing's said where the review can't tell.
    expect(mistakePart({ how: 'missed', pattern: 'missed:mate', phase: 'endgame' })).toBe('tactics');
    expect(mistakePart({ how: 'unclear', phase: 'middlegame' })).toBeUndefined();
  });
  it('says what it was in a few words', () => {
    expect(mistakeSays({ how: 'allowed', pattern: 'allowed:fork' })).toBe('you walked into a fork');
    expect(mistakeSays({ how: 'miscalc' })).toBe('you miscalculated');
    expect(mistakeSays({ how: 'unclear' })).toBeUndefined();
  });
});

describe('deleting a move of a tried line', () => {
  it('cuts every line through it, keeping what another line already shows only once', async () => {
    const { deleteFromMove, deleteLosesNotes } = await import('../lib/annotations');
    const A: SavedLine = { id: 'A', from: 10, sans: ['e4', 'e5', 'Nf3'], notes: { '0': { comment: 'main' }, '2': { glyphs: ['!'] } } };
    const B: SavedLine = { id: 'B', from: 10, sans: ['e4', 'e5', 'Bc4'], notes: { '0': { comment: 'main' } } };
    const C: SavedLine = { id: 'C', from: 4, sans: ['d4'] };
    // Nf3 (A's 3rd move): A is cut back to e4 e5, which B already has — A goes, B stays, C untouched.
    let r = deleteFromMove([A, B, C], A, 2);
    expect(r.lines.map((l) => l.id)).toEqual(['B', 'C']);
    expect(r.keep?.id).toBe('B');
    // e5 (shared by A and B): both go back to e4, as one line, its note kept.
    r = deleteFromMove([A, B, C], A, 1);
    expect(r.lines.map((l) => [l.id, l.sans.join(' ')])).toEqual([
      ['A', 'e4'],
      ['C', 'd4'],
    ]);
    expect(r.lines[0].notes).toEqual({ '0': { comment: 'main' } });
    // The first move: every line through it goes.
    r = deleteFromMove([A, B, C], B, 0);
    expect(r.lines.map((l) => l.id)).toEqual(['C']);
    expect(r.keep).toBeUndefined();
    // Losing notes: A's ! on Nf3 goes with it; deleting Bc4 loses none.
    expect(deleteLosesNotes([A, B, C], A, 2)).toBe(true);
    expect(deleteLosesNotes([A, B, C], B, 2)).toBe(false);
  });
});

describe('the live engine and the computer review', () => {
  const review: GameReview = { depth: 12, analyzedAt: 1, evals: [{ cp: 20 }, { cp: 30 }, { cp: -240 }, { cp: -200 }], best: ['e2e4', 'e7e5', 'd2d4', null] };
  it('a deeper live evaluation replaces the review’s in that position; a shallower one does not', () => {
    const m = withLiveEvals(review, { 2: { cp: -323, depth: 21, best: 'f3e5' }, 1: { cp: 99, depth: 8 } }, 4)!;
    expect(m.evals).toEqual([{ cp: 20 }, { cp: 30 }, { cp: -323, mate: undefined }, { cp: -200 }]);
    expect(m.best[2]).toBe('f3e5');
    expect(m.depth).toBe(12);
  });
  it('without a computer review: the positions you looked at with Stockfish on', () => {
    const m = withLiveEvals(undefined, { 0: { cp: 20, depth: 18, best: 'e2e4' }, 1: { cp: 25, depth: 18 } }, 6)!;
    expect(m.evals).toEqual([{ cp: 20, mate: undefined }, { cp: 25, mate: undefined }]);
    expect(m.complete).toBeUndefined();
    expect(withLiveEvals(undefined, undefined, 6)).toBeUndefined();
    expect(withLiveEvals(review, {}, 4)).toBe(review);
  });
  it('the engine’s own best move is never a mistake, even when the next position was looked at less deeply', () => {
    // The Stockfish box saw +3.7 before White's move (depth 18, best d5e6); the review, shallower, +2.6 after it.
    const r: GameReview = { depth: 12, analyzedAt: 1, evals: [{ cp: 20 }, { cp: 30 }, { cp: 260 }, { cp: 250 }], best: ['e2e4', 'e7e5', 'd5e6', null] };
    const live = { 2: { cp: 373, depth: 18, best: 'd5e6' } };
    const played = ['e2e4', 'e7e5', 'd5e6'];
    expect(swings(withLiveEvals(r, live, 4)!).find((x) => x.ply === 2)?.judgement).toBe('inaccuracy');
    const s = swings(withLiveEvals(r, live, 4, played)!).find((x) => x.ply === 2)!;
    expect([s.loss, s.judgement]).toEqual([0, undefined]);
    // Another move there is still judged by the drop.
    const other = swings(withLiveEvals(r, live, 4, ['e2e4', 'e7e5', 'a2a4'])!).find((x) => x.ply === 2)!;
    expect(other.judgement).toBe('inaccuracy');
    // Without the Stockfish box too.
    expect(withLiveEvals(r, undefined, 4, played)!.played).toEqual(played);
  });
});

describe('what your games say to study', () => {
  it('counts the mistakes of each part, most first, and picks the topic of study with the most', () => {
    const m = (how: 'allowed' | 'positional' | 'unclear', phase: 'opening' | 'middlegame' | 'endgame') => ({ how, phase });
    const w = workOn(countParts([m('allowed', 'middlegame'), m('allowed', 'middlegame'), m('allowed', 'middlegame'), m('positional', 'endgame'), m('unclear', 'endgame'), m('unclear', 'opening'), m('unclear', 'middlegame')]));
    expect(w.parts.map((p) => [p.label, p.n])).toEqual([['Tactics', 3], ['Endgames', 2], ['Openings', 1]]);
    expect([w.topic, w.topicMistakes]).toEqual(['endgames', 2]);
  });
  it('a tie goes to your current focus; tactics alone point to no topic', () => {
    expect(workOn({ openings: 2, positional: 2 }, 'positional').topic).toBe('positional');
    expect(workOn({ openings: 2, positional: 2 }).topic).toBe('openings');
    expect(workOn({ tactics: 9 }).topic).toBeUndefined();
  });
});
