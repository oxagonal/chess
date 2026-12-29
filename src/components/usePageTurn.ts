/**
 * A page you've been to is there in the next frame when you go back to it: how it looked, while the page itself is drawn
 * behind it, out of sight, and takes its place once its numbers are in (about a tenth of a second). Drawn from nothing,
 * a page showed up after two to five frames and filled in for a while after that.
 *
 * What's shown meanwhile is a copy of the page's elements, made when it had last settled: a press on it brings the page
 * itself forward and goes to the same button or link there.
 */
import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { cameBack, changedInPlace, type Route } from '../router';
import { canKeep, copyOf, dropCopy, isLive, keepCopy, keepPlace, loadCopies, pathOf, scrollLists } from '../services/pageCopies';

/** Nothing on the page has changed for this long: its numbers are in. */
const QUIET_MS = 120;
/** The page itself comes forward by now, whatever still moves on it. */
const LATEST_MS = 600;
/** Nothing has changed for this long: a good moment to copy it. */
const COPY_AFTER_MS = 200;
/** You've stopped scrolling. */
const STILL_MS = 120;
/** And again after a later change, each time after twice as long: this many times a visit. */
const MOST_COPIES = 5;
/** A builder or a review with Stockfish at work is never quiet: copied after this long all the same. */
const LIVE_COPY_MS = 1500;
/** When the last start's copies are read in: after the first page has its data. */
const LOAD_AFTER_MS = 800;

/** Calls back once `el` hasn't changed for `quiet` ms (or `latest` ms from now); returns what calls it off. Nothing on it yet isn't quiet: it's still coming. */
function whenQuiet(el: Element, quiet: number, latest: number | undefined, then: () => void): () => void {
  const done = () => {
    stop();
    then();
  };
  const settled = () => {
    if (el.childElementCount) done();
  };
  let timer = setTimeout(settled, quiet);
  const seen = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(settled, quiet);
  });
  const last = latest === undefined ? undefined : setTimeout(done, latest);
  const stop = () => {
    seen.disconnect();
    clearTimeout(timer);
    clearTimeout(last);
  };
  seen.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
  return stop;
}

const PRESSABLE = 'a, button, summary, label, input, select, textarea, [role="button"], [role="tab"]';
/**
 * What was pressed on the copy, pressed on the page: the element with the same words in the same place (nothing, when
 * the page has changed there).
 */
function samePress(on: Element): Press | undefined {
  // (A game's row takes the press itself, as does whatever else isn't a button.)
  const el = on.closest<HTMLElement>(PRESSABLE) ?? (on as HTMLElement);
  if (!el.closest('.page-copy > *')) return undefined;
  const at = el.getBoundingClientRect();
  return (page) => {
    const same = [...page.querySelectorAll<HTMLElement>(el.tagName)].filter(
      (x) => x.className === el.className && x.textContent === el.textContent && x.getAttribute('aria-label') === el.getAttribute('aria-label'),
    );
    const its = same.length < 2 ? same[0] : same.find((x) => Math.hypot(x.getBoundingClientRect().left - at.left, x.getBoundingClientRect().top - at.top) < at.height / 2);
    return its;
  };
}
/** Finds on the page itself what was pressed on its copy, once it's there. */
type Press = (page: Element) => HTMLElement | undefined;

const idle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 1000 }) : setTimeout(f, 0));

interface Turn {
  path: string;
  /** Brings the page itself forward. */
  end: () => void;
  /** The page itself is there, behind the copy: it comes forward once it's quiet. */
  drawn: () => void;
  /** Something was pressed on the copy: the page comes forward as soon as it has it, and it's pressed there. */
  press: () => void;
  isDrawn?: boolean;
}

export interface PageTurn {
  /** The address the page itself is drawn at: a moment behind the bar's when a copy goes first. */
  page: Route;
  /** Where the page is drawn, and where its copy is shown. */
  main: RefObject<HTMLElement | null>;
  copy: RefObject<HTMLDivElement | null>;
  onCopyPress: (e: MouseEvent) => void;
}

export function usePageTurn(route: Route): PageTurn {
  const main = useRef<HTMLElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(route);
  // Going to another page, one there's a copy of: the page you're on stays as it is (out of sight) until the copy is up.
  /** The page has changed since it was last copied. */
  const changed = useRef(true);
  const first = useMemo(() => {
    if (pathOf(route) === pathOf(page) || changedInPlace()) return undefined;
    const its = copyOf(route, cameBack());
    // (A builder or a review is kept as you leave it: now, when there's nothing to show meanwhile and it's gone after this.)
    if (!its && isLive(page) && changed.current && main.current) keepCopy(main.current, [page], true);
    return its;
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps
  if (route !== page && !first) setPage(route);
  /** The turn going on. */
  const turn = useRef<Turn | undefined>(undefined);
  /** What was pressed on the copy, to press on the page itself. */
  const pressed = useRef<Press | undefined>(undefined);
  const now = useRef(route);
  now.current = route;

  useLayoutEffect(() => {
    // (An address the new page has changed in place, as Openings does on a phone: the same turn goes on.)
    if (turn.current && changedInPlace()) turn.current.path = pathOf(route);
    if (turn.current && turn.current.path !== pathOf(route)) turn.current.end();
    const back = main.current;
    const front = copy.current;
    if (!first || !back || !front) return;
    front.replaceChildren(...first.nodes);
    front.hidden = false;
    back.dataset.turn = 'away';
    back.style.top = `${front.offsetTop}px`;
    window.scrollTo(0, first.top);
    scrollLists(front);
    let stop = () => {};
    const end = () => {
      stop();
      turn.current = undefined;
      delete back.dataset.turn;
      back.style.top = '';
      const on = pressed.current;
      pressed.current = undefined;
      front.hidden = true;
      front.replaceChildren();
      const its = pathOf(now.current) === t.path ? on?.(back) : undefined;
      its?.focus({ preventScroll: true });
      its?.click();
    };
    const t: Turn = {
      path: pathOf(route),
      end,
      drawn: () => {
        t.isDrawn = true;
        stop = whenQuiet(back, QUIET_MS, LATEST_MS, end);
        t.press();
      },
      // (As soon as it's there to be pressed, however much else is still coming in.)
      press: () => {
        if (!t.isDrawn || !pressed.current) return;
        if (pressed.current(back)) return end();
        stop();
        const seen = new MutationObserver(() => pressed.current?.(back) && end());
        seen.observe(back, { childList: true, subtree: true, characterData: true });
        const last = setTimeout(end, LATEST_MS);
        stop = () => {
          seen.disconnect();
          clearTimeout(last);
        };
      },
    };
    turn.current = t;
    // (Once that frame is on the screen.)
    const frame = requestAnimationFrame(() => {
      const next = setTimeout(() => {
        // (A builder or a review is kept as you leave it.)
        if (isLive(page) && changed.current) keepCopy(back, [page], true);
        back.dataset.turn = 'behind';
        startTransition(() => setPage(route));
      });
      stop = () => clearTimeout(next);
    });
    stop = () => cancelAnimationFrame(frame);
  }, [route, first]);

  // (Before the next effect in the same pass: the page's own first look is on the way.)
  useLayoutEffect(() => {
    if (turn.current?.path === pathOf(page) && !turn.current.isDrawn) turn.current.drawn();
  }, [page]);

  // The page has settled: copied for the next time you come to it, and again when more has come in, until you press
  // something on it (what you open there is closed again the next time).
  const from = useRef(route);
  /** Something was pressed on it since it was opened: another screen of it, which its first address doesn't open. */
  const pressedOn = useRef(false);
  if (route !== from.current && (pathOf(route) !== pathOf(from.current) || !changedInPlace())) {
    from.current = route;
    pressedOn.current = false;
  }
  useLayoutEffect(() => {
    const back = main.current;
    if (!back || !canKeep(page)) return;
    const opened = from.current;
    changed.current = true;
    let copied = 0;
    let stop = () => {};
    /** Which watch is on: one called off mustn't go on when its idle moment comes. */
    let on = 0;
    const off = () => {
      stop();
      on++;
    };
    const copyIt = () => {
      if (turn.current || !back.isConnected || now.current !== page) return;
      // (By the address it was opened at too, when it has made that one more exact.)
      keepCopy(back, pathOf(opened) === pathOf(page) && !isLive(page) && !pressedOn.current ? [page, opened] : [page]);
      changed.current = false;
    };
    const watch = (soonest: number) => {
      const mine = ++on;
      stop = whenQuiet(back, soonest, isLive(page) && copied ? LIVE_COPY_MS : undefined, () => {
        idle(() => {
          if (mine !== on) return;
          copyIt();
          if (++copied >= MOST_COPIES) {
            changed.current = true;
            return;
          }
          const more = new MutationObserver(() => {
            more.disconnect();
            changed.current = true;
            watch(COPY_AFTER_MS * 2 ** copied);
          });
          more.observe(back, { childList: true, subtree: true, characterData: true });
          stop = () => more.disconnect();
        });
      });
    };
    const over = () => {
      off();
      pressedOn.current = true;
      // (A builder or a review stays as you leave it: copied again once what you did there has settled.)
      if (isLive(page) && now.current === page) {
        changed.current = true;
        dropCopy(page);
        copied = 0;
        watch(COPY_AFTER_MS);
        return;
      }
      back.removeEventListener('click', over, true);
      window.removeEventListener('keydown', over, true);
    };
    back.addEventListener('click', over, true);
    window.addEventListener('keydown', over, true);
    watch(COPY_AFTER_MS);
    // Where you've scrolled to, for the way back.
    let still: ReturnType<typeof setTimeout> | undefined;
    const here = () => !turn.current && now.current === page;
    const onScroll = () => {
      if (!here()) return;
      keepPlace(undefined, page);
      clearTimeout(still);
      still = setTimeout(() => here() && keepPlace(back, page), STILL_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      off();
      back.removeEventListener('click', over, true);
      window.removeEventListener('keydown', over, true);
      clearTimeout(still);
      window.removeEventListener('scroll', onScroll);
    };
  }, [page]);

  // The copies of an earlier start, once the first page has had its time.
  useEffect(() => {
    const t = setTimeout(() => idle(() => void loadCopies()), LOAD_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  const onCopyPress = (e: MouseEvent) => {
    // (Opened in a new tab: the link does that by itself.)
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    pressed.current = samePress(e.target as Element);
    turn.current?.press();
  };
  return { page: first && route !== page ? page : route, main, copy, onCopyPress };
}
