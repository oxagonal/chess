/**
 * Turn into lines: the moves written in a saved move's note (a course's side note, say) become side lines of
 * the chapter, each move with the words after it as its comment, the way the note wrote them; the note keeps
 * the words before its first move. Your moves in the new lines start out of training (Chessable's side
 * notes aren't trained either); switch any of them back on from its menu.
 */
import { db } from './db';
import { addEdges, setMoveComment, setNoTrain } from './repertoire';
import { turnOfKey } from '../lib/chess';
import { moveContext, noteLines, noteSegments, type NoteContext } from '../lib/noteMoves';
import type { ImportedEdge } from '../lib/pgn';
import type { RepMove } from '../lib/types';

/** The lines in a move's note (from after the move, or before it for another try there), if it has any. With `ctx`, read as its links are. */
export function linesInNote(move: Pick<RepMove, 'fromKey' | 'toKey' | 'comment' | 'san'>, ctx?: NoteContext): { lead: string; edges: ImportedEdge[] } | undefined {
  const from = ctx ?? moveContext(move);
  if (!from || !move.comment?.trim()) return undefined;
  const r = noteLines(noteSegments(move.comment, from));
  // The move itself named again isn't a new line: its words stay in the note.
  const self = r.edges.find((e) => e.fromKey === move.fromKey && e.san === move.san);
  const edges = r.edges.filter((e) => e !== self);
  return edges.length ? { lead: [r.lead, self?.comment].filter(Boolean).join(' '), edges } : undefined;
}

export async function turnNoteIntoLines(move: RepMove, ctx?: NoteContext): Promise<{ added: number; untrained: number } | undefined> {
  const found = linesInNote(move, ctx);
  const rep = found && (await db.repertoires.get(move.repId));
  if (!found || !rep) return undefined;
  const had = new Set((await db.moves.where('repId').equals(move.repId).toArray()).map((m) => `${m.fromKey}|${m.san}`));
  const { added } = await addEdges(move.repId, found.edges);
  let untrained = 0;
  for (const e of found.edges) {
    if (had.has(`${e.fromKey}|${e.san}`) || turnOfKey(e.fromKey) !== rep.color) continue;
    await setNoTrain(e, true);
    untrained++;
  }
  await setMoveComment(move.id, found.lead);
  return { added, untrained };
}
