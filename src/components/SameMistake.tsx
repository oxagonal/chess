/**
 * A mistake you keep making (lib/slipPattern), at a moment of a review once you've looked for the better move: "4th time
 * in a month you hung a piece: Dec 21 · Dec 14 · Dec 9", each date the moment it was, with the way back here.
 */
import { ordinal } from '../lib/slipPattern';
import { momentPath, type MomentBack } from '../lib/momentLink';
import type { StoredGame } from '../lib/types';
import { href } from '../router';
import { useAgain } from '../services/mistakes';

/** How many of the dates fit on a phone's one line, by the letters before them (measured at 390 px; `beside`: with the ✕ beside it). */
const phoneDates = (letters: number, beside: boolean) => (beside ? (letters <= 22 ? 2 : 1) : letters <= 19 ? 3 : letters <= 27 ? 2 : 1);
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** `move`: the game's move by name, where another move is on show beside it (an opened envelope). */
export function SameMistake({ game, ply, today, move }: { game: StoredGame; ply: number; today?: boolean; move?: string }) {
  const again = useAgain(game, ply);
  if (!again) return null;
  const back: MomentBack = { gameId: game.id, ply, ...(today ? { today } : {}) };
  const nth = `${move ? `${move}: ` : ''}${ordinal(again.nth)}`;
  const onPhone = phoneDates(nth.length + again.says.length, !move);
  return (
    <div className="small same-mistake">
      <b>{nth} time in a month</b>{' '}
      <span className="muted">{again.says}:</span>{' '}
      {again.links.map((x, i) => {
        const { path, query } = momentPath(x.gameId, x.ply, back);
        return (
          <span key={`${x.gameId}|${x.ply}`} className={i >= onPhone ? 'past-phone' : undefined}>
            {i > 0 && <span className="muted"> · </span>}
            <a href={href(path, query)} title={x.what}>
              {DAY.format(x.playedAt)}
            </a>
          </span>
        );
      })}
    </div>
  );
}

/** While you look for the better move, the earlier times are looked up: said at once with the answer, never before. */
export function SameMistakeAhead({ game, ply }: { game: StoredGame; ply: number }) {
  useAgain(game, ply);
  return null;
}
