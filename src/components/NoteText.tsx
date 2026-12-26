/**
 * A note with its moves as links (lib/noteMoves): point at one for the position after it, click it to
 * show it on the board (where the page can), or to keep the small board open (a phone, or no board to
 * show it on). Moves in brackets (a variation) are a shade lighter, as in a book. A square ("the knight goes to h6")
 * is circled on the board while you point at it.
 */
import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Color } from '../lib/chess';
import { noteLineView, noteSegments, type NoteContext, type NoteLineView, type NoteMove } from '../lib/noteMoves';
import { NoteInput } from './NoteInput';
import { NotePreview, laterSide, previewAt } from './NotePreview';
import { SquareWords } from './SquareWords';

export function NoteText({ text, ctx, orientation, onShow }: { text: string; ctx: NoteContext; orientation: Color; onShow?: (m: NoteMove) => void }) {
  const segs = useMemo(() => noteSegments(text, ctx), [text, ctx]);
  // Pointed at: the move's position. Kept open (a tap, or a click where there's no board to show it on): its
  // whole line, stepped through with ← → (the page's own board doesn't move meanwhile), Esc closes it.
  const [preview, setPreview] = useState<{ m: NoteMove; x: number; y: number; pinned?: boolean; view?: NoteLineView }>();
  useEffect(() => {
    if (!preview?.pinned) return;
    const keys = (e: KeyboardEvent) => {
      const step = (d: number | 'start' | 'end') =>
        setPreview((p) => {
          if (!p?.view) return p;
          const at = d === 'start' ? 0 : d === 'end' ? p.view.sans.length : Math.max(0, Math.min(p.view.sans.length, p.view.at + d));
          return { ...p, view: { ...p.view, at } };
        });
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'Home') step('start');
      else if (e.key === 'End') step('end');
      else if (e.key === 'Escape') setPreview(undefined);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  }, [preview?.pinned]);
  const hover = (e: ReactPointerEvent<HTMLElement>, m: NoteMove) => {
    if (e.pointerType !== 'mouse' || preview?.pinned) return;
    setPreview({ m, ...previewAt(e.currentTarget, m) });
  };
  return (
    <span className="note-text">
      {segs.map((s, i) =>
        s.move ? (
          <span
            key={i}
            className={`note-move ${s.move.depth ? 'side' : ''} ${preview?.pinned && preview.m === s.move ? 'on' : ''}`}
            role="button"
            tabIndex={0}
            title={s.move.later ? `${laterSide(s.move)}'s ${s.move.line.join(' ')}, later: a plan, not a move from here` : s.move.line.length > 1 ? s.move.line.join(' ') : undefined}
            onPointerEnter={(e) => hover(e, s.move!)}
            onPointerLeave={() => !preview?.pinned && setPreview(undefined)}
            onClick={(e) => {
              e.stopPropagation();
              // (A plan for later isn't a move from here: its small board, never the page's.)
              if (onShow && !s.move!.later) {
                setPreview(undefined);
                onShow(s.move!);
                return;
              }
              const el = e.currentTarget;
              setPreview((p) => (p?.pinned && p.m === s.move ? undefined : { m: s.move!, ...previewAt(el, s.move!), pinned: true, view: noteLineView(s.move!) }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onShow && !s.move!.later) {
                e.stopPropagation();
                onShow(s.move!);
              }
            }}
          >
            {s.text}
          </span>
        ) : (
          <SquareWords key={i} text={s.text} />
        ),
      )}
      {preview &&
        createPortal(
          <div className={`engine-preview ${preview.pinned ? 'pinned' : ''}`} style={{ left: preview.x, top: preview.y }} onClick={() => setPreview(undefined)}>
            <NotePreview m={preview.m} view={preview.view} orientation={orientation} />
          </div>,
          document.body,
        )}
    </span>
  );
}

/**
 * A note's box: read with its moves as links, and a click on its words (not a move) to write in it.
 * Empty, it's the box itself (with its question as the placeholder).
 */
export function NoteBox({
  value,
  onChange,
  onBlur,
  placeholder,
  className,
  rows = 1,
  ctx,
  orientation,
  onShow,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  rows?: number;
  ctx: NoteContext;
  orientation: Color;
  onShow?: (m: NoteMove) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!editing && value.trim())
    return (
      <div
        className={`${className ?? ''} note-view`}
        role="textbox"
        aria-label={placeholder}
        tabIndex={0}
        title="Click the words to edit; the moves show their position"
        onClick={() => setEditing(true)}
        onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
      >
        <NoteText text={value} ctx={ctx} orientation={orientation} onShow={onShow} />
      </div>
    );
  return (
    <NoteInput
      ctx={ctx}
      orientation={orientation}
      className={className}
      rows={rows}
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      autoFocus={editing}
      // Typing in an empty box keeps it a box (its moves are marked as you type, and links once you leave it).
      onFocus={() => setEditing(true)}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
      onBlur={() => {
        onBlur?.();
        setEditing(false);
      }}
    />
  );
}
