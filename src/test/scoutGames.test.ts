import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { clearScoutGames, notePlayerGamesGone, noteSavedPlayerGames, scoutGamesStore, type HeldGames } from '../services/scoutGames';
import { exportBackup } from '../services/backup';
import { clearPlayerIndexes } from '../services/playerIndex';
import type { PlayerGame } from '../lib/types';

const MOVES = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 cxb5 axb5 Nc3 Bb7 Bg5 b4 Nb1 h6 Bh4 c5 dxe5 Nxe4 Bxe7 Qxe7 exd6 Qf6 Nbd2 Nxd6 Nc4 Nxc4 Bxc4 Nb6 Ne5 Rae8 Bxf7+ Rxf7 Nxf7 Rxe1+ Qxe1 Kxf7 Qe3 Qg5 Qxg5 hxg5'.split(' ');

function rows(playerId: string, n: number, from = 0, source: PlayerGame['source'] = 'lichess'): PlayerGame[] {
  return Array.from({ length: n }, (_, i) => {
    const gameId = `${source}:${String(from + i).padStart(6, '0')}`;
    return {
      id: `${playerId}|${gameId}`,
      gameId,
      playerId,
      source,
      account: 'danya',
      url: source === 'otb' ? '' : `https://lichess.org/${from + i}`,
      white: 'Danya',
      black: `Opponent ${(from + i) % 7}`,
      whiteElo: 3000,
      blackElo: 2900,
      userColor: 'white',
      result: '1-0',
      userScore: 1,
      timeClass: 'blitz',
      rated: true,
      playedAt: 1_700_000_000_000 + (from + i) * 60_000,
      eco: 'C92',
      opening: 'Ruy Lopez: Closed, Zaitsev System',
      termination: 'Normal',
      sans: MOVES,
    };
  });
}

/** Watches the player's games until `done` says what's held will do. */
function held(playerId: string, done: (s: HeldGames) => boolean): { result: Promise<HeldGames>; stop: () => void } {
  const store = scoutGamesStore(playerId);
  let stop = () => undefined as void;
  const result = new Promise<HeldGames>((resolve) => {
    const check = () => {
      const s = store.get();
      if (done(s)) resolve(s);
    };
    stop = store.subscribe(check);
    check();
  });
  return { result, stop };
}

beforeEach(async () => {
  clearScoutGames();
  clearPlayerIndexes();
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(clearScoutGames);

describe('scouted players’ games held in memory', () => {
  it('reads all of a player’s games a page at a time, and only theirs, keeping what the explorers need', async () => {
    await db.playerGames.bulkPut([...rows('p1', 10500), ...rows('p2', 30), ...rows('p1', 3, 90000, 'otb')]);
    const seen: HeldGames[] = [];
    const w = held('p1', (s) => (seen.push(s), !!s.games));
    const { games } = await w.result;
    w.stop();
    expect(games).toHaveLength(10503);
    expect(new Set(games!.map((g) => g.playerId))).toEqual(new Set(['p1']));
    // Progress while reading, against the count.
    expect(seen.some((s) => s.loading && s.loading.total === 10503 && s.loading.done > 0)).toBe(true);
    const online = games!.find((g) => g.source === 'lichess')!;
    expect(online.sans).toHaveLength(42);
    expect(online.sans).toEqual(MOVES.slice(0, 42));
    expect(online).toMatchObject({ white: 'Danya', whiteElo: 3000, result: '1-0', userScore: 1, timeClass: 'blitz', url: expect.stringContaining('lichess.org') });
    expect(online).not.toHaveProperty('opening');
    expect(online).not.toHaveProperty('termination');
    // Over-the-board ones open on Lichess's board from their moves: all of them are kept.
    expect(games!.find((g) => g.source === 'otb')!.sans).toHaveLength(MOVES.length);
    // Each move's text once, shared between games.
    const other = games!.find((g) => g !== online && g.source === 'lichess')!;
    expect(other.sans[0]).toBe(online.sans[0]);
  });

  it('adds what a download saves without reading everything again, once each', async () => {
    await db.playerGames.bulkPut(rows('p1', 10));
    const w = held('p1', (s) => !!s.games);
    const first = (await w.result).games!;
    expect(first).toHaveLength(10);
    const more = rows('p1', 5, 8); // two of them are already here
    await db.playerGames.bulkPut(more);
    const next = held('p1', (s) => !!s.games && s.games !== first);
    noteSavedPlayerGames('p1', more);
    const { games } = await next.result;
    expect(games).toHaveLength(13);
    expect(first).toHaveLength(10); // what was handed out before stays as it was
    // Another player's download doesn't touch these.
    noteSavedPlayerGames('p2', rows('p2', 3));
    expect(scoutGamesStore('p1').get().games).toBe(games);
    next.stop();
    w.stop();
  });

  it('reads them again when games go, and notices games saved some other way', async () => {
    await db.playerGames.bulkPut(rows('p1', 10));
    const w = held('p1', (s) => !!s.games);
    expect((await w.result).games).toHaveLength(10);
    await db.playerGames.where('id').startsWith('p1|lichess:00000').delete();
    const fewer = held('p1', (s) => s.games?.length === 0);
    notePlayerGamesGone('p1');
    await fewer.result;
    fewer.stop();
    // Saved without telling (another tab): the count changes, and they're read again.
    await db.playerGames.bulkPut(rows('p1', 4, 100));
    const picked = held('p1', (s) => s.games?.length === 4);
    expect((await picked.result).games).toHaveLength(4);
    picked.stop();
    w.stop();
  }, 10_000);

  it('leaves downloaded games out of backups, and what was downloaded off the players', async () => {
    await db.players.put({ id: 'p1', name: 'Danya', lichess: 'danya', createdAt: 1, covered: { 'lichess:danya': { from: 1, to: 2, tc: ['blitz'] } } });
    await db.playerGames.bulkPut(rows('p1', 3));
    const backup = JSON.parse(await exportBackup());
    expect(backup.playerGames).toBeUndefined();
    expect(backup.players).toEqual([expect.objectContaining({ id: 'p1', name: 'Danya', lichess: 'danya' })]);
    expect(backup.players[0]).not.toHaveProperty('covered');
  });
});
