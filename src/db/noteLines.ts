/**
 * A line written in a move's note (a course's side note, say) added to a chapter: each move with the words after it as
 * its comment, the way the note wrote them. The note itself isn't touched. Only the line: a plan the note mentions
 * ("kick the knight with ...f6", White to move) isn't one (lib/noteMoves writtenLines).
 */
import { db } from './db';
import { addEdges, deleteMove } from './repertoire';
import { START_KEY } from '../lib/chess';
import type { WrittenLine } from '../lib/noteMoves';
import type { ImportedEdge } from '../lib/pgn';

export interface AddedLine {
  added: number;
  /** Takes back what was added, and the words given to moves you had. */
  undo: () => Promise<void>;
}

/**
 * Adds a note's line to a chapter. `way`: the moves from the start to where the line begins, for a chapter that doesn't
 * have that position yet. `train`: your moves in it are trained; otherwise they're kept out of training (unless
 * another chapter trains the move already: it's one card).
 */
export async function addWrittenLine(repId: string, line: WrittenLine, opts: { train: boolean; way: readonly ImportedEdge[] }): Promise<AddedLine> {
  const before = new Map((await db.moves.where('repId').equals(repId).toArray()).map((m) => [m.id, m]));
  const from = line.edges[0].fromKey;
  const has = from === START_KEY || [...before.values()].some((m) => m.toKey === from);
  const { added } = await addEdges(repId, [...(has ? [] : opts.way), ...line.edges]);
  const after = await db.moves.where('repId').equals(repId).toArray();
  const fresh = after.filter((m) => !before.has(m.id)).sort((a, b) => a.createdAt - b.createdAt);
  if (!opts.train)
    for (const m of fresh) {
      if (!m.mine) continue;
      const elsewhere = await db.moves.where('fromKey').equals(m.fromKey).filter((x) => x.san === m.san && x.mine && x.repId !== repId && !x.noTrain).count();
      if (!elsewhere) await db.moves.update(m.id, { noTrain: true });
    }
  const reworded = after.filter((m) => before.has(m.id) && before.get(m.id)!.comment !== m.comment);
  return {
    added,
    undo: async () => {
      // (Deleting the first takes the ones after it along.)
      for (const m of fresh) if (await db.moves.get(m.id)) await deleteMove(repId, m.id);
      for (const m of reworded) if ((await db.moves.get(m.id))?.comment === m.comment) await db.moves.update(m.id, { comment: before.get(m.id)!.comment });
    },
  };
}
