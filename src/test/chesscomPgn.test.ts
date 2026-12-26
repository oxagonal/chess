import { afterEach, describe, expect, it, vi } from 'vitest';
import { chesscomTimeClass, madeAt, readMonthGame, splitMonth, uuidOf } from '../lib/chesscomPgn';
import { importChessCom, parseChessComGame } from '../lib/importers/chesscom';
import { chesscomGames, newestOfPgn } from '../worker/stop';
import type { StoredGame } from '../lib/types';

const NOW = Date.UTC(2026, 11, 26, 21, 35);
const stamp = (at: number) => {
  const d = new Date(at).toISOString();
  return { day: d.slice(0, 10).replaceAll('-', '.'), time: d.slice(11, 19) };
};
/** A game as Chess.com's PGN download writes it (made up). */
const pgn = (id: string, end: number, over: Record<string, string> = {}) => {
  const e = stamp(end);
  const h = {
    Event: 'Live Chess', Site: 'Chess.com', Date: e.day, Round: '-', White: 'Me', Black: 'Someone', Result: '1-0', Timezone: 'UTC', ECO: 'C50', ECOUrl: 'https://www.chess.com/openings/Italian-Game',
    UTCDate: e.day, UTCTime: '10:00:00', WhiteElo: '1500', BlackElo: '1490', TimeControl: '180', Termination: 'Me won by resignation', EndDate: e.day, EndTime: e.time, Link: `https://www.chess.com/game/live/${id}`, ...over,
  };
  return `${Object.entries(h).map(([k, v]) => `[${k} "${v}"]`).join('\n')}\n\n1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:57.1]} 2... Nc6 {[%clk 0:02:56]} ${h.Result}`;
};
/** The same game as the list has it. */
const listed = (id: string, end: number) => ({
  url: 'https://www.chess.com/game/live/123456', uuid: id, pgn: pgn(id, end), end_time: end / 1000, rated: false, time_control: '180', time_class: 'blitz', rules: 'chess',
  white: { username: 'Me', rating: 1500, result: 'win' }, black: { username: 'Someone', rating: 1490, result: 'resigned' },
});
const HOUR = 3600_000;

describe("Chess.com's PGN download", () => {
  it('reads a game as the list has it', () => {
    const at = NOW - 2 * HOUR;
    const a = parseChessComGame(listed('aaa-1', at), 'me')!;
    const b = parseChessComGame(readMonthGame(pgn('aaa-1', at))!, 'me')!;
    expect({ ...b, url: a.url, rated: a.rated }).toEqual(a);
    expect(b.id).toBe('chesscom:aaa-1');
  });

  it('says how it ended, for the side that lost or both', () => {
    const end = (Result: string, Termination: string) => {
      const g = readMonthGame(pgn('x', NOW, { Result, Termination }))!;
      return `${g.white.result} ${g.black.result}`;
    };
    expect(end('0-1', 'Someone won on time')).toBe('timeout win');
    expect(end('1-0', 'Me won by checkmate')).toBe('win checkmated');
    expect(end('1-0', 'Me won - game abandoned')).toBe('win abandoned');
    expect(end('1/2-1/2', 'Game drawn by timeout vs insufficient material')).toBe('timevsinsufficient timevsinsufficient');
    expect(end('1/2-1/2', 'Game drawn by insufficient material')).toBe('insufficient insufficient');
    expect(end('1/2-1/2', 'Game drawn by agreement')).toBe('agreed agreed');
    expect(parseChessComGame(readMonthGame(pgn('x', NOW, { Result: '1/2-1/2', Termination: 'Game drawn by repetition' }))!, 'me')!.result).toBe('1/2-1/2');
  });

  it('names the time controls, and leaves variants and set-up positions out', () => {
    expect(['60', '120+1', '180', '300+5', '600', '900+10', '1/86400', undefined].map(chesscomTimeClass)).toEqual(['bullet', 'bullet', 'blitz', 'blitz', 'rapid', 'rapid', 'daily', 'daily']);
    expect(parseChessComGame(readMonthGame(pgn('x', NOW, { Variant: 'Chess960' }))!, 'me')).toBeUndefined();
    expect(parseChessComGame(readMonthGame(pgn('x', NOW, { SetUp: '1', FEN: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' }))!, 'me')).toBeUndefined();
  });

  it('splits a month into its games, and reads when a copy was made', () => {
    const month = splitMonth([pgn('b-2', NOW), pgn('a-1', NOW - HOUR)].join('\n\n'));
    expect(month.map(uuidOf)).toEqual(['b-2', 'a-1']);
    expect(madeAt(new Headers({ 'last-modified': 'Saturday, 26-Dec-2026 21:33:39 GMT+0000' }))).toBe(Date.UTC(2026, 11, 26, 21, 33, 39));
    expect(madeAt(new Headers())).toBeUndefined();
  });
});

describe('a list Chess.com made hours ago', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const httpDate = (at: number) => new Date(at).toUTCString();
  /** Chess.com with a list made at `list` and a PGN download made at `other`, each with the games that had ended by then. */
  const site = (games: [string, number][], list: number, other: number, archives = ['https://api.chess.com/pub/player/me/games/2026/12']) => {
    const urls: string[] = [];
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const f = async (u: string) => {
      urls.push(u.replace(/\?.*/, '').replace('https://api.chess.com/pub/player/me/games/', ''));
      if (u.includes('/archives')) return new Response(JSON.stringify({ archives }));
      const pg = u.includes('/pgn');
      const mine = games.filter(([, end]) => end <= (pg ? other : list));
      return new Response(pg ? [...mine].reverse().map(([id, end]) => pgn(id, end)).join('\n\n') : JSON.stringify({ games: mine.map(([id, end]) => listed(id, end)) }), { headers: { 'last-modified': httpDate(pg ? other : list) } });
    };
    vi.stubGlobal('fetch', f);
    return { urls, f };
  };
  const run = async (latest = true) => {
    const got: StoredGame[] = [];
    let made: number | undefined;
    await importChessCom({ username: 'Me', since: Date.UTC(2026, 11, 1), timeClasses: ['blitz'], latest, onListed: (at) => (made = at), onGames: async (g) => void got.push(...g) });
    return { ids: got.map((g) => g.id), made };
  };
  const YESTERDAY: [string, number] = ['old-1', NOW - 26 * HOUR];
  const MORNING: [string, number] = ['new-1', NOW - 2.4 * HOUR];

  it('is filled in from the PGN download, each game once', async () => {
    const { urls } = site([YESTERDAY, MORNING], NOW - 5 * HOUR, NOW - 60_000 * 3);
    expect(await run()).toEqual({ ids: ['chesscom:old-1', 'chesscom:new-1'], made: NOW - 60_000 * 3 });
    expect(urls).toEqual(['archives', '2026/12', '2026/12/pgn']);
  });

  it('one just made is enough, and a scouted player only gets the list', async () => {
    expect(site([YESTERDAY, MORNING], NOW - 20_000, 0) && (await run()).ids).toEqual(['chesscom:old-1', 'chesscom:new-1']);
    const { urls } = site([YESTERDAY, MORNING], NOW - 5 * HOUR, NOW);
    expect((await run(false)).ids).toEqual(['chesscom:old-1']);
    expect(urls).toEqual(['archives', '2026/12']);
  });

  it('a month not in the list of months yet is asked for all the same', async () => {
    const { urls } = site([MORNING], NOW, NOW, ['https://api.chess.com/pub/player/me/games/2026/11']);
    expect((await run()).ids).toEqual(['chesscom:new-1']);
    expect(urls).toEqual(['archives', '2026/12']);
  });

  it('the stop alert sees the game too, reading only the newest of the download', async () => {
    const { f } = site([YESTERDAY, MORNING], NOW - 5 * HOUR, NOW - 60_000 * 3);
    expect((await chesscomGames('Me', NOW, f)).map((g) => [g.at, g.score, g.speed])).toEqual([[MORNING[1], 1, 'blitz']]);
    let sent = 0;
    const long = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new TextEncoder().encode(`${pgn(`g-${sent}`, NOW - sent * HOUR)}\n\n`));
        sent++;
      },
    });
    expect((await newestOfPgn(new Response(long), NOW - 3 * HOUR)).map((g) => g.uuid)).toEqual(['g-0', 'g-1', 'g-2', 'g-3']);
    expect(sent).toBeLessThan(10);
  });
});
