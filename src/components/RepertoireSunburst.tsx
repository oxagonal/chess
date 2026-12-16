/**
 * The repertoire as a sunburst (lib/sunburst): rings of moves out from the start, each as wide as how
 * often you reach it, colored by the first move it's under (your moves a shade lighter than your
 * opponent's). Positions reached by another move order are drawn faint, with a curve to where they're
 * drawn in full. Point at a slice for its moves; click it to look closer (the middle goes back out);
 * Open in the builder goes to the position in focus.
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { RepGraph } from '../lib/graph';
import { compactLine, START_KEY } from '../lib/chess';
import { oneIn } from '../lib/coverage';
import { arcPath, polar, sunburstLayout, type SunNode } from '../lib/sunburst';

/** Colors for the first moves, in order (then they repeat). */
const HUES = ['#5b9bd5', '#e2b13c', '#74b95a', '#d05ea8', '#3cb4a8', '#e07b39', '#9b7bf0', '#c9c4bc'];
const SIZE = 320;
const CENTER = 44;
const MAX_DEPTH = 12;

export function RepertoireSunburst({ graph, prob, onOpen }: { graph: RepGraph; prob?: (key: string) => number | undefined; onOpen: (sans: string[]) => void }) {
  const [focus, setFocus] = useState<{ key: string; sans: string[] } | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number }>();
  const box = useRef<HTMLDivElement>(null);
  const sun = useMemo(() => sunburstLayout(graph, { root: focus?.key, maxDepth: MAX_DEPTH, prob }), [graph, focus, prob]);
  const byId = useMemo(() => new Map(sun.nodes.map((n) => [n.id, n])), [sun]);
  const rings = Math.max(1, sun.depth);
  const width = Math.min(40, (SIZE - CENTER - 4) / rings);
  const r0 = (d: number) => CENTER + (d - 1) * width;
  const fullSans = (n: SunNode) => [...(focus?.sans ?? []), ...n.sans];
  const plyStart = focus?.sans.length ?? 0;
  const hovered = hover && byId.get(hover.id);
  // The ways into the hovered position: its own node and the stubs that link to it.
  const lit = new Set<string>();
  if (hovered) {
    const main = hovered.transposedTo ?? hovered.id;
    lit.add(main);
    for (const [a, b] of sun.links) if (b === main) lit.add(a);
  }
  const families = sun.nodes.filter((n) => n.depth === 1);
  const fill = (n: SunNode) => {
    const hue = HUES[((n.family % HUES.length) + HUES.length) % HUES.length];
    const strength = Math.max(28, 88 - (n.depth - 1) * 6) - (n.mine ? 0 : 12);
    return `color-mix(in srgb, ${hue} ${strength}%, var(--panel))`;
  };
  const move = (e: ReactPointerEvent, n: SunNode) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setHover({ id: n.id, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const zoom = (n: SunNode) => {
    const target = n.transposedTo ? byId.get(n.transposedTo) : n;
    if (!target || target.depth === 0) return;
    setHover(undefined);
    setFocus({ key: target.key, sans: fullSans(target) });
  };
  const at = focus ?? { key: graph.root, sans: [] };

  return (
    <div className="sunburst" ref={box} onPointerLeave={() => setHover(undefined)}>
      <svg viewBox={`${-SIZE} ${-SIZE} ${SIZE * 2} ${SIZE * 2}`} role="img" aria-label="Your repertoire as rings of moves">
        {sun.nodes
          .filter((n) => n.depth > 0 && n.a1 - n.a0 > 0.0005)
          .map((n) => (
            <path
              key={n.id}
              d={arcPath(r0(n.depth), r0(n.depth) + width - 1, n.a0, n.a1)}
              className={`sb-slice ${n.transposedTo ? 'stub' : ''} ${lit.has(n.id) ? 'lit' : ''} ${hover?.id === n.id ? 'hover' : ''}`}
              style={{ fill: fill(n) }}
              onPointerMove={(e) => move(e, n)}
              onClick={(e) => {
                // A tap on a phone first says what it is; a second tap looks closer.
                if ((e.nativeEvent as PointerEvent).pointerType === 'touch' && hover?.id !== n.id) return;
                zoom(n);
              }}
            />
          ))}
        {/* Transpositions: a curve from each other way in to where the position is drawn. */}
        {sun.links.map(([a, b]) => {
          const s = byId.get(a);
          const t = byId.get(b);
          if (!s || !t) return null;
          const [x1, y1] = polar(r0(s.depth) + width / 2, (s.a0 + s.a1) / 2);
          const [x2, y2] = polar(r0(t.depth) + width / 2, (t.a0 + t.a1) / 2);
          const on = lit.has(a) && lit.has(b);
          return <path key={`${a}-${b}`} d={`M${x1} ${y1} Q${(x1 + x2) * 0.2} ${(y1 + y2) * 0.2} ${x2} ${y2}`} className={`sb-link ${on ? 'lit' : ''}`} />;
        })}
        {/* Move names where they fit. */}
        {sun.nodes
          .filter((n) => n.depth > 0 && n.san && 2 * Math.PI * (r0(n.depth) + width / 2) * (n.a1 - n.a0) > 26 && width >= 15)
          .map((n) => {
            const [x, y] = polar(r0(n.depth) + width / 2, (n.a0 + n.a1) / 2);
            return (
              <text key={`t${n.id}`} x={x} y={y} className={`sb-label ${n.transposedTo ? 'stub' : ''}`} dominantBaseline="central" textAnchor="middle">
                {n.san}
              </text>
            );
          })}
        <circle r={CENTER - 3} className={`sb-center ${focus ? 'back' : ''}`} onClick={() => setFocus(null)} />
        <text className="sb-center-text" dominantBaseline="central" textAnchor="middle">
          {focus ? `${focus.sans.length ? focus.sans[focus.sans.length - 1] : ''} ↩` : at.key === START_KEY ? 'Start' : '·'}
        </text>
      </svg>
      {hovered && hovered.depth > 0 && (
        <div className="sb-tip" style={{ left: Math.min(hover!.x + 12, (box.current?.clientWidth ?? 300) - 230), top: hover!.y + 12 }}>
          <b>{compactLine(fullSans(hovered), 0)}</b>
          <span className="muted small">
            {hovered.prob !== undefined ? `You reach it in ${oneIn(hovered.prob)} games` : `${hovered.lines} line${hovered.lines === 1 ? '' : 's'} from here`}
            {hovered.mine ? ' · your move' : " · your opponent's move"}
          </span>
          {hovered.transposedTo && (
            <span className="small">
              Transposes to {compactLine(fullSans(byId.get(hovered.transposedTo)!), 0)}: drawn there.
            </span>
          )}
          {!hovered.transposedTo && lit.size > 1 && <span className="small">Also reached by another move order (the faint slice it's linked to).</span>}
        </div>
      )}
      <div className="row sb-foot">
        <span className="muted small">
          {focus ? `From ${compactLine(focus.sans, plyStart - focus.sans.length) || 'the start'}` : 'From the start'} ·{' '}
          {sun.byProb ? 'width: how often you reach it (the last coverage run); gaps: games that leave your lines' : 'width: its share of your lines'}
        </span>
        <span className="spacer" />
        {focus && (
          <button className="small ghost" onClick={() => setFocus(null)}>
            Back to the start
          </button>
        )}
        <button className="small" onClick={() => onOpen(at.sans)}>
          Open in the builder
        </button>
      </div>
      <div className="sb-legend small">
        {families.map((n) => (
          <span key={n.id} className="sb-family">
            <span className="sb-dot" style={{ background: HUES[n.family % HUES.length] }} />
            {compactLine([...(focus?.sans ?? []), n.san!], 0).split(' ').slice(-1)[0]}
          </span>
        ))}
        <span className="muted">· faint slices with a curve: the same position by another move order</span>
      </div>
    </div>
  );
}
