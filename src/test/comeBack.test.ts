import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { StoredGame } from '../lib/types';
import type { TacticCard } from '../lib/tacticCards';
import type { LichessPuzzle } from '../lib/puzzle';

// (No engine: what the review didn't look at stays unknown.)
vi.mock('../services/engine', async (orig) => ({ ...(await orig<typeof import('../services/engine')>()), cloudLines: async () => undefined, analyseOnce: async () => [], analyseInBackground: async () => [] }));

const { db } = await import('../db/db');
const { AGAIN_FIRST, againInBlock, cardCost, gameCard, gameCards, inSessionOrder, isDone, isDueCard, isOpen, missedCard, reviewed } = await import('../lib/tacticCards');
const { mistakesByCost, PER_GAME, toComeBack } = await import('../lib/comeBack');
const { cleanStart, KEEP, lastLetGo, OFFER_OVER, UNDO_DAYS, worthACleanStart } = await import('../lib/cleanStart');
const { addGameCards, letGoCards, missedWaiting, putGameCards } = await import('../services/tactics');
const { momentState } = await import('../lib/winback');
const { reviewLine } = await import('../lib/solveAgain');

const DAY = 86_400_000;
const noon = new Date(2026, 11, 27, 12, 0).getTime();
const SANS = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7 Nbd2 cxd4 cxd4 Nc6'.split(' ');

/** You are White, and these moves of yours (by index) each brought the evaluation down to this; it's level again at your next one. */
function game(id: string, slips: Record<number, number>, extra: Partial<StoredGame> = {}): StoredGame {
  const evals = Array.from({ length: SANS.length + 1 }, (_, i) => ({ cp: slips[i - 1] ?? 20 }));
  return {
    id, white: 'You', black: 'Opp', userColor: 'white', timeClass: 'rapid', playedAt: 5, sans: SANS,
    review: { depth: 18, analyzedAt: 1, complete: true, evals, best: SANS.map((_, i) => (i % 2 ? 'a7a5' : 'a2a4')).concat('a2a4') },
    ...extra,
  } as unknown as StoredGame;
}
const puzzle = (id: string) => ({ game: { id: 'g', pgn: 'e4' }, puzzle: { id, rating: 1800, plays: 1, solution: ['e2e4'], themes: [], initialPly: 0 } }) as unknown as LichessPuzzle;
const FOUR = game('four', { 10: -150, 14: -600, 18: -250, 22: -400 });

beforeEach(async () => {
  await db.tacticCards.clear();
});

describe('one clean solve for a Lichess puzzle, two for a mistake from your game', () => {
  it('a puzzle solved again in time is done; over your time it starts over', () => {
    const c = missedCard(puzzle('a'), noon);
    expect(isDone(reviewed(c, true, noon + DAY))).toBe(true);
    const slow = reviewed(c, false, noon + DAY);
    expect([isOpen(slow), isDueCard(slow, noon + 2 * DAY)]).toEqual([true, true]);
  });
  it('a puzzle solved once before one was enough is done too', () => {
    const c = { ...missedCard(puzzle('a'), noon), streak: 1, step: 1 };
    expect([c.retired, isDone(c), isDueCard(c, noon + 90 * DAY)]).toEqual([undefined, true, false]);
  });
  it('a mistake from your game comes back once more, on another day', () => {
    const [c] = gameCards(FOUR, noon);
    const once = reviewed(c, true, noon + DAY);
    expect([isOpen(once), momentState(once)]).toEqual([true, 'once']);
    expect(momentState(reviewed(once, true, noon + 4 * DAY))).toBe('won');
  });
});

describe("a game's two costliest mistakes come back", () => {
  it('the two that cost most, in game order', () => {
    expect(mistakesByCost(FOUR).map((m) => m.ply)).toEqual([14, 22, 18, 10]);
    expect(PER_GAME).toBe(2);
    expect(toComeBack(FOUR).map((m) => m.ply)).toEqual([14, 22]);
  });
  it('one you marked ? yourself always does, and counts as one of the two', () => {
    const marked = { ...FOUR, annotations: { 10: { glyphs: ['?'] } } } as unknown as StoredGame;
    expect(toComeBack(marked).map((m) => m.ply)).toEqual([10, 14]);
    const three = { ...FOUR, annotations: { 10: { glyphs: ['?'] }, 18: { glyphs: ['??'] }, 22: { glyphs: ['?'] } } } as unknown as StoredGame;
    expect(toComeBack(three).map((m) => m.ply)).toEqual([10, 18, 22]);
  });
  it('the ones in time trouble only when there’s nothing else', () => {
    const clocks = (at: Record<number, number>) => SANS.map((_, i) => at[i + 2] ?? 90);
    expect(toComeBack({ ...FOUR, clocks: clocks({ 14: 0.4 }) }).map((m) => m.ply)).toEqual([18, 22]);
    expect(toComeBack({ ...FOUR, clocks: clocks({ 14: 0.4, 18: 3, 10: 9 }) }).map((m) => m.ply)).toEqual([14, 22]);
  });
  it("no third one once a game has its cards, whatever became of them; a move marked later still joins", () => {
    expect(toComeBack(FOUR, undefined, new Set([10, 18])).map((m) => m.ply)).toEqual([]);
    expect(toComeBack(FOUR, undefined, new Set([10])).map((m) => m.ply)).toEqual([14]);
    const marked = { ...FOUR, annotations: { 22: { glyphs: ['?'] } } } as unknown as StoredGame;
    expect(toComeBack(marked, undefined, new Set([10, 18])).map((m) => m.ply)).toEqual([22]);
  });
  it('made cards once, however many ask at the same time', async () => {
    const cards = toComeBack(FOUR).map((m) => gameCard(FOUR, m, noon));
    const added = await Promise.all([addGameCards(FOUR), putGameCards(FOUR, cards), addGameCards(FOUR)]);
    expect(added.reduce((a, b) => a + b, 0)).toBe(2);
    expect((await db.tacticCards.toArray()).map((c) => c.id).sort()).toEqual(['g:four:14', 'g:four:22']);
  });
  it('the review says which ones, before it', () => {
    const slip = (ply: number, label: string) => ({ ply, label, value: 0.2, state: 'none' as const, via: 'answers' as const });
    const slips = [slip(10, '6.Re1'), slip(14, '8.c3'), slip(18, '10.Bc2'), slip(22, '12.Nbd2')];
    const text = (coming: number[]) => reviewLine({ toWinBack: 1, reviewed: false, slips, coming: slips.filter((s) => coming.includes(s.ply)), now: noon }).text;
    expect(text([14, 22])).toBe("8.c3 and 12.Nbd2, the costliest of 4, come back to solve again once you're done reviewing");
    expect(text([14])).toBe("8.c3, the costliest of 4, comes back to solve again once you're done reviewing");
  });
});

describe('what a session takes first', () => {
  it('your costliest mistakes; as costly, the one you missed in the review; puzzles as they come', () => {
    const [a, b, c, d] = gameCards(FOUR, noon);
    const missed = { ...d, id: 'g:other:1', game: { ...d.game!, missed: true } };
    expect(inSessionOrder([a, b, c, d, missed]).map((x) => x.id)).toEqual(['g:four:14', 'g:other:1', 'g:four:22', 'g:four:18', 'g:four:10']);
    expect(Math.round(cardCost(b)!)).toBeGreaterThan(Math.round(cardCost(d)!));
    const puzzles = ['x', 'y', 'z'].map((id) => missedCard(puzzle(id), noon));
    expect(inSessionOrder(puzzles)).toEqual(puzzles);
  });
  it('a block: every other puzzle one you missed, or each of them while more than 30 wait', () => {
    expect(AGAIN_FIRST).toBe(30);
    expect([againInBlock(0, 10), againInBlock(3, 10), againInBlock(30, 10), againInBlock(1, 1)]).toEqual([0, 3, 5, 1]);
    expect([againInBlock(62, 10), againInBlock(40, 10), againInBlock(33, 10)]).toEqual([10, 10, 6]);
  });
  it('how many missed puzzles wait: due, not solved yet, and not your games’ mistakes', async () => {
    const due = (c: TacticCard) => ({ ...c, due: Date.now() - 1 });
    await db.tacticCards.bulkPut([...gameCards(FOUR, noon).map(due), due(missedCard(puzzle('a'), noon)), { ...due(missedCard(puzzle('b'), noon)), streak: 1 }, { ...missedCard(puzzle('c'), noon), due: Date.now() + DAY }]);
    expect(await missedWaiting()).toBe(1);
  });
});

describe('a clean start', () => {
  const due = (c: TacticCard) => ({ ...c, due: noon - DAY });
  /** 30 games of four mistakes each and 30 puzzles, a later one each day. */
  const pile = [
    ...Array.from({ length: 30 }, (_, i) => gameCards(game(`g${i}`, { 10: -150 - i, 14: -600 - i, 18: -250 - i, 22: -400 - i }), noon - 40 * DAY)).flat(),
    ...Array.from({ length: 30 }, (_, i) => missedCard(puzzle(`p${i}`), noon - (40 - i) * DAY)),
  ].map(due);

  it('keeps the 40 that cost most, two of a game at most, and lets the rest go', () => {
    const { keep, letGo } = cleanStart(pile);
    expect([pile.length, keep.length, letGo.length]).toEqual([150, KEEP, 110]);
    expect(new Set(keep.map((c) => c.id.split(':')[2]))).toEqual(new Set(['14', '22']));
    // The costliest: every game's 8.c3, then the 10 costliest of 12.Nbd2.
    expect(keep.slice(0, 30).every((c) => c.id.endsWith(':14'))).toBe(true);
    expect(keep.slice(30).map((c) => c.id)).toEqual(Array.from({ length: 10 }, (_, i) => `g:g${29 - i}:22`));
  });
  it('with few from your games, the puzzles you missed last', () => {
    const { keep } = cleanStart(pile.filter((c) => c.source === 'puzzle' || Number(c.game!.id.slice(1)) < 10));
    expect(keep.filter((c) => c.source === 'game').length).toBe(20);
    expect(keep.slice(20).map((c) => c.id)).toEqual(Array.from({ length: 20 }, (_, i) => `p:p${29 - i}`));
  });
  it('offered once more than 60 are due; the solved ones were never in it', () => {
    expect(OFFER_OVER).toBe(60);
    expect(worthACleanStart(pile, noon)).toBe(true);
    expect(worthACleanStart(pile.slice(0, 60), noon)).toBe(false);
    const done = pile.map((c) => ({ ...c, streak: 2, retired: true }));
    expect([worthACleanStart(done, noon), cleanStart(done).letGo.length]).toEqual([false, 0]);
  });
  it('the ones let go: not due, not won back, not made again by their game, and back in one tap for a week', async () => {
    const four = gameCards(FOUR, noon - 5 * DAY).map(due);
    await db.tacticCards.bulkPut(four);
    await letGoCards(['g:four:10', 'g:four:18'], noon);
    const now = await db.tacticCards.toArray();
    const gone = now.filter((c) => c.letGo);
    expect(gone.map((c) => c.id)).toEqual(['g:four:10', 'g:four:18']);
    expect(gone.map((c) => [isOpen(c), isDone(c), isDueCard(c, noon), momentState(c)])).toEqual([[false, false, false, 'none'], [false, false, false, 'none']]);
    expect(toComeBack(FOUR, undefined, new Set(now.map((c) => Number(c.id.split(':')[2]))))).toEqual([]);
    expect(lastLetGo(now, noon + 6 * DAY).length).toBe(2);
    expect(lastLetGo(now, noon + (UNDO_DAYS + 1) * DAY)).toEqual([]);
    await letGoCards(gone.map((c) => c.id), undefined);
    const plain = (xs: TacticCard[]) => xs.map(({ modifiedAt: _, ...c }) => JSON.stringify(c)).sort();
    expect(plain(await db.tacticCards.toArray())).toEqual(plain(four));
  });
  it('one let go and missed again is a card again', () => {
    const gone = { ...missedCard(puzzle('a'), noon - 9 * DAY), retired: true, letGo: noon - DAY };
    expect(isDueCard(missedCard(puzzle('a'), noon, gone), noon + DAY)).toBe(true);
    expect(isDueCard(reviewed(gone, false, noon), noon + DAY)).toBe(true);
  });
  it('one solved meanwhile stays as it is', async () => {
    const c = due(missedCard(puzzle('a'), noon));
    await db.tacticCards.put(reviewed(c, true, noon));
    await letGoCards([c.id], noon);
    expect((await db.tacticCards.get(c.id))!.letGo).toBeUndefined();
  });
});
