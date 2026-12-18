/**
 * The map of your lines (lib/linesMap): the whole repertoire as rows of bars, a column per move, each bar as
 * tall as how often you meet the position. Clicking a bar zooms in (its branch fills the height, sliding
 * over); the trail above goes back out. Bars too thin to see are grouped ("+5"); common replies you don't
 * answer and missing moves of yours show as red holes, other move orders into a position as gold joins.
 * Pointing at a bar (tapping it) shows its position beside the map, lights its way there and dims the rest.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RepGraph } from '../lib/graph';
import { compactLine, posFromFen, START_KEY, type Color } from '../lib/chess';
import { cardIdOf } from '../lib/chapters';
import { oneIn, oneInShort } from '../lib/coverage';
import { STRENGTH_LABEL, strengthOf, type Strength } from '../lib/map';
import { familiesFrom, linesMapLayout, pathTo, type MapNode } from '../lib/linesMap';
import type { CoverageGap, CoverageNode, ReviewCard } from '../lib/types';
import { PHONE_QUERY, useMediaQuery } from '../hooks';
import { MiniBoard } from './MiniBoard';

const HUES = ['#6aa9e9', '#e9c46a', '#7cc47f', '#e07ab8', '#4fc1b4', '#f08a4b', '#a98bf5', '#cfc9bf'];
/** The trunk, before the lines split up. */
const TRUNK = '#bdb6aa';
const STRENGTH_COLOR: Record<Strength, string> = { new: '#6a655d', lapsed: 'var(--bad)', learning: 'var(--str-learning)', growing: 'var(--str-growing)', solid: 'var(--str-solid)' };
const HEAD = 26;
const LEFT = 6;
/** Bars thinner than this are grouped. */
const MIN_BAR = 6;
const ZOOM_MS = 420;

interface View {
  y0: number;
  y1: number;
  /** The depth of the bar zoomed into (its moves are the first column). */
  d: number;
}
type Bar = { kind: 'node'; n: MapNode } | { kind: 'more'; parent: MapNode; y0: number; y1: number; count: number; holes: boolean };

export function LinesMap({
  graph,
  prob,
  gaps,
  unanswered,
  cards,
  orientation,
  onOpen,
  select,
}: {
  graph: RepGraph;
  prob?: (key: string) => number | undefined;
  gaps?: readonly CoverageGap[];
  unanswered?: readonly CoverageNode[];
  cards?: ReadonlyMap<string, ReviewCard>;
  orientation: Color;
  onOpen: (sans: string[]) => void;
  /** A position to show first (where you came from in the builder). */
  select?: string;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const COL = phone ? 60 : 78;
  const map = useMemo(() => linesMapLayout(graph, { prob, gaps, unanswered }), [graph, prob, gaps, unanswered]);
  const node = (id: string | undefined) => (id ? map.nodes.get(id) : undefined);
  // Opened from the builder: zoomed in on the position you were on.
  const startAt = useMemo(() => {
    const n = select ? map.nodes.get(select) : undefined;
    if (!n) return map.root;
    return n.kids.length ? n : (node(n.parent) ?? map.root);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, select]);
  const [focus, setFocus] = useState(startAt.id);
  const [view, setView] = useState<View>({ y0: startAt.y0, y1: startAt.y1, d: startAt.depth });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [picked, setPicked] = useState<string | undefined>(select && map.nodes.has(select) ? select : undefined);
  const [hover, setHover] = useState<string>();
  const [colorBy, setColorBy] = useState<'opening' | 'memory'>('opening');
  // A new map (another scope, the lines changed) without the bar zoomed into: back to the start.
  useEffect(() => {
    if (map.nodes.has(focus)) return;
    setFocus(map.root.id);
    setView({ y0: 0, y1: 1, d: 0 });
  }, [map, focus]);

  // The size: as wide as the page (wider, and it scrolls sideways, when the lines go deep), a good part of the screen tall.
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  const [height, setHeight] = useState(560);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const size = () => {
      setWidth(el.clientWidth || 760);
      setHeight(Math.round(Math.max(phone ? 360 : 440, Math.min(window.innerHeight * (phone ? 0.62 : 0.72), phone ? 640 : 780))));
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone]);

  const anim = useRef(0);
  useEffect(() => () => cancelAnimationFrame(anim.current), []);
  /** Zoom to a bar (or to part of one: a group of thin bars), sliding over. */
  const goTo = (id: string, part?: { y0: number; y1: number }) => {
    const n = node(id);
    if (!n) return;
    setFocus(id);
    const from = viewRef.current;
    const to: View = { y0: part?.y0 ?? n.y0, y1: part?.y1 ?? n.y1, d: n.depth };
    cancelAnimationFrame(anim.current);
    wrap.current?.scrollTo({ left: 0, behavior: 'smooth' });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(to);
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ZOOM_MS);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const mix = (a: number, b: number) => a + (b - a) * e;
      setView({ y0: mix(from.y0, to.y0), y1: mix(from.y1, to.y1), d: mix(from.d, to.d) });
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  const focusNode = node(focus) ?? map.root;
  const backOut = () => focusNode.parent && goTo(focusNode.parent);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (focusNode.parent) {
        e.preventDefault();
        goTo(focusNode.parent);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const families = useMemo(() => familiesFrom(map, focus), [map, focus]);
  const fromStart = graph.root === START_KEY;
  /** The move as written: "4.Ba4" for White's (from the start), else just the move. */
  const moveText = (n: MapNode) => {
    const i = n.depth - 1;
    return fromStart && i % 2 === 0 && n.san ? `${i / 2 + 1}.${n.san}` : (n.san ?? '');
  };
  const strength = (n: MapNode): Strength | undefined => {
    if (!n.mine || !n.parent || !n.san || n.kind !== 'move') return undefined;
    const c = cards?.get(cardIdOf({ fromKey: node(n.parent)!.key, san: n.san }));
    return c ? strengthOf(c) : 'new';
  };
  const fill = (n: MapNode) => {
    if (colorBy === 'memory') return n.mine ? STRENGTH_COLOR[strength(n) ?? 'new'] : '#8d877d';
    const f = families.get(n.id);
    return f === undefined ? TRUNK : HUES[f % HUES.length];
  };

  // Geometry of the view.
  const inner = height - HEAD - 6;
  const sy = (y: number) => HEAD + ((y - view.y0) / Math.max(1e-9, view.y1 - view.y0)) * inner;
  const sx = (depth: number) => LEFT + (depth - view.d - 1) * COL;
  const columns = Math.max(1, focusNode.last - focusNode.depth);
  const svgWidth = Math.max(width, LEFT + columns * COL + 10);

  // The bars in view: from the start of the map down, the ones on screen, with the thin ones grouped.
  const bars: Bar[] = [];
  const visit = (n: MapNode) => {
    let more: Extract<Bar, { kind: 'more' }> | undefined;
    const flush = () => {
      if (more) bars.push(more);
      more = undefined;
    };
    for (const id of n.kids) {
      const c = map.nodes.get(id)!;
      const top = sy(c.y0);
      const bottom = sy(c.y1);
      if (bottom < HEAD - 1 || top > height) {
        flush();
        continue;
      }
      if (bottom - top < MIN_BAR) {
        if (!more) more = { kind: 'more', parent: n, y0: c.y0, y1: c.y1, count: 0, holes: false };
        more.y1 = c.y1;
        more.count++;
        more.holes ||= c.kind === 'hole' || c.kind === 'unanswered';
        continue;
      }
      flush();
      if (sx(c.depth) + COL > LEFT - 1 && sx(c.depth) < svgWidth) bars.push({ kind: 'node', n: c });
      if (c.kind === 'move') visit(c);
    }
    flush();
  };
  visit(map.root);

  // What's in view on the card: what you point at, else what you picked.
  const shown = node(hover) ?? node(picked);
  const lit = useMemo(() => new Set(shown ? pathTo(map, shown.id).map((n) => n.id) : []), [map, shown]);
  const dim = !!node(hover);
  const act = (b: Bar) => {
    if (b.kind === 'more') return goTo(b.parent.id, { y0: b.y0, y1: b.y1 });
    const n = b.n;
    if (n.kind === 'joins') {
      // Over to where that move order leads.
      const to = node(n.key);
      if (!to) return;
      setPicked(to.id);
      return goTo(to.kids.length ? to.id : (to.parent ?? map.root.id));
    }
    setPicked(n.id);
    if (n.kind === 'move' && n.kids.length) goTo(n.id);
  };

  const trail = pathTo(map, focus);
  const posShown = shown ? posFromFen(shown.key) : undefined;
  const ways = shown && shown.kind === 'move' ? (map.ways.get(shown.key) ?? []).filter((w) => w.from !== shown.parent) : [];
  const meet = (n: MapNode) => (n.prob ? `you meet it in ${oneIn(n.prob)} games` : undefined);

  const label = (b: Extract<Bar, { kind: 'node' }>, x: number, top: number, h: number): ReactNode => {
    const n = b.n;
    if (h < 15 || COL < 40) return null;
    const y = top + Math.min(h / 2 + 4, 16);
    const main =
      n.kind === 'joins' ? `↪ ${n.san}` : n.kind === 'hole' ? `${n.san}?` : n.kind === 'unanswered' ? 'your move?' : moveText(n);
    const sub = h >= 32 && n.kind === 'move' ? (map.byProb ? (n.prob && n.prob < 0.95 ? `1 in ${oneInShort(n.prob)}` : '') : `${n.lines} line${n.lines === 1 ? '' : 's'}`) : n.kind === 'joins' && h >= 32 ? 'joins' : '';
    return (
      <>
        <text x={x + 7} y={y} className="lm-t">
          {main}
        </text>
        {sub && (
          <text x={x + 7} y={y + 14} className="lm-t sub">
            {sub}
          </text>
        )}
      </>
    );
  };

  return (
    <div className="lines-map">
      <div className="lm-chart">
        <div className="row lm-controls">
          <div className="lm-trail" aria-label="Where the map is zoomed in">
            {trail.map((n, i) => (
              <button key={n.id} className={`lm-crumb ${i === trail.length - 1 ? 'here' : ''}`} onClick={() => goTo(n.id)} disabled={i === trail.length - 1}>
                {i === 0 ? (fromStart ? 'Start' : 'The chapter’s start') : moveText(n)}
              </button>
            ))}
          </div>
          <span className="spacer" />
          <div className="segmented" role="group" aria-label="Color by">
            <button className={`small ${colorBy === 'opening' ? 'active' : ''}`} onClick={() => setColorBy('opening')}>
              By opening
            </button>
            <button className={`small ${colorBy === 'memory' ? 'active' : ''}`} onClick={() => setColorBy('memory')}>
              How well you know it
            </button>
          </div>
        </div>
        <div className="lm-scroll" ref={wrap}>
          <svg width={svgWidth} height={height} viewBox={`0 0 ${svgWidth} ${height}`} role="img" aria-label="A map of your lines" onPointerLeave={() => setHover(undefined)}>
            <defs>
              <linearGradient id="lm-bg" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="rgba(255,255,255,0.045)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0.005)" />
              </linearGradient>
              <linearGradient id="lm-sheen" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
                <stop offset="45%" stopColor="rgba(255,255,255,0.06)" />
                <stop offset="100%" stopColor="rgba(0,0,0,0.12)" />
              </linearGradient>
              <pattern id="lm-hole" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="7" height="7" fill="#3a1d1b" />
                <line x1="0" y1="0" x2="0" y2="7" stroke="#e0605a" strokeWidth="2.4" />
              </pattern>
              <filter id="lm-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3.5" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <clipPath id="lm-clip">
                <rect x={LEFT} y={HEAD - 2} width={svgWidth - LEFT} height={height - HEAD + 2} />
              </clipPath>
              <clipPath id="lm-clip-cols">
                <rect x={LEFT} y={0} width={svgWidth - LEFT} height={height} />
              </clipPath>
            </defs>
            <rect width={svgWidth} height={height} rx="12" fill="url(#lm-bg)" />
            {/* A faint stripe down your columns, and each column's move above it. */}
            {Array.from({ length: columns + 2 }, (_, c) => Math.floor(view.d) + 1 + c).map((depth) => {
              const x = sx(depth);
              if (x + COL < LEFT || x > svgWidth) return null;
              const i = depth - 1;
              const white = fromStart ? i % 2 === 0 : (depth % 2 === 1) === (orientation === 'white');
              const mineCol = white === (orientation === 'white');
              return (
                <g key={depth} clipPath="url(#lm-clip-cols)">
                  {mineCol && <rect x={x} y={HEAD - 4} width={COL} height={height - HEAD + 4} className="lm-stripe" />}
                  <text x={x + 7} y={17} className={`lm-head ${mineCol ? 'mine' : ''}`}>
                    {fromStart ? (white ? `${i / 2 + 1}. White` : `${(i + 1) / 2}… Black`) : white ? 'White' : 'Black'}
                  </text>
                </g>
              );
            })}
            <g clipPath="url(#lm-clip)" className={dim ? 'lm-dim' : ''}>
              {bars.map((b) => {
                if (b.kind === 'more') {
                  const x = sx(b.parent.depth + 1);
                  const top = Math.max(HEAD, sy(b.y0));
                  const h = Math.min(height, sy(b.y1)) - top;
                  return (
                    <g key={`more:${b.parent.id}:${b.y0}`} className="lm-bar more" onClick={() => act(b)}>
                      <title>{`${b.count} more, too rare to show here: click to zoom in`}</title>
                      <rect x={x + 1} y={top + 0.5} width={COL - 2} height={Math.max(1, h - 1)} rx={Math.min(3, h / 2)} className={b.holes ? 'holes' : ''} />
                      {h >= 13 && (
                        <text x={x + 7} y={top + Math.min(h / 2 + 4, 16)} className="lm-t faint">
                          +{b.count}
                        </text>
                      )}
                    </g>
                  );
                }
                const n = b.n;
                const x = sx(n.depth);
                const top = Math.max(HEAD - 1, sy(n.y0));
                const h = Math.min(height + 1, sy(n.y1)) - top;
                const on = lit.has(n.id);
                const cls = `lm-bar ${n.kind} ${n.mine ? 'mine' : 'theirs'} ${on ? 'on' : ''} ${dim && !on ? 'faded' : ''} ${shown?.id === n.id ? 'shown' : ''}`;
                const r = Math.min(3, h / 2);
                return (
                  <g key={n.id} className={cls} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(n.id)} onClick={() => act(b)}>
                    {n.kind === 'move' ? (
                      <>
                        <rect x={x + 1} y={top + 0.5} width={COL - 2} height={Math.max(1, h - 1)} rx={r} style={{ fill: fill(n) }} className="lm-fill" filter={on && dim ? 'url(#lm-glow)' : undefined} />
                        {h >= 8 && <rect x={x + 1} y={top + 0.5} width={COL - 2} height={Math.max(1, h - 1)} rx={r} fill="url(#lm-sheen)" className="lm-gloss" />}
                        {/* A line of yours ends here. */}
                        {!n.kids.length && h >= 6 && <rect x={x + COL - 4} y={top + 0.5} width={3} height={Math.max(1, h - 1)} rx={1.5} className="lm-end" />}
                      </>
                    ) : (
                      <rect x={x + 1} y={top + 0.5} width={COL - 2} height={Math.max(1, h - 1)} rx={r} className="lm-fill" />
                    )}
                    {label(b, x, top, h)}
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
        <div className="lm-legend small muted">
          <span>
            <span className="lm-key mine" /> your move
          </span>
          <span>
            <span className="lm-key theirs" /> their move
          </span>
          <span>
            <span className="lm-key hole" /> a hole: a common reply you don’t answer, or your move missing
          </span>
          <span>
            <span className="lm-key joins" /> another move order into a position shown elsewhere
          </span>
          <span>
            <span className="lm-key more" /> +5: too rare to show here (click to zoom in)
          </span>
          <span>{map.byProb ? 'Taller: you meet it more often (your last coverage run).' : 'Taller: more of your lines (run coverage for how often you meet them).'}</span>
          {colorBy === 'memory' && (
            <span>
              {(['lapsed', 'learning', 'growing', 'solid', 'new'] as Strength[]).map((s) => (
                <span key={s} className="lm-str">
                  <span className="lm-key" style={{ background: STRENGTH_COLOR[s] }} /> {STRENGTH_LABEL[s]}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
      <aside className="panel lm-card">
        {shown && posShown ? (
          <>
            <div className="lm-board">
              <MiniBoard pos={posShown} orientation={orientation} size="fill" />
            </div>
            <b className="lm-line">{compactLine(shown.kind === 'joins' ? (node(shown.key)?.sans ?? shown.sans) : shown.sans, 0) || 'The start'}</b>
            <span className="muted small">
              {shown.kind === 'hole'
                ? `Not in your lines yet: a common reply${shown.prob ? ` (${oneIn(shown.prob)} games)` : ''}. Open it in the builder to answer it.`
                : shown.kind === 'unanswered'
                  ? `Your move is missing here${shown.prob ? ` (you reach it in ${oneIn(shown.prob)} games)` : ''}.`
                  : shown.kind === 'joins'
                    ? 'This move order runs into a position shown elsewhere on the map.'
                    : [shown.depth ? (shown.mine ? 'Your move' : 'Their move') : '', map.byProb ? meet(shown) : `${shown.lines} line${shown.lines === 1 ? '' : 's'} from here`, colorBy === 'memory' && shown.mine ? STRENGTH_LABEL[strength(shown) ?? 'new'] : '']
                        .filter(Boolean)
                        .join(' · ')}
            </span>
            {ways.length > 0 && (
              <div className="small lm-ways">
                <b>Also reached by</b>
                {ways.map((w) => {
                  const from = node(w.from);
                  return from ? <span key={`${w.from}|${w.san}`}>{compactLine([...from.sans, w.san], 0)}</span> : null;
                })}
              </div>
            )}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="primary small" onClick={() => onOpen(shown.kind === 'joins' ? (node(shown.key)?.sans ?? shown.sans) : shown.sans)}>
                Open in the builder
              </button>
            </div>
          </>
        ) : (
          <div className="muted small">Point at a bar (tap it on a phone) to see the position and how often you meet it. Click a bar to zoom in on its lines; the trail above goes back out (or Esc).</div>
        )}
        {focusNode.parent && (
          <button className="small ghost" onClick={backOut}>
            ← Zoom out
          </button>
        )}
      </aside>
    </div>
  );
}

