import { useEffect, useMemo, useState } from 'react';
import { sanWithGlyphs } from '../lib/annotations';
import { compactLine, moveNumberPrefix, type Color } from '../lib/chess';
import { mergeNote } from '../lib/mergeNotes';
import { linesInNote, readPastedLine, type PastedLine } from '../lib/pasteLine';
import { LEARN_TAB, usePieceLetters, WorkedOutPieces } from './PieceLetters';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * The pasted line as a book writes it: moves with their numbers, each note after its move, and the
 * side lines a note mentions (a tap shows one on the board). `before`: your line's moves before it.
 */
function PastedPreview({ p, before, show }: { p: PastedLine; before: string[]; show: (sans: string[]) => void }) {
  const main = [...before, ...p.moves.map((m) => m.san)];
  return (
    <div className="paste-preview small">
      {p.lead && <p className="paste-note">{p.lead}</p>}
      <p>
        {p.moves.map((m, i) => {
          const ply = p.start + i;
          const num = moveNumberPrefix(ply, i === 0 || !!p.moves[i - 1].note);
          const sides = linesInNote(m.note, main);
          return (
            <span key={i}>
              <b className={`paste-move ${p.unsure?.some((u) => u.ply === ply) ? 'unsure' : ''}`}>
                {num}
                {sanWithGlyphs(m.san, m.glyphs)}
              </b>{' '}
              {m.note && <span className="paste-note">{m.note} </span>}
              {sides.length > 0 && (
                <span className="paste-sides">
                  {sides.map((l) => (
                    <button key={`${l.start}:${l.sans.join(' ')}`} className="linklike" title="Show this side line on the board" onClick={() => show([...main.slice(0, l.start), ...l.sans])}>
                      {compactLine(l.sans, l.start)}
                    </button>
                  ))}{' '}
                </span>
              )}
            </span>
          );
        })}
      </p>
    </div>
  );
}

/**
 * Paste a line from your course, with its notes: the moves (with their numbers) and the notes and
 * symbols between them (readPastedLine). Chessable's Learn tab leaves out the piece letters: they're worked out,
 * and the moves that could be another piece's have a button for each. Its Explorer tab has the move numbers and notes
 * but not the moves: then the notes go on the board's line by number. A preview shows it as a book would, with the
 * side lines its notes mention to look at on the board; Add saves it.
 */
export function PastePanel({
  ply,
  line,
  color,
  isNew,
  show,
  onPaste,
  onClose,
}: {
  /** How many moves of the board's line lead to where you are. */
  ply: number;
  /** The board's line (all of it, past where you are too). */
  line: string[];
  /** Whose lines these are. */
  color: Color;
  /** A move your lines don't have yet. */
  isNew: (fromKey: string, san: string) => boolean;
  /** A line on the board (a side line a pasted note mentions). */
  show: (sans: string[]) => void;
  /** Add a pasted line (its first moves are `before`'s first `p.start`): says what it added. */
  onPaste: (p: PastedLine, before: string[]) => Promise<string>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The board's line when you pasted (what the paste goes on): kept while you look at a side line,
  // taken on when you play the line further (to put the notes on the moves Chessable leaves out).
  const [ref, setRef] = useState<{ line: string[]; at: number }>();
  const extends_ = !!ref && line.length > ref.line.length && ref.line.every((s, i) => line[i] === s);
  useEffect(() => {
    if (extends_) setRef({ line, at: ref!.at });
  }, [extends_, line, ref]);
  const letters = usePieceLetters(text);
  const typed = (v: string) => {
    letters.clear();
    if (!v.trim()) setRef(undefined);
    else if (!ref) setRef({ line, at: ply });
    setText(v);
  };
  const base = ref ?? { line, at: ply };
  const { fixed, book } = letters;
  const pasted = useMemo(
    () => (text.trim() ? readPastedLine(text, base.line, base.at, color, { yours: (fromKey, san) => !isNew(fromKey, san), book: book && ((k) => book.has(k)), fixed }) : undefined),
    // (Your lines as they were when you pasted: adding it doesn't read it again.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text, base.line, base.at, color, book, fixed],
  );
  const fresh = pasted?.moves.filter((m) => isNew(m.fromKey, m.san)).length ?? 0;
  const notes = pasted ? pasted.moves.filter((m) => m.note).length + (pasted.lead ? 1 : 0) : 0;
  const missing = pasted?.byNumber?.missing ?? 0;
  // An introduction goes on your move from where you were, else the first new move, else the last.
  const withLead = (p: PastedLine): PastedLine => {
    if (!p.lead) return p;
    const i = p.moves.findIndex((_, j) => p.start + j === base.at);
    const on = i >= 0 ? i : p.moves.findIndex((m) => isNew(m.fromKey, m.san));
    const at = on >= 0 ? on : p.moves.length - 1;
    return { ...p, lead: undefined, moves: p.moves.map((m, j) => (j === at ? { ...m, note: mergeNote(p.lead, m.note) } : m)) };
  };
  const add = async () => {
    if (!pasted?.moves.length) return;
    setBusy(true);
    try {
      setSaid(await onPaste(withLead(pasted), base.line));
      // (Notes still to go on stay, for when you've played their moves.)
      if (!missing) typed('');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(undefined), 4000);
    return () => clearTimeout(t);
  }, [said]);

  return (
    <div className="panel paste-panel">
      <div className="row">
        <h3 style={{ margin: 0 }}>Paste from your course</h3>
        <span className="spacer" />
        <button className="small" onClick={onClose}>
          Done
        </button>
      </div>
        <textarea
          rows={3}
          autoFocus
          value={text}
          placeholder="Select the line and its notes in your course, copy, and paste here"
          onChange={(e) => typed(e.target.value)}
        />
        {pasted?.byNumber && (
          <div className="muted small">
            This copy has the notes but not the moves, so they go on the board's line by their move numbers. Check they're on the right moves. {LEARN_TAB}
            {missing > 0 && (
              <>
                {' '}
                <b className="warn-text">
                  {plural(missing, 'note')} {missing === 1 ? 'is' : 'are'} for moves past the board's line (your course's goes to move {Math.floor((pasted.byNumber.length - 1) / 2) + 1}).
                </b>{' '}
                Play the rest of the line on the board and they go on too.
              </>
            )}
          </div>
        )}
        {pasted &&
          (pasted.moves.length ? (
            <>
              <WorkedOutPieces p={pasted} letters={letters} />
              <PastedPreview p={pasted} before={base.line.slice(0, pasted.start)} show={show} />
              <div className="row">
                <button className="primary small" disabled={busy || (!notes && !fresh)} onClick={() => void add()}>
                  {fresh ? `Add ${plural(fresh, 'new move')}${notes ? ` and ${plural(notes, 'note')}` : ''}` : notes ? `Add ${plural(notes, 'note')}` : 'Nothing new'}
                </button>
                <button className="small ghost" onClick={() => typed('')}>
                  Clear
                </button>
                <span className="muted small">
                  {pasted.byNumber ? '' : pasted.start === base.at ? 'From the board’s position.' : pasted.start === 0 ? 'From the start.' : `From move ${moveNumberPrefix(pasted.start, true)}`}
                </span>
              </div>
            </>
          ) : pasted.byNumber ? (
            <div className="muted small">Play the course's line on the board first: the notes go on its moves.</div>
          ) : (
            <div className="muted small">No moves found. Copy the moves with their numbers (9.Nd5, 9...Be7), from the start or from a move of the line on the board.</div>
          ))}
      {said && <div className="small good-text">{said}</div>}
    </div>
  );
}
