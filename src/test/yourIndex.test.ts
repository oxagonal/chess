import { describe, expect, it } from 'vitest';
import { countOf } from '../db/yourIndex';
import { START_KEY } from '../lib/chess';
import type { StoredGame } from '../lib/types';

const game = (id: string, sans: string, over: Partial<StoredGame> = {}): StoredGame =>
  ({ id, sans: sans.split(' '), result: '1-0', userColor: 'white', playedAt: 1, ...over }) as StoredGame;

describe('your games counted, kept between screens', () => {
  it('counts once, again only when a game’s moves or result change', async () => {
    const games = [game('a', 'e4 e5'), game('b', 'd4 d5'), game('c', 'e4 c5', { userColor: 'black' })];
    const first = countOf(games, 'white');
    expect(first.idx).toBeUndefined();
    await first.ready;
    expect(first.idx!.get(START_KEY)!.moves.map((m) => m.san).sort()).toEqual(['d4', 'e4']);
    // A review saved: the same moves in a new list.
    expect(countOf(games.map((g) => ({ ...g, notes: 'x' }) as StoredGame), 'white')).toBe(first);
    // A new game: counted again, the last count shown until then.
    const more = countOf([...games, game('d', 'c4 e5')], 'white');
    expect(more).not.toBe(first);
    expect(more.idx).toBe(first.idx);
    await more.ready;
    expect(more.idx!.get(START_KEY)!.moves).toHaveLength(3);
  });
});
