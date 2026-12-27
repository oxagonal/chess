import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { San } from './PieceIcon';
import { HoldButton } from './HoldButton';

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
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** The upright wheel's width beside a phone's board (px): a move's figurine and squares, its number small. */
export const WHEEL_WIDTH = 62;
/** The smallest a move in the upright wheel gets to fit (px). */
const FIT_MIN_PX = 10;

/**
 * The line's moves as Chess.com's apps show them, a wheel you turn: scroll it and the board follows, the
 * move in the middle being the position on the board; let go and it settles with that move in the middle
 * (tap a move, or play on the board, and it turns there itself). As on Chess.com it turns back as far as
 * the first move; the back arrow from there goes to the starting position. `vertical` (beside a smaller
 * board): a thin column, a move a row, White's with a small number, ⌃ ⌄ at its ends; otherwise one row
 * under the board, ‹ › at its ends.
 *
 * `stop` (a position, counted like `current`): a flick that would carry the wheel past it stops there, as
 * on a puzzle's position when you scroll back through your line; scroll again, or keep your finger moving,
 * and it goes on past.
 *
 * `top` and `bottom` (e.g. the material each side is up, the board's top side first, when there's no
 * evaluation bar to hold it) sit at the column's ends when it's vertical, and inside the row's end when it
 * isn't, taking room only when there's something to show.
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
  stop,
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
  onForward: () => void | boolean;
  canBack?: boolean;
  canForward?: boolean;
  vertical?: boolean;
  /** A position a flick stops at (see above). */
  stop?: number;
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
    const measure = () => setPad(Math.max(0, Math.round((vertical ? box.clientHeight : box.clientWidth) / 2 - (vertical ? 14 : 24))));
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    measure();
    return () => ro.disconnect();
  }, [vertical]);

  // Upright, the wheel is narrow: a move that doesn't fit (♖f5xf7#, bxc8=♕#) gets smaller, just enough; the
  // rest keep their size. Worked out again when the moves or the wheel's width change, and once its font is in.
  const sanKey = vertical ? moves.map((m) => m.san).join(' ') : '';
  useLayoutEffect(() => {
    const box = list.current;
    if (!box || !vertical) return;
    const fit = () => {
      const sans = [...box.querySelectorAll<HTMLElement>('.ms-san')];
      for (const el of sans) el.style.fontSize = '';
      // (All read, then all written: one layout for the lot, then a few for the stragglers.)
      const over = sans.filter((el) => el.scrollWidth > el.clientWidth + 0.5);
      if (!over.length) return;
      const base = parseFloat(getComputedStyle(over[0]).fontSize);
      const sizes = over.map((el) => Math.max(FIT_MIN_PX, Math.floor(base * (el.clientWidth / el.scrollWidth) * 2) / 2));
      over.forEach((el, i) => (el.style.fontSize = `${sizes[i]}px`));
      for (let pass = 0; pass < 4; pass++) {
        const still = over.filter((el) => el.scrollWidth > el.clientWidth + 0.5 && parseFloat(el.style.fontSize) > FIT_MIN_PX);
        if (!still.length) break;
        for (const el of still) el.style.fontSize = `${parseFloat(el.style.fontSize) - 0.5}px`;
      }
    };
    fit();
    let width = box.clientWidth;
    const ro = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      fit();
    });
    ro.observe(box);
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', fit);
    let off = false;
    void fonts?.ready.then(() => !off && fit());
    return () => {
      off = true;
      ro.disconnect();
      fonts?.removeEventListener?.('loadingdone', fit);
    };
  }, [vertical, sanKey]);

  // Turned by a finger or a wheel (not by the page turning it to the move played): the board follows.
  const turning = useRef(false);
  const touching = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = useRef(0);
  const lastPick = useRef(0);
  // The position the wheel last chose (the page's move then comes back as `current`: no need to turn there).
  const chose = useRef<number | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const select = useRef(onSelect);
  select.current = onSelect;
  const stopRef = useRef(stop);
  stopRef.current = stop;
  // The stop: the move that was in the middle when the wheel was last pushed (by a finger, or a wheel), and
  // whether this turn has been stopped there (it holds until the wheel comes to rest).
  const from = useRef<number | null>(null);
  const held = useRef(false);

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
    // The move in the middle becomes the position on the board. (Item i is the position after move i + 1:
    // the wheel goes back as far as the first move.)
    const pick = () => {
      const i = middleItem();
      if (i >= 0 && i + 1 !== currentRef.current) {
        chose.current = i + 1;
        lastPick.current = performance.now();
        select.current(i + 1);
      }
      return i;
    };
    // It scrolls freely, as far as the swipe throws it (a flick goes a long way, a slow drag a move at a
    // time), and once it stops it settles with the nearest move in the middle.
    const settle = () => {
      if (touching.current) return;
      turning.current = false;
      from.current = null;
      held.current = false;
      const i = pick();
      if (i >= 0) toMiddle(i, 'smooth');
    };
    const rest = () => {
      clearTimeout(idle.current);
      idle.current = setTimeout(settle, 120);
    };
    const start = () => {
      turning.current = true;
      if (from.current === null) from.current = middleItem();
    };
    const down = () => {
      touching.current = true;
      held.current = false;
      from.current = middleItem();
      clearTimeout(idle.current);
    };
    /**
     * A flick (no finger on it) carrying the wheel past the stop: it stops there, the throw spent (taking the
     * scroll away for a frame ends a flick's glide), and holds until it comes to rest. A finger moving it goes on.
     */
    const block = () => {
      const s = stopRef.current;
      if (!s || s < 1) return false;
      const at = middleItem();
      if (touching.current) {
        from.current = at;
        return false;
      }
      const si = s - 1;
      const f = from.current;
      if (!held.current && (f === null || (f > si ? at >= si : f < si ? at <= si : true))) return false;
      if (held.current && at === si) return true;
      held.current = true;
      box.style.overflow = 'hidden';
      toMiddle(si, 'instant');
      requestAnimationFrame(() => {
        box.style.overflow = '';
      });
      return true;
    };
    const up = () => {
      touching.current = false;
      if (turning.current) rest();
    };
    const onScroll = () => {
      // (A scroll while a finger is on it is a turn, even if its move events didn't reach us.)
      if (!turning.current) {
        if (!touching.current) return;
        turning.current = true;
      }
      rest();
      block();
      // (The board follows as it turns, at most every few frames, so a fast flick stays smooth.)
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        if (performance.now() - lastPick.current >= 45) pick();
      });
    };
    // (The finger lifting is heard anywhere: a move it started on can be redrawn under it, and then the lift
    // never reaches the strip, which would wait for it for ever and never settle.)
    const lift = () => touching.current && up();
    box.addEventListener('touchstart', down, { passive: true });
    box.addEventListener('touchmove', start, { passive: true });
    window.addEventListener('touchend', lift, { passive: true });
    window.addEventListener('touchcancel', lift, { passive: true });
    box.addEventListener('wheel', start, { passive: true });
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      box.removeEventListener('touchstart', down);
      box.removeEventListener('touchmove', start);
      window.removeEventListener('touchend', lift);
      window.removeEventListener('touchcancel', lift);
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
    // (At the start, the first move sits in the middle, not boxed.)
    toMiddle(Math.max(0, current - 1), placed.current ? 'smooth' : 'instant');
    placed.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, moves.length, vertical, pad]);

  const tap = (i: number) => {
    turning.current = false;
    onSelect(i);
  };
  const out: ReactNode[] = [<div key="pad0" className="ms-pad" style={vertical ? { height: pad } : { width: pad }} />];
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
  const back = (
    <HoldButton className="ms-chev ms-prev" onStep={onBack} disabled={!canBack} label="Back" title="Back (←; hold to keep going)">
      <Chevron dir={vertical ? 'up' : 'left'} />
    </HoldButton>
  );
  const forward = (
    <HoldButton className="ms-chev ms-next" onStep={onForward} disabled={!canForward} label="Forward" title="Forward (→; hold to keep going)">
      <Chevron dir={vertical ? 'down' : 'right'} />
    </HoldButton>
  );
  const ends = top !== undefined || bottom !== undefined;
  if (vertical)
    return (
      <div className={`mstrip v ${className}`}>
        {ends && <div className="ms-end">{top}</div>}
        {back}
        <div className="ms-list" ref={list}>
          {out}
        </div>
        {forward}
        {ends && <div className="ms-end">{bottom}</div>}
      </div>
    );
  return (
    <div className={`mstrip h ${className}`}>
      <div className="ms-bar">
        {back}
        <div className="ms-list" ref={list}>
          {out}
        </div>
        {forward}
        {ends && (
          <span className="ms-ends">
            {top}
            {bottom}
          </span>
        )}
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

/**
 * Whether a phone's board (its own box, sized by the page) leaves room beside it in `box` for the move strip
 * upright (`beside`), and for its buttons in a column of their own too (`wide`), rather than under it: as
 * soon as there's room, at full size too where the screen's height keeps the board narrower than the screen.
 * `taken`: room beside the board already used (e.g. Stockfish's bar and its gap).
 */
export function useStripBeside(box: RefObject<HTMLElement | null>, board: RefObject<HTMLElement | null>, taken = 0) {
  const [state, setState] = useState({ beside: false, wide: false });
  useLayoutEffect(() => {
    const b = box.current;
    const bd = board.current;
    const set = (beside: boolean, wide: boolean) => setState((st) => (st.beside === beside && st.wide === wide ? st : { beside, wide }));
    if (!b || !bd) return set(false, false);
    const check = () => {
      // (Room for the strip, upright, and the gap; then also for the buttons' own column on the board's other
      // side and its gap: the builder's sizes, WHEEL_WIDTH and PhoneStudio's SIDE_BUTTONS_COL 44.)
      const room = b.clientWidth - bd.getBoundingClientRect().width - taken;
      set(room >= 8 + WHEEL_WIDTH, room >= 8 + WHEEL_WIDTH + 8 + 44);
    };
    const ro = new ResizeObserver(check);
    ro.observe(b);
    ro.observe(bd);
    check();
    return () => ro.disconnect();
  });
  return state;
}
