/**
 * Positions you folded the board's corner on, to come back to (types.Fold): what each is called, and the address
 * that opens it again. Kept in src/db/folds.ts, listed by Home (components/ComeBackTo).
 */
import { moveNumberPrefix, type Color } from './chess';
import type { Fold } from './types';
import { href } from '../router';

/** A position of your lines: one fold per color and position, whichever chapter or move order you see it in. */
export const linesFoldId = (color: Color, key: string) => `lines|${color}|${key}`;

/** A position of a game: after `ply` moves, or `at` moves into a line you tried there. */
export const gameFoldId = (gameId: string, ply: number, line?: { id: string; at: number }) =>
  line ? `game|${gameId}|${line.id}|${line.at}` : `game|${gameId}|${ply}`;

/** The move a position comes after, from the moves that lead there: "12...Qh4" ("the start" with none). */
export function afterMove(sans: readonly string[]): string {
  const n = sans.length;
  return n ? `${moveNumberPrefix(n - 1, true)}${sans[n - 1]}` : 'the start';
}

/**
 * Where a fold opens: the builder on its line (in its chapter while `chapters` has it, else all of its color), or
 * the game at the position. (`fold`: there, not where you last left the game: see foldedAt.)
 */
export function foldHref(f: Fold, chapters: { has: (id: string) => boolean }): string {
  if (f.game) {
    const { id, ply, line } = f.game;
    return href(`games/${encodeURIComponent(id)}`, { ply: String(ply), line: line && `${line.id}.${line.at}`, fold: '1' });
  }
  const { color, chapterId, sans } = f.lines!;
  return href(`repertoire/${chapterId && chapters.has(chapterId) ? chapterId : color}`, { line: sans.join(' ') || undefined });
}

/** The line a game's address opens in (?line=, as foldHref writes it): which one, and how many moves into it. */
export function lineOf(param: string | null | undefined): { id: string; at: number } | undefined {
  const [, id, at] = param?.match(/^(.+)\.(\d+)$/) ?? [];
  return id && Number(at) > 0 ? { id, at: Number(at) } : undefined;
}
