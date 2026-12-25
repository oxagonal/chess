/**
 * White's win chance across a game, as the game review draws it: drawn at the width it's shown at (measured
 * as its box is resized), so dots stay round, lines keep their thickness and text isn't stretched, however
 * wide or narrow it is. Click (or tap) to jump to a move. On top, what a page marks on it: dots at moves (each
 * with its own color, a tooltip, and what a tap on it does), vertical lines (where you are, where you left
 * prep), and the part of the game that doesn't count dimmed.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { winChanceOf, type Score } from '../lib/review';

/** A dot on the graph: at the position after move `ply`. */
export interface GraphMark {
  ply: number;
  color: string;
  /** Said on hover (and to a screen reader). */
  title?: string;
  /** A tap on the dot (instead of jumping there). */
  onClick?: () => void;
  /** Drawn bigger: the one that matters most. */
  big?: boolean;
  /** Written beside it ("19...f6"), where there's room (not on top of another's). */
  text?: string;
}


export function WinChanceGraph({
  evals,
  height = 90,
  onJump,
  marks = [],
  lines = [],
  dimBefore,
  className = '',
  label,
}: {
  /** evals[i]: the position before move i (after move i − 1), White's view; null where unknown (the last known carries on). */
  evals: readonly (Score | null | undefined)[];
  height?: number;
  /** A click on the graph: the position nearest it. */
  onJump?: (i: number) => void;
  marks?: readonly GraphMark[];
  /** Vertical lines at positions (where you are, where you left prep). */
  lines?: readonly { at: number; color: string }[];
  /** The positions before this one dimmed (they don't count: the opening, say). */
  dimBefore?: number;
  className?: string;
  label: string;
}) {
  const box = useRef<SVGSVGElement>(null);
  const [W, setW] = useState(600);
  const enough = evals.length >= 2;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enough]);
  if (!enough) return null;
  const H = height;
  const n = evals.length;
  const x = (i: number) => (i / (n - 1)) * W;
  let last = 50;
  const wc = evals.map((e) => (e ? (last = winChanceOf(e)) : last));
  const y = (v: number) => H - (v / 100) * H;
  const path = `M0,${H} ` + wc.map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ') + ` L${W},${H} Z`;
  // (A dot at the top or bottom edge stays whole.)
  const dotY = (i: number, r: number) => Math.min(H - r - 1, Math.max(r + 1, y(wc[Math.min(n - 1, i)])));
  return (
    <svg
      ref={box}
      viewBox={`0 0 ${W} ${H}`}
      className={`evalgraph ${onJump ? '' : 'still'} ${className}`}
      style={{ height: H }}
      role="img"
      aria-label={label}
      onClick={(e) => {
        if (!onJump) return;
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        onJump(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
      }}
    >
      <rect width={W} height={H} fill="var(--panel2)" />
      <path d={path} fill="var(--text)" />
      {dimBefore !== undefined && dimBefore > 0 && <rect width={Math.min(W, x(dimBefore))} height={H} fill="var(--bg)" opacity={0.55} />}
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--r-draw)" strokeWidth={1} strokeDasharray="4 4" />
      {lines.map((l, i) => (
        <line key={i} x1={x(l.at)} x2={x(l.at)} y1={0} y2={H} stroke={l.color} strokeWidth={2} />
      ))}
      {marks.map((m) => {
        const r = m.big ? 6 : 4.5;
        return (
          <circle
            key={`${m.ply}:${m.color}`}
            cx={x(m.ply + 1)}
            cy={dotY(m.ply + 1, r)}
            r={r}
            fill={m.color}
            stroke="var(--bg)"
            strokeWidth={1.5}
            className={m.onClick ? 'graph-dot' : undefined}
            onClick={
              m.onClick &&
              ((e) => {
                e.stopPropagation();
                m.onClick!();
              })
            }
          >
            {m.title && <title>{m.title}</title>}
          </circle>
        );
      })}
      {(() => {
        // Each label above its dot (below it near the top), left out where it would run into the one before.
        let lastRight = -Infinity;
        return [...marks]
          .filter((m) => m.text)
          .sort((a, b) => a.ply - b.ply)
          .map((m) => {
            const cx = x(m.ply + 1);
            const cy = dotY(m.ply + 1, 5);
            // A small dark pill behind it, so it reads on the light part of the graph and the dark alike.
            const w = m.text!.length * 6.7 + 10;
            const below = cy < 26;
            const top = below ? cy + 9 : cy - 27;
            const left = Math.min(W - w - 1, Math.max(1, cx - w / 2));
            if (left < lastRight + 4) return null;
            lastRight = left + w;
            return (
              <g key={`t${m.ply}`} className="graph-label">
                <rect x={left} y={top} width={w} height={17} rx={8.5} fill="var(--bg)" opacity={0.85} />
                <text x={left + w / 2} y={top + 12.5} textAnchor="middle" fill="var(--text)">
                  {m.text}
                </text>
              </g>
            );
          });
      })()}
    </svg>
  );
}
