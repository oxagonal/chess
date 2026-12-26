import { describe, expect, it } from 'vitest';
import { moveToFix, openingFacts, puzzleFacts, repeatToFix, sessionFact, sittingsOf, themeToFix, weakSession, type Graded, type Said, type Sitting, type Try } from '../lib/sessionEnd';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 26, 18).getTime();
let n = 0;
/** Tries from a word: w clean, s soft, o over time, m missed. A run climbs from 1000; a block stays around 1500. */
const tries = (word: string, at: number, run = true, more: Partial<Try> = {}): Try[] =>
  [...word].map((c, i) => ({
    puzzleId: `p${n++}`,
    rating: run ? 1000 + i * 70 : 1500,
    themes: ['pin'],
    win: c !== 'm',
    ...(c === 's' ? { soft: true } : {}),
    ...(c === 'o' ? { overTime: true } : {}),
    startedAt: at + i * 90_000,
    ...more,
  }));
const sitting = (word: string, run = true, at = NOW, more?: Partial<Try>): Sitting => ({ kind: run ? 'run' : 'block', at, tries: tries(word, at, run, more) });
/** Earlier sittings, by how many days ago. */
const history = (of: [number, string][], run = true) => of.flatMap(([d, w]) => tries(w, NOW - d * DAY, run));
const USUAL: [number, string][] = [[24, 'wwwmwwmwm'], [19, 'wwwwmwmwm'], [14, 'wwmwwwmwm'], [9, 'wwwwmwwmm'], [4, 'wwwmwwmwm']];
const said = (s: Sitting, log: Try[], before: Said[] = [], nameOf?: (id: string) => string | undefined) => sessionFact(puzzleFacts(s, log, nameOf), before)?.text;

describe('the fact at the end of a session', () => {
  it('says the most clean in a row, and when it was last as many', () => {
    const log = history([[42, 'wwwwwwwwmwmwm'], ...USUAL]);
    expect(said(sitting('wwwmwwwwwwwmsmwm'), log)).toBe('7 clean in a row, your most since Nov 14');
  });
  it('says how many sessions it beat when it never was as many', () => {
    expect(said(sitting('wwwmwwwwwwwmsmwm'), history(USUAL))).toBe('7 clean in a row, your most in 6 runs');
  });
  it('says nothing for an ordinary session', () => {
    expect(said(sitting('wwwmwwsmwm'), history(USUAL))).toBeUndefined();
  });
  it('says nothing for a tie', () => {
    const log = history([[24, 'wwwwwwmwmwm'], ...USUAL.slice(1), [2, 'wwwmwwmwm']]);
    // (6 in a row, as many as 24 days ago; as many solved, on puzzles no harder.)
    expect(said(sitting('wwwwwwmwmwm'), log)).toBeUndefined();
  });
  it('says nothing after a weak session, even with a record in it', () => {
    const s = sitting('wwwwwmmmmmm');
    expect(weakSession(puzzleFacts(s, history(USUAL)))).toBe(true);
    expect(said(s, history(USUAL))).toBeUndefined();
  });
  it('says nothing while there is no usual to compare with', () => {
    expect(said(sitting('wwwmwwwwwwwmsmwm'), history(USUAL.slice(2)))).toBeUndefined();
  });
  it('names something found that was missed before: twice or more comes first, once comes last', () => {
    const at = (d: number, id: string, win: boolean): Try => ({ puzzleId: id, rating: 1420, themes: ['short', 'backRankMate'], win, startedAt: NOW - d * DAY });
    const s = sitting('wwwwwwwmwm', false);
    s.tries[1] = { ...s.tries[1], puzzleId: 'card', themes: ['short', 'backRankMate'] };
    const blocks = history([[24, 'wwmwwwmwwm'], [19, 'wmwwwwmwwm'], [14, 'wwwmwmwwwm'], [9, 'mwwwwmwwmw'], [4, 'wwwmwwmwwm']], false);
    expect(said(s, [...blocks, at(23, 'card', false), at(12, 'card', false)])).toBe('You found the back-rank mate you missed on Dec 3 and Dec 14');
    expect(said(s, [...blocks, at(12, 'card', false)])).toBe('7 clean in a row, your most in 6 blocks');
    for (const i of [3, 4, 5]) s.tries[i] = { ...s.tries[i], overTime: true };
    expect(said(s, [...blocks, at(2, 'card', false)])).toBe('You found the back-rank mate you missed on Dec 24');
    // Solved in between: it isn't news.
    expect(said(s, [...blocks, at(12, 'card', false), at(5, 'card', true)])).toBeUndefined();
  });
  it('names a mistake from your game by its move', () => {
    const s: Sitting = { kind: 'games', at: NOW, tries: tries('wwmw', NOW, false, { themes: ['your game'] }) };
    s.tries[0].puzzleId = 'g:1:31';
    const log = [16, 9].map((d) => ({ ...s.tries[0], win: false, startedAt: NOW - d * DAY }));
    expect(said(s, log, [], () => 'the better move for 16.Bc4 vs quiet.knight, missed')).toBe('You found the better move for 16.Bc4 vs quiet.knight, missed on Dec 10 and Dec 17');
  });
  it('says a kind of fact once a week at most, but the same line again on a reload', () => {
    const log = history(USUAL);
    const s = sitting('wwwmwwwwwwwmwwwwmwm');
    expect(said(s, log, [{ kind: 'row', at: NOW }])).toContain('clean in a row');
    expect(said(s, log, [{ kind: 'row', at: NOW - 3 * DAY }])).toBe('15 solved in one run, your most in 6 runs');
    expect(said(s, log, [{ kind: 'row', at: NOW - 8 * DAY }])).toContain('clean in a row');
  });
  it('compares openings by moves right in a row, and names a move missed twice running', () => {
    const at = (d: number, bad: number[], count = 20): Graded[] => Array.from({ length: count }, (_, i) => ({ cardId: `m${i}`, rating: bad.includes(i) ? 1 : 3, reviewedAt: NOW - d * DAY + i * 9000, source: 'review' as const }));
    const log = [...at(24, [3, 12]), ...at(19, [5, 14]), ...at(14, [8, 11]), ...at(9, [6, 13]), ...at(4, [6, 11])];
    const name = (id: string) => (id === 'm6' ? '12.O-O' : undefined);
    expect(sessionFact(openingFacts(NOW, [...log, ...at(0, [17])], name))?.text).toBe('You found 12.O-O, missed on Dec 17 and Dec 22');
    expect(sessionFact(openingFacts(NOW, [...log, ...at(0, [17])], () => undefined))?.text).toBe('17 moves right in a row, your most in 6 reviews');
    expect(sessionFact(openingFacts(NOW, [...log, ...at(0, [2, 9])], () => undefined))).toBeUndefined();
  });
});

describe('sittings', () => {
  it('tells an older run from a block by its climb, and splits on a gap', () => {
    const log = [...tries('wwwmwwm', NOW - 2 * DAY), ...tries('wwmwwmwwww', NOW - 2 * DAY + 3_600_000, false), ...tries('wmw', NOW - DAY, false, { themes: ['your game'] })];
    expect(sittingsOf(log).map((s) => [s.kind, s.tries.length])).toEqual([['run', 7], ['block', 10], ['games', 3]]);
  });
  it('keeps to the block an attempt was done in when it says so', () => {
    const at = NOW - DAY;
    const log = [...tries('www', at).map((t) => ({ ...t, sitting: at, run: true })), ...tries('ww', at + 300_000, false).map((t) => ({ ...t, sitting: at + 300_000 }))];
    expect(sittingsOf(log).map((s) => [s.kind, s.tries.length])).toEqual([['run', 3], ['block', 2]]);
  });
});

describe('the one thing to fix', () => {
  const themed = (word: string, d: number, theme: string) => tries(word, NOW - d * DAY, false, { themes: ['short', theme] });
  it('is the idea you miss more than the rest', () => {
    const s: Sitting = { kind: 'block', at: NOW, tries: [...tries('wwww', NOW, false), ...themed('mm', 0, 'fork'), ...themed('m', 0, 'pin')] };
    const log = [...themed('wmmwmww', 9, 'fork'), ...themed('wwwwwwwwmw', 5, 'pin')];
    expect(themeToFix(s, log)).toMatchObject({ theme: 'fork', solved: 4, tries: 9 });
  });
  it('is nothing with too few tries, or when it is missed no more than the rest', () => {
    const s: Sitting = { kind: 'block', at: NOW, tries: [...tries('www', NOW, false), ...themed('m', 0, 'fork')] };
    expect(themeToFix(s, themed('mm', 9, 'fork'))).toBeUndefined();
    expect(themeToFix(s, [...themed('wwmwwwmww', 9, 'fork'), ...themed('wmwwmwmw', 5, 'pin')])).toBeUndefined();
  });
  it('is the mistake that got past you most times in a row', () => {
    const s: Sitting = { kind: 'games', at: NOW, tries: tries('wmm', NOW, false, { themes: ['your game'] }) };
    const [, a, b] = s.tries;
    const miss = (t: Try, d: number, win = false) => ({ ...t, win, startedAt: NOW - d * DAY });
    expect(repeatToFix(s, [miss(a, 5), miss(b, 12), miss(b, 6)])).toEqual({ puzzleId: b.puzzleId, times: 3 });
    expect(repeatToFix(s, [miss(a, 12), miss(a, 5, true)])).toBeUndefined();
  });
  it('is the opening move missed most in 30 days', () => {
    const g = (cardId: string, d: number, rating = 1): Graded => ({ cardId, rating, reviewedAt: NOW - d * DAY, source: 'review' });
    expect(moveToFix(NOW, ['a', 'b'], [g('a', 4), g('b', 4), g('b', 18), g('b', 40)])).toEqual({ cardId: 'b', times: 3 });
    expect(moveToFix(NOW, ['a'], [g('a', 4, 3)])).toBeUndefined();
  });
});
