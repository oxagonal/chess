/**
 * Stockfish's lines in a position the tablebase knows (7 pieces or fewer), put right by it: Stockfish calls many a drawn
 * rook endgame better for one side, and the tablebase says only win, draw or loss, so each does what it's good at. The
 * result of a move is the tablebase's, which moves are the most testing is Stockfish's. Pure.
 */
import { afterMove, type Outcome, type TbAnswer } from './endgame';
import type { Color } from './chess';
import type { Score } from './review';
import type { Line } from './solutionTree';

/** What a won position counts as, at least (centipawns). */
const WON = 900;
const RANK: Record<Outcome, number> = { win: 2, draw: 1, loss: 0 };

export function withTablebase(lines: readonly Line[], tb: TbAnswer, mover: Color, most: number): Line[] {
  const sign = mover === 'white' ? 1 : -1;
  const evalOf = (o: Outcome, was?: Score): Score => {
    const cp = was?.mate !== undefined ? Math.sign(was.mate) * WON * sign : (was?.cp ?? 0) * sign;
    return { cp: sign * (o === 'win' ? Math.max(WON, cp) : o === 'loss' ? Math.min(-WON, cp) : 0) };
  };
  const of = (uci: string) => {
    const m = tb.moves.find((x) => x.uci === uci);
    return m && afterMove(m);
  };
  const known = lines.flatMap((l) => {
    const o = of(l.moves[0]);
    return o ? [{ o, line: { eval: evalOf(o, l.eval), moves: l.moves } }] : [];
  });
  // (A move that wins and that Stockfish's few lines leave out: there's more than one answer, or a better one.)
  const best = Math.max(...tb.moves.map((m) => RANK[afterMove(m) ?? 'loss']), 0);
  const rest = tb.moves.flatMap((m) => {
    const o = afterMove(m);
    return o && RANK[o] === best && !known.some((k) => k.line.moves[0] === m.uci) ? [{ o, line: { eval: evalOf(o), moves: [m.uci] } }] : [];
  });
  return [...known, ...rest].sort((a, b) => RANK[b.o] - RANK[a.o]).slice(0, most).map((x) => x.line);
}

/** "a win became a draw" */
export const becameText = (had: Outcome, left: Outcome) => `${had === 'win' ? 'a win' : 'a draw'} became ${left === 'draw' ? 'a draw' : left === 'loss' ? 'a loss' : 'a win'}`;
