/**
 * The box a note is written in, its moves marked as you type: the same moves that are links once you leave it
 * (lib/noteMoves). Point at one for the position after it on the page's board, or at a square to circle it there. On a touch
 * screen a tap on a move shows it too, without opening the box or its keyboard; a tap anywhere else in it is to write. An ordinary text box, so the keyboard, undo
 * and the cursor are the browser's; the marks are on a copy of the text behind it, set in the same type and
 * wrapped at the same width. The box grows with what's in it.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { boardInView, type Peek } from '../lib/boardPeek';
import type { Color } from '../lib/chess';
import { typedSegments, type NoteContext, type NoteMove } from '../lib/noteMoves';
import { TAP_MS, pointSquare, squareParts } from '../lib/pointedSquare';
import type { NoteLineAsk } from './NoteLineMenu';
import { NotePreview, laterWords, previewAt } from './NotePreview';
import { useBoardPeek } from './useBoardPeek';

/** What decides where the words wrap, and how the box looks behind them. */
const SAME = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantNumeric', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textAlign', 'textTransform',
  'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
] as const; // prettier-ignore
/** iPhones and iPads set a text box's words 3px further in than its padding says. */
const INSET = typeof CSS !== 'undefined' && CSS.supports?.('-webkit-touch-callout', 'none') ? 3 : 0;

/**
 * The box is as tall as its words, so it scrolls only where the page limits its height. (A scrollbar shown for a moment as a
 * line filled up made the copy wrap a line further, so the box grew and the scrollbar went, and back again on every
 * frame: the last line was seen twice.)
 */
function scrollIfLimited(box: HTMLTextAreaElement, copy: HTMLElement, words: HTMLElement) {
  const cs = getComputedStyle(copy);
  const over = words.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) > copy.clientHeight + 1;
  const to = over ? 'auto' : 'hidden';
  if (box.style.overflowY !== to) box.style.overflowY = to;
}

function matchCopy(box: HTMLTextAreaElement, copy: HTMLElement) {
  const cs = getComputedStyle(box);
  for (const p of SAME) if (copy.style[p] !== cs[p]) copy.style[p] = cs[p];
  // (A scrollbar inside the box takes some of its width.)
  const bar = box.offsetWidth - box.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
  copy.style.paddingLeft = `${parseFloat(cs.paddingLeft) + INSET}px`;
  copy.style.paddingRight = `${parseFloat(cs.paddingRight) + INSET + Math.max(0, bar)}px`;
}
/**
 * The marks scroll with the words: moved, not scrolled, since the copy can't always scroll as far as the box (at the
 * end of a long answer the marks stayed below their words).
 */
const follow = (box: HTMLTextAreaElement, words: HTMLElement) => {
  words.style.transform = box.scrollTop ? `translateY(${-box.scrollTop}px)` : '';
};

/** A finger's room around a marked move, and what still counts as a tap. */
const NEAR = { x: 6, y: 11 };
const TAP = { moved: 10, ms: 500 };

export function NoteInput({
  value,
  ctx,
  orientation,
  boxRef,
  onLine,
  style,
  ...box
}: {
  value: string;
  /** Where its moves are read from; without one, a plain box. */
  ctx?: NoteContext;
  orientation: Color;
  boxRef?: Ref<HTMLTextAreaElement>;
  /** A move right-clicked with the mouse (nothing selected): the line up to it, to add. */
  onLine?: (ask: NoteLineAsk) => void;
} & Omit<ComponentProps<'textarea'>, 'value' | 'ref'>) {
  // (What's been read stays known between keystrokes, so a long note doesn't slow the typing.)
  const reading = useMemo((): NoteContext | undefined => ctx && { ...ctx, memo: new WeakMap() }, [ctx]);
  const segs = useMemo(() => (reading && value ? typedSegments(value, reading) : [{ text: value }]), [value, reading]);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const copy = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const match = () => {
    if (!area.current || !copy.current || !words.current) return;
    scrollIfLimited(area.current, copy.current, words.current);
    matchCopy(area.current, copy.current);
    follow(area.current, words.current);
  };
  const [preview, setPreview] = useState<{ i: number; m: NoteMove; board?: Element; x: number; y: number; pinned?: boolean }>();
  useBoardPeek(
    useMemo(
      (): Peek | undefined => preview?.board && { board: preview.board, pos: preview.m.pos, lastMove: preview.m.uci, caption: preview.m.later ? laterWords(preview.m) : undefined, pinned: preview.pinned, onClose: () => setPreview(undefined) },
      [preview],
    ),
  );

  useLayoutEffect(match, [segs]);
  useEffect(() => {
    const a = area.current;
    if (!a || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(match);
    ro.observe(a);
    return () => ro.disconnect();
  }, []);
  const pointing = useRef(false);
  const touched = useRef(false);
  const point = (square: string | undefined, ms?: number) => {
    if (!square && !pointing.current) return;
    pointing.current = !!square;
    pointSquare(square, ms);
  };
  // Typing takes the small board away (the move may not be there any more), and a square's circle.
  useEffect(() => {
    setPreview(undefined);
    point(undefined);
  }, [value]);
  useEffect(() => () => point(undefined), []);

  /** The move or square at this point of the screen: the marks are behind the box. */
  const markAt = (x: number, y: number) =>
    document.elementsFromPoint(x, y).find((e) => e instanceof HTMLElement && (e.dataset.move ?? e.dataset.square) !== undefined && copy.current?.contains(e)) as HTMLElement | undefined;
  /** The marked move under a finger, or the nearest one with it in its room. */
  const moveUnder = (x: number, y: number) => {
    let best: { el: HTMLElement; off: number } | undefined;
    for (const el of copy.current?.querySelectorAll<HTMLElement>('[data-move]') ?? [])
      for (const r of el.getClientRects()) {
        const dx = Math.max(r.left - x, 0, x - r.right);
        const dy = Math.max(r.top - y, 0, y - r.bottom);
        if (dx <= NEAR.x && dy <= NEAR.y && dx + dy < (best?.off ?? Infinity)) best = { el, off: dx + dy };
      }
    return best?.el;
  };
  const finger = useRef<{ x: number; y: number; at: number } | undefined>(undefined);
  // A tap anywhere else takes a tapped move's position away (the page's board takes its own tap).
  useEffect(() => {
    if (!preview?.pinned) return;
    const { board } = preview;
    const away = (e: PointerEvent) => {
      const at = e.target as Element;
      if (at !== area.current && !board?.contains(at)) setPreview(undefined);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [preview?.pinned, preview?.board]);
  const show = (x: number, y: number, tap?: boolean) => {
    const el = markAt(x, y);
    point(el?.dataset.square, tap ? TAP_MS : undefined);
    const i = el?.dataset.move !== undefined ? Number(el.dataset.move) : -1;
    const m = segs[i]?.move;
    if (!el || !m) return setPreview(undefined);
    setPreview((p) => (p?.i === i && p.m === m ? p : { i, m, board: boardInView(), ...previewAt(el, m, area.current) }));
  };

  return (
    // (The style is the pair's: a margin on the box alone would move its words off their marks.)
    <div className="note-input" style={style}>
      <div className="note-copy" ref={copy} aria-hidden>
        <div ref={words}>
        {segs.map((s, i) =>
          s.move ? (
            <span key={i} data-move={i} className={preview?.i === i ? 'on' : undefined}>
              {s.text}
            </span>
          ) : (
            <Fragment key={i}>
              {squareParts(s.text).map((p, k) =>
                p.square ? (
                  <span key={k} data-square={p.square}>
                    {p.text}
                  </span>
                ) : (
                  p.text
                ),
              )}
            </Fragment>
          ),
        )}
        {/* (a last empty line has its height too) */}
        {'\u200b'}
        </div>
      </div>
      <textarea
        {...box}
        value={value}
        ref={(el) => {
          area.current = el;
          if (typeof boxRef === 'function') boxRef(el);
          else if (boxRef) boxRef.current = el;
        }}
        onScroll={(e) => {
          if (words.current) follow(e.currentTarget, words.current);
          setPreview(undefined);
          point(undefined);
        }}
        onPointerDown={(e) => (touched.current = e.pointerType !== 'mouse')}
        // A tap on a move in a box you aren't writing in: its position, and no keyboard (stopping the tap here keeps the
        // cursor out). The same move again takes it away.
        onTouchStart={(e) => {
          const t = e.touches.length === 1 && document.activeElement !== e.currentTarget ? e.touches[0] : undefined;
          finger.current = t && { x: t.clientX, y: t.clientY, at: performance.now() };
          box.onTouchStart?.(e);
        }}
        onTouchEnd={(e) => {
          box.onTouchEnd?.(e);
          const from = finger.current;
          const t = e.changedTouches[0];
          finger.current = undefined;
          if (!from || !e.cancelable || Math.hypot(t.clientX - from.x, t.clientY - from.y) > TAP.moved || performance.now() - from.at > TAP.ms) return;
          const el = moveUnder(from.x, from.y);
          const i = Number(el?.dataset.move ?? -1);
          const m = segs[i]?.move;
          if (!el || !m) return;
          e.preventDefault();
          setPreview(preview?.i === i && preview.m === m ? undefined : { i, m, pinned: true, board: boardInView(), ...previewAt(el, m, area.current) });
        }}
        onPointerMove={(e) => e.pointerType === 'mouse' && !e.buttons && show(e.clientX, e.clientY)}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse') return;
          setPreview(undefined);
          point(undefined);
        }}
        // (With words selected, or on a touch screen, the browser's own menu: copy, paste.)
        onContextMenu={(e) => {
          const a = e.currentTarget;
          const move = onLine && !touched.current && a.selectionStart === a.selectionEnd ? segs[Number(markAt(e.clientX, e.clientY)?.dataset.move ?? -1)]?.move : undefined;
          if (!move) return;
          e.preventDefault();
          setPreview(undefined);
          onLine!({ x: e.clientX, y: e.clientY, move, segs });
        }}
        // (A finger has no pointing: a tap on a move or a square, which puts the cursor there too.)
        onClick={(e) => {
          show(e.clientX, e.clientY, touched.current);
          box.onClick?.(e);
        }}
        onBlur={(e) => {
          setPreview(undefined);
          box.onBlur?.(e);
        }}
      />
      {preview &&
        !preview.board &&
        createPortal(
          <div className={`engine-preview ${preview.pinned ? 'pinned' : ''}`} onClick={() => setPreview(undefined)} style={{ left: preview.x, top: preview.y }}>
            <NotePreview m={preview.m} orientation={orientation} />
          </div>,
          document.body,
        )}
    </div>
  );
}
