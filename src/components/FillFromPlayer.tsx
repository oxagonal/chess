import { useMemo, useState } from 'react';
import { compactLine, type Color } from '../lib/chess';
import { fillFromGames, type FillOptions } from '../lib/fillFromGames';
import type { ImportedEdge } from '../lib/pgn';
import type { PositionStats } from '../lib/types';

/** What a chapter gives the explorer to add lines to it. */
export interface ChapterFill {
  /** The position's ply (for move numbers). */
  ply: number;
  mineAt: FillOptions['mineAt'];
  has: FillOptions['has'];
  /** Adds the moves (with the line up to this position). */
  add: (edges: ImportedEdge[]) => Promise<{ added: number; mineAdded: number }>;
  /** Changes whenever the chapter's moves do. */
  version: unknown;
}

const BARS = [2, 3, 5, 10, 20, 50];
const SHOWN = 30;

/**
 * The Players tab, in a chapter: add the lines from a scouted player's games from here (Esserman's
 * Morra, say) — their most played move for your side, and every reply played often enough.
 */
export function FillFromPlayer({
  index,
  fenKey,
  color,
  name,
  as,
  fill,
  onClose,
}: {
  index: { get(key: string): PositionStats | undefined };
  fenKey: string;
  /** The chapter's side. */
  color: Color;
  name: string;
  /** The player's color in these games. */
  as: Color;
  fill: ChapterFill;
  onClose: () => void;
}) {
  const here = index.get(fenKey)?.total ?? 0;
  const [min, setMin] = useState(() => [...BARS].reverse().find((b) => b <= here / 40) ?? BARS[0]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const result = useMemo(
    () => fillFromGames(index, { startKey: fenKey, color, minGames: min, mineAt: fill.mineAt, has: fill.has }),
    // (`fill` is new on every render of the chapter; what it reads changes with its version.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, fenKey, color, min, fill.version],
  );
  const theirSide = as === color;
  const add = async () => {
    setBusy(true);
    try {
      const r = await fill.add(result.edges);
      setDone(r.added ? `Added ${r.added} move${r.added === 1 ? '' : 's'}${r.mineAdded ? `, ${r.mineAdded} of yours to learn` : ''}.` : 'Nothing new to add.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="note col fill-player" style={{ gap: 8, marginTop: 8 }}>
      <b>Add lines from {name}’s games from here</b>
      <span className="small">
        {theirSide
          ? `Your moves: the one ${name} plays most (or yours, where the chapter has one). Replies: every one ${name} met in at least`
          : `Replies: every move ${name} played in at least`}{' '}
        {min} game{min === 1 ? '' : 's'}
        {theirSide ? '.' : `. Your moves: the one played against ${name} most (or yours, where the chapter has one).`}
      </span>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <span className="muted small">At least</span>
        <div className="segmented" role="group" aria-label="Games a reply needs">
          {BARS.map((b) => (
            <button key={b} className={`small ${b === min ? 'active' : ''}`} onClick={() => setMin(b)}>
              {b}
            </button>
          ))}
        </div>
        <span className="muted small">games</span>
      </div>
      {result.lines.length ? (
        <>
          <span className="small">
            {result.fresh
              ? `${result.fresh} new move${result.fresh === 1 ? '' : 's'} (${result.mine} of yours) in ${result.lines.length} line${result.lines.length === 1 ? '' : 's'}:`
              : `The chapter has all ${result.lines.length} line${result.lines.length === 1 ? '' : 's'} already:`}
          </span>
          <ol className="fill-lines small mono">
            {result.lines.slice(0, SHOWN).map((l) => (
              <li key={l.sans.join(' ')}>
                {compactLine(l.sans, fill.ply)}{' '}
                <span className="muted" title={`${l.games} of ${name}’s games reached the end of this line`}>
                  · {l.games} game{l.games === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ol>
          {result.lines.length > SHOWN && <span className="muted small">…and {result.lines.length - SHOWN} more.</span>}
        </>
      ) : (
        <span className="muted small">
          {here < min ? `${name} reached this position in ${here} game${here === 1 ? '' : 's'}: fewer than ${min}.` : 'No moves played that often from here.'}
        </span>
      )}
      {done && <span className="small" style={{ color: 'var(--good)' }}>✓ {done}</span>}
      <div className="row" style={{ gap: 6 }}>
        <button className="primary small" disabled={busy || !result.fresh} onClick={add}>
          {result.fresh ? `Add ${result.fresh} move${result.fresh === 1 ? '' : 's'}` : 'Add'}
        </button>
        <button className="ghost small" onClick={onClose}>
          {done ? 'Close' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}
