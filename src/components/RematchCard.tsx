/** At the end of a lost game's review: play on from where it slipped, against Maia at their rating (lib/rematch). */
import { useMemo } from 'react';
import { rematchOf, rematchTitle } from '../lib/rematch';
import type { StoredGame } from '../lib/types';
import { href } from '../router';
import { ButtonLink } from './ui';

export function RematchCard({ game }: { game: StoredGame }) {
  const r = useMemo(() => rematchOf(game), [game]);
  if (!r || !game.reviewedAt) return null;
  const won = game.rematch;
  return (
    <div className="rematch-card">
      <div className="col">
        <b>{won ? 'Rematch won' : 'Rematch'}</b>
        <span className="muted small">
          {won ? `${rematchTitle(won)}.` : `You were ${r.stood} until move ${Math.floor(r.ply / 2) + 1}. Play on from there, against a computer at their rating.`}
        </span>
      </div>
      <ButtonLink small href={href('playout', { game: game.id, ply: String(r.ply), rematch: '1' })}>
        {won ? 'Again' : 'Play it'}
      </ButtonLink>
    </div>
  );
}
