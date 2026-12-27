/**
 * A Lichess puzzle's solution, gone on with: Lichess asks for one line (your moves against the one reply it picked), and
 * leaves out every other reply you'd have had to see. For each of your moves in it the critical replies are worked out as
 * for a game's card (lib/solutionTree), and after its last move the line goes on as long as there's one move to find.
 *
 * Most of what that finds isn't worth asking: Lichess picks the toughest reply, so the others are mostly answered by
 * taking what's hanging (on 145 real puzzles rated 1600 to 2600, 84% of players at 2100 find the hardest answer of the
 * middle line). So a line is only added when enough players at your level would miss an answer in it (`found`, Maia), as
 * far as the last such answer, and when a deeper look agrees that it's the only one. Pure but for `ask`, the engine, and
 * `found`.
 */
import type { Position } from 'chessops/chess';
import { legalMoves, playUci, type Color } from './chess';
import { ONLY_MOVE } from './lineGain';
import { chance, solutionTree, STILL_WINNING, type Ask, type Line } from './solutionTree';

/** The most lines added to a puzzle: the ones closest to its start first (what you'd have to see before you play). */
export const MAX_ADDED = 2;
/** An answer this many players at your level find (the share of them who play it) is left out: nothing to learn. */
export const MOST_FIND = 0.67;
/** How deep an added answer is looked at again before it's asked. */
export const SURE_DEPTH = 20;

/** The share of players at your level who play `uci` in `pos` (0 to 1). Undefined: Maia can't say. */
export type Found = (pos: Position, uci: string) => Promise<number | undefined>;

const lands = (uci: string) => uci.slice(2, 4);

/**
 * Without Maia: the answer takes back what just took, or takes what your last move was attacking already. `before`: the
 * position before their reply.
 */
export function plainAnswer(before: Position, reply: string, answer: string): boolean {
  if (lands(answer) === lands(reply)) return true;
  if (!before.board.get(squareOf(lands(answer)))) return false;
  // (Your move again, as if they had passed.)
  const passed = before.clone();
  passed.turn = before.turn === 'white' ? 'black' : 'white';
  passed.epSquare = undefined;
  return legalMoves(passed).some((m) => m.uci === answer);
}
const squareOf = (name: string) => (name.charCodeAt(1) - 49) * 8 + name.charCodeAt(0) - 97;

/** Looked at deeper: still the engine's move, and still the only good one (a little less strictly than when it was found). */
export function stillOnly(lines: readonly Line[], uci: string, side: Color): boolean {
  const [best, next] = lines;
  if (best?.moves[0] !== uci) return false;
  if (!next) return true;
  const left = chance(next.eval, side);
  return left < STILL_WINNING + 5 && chance(best.eval, side) - left >= 0.7 * ONLY_MOVE;
}

/** The moves as the app writes them (castling is the king's move, e1g1), as far as they can be played. */
function standard(start: Position, moves: readonly string[]): string[] {
  const out: string[] = [];
  let pos = start;
  for (const uci of moves) {
    const m = playUci(pos, uci);
    if (!m) break;
    out.push(m.uci);
    pos = m.pos;
  }
  return out;
}

/** Lines of your answers beyond the puzzle's solution (`given`), each whole from its first move. Throws when the engine can't say. */
export async function addedLines(start: Position, given: readonly string[], ask: Ask, found: Found = async () => undefined): Promise<string[][]> {
  const out: string[][] = [];
  const solution = standard(start, given);
  const side = start.turn;

  /** The line as far as its last answer worth asking, `from` being where it leaves Lichess's. Undefined: there's none. */
  const worthAsking = async (line: readonly string[], from: number): Promise<string[] | undefined> => {
    let pos: Position = start;
    let before: Position = start;
    let end = 0;
    for (const [i, uci] of line.entries()) {
      if (i % 2 === 0 && i > from) {
        const share = await found(pos, uci);
        if (share === undefined ? !plainAnswer(before, line[i - 1], uci) : share < MOST_FIND) {
          if (!stillOnly(await ask(pos, 2, SURE_DEPTH), uci, side)) break;
          end = i + 1;
        }
      }
      before = pos;
      pos = playUci(pos, uci)!.pos;
    }
    return end ? line.slice(0, end) : undefined;
  };

  let pos: Position = start;
  for (let k = 0; k < solution.length && out.length < MAX_ADDED; k += 2) {
    const mine = playUci(pos, solution[k]);
    if (!mine || mine.pos.isEnd()) break;
    const { solution: main, variations } = await solutionTree(pos, solution[k], ask);
    for (const line of [main, ...variations]) {
      // (Their reply is Lichess's, or your answer to it is the one Lichess asks for anyway.)
      if (out.length >= MAX_ADDED || line.length < 3 || line[1] === solution[k + 1] || line[2] === solution[k + 2]) continue;
      const worth = await worthAsking([...solution.slice(0, k), ...line], k);
      if (worth) out.push(worth);
    }
    const theirs = solution[k + 1] && playUci(mine.pos, solution[k + 1]);
    if (!theirs) break;
    pos = theirs.pos;
  }
  return out;
}
