import { useEffect, useMemo, useState } from 'react';
import type { Position } from 'chessops/chess';
import { sanWithGlyphs } from '../lib/annotations';
import type { ChapterGap } from '../lib/chapters';
import { compactLine, formatLine, moveNumberPrefix, type Color } from '../lib/chess';
import { oneIn } from '../lib/coverage';
import { linesInNote, mergeNote, readPastedLine, type PastedLine } from '../lib/pasteLine';
import type { RepMove } from '../lib/types';
import { CHESSABLE_EXPLORER, copyText, fullFen } from './PositionTools';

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
              <b className="paste-move">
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
  color,
  isNew,
  show,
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
  /** The board's position, and how many moves of its line led to it. */
  pos: Position;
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
  // The board's line when you pasted (what the paste goes on): kept while you look at a side line,
  // taken on when you play the line further (to put the notes on the moves Chessable leaves out).
  const [ref, setRef] = useState<{ line: string[]; at: number }>();
  const extends_ = !!ref && line.length > ref.line.length && ref.line.every((s, i) => line[i] === s);
  useEffect(() => {
    if (extends_) setRef({ line, at: ref!.at });
  }, [extends_, line, ref]);
  const typed = (v: string) => {
    if (!v.trim()) setRef(undefined);
    else if (!ref) setRef({ line, at: ply });
    setText(v);
  };
  const base = ref ?? { line, at: ply };
  const pasted = useMemo(() => (text.trim() ? readPastedLine(text, base.line, base.at, color) : undefined), [text, base.line, base.at, color]);
  const fresh = pasted?.moves.filter((m) => isNew(m.fromKey, m.san)).length ?? 0;
  const notes = pasted ? pasted.moves.filter((m) => m.note).length + (pasted.lead ? 1 : 0) : 0;
  const missing = pasted?.byNumber?.missing ?? 0;
  // An introduction goes on your move from where you were (the gap), else the first new move, else the last.
  const withLead = (p: PastedLine): PastedLine => {
    if (!p.lead) return p;
    const i = p.moves.findIndex((_, j) => p.start + j === base.at);
    const on = i >= 0 ? i : p.moves.findIndex((m) => isNew(m.fromKey, m.san));
    const at = on >= 0 ? on : p.moves.length - 1;
    return { ...p, lead: undefined, moves: p.moves.map((m, j) => (j === at ? { ...m, note: mergeNote(p.lead, m.note) } : m)) };
  };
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
          placeholder="Select the line and its notes in your course, copy, and paste here"
          onChange={(e) => typed(e.target.value)}
        />
        {pasted?.byNumber && (
          <div className="muted small">
            Chessable copies the notes but not the moves, so the notes go on the board's line by their move numbers. Check they're on the right moves.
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
      </details>
      {said && <div className="small good-text">{said}</div>}
    </div>
  );
}
