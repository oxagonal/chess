/**
 * Model games: keeping a master game with a chapter. The game's moves come from the Lichess masters
 * database (its PGN), with the Lichess token the opening explorer uses.
 */
import { addModelGame } from '../db/modelGames';
import { modelGameFromPgn, modelGameId, type ModelGame } from '../lib/modelGames';
import type { Chapter, StoredGame, TopGame } from '../lib/types';
import { masterGamePgn } from './explorer';

/** Master games' PGNs downloaded this session (the finder checks a game's moves before you add it). */
const pgns = new Map<string, string>();

/** A master game's PGN (downloaded once a session). */
export async function gamePgn(id: string, signal?: AbortSignal): Promise<string> {
  const kept = pgns.get(id);
  if (kept) return kept;
  const pgn = await masterGamePgn(id, signal);
  pgns.set(id, pgn);
  return pgn;
}

/**
 * Download a master game (found from one of the chapter's branches, `branch`: the moves to it) and keep
 * it with the chapter. Throws LichessLoginRequired without a Lichess token, or an Error when the game
 * can't be downloaded or read; nothing is stored then.
 */
export async function attachModelGame(chapter: Pick<Chapter, 'id' | 'color'>, game: TopGame, branch: readonly string[], signal?: AbortSignal): Promise<ModelGame> {
  const pgn = await gamePgn(game.id, signal);
  const read = modelGameFromPgn(pgn);
  if (!read) throw new Error("Couldn't read that game's moves.");
  // The explorer's names and ratings (what you picked it by), the PGN's where it has none.
  const winner = read.result === '*' ? game.winner : read.winner;
  const result: StoredGame['result'] = read.result !== '*' ? read.result : winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2';
  const whiteElo = game.white.rating ?? read.whiteElo;
  const blackElo = game.black.rating ?? read.blackElo;
  const year = game.year ?? read.year;
  const row: ModelGame = {
    id: modelGameId(chapter.id, game.id),
    chapterId: chapter.id,
    color: chapter.color,
    white: game.white.name || read.white,
    black: game.black.name || read.black,
    ...(whiteElo ? { whiteElo } : {}),
    ...(blackElo ? { blackElo } : {}),
    ...(year ? { year } : {}),
    result,
    ...(winner ? { winner } : {}),
    gameId: game.id,
    sans: read.sans,
    branch: [...branch],
    createdAt: Date.now(),
  };
  await addModelGame(row);
  return row;
}
