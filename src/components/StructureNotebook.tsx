/**
 * Positional's notebook: your plan for a structure in your own words (on its card), and the plans due
 * for recall (at the top of the page): the structure's pawns, try to say the plan, then see what you
 * wrote and say whether you had it.
 */
import { useState } from 'react';
import { gradeNote, saveNote, useDueNotes, useStructureNote } from '../db/structureNotes';
import { useNow } from '../hooks';
import { posFromFen, type Color } from '../lib/chess';
import { describeStructure } from '../lib/structureKey';
import { pawnsOnly, structureOf, STRUCTURES } from '../lib/structures';
import { MiniBoard } from './MiniBoard';

const DAY = 86_400_000;

export function NoteEditor({ color, structure, fenKey }: { color: Color; structure: string; fenKey: string }) {
  const note = useStructureNote(color, structure);
  const [saved, setSaved] = useState(false);
  if (note === undefined) return null;
  const nextIn = note ? Math.max(0, Math.round((note.due - Date.now()) / DAY)) : undefined;
  return (
    <div className="col sn-editor" style={{ gap: 4 }}>
      <textarea
        key={note?.plan ?? ''}
        defaultValue={note?.plan ?? ''}
        rows={note ? Math.min(8, Math.max(3, note.plan.split('\n').length + 1)) : 3}
        placeholder="In your own words: what you aim for here, your pawn breaks, where your pieces go, what to stop…"
        onBlur={(e) => {
          if (e.target.value.trim() === (note?.plan ?? '')) return;
          void saveNote(color, structure, e.target.value, fenKey).then(() => setSaved(true));
        }}
      />
      <div className="muted small">
        {note
          ? `${saved ? 'Saved. ' : ''}You'll be asked to recall it ${nextIn === 0 ? 'today' : nextIn === 1 ? 'tomorrow' : `in ${nextIn} days`}, then less and less often (Study's badge counts it when it's due).`
          : 'Written down, it comes back to recall: tomorrow, then less and less often. Saved when you click away.'}
      </div>
    </div>
  );
}

/** The plans due for recall, one at a time. */
export function RecallNotes({ onOpen }: { /** Open that structure's card (Positional): to practice in it. */ onOpen?: (color: Color, key: string) => void } = {}) {
  const now = useNow(60_000);
  const due = useDueNotes(now);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  if (!due?.length) return done ? <div className="panel muted small">Plans recalled: {done}. None left for today.</div> : null;
  const note = due[0];
  const pos = note.fenKey ? posFromFen(note.fenKey) : undefined;
  const named = pos && structureOf(pos);
  const name = named ? STRUCTURES[named.id].name : describeStructure(note.key);
  const grade = async (remembered: boolean) => {
    await gradeNote(note.id, remembered);
    setShown(false);
    setDone((d) => d + 1);
  };
  return (
    <div className="panel col sn-recall" style={{ gap: 10 }}>
      <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
        <h3 style={{ margin: 0 }}>Recall your plans</h3>
        <span className="muted small">
          {due.length} due{done ? ` · ${done} done` : ''}
        </span>
      </div>
      <div className="row sn-recall-body" style={{ gap: 14, alignItems: 'flex-start' }}>
        {pos && (
          <span className="struct-board">
            <MiniBoard pos={pawnsOnly(pos)} orientation={note.color} size={120} />
          </span>
        )}
        <div className="col" style={{ gap: 6, flex: 1, minWidth: 0 }}>
          <b>{name}</b>
          {named && <span className="muted small">{describeStructure(note.key)}</span>}
          <span className="small">As {note.color === 'white' ? 'White' : 'Black'}: what's your plan here? Say it, then check.</span>
          {shown ? (
            <>
              <div className="sn-plan">{note.plan}</div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="primary" onClick={() => void grade(true)}>
                  I had it
                </button>
                <button onClick={() => void grade(false)}>I'd forgotten</button>
                {onOpen && (
                  <button className="link-btn small" onClick={() => onOpen(note.color, note.key)}>
                    Practice in it
                  </button>
                )}
              </div>
            </>
          ) : (
            <button className="primary" style={{ alignSelf: 'flex-start' }} onClick={() => setShown(true)}>
              Show my plan
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
