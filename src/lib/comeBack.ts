/**
 * Which of a game's mistakes come back to solve again: the PER_GAME that cost most (with time on the clock), and any you marked ? or ??
 * yourself. The rest stay marked in the game, and are won back by answering their questions in the review. (All of
 * them used to come back, about three a game: more than anyone solves twice each, so the pile only grew.) Pure.
 */
import { cardReady, gameMistakes, marked, mistakeAt, worthACard, type GameMistake } from './tacticCards';
import { winFor } from './review';
import type { StoredGame } from './types';
import { clockBefore, gamePoints, SCRAMBLE, type GamePoints } from './winback';

/** Mistakes of a game that come back by themselves. */
export const PER_GAME = 2;

/** What a mistake cost: the win chance it lost (0–100), as far as the engine has looked. */
const costOf = (game: StoredGame, m: GameMistake) => (m.before && m.after ? winFor(m.before, game.userColor) - winFor(m.after, game.userColor) : 0);

/**
 * Everything in the game that could come back, in the order it's taken: what you marked yourself, then the costliest, the
 * ones played in time trouble last (with time to think you'd have seen them: there's little to learn from solving one).
 * The mistakes worth a card (gameMistakes) and the slips its points count (lib/winback), each once. `points`: the game's, when they're known.
 */
export function mistakesByCost(game: StoredGame, points: Pick<GamePoints, 'slips'> | undefined = gamePoints(game)): GameMistake[] {
  const at = new Map(gameMistakes(game).map((m) => [m.ply, m]));
  for (const s of points?.slips ?? []) {
    if (!s.counts || at.has(s.ply)) continue;
    const m = mistakeAt(game, s.ply);
    if (worthACard(game, m)) at.set(s.ply, m);
  }
  const mine = (m: GameMistake) => Number(marked(game, m.ply));
  const rushed = (m: GameMistake) => Number((clockBefore(game.clocks, m.ply) ?? SCRAMBLE) < SCRAMBLE);
  return [...at.values()].sort((x, y) => mine(y) - mine(x) || rushed(x) - rushed(y) || costOf(game, y) - costOf(game, x) || x.ply - y.ply);
}

/**
 * Takes the ones that come back, in order: `have` are the moves with a card already (they count, whatever became of
 * them, so a game whose numbers changed later doesn't get a third).
 */
export function comesBack(game: Pick<StoredGame, 'annotations'>, ply: number, have: ReadonlySet<number>): boolean {
  return !have.has(ply) && (marked(game, ply) || have.size < PER_GAME);
}

/**
 * The mistakes of a game that come back and have no card yet, in game order: those the engine's move is known for (or
 * with `ready` false, those it still has to be asked for too).
 */
export function toComeBack(game: StoredGame, points?: Pick<GamePoints, 'slips'>, had: ReadonlySet<number> = new Set(), ready = true): GameMistake[] {
  const have = new Set(had);
  const out: GameMistake[] = [];
  for (const m of mistakesByCost(game, points)) {
    if ((ready && !cardReady(m)) || !comesBack(game, m.ply, have)) continue;
    have.add(m.ply);
    out.push(m);
  }
  return out.sort((x, y) => x.ply - y.ply);
}
