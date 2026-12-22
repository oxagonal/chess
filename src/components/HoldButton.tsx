import { useEffect, useRef, type ReactNode } from 'react';

/** How long a press is held before it starts repeating, and how fast it repeats (faster the longer it's held). */
const HOLD_DELAY = 380;
const REPEAT_START = 140;
const REPEAT_FASTEST = 55;

/**
 * A step button (back, forward): a tap steps once; held, it keeps stepping through the moves, faster the longer
 * it's held, as in the Chess.com app, until you let go or it can't go further (or the step says to stop by returning
 * false: the builder's forward stops at a branch, where it opens the variation picker). A keyboard press (Enter,
 * Space) steps once.
 */
export function HoldButton({
  onStep,
  disabled = false,
  className,
  title,
  label,
  children,
}: {
  /** One step; false: stop here, even if still held. */
  onStep: () => void | boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  label: string;
  children: ReactNode;
}) {
  // (The latest step and whether it can go on: the moves change under a held press.)
  const step = useRef(onStep);
  step.current = onStep;
  const off = useRef(disabled);
  off.current = disabled;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopRef = useRef<() => void>(() => {});

  const stop = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    window.removeEventListener('pointerup', stopRef.current);
    window.removeEventListener('pointercancel', stopRef.current);
    window.removeEventListener('blur', stopRef.current);
  };
  stopRef.current = stop;
  useEffect(() => stop, []);

  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (off.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stop();
    if (step.current() === false) return;
    // (Let go anywhere: the button can be disabled under the finger once the start or the end is reached.)
    window.addEventListener('pointerup', stopRef.current);
    window.addEventListener('pointercancel', stopRef.current);
    window.addEventListener('blur', stopRef.current);
    let every = REPEAT_START;
    const tick = () => {
      if (off.current) return stop();
      if (step.current() === false) return stop();
      every = Math.max(REPEAT_FASTEST, every * 0.85);
      timer.current = setTimeout(tick, every);
    };
    timer.current = setTimeout(tick, HOLD_DELAY);
  };

  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      title={title}
      aria-label={label}
      onPointerDown={start}
      onPointerLeave={(e) => e.pointerType === 'mouse' && stop()}
      // (A press already stepped on pointer down; a click from the keyboard has no pointer behind it.)
      onClick={(e) => e.detail === 0 && onStep()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}
