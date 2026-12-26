import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { setMoveComment } from '../db/repertoire';
import { opposite, posFromFen } from '../lib/chess';
import { enterInNote } from '../lib/boardKeys';
import { moveContext } from '../lib/noteMoves';
import { NoteInput } from './NoteInput';
import { NoteText } from './NoteText';

/**
 * View and edit the note on a repertoire move. Reads the latest note from the database, saves when
 * you click away (or press Ctrl/⌘+Enter), and shows a small "Saved" confirmation.
 */
export function MoveNote({
  id,
  san,
  label,
  compact = false,
  autoFocus,
  prompt = false,
  inline = false,
  onGoOn,
}: {
  id: string;
  san: string;
  /** Shown after the move, e.g. "(missed)". */
  label?: string;
  compact?: boolean;
  /** Put the cursor in the box (by default: when prompting for a note that isn't written yet). */
  autoFocus?: boolean;
  /** You just got this move wrong: if it has no note yet, ask for one and put the cursor in the box. */
  prompt?: boolean;
  /** A slim box inside a line of moves (the builder), without the panel and heading. */
  inline?: boolean;
  /** What Enter does with nothing written in the box, and Ctrl/⌘+Enter once the note is saved (training: Continue). */
  onGoOn?: () => void;
}) {
  const row = useLiveQuery(async () => (await db.moves.get(id)) ?? null, [id]);
  const stored = row === undefined ? undefined : (row?.comment ?? '');
  // Moves written in the note read from after this move (or before it, for another try): links to their position.
  const ctx = useMemo(() => (row ? moveContext(row) : undefined), [row?.fromKey, row?.toKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const side = row ? (row.mine ? posFromFen(row.fromKey)?.turn : posFromFen(row.fromKey) && opposite(posFromFen(row.fromKey)!.turn)) : undefined;
  // Read with its moves as links; a click on the words to write.
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const dirty = text !== undefined && text !== stored;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Closing the box (e.g. the right-click note popover) saves what you typed, even without a blur.
  const unsaved = useRef<string | undefined>(undefined);
  unsaved.current = dirty ? text : undefined;
  useEffect(
    () => () => {
      if (unsaved.current !== undefined) void setMoveComment(id, unsaved.current);
    },
    [id],
  );

  const save = async () => {
    if (!dirty) return;
    await setMoveComment(id, text!);
    setText(undefined);
    setSaved(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 1500);
  };

  if (stored === undefined) return null;
  const keys = (e: KeyboardEvent) => {
    const go = enterInNote({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }, text ?? stored);
    if (go) {
      if (go === 'save' || e.ctrlKey || e.metaKey) void save();
      if (onGoOn) {
        e.preventDefault();
        onGoOn();
      }
    }
    e.stopPropagation(); // don't let board shortcuts (arrows, f) fire while typing
  };
  if (inline)
    return (
      <span className="movenote inline">
        <NoteInput
          ctx={ctx}
          orientation={side ?? 'white'}
          rows={1}
          value={text ?? stored}
          placeholder={`Note on ${san}`}
          aria-label={`Note on ${san}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={keys}
        />
        {saved && <span className="badge good">Saved</span>}
      </span>
    );
  const asking = prompt && !stored && text === undefined;
  return (
    <div className={`${compact ? 'movenote compact' : 'panel movenote'}${asking ? ' prompt' : ''}`} data-typing-with>
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h3 style={{ margin: 0 }}>
          Note on <span className="keep-case">{san}</span>
          {label ? ` ${label}` : ''}
        </h3>
        <span className="spacer" />
        {saved && <span className="badge good">Saved</span>}
        {dirty && <span className="muted small">unsaved</span>}
      </div>
      {asking && (
        <div className="small movenote-ask" style={{ marginTop: 6, color: 'var(--warn)' }}>
          No note yet — write down why <b className="keep-case">{san}</b> is the move (the idea, the plan, the trap), so it sticks next time.
        </div>
      )}
      {!editing && ctx && (text ?? stored).trim() ? (
        <div
          className="movenote-view note-view"
          role="textbox"
          tabIndex={0}
          title="Click the words to edit; the moves show their position"
          onClick={() => setEditing(true)}
          onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
          style={{ marginTop: 6 }}
        >
          <NoteText text={text ?? stored} ctx={ctx} orientation={side ?? 'white'} />
        </div>
      ) : (
        <NoteInput
          ctx={ctx}
          orientation={side ?? 'white'}
          rows={compact ? 2 : 3}
          value={text ?? stored}
          autoFocus={editing || (autoFocus ?? (prompt && !stored))}
          placeholder={asking ? `Why ${san}? The idea, the plan, the trap…` : `Note on ${san}`}
          // Typing in an empty box keeps it a box (its moves are marked as you type, and links once you leave it).
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            void save();
            setEditing(false);
          }}
          onKeyDown={keys}
          style={{ marginTop: 6 }}
        />
      )}
    </div>
  );
}
