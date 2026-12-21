import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { pickInOverviewSheet, RepertoireHub } from '../pages/MapPage';
import { ScopeSelect } from './ScopeSelect';
import { openBuilder, type Route } from '../router';
import { ALL_SCOPE, scopeOf, useChaptersAndSets } from '../db/scopes';
import { useSettings } from '../db/settings';

/** A pull faster than this (px per ms) goes through, however short. */
const FLICK = 0.4;
/** Pulled down this far (px), it opens; pushed up this far, it closes. */
const OPEN_PULL = 80;
const CLOSE_PUSH = 50;

/** Asked for from the address (#/repertoire?scope=…): open, for this scope (and the view in `?view=`). */
export interface OverviewRequest {
  scope?: string;
  view?: string;
  /** At its top (where From your games is), wherever it was left. */
  top?: boolean;
  /** Changes with each request, so the same one asked again opens it again. */
  token: string;
}

/** Where a touch may start the pull: not in a field, a menu or the chapter list that opens from the title. */
function pullable(target: Element): boolean {
  return !target.closest('input, select, textarea, [contenteditable="true"], .menu-pop, .modal-backdrop, .chapter-switch-pop');
}

/**
 * Where the pull down starts: the builder's top (the Overview grabber and the header), and Stockfish's lines
 * under it, where a tap plays a line, so there only a clearer pull counts (`STRICT`). Not the board, the move
 * strip or the grip, and not the very top of the screen (the status bar's, where iOS takes the touch: the
 * grabber sits below it).
 */
const PULL_ZONE = '.ov-pull';
const ENGINE_ZONE = '.with-overview > .ps-engine';
/** A pull on the header goes once the finger has moved this far, mostly up or down (|dy| ≥ ratio × |dx|)… */
const LOOSE = { slop: 8, ratio: 1.2 };
/** …and on Stockfish's lines, further and more nearly straight down, so a tap with a wobble still plays its line. */
const STRICT = { slop: 14, ratio: 2 };

/**
 * The phone's Openings overview, above the builder: pull down on the builder's top (its header, with the
 * Overview grabber over it, or Stockfish's lines under it) and it comes down from the top of the screen,
 * following your finger; push its head or its foot (a grabber saying Builder) back up, or tap that foot, and
 * it goes. One page: the whole overview (RepertoireHub) for the builder's chapter or color. The app's tabs
 * show at the foot while it's open. ‹ in the builder opens it too (`open`). (From the top, not a side: iOS's
 * own swipe-back owns the left edge, and its home gesture the foot.)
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
  // The overview's scope: the builder's, or one picked here (a set of chapters, all chapters).
  const [scope, setScope] = useState<string>(request?.scope ?? own);
  const { chapters, collections } = useChaptersAndSets();
  const [view, setView] = useState<string | undefined>(request?.view);
  // Mounted once first shown, then kept (pulling it down again is instant).
  const [shown, setShown] = useState(!!request);
  // While pulling: how far down it is (px, 0…its height), else undefined.
  const [drag, setDrag] = useState<number>();
  const panel = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const lastToken = useRef(request?.token);

  useEffect(() => {
    if (!request || request.token === lastToken.current) return;
    lastToken.current = request.token;
    setScope(request.scope ?? own);
    setView(request.view);
    setOpen(true);
    if (request.top) requestAnimationFrame(() => panel.current?.querySelector('.ov-body')?.scrollTo({ top: 0 }));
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

  // The pull: down on the builder's top (to open), up on the overview's head or foot (to close). Decided by the
  // first few pixels: a mostly up-and-down move the right way is the pull; anything else (a tap on a button there)
  // is left alone.
  useEffect(() => {
    let start: { y: number; x: number; opening: boolean; rule: typeof LOOSE } | null = null;
    let pulling = false;
    let last = { y: 0, t: 0 };
    let speed = 0;
    const height = () => panel.current?.offsetHeight || window.innerHeight;
    const begin = (e: TouchEvent) => {
      start = null;
      if (e.touches.length !== 1) return;
      const target = e.target as Element;
      const zone = openRef.current ? target.closest('.ov-sheet-head, .ov-sheet-foot') : target.closest(`${PULL_ZONE}, ${ENGINE_ZONE}`);
      if (!zone || !pullable(target)) return;
      const t = e.touches[0];
      start = { y: t.clientY, x: t.clientX, opening: !openRef.current, rule: !openRef.current && zone.matches(ENGINE_ZONE) ? STRICT : LOOSE };
      pulling = false;
      last = { y: t.clientY, t: e.timeStamp };
      speed = 0;
      // Only now, for this touch, a listener that can hold the page still: one on every touch would make the
      // browser wait for the app before any scroll starts (the move strip, the tabs), and a busy moment would
      // lose a swipe.
      document.addEventListener('touchmove', move, { capture: true, passive: false });
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const dy = t.clientY - start.y;
      const dx = t.clientX - start.x;
      if (!pulling) {
        const { slop, ratio } = start.rule;
        if (Math.abs(dx) < slop && Math.abs(dy) < slop) return;
        if (Math.abs(dy) < Math.abs(dx) * ratio || (start.opening ? dy < 0 : dy > 0)) {
          start = null;
          return;
        }
        pulling = true;
        setShown(true);
      }
      e.preventDefault();
      speed = (t.clientY - last.y) / Math.max(1, e.timeStamp - last.t);
      last = { y: t.clientY, t: e.timeStamp };
      const h = height();
      setDrag(Math.min(h, Math.max(0, (start.opening ? 0 : h) + dy)));
    };
    const end = (e: TouchEvent) => {
      document.removeEventListener('touchmove', move, { capture: true });
      if (!start || !pulling) {
        start = null;
        return;
      }
      // A pull isn't a tap: no click on the line or the button it started on.
      if (e.cancelable) e.preventDefault();
      // (A short pull is enough: its head is at the top of the screen, where there's little room to push it up.)
      const moved = last.y - start.y;
      setOpen(Math.abs(speed) >= FLICK ? speed > 0 : start.opening ? moved >= OPEN_PULL : moved > -CLOSE_PUSH);
      setDrag(undefined);
      start = null;
    };
    document.addEventListener('touchstart', begin, { capture: true, passive: true });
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
  const h = panel.current?.offsetHeight || (typeof window === 'undefined' ? 800 : window.innerHeight);
  const down = drag ?? (open ? h : 0);
  return (
    <>
      {(open || drag !== undefined) && <div className="ov-dim" style={{ opacity: 0.5 * (down / h) }} onClick={() => setOpen(false)} />}
      <div
        ref={panel}
        className={`ov-sheet ${drag !== undefined ? 'dragging' : ''} ${open ? 'open' : ''}`}
        style={{ transform: drag !== undefined ? `translateY(${drag - h}px)` : open ? 'translateY(0)' : 'translateY(-100%)' }}
        aria-hidden={!open}
        role="dialog"
        aria-label="Overview"
      >
        {/* ‹ then what it's showing, as the builder's top has them. */}
        <div className="ov-sheet-head">
          {back && (
            <button type="button" className="ov-back ghost small" onClick={back.go} title={`Back to ${back.label}`} aria-label={`Back to ${back.label}`}>
              ‹
            </button>
          )}
          {chapters && collections ? <ScopeSelect value={scope} onChange={pickInOverviewSheet} chapters={chapters} collections={collections} /> : <h2>Overview</h2>}
        </div>
        <div className="ov-body">{shown && <RepertoireHub key={scope} route={route} part="all" scope={scope} builder={own} picker={false} />}</div>
        {/* The way back: a grabber saying Builder (as the builder's top says Overview): tap it or push it up. */}
        <div
          className="ov-sheet-foot"
          role="button"
          tabIndex={0}
          aria-label="Back to the builder"
          title="Back to the builder (tap, or push it up)"
          onClick={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            setOpen(false);
          }}
        >
          <span className="ov-grabber" />
          <span className="ov-handle-word">Builder</span>
        </div>
      </div>
    </>
  );
}

/**
 * The builder's top on a phone, as the overview's handle: pull down anywhere on it (or tap its Overview icon, in
 * the middle, or ‹).
 */
export function OverviewPull({ children }: { children: ReactNode }) {
  return <div className="ov-pull">{children}</div>;
}

/** The overview's icon (the builder's top row on a phone): a page of rows, a bar chart's worth of them. */
export const OVERVIEW_ICON = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
    <path d="M7.5 9h9M7.5 12.5h6M7.5 16h3.5" />
  </svg>
);

/**
 * The scope picked in the Overview pane that opened another builder (a set of chapters: its color's), for the
 * new builder's pane to show: the builder's own scope otherwise.
 */
let picked: { builder: string; scope: string } | undefined;

/**
 * The Overview as a pane of the builder's studio (a computer, an iPad): the same page as the phone's pull-down
 * overview, for the builder's chapter or color. Its scope picker opens that builder (a chapter's, or the color's
 * for a color or a set, with the pane on that set; all chapters stays in this builder), keeping your position
 * when that builder has it; links to another overview (`#/repertoire?scope=…&view=…`) do the same in the pane
 * instead of leaving the builder. (Memo: the builder redraws at every move; the overview needn't.)
 */
export const OverviewPane = memo(function OverviewPane({ builder }: { builder: string }) {
  const { chapters, collections } = useChaptersAndSets();
  const settings = useSettings();
  const [scope, setScope] = useState(() => (picked?.builder === builder ? picked.scope : builder));
  // (Taken once: this builder opened another time shows its own scope.)
  useEffect(() => {
    if (picked?.builder === builder) picked = undefined;
  }, [builder]);
  const [view, setView] = useState<{ view: string; token: number }>();
  const pick = (id: string) => {
    const s = id === ALL_SCOPE || !chapters || !collections ? undefined : scopeOf(id, chapters, collections, settings);
    const target = !s ? builder : s.kind === 'chapter' ? s.id : s.color;
    picked = { builder: target, scope: id };
    if (target === builder) setScope(id);
    else openBuilder(target);
  };
  const onClickCapture = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const m = /^#\/repertoire\/?\?(.*)$/.exec((e.target as Element).closest('a[href]')?.getAttribute('href') ?? '');
    if (!m) return;
    const q = new URLSearchParams(m[1]);
    const to = q.get('scope');
    const v = q.get('view');
    if (!to && !v) return;
    e.preventDefault();
    if (v) setView({ view: v, token: Date.now() });
    if (to && to !== scope) pick(to);
  };
  const route: Route = { path: ['repertoire'], query: new URLSearchParams(view ? { view: view.view, t: String(view.token) } : {}) };
  return (
    <div className="ov-pane" onClickCapture={onClickCapture}>
      {/* (No chapter picker of its own: the builder's header above it has one.) */}
      <RepertoireHub key={scope} route={route} part="all" scope={scope} onPick={pick} builder={builder} picker={false} />
    </div>
  );
});
