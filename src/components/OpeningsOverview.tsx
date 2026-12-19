import { useEffect, useRef, useState } from 'react';
import { RepertoireHub, type HubPart } from '../pages/MapPage';
import type { Route } from '../router';

/** The overview's parts, in the order of its tabs. */
const PARTS: { id: HubPart; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'chapters', label: 'Chapters' },
  { id: 'progress', label: 'Progress' },
];

/** A swipe faster than this (px per ms) goes through, however short. */
const FLICK = 0.4;

/** Asked for from the address (#/repertoire?scope=…&sheet=…): open on this part, for this scope. */
export interface OverviewRequest {
  part: HubPart;
  scope?: string;
  view?: string;
  /** Changes with each request, so the same one asked again opens it again. */
  token: string;
}

/** Where a touch may start the swipe: not on the board (piece drags), the move strip, the grip, a field or menu, or anything that scrolls sideways. */
function swipeable(target: Element): boolean {
  if (target.closest('.cg-wrap, .mstrip, .ps-grip, input, select, textarea, [contenteditable="true"], .menu-pop, .modal-backdrop, .ps-popup')) return false;
  for (let a: Element | null = target; a && a !== document.body; a = a.parentElement) {
    const ox = getComputedStyle(a).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && a.scrollWidth > a.clientWidth + 1) return false;
  }
  return true;
}

/**
 * The phone's Openings overview, beside the builder: swipe left to right on the builder (anywhere but the board,
 * the move strip and the grip) and it slides in from the left, following your finger; right to left, or Board ›,
 * and it goes. Its tabs are the overview's parts (RepertoireHub's: To do, Chapters, Progress) for the builder's
 * chapter or color; the app's tabs show at the foot while it's open. ‹ in the builder opens it too (`open`).
 */
export function OpeningsOverview({
  scope: own,
  request,
  open: openSignal,
  back,
}: {
  scope: string;
  request?: OverviewRequest;
  /** Bumped by the builder's ‹: open it. */
  open?: number;
  /** The page you came from, if any: a way back to it from here. */
  back?: { label: string; go: () => void };
}) {
  const [open, setOpen] = useState(!!request);
  const [part, setPart] = useState<HubPart>(request?.part ?? 'todo');
  // The overview's scope: the builder's, or one picked here (a set of chapters, all chapters).
  const [scope, setScope] = useState<string>(request?.scope ?? own);
  const [view, setView] = useState<string | undefined>(request?.view);
  // Mounted once first shown, then kept (swiping back to it is instant).
  const [shown, setShown] = useState(!!request);
  // While swiping: how far it's in (px from fully out, 0…width), else undefined.
  const [drag, setDrag] = useState<number>();
  const openRef = useRef(open);
  openRef.current = open;
  const lastToken = useRef(request?.token);

  useEffect(() => {
    if (!request || request.token === lastToken.current) return;
    lastToken.current = request.token;
    setPart(request.part);
    setScope(request.scope ?? own);
    setView(request.view);
    setOpen(true);
  }, [request, own]);
  const lastSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal === lastSignal.current) return;
    lastSignal.current = openSignal;
    setOpen(true);
  }, [openSignal]);
  useEffect(() => {
    if (open) setShown(true);
    document.body.classList.toggle('ov-open', open);
  }, [open]);
  useEffect(() => () => document.body.classList.remove('ov-open'), []);

  // Away: another page (the address's own change — not the builder keeping its place with replaceHash, which sends
  // none), or Escape. (Picking a scope here goes to an address that asks for it again: it stays.)
  useEffect(() => {
    const away = () => !/[?&]sheet=/.test(window.location.hash) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('hashchange', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('hashchange', away);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  // The swipe: on the builder left to right (to open), on the overview right to left (to close). Decided by the first
  // few pixels: a mostly sideways move the right way is the swipe (and the page doesn't scroll); anything else is left alone.
  useEffect(() => {
    let start: { x: number; y: number; opening: boolean } | null = null;
    let sideways = false;
    let last = { x: 0, t: 0 };
    let speed = 0;
    const width = () => window.innerWidth;
    const begin = (e: TouchEvent) => {
      start = null;
      if (e.touches.length !== 1) return;
      const target = e.target as Element;
      const onPanel = !!target.closest('.ov-panel');
      if (openRef.current !== onPanel || !swipeable(target)) return;
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, opening: !openRef.current };
      sideways = false;
      last = { x: t.clientX, t: e.timeStamp };
      speed = 0;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!sideways) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.4 || (start.opening ? dx < 0 : dx > 0)) {
          start = null;
          return;
        }
        sideways = true;
        setShown(true);
      }
      e.preventDefault();
      speed = (t.clientX - last.x) / Math.max(1, e.timeStamp - last.t);
      last = { x: t.clientX, t: e.timeStamp };
      const w = width();
      setDrag(Math.min(w, Math.max(0, (start.opening ? 0 : w) + dx)));
    };
    const end = () => {
      if (!start || !sideways) {
        start = null;
        return;
      }
      const w = width();
      const at = Math.min(w, Math.max(0, (start.opening ? 0 : w) + (last.x - start.x)));
      const toOpen = Math.abs(speed) >= FLICK ? speed > 0 : at > w / 2;
      setOpen(toOpen);
      setDrag(undefined);
      start = null;
    };
    document.addEventListener('touchstart', begin, { capture: true, passive: true });
    document.addEventListener('touchmove', move, { capture: true, passive: false });
    document.addEventListener('touchend', end, { capture: true });
    document.addEventListener('touchcancel', end, { capture: true });
    return () => {
      document.removeEventListener('touchstart', begin, { capture: true });
      document.removeEventListener('touchmove', move, { capture: true });
      document.removeEventListener('touchend', end, { capture: true });
      document.removeEventListener('touchcancel', end, { capture: true });
    };
  }, []);

  const route: Route = { path: ['repertoire'], query: new URLSearchParams(view ? { view } : {}) };
  const w = typeof window === 'undefined' ? 390 : window.innerWidth;
  const inBy = drag ?? (open ? w : 0);
  return (
    <>
      {(open || drag !== undefined) && <div className="ov-dim" style={{ opacity: 0.5 * (inBy / w) }} onClick={() => setOpen(false)} />}
      <div
        className={`ov-panel ${drag !== undefined ? 'dragging' : ''} ${open ? 'open' : ''}`}
        style={{ transform: drag !== undefined ? `translateX(${drag - w}px)` : open ? 'translateX(0)' : 'translateX(-100%)' }}
        aria-hidden={!open}
      >
        <div className="ov-head">
          {back ? (
            <button type="button" className="ov-back ghost small" onClick={back.go} title={`Back to ${back.label}`}>
              ‹ {back.label}
            </button>
          ) : (
            <h2>Openings</h2>
          )}
          <span className="spacer" />
          <button type="button" className="ov-to-board small" onClick={() => setOpen(false)} title="Back to the board (or swipe right to left)">
            Board ›
          </button>
        </div>
        <div className="ov-parts" role="tablist">
          {PARTS.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={part === p.id} className={`ov-part ${part === p.id ? 'active' : ''}`} onClick={() => setPart(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="ov-body">{shown && <RepertoireHub key={`${part}|${scope}`} route={route} part={part} scope={scope} />}</div>
      </div>
    </>
  );
}
