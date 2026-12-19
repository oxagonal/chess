import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { START_KEY, playSan, startPos, type Color } from '../lib/chess';
import { GameStatsIndex } from '../lib/mygames';
import { PART_GAMES, type GameFilter } from '../lib/positionIndex';
import type { Player, PlayerGame, StoredGame } from '../lib/types';
import { MISS, clearPlayerIndexes, lookupPlayerPosition, lookupPlayerPositionNow, playerIndexSettled, playerIndexStore, type PlayerIndexState } from '../services/playerIndex';
import { clearScoutGames, notePlayerGamesGone, noteSavedPlayerGames } from '../services/scoutGames';
import { deletePlayer, dropAccountGames } from '../services/players';
import { exportBackup } from '../services/backup';

const PLAYER: Player = { id: 'p1', name: 'Bench', lichess: 'main', alts: { lichess: ['speed'] }, since: '', createdAt: 1 };
const LINES = [
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O',
  'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 Bg4',
  'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O',
].map((l) => l.split(' '));
const SIDE = ['h3', 'a3', 'h4', 'a4'];

/** Games of a few lines, cut and varied (so positions repeat and branch), from two accounts and the games database. */
function games(n: number, from = 0, playerId = 'p1'): PlayerGame[] {
  return Array.from({ length: n }, (_, k) => {
    const i = from + k;
    const line = LINES[i % LINES.length];
    const sans = [...line.slice(0, 4 + (i % 7)), SIDE[(i >> 3) % SIDE.length]];
    const source = i % 23 === 0 ? 'otb' : 'lichess';
    const gameId = `${source}:${String(i).padStart(7, '0')}`;
    return {
      id: `${playerId}|${gameId}`,
      gameId,
      playerId,
      source,
      account: source === 'otb' ? 'lgb:1' : i % 5 === 0 ? 'speed' : 'main',
      url: '',
      white: 'a',
      black: 'b',
      userColor: (i >> 1) % 2 ? 'white' : 'black',
      result: (['1-0', '0-1', '1/2-1/2', '*'] as const)[i % 4],
      timeClass: ['blitz', 'bullet', 'rapid'][i % 3],
      rated: true,
      playedAt: 1_600_000_000_000 + i * 3_600_000,
      sans,
    };
  });
}

/** The positions after each ply of each line. */
const KEYS = (() => {
  const out = new Set([START_KEY]);
  for (const line of LINES)
    for (let cut = 4; cut < 11; cut++)
      for (const side of SIDE) {
        let pos = startPos();
        for (const san of [...line.slice(0, cut), side]) {
          const p = playSan(pos, san);
          if (!p) break;
          out.add(p.key);
          pos = p.pos;
        }
      }
  return [...out];
})();

const filter = (color: Color, more: Partial<GameFilter> = {}): GameFilter => ({ color, online: true, db: true, since: 0, timeClasses: ['blitz', 'bullet', 'rapid'], alts: ['lichess:speed'], ...more });

/** What the explorer counted before: a GameStatsIndex of the games the filter keeps. */
function reference(gs: readonly StoredGame[], f: GameFilter) {
  const kept = gs.filter((g) => (g.source === 'otb' ? f.db : f.online && g.playedAt >= f.since && f.timeClasses.includes(g.timeClass)));
  return new GameStatsIndex(kept, { color: f.color, isAlt: (g) => g.source !== 'otb' && f.alts.includes(`${g.source}:${g.account}`) });
}

/** Games as they're read from the database (by id): the order moves with as many games go in. */
const byId = <T extends StoredGame>(gs: readonly T[]) => [...gs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

async function expectSame(gs: readonly StoredGame[], f: GameFilter) {
  const ref = reference(gs, f);
  for (const key of KEYS) expect(await lookupPlayerPosition('p1', key, f), key).toEqual(ref.get(key));
}

/** Shows the player's index until it's ready and has nothing left to do. */
async function shown(playerId = 'p1'): Promise<{ state: PlayerIndexState; stop: () => void }> {
  const store = playerIndexStore(playerId);
  const seen: PlayerIndexState[] = [];
  const stop = store.subscribe(() => seen.push(store.get()));
  for (;;) {
    await playerIndexSettled(playerId);
    if (store.get().ready) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  return { state: store.get(), stop: Object.assign(stop, { seen }) };
}

async function settle(playerId = 'p1') {
  await new Promise((r) => setTimeout(r, 20));
  await playerIndexSettled(playerId);
}

beforeEach(async () => {
  clearPlayerIndexes();
  clearScoutGames();
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.players.put(PLAYER);
});
afterEach(() => {
  clearPlayerIndexes();
  clearScoutGames();
});

describe('a scouted player’s position index, kept in the database', () => {
  it('counts the games already downloaded when the player is first shown (in parts), and answers as before', async () => {
    const all = byId(games(PART_GAMES + 700));
    for (let i = 0; i < all.length; i += 2000) await db.playerGames.bulkPut(all.slice(i, i + 2000));
    const w = await shown();
    expect(w.state.ready!.metas.map((m) => m.n)).toEqual([PART_GAMES, 700]);
    for (const f of [filter('white'), filter('black'), filter('white', { db: false }), filter('black', { online: false }), filter('white', { since: all[3000].playedAt, timeClasses: ['blitz'] }), filter('black', { alts: [] })])
      await expectSame(all, f);
    w.stop();
    // Read again (Tabiya opened again): nothing is counted, the index is read as it is.
    clearPlayerIndexes();
    const again = await shown();
    expect(again.state.ready!.metas.map((m) => m.n)).toEqual([PART_GAMES, 700]);
    await expectSame(all, filter('white'));
    again.stop();
  }, 60_000);

  it('adds what a download saves, once each, even while nothing shows the player', async () => {
    // A new player's first games start an index.
    const first = games(300);
    await db.playerGames.bulkPut(first);
    noteSavedPlayerGames('p1', first);
    await settle();
    expect(await db.playerIndex.get('p1|s')).toMatchObject({ parts: 1 });
    const more = games(500, 250); // 50 of them saved again
    await db.playerGames.bulkPut(more);
    noteSavedPlayerGames('p1', more);
    await settle();
    const w = await shown();
    expect(w.state.ready!.metas.map((m) => m.n)).toEqual([750]);
    await expectSame(games(750), filter('white'));
    await expectSame(games(750), filter('black'));
    w.stop();
  });

  it('leaves out games that go (an account taken off), and picks up games saved some other way', async () => {
    const all = byId(games(600));
    await db.playerGames.bulkPut(all);
    const w = await shown();
    await dropAccountGames('p1', 'lichess', ['speed']);
    notePlayerGamesGone('p1');
    await settle();
    const left = all.filter((g) => g.account !== 'speed');
    await expectSame(left, filter('white'));
    // Saved without telling (another tab): the count changes and they're found.
    const extra = games(40, 5000);
    await db.playerGames.bulkPut(extra);
    // (Checked a few seconds after the index is read, then a moment after the count changes.)
    await new Promise((r) => setTimeout(r, 5000));
    await settle();
    await expectSame([...left, ...byId(extra)], filter('black'));
    w.stop();
  }, 30_000);

  it('a player with games from before the index waits to be shown, then is counted', async () => {
    await db.playerGames.bulkPut(games(400));
    const more = games(100, 400);
    await db.playerGames.bulkPut(more);
    noteSavedPlayerGames('p1', more);
    await settle();
    expect(await db.playerIndex.get('p1|s')).toBeUndefined();
    const w = await shown();
    expect(w.state.ready!.metas.map((m) => m.n)).toEqual([500]);
    await expectSame(byId(games(500)), filter('white'));
    w.stop();
  });

  it('answers straight away for positions read lately, and reads ahead the positions after the commonest moves', async () => {
    const all = byId(games(500));
    await db.playerGames.bulkPut(all);
    const w = await shown();
    const f = filter('white');
    expect(lookupPlayerPositionNow('p1', START_KEY, f)).toBe(MISS);
    const start = await lookupPlayerPosition('p1', START_KEY, f);
    expect(lookupPlayerPositionNow('p1', START_KEY, f)).toEqual(start);
    // (Read ahead once the page is idle.)
    await new Promise((r) => setTimeout(r, 100));
    const e4 = playSan(startPos(), 'e4')!.key;
    expect(lookupPlayerPositionNow('p1', e4, f)).toEqual(reference(all, f).get(e4));
    // Games added: read again.
    const more = games(30, 900);
    await db.playerGames.bulkPut(more);
    noteSavedPlayerGames('p1', more);
    await settle();
    expect(lookupPlayerPositionNow('p1', START_KEY, f)).toBe(MISS);
    expect(await lookupPlayerPosition('p1', START_KEY, f)).toEqual(reference([...all, ...more], f).get(START_KEY));
    w.stop();
  });

  it('goes with the player, and stays out of backups', async () => {
    await db.playerGames.bulkPut(games(50));
    const w = await shown();
    w.stop();
    expect(await db.playerIndex.count()).toBeGreaterThan(2);
    const backup = JSON.parse(await exportBackup());
    expect(backup.playerIndex).toBeUndefined();
    await deletePlayer('p1');
    await settle();
    expect(await db.playerIndex.count()).toBe(0);
  });
});
