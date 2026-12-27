import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { addLine, createRepertoire } from '../db/repertoire';
import { updateSettings } from '../db/settings';
import { creditFor, yourMoves } from '../lib/gameCredit';
import { newCard, Rating, State } from '../lib/srs';
import { usefulFirst } from '../lib/trainer';
import { creditGames } from '../services/gameCredit';
import type { ReviewCard, StoredGame } from '../lib/types';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 1, 12);
const srs = { requestRetention: 0.9, maximumIntervalDays: 365 };

const game = (over: Partial<StoredGame> = {}): StoredGame =>
  ({
    id: 'lichess:a', source: 'lichess', account: 'me', url: '', white: 'Them', black: 'Me', result: '0-1', userColor: 'black', timeClass: 'blitz',
    playedAt: NOW - DAY, sans: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6'], ...over,
  }) as StoredGame;

/** A move in regular reviews: last answered `ago` days ago, 10 days apart. */
const known = (id: string, ago: number, days = 10): ReviewCard => ({
  ...newCard({ id, color: 'black', fromKey: id.split('|')[0], san: id.split('|')[1] }, NOW - 60 * DAY),
  state: State.Review, stability: days, difficulty: 5, scheduledDays: days, elapsedDays: days, reps: 4, lastReview: NOW - ago * DAY, due: NOW - ago * DAY + days * DAY,
});

describe('a prep move played right in a game counts as its review', () => {
  const ids = yourMoves(game());
  const credit = (card: ReviewCard, g = game()) => creditFor([{ game: g, ids: yourMoves(g) }], new Map([[card.id, card]]), srs, NOW);

  it('reads your own moves of a game, not the ones of a daily game', () => {
    expect(ids.map((id) => id.split('|')[1])).toEqual(['c5', 'd6', 'cxd4', 'Nf6']);
    expect(yourMoves(game({ userColor: 'white' })).map((id) => id.split('|')[1])).toEqual(['e4', 'Nf3', 'd4', 'Nxd4']);
    expect(yourMoves(game({ timeClass: 'daily' }))).toEqual([]);
    expect(yourMoves(game({ timeClass: 'correspondence' }))).toEqual([]);
  });

  it('grades a due move as right at the time of the game: it waits longer than before', () => {
    const { cards, logs } = credit(known(ids[0], 20));
    expect(cards).toHaveLength(1);
    expect(cards[0].lastReview).toBe(NOW - DAY);
    expect(cards[0].due - (NOW - DAY)).toBeGreaterThan(10 * DAY);
    expect(logs).toEqual([{ cardId: ids[0], color: 'black', rating: Rating.Good, state: State.Review, reviewedAt: NOW - DAY, source: 'game', gameId: 'lichess:a' }]);
  });

  it('starts the wait again for one that is not due, without lengthening it', () => {
    const { cards } = credit(known(ids[1], 4));
    expect(cards[0].due).toBe(NOW - DAY + 10 * DAY);
    expect(cards[0].stability).toBe(10);
  });

  it('leaves the rest alone: new and relearning moves, one answered or added since the game, another color', () => {
    const c = known(ids[0], 20);
    expect(credit({ ...c, state: State.New }).cards).toEqual([]);
    expect(credit({ ...c, state: State.Relearning }).cards).toEqual([]);
    expect(credit({ ...c, lastReview: NOW - DAY / 2 }).cards).toEqual([]);
    expect(credit({ ...c, createdAt: NOW - DAY / 2, lastReview: undefined }).cards).toEqual([]);
    expect(credit({ ...c, color: 'white' }).cards).toEqual([]);
  });

  it('goes game by game, oldest first, whatever order they come in', () => {
    const c = known(ids[0], 20);
    const at = (id: string, playedAt: number) => ({ game: game({ id, playedAt }), ids });
    const { cards, logs } = creditFor([at('b', NOW - DAY), at('a', NOW - 3 * DAY)], new Map([[c.id, c]]), srs, NOW);
    expect(logs.map((l) => l.gameId)).toEqual(['a', 'b']);
    expect(cards[0].lastReview).toBe(NOW - DAY);
    // (Due at the first, not at the second: that one only starts the wait again.)
    expect(cards[0].reps).toBe(6);
  });
});

describe('creditGames', () => {
  const memory = new Map<string, string>();
  beforeEach(async () => {
    memory.clear();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    await Promise.all(db.tables.map((t) => t.clear()));
    const rep = await createRepertoire('Sicilian', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']);
    await db.cards.toCollection().modify({ state: State.Review, stability: 10, difficulty: 5, createdAt: NOW - 60 * DAY, lastReview: NOW - 20 * DAY, due: NOW - 10 * DAY });
  });

  it('grades the moves of games since their last answer, once however often it runs', async () => {
    await db.games.bulkAdd([game(), game({ id: 'lichess:old', playedAt: NOW - 30 * DAY }), game({ id: 'lichess:off', sans: ['e4', 'e5'], playedAt: NOW - 2 * DAY })]);
    expect(await creditGames(NOW)).toBe(3);
    expect((await db.cards.toArray()).every((c) => c.lastReview === NOW - DAY && c.due > NOW)).toBe(true);
    expect(await db.reviewLog.count()).toBe(3);
    expect(await creditGames(NOW)).toBe(0);
    // Another device's first time, on the same data: nothing more to count.
    memory.clear();
    expect(await creditGames(NOW)).toBe(0);
    expect(await db.reviewLog.count()).toBe(3);
  });

  it('takes a game that comes in late, and does nothing with the setting off', async () => {
    await db.games.add(game({ sans: ['e4', 'c5'] }));
    await updateSettings({ gamesAsReviews: false });
    expect(await creditGames(NOW)).toBe(0);
    await updateSettings({ gamesAsReviews: true });
    expect(await creditGames(NOW)).toBe(1);
    await db.games.add(game({ id: 'chesscom:late', playedAt: NOW - 2 * DAY, sans: ['e4', 'c5', 'Nf3', 'd6'] }));
    // (c5 was already counted by a later game.)
    expect(await creditGames(NOW)).toBe(1);
  });

  it('goes through many games, several of them at the same time', async () => {
    await db.games.bulkAdd(Array.from({ length: 130 }, (_, i) => game({ id: `lichess:${i}`, playedAt: NOW - 5 * DAY + Math.floor(i / 50), sans: i === 45 ? ['e4', 'c5', 'Nf3', 'd6'] : i === 129 ? ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4'] : ['e4', 'e5'] })));
    expect(await creditGames(NOW)).toBe(5);
  });
});

describe('usefulFirst', () => {
  it('takes how likely the position is times the chance you forgot, and moves you are learning again as forgotten', () => {
    const common = known('a|e4', 11), rare = known('b|d4', 40), again = { ...known('c|c4', 0), state: State.Relearning as number };
    const reach: Record<string, number> = { 'a|e4': 0.5, 'b|d4': 0.001, 'c|c4': 0.1 };
    expect(usefulFirst([rare, common, again], (c) => reach[c.id], NOW, srs).map((c) => c.id)).toEqual(['c|c4', 'a|e4', 'b|d4']);
    // Not knowing how common they are: the likeliest forgotten.
    expect(usefulFirst([common, rare], () => undefined, NOW, srs).map((c) => c.id)).toEqual(['b|d4', 'a|e4']);
  });
});
