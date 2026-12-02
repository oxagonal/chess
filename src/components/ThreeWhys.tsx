/**
 * The 3×3 review at one of the game's three moments: your move, how long you took over it and the
 * engine's better move in a line, then the three whys and what you'll do next time — saved as you go,
 * shown under the move in the scoresheet. Skip a moment whose better move you can't see the point of
 * yet (a wrong lesson is worse than none), or swap it for another.
 */
import { useState } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import { moveNumberPrefix, playUci } from '../lib/chess';
import { formatMoveTime } from '../lib/clocks';
import { formatEvalShort, JUDGEMENT_GLYPH, type Score } from '../lib/review';
import type { Moment, MomentThought } from '../lib/threeWhys';
import type { StoredGame } from '../lib/types';

/** Save one answer (in a transaction: two boxes left in quick succession mustn't undo each other). */
export async function saveThought(gameId: string, ply: number, patch: Partial<MomentThought>) {
  await db.transaction('rw', db.games, async () => {
    const g = await db.games.get(gameId);
    if (!g) return;
    const prev = g.thinking?.[String(ply)] ?? {};
    await db.games.update(gameId, { thinking: { ...(g.thinking ?? {}), [String(ply)]: { ...prev, ...patch } } });
  });
}

export function ThreeWhys({
  game,
  m,
  pos,
  played,
  took,
  bestEval,
  playedEval,
  next,
  onNext,
}: {
  game: StoredGame;
  m: Moment;
  /** The position before your move. */
  pos: Chess;
  played: string;
  /** How long you took over the move (seconds), if the clocks say. */
  took?: number;
  /** The evaluation with the better move, and after yours (White's view). */
  bestEval?: Score;
  playedEval?: Score;
  /** The next moment not done yet, to go to. */
  next?: { label: string; ply: number };
  onNext: (ply: number) => void;
}) {
  const t = game.thinking?.[String(m.ply)] ?? {};
  const best = m.best ? playUci(pos, m.best)?.san : undefined;
  const better = best && best !== played ? best : undefined;
  const field = (key: 'note' | 'wrong' | 'works' | 'next', placeholder: string) => <Why key={`${m.ply}-${key}`} value={t[key] ?? ''} placeholder={placeholder} onSave={(v) => void saveThought(game.id, m.ply, { [key]: v || undefined })} />;
  return (
    <div className="whys col">
      <div className="small">
        <b>
          {moveNumberPrefix(m.ply, true)}
          {played}
          {m.judgement ? JUDGEMENT_GLYPH[m.judgement] : ''}
        </b>
        {took !== undefined && <span className="muted"> · you took {formatMoveTime(took)}</span>}
        {better && (
          <>
            {' '}
            · better: <b>{better}</b>
            {bestEval && playedEval && (
              <span className="muted">
                {' '}
                ({formatEvalShort(bestEval)}, not {formatEvalShort(playedEval)})
              </span>
            )}
          </>
        )}
      </div>
      {t.skipped ? (
        <div className="muted small">
          Skipped: no lesson from this one for now.{' '}
          <button className="linklike small" onClick={() => void saveThought(game.id, m.ply, { skipped: undefined })}>
            Undo
          </button>
        </div>
      ) : (
        <>
          {field('note', `Why did I play ${played}?`)}
          {field('wrong', `Why isn't ${played} ideal?`)}
          {field('works', better ? `Why is ${better} better?` : 'Why is the better move better?')}
          {field('next', 'Next time I will…')}
        </>
      )}
      <div className="row small whys-foot">
        {!t.skipped && (
          <button className="linklike small" title="A wrong lesson is worse than none" onClick={() => void saveThought(game.id, m.ply, { skipped: true })}>
            Can't see why {better ?? 'it'}'s better? Skip it
          </button>
        )}
        <button className="linklike small" onClick={() => void saveThought(game.id, m.ply, { dropped: true, picked: undefined })}>
          Not this moment
        </button>
        <span className="spacer" />
        {next && (
          <button className="small" onClick={() => onNext(next.ply)}>
            Next: {next.label} →
          </button>
        )}
      </div>
    </div>
  );
}

/** One question: typed freely, saved when you leave the box. */
function Why({ value, placeholder, onSave }: { value: string; placeholder: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <textarea className="whys-box" rows={1} placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} />;
}
