/**
 * A mistake you keep making (lib/slipPattern), at a moment of a review once you've looked for the better move: "You've
 * hung a piece before: Dec 21 · Dec 14 · Dec 9", each date the moment it was, with the way back here, and that your next
 * puzzles will include a few of its kind. Made earlier in the same game, that's what it says: "You missed a mate earlier this game
 * too: 19...Qb6", the move going there. Never how many times.
 */
import { moveNumberPrefix } from '../lib/chess';
import { momentPath, type MomentBack } from '../lib/momentLink';
import type { StoredGame } from '../lib/types';
import { href } from '../router';
import { fewOf } from '../lib/slipPattern';
import { useAgain, useWish } from '../services/mistakes';

/** How many of the dates a phone shows: the whole of it stays on two lines there. */
const PHONE_DATES = 2;
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** `move`: the game's move by name, where another move is on show beside it (an opened envelope). `onGo`: to a move of this game. */
export function SameMistake({ game, ply, today, move, onGo }: { game: StoredGame; ply: number; today?: boolean; move?: string; onGo: (ply: number) => void }) {
  const again = useAgain(game, ply);
  const wished = useWish(game, ply, again);
  if (!again) return null;
  const back: MomentBack = { gameId: game.id, ply, ...(today ? { today } : {}) };
  const says = (
    <>
      {move && <b>{move}: </b>}
      {move ? again.says.replace(/^Y/, 'y') : again.says}:{' '}
    </>
  );
  const coming = wished && <span className="muted">. Your next block of puzzles will include {fewOf(again.pattern)}.</span>;
  if (again.over === 'game')
    return (
      <div className="small same-mistake">
        {says}
        {again.links.map((x, i) => (
          <span key={x.ply} className={i > 0 ? 'past-phone' : undefined}>
            {i > 0 && <span className="muted"> · </span>}
            <button className="linklike" onClick={() => onGo(x.ply)}>
              {moveNumberPrefix(x.ply, true)}
              {game.sans[x.ply]}
            </button>
          </span>
        ))}
        {coming}
      </div>
    );
  return (
    <div className="small same-mistake">
      {says}
      {again.links.map((x, i) => {
        const { path, query } = momentPath(x.gameId, x.ply, back);
        return (
          <span key={`${x.gameId}|${x.ply}`} className={i >= PHONE_DATES ? 'past-phone' : undefined}>
            {i > 0 && <span className="muted"> · </span>}
            <a href={href(path, query)} title={x.what}>
              {DAY.format(x.playedAt)}
            </a>
          </span>
        );
      })}
      {coming}
    </div>
  );
}

/** While you look for the better move, the earlier times are looked up: said at once with the answer, never before. */
export function SameMistakeAhead({ game, ply }: { game: StoredGame; ply: number }) {
  useAgain(game, ply);
  return null;
}
