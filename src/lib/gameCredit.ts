/**
 * A prep move you play right in a real game counts as its review: you had to remember it, at the board, with a
 * clock. Before, games only ever counted against a move (forgotten, it's due again), so the openings you play every
 * day kept coming up for review as if you hadn't seen them since.
 *
 * Which ones count: moves in regular reviews (one you're still learning, or learning again after a miss, keeps its
 * steps), in a game played after the move was added and after its last answer. Due by then, it's graded like a right
 * answer (Good) at the time of the game; not due yet, the wait starts again from the game (gradeAhead, as in a
 * drill). Daily and correspondence games don't count: you can look moves up in those.
 */
import { gameKeys } from './prep';
import { gradeAhead, Rating, State, type SrsSettings } from './srs';
import type { ReviewCard, ReviewLogEntry, StoredGame } from './types';

/** How far into a game its moves are looked at (move 20). */
export const CREDIT_PLIES = 40;

type Played = Pick<StoredGame, 'id' | 'sans' | 'playedAt' | 'userColor' | 'timeClass'>;

/** Games you play from memory: not the ones where looking a move up is allowed. */
export const fromMemory = (g: Pick<StoredGame, 'timeClass'>) => g.timeClass !== 'daily' && g.timeClass !== 'correspondence';

/** Your moves in a game, by the id their cards would have (position and move), in order. */
export function yourMoves(game: Played): string[] {
  if (!fromMemory(game) || (game.userColor !== 'white' && game.userColor !== 'black')) return [];
  const { keys, played } = gameKeys(game, CREDIT_PLIES);
  const out: string[] = [];
  for (let i = game.userColor === 'white' ? 0 : 1; i < Math.min(played.length, CREDIT_PLIES); i += 2) out.push(`${keys[i]}|${played[i].san}`);
  return out;
}

/** Whether a move played right in this game counts as its review. */
export const counts = (card: ReviewCard, game: Pick<StoredGame, 'playedAt'>, now: number) =>
  card.state === State.Review && game.playedAt <= now && game.playedAt > card.createdAt && game.playedAt > (card.lastReview ?? 0);

/**
 * The games' moves against the cards (`srs`: how they're spaced, or each one), oldest game first: the cards that change and what goes in the review log (at the
 * game's time, so two devices that both do it write the same entry).
 */
export function creditFor(
  games: readonly { game: Played; ids: readonly string[] }[],
  cards: ReadonlyMap<string, ReviewCard>,
  srs: SrsSettings | ((card: ReviewCard) => SrsSettings),
  now = Date.now(),
): { cards: ReviewCard[]; logs: ReviewLogEntry[] } {
  const next = new Map<string, ReviewCard>();
  const logs: ReviewLogEntry[] = [];
  for (const { game, ids } of [...games].sort((a, b) => a.game.playedAt - b.game.playedAt))
    for (const id of new Set(ids)) {
      const card = next.get(id) ?? cards.get(id);
      if (!card || card.color !== game.userColor || !counts(card, game, now)) continue;
      next.set(id, gradeAhead(card, Rating.Good, typeof srs === 'function' ? srs(card) : srs, game.playedAt));
      logs.push({ cardId: id, color: card.color, rating: Rating.Good, state: card.state, reviewedAt: game.playedAt, source: 'game', gameId: game.id });
    }
  return { cards: [...next.values()], logs };
}
