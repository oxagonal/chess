/**
 * The Games list's filters, kept in its address (#/games?color=black&prep=end-of-prep…) rather than
 * in the page: the app remembers each tab's last address, and Back returns to it, so a game opened
 * from a filtered list goes back to the same list. Pure.
 */
import { GAME_RANGES, type GameRange } from './gameRange';
import type { PrepKind } from './prep';
import type { GameSource, StoredGame } from './types';
import { endOf, type EndKind } from './gameSearch';

export interface GameFilters {
  site?: GameSource;
  color?: 'white' | 'black';
  /** Time controls (bullet, blitz, …): one, or several as "blitz,rapid". */
  tc?: string;
  /** Your result. */
  result?: 'win' | 'draw' | 'loss';
  /** Rated games only, or unrated only. */
  rated?: 'yes' | 'no';
  /** How it ended (lib/gameSearch endOf; "draw" is any draw: agreed, repetition, stalemate, too little left). */
  end?: EndKind | 'draw';
  /** The opponent's rating, from and to. */
  rmin?: string;
  rmax?: string;
  /** Played from and to these days (YYYY-MM-DD, both included). */
  from?: string;
  to?: string;
  /** The order: newest first (unset), oldest, the strongest or weakest opponents, the longest or shortest games. */
  sort?: GameSort;
  /** What's typed in the search box (lib/gameSearch). */
  q?: string;
  /** A period chosen just for this list (else the Games tab's setting). */
  range?: GameRange;
  /** How the game went with your prep. */
  prep?: PrepKind;
  /** Reviewed ("Done reviewing") or not yet. */
  review?: 'todo' | 'done';
  /** The opponent's name, or part of it (searched as you type). */
  vs?: string;
}

export type GameSort = 'old' | 'strong' | 'weak' | 'long' | 'short';

export const FILTER_KEYS = ['site', 'color', 'tc', 'range', 'prep', 'review', 'vs', 'result', 'rated', 'end', 'rmin', 'rmax', 'from', 'to', 'sort', 'q'] as const;

const SITES: GameSource[] = ['lichess', 'chesscom', 'otb'];
const TIME_CONTROLS = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
const PREP_KINDS: PrepKind[] = ['no-repertoire', 'other-opening', 'you-deviated', 'opponent-deviated', 'end-of-prep', 'still-in-book'];
const ENDS = ['mate', 'resign', 'time', 'draw', 'stalemate', 'repetition', 'agreed', 'insufficient', 'abandoned'] as const;
const SORTS: GameSort[] = ['old', 'strong', 'weak', 'long', 'short'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const rating = (v: string | null) => (v && /^\d{3,4}$/.test(v.trim()) ? v.trim() : undefined);

const oneOf = <T extends string>(v: string | null, values: readonly T[]): T | undefined => (values.includes(v as T) ? (v as T) : undefined);

/** The filters in an address (anything unknown is left out). */
export function readFilters(q: URLSearchParams): GameFilters {
  const f: GameFilters = {
    site: oneOf(q.get('site'), SITES),
    color: oneOf(q.get('color'), ['white', 'black'] as const),
    tc:
      (q.get('tc') ?? '')
        .split(',')
        .filter((t) => TIME_CONTROLS.includes(t))
        .join(',') || undefined,
    range: oneOf(
      q.get('range'),
      GAME_RANGES.map((r) => r.value),
    ),
    prep: oneOf(q.get('prep'), PREP_KINDS),
    review: oneOf(q.get('review'), ['todo', 'done'] as const),
    vs: q.get('vs')?.trim() || undefined,
    result: oneOf(q.get('result'), ['win', 'draw', 'loss'] as const),
    rated: oneOf(q.get('rated'), ['yes', 'no'] as const),
    end: oneOf(q.get('end'), ENDS),
    rmin: rating(q.get('rmin')),
    rmax: rating(q.get('rmax')),
    from: DAY_RE.test(q.get('from') ?? '') ? q.get('from')! : undefined,
    to: DAY_RE.test(q.get('to') ?? '') ? q.get('to')! : undefined,
    sort: oneOf(q.get('sort'), SORTS),
    q: q.get('q')?.trim() || undefined,
  };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as GameFilters;
}

/** The address's query with these filters (every filter key, unset ones undefined, so they drop out). */
export function withFilters(q: URLSearchParams, f: GameFilters): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = Object.fromEntries(q);
  for (const k of FILTER_KEYS) out[k] = f[k];
  return out;
}

/** Any filter set (the period only when chosen just here). */
export const hasFilters = (f: GameFilters) => FILTER_KEYS.some((k) => f[k] !== undefined);

/** The filters set in the Filters panel (not the search box, the period or the order): for its button's count. */
export const PANEL_KEYS = ['site', 'color', 'tc', 'result', 'rated', 'end', 'rmin', 'rmax', 'from', 'to', 'prep', 'review'] as const;

const DRAWS: readonly EndKind[] = ['agreed', 'repetition', 'stalemate', 'insufficient'];
/** Midnight of a YYYY-MM-DD day, in local time. */
const dayStart = (d: string) => new Date(`${d}T00:00:00`).getTime();

type Filterable = Pick<StoredGame, 'source' | 'userColor' | 'timeClass' | 'reviewedAt' | 'white' | 'black'> &
  Partial<Pick<StoredGame, 'userScore' | 'rated' | 'termination' | 'whiteElo' | 'blackElo' | 'playedAt'>>;

/** Whether a game passes the filters that need nothing but the game (not the period, the prep or the search box). */
export function passes(g: Filterable, f: GameFilters): boolean {
  const end = f.end ? endOf(g) : undefined;
  const opp = g.userColor === 'white' ? g.blackElo : g.whiteElo;
  return (
    (!f.site || g.source === f.site) &&
    (!f.color || g.userColor === f.color) &&
    (!f.tc || f.tc.split(',').includes(g.timeClass === 'daily' ? 'correspondence' : g.timeClass)) &&
    (!f.review || (f.review === 'done') === !!g.reviewedAt) &&
    (!f.vs || nameMatches(g.userColor === 'white' ? g.black : g.white, f.vs)) &&
    (!f.result || g.userScore === (f.result === 'win' ? 1 : f.result === 'draw' ? 0.5 : 0)) &&
    (!f.rated || !!g.rated === (f.rated === 'yes')) &&
    (!f.end || (f.end === 'draw' ? !!end && DRAWS.includes(end) : end === f.end)) &&
    (!f.rmin || (opp !== undefined && opp >= Number(f.rmin))) &&
    (!f.rmax || (opp !== undefined && opp <= Number(f.rmax))) &&
    (!f.from || (g.playedAt ?? 0) >= dayStart(f.from)) &&
    (!f.to || (g.playedAt ?? 0) < dayStart(f.to) + 86_400_000)
  );
}

/** The list in the order asked for (newest first unless told otherwise). */
export function sortGames<G extends Pick<StoredGame, 'playedAt' | 'userColor' | 'whiteElo' | 'blackElo' | 'sans'>>(games: readonly G[], sort: GameSort | undefined): G[] {
  const opp = (g: G) => (g.userColor === 'white' ? g.blackElo : g.whiteElo) ?? 0;
  const by: Record<GameSort | 'new', (a: G, b: G) => number> = {
    new: (a, b) => b.playedAt - a.playedAt,
    old: (a, b) => a.playedAt - b.playedAt,
    strong: (a, b) => opp(b) - opp(a) || b.playedAt - a.playedAt,
    weak: (a, b) => opp(a) - opp(b) || b.playedAt - a.playedAt,
    long: (a, b) => b.sans.length - a.sans.length || b.playedAt - a.playedAt,
    short: (a, b) => a.sans.length - b.sans.length || b.playedAt - a.playedAt,
  };
  return [...games].sort(by[sort ?? 'new']);
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * A name matches a search when every word of the search is in it, in any order, ignoring case and
 * accents: "esser" finds Esserman, and "marc esserman" finds an over-the-board "Esserman, Marc".
 */
export function nameMatches(name: string | undefined, search: string): boolean {
  const words = plain(search).split(/[\s,]+/).filter(Boolean);
  const n = plain(name ?? '');
  return words.every((w) => n.includes(w));
}
