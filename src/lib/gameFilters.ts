/**
 * The Games list's filters, kept in its address (#/games?color=black&prep=end-of-prep…) rather than
 * in the page: the app remembers each tab's last address, and Back returns to it, so a game opened
 * from a filtered list goes back to the same list. Pure.
 */
import { GAME_RANGES, type GameRange } from './gameRange';
import type { PrepKind } from './prep';
import type { GameSource, StoredGame } from './types';

export interface GameFilters {
  site?: GameSource;
  color?: 'white' | 'black';
  /** A time control (bullet, blitz, …). */
  tc?: string;
  /** A period chosen just for this list (else the Games tab's setting). */
  range?: GameRange;
  /** How the game went with your prep. */
  prep?: PrepKind;
  /** Reviewed ("Done reviewing") or not yet. */
  review?: 'todo' | 'done';
  /** The opponent's name, or part of it (searched as you type). */
  vs?: string;
}

export const FILTER_KEYS = ['site', 'color', 'tc', 'range', 'prep', 'review', 'vs'] as const;

const SITES: GameSource[] = ['lichess', 'chesscom', 'otb'];
const TIME_CONTROLS = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
const PREP_KINDS: PrepKind[] = ['no-repertoire', 'other-opening', 'you-deviated', 'opponent-deviated', 'end-of-prep', 'still-in-book'];

const oneOf = <T extends string>(v: string | null, values: readonly T[]): T | undefined => (values.includes(v as T) ? (v as T) : undefined);

/** The filters in an address (anything unknown is left out). */
export function readFilters(q: URLSearchParams): GameFilters {
  const f: GameFilters = {
    site: oneOf(q.get('site'), SITES),
    color: oneOf(q.get('color'), ['white', 'black'] as const),
    tc: oneOf(q.get('tc'), TIME_CONTROLS),
    range: oneOf(
      q.get('range'),
      GAME_RANGES.map((r) => r.value),
    ),
    prep: oneOf(q.get('prep'), PREP_KINDS),
    review: oneOf(q.get('review'), ['todo', 'done'] as const),
    vs: q.get('vs')?.trim() || undefined,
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

/** Whether a game passes the filters that need nothing but the game (not the period or the prep). */
export function passes(g: Pick<StoredGame, 'source' | 'userColor' | 'timeClass' | 'reviewedAt' | 'white' | 'black'>, f: GameFilters): boolean {
  return (
    (!f.site || g.source === f.site) &&
    (!f.color || g.userColor === f.color) &&
    (!f.tc || g.timeClass === f.tc) &&
    (!f.review || (f.review === 'done') === !!g.reviewedAt) &&
    (!f.vs || nameMatches(g.userColor === 'white' ? g.black : g.white, f.vs))
  );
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
