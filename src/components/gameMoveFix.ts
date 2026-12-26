/** Your game mistakes by name ("16.Bc4 vs quiet.knight"), and one that keeps getting past you as the thing to fix. */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { moveNumberPrefix } from '../lib/chess';
import { puzzleStart } from '../lib/puzzle';
import type { TacticCard } from '../lib/tacticCards';
import { href } from '../router';
import type { EndFix } from './SessionEnd';

const yourPly = (c: TacticCard) => (c.game?.kind === 'punish' ? c.puzzle.puzzle.initialPly : c.puzzle.puzzle.initialPly + 1);
export const moveName = (c: TacticCard) => `${moveNumberPrefix(yourPly(c), true)}${c.game!.played} vs ${c.game!.opponent}`;

export async function gameMoveNames(ids: string[]): Promise<(id: string) => string | undefined> {
  const names = new Map((await db.tacticCards.bulkGet(ids)).flatMap((c) => (c?.game ? [[c.id, moveName(c)]] : [])) as [string, string][]);
  return (id) => names.get(id);
}

/** undefined while it's looked up; null when there's none, or its card is gone. */
export function useGameMoveFix(repeat: { puzzleId: string; times: number } | undefined): EndFix | null | undefined {
  const id = repeat?.puzzleId;
  const found = useLiveQuery(async () => (id ? { id, card: await db.tacticCards.get(id) } : undefined), [id]);
  if (!repeat) return null;
  if (found?.id !== id) return undefined;
  const card = found?.card;
  const start = card ? puzzleStart(card.puzzle) : undefined;
  if (!card?.game || !start) return null;
  return {
    what: moveName(card),
    why: repeat.times === 2 ? 'Missed twice in a row' : `Missed ${repeat.times} times in a row`,
    board: { pos: start.pos, orientation: card.game.you ?? start.color, lastMove: start.lastMove },
    button: { label: 'Open the game', href: href(`games/${encodeURIComponent(card.game.id)}`, { ply: String(yourPly(card)) }) },
  };
}
