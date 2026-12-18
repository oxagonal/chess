import type { Position } from 'chessops/chess';
import type { Color } from '../lib/chess';
import { MATERIAL_ROLES, materialBalance } from '../lib/material';
import { PieceIcon } from './PieceIcon';

/** Compact: at most this many kinds of piece (the most valuable); the +points always says the rest. */
const MAX_GROUPS = 3;

/**
 * Like Lichess beside a player: the pieces `color` is up in the position (shown as the pieces taken
 * from the other side, in that side's color: solid for White's, an outline for Black's) and +points
 * when it's ahead. Nothing when it isn't up anything.
 *
 * `compact` (beside a phone's board, where room is short): one icon per kind of piece with a small count
 * (♟ with 3, not ♟♟♟), at most three kinds, so even a completely won position takes little room;
 * `vertical` stacks them, for the column of the evaluation bar.
 */
export function MaterialBalance({ pos, color, compact = false, vertical = false }: { pos: Position; color: Color; compact?: boolean; vertical?: boolean }) {
  const m = materialBalance(pos)[color];
  if (!m.up.length && !m.plus) return null;
  const roles = MATERIAL_ROLES.filter((role) => m.up.includes(role));
  const count = (role: (typeof roles)[number]) => m.up.filter((r) => r === role).length;
  const title = m.plus ? `${color === 'white' ? 'White' : 'Black'} is up ${m.plus} in material` : 'Material';
  if (compact)
    return (
      <span className={`material compact ${vertical ? 'vertical' : ''}`} title={title}>
        {roles.slice(0, MAX_GROUPS).map((role) => (
          <span key={role} className="mat-grp" aria-hidden="true">
            <PieceIcon role={role} filled={color === 'black'} />
            {count(role) > 1 && <b className="mat-count">{count(role)}</b>}
          </span>
        ))}
        {m.plus > 0 && <span className="mat-plus">+{m.plus}</span>}
      </span>
    );
  return (
    <span className="material" title={title}>
      {roles.map((role) => (
        <span key={role} className="mat-pieces" aria-hidden="true">
          {m.up
            .filter((r) => r === role)
            .map((r, i) => (
              <PieceIcon key={i} role={r} filled={color === 'black'} />
            ))}
        </span>
      ))}
      {m.plus > 0 && <span className="mat-plus">+{m.plus}</span>}
    </span>
  );
}
