/**
 * Position search from any position: strong games with the pawn structure on the board, from any
 * opening (the structure index, gamesdb/POSITIONS.md), the closest piece placement first, and what the
 * players did next. A pane in the builder; Positional's cards do the same for your games' structures.
 */
import { useMemo } from 'react';
import { posFromFen, type Color } from '../lib/chess';
import { describeStructure, structureKey } from '../lib/structureKey';
import { StructureSearch } from './StructureSearch';

export function SimilarGames({ fenKey, you }: { fenKey: string; you: Color }) {
  const pos = useMemo(() => posFromFen(fenKey), [fenKey]);
  const key = useMemo(() => (pos ? structureKey(pos) : undefined), [pos]);
  if (!pos || !key) return null;
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="muted small">
        The pawns here: {describeStructure(key)}. Most useful from about move 8, once the pawns have settled (games are filed by the
        structure they held).
      </div>
      <StructureSearch structure={key} pos={pos} you={you} />
    </div>
  );
}
