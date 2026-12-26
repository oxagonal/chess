import { WHEEL_WIDTH } from './MoveStrip';
import { revealPane } from '../lib/studioReveal';
import { createContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { revealInBox } from './MoveList';
import { detent } from './BoardGrip';
import { useSettings } from '../db/settings';

/** One tab under the board. */
export interface PhoneTab {
  id: string;
  label: string;
  /** A small mark beside the label (e.g. ✓ for a reviewed game). */
  mark?: ReactNode;
  /** An icon before the label, in the tab's color (`kind`: styles.css `.k-<kind>`). */
  icon?: ReactNode;
  kind?: string;
  content: ReactNode;
  /** Drawn only while it's the tab shown (heavy content, like the video finder, that shouldn't run behind the others). */
  lazy?: boolean;
}

/**
 * The phone layout of the builder and the game review, like the analysis boards of the Lichess and
 * Chess.com apps: the board stays on screen, everything else lives in tabs under it — each scrolling
 * in its own box — and the move buttons sit at the bottom, under your thumb. The page itself never
 * scrolls, so nothing carries the board away.
 *
 * Every tab stays mounted while another is shown (an engine or a computer review keeps running);
 * the tab you were on is remembered per page on this device. The grip under the board makes it
 * smaller (more room for the tabs) — remembered too — and whenever there's room beside the board,
 * an evaluation bar sits on its left.
 *
 * With Stockfish on, the evaluation bar goes beside the board (as in the Lichess app) and the strip
 * above it drops its head row (told through `SideEvalBar`): one bar is enough, and the tabs get the room.
 */
const MIN_SCALE = 0.5;
/** Room the bar beside the board takes: its width and the gap. */
const SIDE_BAR = 24;
/** Room beside a smaller board for the buttons to go there, in a column (on the thumb's side). */
const SIDE_BUTTONS = 58;
/** …or for the move strip to stand there, upright and thin (a move's figurine and squares, its number small),
 * with the buttons above it… */
export const SIDE_WHEEL = WHEEL_WIDTH;
/** …or, with room for both, the strip alone on your thumb's side and the buttons in a column on the board's
 * other side (so the board sits nearer your thumb, and its far edge is in reach). */
export const SIDE_BUTTONS_COL = 44;
const SIDE_SPLIT = SIDE_WHEEL + 6 + SIDE_BUTTONS_COL;

/** True inside the strip above the board while the evaluation bar is shown beside the board. */
export const SideEvalBar = createContext(false);

const tabKey = (page: string) => `chess-prep:phoneTab:${page}`;

const TAB_EVENT = 'chess-prep:phoneTab';

/**
 * Open a page's PhoneStudio on one of its tabs next time it shows (a game opened to review it, the
 * builder's Explorer to answer gaps), or now if it's showing.
 */
export function choosePhoneTab(page: string, id: string) {
  // (On a computer: the builder's Board comes to the front, should it be a tab behind the one you clicked in.)
  if (page === 'builder') revealPane('builder-studio-v1', 'board');
  try {
    localStorage.setItem(tabKey(page), id);
  } catch {
    /* storage unavailable: it opens on the tab it would anyway */
  }
  window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: { page, id } }));
}

/** The tab a page's PhoneStudio was last put on, on this device (none chosen yet: undefined). */
export function chosenPhoneTab(page: string): string | undefined {
  try {
    return localStorage.getItem(tabKey(page)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function PhoneStudio({
  page,
  head,
  top,
  board,
  bottom,
  strip,
  extras,
  material,
  tabs,
  initialTab,
  controls,
  popup,
  popupTabs,
  evalBar,
  engine,
  bar,
  className = '',
}: {
  /** Which page (for remembering its tab). */
  page: string;
  /** A compact row above everything. */
  head?: ReactNode;
  /** Just above and below the board (e.g. the players and their clocks). */
  top?: ReactNode;
  board: ReactNode;
  bottom?: ReactNode;
  /**
   * The line's moves as a strip (MoveStrip), like Chess.com's apps: upright beside the board when it's
   * small enough to leave the room (on your thumb's side), with `controls` (slim icon buttons) under it, else
   * sideways under the board with them at its end: there's no bottom row.
   */
  strip?: (vertical: boolean) => ReactNode;
  /**
   * With the strip: the buttons used less often (Chessable / Copy FEN, a menu, back). Your thumb comes up from
   * the bottom, so they go above the strip (or at the top of the buttons' column) and `controls`, the main
   * action, under it.
   */
  extras?: ReactNode;
  /**
   * The material each side is up (the board's top side, then its bottom side), drawn for where it goes:
   * `bar`, stacked at the two ends of the evaluation bar's column (taking only the room they need, from the
   * bar), with Stockfish's lines on; else `row`, a row under the board across the screen like Chess.com's
   * (the bottom side's on the left), which folds away when the material is even — its room comes from the
   * tabs, never the board.
   */
  material?: (where: 'bar' | 'row') => { top: ReactNode; bottom: ReactNode };
  tabs: PhoneTab[];
  /** The tab it opens on before one has been chosen on this device (else the first). */
  initialTab?: string;
  /** The bottom row: the move buttons. */
  controls: ReactNode;
  /** Something that matters at the move you're on: shown over the tabs (never the board). */
  popup?: ReactNode;
  /** The tabs the popup shows over (by id); without it, all of them. */
  popupTabs?: string[];
  /** An evaluation bar, shown on the board's left when there's room beside it. */
  evalBar?: ReactNode;
  /** Stockfish, at the top like Chess.com's (it switches itself on and off there). */
  engine?: ReactNode;
  /**
   * The bottom-bar layouts (Settings → Board, components/BoardButtons): the board's buttons in a bar along the
   * foot (BoardBar), instead of `controls` and `extras`. The strip's row then has just the strip, and a smaller
   * board has only the strip beside it.
   */
  bar?: ReactNode;
  className?: string;
}) {
  const storeKey = tabKey(page);
  const [chosen, setChosen] = useState(() => {
    try {
      return localStorage.getItem(storeKey) ?? '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    const onChoose = (e: Event) => {
      const d = (e as CustomEvent<{ page: string; id: string }>).detail;
      if (d?.page === page) setChosen(d.id);
    };
    window.addEventListener(TAB_EVENT, onChoose);
    return () => window.removeEventListener(TAB_EVENT, onChoose);
  }, [page]);
  const active = tabs.find((t) => t.id === chosen) ?? tabs.find((t) => t.id === initialTab) ?? tabs[0];
  const pane = useRef<HTMLDivElement>(null);
  const choose = (id: string) => {
    setChosen(id);
    try {
      localStorage.setItem(storeKey, id);
    } catch {
      /* storage unavailable: just not remembered */
    }
  };
  // The board's size: a share of the largest that fits (1 = as big as possible).
  const scaleKey = `chess-prep:phoneBoard:${page}`;
  const [scale, setScale] = useState(() => {
    try {
      const v = Number(localStorage.getItem(scaleKey));
      // (Above 1: wider than the largest that fits, up to the screen's width.)
      return v >= MIN_SCALE && v <= 3 ? v : 1;
    } catch {
      return 1;
    }
  });
  // The popup, over the tabs it belongs to; typing in it.
  const popupShown = !!popup && (!popupTabs || (!!active && popupTabs.includes(active.id)));
  const [typingIn, setTypingIn] = useState(false);
  useEffect(() => {
    if (!popupShown) setTypingIn(false);
  }, [popupShown]);
  /**
   * Typing in the popup: the keyboard takes half the screen, and a phone's browser keeps the page its
   * size and scrolls it up to show the box (the board half off the top, the move buttons and tab bar
   * above the keyboard). So the screen becomes just what you need: the box and its question at the top,
   * where the keyboard can never cover what you type, and the board under it as big as the rest of the
   * screen above the keyboard allows; everything else (Stockfish, the tabs, the move buttons, the tab
   * bar) goes until you're done.
   */
  const typing = popupShown && typingIn;
  useVisibleViewport(typing);
  const isField = (el: EventTarget | null) => el instanceof HTMLElement && el.matches('textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable]');
  // (from one box to another in it is still typing)
  const blurred = (e: FocusEvent) => isField(e.target) && !(isField(e.relatedTarget) && e.currentTarget.contains(e.relatedTarget as Node)) && setTypingIn(false);
  // The board's size for now: the one chosen. (A popup opening as you step through the moves, e.g. a moment's
  // three whys in game review, doesn't change it: the board jumping at every such move was worse than the box
  // covering part of the tabs. Typing in it, the screen becomes the box and the board, as above.)
  const shown = typing ? 1 : scale;
  const root = useRef<HTMLDivElement>(null);
  const boardBox = useRef<HTMLDivElement>(null);
  // The largest board that fits: the screen's width, or the height left once every other row (header,
  // Stockfish, players, tabs, buttons…) and the smallest tab box have their room — measured, so it
  // follows Stockfish being switched on or off. `left`: the height left for the board with Stockfish's head row in place, however the strip is
  // shown now, so dropping that row (a bigger board) can't flip the choice of bar back.
  const [dims, setDims] = useState<{ left: number; width: number; lines: boolean; headRow: number } | undefined>();
  const headRow = useRef(30);
  const controlsH = useRef(48);
  const stripH = useRef(43);
  // (Typing: the box takes the height it needs, measured like the rows around the board.)
  const paneMin = typing ? 0 : tabs.length > 1 ? 140 : 150;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // (The material row under the board isn't counted: it takes its room from the tabs, so the board never
    // changes size when it opens or folds away.)
    // The move strip's row and the buttons' row aren't measured with the rest: each is counted at its height
    // whether it's under the board or its contents are beside it, so the height left for the board is the same
    // either way. (Counted only while showing, the board's size would depend on where they are, and where they
    // are on the board's size: at the size where they just fit beside it, the two would flip each other back and
    // forth for ever.)
    const ownRow = (k: Element) => k.classList.contains('ps-strip') || k.classList.contains('ps-controls');
    const others = () =>
      ([...el.children] as HTMLElement[]).filter(
        (k) => !k.classList.contains('ps-board-row') && !k.classList.contains('ps-material') && !ownRow(k) && (typing || !k.classList.contains('ps-pane')),
      );
    const outer = (k: HTMLElement) => {
      const st = getComputedStyle(k);
      return k.getBoundingClientRect().height + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
    };
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      // (Gaps only between the rows on screen: typing hides most of them.)
      const rows = [...el.children].filter((k) => getComputedStyle(k).display !== 'none' && !k.classList.contains('ps-material') && !ownRow(k)).length;
      let taken = gap * (rows - 1) + paneMin;
      const showing = (k: HTMLElement | null): k is HTMLElement => !!k && getComputedStyle(k).display !== 'none';
      if (strip) {
        const row = el.querySelector<HTMLElement>(':scope > .ps-strip');
        if (showing(row)) stripH.current = outer(row);
        // (Typing, it's put away.)
        if (!typing) taken += stripH.current + gap;
      } else {
        const buttons = el.querySelector<HTMLElement>(':scope > .ps-controls');
        if (showing(buttons)) controlsH.current = outer(buttons);
        if (buttons ? showing(buttons) : !typing) taken += controlsH.current + gap;
      }
      for (const k of others()) {
        const st = getComputedStyle(k);
        taken += k.getBoundingClientRect().height + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
      }
      const engineTop = el.querySelector(':scope > .ps-engine > .engine-top');
      const lines = !!engineTop?.querySelector(':scope > .engine-lines');
      const head = engineTop?.querySelector<HTMLElement>(':scope > .engine-top-head');
      if (head && lines) headRow.current = head.getBoundingClientRect().height + (parseFloat(getComputedStyle(engineTop!).rowGap) || 0);
      const pad = parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom);
      const left = Math.floor(el.clientHeight - pad - taken - (lines && !head ? headRow.current : 0));
      const width = el.clientWidth;
      const row = headRow.current;
      setDims((d) => (d && d.left === left && d.width === width && d.lines === lines && d.headRow === row ? d : { left, width, lines, headRow: row }));
    };
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const k of el.children) if (ownRow(k) || others().includes(k as HTMLElement)) ro.observe(k);
    };
    // (Rows come and go — the strip's row as it moves beside the board, Stockfish's lines: watched as they come.)
    const mo = new MutationObserver(() => {
      watch();
      measure();
    });
    mo.observe(el, { childList: true });
    watch();
    measure();
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [paneMin, typing, !!head, !!engine, !!top, !!bottom, !!strip]);
  // With Stockfish's lines showing, the bar always goes beside the board (like the Lichess app) and the
  // strip's head row goes: the tabs get that row, and the 24px the board gives up for the bar.
  const side = !typing && !!(dims && evalBar && engine && dims.lines);
  // (Typing, the board may be smaller than usual: it's what's left above the keyboard.)
  const fit =
    dims &&
    Math.max(
      typing ? 120 : 180,
      Math.floor(side ? Math.min(dims.width, dims.left + dims.headRow, (dims.width - SIDE_BAR) / Math.min(shown, 1)) : Math.min(dims.width, dims.left)),
    );
  // Where the screen's height keeps the board narrower than the screen, the grip goes on past "as big as fits"
  // to a board as wide as the screen (less Stockfish's bar beside it, when that's there).
  const most = dims && fit ? Math.max(1, (dims.width - (side ? SIDE_BAR : 0)) / fit) : 1;
  const big = Math.min(shown, most);
  const room = dims && fit ? dims.width - fit * big : 0;
  // A smaller board leaves room beside it: the buttons go there, in a column on your thumb's side.
  const thumbRight = useSettings().thumbRight;
  const barShown = side || (!!evalBar && !engine && room >= 30);
  // The material: at the bar's ends with Stockfish's lines on (the bar is there), else in its row under the board.
  const barMaterial = material && side ? material('bar') : undefined;
  const rowMaterial = material && !side ? material('row') : undefined;
  const besideRoom = room - (barShown ? SIDE_BAR + 6 : 0) - 6;
  const beside = !typing && (strip ? besideRoom >= SIDE_WHEEL : !!controls && besideRoom >= SIDE_BUTTONS);
  const split = beside && !!strip && !!(extras || controls) && besideRoom >= SIDE_SPLIT;
  const saveScale = (v: number) => {
    try {
      localStorage.setItem(scaleKey, String(v));
    } catch {
      /* storage unavailable: just not remembered */
    }
  };
  // What goes beside a smaller board, on your thumb's side: the move strip, upright, with the buttons above it
  // (Chessable / Copy FEN, then + Add line, the one used most, nearest the strip), or else the buttons.
  const side_ = (right: boolean) =>
    strip ? (
      <div className={`ps-side-strip ${right ? 'right' : 'left'}`} style={{ width: SIDE_WHEEL }}>
        {!split && (extras || controls) && (
          <div className="ps-strip-buttons ps-top">
            {extras}
            {controls}
          </div>
        )}
        {strip(true)}
      </div>
    ) : (
      <div className={`ps-side-controls ${right ? 'right' : 'left'}`} style={{ width: Math.min(76, besideRoom) }}>
        {controls}
      </div>
    );
  // With room for both, the buttons in a column of their own on the board's other side, low down (in reach of
  // the thumb reaching across), + Add line at the foot.
  const far = (right: boolean) =>
    split && (
      <div className={`ps-far-buttons ${right ? 'right' : 'left'}`} style={{ width: SIDE_BUTTONS_COL }}>
        {extras}
        {controls}
      </div>
    );
  // Drag the grip: up makes the board smaller, down bigger.
  const resize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = boardBox.current;
    if (!box) return;
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const w0 = box.getBoundingClientRect().width;
    const largest = w0 / big;
    let next = big;
    // Soft stops (detents) where each layout fits best: full size, and with the move strip beside the board
    // (its buttons above it), or with its buttons in a column on the board's other side; free in between.
    const barW = barShown ? SIDE_BAR + 6 : 0;
    const stops = [largest, ...(most > 1 ? [largest * most] : []), ...(strip && dims ? [dims.width - barW - 6 - SIDE_WHEEL, ...(extras || controls ? [dims.width - barW - 6 - SIDE_SPLIT] : [])] : [])];
    const move = (ev: PointerEvent) => {
      next = Math.min(most, Math.max(MIN_SCALE, detent(w0 + ev.clientY - startY, stops) / largest));
      setScale(next);
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      saveScale(next);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  };

  // A tab coming into view shows the move you're on (it couldn't scroll to it while hidden).
  useLayoutEffect(() => {
    const box = pane.current?.querySelector(`[data-tab="${active?.id}"]`);
    revealInBox(box?.querySelector('.ml-move.current, .iv-move.current, .mv.current'));
  }, [active?.id]);

  return (
    <div
      ref={root}
      className={`phone-studio ${tabs.length > 1 ? '' : 'one-tab'} ${typing ? 'typing' : ''} ${className}`}
      style={{ '--ps-scale': big, ...(fit ? { '--ps-fit': `${fit}px` } : {}) } as CSSProperties}
    >
      {head && <div className="ps-head">{head}</div>}
      {engine && (
        <div className="ps-engine">
          <SideEvalBar.Provider value={side}>{engine}</SideEvalBar.Provider>
        </div>
      )}
      {top}
      <div className="ps-board-row">
        {beside && (thumbRight ? far(false) : side_(false))}
        {barShown && (
          <div className="ps-evalbar">
            {barMaterial && <div className="ps-mat top">{barMaterial.top}</div>}
            {evalBar}
            {barMaterial && <div className="ps-mat bottom">{barMaterial.bottom}</div>}
          </div>
        )}
        <div className="ps-board" ref={boardBox}>
          {board}
        </div>
        {beside && (thumbRight ? side_(true) : far(true))}
      </div>
      {bottom}
      {rowMaterial && !typing && (
        <div className="ps-material">
          <div className="ps-material-in">
            <span>{rowMaterial.bottom}</span>
            <span>{rowMaterial.top}</span>
          </div>
        </div>
      )}
      <div
        className="ps-grip"
        onPointerDown={resize}
        onDoubleClick={() => {
          // As big as fits; from there, as wide as the screen (where that's bigger).
          const v = big === 1 && most > 1.01 ? most : 1;
          setScale(v);
          saveScale(v);
        }}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Board size"
        title="Drag to make the board smaller or bigger (double-tap: as big as fits, then as wide as the screen)"
      >
        <span />
      </div>
      {/* (Under the grip, never over it: a swipe along the strip mustn't catch the grip and resize the board.) */}
      {strip && !beside && !typing && (
        <div className={`ps-strip ${thumbRight ? 'right' : 'left'}`}>
          {strip(false)}
          {extras && <div className="ps-strip-buttons ps-extras">{extras}</div>}
          <div className="ps-strip-buttons ps-main">{controls}</div>
        </div>
      )}
      {tabs.length > 1 && (
        <div className="ps-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={t === active} className={`${t.kind ? `k-${t.kind}` : ''} ${t === active ? 'active' : ''}`} onClick={() => choose(t.id)}>
              {t.icon && <span className="ps-icon">{t.icon}</span>}
              <span className="ps-label">{t.label}</span>
              {t.mark}
            </button>
          ))}
        </div>
      )}
      <div className="ps-pane" ref={pane}>
        {tabs.map((t) => (
          <div key={t.id} data-tab={t.id} role="tabpanel" className="ps-tab" hidden={t !== active}>
            {(!t.lazy || t === active) && t.content}
          </div>
        ))}
        {popupShown && (
          <div className="ps-popup" role="dialog" onFocus={(e) => isField(e.target) && setTypingIn(true)} onBlur={blurred}>
            {popup}
          </div>
        )}
      </div>
      {bar && <div className="ps-bar">{bar}</div>}
      {!strip && !beside && !bar && <div className="ps-controls">{controls}</div>}
    </div>
  );
}

/** Of a phone's screen, the share above its keyboard (iPhone portrait, with the bar over the keyboard), when the browser doesn't say. */
const ABOVE_KEYBOARD = 0.55;

/**
 * While on, the part of the screen you can see (the visual viewport: above the keyboard, wherever the
 * browser has scrolled the page to) as CSS variables, --vv-top and --vv-h, for a layout fixed to it.
 * Phone browsers keep the page its full size when the keyboard opens (Safari can't be told otherwise),
 * so this is how to fit what's above the keyboard. Some iPhones don't report the keyboard at all (the
 * visible height stays the whole screen): then a touch screen counts on the usual share above it. Read
 * on every change and a few times a second too (the events don't always come).
 */
function useVisibleViewport(on: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement.style;
    if (!on) return;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    // The screen's height before the keyboard (when you start typing it isn't up yet).
    const full = Math.max(window.innerHeight, vv?.height ?? 0);
    const set = () => {
      const seen = vv?.height ?? window.innerHeight;
      // (A keyboard that's up takes at least a sixth of the screen.)
      const h = seen < full * 0.85 || !touch ? seen : Math.round(full * ABOVE_KEYBOARD);
      root.setProperty('--vv-top', `${vv?.offsetTop ?? 0}px`);
      root.setProperty('--vv-h', `${h}px`);
    };
    set();
    vv?.addEventListener('resize', set);
    vv?.addEventListener('scroll', set);
    const every = setInterval(set, 250);
    return () => {
      clearInterval(every);
      vv?.removeEventListener('resize', set);
      vv?.removeEventListener('scroll', set);
      root.removeProperty('--vv-top');
      root.removeProperty('--vv-h');
    };
  }, [on]);
}
