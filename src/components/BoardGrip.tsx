import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/** The smallest board the grip allows: half the largest that fits. */
const MIN_SCALE = 0.5;
/** How near (px) a drag has to come to a stopping point to stick to it. */
const DETENT_PULL = 12;

/**
 * Soft snapping (detents): a board width `w` being dragged sticks to the nearest of `stops` (widths, px)
 * when it comes within a few pixels of it, and moves freely everywhere else, so sizes in between are still
 * there to choose.
 */
export function detent(w: number, stops: number[], pull = DETENT_PULL): number {
  let best = w;
  let gap = pull;
  for (const s of stops) {
    if (Math.abs(s - w) < gap) {
      gap = Math.abs(s - w);
      best = s;
    }
  }
  return best;
}

/**
 * A phone board's size, chosen with a grip under it like the builder's phone studio: drag up for a
 * smaller board (more room for what's under it), down for a bigger one, double-tap for full size.
 * Remembered per page on this device. `scale` is a share of the largest board that fits; set it as
 * --board-scale on the board's box (its CSS multiplies its width by it). `stops`: board widths (px) where the
 * page's layout changes for the better (e.g. the move strip just fitting beside it), which the drag sticks to
 * softly, like the full size.
 */
export function useBoardScale(page: string, stops?: () => number[]) {
  const key = `chess-prep:phoneBoard:${page}`;
  const [scale, setScale] = useState(() => {
    try {
      const v = Number(localStorage.getItem(key));
      return v >= MIN_SCALE && v <= 1 ? v : 1;
    } catch {
      return 1;
    }
  });
  const boardRef = useRef<HTMLDivElement>(null);
  const save = (v: number) => {
    try {
      localStorage.setItem(key, String(v));
    } catch {
      /* storage unavailable: just not remembered */
    }
  };
  const resize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = boardRef.current;
    if (!box) return;
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const w0 = box.getBoundingClientRect().width;
    const largest = w0 / scale;
    let next = scale;
    const move = (ev: PointerEvent) => {
      const w = detent(w0 + ev.clientY - startY, [largest, ...(stops?.() ?? [])]);
      next = Math.min(1, Math.max(MIN_SCALE, w / largest));
      setScale(next);
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      save(next);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  };
  const grip = (
    <div
      className="board-grip"
      onPointerDown={resize}
      onDoubleClick={() => {
        setScale(1);
        save(1);
      }}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Board size"
      title="Drag to make the board smaller or bigger (double-tap: full size)"
    >
      <span />
    </div>
  );
  return { scale, boardRef, grip };
}
