/** An endgame from your game at a session's end, as a card beside the misses': its position, your move in the game and what kept it, how it went. */
import { useMemo } from 'react';
import { moveNumberPrefix, posFromFen } from '../lib/chess';
import type { EndgameProgress } from '../lib/endgame';
import { endgameHasMove, momentState } from '../lib/winback';
import { backOn } from '../lib/solveAgain';
import { href } from '../router';
import { endgameHref } from '../services/exercises';
import { MiniBoard } from './MiniBoard';
import { VideoMoment } from './VideoMoment';
import { fmtDate } from './ui';
import { EndgameMark, useEndgameSlip } from './WonMarks';

/** The moves that kept it, at most this many written out. */
const KEPT = 3;

export function EndgameCard({ e, now }: { e: EndgameProgress; now: number }) {
  const g = e.game!;
  const pos = useMemo(() => (e.fen ? posFromFen(e.fen) : undefined), [e.fen]);
  const slip = useEndgameSlip(e.id, g.id);
  if (!pos) return null;
  const hasMove = endgameHasMove(e);
  const kept = hasMove ? g.best.slice(0, KEPT) : [];
  const state = momentState(e);
  const back = e.due ? backOn(e.due, now) : 'soon';
  return (
    <div className="miss-card">
      <MiniBoard pos={pos} orientation={g.you} size={116} />
      <div className="col miss-text">
        <div>
          <b className={slip?.state === 'won' ? '' : 'warn-text'}>{hasMove ? `${moveNumberPrefix(g.ply, true)}${g.played}` : g.kind === 'resigned' ? 'You resigned here' : 'A draw agreed here'}</b> <EndgameMark e={e} />{' '}
          <span className="muted">
            vs <span className="keep-case">{g.opponent}</span> · {fmtDate(g.playedAt)}
          </span>
        </div>
        {kept.length > 0 && (
          <div>
            <span className="muted">{e.practical ? 'Best was' : e.goal === 'win' ? 'What wins' : 'What holds'}</span>{' '}
            <b>
              {moveNumberPrefix(g.ply, true)}
              {kept.join(', ')}
            </b>
            {g.best.length > KEPT && ' …'}
          </div>
        )}
        <div className="muted">
          {e.lastClean ? (state === 'won' ? 'Played out clean again' : `Played out clean, once more ${back}`) : `Not clean yet, back ${back}`}
        </div>
        <VideoMoment fen={e.fen!} ply={g.ply} />
        <div className="miss-links">
          <a href={endgameHref(e.id)}>Open the endgame</a>
          <a href={href(`games/${encodeURIComponent(g.id)}`, { ply: String(g.ply) })}>Open the game</a>
        </div>
      </div>
    </div>
  );
}
