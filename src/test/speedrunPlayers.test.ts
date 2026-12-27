import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { playSan, startPos } from '../lib/chess';
import type { Player, PlayerGame } from '../lib/types';
import { clearPlayerIndexes } from '../services/playerIndex';
import { savePlayer } from '../services/players';
import { MAX_GAMES, moveOldSpeedruns, reaches, setSpeedrun, speedrunGamesAt, wasSeries } from '../services/speedrunPlayers';

const ALL: Player['timeClasses'] = ['bullet', 'blitz', 'rapid', 'classical'];
const player = (id: string, name: string, account: string, more: Partial<Player> = {}): Player => ({ id, name, lichess: account, since: '', timeClasses: ALL, createdAt: 1, ...more });
const game = (playerId: string, n: number, line: string, userColor: 'white' | 'black' = 'white'): PlayerGame => ({
  id: `${playerId}|lichess:${n}`, gameId: `lichess:${n}`, playerId, source: 'lichess', account: 'acct', url: `https://lichess.org/${n}`,
  white: 'a', black: 'b', userColor, result: '1-0', timeClass: 'blitz', rated: true, playedAt: n, sans: line.split(' '),
});
const keyAfter = (line: string) => {
  let pos = startPos();
  let key = '';
  for (const san of line.split(' ')) ({ pos, key } = playSan(pos, san)!);
  return key;
};

beforeEach(async () => {
  clearPlayerIndexes();
  await Promise.all([db.players.clear(), db.playerGames.clear(), db.playerIndex.clear(), db.kv.clear()]);
});
afterEach(() => clearPlayerIndexes());

describe('which players were speedrun series', () => {
  const series = [{ name: 'Climbing Up', site: 'lichess', account: 'Climber' }];
  it('knows them by the old settings, or by name and what was asked for', () => {
    expect(wasSeries(player('1', 'Climbing Up', 'climber'), series)).toBe(true);
    expect(wasSeries(player('2', 'First Speedrun', 'x'), [])).toBe(true);
    expect(wasSeries(player('3', 'Slowrun', 'x'), [])).toBe(true);
  });
  it('leaves real players, and ones moved by hand', () => {
    // (The same account under a player's own name.)
    expect(wasSeries(player('1', 'Some Player', 'climber'), series)).toBe(false);
    expect(wasSeries(player('2', 'Climbing Up', 'other'), series)).toBe(false);
    expect(wasSeries(player('3', 'Speedrun', 'x', { since: undefined }), [])).toBe(false);
    expect(wasSeries(player('4', 'Speedrun', 'x', { speedrun: false }), [])).toBe(false);
    expect(wasSeries(player('5', 'Speedrun', 'x', { alts: { lichess: ['y'] } }), [])).toBe(false);
  });
});

it('moves the old ones once; one put back stays, also after an edit', async () => {
  await db.kv.put({ key: 'settings', value: { youtubeSeries: [{ name: 'Climbing Up', site: 'lichess', account: 'climber' }] } });
  await db.players.bulkPut([player('1', 'Climbing Up', 'climber'), player('2', 'Speedrun', 'x'), player('3', 'Some Player', 'y')]);
  await moveOldSpeedruns();
  expect((await db.players.toArray()).map((p) => p.speedrun)).toEqual([true, true, undefined]);
  await setSpeedrun('2', false);
  await savePlayer({ id: '2', name: 'Speedrun', lichess: 'x' });
  await savePlayer({ id: '1', name: 'Climbing Higher', lichess: 'climber' });
  await moveOldSpeedruns();
  expect((await db.players.toArray()).map((p) => p.speedrun)).toEqual([true, false, undefined]);
});

it('finds where a line reaches a position, by any move order', () => {
  expect(reaches('d4 d5 c4 e6'.split(' '), keyAfter('c4 e6 d4 d5'))).toEqual({ ply: 4, next: undefined });
  expect(reaches('d4 d5 c4 e6'.split(' '), keyAfter('d4'))).toEqual({ ply: 1, next: 'd5' });
  expect(reaches('e4 e5'.split(' '), keyAfter('d4'))).toBeUndefined();
});

describe('games at a position', () => {
  it('are both colors’ from every speedrun, newest first, and no others', async () => {
    const runs = [player('1', 'One', 'a', { speedrun: true }), player('2', 'Two', 'b', { speedrun: true })];
    await db.players.bulkPut([...runs, player('3', 'Someone', 'c')]);
    await db.playerGames.bulkPut([
      game('1', 1, 'd4 d5 c4 e6 Nc3'),
      game('1', 5, 'c4 e6 d4 d5 Nf3', 'black'),
      game('1', 6, 'e4 e5 Nf3'),
      game('2', 3, 'd4 e6 c4 d5 cxd5'),
      game('3', 9, 'd4 d5 c4 e6 Nc3'),
    ]);
    const r = await speedrunGamesAt(runs, keyAfter('d4 d5 c4 e6'));
    expect(r.total).toBe(3);
    expect(r.games.map((g) => [g.series, g.game.playedAt, g.ply, g.next])).toEqual([['One', 5, 4, 'Nf3'], ['Two', 3, 4, 'cxd5'], ['One', 1, 4, 'Nc3']]);
  });
  it('counts them all but reads only the newest', async () => {
    const p = player('1', 'One', 'a', { speedrun: true });
    await db.players.put(p);
    await db.playerGames.bulkPut(Array.from({ length: MAX_GAMES + 20 }, (_, i) => game('1', i + 1, 'd4 d5 c4')));
    const r = await speedrunGamesAt([p], keyAfter('d4 d5'));
    expect([r.total, r.games.length, r.games[0].game.playedAt]).toEqual([MAX_GAMES + 20, MAX_GAMES, MAX_GAMES + 20]);
  });
});
