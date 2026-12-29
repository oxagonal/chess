/**
 * The small board over a move written in a note, while you point at it (NoteText) or write around it (NoteInput): where
 * the page's own board can't show it (lib/boardPeek).
 */
import { PASS, type Color } from '../lib/chess';
import type { NoteLineView, NoteMove } from '../lib/noteMoves';
import { MiniBoard } from './MiniBoard';

const PREVIEW = 180;

/** Whose plan a move for later is: the side to move where it started (the other side passed). */
const laterSide = (m: NoteMove) => (m.from.turn === 'white' ? 'White' : 'Black');
/** ("Bd2 -- Bc3", the other side passing in between, is "Bd2, then Bc3".) */
export const laterWords = (m: NoteMove) => `${laterSide(m)}'s ${m.line.join(' ').replaceAll(` ${PASS} `, ', then ')}, later (a plan)`;

/**
 * Where the small board goes for a move on the page: under it, or over it when there's no room (or a phone's keyboard)
 * below. In a box you're writing in (`box`), clear of the whole box if there's room.
 */
export function previewAt(el: Element, m: NoteMove, box?: Element | null): { x: number; y: number } {
  // (With room for a plan's caption, two lines of it.)
  const tall = PREVIEW + (m.later ? 44 : 0);
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(4, r.left + r.width / 2 - PREVIEW / 2), window.innerWidth - PREVIEW - 4);
  const seen = window.visualViewport;
  const top = seen?.offsetTop ?? 0;
  const bottom = seen ? seen.offsetTop + seen.height : window.innerHeight;
  const b = box?.getBoundingClientRect();
  const places = [...(b ? [b.bottom + 6, b.top - tall - 6] : []), r.bottom + 6, r.top - tall - 6];
  return { x, y: places.find((y) => y >= top && y + tall <= bottom) ?? r.bottom + 6 };
}

export function NotePreview({ m, view, orientation }: { m: NoteMove; /** Its whole line, to step through. */ view?: NoteLineView; orientation: Color }) {
  return (
    <>
      {view ? (
        <>
          <MiniBoard pos={view.positions[view.at]} orientation={orientation} lastMove={view.ucis[view.at - 1]} size={PREVIEW} />
          <div className="note-preview-line small" style={{ width: PREVIEW }}>
            {view.sans.map((san, k) => m.later && san === PASS ? null : (
              <span key={k} className={k === view.at - 1 ? 'on' : k >= view.at ? 'later' : ''}>
                {san}{' '}
              </span>
            ))}
            <span className="muted">· ← →</span>
          </div>
        </>
      ) : (
        <MiniBoard pos={m.pos} orientation={orientation} lastMove={m.uci} size={PREVIEW} />
      )}
      {m.later && (
        <div className="note-preview-line small muted" style={{ width: PREVIEW }}>
          {laterWords(m)}
        </div>
      )}
    </>
  );
}
