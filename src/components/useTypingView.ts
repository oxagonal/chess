/**
 * Typing on a phone, wherever a board is on the page: the keyboard takes half the screen and the browser scrolls
 * the page to the box, the board half off the top. So, as in the game review's questions (PhoneStudio `typing`), the
 * screen becomes just what you need: the box with its question at the top, where the keyboard never covers it, and
 * the board under it as big as the rest of the screen above the keyboard allows. Everything else is back when you're
 * done. A page without a board stays as it is: the browser scrolls its box into view.
 *
 * Nothing is moved in the page (React owns it): the box's group and the board are marked, and styles.css
 * ([data-typing]) fixes the two to the screen and hides the rest. What comes along with a box is the nearest
 * [data-typing-with] around it (its question, its Save button), less any [data-typing-hide] in it; without one, just
 * the box. PhoneStudio's popup has its own layout for this.
 */
import { useEffect } from 'react';
import { PHONE_QUERY } from '../hooks';

/** Of a phone's screen, the share above its keyboard (iPhone portrait, with the bar over the keyboard), when the browser doesn't say. */
const ABOVE_KEYBOARD = 0.55;

/**
 * The part of the screen you can see (the visual viewport: above the keyboard, wherever the browser has scrolled
 * the page to) as CSS variables, --vv-top and --vv-h, for a layout fixed to it, until stopped. Phone browsers keep
 * the page its full size when the keyboard opens (Safari can't be told otherwise), so this is how to fit what's
 * above the keyboard. Some iPhones don't report the keyboard at all (the visible height stays the whole screen):
 * then a touch screen counts on the usual share above it. Read on every change and a few times a second too (the
 * events don't always come). `onSet`: the height, each time.
 */
export function watchVisibleViewport(onSet?: (height: number) => void): () => void {
  const vv = window.visualViewport;
  const root = document.documentElement.style;
  const touch = window.matchMedia('(pointer: coarse)').matches;
  // The screen's height before the keyboard (when you start typing it isn't up yet).
  const full = Math.max(window.innerHeight, vv?.height ?? 0);
  const set = () => {
    const seen = vv?.height ?? window.innerHeight;
    // (A keyboard that's up takes at least a sixth of the screen.)
    const h = seen < full * 0.85 || !touch ? seen : Math.round(full * ABOVE_KEYBOARD);
    root.setProperty('--vv-top', `${vv?.offsetTop ?? 0}px`);
    root.setProperty('--vv-h', `${h}px`);
    onSet?.(h);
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
}

export function useVisibleViewport(on: boolean) {
  useEffect(() => (on ? watchVisibleViewport() : undefined), [on]);
}

/** A board to write beside, not a small picture of one. */
const REAL_BOARD = 200;
/** How long after a tap a box that takes the cursor counts as tapped (a note opened to edit it). */
const TAP = 700;

const isBox = (el: EventTarget | null): el is HTMLTextAreaElement | HTMLInputElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search)$/.test(el.type) && !!el.closest('[data-typing-with]'));

const groupOf = (el: HTMLElement): HTMLElement => el.closest<HTMLElement>('[data-typing-with]') ?? el.closest<HTMLElement>('.note-input') ?? el;

/** The board the box is about: the one nearest to it in the page, the biggest where there are several. */
function boardFor(group: HTMLElement): HTMLElement | undefined {
  for (let near = group.parentElement; near; near = near.parentElement) {
    let best: HTMLElement | undefined;
    for (const b of near.querySelectorAll<HTMLElement>('.board-wrap')) {
      if (group.contains(b) || b.offsetWidth < REAL_BOARD || !b.checkVisibility()) continue;
      if (!best || b.offsetWidth > best.offsetWidth) best = b;
    }
    if (best) return best;
  }
  return undefined;
}

/** Makes the screen the box and its board; returns what puts everything back (undefined: no board to write beside). */
function open(group: HTMLElement, gone: () => void): (() => void) | undefined {
  const board = boardFor(group);
  if (!board) return undefined;
  const root = document.documentElement;
  // A box fixed to the screen is fixed to the nearest of these around it instead (a container, a transform…), so
  // the ones around the two let go for now. And each scrolls back to where it was afterwards.
  const around = new Map<HTMLElement, number>();
  for (const el of [group, board]) for (let x = el.parentElement; x && x !== root; x = x.parentElement) around.set(x, x.scrollTop);
  const y = window.scrollY;
  group.dataset.typingPart = 'box';
  board.dataset.typingPart = 'board';
  for (const x of around.keys()) x.dataset.typingAround = '';
  root.dataset.typing = '';
  const fit = () => {
    if (!group.isConnected || !board.isConnected) return gone();
    root.style.setProperty('--ty-box', `${group.offsetHeight}px`);
  };
  const stop = watchVisibleViewport(fit);
  const ro = new ResizeObserver(fit);
  ro.observe(group);
  // (Chessground keeps where its board is until something scrolls.)
  const moved = () => document.dispatchEvent(new Event('scroll'));
  moved();
  return () => {
    ro.disconnect();
    stop();
    delete root.dataset.typing;
    root.style.removeProperty('--ty-box');
    delete group.dataset.typingPart;
    delete board.dataset.typingPart;
    for (const [x, top] of around) {
      delete x.dataset.typingAround;
      if (x.scrollTop !== top) x.scrollTop = top;
    }
    if (window.scrollY !== y) window.scrollTo(0, y);
    moved();
  };
}

export function useTypingView() {
  useEffect(() => {
    const phone = window.matchMedia(PHONE_QUERY);
    let at: { group: HTMLElement; close: () => void } | undefined;
    let tapped: { at: number; group?: HTMLElement; note: boolean } = { at: 0, note: false };
    let pressing = false;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      clearTimeout(leaving);
      at?.close();
      at = undefined;
    };
    const enter = (box: HTMLElement) => {
      if (!phone.matches || box.closest('.ps-popup')) return;
      clearTimeout(leaving);
      const group = groupOf(box);
      if (at?.group === group) return;
      close();
      const shut = open(group, () => (leaving = setTimeout(close)));
      if (shut) at = { group, close: shut };
    };
    const down = (e: PointerEvent) => {
      pressing = true;
      const el = e.target instanceof HTMLElement ? e.target : undefined;
      tapped = { at: performance.now(), group: el && groupOf(el), note: !!el?.closest('.note-view') };
    };
    const up = () => {
      pressing = false;
    };
    const focused = (e: FocusEvent) => {
      if (!isBox(e.target)) return;
      // Only a box you tapped (or already typing in another): one that takes the cursor by itself, after a move on
      // the board say, doesn't change the screen until you tap it or type in it. A phone doesn't open the keyboard for it either.
      const group = groupOf(e.target);
      const now = performance.now() - tapped.at < TAP;
      if (at || (now && (tapped.note || (tapped.group && group.contains(tapped.group))))) enter(e.target);
    };
    const typed = (e: Event) => {
      if (isBox(e.target) && e.target === document.activeElement) enter(e.target);
    };
    const left = () => {
      if (!at) return;
      clearTimeout(leaving);
      // (A tap on a button beside the box takes the cursor away first: the button stays where it is until it's pressed.)
      const wait = () => {
        if (pressing) return void (leaving = setTimeout(wait, 60));
        const el = document.activeElement;
        if (!isBox(el) || groupOf(el) !== at?.group) close();
      };
      leaving = setTimeout(wait, 60);
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    document.addEventListener('focusin', focused);
    document.addEventListener('focusout', left);
    document.addEventListener('click', typed);
    document.addEventListener('input', typed);
    phone.addEventListener('change', close);
    window.addEventListener('hashchange', close);
    return () => {
      close();
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      document.removeEventListener('focusin', focused);
      document.removeEventListener('focusout', left);
      document.removeEventListener('click', typed);
      document.removeEventListener('input', typed);
      phone.removeEventListener('change', close);
      window.removeEventListener('hashchange', close);
    };
  }, []);
}
