import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { draftFromPgn, draftOf, editedOtbGame, makeOtbGame, normalizeName, parsePgnDate, readPgnGames, sameName, sideOf, similarNames } from '../lib/otb';
import { otbGamesVs, pgnGamesOf } from '../lib/players';
import { GameStatsIndex } from '../lib/mygames';
import { START_KEY } from '../lib/chess';
import { deleteAllGames } from '../services/sync';
import { refreshPlayerGames, savePlayer } from '../services/players';
import type { Player, StoredGame } from '../lib/types';

const PGN = `[Event "Club Championship"]
[Date "2026.10.04"]
[White "Ching, Owen"]
[Black "Smith, Anna"]
[WhiteElo "1850"]
[BlackElo "1790"]
[Result "1-0"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 1-0

[Event "Club Championship"]
[Date "2026.10.11"]
[White "Smith, Anna"]
[Black "Owen Ching"]
[Result "1/2-1/2"]

1. d4 Nf6 2. c4 e6 1/2-1/2

[Event "Rapid"]
[White "Someone Else"]
[Black "Smith, Anna"]
[Result "0-1"]

1. e4 e5 2. Nf3 Nc6 0-1
`;

let n = 0;
const newId = () => `t${++n}`;

describe('names', () => {
  it('ignores case, accents, punctuation and word order', () => {
    expect(normalizeName('Carlsen, Magnus')).toBe(normalizeName('magnus CARLSEN'));
    expect(sameName('Müller, Jörg', 'Jorg Muller')).toBe(true);
    expect(sameName('Anna Smith', 'Anna Smyth')).toBe(false);
    expect(sameName('', '')).toBe(false);
  });

  it('matches names with middle names and initials, but not a lone first or last name', () => {
    // The five ways Lumbra's Gigabase spells one player.
    for (const n of ['Iinuma, Paul Y', 'Paul Iinuma', 'Paul Yuu Iinuma', 'Paul Y Iinuma', 'Paul Yuu-RE Iinuma']) expect(sameName('Paul Iinuma', n)).toBe(true);
    expect(sameName('Iinuma, Paul Y', 'Paul Yuu Iinuma')).toBe(false); // Y vs Yuu: neither contains the other
    expect(sameName('Iinuma', 'Iinuma, Paul Y')).toBe(false);
    expect(sameName('Paul', 'Paul Iinuma')).toBe(false);
    expect(sameName('Paul Y', 'Iinuma, Paul Y')).toBe(false); // only one real word
    expect(sameName('Paul Iinuma', 'Paul Smith')).toBe(false);
  });

  it('suggests names that share a word, for typos and nicknames', () => {
    const names = ['Iinuma, Paul', 'Paul Smith', 'Anna Iinuma', 'Bob Jones'];
    expect(similarNames('Paul Inuma', names)).toEqual(['Iinuma, Paul', 'Paul Smith']);
    expect(similarNames('Mr Iinuma', names)).toEqual(['Anna Iinuma', 'Iinuma, Paul']);
    expect(similarNames('Paul Iinuma', names)).not.toContain('Iinuma, Paul'); // exact match isn't a suggestion
  });
});

describe('PGN of over-the-board games', () => {
  it('reads headers and moves, and finds your side by name', () => {
    const { games, errors } = readPgnGames(PGN);
    expect(errors).toEqual([]);
    expect(games).toHaveLength(3);
    expect(games[0]).toMatchObject({ white: 'Ching, Owen', black: 'Smith, Anna', whiteElo: 1850, result: '1-0', event: 'Club Championship' });
    expect(games[0].sans.slice(0, 4)).toEqual(['e4', 'c5', 'Nf3', 'd6']);
    expect(new Date(games[0].playedAt!).getDate()).toBe(4);
    expect(sideOf(games[0], 'Owen Ching')).toBe('white');
    expect(sideOf(games[1], 'Owen Ching')).toBe('black');
    expect(sideOf(games[2], 'Owen Ching')).toBeUndefined();
  });

  it('keeps the legal part of a game with an illegal move', () => {
    const { games, errors } = readPgnGames('1. e4 e5 2. Ke3 Nc6 *');
    expect(games[0].sans).toEqual(['e4', 'e5']);
    expect(errors[0]).toMatch(/illegal move "Ke3"/);
  });

  it('turns a draft into a stored game and back', () => {
    const [g] = readPgnGames(PGN).games;
    const stored = makeOtbGame(draftFromPgn(g, 'white'), newId);
    expect(stored).toMatchObject({ source: 'otb', white: 'Ching, Owen', black: 'Smith, Anna', userColor: 'white', userScore: 1, timeClass: 'classical' });
    expect(stored.id).toMatch(/^otb:/);
    const back = draftOf(stored);
    expect(back).toMatchObject({ opponent: 'Smith, Anna', opponentElo: 1790, myElo: 1850, result: '1-0', event: 'Club Championship' });
    expect(makeOtbGame(back, newId).id).toBe(stored.id); // editing keeps the id
  });

  it('parses dates', () => {
    expect(parsePgnDate('????.??.??')).toBeUndefined();
    expect(new Date(parsePgnDate('2025-02-03')!).getMonth()).toBe(1);
  });
});

describe('scouting a player', () => {
  const anna: Player = { id: 'p1', name: 'Anna Smith', pgn: PGN, createdAt: 1 };

  it('uses your OTB games against them, seen from their side', () => {
    const mine = readPgnGames(PGN).games.slice(0, 2).map((g) => makeOtbGame(draftFromPgn(g, sideOf(g, 'Owen Ching')!), newId));
    const theirs = otbGamesVs(anna, mine);
    expect(theirs.map((g) => g.userColor)).toEqual(['black', 'white']);
    expect(theirs[0].userScore).toBe(0); // you won game 1
    // As Black against 1.e4 she played 1...c5.
    const idx = new GameStatsIndex(theirs, { color: 'black' });
    expect(idx.get(START_KEY)?.moves.map((m) => m.san)).toEqual(['e4']);
  });

  it('takes pasted PGN games where they are named, in their color', () => {
    const { games, skipped } = pgnGamesOf(anna);
    expect(games.map((g) => g.userColor)).toEqual(['black', 'white', 'black']);
    expect(skipped).toBe(0);
    expect(pgnGamesOf({ ...anna, name: 'Nobody' }).games).toHaveLength(0);
    // Stable ids: reading again gives the same ones.
    expect(pgnGamesOf(anna).games.map((g) => g.id)).toEqual(games.map((g) => g.id));
  });
});

describe('player games and downloads', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
  afterEach(() => vi.unstubAllGlobals());

  const game = (id: string, source: StoredGame['source']): StoredGame => ({
    id, source, account: 'me', url: '', white: 'a', black: 'b', userColor: 'white', result: '1-0', timeClass: 'blitz', rated: true, playedAt: 1, sans: ['e4'],
  });

  it('"Delete downloaded games" keeps over-the-board games', async () => {
    await db.games.bulkAdd([game('lichess:1', 'lichess'), game('chesscom:1', 'chesscom'), game('otb:1', 'otb')]);
    await deleteAllGames();
    expect((await db.games.toArray()).map((g) => g.id)).toEqual(['otb:1']);
  });

  it('downloads every Lichess game in the chosen period the first time (newest first), then just new ones', async () => {
    const urls: string[] = [];
    // What's already downloaded is remembered on the device.
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    const DAY = 86_400_000;
    const T = Date.parse('2026-01-01T00:00:00Z');
    const line = (id: string, t: number) =>
      JSON.stringify({ id, rated: true, variant: 'standard', speed: 'blitz', createdAt: t, status: 'mate', winner: 'white', moves: 'e4 e5', players: { white: { user: { id: 'anna', name: 'Anna' } }, black: { user: { id: 'bob', name: 'Bob' } } } });
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      const body = urls.length === 1 ? `${line('g2', T + 2 * DAY)}\n${line('g1', T + DAY)}\n` : `${line('g3', T + 3 * DAY)}\n`;
      return new Response(body, { status: 200 });
    });
    const p = await savePlayer({ name: 'Anna', lichess: 'anna', since: '' }); // all her games
    await refreshPlayerGames(p);
    // Newest first (Lichess's default order).
    expect(urls[0]).toContain('since=0');
    expect(urls[0]).not.toContain('sort=');
    expect(urls[0]).not.toContain('max=');
    await refreshPlayerGames(p);
    // Then what's newer than the newest one (from a few hours before it, for games still being played).
    expect(urls[1]).toContain(`since=${T + 2 * DAY - 6 * 3600_000 + 1}`);
    expect(urls[1]).toContain('sort=dateAsc');
    const cached = await db.playerGames.where('playerId').equals(p.id).toArray();
    expect(cached.map((g) => g.gameId).sort()).toEqual(['lichess:g1', 'lichess:g2', 'lichess:g3']);
    expect(cached[0].userColor).toBe('white');

    // A different account: the old account's games go.
    await savePlayer({ ...p, lichess: 'someone-else' });
    expect(await db.playerGames.count()).toBe(0);
  });
});

describe('when an over-the-board game was played', () => {
  it('moves a game to another day or time, keeping the other part', async () => {
    const { atDayAndTime, clockTime } = await import('../lib/otb');
    const entered = new Date(2026, 11, 16, 21, 40).getTime(); // entered at 21:40
    expect(clockTime(entered)).toBe('21:40');
    // Played earlier that day.
    const earlier = atDayAndTime(entered, undefined, '09:15');
    expect(new Date(earlier).getHours()).toBe(9);
    expect(new Date(earlier).getDate()).toBe(16);
    expect(earlier).toBeLessThan(entered);
    // Another day, same time.
    const yesterday = atDayAndTime(earlier, '2026-12-15');
    expect(new Date(yesterday).getDate()).toBe(15);
    expect(clockTime(yesterday)).toBe('09:15');
    // Junk leaves it alone.
    expect(atDayAndTime(entered, '', 'xx')).toBe(entered);
  });
});

describe('editing an over-the-board game', () => {
  const newId = () => 'x1';
  const base = makeOtbGame({ sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], userColor: 'white', opponent: 'Leon', result: '1-0', playedAt: 1, timeClass: 'classical' }, newId);
  const reviewed = {
    ...base,
    review: { depth: 18, analyzedAt: 2, evals: [{ cp: 20 }, { cp: 25 }, { cp: 20 }, { cp: 30 }, { cp: 25 }, { cp: 35 }], best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', null], complete: true },
    thinking: { '2': { note: 'development', wrong: 'a', works: 'b', next: 'c' }, '4': { note: 'pin' } },
    annotations: { '4': { symbol: '!' } },
    lines: [{ id: 'l1', from: 2, sans: ['d4'] }, { id: 'l2', from: 4, sans: ['Bc4'] }],
    takeaways: 'Castle earlier.',
    reviewedAt: 3,
    workOn: ['Openings'],
  } as typeof base;

  it('keeps the review, notes and everything else when only its details change (classical to blitz)', () => {
    const e = editedOtbGame(reviewed, { ...draftOf(reviewed), timeClass: 'blitz' });
    expect(e.timeClass).toBe('blitz');
    expect(e.id).toBe(reviewed.id);
    expect(e.review).toEqual(reviewed.review);
    expect(e.thinking).toEqual(reviewed.thinking);
    expect(e.annotations).toEqual(reviewed.annotations);
    expect(e.lines).toEqual(reviewed.lines);
    expect(e.takeaways).toBe('Castle earlier.');
    expect(e.reviewedAt).toBe(3);
    expect(e.workOn).toEqual(['Openings']);
  });

  it('with its moves changed, keeps what belongs to the moves before the change and drops the old review', () => {
    const e = editedOtbGame(reviewed, { ...draftOf(reviewed), sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] });
    expect(e.review).toBeUndefined();
    expect(e.thinking).toEqual({ '2': reviewed.thinking!['2'] });
    expect(e.annotations).toBeUndefined();
    expect(e.lines?.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(e.takeaways).toBe('Castle earlier.');
    const shorter = editedOtbGame(reviewed, { ...draftOf(reviewed), sans: ['e4', 'e5', 'd4'] });
    expect(shorter.lines?.map((l) => l.id)).toEqual(['l1']);
  });
});
