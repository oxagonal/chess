import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

/**
 * While the finger that opened the annotation menu is still down — and for a moment after it lifts —
 * taps inside the menu don't count: lifting (or the phone snapping a tap to the nearest button) would
 * otherwise set a symbol you never chose.
 */
let guardUntil = 0;
export const touchGuarded = () => Date.now() < guardUntil;
/** How long after the finger lifts a tap in the menu still doesn't count. */
const AFTER_RELEASE_MS = 400;

/**
 * After a long press opens the annotation menu: the finger lifting mustn't count as a tap on the move
 * underneath, or on the menu that opened under it. (It doesn't go into the comment box: the keyboard
 * would cover the menu — tap the box to write.)
 */
function swallowRelease() {
  guardUntil = Infinity;
  const done = () => {
    document.removeEventListener('touchend', release, true);
    document.removeEventListener('touchcancel', done, true);
    document.removeEventListener('pointerup', done, true);
    document.removeEventListener('pointercancel', done, true);
    clearTimeout(failsafe);
    guardUntil = Date.now() + AFTER_RELEASE_MS;
  };
  const release = (e: TouchEvent) => {
    done();
    if (document.querySelector('.anno-popover, .note-line-menu')) e.preventDefault();
  };
  document.addEventListener('touchend', release, { capture: true, passive: false });
  // A touch the browser took over (a scroll…) ends no other way: don't wait for the next one.
  document.addEventListener('touchcancel', done, true);
  document.addEventListener('pointerup', done, true);
  document.addEventListener('pointercancel', done, true);
  // Never stuck: if the end of the touch got lost, the menu works again after a few seconds.
  const failsafe = setTimeout(done, 4000);
}

/** How long a finger must stay on a move to open its menu (long enough not to happen by accident). */
export const LONG_PRESS_MS = 800;
/** A finger that moves this far (px) is scrolling, not pressing. */
const MOVE_SLOP = 8;

/**
 * Right-click (or a long press, on touch screens) handlers that open a move's annotation menu.
 * Spread onto the move's element. On touch, only a deliberate hold opens it: LONG_PRESS_MS without
 * moving — scrolling the list, or resting a finger for a moment, doesn't.
 */
export function annotateProps(open: (x: number, y: number) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A finger is on the move, from where. */
  let touch: { x: number; y: number } | undefined;
  const end = () => {
    clearTimeout(timer);
    touch = undefined;
  };
  return {
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      // An iPad sends its own long-press "right-click" (sooner than ours) while the finger is down:
      // ignored — the hold below decides.
      if (touch) return;
      open(e.clientX, e.clientY);
    },
    // iPhones have no right-click: holding a finger on the move does the same.
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const { clientX, clientY } = e;
      touch = { x: clientX, y: clientY };
      clearTimeout(timer);
      timer = setTimeout(() => {
        touch = undefined;
        swallowRelease();
        open(clientX, clientY);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (touch && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > MOVE_SLOP) end();
    },
    onPointerUp: end,
    onPointerLeave: end,
    onPointerCancel: end,
  };
}
