import type { Position } from 'chessops/chess';
import type { Color } from '../lib/chess';
import { MATERIAL_ROLES, materialBalance } from '../lib/material';
import { PieceIcon } from './PieceIcon';

/**
 * Like Lichess beside a player: the pieces `color` is up in the position (shown as the pieces taken
 * from the other side, in that side's color: solid for White's, an outline for Black's) and +points
 * when it's ahead. Nothing when it isn't up anything.
 */
export function MaterialBalance({ pos, color }: { pos: Position; color: Color }) {
  const m = materialBalance(pos)[color];
  if (!m.up.length && !m.plus) return null;
  return (
    <span className="material" title={m.plus ? `${color === 'white' ? 'White' : 'Black'} is up ${m.plus} in material` : 'Material'}>
      {MATERIAL_ROLES.filter((role) => m.up.includes(role)).map((role) => (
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
