import { describe, expect, it } from 'vitest';
import { addCounts, buttonRows, buttonText, buttonWords, dayKey, foldWords, keyWords, onlyMoves, pageOf, SHOWN_MEANS, type ButtonCounts } from '../lib/buttonUsage';

const DAY = 86_400_000;
const now = new Date(2026, 11, 22, 12).getTime();

describe('counting buttons', () => {
  it("knows a page by its address's first part", () => {
    expect(pageOf('#/')).toBe('home');
    expect(pageOf('#/puzzles?go=all&as=run')).toBe('puzzles');
    expect(pageOf('#/games/lichess%3Aabc')).toBe('games/…');
    expect(pageOf('#/repertoire/white?line=e4')).toBe('repertoire/…');
  });

  it('folds numbers, cuts opponents, and leaves out what has no words', () => {
    expect(buttonWords('Review 7')).toBe('Review #');
    expect(buttonWords('  Start today’s session →  ')).toBe('Start today’s session');
    expect(buttonWords('Next game to review: vs SomeOpponent, Lost →')).toBe('Next game to review: vs …');
    expect(buttonWords('1:25 / 5:00')).toBe('');
    expect(buttonWords('‹')).toBe('‹');
    expect(buttonWords('x'.repeat(60))).toHaveLength(40);
  });

  it('adds up days and devices, and forgets old days', () => {
    const a: ButtonCounts = {};
    addCounts(a, dayKey(now - 70 * DAY), { 'home|Old': [1, 1] }, now - 70 * DAY);
    addCounts(a, dayKey(now), { 'home|Start': [3, 2], 'puzzles|Run': [5, 0] }, now);
    expect(Object.keys(a)).toEqual([dayKey(now)]);
    const b: ButtonCounts = {};
    addCounts(b, dayKey(now - DAY), { 'home|Start': [1, 1] }, now);
    const rows = buttonRows([a, b], now);
    expect(rows[0]).toEqual({ page: 'home', words: 'Start', seen: 4, pressed: 3 });
    expect(rows.find((r) => r.words === 'Run')).toEqual({ page: 'puzzles', words: 'Run', seen: 5, pressed: 0 });
  });

  it('counts a button under one name, whatever it says at the time', () => {
    for (const w of ['Next gap, 12 left', 'Next gap 3 left', 'Next gap → 41 left', 'Next gap (working it out)']) expect(buttonWords(w)).toBe('Next gap');
    for (const w of ['Check my line', 'Check my line ✓', "Check your line (when you've written it to the end)"]) expect(buttonWords(w)).toBe('Check my line');
    expect(buttonWords('Check', 'puzzles')).toBe('Check my line');
    expect(buttonWords('Check', 'positional')).toBe('Check');
    for (const w of ['↶ Take back', 'Take back', 'Take back this move and what follows (Backspace)']) expect(buttonWords(w)).toBe('Take back');
    for (const w of ['+ Add line', 'Add line: the moves on the board, to the chapter']) expect(buttonWords(w)).toBe('Add line');
    expect(buttonWords('Show more (120 left)')).toBe('Show more');
    expect(buttonWords('▶ Play from memory from here')).toBe('Play from memory from here');
    // (Close to one of those, and its own button.)
    expect(buttonWords('+ Over-the-board game')).toBe('+ Over-the-board game');
    expect(buttonWords('Replay the solution')).toBe('Replay the solution');
    expect(buttonWords('⚙')).toBe('⚙');
  });

  it('leaves out moves, and only moves', () => {
    for (const w of ['c4', 'Nf3', 'O-O', 'O-O-O', '1. e4', '12... Nbd7', '1.e4 c5 2.Nf3', 'exd8=Q+', 'Qxh7#', 'R1xe2!?', '+0.3 12. Nf3 e5', '♘f3'])
      expect(buttonWords(w), w).toBe('');
    for (const w of ['#. d# b# · # in #', 'c#', 'd#', 'e#', 'Nf#', 'O-O', '# e#', '# Nf#']) expect(onlyMoves(w), w).toBe(true);
    for (const w of ['Learn 12', 'Add 3 notes', 'Table', 'List', 'All', 'End', 'Board', 'Back', 'OTB', 'Game', 'Done', 'x', 'Key Home', 'Review 7', 'Open e4 in the builder', 'Copy FEN'])
      expect(buttonWords(w), w).not.toBe('');
    expect(buttonWords('Play Nf3')).toBe('Play a move');
    expect(buttonWords('Play 5 more')).toBe('Play # more');
  });

  it('never keeps a name', () => {
    const name = 'Some_Opponent99';
    for (const w of [`Won against ${name}, reviewed`, `Your win against ${name}`, `Remove vs ${name}`, `Review vs. ${name} (2100)`]) expect(buttonWords(w)).not.toMatch(/some|opponent/i);
    // (Kept before those buttons said what to count them as: left out when read.)
    const old: ButtonCounts = { [dayKey(now)]: { 'repertoire/…|Edit Some_Opponent#…': [4, 1], 'repertoire/…|Remove Some_Opponent#': [4, 0], 'explorer|find Some_Opponent#': [1, 1] } };
    expect(buttonRows([old], now).map((r) => r.words).sort()).toEqual(['Edit …', 'Remove …', 'find …']);
    expect(buttonWords('Play it out against Stockfish')).toBe('Play it out against Stockfish');
  });

  it('folds the names already stored when it reads them, and leaves what is stored alone', () => {
    const old: ButtonCounts = {
      [dayKey(now)]: { 'repertoire/…|Next gap, # left': [42, 47], 'repertoire/…|Next gap # left': [33, 33], 'repertoire/…|c#': [44, 0], 'games/…|# Nf#': [35, 0] },
      [dayKey(now - DAY)]: { 'repertoire/…|Next gap → # left': [0, 16], 'puzzles|Check my line': [16, 70], 'puzzles|Check my line ✓': [1, 40], 'puzzles|↶ Take back': [16, 81] },
    };
    const before = JSON.stringify(old);
    const rows = buttonRows([old], now);
    expect(rows).toEqual([
      { page: 'puzzles', words: 'Check my line', seen: 17, pressed: 110 },
      { page: 'repertoire/…', words: 'Next gap', seen: 75, pressed: 96 },
      { page: 'puzzles', words: 'Take back', seen: 16, pressed: 81 },
    ]);
    expect(JSON.stringify(old)).toBe(before);
    // A name folded once is the same folded again (new counts are stored folded, and read like the old ones).
    for (const r of rows) expect(foldWords(r.words, r.page)).toBe(r.words);
  });

  it('sets visits against visits, never presses against visits', () => {
    const phone: ButtonCounts = { [dayKey(now)]: { 'train|Continue': [9, 142] } };
    // (Two visits on the phone, pressed 61 times on one of them; one on a computer, pressed twice.)
    addCounts(phone, dayKey(now), { 'train|Continue': [2, 61, 2, 61, 0, 0, 2, 1, 0, 0] }, now);
    // An older version adds to the first ones and keeps the rest.
    phone[dayKey(now)]['train|Continue'][1] += 3;
    const computer: ButtonCounts = {};
    addCounts(computer, dayKey(now), { 'train|Continue': [1, 2, 0, 0, 1, 2, 0, 0, 1, 1] }, now);
    const [row] = buttonRows([phone, computer], now);
    expect(row).toEqual({ page: 'train', words: 'Continue', seen: 12, pressed: 208, phone: [1, 2], computer: [1, 1] });
    expect(buttonText([row], now)).toContain('Opening training: Continue · 208 times, on 2 of the 3 visits it was on screen (phone 1 of 2, computer 1 of 1)');
  });

  it("says only the presses where visits weren't counted yet, and of a key", () => {
    const rows = buttonRows([{ [dayKey(now)]: { 'repertoire/…|Key Home': [0, 12, 0, 0, 0, 12], 'train|Continue': [9, 142, 7, 61, 1, 7] } }], now);
    const t = buttonText(rows, now).split('\n');
    expect(t).toContain('  Builder: Key Home · 12 times');
    expect(t).toContain('  Opening training: Continue · 142 times');
  });

  it('knows only the few keys that act as buttons', () => {
    expect(keyWords('Home')).toBe('Key Home');
    expect(keyWords('ArrowLeft')).toBe('Key Left');
    expect(keyWords('a')).toBe('Key a');
    expect(keyWords('G')).toBe('Key g');
    for (const k of ['b', 'q', '7', ' ', 'Tab', 'Shift', 'constructor', 'toString']) expect(keyWords(k)).toBeUndefined();
  });

  it('copies the most pressed and the never pressed', () => {
    const t = buttonText(
      [
        { page: 'home', words: 'Start', seen: 30, pressed: 25 },
        { page: 'puzzles', words: 'Run', seen: 12, pressed: 0 },
        { page: 'plan', words: 'Log', seen: 3, pressed: 0 },
      ],
      now - 5 * DAY,
    );
    expect(t).toContain('Home: Start · 25 times');
    expect(t).toContain('  Tactics: Run (12)');
    expect(t).toContain(SHOWN_MEANS);
    expect(SHOWN_MEANS).not.toContain('\n');
    // (Shown too few times to say.)
    expect(t).not.toContain('Log');
  });
});
