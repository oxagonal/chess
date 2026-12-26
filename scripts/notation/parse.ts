/**
 * The app's own note reader (src/lib/noteMoves.ts), run on notes from standard input, for scripts/notation/notation.py.
 * One JSON object a line in: {"id", "moves": ["d4", "Nf6", …], "text"} — the note is on the last of `moves`, as in the
 * builder. One out: {"id", "segs": [[text, null | {"san", "ply", "later", "line"}], …]}.
 * With --clues: {"text", "at"} in, the clues (src/lib/squareOrMove.ts) for the square or pawn move there out.
 */
import { createInterface } from 'node:readline';
import type { Position } from 'chessops/chess';
import { playSan, startPos } from '../../src/lib/chess';
import { noteSegments } from '../../src/lib/noteMoves';
import { clues, squareClues } from '../../src/lib/squareOrMove';

const out: string[] = [];
for await (const row of createInterface({ input: process.stdin })) {
  if (!row.trim()) continue;
  if (process.argv.includes('--clues')) {
    const { text, at } = JSON.parse(row) as { text: string; at: number };
    // (The line of the note it's in, as the reader takes them.)
    const from = text.lastIndexOf('\n', at) + 1;
    const line = clues(text.slice(from).split('\n')[0]);
    const i = line.findIndex((c) => c.at === at - from);
    if (line[i]?.as !== '<sq>') throw new Error(`No square at ${at} of: ${text}`);
    out.push(JSON.stringify({ clues: squareClues(line, i) }));
    continue;
  }
  const { id, moves, text } = JSON.parse(row) as { id: unknown; moves: string[]; text: string };
  const game: Position[] = [startPos()];
  for (const san of moves) {
    const r = playSan(game[game.length - 1], san);
    if (!r) throw new Error(`${String(id)}: ${san} isn't legal in ${moves.join(' ')}`);
    game.push(r.pos);
  }
  const n = moves.length;
  const ctx = n ? { bases: [game[n], game[n - 1]], basePlies: [n, n - 1], game } : { bases: [game[0]], basePlies: [0], game };
  const segs = noteSegments(text, ctx).map((s) => [s.text, s.move ? { san: s.move.san, ply: 2 * (s.move.before.fullmoves - 1) + (s.move.before.turn === 'black' ? 1 : 0), later: !!s.move.later, line: s.move.line } : null]);
  out.push(JSON.stringify({ id, segs }));
}
process.stdout.write(out.join('\n') + '\n');
