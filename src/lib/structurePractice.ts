/**
 * Practice in a pawn structure (Positional): a strong game with the same pawns (the structure index, Lumbra's
 * Gigabase) played through as a model game, guessing your side's moves from where the structure starts. Kept as
 * a model game (db.modelGames, synced) under a "chapter" of its own for the structure and your color, so the
 * model game page plays it, keeps your guesses and the plan in a sentence. Pure.
 */
import type { Color } from './chess';
import { modelGameId, type ModelGame } from './modelGames';
import type { StructureGame } from './otbExplorer';

const PREFIX = 'pos:';

/** The model games' "chapter" for a structure and your color. */
export const structureChapterId = (color: Color, key: string) => `${PREFIX}${color}:${key}`;
export const isStructureChapter = (chapterId: string) => chapterId.startsWith(PREFIX);
/** The structure and color a structure chapter is for. */
export function structureOfChapter(chapterId: string): { color: Color; key: string } | undefined {
  if (!isStructureChapter(chapterId)) return undefined;
  const rest = chapterId.slice(PREFIX.length);
  const i = rest.indexOf(':');
  const color = rest.slice(0, i);
  if (color !== 'white' && color !== 'black') return undefined;
  return { color, key: rest.slice(i + 1) };
}

const RESULT = { 1: '1-0', 2: '0-1', 3: '1/2-1/2' } as const;

/** A strong game with your structure as a model game: guessing starts where the structure does (`ply`). */
export function structureModelGame(color: Color, key: string, g: StructureGame, sans: readonly string[], now = Date.now()): ModelGame {
  const [gameKey, white, black, whiteElo, blackElo, date, result, ply] = g;
  const chapterId = structureChapterId(color, key);
  const gameId = `lumbra:${gameKey}`;
  const res = RESULT[result] ?? '*';
  return {
    id: modelGameId(chapterId, gameId),
    chapterId,
    color,
    white,
    black,
    ...(whiteElo ? { whiteElo } : {}),
    ...(blackElo ? { blackElo } : {}),
    ...(date ? { year: Math.floor(date / 10000) } : {}),
    result: res,
    ...(result === 1 ? { winner: 'white' as const } : result === 2 ? { winner: 'black' as const } : {}),
    gameId,
    sans: [...sans],
    branch: sans.slice(0, ply),
    createdAt: now,
  };
}

/** How the structure's games went when you played them through: games, and your moves guessed of how many. */
export function practiceTally(games: readonly Pick<ModelGame, 'guesses' | 'studiedAt'>[]): { played: number; right: number; total: number } {
  let played = 0;
  let right = 0;
  let total = 0;
  for (const g of games) {
    if (!g.studiedAt) continue;
    played++;
    right += g.guesses?.right ?? 0;
    total += g.guesses?.total ?? 0;
  }
  return { played, right, total };
}
