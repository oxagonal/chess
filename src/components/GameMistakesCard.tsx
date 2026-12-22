/**
 * Your games' mistakes, on the Games tab (reviewing your games is a third of your training under the
 * 1/3 rule; tactics are puzzles): how many to solve again, a way in (a block of them), and the reviewed
 * games whose mistakes aren't cards yet. With Win back on (the beta), its card on the Games tab is the way
 * in (its daily session starts with them): this one only offers to add the missing ones.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useNow } from '../hooks';
import { gameMistakes, isDueCard } from '../lib/tacticCards';
import { addGameCards, prepareDueGameCards, pruneGameCards } from '../services/tactics';
import { useSettings } from '../db/settings';
import { href } from '../router';

const DAY = 86_400_000;

export function GameMistakesCard() {
  const now = useNow(60_000);
  const settings = useSettings();
  const winBack = !!settings.winBackBeta;
  const cards = useLiveQuery(() => db.tacticCards.filter((c) => c.source === 'game' && !c.retired).toArray(), []);
  // Cards an older rule made that aren't real mistakes: gone. Then those due made ready ahead (the engine's
  // line for each), so Solve them goes straight from one position to the next.
  useEffect(() => {
    void pruneGameCards().then(() => prepareDueGameCards());
  }, []);
  // Games you've reviewed whose mistakes aren't cards yet (reviewed before this, or the computer review came later).
  const unadded = useLiveQuery(async () => {
    const reviewed = await db.games.where('playedAt').aboveOrEqual(Date.now() - 90 * DAY).filter((g) => !!g.reviewedAt).toArray();
    const have = new Set((await db.tacticCards.where('id').startsWith('g:').primaryKeys()).map((id) => String(id).slice(2, String(id).lastIndexOf(':'))));
    return reviewed.filter((g) => !have.has(g.id) && gameMistakes(g).length > 0);
  }, []);
  const [adding, setAdding] = useState<{ done: number; total: number }>();
  if (!cards || !settings.loaded) return null;
  const due = cards.filter((c) => isDueCard(c, now)).length;
  const week = cards.filter((c) => c.due > now && c.due <= now + 7 * DAY).length;
  if (!cards.length && !unadded?.length) return null;
  // (Win back on: nothing to add, nothing to show here.)
  if (winBack && !unadded?.length && !adding) return null;
  const add = async () => {
    const list = unadded ?? [];
    setAdding({ done: 0, total: list.length });
    for (const [i, g] of list.entries()) {
      await addGameCards(g).catch(() => 0);
      setAdding({ done: i + 1, total: list.length });
    }
    setAdding(undefined);
  };
  return (
    <div className="panel row game-mistakes" style={{ gap: 12, alignItems: 'center' }}>
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>Your mistakes{due ? `: ${due} to solve again` : ''}</b>
        <span className="muted small">
          From the games you review: the move you missed, or how they could have punished yours, then a better move.
          {!due && week ? ` ${week} come back this week.` : ''}
        </span>
        {!!unadded?.length && (
          <span className="small">
            {adding ? (
              <span className="muted">
                Adding the mistakes… {adding.done} of {adding.total} games
              </span>
            ) : (
              <>
                <span className="muted">
                  {unadded.length} game{unadded.length === 1 ? '' : 's'} you reviewed {unadded.length === 1 ? 'has' : 'have'} mistakes that aren't here yet.
                </span>{' '}
                <button className="linklike small" onClick={() => void add()}>
                  Add them
                </button>
              </>
            )}
          </span>
        )}
      </div>
      {due > 0 && !winBack && (
        <a className="btn primary" href={href('mistakes', { start: '1' })}>
          Solve them
        </a>
      )}
    </div>
  );
}
