import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import { sanWithGlyphs } from '../lib/annotations';
import type { ChapterGap } from '../lib/chapters';
import { formatLine, moveNumberPrefix } from '../lib/chess';
import { oneIn } from '../lib/coverage';
import { readPastedLine, type PastedLine } from '../lib/pasteLine';
import type { RepMove } from '../lib/types';
import { CHESSABLE_EXPLORER, copyText, fullFen } from './PositionTools';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The pasted line as a book writes it: moves with their numbers, each note after its move. */
function PastedPreview({ p }: { p: PastedLine }) {
  return (
    <div className="paste-preview small">
      {p.lead && <p className="paste-note">{p.lead}</p>}
      <p>
        {p.moves.map((m, i) => {
          const ply = p.start + i;
          const num = moveNumberPrefix(ply, i === 0 || !!p.moves[i - 1].note);
          return (
            <span key={i}>
              <b className="paste-move">
                {num}
                {sanWithGlyphs(m.san, m.glyphs)}
              </b>{' '}
              {m.note && <span className="paste-note">{m.note} </span>}
            </span>
          );
        })}
      </p>
    </div>
  );
}

/**
 * Building a chapter gap by gap, the way a strong player builds a repertoire: your course is the
 * skeleton, and at each position you'll meet (likeliest first) you look it up there, check it with
 * the explorers and Stockfish (the panes around it), and choose your move. Playing it on the board
 * saves it; its note box takes why. A line copied from the course with its notes can be pasted in.
 */
export function BuildSession({
  chapter,
  gap,
  onGap,
  gapsLeft,
  gapsError,
  goal,
  answered,
  answer,
  pos,
  ply,
  line,
  isNew,
  onPaste,
  onNote,
  onNext,
  onBack,
  onClose,
}: {
  /** The chapter's name (or "All White chapters"). */
  chapter: string;
  /** The gap you went to (the one you're answering). */
  gap?: ChapterGap;
  /** The board is on it. */
  onGap: boolean;
  /** Gaps left to your goal (undefined while it's worked out). */
  gapsLeft?: number;
  /** Why the gaps can't be worked out (the coverage run failed). */
  gapsError?: string;
  /** Your goal, as "1 in 500". */
  goal: string;
  /** Gaps you've answered in this session. */
  answered: number;
  /** Your move at the gap, once you've played it. */
  answer?: RepMove;
  /** The board's position, and how many moves led to it (its line). */
  pos: Position;
  ply: number;
  line: string[];
  /** A move your lines don't have yet. */
  isNew: (fromKey: string, san: string) => boolean;
  /** Add a pasted line (from the start of `line` to its first move): says what it added. */
  onPaste: (p: PastedLine) => Promise<string>;
  onNote: (m: RepMove, note: string) => Promise<void>;
  onNext: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const fen = fullFen(pos, ply);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => setCopied(null), [fen]);
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pasted = useMemo(() => (text.trim() ? readPastedLine(text, line) : undefined), [text, line]);
  const fresh = pasted?.moves.filter((m) => isNew(m.fromKey, m.san)).length ?? 0;
  const notes = pasted ? pasted.moves.filter((m) => m.note).length + (pasted.lead ? 1 : 0) : 0;
  // Your note on your move at the gap: as saved, and as you type it (saved when you leave the box).
  const [note, setNote] = useState(answer?.comment ?? '');
  useEffect(() => setNote(answer?.comment ?? ''), [answer?.id, answer?.comment]);
  const saveNote = () => {
    if (answer && note.trim() !== (answer.comment ?? '').trim()) void onNote(answer, note);
  };
  const add = async () => {
    if (!pasted?.moves.length) return;
    setBusy(true);
    try {
      setSaid(await onPaste(pasted));
      setText('');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(undefined), 4000);
    return () => clearTimeout(t);
  }, [said]);

  const where = gap && (gap.sans.length ? formatLine(gap.sans) : 'the start');
  return (
    <div className="panel build-panel">
      <div className="row">
        <h3 style={{ margin: 0 }}>Build</h3>
        <span className="muted small build-chapter">{chapter}</span>
        <span className="spacer" />
        <button className="small" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="muted small">
        {gapsLeft === undefined ? (gapsError ? `Can't find your gaps right now: ${gapsError}` : 'Finding your gaps…') : gapsLeft === 0 ? `No gaps left down to ${goal} games` : `${plural(gapsLeft, 'gap')} left to ${goal}`}
        {answered > 0 && ` · ${answered} answered`}
      </div>

      {gap && answer ? (
        <div className="build-step">
          <div>
            <b>
              You play {moveNumberPrefix(gap.sans.length, true)}
              {sanWithGlyphs(answer.san, answer.glyphs)}
            </b>{' '}
            <span className="muted small">after {where}.</span>
          </div>
          <textarea
            className="build-note"
            rows={3}
            value={note}
            placeholder="Why this move: the idea, the plan, what your course says"
            onChange={(e) => setNote(e.target.value)}
            onBlur={saveNote}
          />
          <div className="row">
            <button
              className="primary small"
              disabled={!gapsLeft}
              onClick={() => {
                saveNote();
                onNext();
              }}
            >
              Next gap →
            </button>
            {!onGap && (
              <button className="small ghost" onClick={onBack}>
                Back to it
              </button>
            )}
          </div>
        </div>
      ) : gap ? (
        <div className="build-step">
          <div>
            <b>Your move</b> after {where}. <span className="muted small">It comes up in {oneIn(gap.prob)} games{gap.inChapter !== undefined && gap.inChapter > gap.prob * 1.05 ? ` (${oneIn(gap.inChapter)} of the games reaching this opening)` : ''}.</span>
          </div>
          {onGap ? (
            <ol className="build-how small">
              <li>
                Look it up in your course:{' '}
                {/* (One tab for the course: each lookup opens in the same one, where the browser allows.) */}
                <a
                  className={`btn small ${copied ? 'primary' : ''}`}
                  href={CHESSABLE_EXPLORER}
                  target="tabiya-course"
                  title="Copies this position's FEN and opens Chessable's opening explorer: paste it into its FEN box"
                  onClick={() => void copyText(fen, null).then(setCopied)}
                >
                  {copied ? 'FEN copied: paste it' : copied === false ? 'Chessable ↗ (FEN not copied: use Copy FEN)' : 'Chessable ↗'}
                </a>
              </li>
              <li>Check it with the explorers and Stockfish, and choose: your course's move or your own.</li>
              <li>Play it on the board: it's saved (or paste the course's line below).</li>
            </ol>
          ) : (
            <div className="row">
              <button className="small" onClick={onBack}>
                Back to the gap
              </button>
              <span className="muted small">You've moved away from it.</span>
            </div>
          )}
          <div className="row">
            <button className="small ghost" onClick={onNext} disabled={!gapsLeft}>
              Skip for now
            </button>
          </div>
        </div>
      ) : gapsLeft ? (
        <div className="row">
          <button className="primary small" onClick={onNext}>
            Go to the first gap →
          </button>
        </div>
      ) : null}

      <details className="build-paste" open={!!text}>
        <summary className="small">Paste a line from your course</summary>
        <textarea
          rows={3}
          value={text}
          placeholder="Select the moves and notes in your course, copy them, and paste here: 9.Nd5 Be7 10.Bxf6…"
          onChange={(e) => setText(e.target.value)}
        />
        {pasted &&
          (pasted.moves.length ? (
            <>
              <PastedPreview p={pasted} />
              <div className="row">
                <button className="primary small" disabled={busy} onClick={() => void add()}>
                  {fresh ? `Add ${plural(fresh, 'new move')}` : 'Add'}
                  {notes ? ` and ${plural(notes, 'note')}` : ''}
                </button>
                <button className="small ghost" onClick={() => setText('')}>
                  Clear
                </button>
                <span className="muted small">
                  {pasted.start === line.length ? 'From the board’s position.' : pasted.start === 0 ? 'From the start.' : `From move ${moveNumberPrefix(pasted.start, true)}`}
                </span>
              </div>
            </>
          ) : (
            <div className="muted small">No moves found. Copy the moves with their numbers (9.Nd5, 9...Be7), from the start or from a move of the line on the board.</div>
          ))}
      </details>
      {said && <div className="small good-text">{said}</div>}
    </div>
  );
}
