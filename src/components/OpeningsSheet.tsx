import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { RepertoireHub, type HubPart } from '../pages/MapPage';
import type { Route } from '../router';

/** The sheet's parts, in the bar's order. */
const PARTS: { id: HubPart; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'chapters', label: 'Chapters' },
  { id: 'progress', label: 'Progress' },
];

/** Where the sheet rests: out of sight (just the bar), half the screen, or all of it. */
type Stop = 'closed' | 'half' | 'full';
/** Of the screen's height, the half stop. */
const HALF = 0.56;
/** A drag faster than this (px per ms) goes on to the next stop that way, however short. */
const FLICK = 0.45;

/** Asked for from the address (#/repertoire?scope=…&sheet=…): open on this part, for this scope. */
export interface SheetRequest {
  part: HubPart;
  scope?: string;
  view?: string;
  /** Changes with each request, so the same one asked again opens it again. */
  token: string;
}

/**
 * The phone's Openings overview, under the builder: a slim bar in the home-indicator strip (To do · Chapters ·
 * Progress) that pulls up into a sheet with that part of the overview (RepertoireHub's parts), to half the
 * screen or all of it, by dragging (a flick goes on to the next stop) or tapping a part. Tapping the dim
 * board, dragging it down, Escape or going to another page put it away. ⌂ shows the app's tabs, which the
 * builder hides.
 */
export function OpeningsSheet({ scope: own, request }: { scope: string; request?: SheetRequest }) {
  const [stop, setStop] = useState<Stop>(request ? 'half' : 'closed');
  const [part, setPart] = useState<HubPart>(request?.part ?? 'todo');
  // The overview's scope: the builder's, or one picked in the sheet (a set of chapters, all chapters).
  const [scope, setScope] = useState<string>(request?.scope ?? own);
  const [view, setView] = useState<string | undefined>(request?.view);
  const sheet = useRef<HTMLDivElement>(null);
  // While dragging: the sheet's offset from the top of its full height (px), else undefined (it rests at a stop).
  const [drag, setDrag] = useState<number>();
  const [height, setHeight] = useState(0);
  const lastToken = useRef(request?.token);
  // ⌂: the app's tabs, which the builder hides, shown over the foot of the screen until you pick one or tap away.
  const [nav, setNav] = useState(false);
  useEffect(() => {
    document.body.classList.toggle('os-nav', nav);
  }, [nav]);

  // A new request from the address: open on its part and scope.
  useEffect(() => {
    if (!request || request.token === lastToken.current) return;
    lastToken.current = request.token;
    setPart(request.part);
    setScope(request.scope ?? own);
    setView(request.view);
    setStop((s) => (s === 'closed' ? 'half' : s));
  }, [request, own]);

  // Away: another page (the address's own change — not the builder keeping its place with replaceHash, which
  // sends none), or Escape.
  useEffect(() => {
    const away = () => {
      // (Picking a scope in the sheet goes to an address that asks for it again: it stays open.)
      setNav(false);
      if (/[?&]sheet=/.test(window.location.hash)) return;
      setStop('closed');
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setStop('closed');
      setNav(false);
    };
    window.addEventListener('hashchange', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('hashchange', away);
      window.removeEventListener('keydown', esc);
      document.body.classList.remove('os-nav');
    };
  }, []);

  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const set = () => setHeight(el.offsetHeight);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const half = Math.max(0, Math.round(height - window.innerHeight * HALF));
  const at = (s: Stop) => (s === 'full' ? 0 : s === 'half' ? half : height);
  const offset = drag ?? at(stop);
  const open = stop !== 'closed' || drag !== undefined;

  /**
   * Drag from the bar (or the sheet's head): follow the finger, then rest at the nearest stop, or the next one
   * the way it was flicked. A tap (no drag) on a part opens on it; on the grabber, half or closed.
   */
  const startDrag = (e: ReactPointerEvent<HTMLElement>, tapped?: HubPart) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const from = e.clientY;
    const start = at(stop);
    let moved = false;
    let last = { y: from, t: e.timeStamp };
    let speed = 0;
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - from;
      if (!moved && Math.abs(dy) < 6) return;
      moved = true;
      const dt = Math.max(1, ev.timeStamp - last.t);
      speed = (ev.clientY - last.y) / dt;
      last = { y: ev.clientY, t: ev.timeStamp };
      setDrag(Math.min(height, Math.max(0, start + dy)));
    };
    const end = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      if (!moved) {
        setDrag(undefined);
        if (tapped) {
          setPart(tapped);
          setStop((s) => (s === 'closed' ? 'half' : s === 'half' && part === tapped ? 'closed' : s));
        } else setStop((s) => (s === 'closed' ? 'half' : 'closed'));
        return;
      }
      const y = Math.min(height, Math.max(0, start + ev.clientY - from));
      const stops: Stop[] = ['full', 'half', 'closed'];
      let next: Stop;
      if (Math.abs(speed) >= FLICK) {
        // The next stop the way it was flicked (down: a bigger offset).
        next = speed > 0 ? (stops.find((s) => at(s) > y + 4) ?? 'closed') : ([...stops].reverse().find((s) => at(s) < y - 4) ?? 'full');
      } else next = stops.reduce((a, b) => (Math.abs(at(b) - y) < Math.abs(at(a) - y) ? b : a));
      if (tapped && next !== 'closed') setPart(tapped);
      setStop(next);
      setDrag(undefined);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };

  const tabs = (where: 'bar' | 'head') =>
    PARTS.map((p) => (
      <button
        key={p.id}
        type="button"
        className={`os-part ${open && part === p.id ? 'active' : ''}`}
        onPointerDown={(e) => startDrag(e, p.id)}
        // (Keyboard: Enter / Space.)
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          setPart(p.id);
          setStop((s) => (s === 'closed' ? 'half' : s));
        }}
        aria-pressed={open && part === p.id}
        aria-label={where === 'bar' ? `Openings: ${p.label}` : p.label}
      >
        {p.label}
      </button>
    ));
  const route: Route = { path: ['repertoire'], query: new URLSearchParams(view ? { view } : {}) };

  return (
    <>
      <div className="os-bar" role="toolbar" aria-label="Openings overview">
        <span className="os-pill" aria-hidden="true" onPointerDown={(e) => startDrag(e)} />
        <button type="button" className="os-home" onClick={() => setNav((v) => !v)} title="The app's tabs" aria-label="Show the app's tabs" aria-expanded={nav}>
          ⌂
        </button>
        <div className="os-parts">{tabs('bar')}</div>
      </div>
      {nav && <div className="os-navdim" onClick={() => setNav(false)} />}
      {open && <div className="os-dim" style={{ opacity: height ? 0.55 * (1 - offset / height) : 0 }} onClick={() => setStop('closed')} />}
      <div
        ref={sheet}
        className={`os-sheet ${drag !== undefined ? 'dragging' : ''} ${open ? 'open' : ''}`}
        style={{ transform: `translateY(${height ? `${offset}px` : '100%'})` }}
        aria-hidden={!open}
      >
        <div className="os-head" onPointerDown={(e) => (e.target as HTMLElement).closest('.os-part') ? undefined : startDrag(e)}>
          <span className="os-grabber" aria-hidden="true" />
          <div className="os-parts">{tabs('head')}</div>
        </div>
        <div className="os-body">{open && <RepertoireHub key={`${part}|${scope}`} route={route} part={part} scope={scope} />}</div>
      </div>
    </>
  );
}
