import { HoldButton } from './HoldButton';
import { useCallback, useRef, type MouseEvent, type ReactNode } from 'react';
import { STEP_ICONS } from './icons';

/**
 * A touch screen (an iPad): the move strip (a wheel you flick, as on a phone) instead of arrow buttons under
 * the board. A mouse keeps the buttons: a wheel you drag sideways isn't how anything works with a mouse.
 */
export const TOUCH_QUERY = '(pointer: coarse)';

/**
 * A ref for a studio pane's `.board-fit`: it sets `--board-w` on the pane to the width of what's in it (the
 * board, or the board with the strips above and below it), so the controls under the board keep to the
 * board's edges instead of the pane's when the pane is wider than the board.
 */
export function useBoardWidth() {
  const obs = useRef<ResizeObserver | null>(null);
  return useCallback((fit: HTMLElement | null) => {
    obs.current?.disconnect();
    obs.current = null;
    const pane = fit?.closest('.board-pane') as HTMLElement | null;
    if (!fit || !pane) return;
    const set = () => {
      const board = fit.firstElementChild as HTMLElement | null;
      if (board) pane.style.setProperty('--board-w', `${board.offsetWidth}px`);
    };
    set();
    obs.current = new ResizeObserver(set);
    // (The pane, as well as the board: the board's element can be replaced, the pane's box isn't.)
    obs.current.observe(fit);
    if (fit.firstElementChild) obs.current.observe(fit.firstElementChild);
  }, []);
}

/**
 * Under the board in a studio pane: the move buttons (or the strip on a touch screen), then the tools, on one
 * row when the board is wide, else the moves on a row of their own with the tools under them. `oneRow`: few
 * enough to be one row on any board.
 */
export function BoardControls({ moves, children, oneRow = false }: { moves: ReactNode; children?: ReactNode; oneRow?: boolean }) {
  return (
    <div className={`bp-controls ${oneRow ? 'one-row' : ''}`}>
      {moves}
      {children && <div className="bp-tools">{children}</div>}
    </div>
  );
}

/** Start, back, forward, end: equal buttons across the board, like Chess.com's under its move list. (Without `first` and `last`, only the two between: Home and End do those.) */
export function StepButtons({
  first,
  back,
  forward,
  last,
  atStart = false,
  atEnd = false,
  firstTitle = 'Start (Home)',
  lastTitle = 'End of the line (End)',
}: {
  first?: () => void;
  back: () => void;
  forward: () => void | boolean;
  last?: () => void;
  atStart?: boolean;
  atEnd?: boolean;
  firstTitle?: string;
  lastTitle?: string;
}) {
  return (
    <div className="bp-steps">
      {first && (
        <button type="button" onClick={first} disabled={atStart} title={firstTitle} aria-label="Start">
          {STEP_ICONS.first}
        </button>
      )}
      <HoldButton onStep={back} disabled={atStart} title="Back (←; hold to keep going)" label="Back">
        {STEP_ICONS.back}
      </HoldButton>
      <HoldButton onStep={forward} disabled={atEnd} title="Forward (→; hold to keep going)" label="Forward">
        {STEP_ICONS.forward}
      </HoldButton>
      {last && (
        <button type="button" onClick={last} disabled={atEnd} title={lastTitle} aria-label="End">
          {STEP_ICONS.last}
        </button>
      )}
    </div>
  );
}

/** A small square icon button among the tools under the board (Flip, Fit). */
export function PaneButton({ icon, title, onClick, className = '', disabled }: { icon: ReactNode; title: string; onClick: (e: MouseEvent<HTMLButtonElement>) => void; className?: string; disabled?: boolean }) {
  return (
    <button type="button" className={`bp-btn ${className}`} onClick={onClick} disabled={disabled} title={title} aria-label={title.replace(/ \(.*\)$/, '')}>
      {icon}
    </button>
  );
}
