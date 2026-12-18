import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { San } from './PieceIcon';

/** One move on the strip. */
export interface StripMove {
  san: string;
  /** Extra classes (e.g. "out": not in the chapter yet; "later": after the position shown). */
  className?: string;
  title?: string;
}

function Chevron({ dir }: { dir: 'up' | 'down' | 'left' | 'right' }) {
  const d = { up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6' }[dir];
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/**
 * The line's moves as Chess.com's apps show them: one strip, the move you're on boxed and kept in the
 * middle, the ends fading where there's more. `vertical` (beside a smaller board): a move a row, White's
 * numbered, Black's under it, with ⌃ ⌄ at its ends; otherwise one row under the board with ‹ ›. Scroll it
 * to see the start or the end, tap a move to go there (Start: the position before the first).
 *
 * `top` and `bottom` (e.g. the material each side is up, the board's top side first) sit at the strip's
 * ends when it's vertical, and in a slim row above it when it isn't — room kept for them either way, so
 * nothing moves when a piece is taken.
 */
export function MoveStrip({
  moves,
  startPly = 0,
  current,
  onSelect,
  onBack,
  onForward,
  canBack = current > 0,
  canForward = current < moves.length,
  vertical = false,
  top,
  bottom,
  className = '',
}: {
  moves: StripMove[];
  /** The ply of the first move (0: White's first). */
  startPly?: number;
  /** Moves played (0: the start). */
  current: number;
  onSelect: (plies: number) => void;
  onBack: () => void;
  onForward: () => void;
  canBack?: boolean;
  canForward?: boolean;
  vertical?: boolean;
  top?: ReactNode;
  bottom?: ReactNode;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  // The move you're on, in the middle of the strip (at once the first time, then smoothly).
  useLayoutEffect(() => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>('.ms-item.current');
    if (!box || !el) return;
    const to = vertical ? el.offsetTop - (box.clientHeight - el.offsetHeight) / 2 : el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
    const behavior = shown.current ? 'smooth' : 'instant';
    shown.current = true;
    box.scrollTo(vertical ? { top: to, behavior } : { left: to, behavior });
  }, [current, moves.length, vertical]);
  // Each end fades only while there's more to scroll to there.
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const mark = () => {
      const at = vertical ? box.scrollTop : box.scrollLeft;
      const max = vertical ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth;
      box.dataset.fade = `${at > 2 ? 'start' : ''} ${at < max - 2 ? 'end' : ''}`;
    };
    mark();
    box.addEventListener('scroll', mark, { passive: true });
    const ro = new ResizeObserver(mark);
    ro.observe(box);
    return () => {
      box.removeEventListener('scroll', mark);
      ro.disconnect();
    };
  }, [vertical, moves.length]);

  const items: ReactNode[] = [
    <button key="start" type="button" className={`ms-item ms-start ${current === 0 ? 'current' : ''}`} onClick={() => onSelect(0)} title="The position before the first move">
      Start
    </button>,
  ];
  moves.forEach((m, i) => {
    const ply = startPly + i;
    const white = ply % 2 === 0;
    const number = white ? `${Math.floor(ply / 2) + 1}.` : i === 0 ? `${Math.floor(ply / 2) + 1}…` : '';
    // (Sideways, the number sits outside the move's box, as on Chess.com; a row of the column is all one box.)
    if (!vertical && number)
      items.push(
        <span key={`n${i}`} className="ms-num">
          {number}
        </span>,
      );
    items.push(
      <button
        key={i}
        type="button"
        className={`ms-item ms-move ${white ? 'w' : 'b'} ${current === i + 1 ? 'current' : ''} ${m.className ?? ''}`}
        title={m.title}
        onClick={() => onSelect(i + 1)}
      >
        {vertical && <span className="ms-num">{number}</span>}
        <span className="ms-san">
          <San san={m.san} white={white} />
        </span>
      </button>,
    );
  });
  const back = (
    <button type="button" className="ms-chev" onClick={onBack} disabled={!canBack} aria-label="Back" title="Back (←)">
      <Chevron dir={vertical ? 'up' : 'left'} />
    </button>
  );
  const forward = (
    <button type="button" className="ms-chev" onClick={onForward} disabled={!canForward} aria-label="Forward" title="Forward (→)">
      <Chevron dir={vertical ? 'down' : 'right'} />
    </button>
  );
  const ends = top !== undefined || bottom !== undefined;
  if (vertical)
    return (
      <div className={`mstrip v ${className}`}>
        {ends && <div className="ms-end">{top}</div>}
        {back}
        <div className="ms-list" ref={list}>
          {items}
        </div>
        {forward}
        {ends && <div className="ms-end">{bottom}</div>}
      </div>
    );
  return (
    <div className={`mstrip h ${className}`}>
      {ends && (
        <div className="ms-ends">
          <span>{top}</span>
          <span>{bottom}</span>
        </div>
      )}
      <div className="ms-bar">
        {back}
        <div className="ms-list" ref={list}>
          {items}
        </div>
        {forward}
      </div>
    </div>
  );
}

/** A button of a phone's bottom bar, as in Chess.com's apps: an icon over its word. */
export function BarButton({
  icon,
  label,
  onClick,
  primary,
  disabled,
  title,
  className = '',
}: {
  icon: ReactNode;
  label: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button type="button" className={`bar-btn ${primary ? 'primary' : ''} ${className}`} onClick={onClick} disabled={disabled} title={title}>
      <span className="bar-ic">{icon}</span>
      <span className="bar-label">{label}</span>
    </button>
  );
}
