/**
 * Positional's project: the structure that costs you the most points (lib/positionalProject), proposed and then
 * worked on until its finish line: what's done, one button for what's next, the points you slip a game in it over
 * time, and your last losses in it.
 */
import type { ReactNode } from 'react';
import type { Position } from 'chessops/chess';
import type { Color } from '../lib/chess';
import { MiniBoard } from './MiniBoard';
import { pawnsOnly } from '../lib/structures';
import { fmtDate } from './ui';
import { href } from '../router';
import { beforeAfter, costTrend, type CostPoint, type ProjectProgress, type StructureCost } from '../lib/positionalProject';
import { fmtPoints } from '../lib/winback';
import type { StoredGame } from '../lib/types';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Points slipped a game in the structure, a few games at a time, oldest left: the project's start dashed. */
export function TrendChart({ points, since }: { points: readonly CostPoint[]; since?: number }) {
  const line = costTrend(points);
  if (line.length < 2) return <div className="muted small">The trend draws once two of your games with these pawns have a computer review.</div>;
  const W = 320;
  const H = 90;
  const pad = { l: 30, r: 8, t: 8, b: 16 };
  const max = Math.max(0.2, ...line.map((p) => p.value));
  const x = (i: number) => pad.l + (i / (line.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const d = line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const startAt = since !== undefined ? line.findIndex((p) => p.at >= since) : -1;
  const last = line[line.length - 1];
  return (
    <svg className="pp-trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Points slipped a game with these pawns: ${fmtPoints(line[0].value)} at first, ${fmtPoints(last.value)} now`}>
      <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="pp-axis" />
      <line x1={pad.l} x2={W - pad.r} y1={y(max)} y2={y(max)} className="pp-grid" />
      <text x={pad.l - 4} y={y(max) + 4} className="pp-tick" textAnchor="end">
        {fmtPoints(max)}
      </text>
      <text x={pad.l - 4} y={y(0) + 4} className="pp-tick" textAnchor="end">
        0
      </text>
      {startAt > 0 && (
        <>
          <line x1={x(startAt)} x2={x(startAt)} y1={pad.t} y2={y(0)} className="pp-start" />
          <text x={x(startAt) + 3} y={pad.t + 8} className="pp-tick">
            project
          </text>
        </>
      )}
      <path d={d} className="pp-line" />
      <circle cx={x(line.length - 1)} cy={y(last.value)} r={3} className="pp-dot" />
      <text x={pad.l} y={H - 3} className="pp-tick">
        {fmtDate(line[0].at)}
      </text>
      <text x={W - pad.r} y={H - 3} className="pp-tick" textAnchor="end">
        {fmtDate(last.at)}
      </text>
    </svg>
  );
}

export interface ProjectGame {
  game: StoredGame;
  /** The ply the structure appeared at. */
  ply: number;
  /** Points slipped in it, when the game has a computer review. */
  cost?: number;
}

export function ProjectCard({
  name,
  you,
  pos,
  rank,
  games,
  progress,
  started,
  action,
  onStart,
  onOther,
  structureOpen,
  onToggleStructure,
  children,
}: {
  name: string;
  you: Color;
  pos: Position;
  rank: StructureCost;
  games: readonly ProjectGame[];
  progress: ProjectProgress;
  /** When you made it your project (undefined: only proposed so far). */
  started?: number;
  /** The button for what's next. */
  action?: ReactNode;
  onStart: () => void;
  onOther: () => void;
  structureOpen: boolean;
  onToggleStructure: () => void;
  /** The structure's own card (its plans, strong games, mistakes), shown under it when opened. */
  children?: ReactNode;
}) {
  const side = you === 'white' ? 'White' : 'Black';
  const costed = games.filter((g): g is ProjectGame & { cost: number } => g.cost !== undefined).map((g) => ({ playedAt: g.game.playedAt, cost: g.cost }));
  const ba = started ? beforeAfter(costed, started) : undefined;
  const losses = games.filter((g) => g.game.userScore === 0).slice(0, 10);
  return (
    <div className="panel col pp-card" style={{ gap: 12 }}>
      <div className="pp-head">
        <span className="pp-board">
          <MiniBoard pos={pawnsOnly(pos)} orientation={you} size={88} />
        </span>
        <div className="col" style={{ gap: 3, minWidth: 0, flex: 1 }}>
          <span className="struct-label" style={{ marginTop: 0 }}>
            {started ? 'Your project' : 'Proposed project'}
          </span>
          <b className="pp-name">
            {name}, as {side}
          </b>
          <span className="small">
            Costs you about <b>{fmtPoints(rank.perGame)}</b> points a game it comes up in, and it comes up in {rank.games} of your games ({pct(rank.share)}): your costliest structure.
          </span>
        </div>
      </div>
      {!started ? (
        <div className="col" style={{ gap: 8 }}>
          <span className="muted small">
            One structure at a time, until it's done: a few strong games with these pawns guessed through, a test on positions with them, and your plan in your own words. The app picks
            each next step.
          </span>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="primary" onClick={onStart}>
              Start this project
            </button>
            <button className="link-btn small" onClick={onOther}>
              Pick another structure
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="col pp-steps" style={{ gap: 4 }}>
            <span className="struct-label" style={{ marginTop: 0 }}>
              Finish line
            </span>
            {progress.steps.map((s) => (
              <div key={s.id} className={`pp-step ${s.done ? 'done' : ''} ${progress.next === s.id ? 'next' : ''}`}>
                <span className="pp-check" aria-hidden>
                  {s.done ? '✓' : progress.next === s.id ? '→' : '○'}
                </span>
                <span className="small" style={{ flex: 1, minWidth: 0 }}>
                  {s.label}
                </span>
                <span className="muted small nowrap">{s.detail}</span>
              </div>
            ))}
          </div>
          {action}
        </>
      )}
      <div className="col" style={{ gap: 4 }}>
        <span className="struct-label" style={{ marginTop: 0 }}>
          Points slipped a game with these pawns
        </span>
        <TrendChart points={costed} since={started} />
        {ba && (
          <span className="muted small">
            {ba.afterGames
              ? `Since you started: ${fmtPoints(ba.after!)} a game in ${ba.afterGames} game${ba.afterGames === 1 ? '' : 's'}${ba.before !== undefined ? `, against ${fmtPoints(ba.before)} before` : ''}.`
              : `Before you started: ${ba.before !== undefined ? fmtPoints(ba.before) : '—'} a game. Your next games with these pawns show whether it's going down.`}
          </span>
        )}
      </div>
      {losses.length > 0 && (
        <details className="pp-losses">
          <summary className="small">
            Your last {losses.length === 1 ? 'loss' : `${losses.length} losses`} with these pawns
          </summary>
          <div className="struct-games">
            {losses.map(({ game, ply, cost }) => (
              <a key={game.id} className="struct-game small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(ply) })}>
                <span className="res loss">Lost</span> vs {game.userColor === 'white' ? game.black : game.white} · {fmtDate(game.playedAt)}
                {cost !== undefined ? ` · slipped ${fmtPoints(cost)} with these pawns` : ' · no computer review yet'}
              </a>
            ))}
          </div>
        </details>
      )}
      <button className="link-btn small pp-open" onClick={onToggleStructure} aria-expanded={structureOpen}>
        {structureOpen ? '▾ Hide the structure' : '▸ The structure: its plans, strong games, your mistakes and games with it'}
      </button>
      {structureOpen && children}
    </div>
  );
}
