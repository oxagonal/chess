import { START_FEN } from './chess';

/**
 * A month of a player's games as Chess.com's PGN download has them (".../games/2026/12/pgn"), read into the shape its
 * list (".../games/2026/12") has. Chess.com keeps a copy of each and hands it out for 30 minutes (measured in December 2026;
 * its documentation says up to 12 hours); the two are made at different times, so one often has a game the other doesn't.
 * Checked on 2,481 games of five players: the same moves, clocks, ratings, times and endings in both. Only whether a
 * game was rated isn't said (and hyperbullet's tenth of a second a move).
 */
export interface PgnMonthGame {
  url: string;
  uuid: string;
  pgn: string;
  end_time: number;
  time_control?: string;
  time_class: string;
  rules: string;
  initial_setup?: string;
  white: { username: string; rating?: number; result: string };
  black: { username: string; rating?: number; result: string };
}

/** The list's word for how a game ended (for the side that lost, or both in a draw), from the PGN's sentence. */
const ENDINGS: [RegExp, string][] = [
  [/timeout vs insufficient/i, 'timevsinsufficient'],
  [/insufficient/i, 'insufficient'],
  [/resign/i, 'resigned'],
  [/on time/i, 'timeout'],
  [/checkmate/i, 'checkmated'],
  [/stalemate/i, 'stalemate'],
  [/repetition/i, 'repetition'],
  [/agreement/i, 'agreed'],
  [/50/, '50move'],
  [/abandon/i, 'abandoned'],
];

/** Chess.com's name for a time control: under 3 minutes bullet, under 10 blitz (40 moves' increments counted). */
export function chesscomTimeClass(control: string | undefined): string {
  if (!control || control.includes('/')) return 'daily';
  const [base, inc = 0] = control.split('+').map(Number);
  const seconds = base + 40 * inc;
  return seconds < 180 ? 'bullet' : seconds < 600 ? 'blitz' : 'rapid';
}

const headersOf = (pgn: string) => {
  const end = pgn.search(/\n\s*\n/);
  return new Map([...(end < 0 ? pgn : pgn.slice(0, end)).matchAll(/^\[(\w+) "(.*)"\]\s*$/gm)].map((m) => [m[1], m[2]]));
};

/** Each game's own text in a download (the newest first, as Chess.com writes them). */
export const splitMonth = (text: string) => text.split(/\n\s*\n(?=\[Event )/).filter((g) => g.includes('[Link '));

/** The id its list gives the game (the link in a PGN ends in it). */
export const uuidOf = (pgn: string) => pgn.match(/^\[Link "[^"]*\/([^/"?]+)[^"]*"\]/m)?.[1];

export function readMonthGame(pgn: string): PgnMonthGame | undefined {
  const h = headersOf(pgn);
  const url = h.get('Link');
  const uuid = uuidOf(pgn);
  const end = Date.parse(`${(h.get('EndDate') ?? h.get('UTCDate') ?? '').replaceAll('.', '-')}T${(h.get('EndTime') ?? h.get('UTCTime') ?? '').slice(0, 8)}Z`);
  if (!url || !uuid || !Number.isFinite(end)) return undefined;
  const result = h.get('Result');
  const how = ENDINGS.find(([re]) => re.test(h.get('Termination') ?? ''))?.[1] ?? 'unknown';
  const side = (name: string, elo: string, won: boolean) => ({ username: h.get(name) ?? '', ...(Number(h.get(elo)) ? { rating: Number(h.get(elo)) } : {}), result: won ? 'win' : how });
  const fen = h.get('FEN');
  return {
    url,
    uuid,
    pgn,
    end_time: end / 1000,
    time_control: h.get('TimeControl'),
    time_class: chesscomTimeClass(h.get('TimeControl')),
    rules: h.has('Variant') ? h.get('Variant')!.toLowerCase() : 'chess',
    initial_setup: fen ?? START_FEN,
    white: side('White', 'WhiteElo', result === '1-0'),
    black: side('Black', 'BlackElo', result === '0-1'),
  };
}

/** A copy older than this can lack a game you've just finished: the other one is asked too. */
export const COPY_OLD_MS = 60_000;

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';

/**
 * When Chess.com last changed what's in the copy it handed out, epoch ms. Its header says "Saturday, 26-Dec-2026 21:33:39 GMT+0000", not
 * a form every browser's Date reads, so it's read here.
 */
export function madeAt(headers: Pick<Headers, 'get'>): number | undefined {
  const m = headers.get('last-modified')?.match(/(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4}) (\d\d):(\d\d):(\d\d)/);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) / 3 : -1;
  return m && Number.isInteger(month) && month >= 0 ? Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) : undefined;
}

/**
 * When a copy was made by the page's age, which only a server gets to read (a browser isn't shown it). `madeAt` is when
 * the games in it last changed, which for someone who hasn't played today is yesterday, however new the copy.
 */
export function copyTaken(headers: Pick<Headers, 'get'>, now: number): number {
  const age = headers.get('age');
  if (age !== null && Number.isFinite(Number(age))) return now - Number(age) * 1000;
  // (Just made: no age, and what Chess.com's cache did about it.)
  if (headers.get('cf-cache-status')) return now;
  return Math.min(now, madeAt(headers) ?? now);
}
