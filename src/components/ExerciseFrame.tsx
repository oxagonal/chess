/**
 * One frame for every exercise (Tesler's law: the app keeps track of the day, so you don't have to): the same top
 * bar on every exercise screen (puzzles, your game mistakes, opening training, endgame drills, a game's review
 * from Today), on a phone and on a computer, and the same feedback sheet under the board.
 *
 * - FrameBar: the way back (‹ at the top-left), what you're doing ("Tactics · 3 of 10"), the day's three parts
 *   with the one you're in lit (DayProgress), and this exercise's settings behind ⚙. Under it, a thin track for
 *   the exercise's own progress (a block's puzzles, a session's moves), always the same height. A phone keeps the
 *   bar to ‹, the title in full, the exercise's progress and ⋯: the day's parts, End early and the settings are in
 *   ⋯'s sheet (lib/exerciseLayout barItems).
 * - FeedbackSheet: what to do now and how it went (right, wrong, why), whatever else the screen keeps with it, and
 *   the main button of the moment (Check, Continue, Next) at its foot, low down where the thumb is.
 * - useExerciseBoard: on a computer, the board as big as the window allows with the side column right beside it
 *   (lib/exerciseLayout exerciseBoardSize); the moves, the step buttons and the sheet top-aligned beside it (the first box
 *   starts exactly where the board does: scripts/alignment.cjs checks it).
 *
 * The day's progress shows however the exercise was started (from Today, a tab, a link): what you do there counts
 * toward today's parts all the same, so the bar says where it puts you in the day.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { liveChapters } from '../db/live';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { dayStrip, type DayStrip } from '../lib/dayStrip';
import { barItems, exerciseBoardSize } from '../lib/exerciseLayout';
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
      {/* (Said whole: beside "Position 3 of 3", "0 of 3 done" reads as the exercise's.) */}
      <span className="ds-text">{strip.done < strip.counted ? `Today: ${strip.short}` : strip.short}</span>
    </a>
  );
}

/**
 * The day's three parts in ⋯'s sheet on a phone: each with its bar and how far it's come ("4 of 10"), the one you're
 * in marked, and Open Today. (Nothing before there's a Today.)
 */
function DayParts({ strip }: { strip: DayStrip }) {
  return (
    <div className="fb-sec fb-day">
      <div className="fb-day-head">
        <b className="fb-pop-head">Today</b>
        <span className="muted small">{strip.short}</span>
      </div>
      {strip.parts.map((p) => (
        <div key={p.id} className={`fb-day-row ${p.here ? 'here' : ''}`}>
          <span className="fb-day-name">{p.title}</span>
          {/* (The day strip's own bars and colors, drawn long.) */}
          <span className={`ds-part fb-day-bar ${p.id} ${p.done ? 'done' : ''} ${p.idle ? 'idle' : ''}`} aria-hidden>
            <span className="ds-fill" style={{ width: `${p.fill}%` }} />
          </span>
          <span className="muted small fb-day-count">
            {p.idle ? 'nothing yet' : p.done ? 'done' : p.progress}
            {p.here ? ' · here' : ''}
          </span>
        </div>
      ))}
      <a className="btn small fb-day-open" href={href('')}>
        Open Today
      </a>
    </div>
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

function BackButton({ back, label = true }: { back: FrameBack; label?: boolean }) {
  const title = back.title ?? `Back to ${back.label}`;
  const inner = (
    <>
      <span className="fb-back-arrow" aria-hidden>
        ‹
      </span>
      {label && <span className="fb-back-label">{back.label}</span>}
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

/** A sheet hanging from the bar goes on a tap outside it, or Esc. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open, ref]);
}

/** Inside ⋯'s sheet on a phone: FrameSettings draws its settings there, without ⚙. */
const InMoreSheet = createContext(false);
/** Closes that sheet (FrameMenu, after what was picked). */
const CloseMore = createContext<() => void>(() => undefined);

/** A menu's items as the last part of ⋯'s sheet (`settings` of a bar whose screen has a menu of its own: the builder's). The sheet goes once one is picked. */
export function FrameMenu({ children }: { children: ReactNode }) {
  const close = useContext(CloseMore);
  return (
    <div className="fb-sec fb-menu" role="menu" onClick={(e) => (e.target as Element).closest('button, a') && close()}>
      {children}
    </div>
  );
}

/** Ending an exercise early (End early in a block of puzzles): in the bar on a computer, in ⋯'s sheet on a phone. */
export interface FrameQuit {
  label: string;
  /** What it does, in a line (⋯'s sheet says it beside the button). */
  note: string;
  /** The button's tooltip on a computer. */
  title?: string;
  onClick: () => void;
}

/**
 * ⋯ on a phone's bar: one sheet hanging from the bar, over the board, with the day's three parts (each with how far
 * it's come, and Open Today), the exercise's rows (End early, training's Skip line, each with what it does), then its
 * settings (what ⚙ opens on a computer). Tap ⋯ again, outside it, or Esc, and it goes.
 */
function FrameMore({ part, rows, children }: { part: Third; rows: FrameQuit[]; children?: ReactNode }) {
  const strip = useDayStrip(part);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  // (Nothing to put in it, before there's a Today, on a screen with no settings: its room kept.)
  if (!strip && !rows.length && !children) return <span className="fb-more-gap" aria-hidden />;
  const label = [strip && 'Today', ...rows.map((r) => r.label), children && 'settings'].filter(Boolean).join(', ');
  return (
    <div className="fb-settings" ref={ref}>
      <button type="button" className={`fb-more ${open ? 'active' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-label={label} title={label}>
        ⋯
      </button>
      {open && (
        <div className="fb-pop panel col fb-more-pop" role="dialog" aria-label={label}>
          {strip && <DayParts strip={strip} />}
          {rows.map((r) => (
            <div key={r.label} className="fb-sec fb-quit">
              <span className="muted small">{r.note}</span>
              <button
                type="button"
                className="small"
                onClick={() => {
                  setOpen(false);
                  r.onClick();
                }}
              >
                {r.label}
              </button>
            </div>
          ))}
          {children && (
            <InMoreSheet.Provider value>
              <CloseMore.Provider value={() => setOpen(false)}>{children}</CloseMore.Provider>
            </InMoreSheet.Provider>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The exercise's settings behind ⚙: a sheet hanging from the bar, over the board (nothing under it moves). Tap ⚙
 * again, outside it, or Esc, and it goes. `open`/`onOpen`: the screen keeps the state (training's ⚙ is its own).
 */
export function FrameSettings({ children, label = 'Settings', open: shown, onOpen }: { children: ReactNode; label?: string; open?: boolean; onOpen?: (open: boolean) => void }) {
  const inSheet = useContext(InMoreSheet);
  const [own, setOwn] = useState(false);
  const open = shown ?? own;
  const set = (v: boolean) => (onOpen ? onOpen(v) : setOwn(v));
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open && !inSheet, ref, () => set(false));
  // (A phone: the same settings, as the last part of ⋯'s sheet.)
  if (inSheet)
    return (
      <div className="fb-sec col" role="group" aria-label={label}>
        {children}
      </div>
    );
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
 * misses left in a run); `quit`: ending it early (End early); `more`: a phone's rows for ⋯ alone (training's Skip line
 * and End the session, which a computer has by the board); `tools`: a computer's extra buttons (the game
 * review's); `track`: the thin bar under it (a block's puzzles, a session's moves), drawn empty when there's none
 * so the bar is always the same height. On a phone the day's parts, `quit` and `settings` go into ⋯'s sheet.
 */
export function FrameBar({
  part,
  back,
  title,
  detail,
  extras,
  quit,
  more,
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
  quit?: FrameQuit;
  more?: FrameQuit[];
  tools?: ReactNode;
  track?: ReactNode;
  settings?: ReactNode;
  className?: string;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const at = barItems(phone, { quit: !!quit, settings: !!settings });
  return (
    <div className={`frame-bar ${className}`}>
      <div className="fb-row">
        <BackButton back={back} label={at.backLabel} />
        <span className="fb-what">
          <b className="fb-title">{title}</b>
          {at.detail && detail && <span className="fb-detail muted">{detail}</span>}
        </span>
        {(extras || at.quit === 'bar') && (
          <span className="fb-extras">
            {extras}
            {quit && at.quit === 'bar' && (
              <button className="small ghost pz-end-early" onClick={quit.onClick} title={quit.title ?? quit.note}>
                {quit.label}
              </button>
            )}
          </span>
        )}
        <span className="spacer" />
        {tools && <span className="fb-tools">{tools}</span>}
        {at.day === 'bar' && <DayProgress part={part} />}
        {at.more ? (
          <FrameMore part={part} rows={[...(quit && at.quit === 'sheet' ? [quit] : []), ...(more ?? [])]}>
            {at.settings === 'sheet' && settings}
          </FrameMore>
        ) : (
          // (No settings here: ⚙'s room is kept, so the day's parts are in the same place on every screen.)
          (at.settings === 'bar' && settings) || <span className="fb-gear-gap" aria-hidden />
        )}
      </div>
      <div className="fb-track">{track}</div>
    </div>
  );
}

/**
 * A computer's exercise layout (`board-layout ex-layout`: the board column, then the side column with the moves,
 * the step buttons and the feedback sheet top-aligned): a ref for it that keeps `--ex-board` on it, the board's
 * size, as big as the window allows under what's above it (the frame bar, a run's combo line) with the side column
 * right beside it, so nothing scrolls (lib/exerciseLayout). Measured again when the window or what's above changes.
 */
export function useExerciseBoard() {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLDivElement | null) => {
    stop.current?.();
    stop.current = null;
    if (!el) return;
    const fit = () => {
      const col = el.querySelector<HTMLElement>(':scope > .board-col');
      const board = col?.querySelector<HTMLElement>('.board-wrap');
      if (!col || !board) return;
      const cs = getComputedStyle(el);
      const main = el.closest<HTMLElement>('.main');
      const size = exerciseBoardSize({
        viewH: document.documentElement.clientHeight,
        top: el.getBoundingClientRect().top + window.scrollY,
        around: col.offsetHeight - board.offsetHeight,
        bottom: main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 24,
        width: el.clientWidth,
        gap: parseFloat(cs.columnGap) || 0,
        sideMin: parseFloat(cs.getPropertyValue('--ex-side-min')) || 340,
      });
      if (el.style.getPropertyValue('--ex-board') !== `${size}px`) el.style.setProperty('--ex-board', `${size}px`);
    };
    // (Before the first paint, then on the next frame after a change: changing it inside the observer's own
    // callback would make the observer report a loop.)
    fit();
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const ro = new ResizeObserver(later);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    const col = el.querySelector(':scope > .board-col');
    if (col) ro.observe(col);
    window.addEventListener('resize', later);
    stop.current = () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', later);
    };
  }, []);
}

/** The feedback's kinds: what to do (info), right (good), wrong (bad), a nudge or the answer shown (hint). */
export type SheetKind = 'info' | 'good' | 'bad' | 'hint' | '';

/**
 * Under the board: what to do now, right or wrong and why (`say`, in the kind's color), what else the screen keeps
 * with it (`children`: your line, the reasons, a note), and the main button of the moment (`main`) at the foot,
 * where it always is. `more`: the rest, under the button, on a computer: however much there is, the button stays put.
 * `bodyClass`: the screen's own box for what scrolls (its children keep their styles).
 */
export function FeedbackSheet({
  kind = 'info',
  kicker,
  say,
  children,
  main,
  more,
  className = '',
  bodyClass = '',
  bodyRef,
}: {
  kind?: SheetKind;
  kicker?: ReactNode;
  say?: ReactNode;
  children?: ReactNode;
  main?: ReactNode;
  more?: ReactNode;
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
      {more && <div className="fs-more">{more}</div>}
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
