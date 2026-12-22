/**
 * One frame for every exercise (Tesler's law: the app keeps track of the day, so you don't have to): the same top
 * bar on every exercise screen (puzzles, your game mistakes, opening training, endgame drills, a game's review
 * from Today), on a phone and on a computer, and the same feedback sheet under the board.
 *
 * - FrameBar: the way back (‹ at the top-left), what you're doing ("Tactics · 3 of 10"), the day's three parts
 *   with the one you're in lit (DayProgress), and this exercise's settings behind ⚙. Under it, a thin track for
 *   the exercise's own progress (a block's puzzles, a session's moves), always the same height.
 * - FeedbackSheet: what to do now and how it went (right, wrong, why), whatever else the screen keeps with it, and
 *   the main button of the moment (Check, Continue, Next) at its foot, low down where the thumb is.
 *
 * The day's progress shows however the exercise was started (from Today, a tab, a link): what you do there counts
 * toward today's parts all the same, so the bar says where it puts you in the day.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { liveChapters } from '../db/live';
import { dayStrip, type DayStrip } from '../lib/dayStrip';
import type { Third } from '../lib/types';
import { href } from '../router';
import { useToday } from './TodayCard';

/** The day's strip for an exercise of `part` (undefined while it's counted, or with no Today yet). */
export function useDayStrip(part: Third): DayStrip | undefined {
  const steps = useToday({ boards: false });
  const chapters = liveChapters.use();
  if (!steps || !chapters) return undefined;
  // (Home has no Today until there's a chapter or a game: nothing to place the exercise in yet.)
  if (!chapters.length && steps.find((s) => s.id === 'games')?.idle) return undefined;
  return dayStrip(steps, part);
}

/** The day's three parts, small: each filled as far as it's come, the done ones full, the one you're in lit. A tap opens Today. */
export function DayProgress({ part }: { part: Third }) {
  const strip = useDayStrip(part);
  // (Its room is kept while it's counted, so the bar doesn't shift when it comes.)
  if (!strip) return <span className="day-strip pending" aria-hidden />;
  return (
    <a className="day-strip" href={href('')} title={strip.label} aria-label={`${strip.label} Open Today.`}>
      <span className="ds-parts" aria-hidden>
        {strip.parts.map((p) => (
          <span key={p.id} className={`ds-part ${p.id} ${p.here ? 'here' : ''} ${p.done ? 'done' : ''} ${p.idle ? 'idle' : ''}`}>
            <span className="ds-fill" style={{ width: `${p.fill}%` }} />
          </span>
        ))}
      </span>
      <span className="ds-text">{strip.short}</span>
    </a>
  );
}

/** The way back: a link, or a button (a screen that tidies up as it leaves). */
export interface FrameBack {
  label: string;
  href?: string;
  onClick?: () => void;
  /** The tooltip, when it says more than "Back to …". */
  title?: string;
}

function BackButton({ back }: { back: FrameBack }) {
  const title = back.title ?? `Back to ${back.label}`;
  const inner = (
    <>
      <span className="fb-back-arrow" aria-hidden>
        ‹
      </span>
      <span className="fb-back-label">{back.label}</span>
    </>
  );
  if (back.href)
    return (
      <a className="fb-back" href={back.href} onClick={back.onClick} title={title} aria-label={title}>
        {inner}
      </a>
    );
  return (
    <button type="button" className="fb-back" onClick={back.onClick} title={title} aria-label={title}>
      {inner}
    </button>
  );
}

/**
 * The exercise's settings behind ⚙: a sheet hanging from the bar, over the board (nothing under it moves). Tap ⚙
 * again, outside it, or Esc, and it goes. `open`/`onOpen`: the screen keeps the state (training's ⚙ is its own).
 */
export function FrameSettings({ children, label = 'Settings', open: shown, onOpen }: { children: ReactNode; label?: string; open?: boolean; onOpen?: (open: boolean) => void }) {
  const [own, setOwn] = useState(false);
  const open = shown ?? own;
  const set = (v: boolean) => (onOpen ? onOpen(v) : setOwn(v));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) set(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && set(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <div className="fb-settings" ref={ref}>
      <button type="button" className={`fb-gear ${open ? 'active' : ''}`} onClick={() => set(!open)} aria-expanded={open} aria-label={label} title={label}>
        ⚙
      </button>
      {open && (
        <div className="fb-pop panel col" role="dialog" aria-label={label}>
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The top bar of every exercise screen. `title`: what you're doing ("Tactics · 3 of 10"); `detail`: more about
 * it, where there's room (a computer); `extras`: the exercise's own small things (✓ and ✗ so far, a clock, the
 * misses left in a run); `tools`: a computer's extra buttons (the game review's); `track`: the thin bar under it
 * (a block's puzzles, a session's moves), drawn empty when there's none so the bar is always the same height.
 */
export function FrameBar({
  part,
  back,
  title,
  detail,
  extras,
  tools,
  track,
  settings,
  className = '',
}: {
  part: Third;
  back: FrameBack;
  title: ReactNode;
  detail?: ReactNode;
  extras?: ReactNode;
  tools?: ReactNode;
  track?: ReactNode;
  settings?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`frame-bar ${className}`}>
      <div className="fb-row">
        <BackButton back={back} />
        <span className="fb-what">
          <b className="fb-title">{title}</b>
          {detail && <span className="fb-detail muted">{detail}</span>}
        </span>
        {extras && <span className="fb-extras">{extras}</span>}
        <span className="spacer" />
        {tools && <span className="fb-tools">{tools}</span>}
        <DayProgress part={part} />
        {/* (No settings here: ⚙'s room is kept, so the day's parts are in the same place on every screen.) */}
        {settings ?? <span className="fb-gear-gap" aria-hidden />}
      </div>
      <div className="fb-track">{track}</div>
    </div>
  );
}

/** The feedback's kinds: what to do (info), right (good), wrong (bad), a nudge or the answer shown (hint). */
export type SheetKind = 'info' | 'good' | 'bad' | 'hint' | '';

/**
 * Under the board: what to do now, right or wrong and why (`say`, in the kind's color), what else the screen keeps
 * with it (`children`: your line, the reasons, a note), and the main button of the moment (`main`) at the foot,
 * where it always is. `bodyClass`: the screen's own box for what scrolls (its children keep their styles).
 */
export function FeedbackSheet({
  kind = 'info',
  kicker,
  say,
  children,
  main,
  className = '',
  bodyClass = '',
  bodyRef,
}: {
  kind?: SheetKind;
  kicker?: ReactNode;
  say?: ReactNode;
  children?: ReactNode;
  main?: ReactNode;
  className?: string;
  bodyClass?: string;
  bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <section className={`fs-sheet ${className}`}>
      <div className={`fs-body ${bodyClass}`} ref={bodyRef}>
        {kicker && <div className="fs-kicker">{kicker}</div>}
        {say !== undefined && say !== null && say !== false && (
          <div className={`fs-say ${kind}`} role="status">
            {say}
          </div>
        )}
        {children}
      </div>
      {main && <div className="fs-main">{main}</div>}
    </section>
  );
}

/** What SheetMain needs of a board button (BoardButtons' BoardAction has it). */
interface MainAction {
  id: string;
  label: string;
  short?: string;
  primary?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  href?: string;
}

/**
 * A phone's main button at the foot of the feedback sheet, in Compact: the board's main button of the moment
 * (Take back after a slip, Next, Continue…), full width under the thumb; its small icon by the strip stays. One
 * that can't be pressed yet isn't shown.
 */
export function SheetMain({ actions }: { actions: (MainAction | false | undefined | null)[] }) {
  const main = actions.find((a): a is MainAction => !!a && !!a.primary);
  if (!main || main.disabled || (!main.onClick && !main.href)) return null;
  // (Continue says where it goes in full: "Continue: Your games →".)
  const text = main.id === 'continue' ? main.label : `${main.short ?? main.label}${main.id === 'next' ? ' →' : ''}`;
  if (main.href)
    return (
      <a className="btn primary" href={main.href} title={main.label}>
        {text}
      </a>
    );
  return (
    <button className="primary" onClick={main.onClick} title={main.label}>
      {text}
    </button>
  );
}
