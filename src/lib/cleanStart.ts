/**
 * A clean start: when more is waiting to be solved again than you'll get to, keep the KEEP that cost you most and let
 * the rest go. Nothing is deleted: a card let go is marked so (tacticCards' letGo), says it wasn't solved, isn't made
 * again by its game's review, and can be brought back for UNDO_DAYS. Pure.
 */
import { PER_GAME } from './comeBack';
import { cardCost, isDueCard, isOpen, type TacticCard } from './tacticCards';

/** What a clean start keeps. */
export const KEEP = 40;
/** Offered once more than this are due. */
export const OFFER_OVER = 60;
/** How long the ones let go can be brought back in one tap. */
export const UNDO_DAYS = 7;
const DAY = 86_400_000;

export interface CleanStart {
  keep: TacticCard[];
  letGo: TacticCard[];
}

/**
 * What it would keep of the cards still to solve, due or coming back later: your games' mistakes, the costliest
 * first and PER_GAME of a game at most, then the puzzles you missed, the latest first.
 */
export function cleanStart(cards: readonly TacticCard[], keep = KEEP): CleanStart {
  const open = cards.filter(isOpen);
  const missedAt = (c: TacticCard) => c.lastAt ?? c.createdAt;
  const inOrder = [...open].sort((x, y) => Number(y.source === 'game') - Number(x.source === 'game') || (cardCost(y) ?? 0) - (cardCost(x) ?? 0) || missedAt(y) - missedAt(x) || (x.id < y.id ? -1 : 1));
  const perGame = new Map<string, number>();
  const kept: TacticCard[] = [];
  for (const c of inOrder) {
    if (kept.length >= keep) break;
    if (c.game) {
      const n = perGame.get(c.game.id) ?? 0;
      if (n >= PER_GAME) continue;
      perGame.set(c.game.id, n + 1);
    }
    kept.push(c);
  }
  const ids = new Set(kept.map((c) => c.id));
  return { keep: kept, letGo: open.filter((c) => !ids.has(c.id)) };
}

/** Worth offering: more due than OFFER_OVER. */
export const worthACleanStart = (cards: readonly TacticCard[], now: number) => cards.filter((c) => isDueCard(c, now)).length > OFFER_OVER;

/** The ones the last clean start let go, while they can still be brought back. */
export function lastLetGo(cards: readonly TacticCard[], now: number): TacticCard[] {
  const at = Math.max(0, ...cards.map((c) => c.letGo ?? 0));
  return at > now - UNDO_DAYS * DAY ? cards.filter((c) => c.letGo === at) : [];
}
