import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { San } from './PieceIcon';

/** One move on the strip. */
export interface StripMove {
  san: string;
  /** Extra classes (e.g. "out": not in the chapter yet; "later": after the position shown). */
  className?: string;
  title?: string;
}

/**
 * The line's moves as Chess.com's apps show them, a wheel you turn: scroll it and the board follows, the
 * move in the middle being the position on the board; let go and it settles with that move in the middle
 * (tap a move, or play on the board, and it turns there itself). The first item, Start, is the position
 * before the first move. `vertical` (beside a smaller board): a thin column, a move a row, White's with a
 * small number; otherwise one row under the board.
 *
 * `top` and `bottom` (e.g. the material each side is up, the board's top side first) sit at the column's
 * ends when it's vertical, and in a slim row above it when it isn't — room kept for them either way, so
 * nothing moves when a piece is taken.
 */
export function MoveStrip({
  moves,
  startPly = 0,
  current,
  onSelect,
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
  vertical?: boolean;
  top?: ReactNode;
  bottom?: ReactNode;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Room before the first item and after the last, so each of them can come to the middle.
  const [pad, setPad] = useState(0);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const measure = () => setPad(Math.max(0, Math.round((vertical ? box.clientHeight : box.clientWidth) / 2 - (vertical ? 15 : 24))));
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    measure();
    return () => ro.disconnect();
  }, [vertical]);

  // Turned by a finger or a wheel (not by the page turning it to the move played): the board follows.
  const turning = useRef(false);
  const touching = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = useRef(0);
  // The position the wheel last chose (the page's move then comes back as `current`: no need to turn there).
  const chose = useRef<number | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const select = useRef(onSelect);
  select.current = onSelect;

  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('.ms-item') ?? [])];
  const middleItem = () => {
    const box = list.current;
    if (!box) return -1;
    const mid = vertical ? box.scrollTop + box.clientHeight / 2 : box.scrollLeft + box.clientWidth / 2;
    let best = -1;
    let gap = Infinity;
    items().forEach((el, i) => {
      const c = vertical ? el.offsetTop + el.offsetHeight / 2 : el.offsetLeft + el.offsetWidth / 2;
      if (Math.abs(c - mid) < gap) {
        gap = Math.abs(c - mid);
        best = i;
      }
    });
    return best;
  };
  const toMiddle = (i: number, behavior: ScrollBehavior) => {
    const box = list.current;
    const el = items()[i];
    if (!box || !el) return;
    box.scrollTo(
      vertical
        ? { top: el.offsetTop - (box.clientHeight - el.offsetHeight) / 2, behavior }
        : { left: el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2, behavior },
    );
  };

  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const start = () => {
      turning.current = true;
    };
    const down = () => {
      touching.current = true;
    };
    const up = () => {
      touching.current = false;
    };
    const onScroll = () => {
      if (!turning.current) return;
      clearTimeout(idle.current);
      idle.current = setTimeout(() => {
        if (!touching.current) turning.current = false;
      }, 220);
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const i = middleItem();
        if (i >= 0 && i !== currentRef.current) {
          chose.current = i;
          select.current(i);
        }
      });
    };
    box.addEventListener('touchstart', down, { passive: true });
    box.addEventListener('touchmove', start, { passive: true });
    box.addEventListener('touchend', up, { passive: true });
    box.addEventListener('touchcancel', up, { passive: true });
    box.addEventListener('wheel', start, { passive: true });
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      box.removeEventListener('touchstart', down);
      box.removeEventListener('touchmove', start);
      box.removeEventListener('touchend', up);
      box.removeEventListener('touchcancel', up);
      box.removeEventListener('wheel', start);
      box.removeEventListener('scroll', onScroll);
      clearTimeout(idle.current);
      cancelAnimationFrame(frame.current);
    };
    // (middleItem reads the list as it is when it runs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vertical]);

  // A move played, a tap, a new line: the wheel turns to it (at once the first time, then smoothly) —
  // unless it's the wheel that chose it, or a finger is still turning it.
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (chose.current === current) {
      chose.current = null;
      return;
    }
    chose.current = null;
    if (turning.current) return;
    toMiddle(current, placed.current ? 'smooth' : 'instant');
    placed.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, moves.length, vertical, pad]);

  const tap = (i: number) => {
    turning.current = false;
    onSelect(i);
  };
  const out: ReactNode[] = [
    <div key="pad0" className="ms-pad" style={vertical ? { height: pad } : { width: pad }} />,
    <button key="start" type="button" className={`ms-item ms-start ${current === 0 ? 'current' : ''}`} onClick={() => tap(0)} title="The position before the first move">
      Start
    </button>,
  ];
  moves.forEach((m, i) => {
    const ply = startPly + i;
    const white = ply % 2 === 0;
    const number = white ? `${Math.floor(ply / 2) + 1}` : i === 0 ? `${Math.floor(ply / 2) + 1}…` : '';
    // (Sideways, the number sits outside the move's box, as on Chess.com; in the column it's small, in the row.)
    if (!vertical && number)
      out.push(
        <span key={`n${i}`} className="ms-num">
          {number}.
        </span>,
      );
    out.push(
      <button
        key={i}
        type="button"
        className={`ms-item ms-move ${white ? 'w' : 'b'} ${current === i + 1 ? 'current' : ''} ${m.className ?? ''}`}
        title={m.title}
        onClick={() => tap(i + 1)}
      >
        {vertical && <span className="ms-num">{number}</span>}
        <span className="ms-san">
          <San san={m.san} white={white} />
        </span>
      </button>,
    );
  });
  out.push(<div key="pad1" className="ms-pad" style={vertical ? { height: pad } : { width: pad }} />);
  const ends = top !== undefined || bottom !== undefined;
  if (vertical)
    return (
      <div className={`mstrip v ${className}`}>
        {ends && <div className="ms-end">{top}</div>}
        <div className="ms-list" ref={list}>
          {out}
        </div>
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
        <div className="ms-list" ref={list}>
          {out}
        </div>
      </div>
    </div>
  );
}

/** A slim button beside the move strip on a phone: just its icon (its name in the title). */
export function StripButton({
  icon,
  label,
  onClick,
  primary,
  disabled,
  className = '',
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button type="button" className={`strip-btn ${primary ? 'primary' : ''} ${className}`} onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      {icon}
    </button>
  );
}
