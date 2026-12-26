/**
 * Your game move's mark where you work on it: ?? or ? until it's won back, then turned over to a green ! in front of
 * you (components/SlipMark). A mistake's card is won back by solving it twice in a row on different days, an endgame
 * from your game by playing it out clean twice in a row.
 */
import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { EndgameProgress } from '../lib/endgame';
import { cardJudgement, type TacticCard } from '../lib/tacticCards';
import { endgameJudgement, momentState } from '../lib/winback';
import { SlipMark } from './SlipMark';

/** Marks already turned over (what, and when it was won), so coming back doesn't turn them again. */
const turned = new Set<string>();

/** Whether to turn the mark over now: the first time it's shown as won back. */
function useTurn(id: string, first: boolean): boolean {
  const flip = useRef(false);
  if (first && !turned.has(id)) flip.current = true;
  useEffect(() => {
    if (first) turned.add(id);
  }, [first, id]);
  return flip.current;
}

/** A card's mark, once you've answered it (`card`: as it was before). */
export function CardMark({ card }: { card: TacticCard }) {
  const now = useLiveQuery(() => db.tacticCards.get(card.id), [card.id]);
  const won = momentState(now) === 'won';
  const flip = useTurn(`${card.id}|${now?.lastAt}`, won && momentState(card) !== 'won');
  return <SlipMark judgement={cardJudgement(card)} won={won} flip={flip} />;
}

/** An endgame as it stands now, and what your move in the game was: won back by its card too, if the move has one that is. */
export function useEndgameSlip(id: string, gameId: string | undefined) {
  return useLiveQuery(async () => {
    const [now, game] = await Promise.all([db.endgames.get(id), gameId ? db.games.get(gameId) : undefined]);
    if (!now?.game) return undefined;
    const card = await db.tacticCards.get(`g:${now.game.id}:${now.game.ply}`);
    return { now, judgement: endgameJudgement(now, game), state: momentState(card) === 'won' ? ('won' as const) : momentState(now) };
  }, [id, gameId]);
}

/** Won back this long ago or less: just now. */
const JUST_NOW = 15_000;

/** The mark of an endgame from your game: turned over as the clean finish that wins it back goes in. */
export function EndgameMark({ e }: { e: Pick<EndgameProgress, 'id' | 'game'> }) {
  const slip = useEndgameSlip(e.id, e.game?.id);
  const at = slip?.now.lastAt ?? 0;
  const flip = useTurn(`${e.id}|${at}`, slip?.state === 'won' && slip.now.streak === 2 && Date.now() - at < JUST_NOW);
  return slip ? <SlipMark judgement={slip.judgement} won={slip.state === 'won'} flip={flip} /> : null;
}

/** After the first clean finish: what the second does. */
export function EndgameOnce({ e }: { e: Pick<EndgameProgress, 'id' | 'game'> }) {
  const slip = useEndgameSlip(e.id, e.game?.id);
  if (slip?.state !== 'once' || !slip.now.lastClean) return null;
  return (
    <div className="muted small">
      Play it out clean once more on another day, and <SlipMark judgement={slip.judgement} title="" /> turns into <SlipMark won title="" />
    </div>
  );
}
