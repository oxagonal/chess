import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { foldsRead } from '../db/folds';
import { useRepertoires } from '../hooks';
import { posFromFen } from '../lib/chess';
import { foldHref } from '../lib/folds';
import { colorName } from '../db/scopes';
import { MiniBoard } from './MiniBoard';

/** How many show before Show all: a row of them (a phone's row has three: the fourth waits too, see .fold-row). */
const SHOWN = 4;

/**
 * The positions you folded the board's corner on (the builder, a game review), the newest first: one tap opens each
 * where it was, and unfolding its corner there takes it off the list. (A deleted game's aren't listed.)
 */
export function ComeBackTo() {
  const all = foldsRead.use();
  const reps = useRepertoires();
  const [open, setOpen] = useState(false);
  const inGames = (all ?? []).flatMap((f) => (f.game ? [f.game.id] : []));
  const games = useLiveQuery(async () => new Set(await db.games.where('id').anyOf(inGames).primaryKeys()), [inGames.join()]);
  if (!all?.length || !reps || !games) return null;
  const chapters = new Map(reps.map((r) => [r.id, r.name]));
  const folds = all.filter((f) => !f.game || games.has(f.game.id));
  if (!folds.length) return null;
  return (
    <div className="panel col come-back">
      <div className="row">
        <h2 className="yo-title">Come back to</h2>
        {folds.length > SHOWN - 1 && (
          <button className={`small ghost ${folds.length > SHOWN ? '' : 'phone-only'}`} onClick={() => setOpen(!open)}>
            {open ? 'Show fewer' : `Show all ${folds.length}`}
          </button>
        )}
      </div>
      <div className={`fold-row ${open ? 'open' : ''}`}>
        {folds.slice(0, open ? undefined : SHOWN).map((f) => {
          const pos = posFromFen(f.fen);
          const where = f.game ? (f.game.opening ?? 'Your game') : (chapters.get(f.lines!.chapterId ?? '') ?? `Your ${colorName(f.lines!.color)} lines`);
          return (
            <a key={f.id} className="fold-card" href={foldHref(f, chapters)} title={`${f.game ? 'Your game' : 'Your lines'}, after ${f.after}: ${where}`}>
              <span className="fold-board">
                {pos && <MiniBoard pos={pos} orientation={f.orientation} lastMove={f.lastMove} size="fill" />}
                <i className="fold-mark" />
              </span>
              <b className="small">after {f.after}</b>
              <span className="muted small">{where}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}
