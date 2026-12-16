/**
 * A note with its moves as links (lib/noteMoves): point at one for the position after it, click it to
 * show it on the board (where the page can), or to keep the small board open (a phone, or no board to
 * show it on). Moves in brackets (a variation) are a shade lighter, as in a book.
 */
import { Fragment, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Color } from '../lib/chess';
import { noteSegments, type NoteContext, type NoteMove } from '../lib/noteMoves';
import { MiniBoard } from './MiniBoard';

const PREVIEW = 180;

export function NoteText({ text, ctx, orientation, onShow }: { text: string; ctx: NoteContext; orientation: Color; onShow?: (m: NoteMove) => void }) {
  const segs = useMemo(() => noteSegments(text, ctx), [text, ctx]);
  const [preview, setPreview] = useState<{ m: NoteMove; x: number; y: number; pinned?: boolean }>();
  const at = (el: Element) => {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(4, r.left + r.width / 2 - PREVIEW / 2), window.innerWidth - PREVIEW - 4);
    const y = r.bottom + 6 + PREVIEW > window.innerHeight ? r.top - PREVIEW - 6 : r.bottom + 6;
    return { x, y };
  };
  const hover = (e: ReactPointerEvent<HTMLElement>, m: NoteMove) => {
    if (e.pointerType !== 'mouse' || preview?.pinned) return;
    setPreview({ m, ...at(e.currentTarget) });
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
            title={s.move.line.length > 1 ? s.move.line.join(' ') : undefined}
            onPointerEnter={(e) => hover(e, s.move!)}
            onPointerLeave={() => !preview?.pinned && setPreview(undefined)}
            onClick={(e) => {
              e.stopPropagation();
              if (onShow) {
                setPreview(undefined);
                onShow(s.move!);
                return;
              }
              const el = e.currentTarget;
              setPreview((p) => (p?.pinned && p.m === s.move ? undefined : { m: s.move!, ...at(el), pinned: true }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onShow) {
                e.stopPropagation();
                onShow(s.move!);
              }
            }}
          >
            {s.text}
          </span>
        ) : (
          <Fragment key={i}>{s.text}</Fragment>
        ),
      )}
      {preview &&
        createPortal(
          <div className={`engine-preview ${preview.pinned ? 'pinned' : ''}`} style={{ left: preview.x, top: preview.y }} onClick={() => setPreview(undefined)}>
            <MiniBoard pos={preview.m.pos} orientation={orientation} lastMove={preview.m.uci} size={PREVIEW} />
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
    <textarea
      className={className}
      rows={rows}
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      autoFocus={editing}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
      onBlur={() => {
        onBlur?.();
        setEditing(false);
      }}
    />
  );
}
