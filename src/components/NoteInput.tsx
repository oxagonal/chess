/**
 * The box a note is written in, its moves marked as you type: the same moves that are links once you leave it
 * (lib/noteMoves). Point at one for the position after it on the page's board (or tap it, for a small board), or at a square to circle it there. An ordinary text box, so the keyboard, undo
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
    matchCopy(area.current, copy.current);
    follow(area.current, words.current);
  };
  const [preview, setPreview] = useState<{ i: number; m: NoteMove; board?: Element; x: number; y: number }>();
  useBoardPeek(
    useMemo(
      (): Peek | undefined => preview?.board && { board: preview.board, pos: preview.m.pos, lastMove: preview.m.uci, caption: preview.m.later ? laterWords(preview.m) : undefined, onClose: () => setPreview(undefined) },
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
  const show = (x: number, y: number, tap?: boolean) => {
    const el = markAt(x, y);
    point(el?.dataset.square, tap ? TAP_MS : undefined);
    const i = el?.dataset.move !== undefined ? Number(el.dataset.move) : -1;
    const m = segs[i]?.move;
    if (!el || !m) return setPreview(undefined);
    // (Tapped, the small board: the keyboard is about to cover or move the page's.)
    setPreview((p) => (p?.i === i && p.m === m ? p : { i, m, board: tap ? undefined : boardInView(), ...previewAt(el, m, area.current) }));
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
          <div className="engine-preview" style={{ left: preview.x, top: preview.y }}>
            <NotePreview m={preview.m} orientation={orientation} />
          </div>,
          document.body,
        )}
    </div>
  );
}
