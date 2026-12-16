/**
 * The map of your lines (lib/linesMap): every position a dot on rings around the start, joined to the
 * move it came from by a branch as thick as how often you meet it; your moves filled, your opponent's
 * hollow; where two move orders reach one position, the second runs into the same dot as a gold dashed
 * curve. Colored by the first move, or by how well you know your moves. Pointing at a dot (tapping, on a
 * phone) shows its position beside the map with the way there, lights its path and dims the rest; the
 * card opens it in the builder or looks closer from there.
 */
import { useMemo, useState } from 'react';
import type { RepGraph } from '../lib/graph';
import { compactLine, posFromFen, START_KEY, type Color } from '../lib/chess';
import { cardIdOf } from '../lib/chapters';
import { oneIn } from '../lib/coverage';
import { STRENGTH_LABEL, strengthOf, type Strength } from '../lib/map';
import { branchPath, crossPath, linesMapLayout, polar, type MapNode } from '../lib/linesMap';
import type { ReviewCard } from '../lib/types';
import { MiniBoard } from './MiniBoard';

const HUES = ['#6aa9e9', '#e9c46a', '#7cc47f', '#e07ab8', '#4fc1b4', '#f08a4b', '#a98bf5', '#cfc9bf'];
const STRENGTH_COLOR: Record<Strength, string> = { new: '#5d5952', lapsed: 'var(--bad)', learning: 'var(--str-learning)', growing: 'var(--str-growing)', solid: 'var(--str-solid)' };
const SIZE = 400;
const RADIUS = 372;
const DEPTHS = [6, 8, 10, 14];

export function LinesMap({
  graph,
  prob,
  cards,
  orientation,
  onOpen,
  select,
}: {
  graph: RepGraph;
  prob?: (key: string) => number | undefined;
  cards?: ReadonlyMap<string, ReviewCard>;
  orientation: Color;
  onOpen: (sans: string[]) => void;
  /** A position to show first (where you came from in the builder). */
  select?: string;
}) {
  const [focus, setFocus] = useState<{ key: string; sans: string[] } | null>(null);
  const [depth, setDepth] = useState(10);
  const [colorBy, setColorBy] = useState<'opening' | 'memory'>('opening');
  const [hover, setHover] = useState<string>();
  const [picked, setPicked] = useState<string | undefined>(select);
  const map = useMemo(() => linesMapLayout(graph, { root: focus?.key, maxDepth: depth, prob }), [graph, focus, depth, prob]);
  const byKey = useMemo(() => new Map(map.nodes.map((n) => [n.key, n])), [map]);
  const ring = RADIUS / Math.max(1, map.depth);
  const ply0 = focus?.sans.length ?? 0;
  const full = (n: MapNode) => [...(focus?.sans ?? []), ...n.sans];
  const shown = (hover && byKey.get(hover)) || (picked && byKey.get(picked)) || undefined;
  // The way(s) to the dot in view: its branch back to the middle, and every other move order into it.
  const lit = useMemo(() => {
    const keys = new Set<string>();
    const edges = new Set<string>();
    if (!shown) return { keys, edges };
    const climb = (k: string | undefined) => {
      for (let n = k ? byKey.get(k) : undefined; n; n = n.parent ? byKey.get(n.parent) : undefined) {
        keys.add(n.key);
        if (n.parent) edges.add(`${n.parent}>${n.key}`);
      }
    };
    climb(shown.key);
    for (const t of map.transpositions)
      if (t.to === shown.key) {
        edges.add(`x${t.from}>${t.to}`);
        climb(t.from);
      }
    return { keys, edges };
  }, [shown, byKey, map]);
  const strength = (n: MapNode): Strength | undefined => {
    if (!n.mine || !n.parent || !n.san) return undefined;
    const c = cards?.get(cardIdOf({ fromKey: n.parent, san: n.san }));
    return c ? strengthOf(c) : 'new';
  };
  const hue = (n: MapNode) => HUES[((n.family % HUES.length) + HUES.length) % HUES.length];
  const color = (n: MapNode) => (colorBy === 'memory' ? (n.mine ? STRENGTH_COLOR[strength(n) ?? 'new'] : '#8a857c') : hue(n));
  const dot = (n: MapNode) => 2 + 5.5 * Math.sqrt(n.weight);
  const ways = shown ? map.transpositions.filter((t) => t.to === shown.key) : [];
  const zoom = (n: MapNode) => {
    setHover(undefined);
    setPicked(undefined);
    setFocus({ key: n.key, sans: full(n) });
  };
  // The rest of the map fades while you point at a dot; a dot you've picked just lights its way.
  const dim = !!hover && !!byKey.get(hover);
  const posShown = shown ? posFromFen(shown.key) : undefined;

  return (
    <div className="lines-map">
      <div className="lm-chart">
        <div className="row lm-controls">
          <div className="segmented" role="group" aria-label="Color by">
            <button className={`small ${colorBy === 'opening' ? 'active' : ''}`} onClick={() => setColorBy('opening')}>
              By opening
            </button>
            <button className={`small ${colorBy === 'memory' ? 'active' : ''}`} onClick={() => setColorBy('memory')}>
              How well you know it
            </button>
          </div>
          <span className="spacer" />
          <label className="row small lm-depth" style={{ gap: 6 }}>
            <span className="muted">Moves</span>
            <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
              {DEPTHS.map((d) => (
                <option key={d} value={d}>
                  {d / 2}
                </option>
              ))}
            </select>
          </label>
        </div>
        <svg viewBox={`${-SIZE} ${-SIZE} ${SIZE * 2} ${SIZE * 2}`} role="img" aria-label="A map of your lines" onPointerLeave={() => setHover(undefined)}>
          <defs>
            <radialGradient id="lm-bg">
              <stop offset="0%" stopColor="rgba(255,255,255,0.05)" />
              <stop offset="70%" stopColor="rgba(255,255,255,0.012)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </radialGradient>
            <filter id="lm-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <circle r={RADIUS + 18} fill="url(#lm-bg)" />
          {/* A faint ring per move, numbered at the top on White's moves. */}
          {Array.from({ length: map.depth }, (_, i) => i + 1).map((d) => (
            <g key={d}>
              <circle r={d * ring} className="lm-ring" />
              {(ply0 + d) % 2 === 1 && (
                <text x={4} y={-d * ring + 3} className="lm-ring-label" dominantBaseline="hanging">
                  {Math.ceil((ply0 + d) / 2)}
                </text>
              )}
            </g>
          ))}
          {/* Branches. */}
          <g className={dim ? 'lm-dim' : ''}>
            {map.nodes
              .filter((n) => n.parent)
              .map((n) => {
                const p = byKey.get(n.parent!)!;
                const on = lit.edges.has(`${p.key}>${n.key}`);
                return (
                  <path
                    key={`b${n.key}`}
                    d={branchPath(p.depth * ring, p.depth === 0 ? n.angle : p.angle, n.depth * ring, n.angle)}
                    className={`lm-branch ${on ? 'on' : ''}`}
                    style={{ stroke: colorBy === 'memory' ? '#6f6a62' : hue(n), strokeWidth: 0.8 + 7 * Math.sqrt(n.weight) }}
                    filter={on ? 'url(#lm-glow)' : undefined}
                  />
                );
              })}
            {/* Transpositions: other move orders into a position, running into the same dot. */}
            {map.transpositions.map((t) => {
              const a = byKey.get(t.from);
              const b = byKey.get(t.to);
              if (!a || !b) return null;
              const on = lit.edges.has(`x${t.from}>${t.to}`);
              return <path key={`x${t.from}${t.to}`} d={crossPath(a.depth * ring, a.angle, b.depth * ring, b.angle)} className={`lm-cross ${on ? 'on' : ''}`} filter={on ? 'url(#lm-glow)' : undefined} />;
            })}
          </g>
          {/* Dots: your moves filled, your opponent's hollow; gold-ringed where move orders meet. */}
          <g>
            {map.nodes
              .filter((n) => n.depth > 0)
              .map((n) => {
                const [x, y] = polar(n.depth * ring, n.angle);
                const met = map.transpositions.some((t) => t.to === n.key);
                const on = lit.keys.has(n.key);
                const c = color(n);
                return (
                  <g
                    key={`d${n.key}`}
                    className={`lm-dot ${dim && !on ? 'faded' : ''} ${shown?.key === n.key ? 'shown' : ''}`}
                    transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(n.key)}
                    onClick={() => setPicked(n.key)}
                    onDoubleClick={() => zoom(n)}
                  >
                    <circle r={dot(n) + 6} className="lm-hit" />
                    {met && <circle r={dot(n) + 3} className="lm-met" />}
                    <circle r={dot(n)} style={n.mine ? { fill: c } : { stroke: c }} className={n.mine ? 'mine' : 'theirs'} />
                  </g>
                );
              })}
          </g>
          {/* Move names where there's room, turned along their branch. */}
          {map.nodes
            .filter((n) => n.san && n.depth > 0 && (n.depth <= 2 || n.weight >= 0.04 || n.lines >= Math.max(3, map.nodes[0].lines / 25)))
            .map((n) => {
              const r = n.depth * ring + dot(n) + 4;
              const [x, y] = polar(r, n.angle);
              const deg = n.angle * 360 - 90;
              const left = n.angle > 0.5;
              return (
                <text
                  key={`t${n.key}`}
                  className={`lm-label ${dim && !lit.keys.has(n.key) ? 'faded' : ''}`}
                  transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(left ? deg + 180 : deg).toFixed(1)})`}
                  textAnchor={left ? 'end' : 'start'}
                  dominantBaseline="central"
                >
                  {n.san}
                </text>
              );
            })}
          <g className="lm-center" onClick={() => (focus ? setFocus(null) : undefined)}>
            <circle r={20} className={focus ? 'back' : ''} />
            <text dominantBaseline="central" textAnchor="middle">
              {focus ? '↩' : 'Start'}
            </text>
          </g>
        </svg>
        <div className="lm-legend small muted">
          <span>
            <span className="lm-key mine" /> your move
          </span>
          <span>
            <span className="lm-key theirs" /> their move
          </span>
          <span>
            <span className="lm-key cross" /> another move order into the same position
          </span>
          <span>{map.byProb ? 'thicker: met more often (your last coverage run)' : 'thicker: more of your lines'}</span>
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
            <b className="lm-line">{compactLine(full(shown), 0)}</b>
            <span className="muted small">
              {shown.mine ? 'Your move' : 'Their move'}
              {map.byProb && prob ? ` · you meet it in ${oneIn(prob(shown.key) ?? 0)} games` : ` · ${shown.lines} line${shown.lines === 1 ? '' : 's'} from here`}
              {colorBy === 'memory' && shown.mine ? ` · ${STRENGTH_LABEL[strength(shown) ?? 'new']}` : ''}
            </span>
            {ways.length > 0 && (
              <div className="small lm-ways">
                <b>Also reached by</b>
                {ways.map((w) => {
                  const from = byKey.get(w.from);
                  return from ? <span key={w.from}>{compactLine([...full(from), w.san], 0)}</span> : null;
                })}
              </div>
            )}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="primary small" onClick={() => onOpen(full(shown))}>
                Open in the builder
              </button>
              {map.nodes.some((n) => n.parent === shown.key) && (
                <button className="small" onClick={() => zoom(shown)}>
                  Look closer from here
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="muted small">
            Point at a dot (tap it on a phone) to see the position, how you get there and how often, then open it in the builder.
            {focus ? '' : ' Double-click a dot to look closer from there; the middle goes back out.'}
          </div>
        )}
        {focus && (
          <button className="small ghost" onClick={() => setFocus(null)}>
            ← Back to {graph.root === START_KEY ? 'the start' : 'the chapter’s start'}
          </button>
        )}
      </aside>
    </div>
  );
}
