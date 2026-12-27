/**
 * The solution of a game card as a small tree: the move to find, then the replies of theirs you must have seen, each
 * with the answer it needs. One engine line isn't enough: after 20...Bxd3 its first choice, 21.Nh5+, is met by simply
 * taking the knight, while 21.gxf4 takes the queen and needs 21...Bxe2, and 21.Qxd3 needs 21...Qxf6.
 *
 * A reply of theirs is critical when
 *  1. a player would have to look at it: it's about as good as their best (REPLY_WITHIN), or it's a forcing one,
 *     a check or a capture that takes something for less than it costs them (testingReplies); and
 *  2. you have one answer to find: every other move of yours gives back ONLY_MOVE of win chance or more next to what
 *     the solution is worth (their best defense's evaluation), and leaves you short of clearly winning
 *     (STILL_WINNING). So a reply that loses to anything isn't asked, and where two moves of yours hold the line stops
 *     before it asks: no good move is ever called wrong; and
 *  3. the answer isn't simply taking the piece that just moved there (plainRecapture), when that's the only way to
 *     take it: a piece thrown away in a lost position; and
 *  4. another reply asked before doesn't have the same answer already.
 * Pure but for `ask`, the engine.
 */
import type { Position } from 'chessops/chess';
import { parseSquare } from 'chessops/util';
import { legalMoves, playUci, type Color, type PlayedMove } from './chess';
import { ONLY_MOVE } from './lineGain';
import { winFor, type Score } from './review';

/** One of the engine's lines in a position: its evaluation (White's view) and its moves (standard UCI). */
export interface Line {
  eval: Score;
  moves: readonly string[];
}
/** The engine's `lines` best lines in a position, to `depth`. Empty: it's over, or the engine couldn't say. */
export type Ask = (pos: Position, lines: number, depth: number) => Promise<readonly Line[]>;

/** The most lines a card asks for: the main one and two more. */
export const MAX_LINES = 3;
/** The most of your moves in one line, the first included. */
export const MAX_YOURS = 6;
/** A reply this close to their best (win chance) is about as good: worth asking whatever kind of move it is. */
export const REPLY_WITHIN = 5;
/**
 * A move that leaves you this well off (win chance: about +3, a piece up) is good enough, however much better another
 * is: a queen to be had instead of a rook, or a mate, when both win. (On 300 mistakes from real games it drops 8 of
 * 106 answers, 3 of the 4 that a deeper look doubted among them.)
 */
export const STILL_WINNING = 75;
/** How many of their replies the engine is asked for, and how deep; and how deep it looks at your answers to one. */
export const REPLIES = 5;
export const REPLIES_DEPTH = 16;
export const ANSWER_DEPTH = 14;
/** The most forcing replies looked at beyond the engine's own. */
export const TESTING_MOST = 4;

const VALUE = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 } as const;

const roleAt = (pos: Position, square: string) => pos.board.get(parseSquare(square)!)?.role;
const landsOn = (uci: string) => uci.slice(2, 4);

/** What a capture is worth to the side making it, everything taken back on that square in turn (points). */
function exchange(pos: Position, move: PlayedMove): number {
  const taken = roleAt(pos, landsOn(move.uci));
  const won = taken ? VALUE[taken] : 0;
  const back = legalMoves(move.pos).filter((m) => landsOn(m.uci) === landsOn(move.uci));
  if (!back.length) return won;
  // (The cheapest piece takes back, if it's worth it.)
  const cheapest = back.reduce((a, b) => (VALUE[roleAt(move.pos, a.uci.slice(0, 2))!] <= VALUE[roleAt(move.pos, b.uci.slice(0, 2))!] ? a : b));
  return won - Math.max(0, exchange(move.pos, cheapest));
}

/**
 * Their forcing replies a player must have looked at, whatever the engine thinks of them: a piece of yours taken for
 * less than it's worth, a check you can't answer by taking the piece that gives it, a pawn queening. Most taken first.
 */
export function testingReplies(pos: Position): string[] {
  const out: { uci: string; gain: number }[] = [];
  for (const m of legalMoves(pos)) {
    if (m.pos.isEnd()) continue;
    const gain = exchange(pos, m);
    const queens = m.uci.length > 4 && m.uci[4] === 'q';
    if (gain >= 3 || (queens && gain >= 0) || (m.uci.length < 5 && m.pos.isCheck() && gain >= 0)) out.push({ uci: m.uci, gain: gain + (queens ? 8 : 0) });
  }
  return out.sort((a, b) => b.gain - a.gain).map((x) => x.uci);
}

/** Your answer simply takes the piece that just moved there, the only way it can be taken: nothing to find. */
export function plainRecapture(after: Position, reply: string, answer: string): boolean {
  const square = landsOn(reply);
  return landsOn(answer) === square && legalMoves(after).filter((m) => landsOn(m.uci) === square).length === 1;
}

/** A win chance for deciding what's worth asking (a mate counts as a won position, +10). */
export const chance = (s: Score, side: Color) => winFor(s.mate ? { cp: s.mate > 0 ? 1000 : -1000 } : s, side);

/**
 * Your best answer is the only one that keeps what the solution is worth (`worth`: your win chance with it): the next
 * best gives back ONLY_MOVE of it or more, and isn't clearly winning itself. (Their reply was poor and you're better
 * still: a second move that keeps the solution's worth is fine.)
 */
export function onlyAnswer(lines: readonly Line[], side: Color, worth: number): boolean {
  const [best, next] = lines;
  if (!best || !next) return false;
  const left = chance(next.eval, side);
  return left < STILL_WINNING && Math.min(chance(best.eval, side), worth) - left >= ONLY_MOVE;
}

export interface SolutionTree {
  /** The main line: the move to find, and on through their most testing reply (standard UCI). */
  solution: string[];
  /** The other lines to answer, each whole from the first move. */
  variations: string[][];
}

/** The tree for a card: `first` is the move to find from `start`. Throws when the engine can't say. */
export async function solutionTree(start: Position, first: string, ask: Ask): Promise<SolutionTree> {
  const side = start.turn;
  const played = playUci(start, first);
  if (!played) return { solution: [first], variations: [] };
  if (played.pos.isEnd()) return { solution: [played.uci], variations: [] };
  const look = async (pos: Position, lines: number, depth: number) => {
    const got = await ask(pos, lines, depth);
    if (!got[0]?.moves.length) throw new Error("Stockfish didn't answer");
    return got;
  };
  const replies = await look(played.pos, REPLIES, REPLIES_DEPTH);
  const worth = chance(replies[0].eval, side);

  /** From `reply` on, as long as there's one move to find: your answers and their best replies. Undefined: nothing to find. */
  const follow = async (reply: string): Promise<string[] | undefined> => {
    const line: string[] = [];
    let asked = 0;
    let pos: Position = played.pos;
    let next: string | undefined = reply;
    for (let yours = 1; next && yours < MAX_YOURS; yours++) {
      const theirs = playUci(pos, next);
      if (!theirs || theirs.pos.isEnd()) break;
      const answers = await look(theirs.pos, 2, ANSWER_DEPTH);
      const answer = playUci(theirs.pos, answers[0].moves[0]);
      if (!answer) break;
      const forced = !answers[1];
      if (!forced && !onlyAnswer(answers, side, worth)) break;
      line.push(theirs.uci, answer.uci);
      // (Forced moves and plain recaptures are only passed through, on the way to something to find.)
      if (answer.pos.isCheckmate() || (!forced && !plainRecapture(theirs.pos, theirs.uci, answer.uci))) asked = line.length;
      if (answer.pos.isEnd()) break;
      pos = answer.pos;
      next = answers[0].moves[1];
    }
    return asked ? line.slice(0, asked) : undefined;
  };

  // Their replies in the order they matter: the engine's own, best first (those about as good, and the forcing ones
  // among them), then the forcing ones it doesn't think much of.
  const testing = testingReplies(played.pos);
  const theirBest = 100 - worth;
  const order: { uci: string; answer?: string }[] = replies
    .filter((l) => theirBest - (100 - chance(l.eval, side)) <= REPLY_WITHIN || testing.includes(l.moves[0]))
    .map((l) => ({ uci: l.moves[0], answer: l.moves[1] }));
  for (const uci of testing.filter((u) => !replies.some((l) => l.moves[0] === u)).slice(0, TESTING_MOST)) order.push({ uci });

  const lines: string[][] = [];
  const answered = new Set<string>();
  for (const r of order) {
    if (lines.length >= MAX_LINES) break;
    if (r.answer && answered.has(r.answer)) continue;
    const line = await follow(r.uci);
    if (!line || answered.has(line[1])) continue;
    answered.add(line[1]);
    lines.push([played.uci, ...line]);
  }
  return { solution: lines[0] ?? [played.uci], variations: lines.slice(1) };
}
