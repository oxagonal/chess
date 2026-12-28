// A lesson position's tag: which part of your training it belongs to, and what's shown before you've answered it.
import { describe, expect, it } from 'vitest';
import { posFromFen } from '../lib/chess';
import { partTag, partThird, phaseAt, sortPosition } from '../lib/lessonPart';
import { endgameSeries, stillAsked, type LessonWork, type Series } from '../lib/lessons';
import type { Line } from '../lib/solutionTree';

const cp = (n: number, ...moves: string[]): Line => ({ eval: { cp: n }, moves });
const mate = (n: number, ...moves: string[]): Line => ({ eval: { mate: n }, moves });
const part = (key: string, ...lines: Line[]) => sortPosition(posFromFen(key)!, lines);

/** Level, ten pieces besides kings and pawns: a middlegame. */
const MIDDLE = '2r2rk1/pp1q1ppp/2n1pn2/3p4/3P4/P1N1PN2/1P1Q1PPP/2R2RK1 w - -';
/** The same with Black's knight on e4 undefended by a pawn, and one with a rook hanging on c8's file. */
const HANGS = '2r2rk1/pp1q1ppp/2n1p3/3p4/3Pn3/P1N1PN2/1P3PPP/2RQ1RK1 w - -';
const START = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -';
const PAWNS = '4k3/8/4K3/4P3/8/8/8/8 w - -';
const BACK_RANK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - -';

describe('sorting a position', () => {
  it('knows the phase from the board alone', () => {
    expect([START, MIDDLE, PAWNS].map((k) => phaseAt(posFromFen(k)!))).toEqual(['opening', 'middlegame', 'endgame']);
  });
  it('several moves about as good and nothing won: positional', () => {
    expect(part(MIDDLE, cp(20, 'b2b4', 'a7a6', 'c3a4'), cp(12, 'f3e5', 'c6e5', 'd4e5'))).toBe('positional');
  });
  it('one move well ahead of the rest, or something won by force: tactics', () => {
    expect(part(MIDDLE, cp(20, 'b2b4', 'a7a6'), cp(-150, 'f3e5', 'c6e5', 'd4e5'))).toBe('tactics');
    expect(part(HANGS, cp(320, 'c3e4', 'd5e4', 'f3d2'), cp(300, 'c3e4'))).not.toBe('tactics');
    expect(part(HANGS, cp(320, 'c3e4', 'a7a6'), cp(300, 'f3d2', 'a7a6'))).toBe('tactics');
  });
  it('taking back in the middle of a trade isn’t a tactic', () => {
    // (White is a knight down, and two pieces can take on e5.)
    const taking = '2r2rk1/pp1q1ppp/4pn2/3pn3/3P4/P1N1P3/1P1Q1PPP/2R2RK1 w - -';
    expect(part(taking, cp(20, 'd4e5', 'f6e4'), cp(15, 'd4e5', 'f6g4'))).toBe('positional');
  });
  it('few pieces is endgames whatever wins, but a forced mate is a tactic', () => {
    expect(part(PAWNS, cp(900, 'e6d6', 'e8d8'), cp(0, 'e6f6'))).toBe('endgames');
    expect(part(BACK_RANK, mate(1, 'd1d8'), cp(400, 'h2h3'))).toBe('tactics');
  });
  it('the opening is openings, unless something is won by force', () => {
    expect(part(START, cp(30, 'g1f3', 'b8c6'), cp(-120, 'd1h5', 'f6h5'))).toBe('openings');
    const hung = 'rnb1kbnr/pppp1ppp/8/4p1q1/4P3/3P1N2/PPP2PPP/RNBQKB1R w KQkq -';
    expect(part(hung, cp(900, 'f3g5', 'b8c6'), cp(20, 'b1c3', 'g5g6'))).toBe('tactics');
  });
  it('without a line it goes by the board', () => {
    expect([part(START), part(MIDDLE), part(PAWNS)]).toEqual(['openings', 'positional', 'endgames']);
  });
});

describe('the tag that shows', () => {
  const stop = { id: 'x', key: MIDDLE };
  it('a middlegame position says only that until it’s answered', () => {
    expect(partTag(stop, { sorted: { x: 'tactics' } }, false)).toEqual({ label: 'Middlegame' });
    expect(partTag(stop, { sorted: { x: 'tactics' } }, true)).toEqual({ label: 'Tactics', part: 'tactics' });
  });
  it('openings and endgames show at once: anyone sees that', () => {
    expect(partTag({ id: 'x', key: START }, undefined, false).part).toBe('openings');
    expect(partTag({ id: 'x', key: PAWNS }, undefined, false).part).toBe('endgames');
  });
  it('yours goes before the app’s, answered or not', () => {
    const said = { parts: { x: 'openings' as const }, sorted: { x: 'tactics' as const } };
    expect(partTag(stop, said, false)).toEqual({ label: 'Openings', part: 'openings', yours: true });
    expect(partTag(stop, said, true)).toEqual({ label: 'Openings', part: 'openings', yours: true });
  });
  it('tactics is a third of its own, the others topics of study', () => {
    expect(partThird('tactics')).toEqual({ third: 'tactics' });
    expect(partThird('positional')).toEqual({ third: 'study', topic: 'positional' });
  });
});

describe('ways into the lessons', () => {
  const video = (title: string) => ({ id: title, title, seconds: 60, state: 'read' as const });
  const list = (name: string, ...titles: string[]): Series => ({ id: name, name, videos: titles.map(video) });
  it('the endgame series, by its name or its videos’', () => {
    const speedrun = list('Speedrun', 'Episode 1', 'Episode 2: a rook ending');
    expect(endgameSeries([speedrun])).toBeUndefined();
    expect(endgameSeries([speedrun, list('Endgames from zero', 'One')])?.name).toBe('Endgames from zero');
    expect(endgameSeries([speedrun, list('Course', 'Pawn endings', 'Rook endgames', 'Weekend news')])?.name).toBe('Course');
    expect(endgameSeries([list('Endgames, nothing read')])).toBeUndefined();
  });
  it('a missed position is still asked unless you took it out or turned it round', () => {
    const work = new Map<string, LessonWork>([['v', { id: 'v', removed: ['a'], sides: { b: 'b' } }]]);
    expect(['v:v:a:w', 'v:v:b:w', 'v:v:b:b', 'v:v:c:w', 'v:other:a:w'].map((d) => stillAsked(d, work))).toEqual([false, false, true, true, true]);
  });
});
