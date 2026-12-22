/**
 * One library of model games: a chapter's (kept with it), strong games with your pawns (the structure index, kept
 * once played through), strong games that follow your prep, and your own games worth replaying. All are played on
 * the one model game page. The app picks the next: the closest to your project's pawns, else to your prep, never
 * one you've played. Pure.
 */
import type { ModelGame } from './modelGames';
import { isStructureChapter } from './structurePractice';
import { encodeMoves } from './gamesdb';
import type { RepGraph } from './graph';

export type LibrarySource = 'chapter' | 'pawns' | 'prep' | 'yours';

export const SOURCE_LABEL: Record<LibrarySource, string> = {
  chapter: 'A chapter’s model game',
  pawns: 'Strong game with your pawns',
  prep: 'Strong game in your prep',
  yours: 'One of your games',
};

/** Where a kept model game came from. */
export function sourceOf(g: Pick<ModelGame, 'chapterId' | 'gameId'>): LibrarySource {
  if (g.gameId.startsWith('mine:')) return 'yours';
  if (isStructureChapter(g.chapterId)) return 'pawns';
  return 'chapter';
}

export interface Candidate {
  id: string;
  source: LibrarySource;
  /** Played through already (kept with studiedAt). */
  played: boolean;
  /** Structure distance to the project's (lib/structureKey), when it has your project's pawns (0: exactly). */
  distance?: number;
  /** Share of pieces on the same squares as in your game with the project's pawns (0–1). */
  placement?: number;
  /** Plies it keeps to your prep. */
  inPrep?: number;
}

/** A strong game counts as following your prep from this many plies of your lines (six moves each). */
export const PREP_PLIES = 12;

/**
 * How close a candidate is to what you're working on: your project's pawns first (exactly before a near variant,
 * then the most pieces on your squares), then your prep (the longest in your lines), then the rest of your kept
 * games (a chapter's), then your own games. Played games score nothing.
 */
export function closeness(c: Candidate): number {
  if (c.played) return 0;
  if (c.distance !== undefined && c.distance <= 2) return 100 - c.distance * 10 + (c.placement ?? 0) * 5;
  if ((c.inPrep ?? 0) >= PREP_PLIES) return 50 + Math.min(30, c.inPrep!) / 2;
  if (c.source === 'chapter') return 30;
  if (c.source === 'yours') return 20;
  return 10;
}

/** The game to play next: the closest not played yet (undefined when every one is played). */
export function pickNext<C extends Candidate>(cands: readonly C[]): C | undefined {
  let best: C | undefined;
  let score = 0;
  for (const c of cands) {
    const s = closeness(c);
    if (s > score) [best, score] = [c, s];
  }
  return best;
}

/**
 * Your lines' first PREP_PLIES moves, in the games database's encoding (lib/gamesdb: 2 bytes a move, so 12 moves
 * are the first 32 characters of a game's moves): a strong game whose moves start with one of them keeps to your
 * prep that far, found without replaying any of the tens of thousands of games in a structure's file.
 */
export function prepPrefixes(graph: Pick<RepGraph, 'root' | 'childrenOf'>, plies = PREP_PLIES, max = 5000): Set<string> {
  const out = new Set<string>();
  const walk = (key: string, sans: string[]) => {
    if (out.size >= max) return;
    if (sans.length === plies) {
      out.add(encodeMoves(sans, plies));
      return;
    }
    for (const m of graph.childrenOf(key)) walk(m.toKey, [...sans, m.san]);
  };
  walk(graph.root, []);
  return out;
}

/** A game's first moves in the same encoding (its stored moves, cut to `plies`). */
export const gamePrefix = (moves: string, plies = PREP_PLIES) => moves.slice(0, Math.ceil((plies * 2 * 4) / 3));
