/**
 * A note with its moves as links (lib/noteMoves): point at one and the page's board shows the position after it,
 * darkened (lib/boardPeek), or a small board does if that board can't be seen; click it to go there (where the page
 * can), or to keep it on (a tap does too), its line stepped through with ← →. Moves in brackets (a variation) are a shade lighter, as in a book. A square ("the knight goes to h6")
 * is circled on the board while you point at it.
 */
import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { boardInView, type Peek } from '../lib/boardPeek';
import type { Position } from 'chessops/chess';
import { PASS, type Color } from '../lib/chess';
import { keysTo, lineMoveContext, noteLineView, noteSegments, type NoteContext, type NoteLineView, type NoteMove } from '../lib/noteMoves';
import { NoteInput } from './NoteInput';
import { noteLineProps, type NoteLineAsk } from './NoteLineMenu';
import { NotePreview, laterWords, previewAt } from './NotePreview';
import { SquareWords } from './SquareWords';
import { useBoardPeek } from './useBoardPeek';

export function NoteText({
  text,
  ctx,
  orientation,
  onShow,
  onLine,
}: {
  text: string;
  ctx: NoteContext;
  orientation: Color;
  onShow?: (m: NoteMove) => void;
  /** Right-clicked (held, on a touch screen): the line up to that move, to add (the builder). */
  onLine?: (ask: NoteLineAsk) => void;
}) {
  // (Copied text can have a space in front of a paragraph.)
  const segs = useMemo(() => noteSegments(text.replace(/^[ \t]+/gm, ''), ctx), [text, ctx]);
  // Pointed at: the move's position, on the page's board (`board`) or a small one. Kept on (a tap, or a click where the
  // page doesn't go there itself): its whole line, stepped through with ← →, Esc goes back.
  const [preview, setPreview] = useState<{ m: NoteMove; board?: Element; x: number; y: number; pinned?: boolean; view?: NoteLineView }>();
  useBoardPeek(
    useMemo((): Peek | undefined => {
      if (!preview?.board) return undefined;
      const { m, view, board, pinned } = preview;
      const steps = pinned && view && view.sans.length > 1 && window.matchMedia('(hover: hover)').matches;
      return {
        board,
        pinned,
        pos: view ? view.positions[view.at] : m.pos,
        lastMove: view ? view.ucis[view.at - 1] : m.uci,
        caption: [m.later && laterWords(m), steps && '← → through the line'].filter(Boolean).join(' · ') || undefined,
        onClose: () => setPreview(undefined),
      };
    }, [preview]),
  );
  /** The words for where a line kept on is now: the move clicked, then the ones stepped to. */
  const isOn = (n: NoteMove) => {
    const v = preview?.pinned ? preview.view : undefined;
    return !!v && n.from === preview!.m.from && n.line.length === v.at && n.line.every((san, k) => san === v.sans[k]);
  };
  useEffect(() => {
    if (!preview?.pinned) return;
    const keys = (e: KeyboardEvent) => {
      const step = (d: number | 'start' | 'end') =>
        setPreview((p) => {
          if (!p?.view) return p;
          const { sans } = p.view;
          let at = d === 'start' ? 0 : d === 'end' ? sans.length : Math.max(0, Math.min(sans.length, p.view.at + d));
          // (In a plan the other side's pass between two moves shows nothing: on to the next one.)
          if (p.m.later && typeof d === 'number') while (at > 0 && at < sans.length && sans[at - 1] === PASS) at += d;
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
  // A click or a tap anywhere else goes back too (a scroll doesn't; the page's board takes its own tap, so that it
  // doesn't also pick up a piece).
  useEffect(() => {
    if (!preview?.pinned) return;
    const { board } = preview;
    let from: { x: number; y: number } | undefined;
    const down = (e: PointerEvent) => (from = { x: e.clientX, y: e.clientY });
    const up = (e: PointerEvent) => {
      const at = e.target as Element;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10 && !board?.contains(at) && !at.closest?.('.note-move, .note-square')) setPreview(undefined);
      from = undefined;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
    };
  }, [preview?.pinned, preview?.board]);
  const place = (el: Element, m: NoteMove) => ({ m, board: boardInView(), ...previewAt(el, m) });
  const hover = (e: ReactPointerEvent<HTMLElement>, m: NoteMove) => {
    // (Not while a piece is being dragged past.)
    if (e.pointerType !== 'mouse' || e.buttons || preview?.pinned) return;
    setPreview(place(e.currentTarget, m));
  };
  return (
    <span className="note-text">
      {segs.map((s, i) =>
        s.move ? (
          <span
            key={i}
            className={`note-move ${s.move.depth ? 'side' : ''} ${isOn(s.move) ? 'on' : ''}`}
            role="button"
            tabIndex={0}
            title={s.move.later ? `${laterWords(s.move)}, not a move from here` : s.move.line.length > 1 ? `${s.move.line.join(' ')}${onLine ? ' · right-click to add the line' : ''}` : undefined}
            {...(onLine && noteLineProps((x, y) => (setPreview(undefined), onLine({ x, y, move: s.move!, segs }))))}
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
              setPreview(isOn(s.move!) ? undefined : { ...place(el, s.move!), pinned: true, view: noteLineView(s.move!) });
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
        !preview.board &&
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
 * What's written on a saved move (its note, its plan), read with its moves as links: from the position after the move,
 * then before it. `line` is the line it's on, from the start, for the move numbers written in it.
 */
export function SavedText({ text, move, line, orientation }: { text: string; move: { fromKey: string; toKey: string }; line?: readonly { fromKey: string; toKey: string }[]; orientation: Color }) {
  const ctx = lineMoveContext(move, line && keysTo(line, move));
  return ctx ? <NoteText text={text} ctx={ctx} orientation={orientation} /> : <SquareWords text={text} />;
}

/** A note about one position (an exercise's), its moves as links. */
export function PositionText({ text, pos, orientation }: { text: string; pos: Position; orientation: Color }) {
  const ctx = useMemo((): NoteContext => ({ bases: [pos] }), [pos]);
  return <NoteText text={text} ctx={ctx} orientation={orientation} />;
}

/** A note on a game's move (`ply`: its index; -1, the game's own introduction), its moves as links. */
export function GameNoteText({ text, positions, ply, orientation }: { text: string; positions: readonly Position[]; ply: number; orientation: Color }) {
  const ctx = useMemo((): NoteContext => {
    const at = [ply + 1, ply].filter((p) => positions[p]);
    return { bases: at.map((p) => positions[p]), basePlies: at, game: positions };
  }, [positions, ply]);
  return <NoteText text={text} ctx={ctx} orientation={orientation} />;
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
