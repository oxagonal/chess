/**
 * Endgame practice against perfect defense: Lichess's tablebase knows the result of every position
 * with up to 7 pieces, and of every move from it — so a move that lets a win (or a draw) slip is
 * caught on the spot, and the other side always defends as well as it can. Drills are the classic
 * endgames (data/endgames) and positions from your own games where you let one slip; each comes
 * back spaced, sooner when you slipped. Pure: the tablebase answers come from services/tablebase.
 */
import type { Position } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { Move, NormalMove, Role } from 'chessops/types';
import { makeUci, parseUci } from 'chessops/util';
import { keyOf, type Color } from './chess';
import { startOfDay } from './tacticCards';

/** The tablebase's verdict for the side to move (Lichess's categories). */
export type TbCategory =
  | 'win'
  | 'unknown'
  | 'syzygy-win'
  | 'maybe-win'
  | 'cursed-win'
  | 'draw'
  | 'blessed-loss'
  | 'maybe-loss'
  | 'syzygy-loss'
  | 'loss';

export interface TbMove {
  uci: string;
  san: string;
  /** For the side to move after it. */
  category: TbCategory;
  dtz: number | null;
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
}

export interface TbAnswer {
  category: TbCategory;
  dtz: number | null;
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
  insufficient_material: boolean;
  /** Best first, for the side to move. */
  moves: TbMove[];
}

export type Outcome = 'win' | 'draw' | 'loss';
const RANK: Record<Outcome, number> = { loss: 0, draw: 1, win: 2 };

/** What the side to move gets with best play, under the 50-move rule (a cursed win is a draw). */
export function outcomeOf(c: TbCategory): Outcome | undefined {
  switch (c) {
    case 'win':
    case 'syzygy-win':
    case 'maybe-win':
      return 'win';
    case 'cursed-win':
    case 'draw':
    case 'blessed-loss':
      return 'draw';
    case 'loss':
    case 'syzygy-loss':
    case 'maybe-loss':
      return 'loss';
    default:
      return undefined;
  }
}

const flip = (o: Outcome): Outcome => (o === 'win' ? 'loss' : o === 'loss' ? 'win' : 'draw');

/** What a move leaves you (the side that played it): the opposite of what the other side then has. */
export function afterMove(m: TbMove): Outcome | undefined {
  const o = outcomeOf(m.category);
  return o && flip(o);
}

/** At least as good as `goal`. */
export const holds = (o: Outcome | undefined, goal: Outcome) => o !== undefined && RANK[o] >= RANK[goal];
export const worse = (a: Outcome, b: Outcome) => RANK[a] < RANK[b];

export interface Judged {
  /** Your move keeps the goal (or better). */
  ok: boolean;
  /** What it leaves you. */
  now?: Outcome;
  /** The moves that would have kept it, best first. */
  keepers: TbMove[];
  move?: TbMove;
}

/** Your move `uci` in a position the tablebase answered `tb` for, against the goal. */
export function judgeMove(tb: TbAnswer, uci: string, goal: Outcome): Judged {
  const keepers = keepersOf(tb, goal);
  const move = tb.moves.find((m) => m.uci === uci);
  const now = move && afterMove(move);
  return { ok: holds(now, goal), now, keepers, move };
}

/** The moves that keep `goal` (or better) for the side to move. */
export const keepersOf = (tb: TbAnswer, goal: Outcome) => tb.moves.filter((m) => holds(afterMove(m), goal));

/** A position's moves by what each leaves the side that plays it (the analysis board's list), best first. */
export function movesByOutcome(tb: TbAnswer): Record<Outcome, TbMove[]> {
  const out: Record<Outcome, TbMove[]> = { win: [], draw: [], loss: [] };
  for (const m of tb.moves) {
    const o = afterMove(m);
    if (o) out[o].push(m);
  }
  return out;
}

/**
 * What a move did, for the side that played it: what it had before (`was`), what the move leaves it
 * (`now`), and whether it was the only move that kept `was`.
 */
export function moveEffect(before: TbAnswer, uci: string): { was: Outcome; now: Outcome; only: boolean } | undefined {
  const was = outcomeOf(before.category);
  const move = before.moves.find((m) => m.uci === uci);
  const now = move && afterMove(move);
  if (!was || !now) return undefined;
  return { was, now, only: now === was && before.moves.filter((m) => afterMove(m) === was).length === 1 };
}

/** Moves to mate from a tablebase distance (plies), when it knows one (up to 5 pieces). */
export const mateIn = (dtm: number | null) => (dtm ? Math.ceil(Math.abs(dtm) / 2) : undefined);

/**
 * One outcome's moves (movesByOutcome) in order of the tablebase's distances, and the best of them.
 * DTM, distance to mate: half-moves to mate after the move (Lichess has it for 5 pieces or fewer).
 * DTZ, distance to zeroing: half-moves to the next capture or pawn move on the quickest way that keeps
 * the result (every position up to 7 pieces). Winning, the shortest is best (the lowest DTM mates
 * fastest; the lowest DTZ is the sure way to win before the 50-move rule); losing, the longest holds
 * out longest. By DTM when every move has one, else by DTZ; a draw is a draw (no order). Ties keep
 * the tablebase's order.
 */
export function rankByDistance(moves: readonly TbMove[], o: Outcome): { moves: TbMove[]; best: TbMove[]; by?: 'dtm' | 'dtz' } {
  if (o === 'draw' || !moves.length) return { moves: [...moves], best: [] };
  const by = moves.every((m) => m.dtm !== null) ? 'dtm' : moves.every((m) => m.dtz !== null) ? 'dtz' : undefined;
  if (!by) return { moves: [...moves], best: [] };
  const d = (m: TbMove) => Math.abs(m[by] ?? 0);
  const sorted = [...moves].sort((a, b) => (o === 'win' ? d(a) - d(b) : d(b) - d(a)));
  return { moves: sorted, best: sorted.filter((m) => d(m) === d(sorted[0])), by };
}

/**
 * The other side's best replies, all equal: the best result it can get, and then
 * - losing, the slowest loss: the longest way to mate (DTM) when every move has one (up to 5 pieces),
 *   else the longest to the next capture or pawn move (DTZ). Lichess lists a losing side's moves by
 *   DTZ, which shies away from every capture and pawn move, its own too, and often has several moves
 *   that hold out just as long by DTM: all of them are weighed (pickReply), not just its first;
 * - winning, the quickest win (the same distances, shortest first);
 * - in a draw, every drawing move (a draw is a draw; the tablebase lists captures first, with a
 *   distance of 0 the others don't have), the ones that would win but for the 50-move rule first.
 */
export function bestReplies(tb: TbAnswer): TbMove[] {
  const by = movesByOutcome(tb);
  if (by.win.length) return fastestOrSlowest(by.win, 'win');
  if (by.draw.length) return [...by.draw].sort((a, b) => drawOrder(a) - drawOrder(b));
  return fastestOrSlowest(by.loss, 'loss');
}
/** A move that leaves the other side a lost position only the 50-move rule saves is the hardest draw for it. */
const drawOrder = (m: TbMove) => (m.category === 'blessed-loss' ? 0 : m.category === 'cursed-win' ? 2 : 1);
function fastestOrSlowest(moves: TbMove[], o: Outcome): TbMove[] {
  const r = rankByDistance(moves, o);
  // (No distances to go by: the tablebase's first and those like it.)
  return r.best.length ? r.best : moves.filter((m) => m.category === moves[0].category && m.dtz === moves[0].dtz && m.dtm === moves[0].dtm);
}

/** An engine's move for the side to move, its evaluation from White's side. */
export interface EngineReply {
  uci: string;
  cp?: number;
  mate?: number;
}
/** Replies within this of the engine's best (centipawns) are about as testing as it is. */
export const TESTING_CP = 50;
/** The tablebase can't rank these replies itself: more than one, and no distance to mate to tell a stubborn loss from a quick one. */
export function wantsEngine(tb: TbAnswer): boolean {
  const by = movesByOutcome(tb);
  if (by.win.length) return false;
  if (by.draw.length) return by.draw.length > 1;
  return by.loss.length > 1 && !by.loss.every((m) => m.dtm !== null);
}
/**
 * The other side's best replies where the tablebase alone can't tell (wantsEngine): with 6 or 7 pieces it only counts to
 * the next capture or pawn move, and with a pawn ready to be pushed every losing move counts the same, so a bishop given
 * away to a fork was as good as any (and left the fewest winning moves, the fork). So of the moves that keep the best
 * result, the ones the engine finds about as good as its best, its best first. Without the engine, bestReplies.
 */
export function testingReplies(tb: TbAnswer, engine: readonly EngineReply[], mover: Color): TbMove[] {
  if (!wantsEngine(tb)) return bestReplies(tb);
  const by = movesByOutcome(tb);
  const pool = by.draw.length ? by.draw : by.loss;
  const worth = (e: EngineReply) => (mover === 'white' ? 1 : -1) * (e.mate !== undefined ? Math.sign(e.mate) * (100_000 - Math.abs(e.mate)) : (e.cp ?? 0));
  const scored = pool.flatMap((m) => {
    const e = engine.find((x) => x.uci === m.uci);
    return e ? [{ m, v: worth(e) }] : [];
  });
  if (!scored.length) return bestReplies(tb);
  const best = Math.max(...scored.map((x) => x.v));
  return scored
    .filter((x) => x.v >= best - TESTING_CP)
    .sort((a, b) => drawOrder(a.m) - drawOrder(b.m) || b.v - a.v)
    .map((x) => x.m);
}

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };

/**
 * Roughly how much material a move gives away at once (0 if none): a piece left where it can be taken
 * for nothing, or for less than it's worth, less what the move took. A quick look, not a search: the
 * tablebase says the result is the same either way, but no one trying to win throws a knight away.
 */
export function materialRisk(pos: Position, uci: string): number {
  const move = parseUci(uci);
  if (!move || !('from' in move)) return 0;
  const mover = pos.turn;
  const them = mover === 'white' ? 'black' : 'white';
  const taken = pos.board.get(move.to);
  const took = taken ? VALUE[taken.role] : pos.board.pawn.has(move.from) && pos.epSquare === move.to ? 1 : 0;
  const after = pos.clone();
  after.play(move);
  let lose = 0;
  for (const sq of after.board[mover]) {
    const piece = after.board.get(sq);
    if (!piece || piece.role === 'king') continue;
    const attackers = after.kingAttackers(sq, them, after.board.occupied);
    if (attackers.isEmpty()) continue;
    const defended = after.kingAttackers(sq, mover, after.board.occupied).nonEmpty();
    let cheapest = Infinity;
    for (const a of attackers) {
      const r = after.board.get(a)?.role;
      // A king can only take what isn't defended.
      if (r && !(r === 'king' && defended)) cheapest = Math.min(cheapest, VALUE[r]);
    }
    if (cheapest === Infinity) continue;
    lose = Math.max(lose, defended ? VALUE[piece.role] - cheapest : VALUE[piece.role]);
  }
  return Math.max(0, lose - took);
}

/** Material a move takes (pawns; en passant a pawn). */
export function materialTaken(pos: Position, uci: string): number {
  const move = parseUci(uci);
  if (!move || !('from' in move)) return 0;
  const taken = pos.board.get(move.to);
  if (taken) return VALUE[taken.role];
  return pos.board.pawn.has(move.from) && pos.epSquare === move.to ? 1 : 0;
}

/** Moves in order of how little material they give away (the tablebase's order otherwise). */
export function safestFirst(pos: Position, moves: TbMove[]): TbMove[] {
  return moves
    .map((m, i) => ({ m, i, risk: materialRisk(pos, m.uci) }))
    .sort((a, b) => a.risk - b.risk || a.i - b.i)
    .map((x) => x.m);
}

/** One of the other side's replies, with what's known of it (pickReply). */
export interface ReplyOption {
  move: TbMove;
  after?: TbAnswer;
  ends?: boolean;
  risk?: number;
  again?: boolean;
  times?: number;
  far?: number;
  lets?: boolean;
}
/** How far a side's king is from the pawns it has business with: the other side's, or with none of those its own. */
export function kingToPawns(pos: Position, side: Color): number {
  const king = pos.board.kingOf(side);
  const theirs = pos.board.pawn.intersect(pos.board[side === 'white' ? 'black' : 'white']);
  const pawns = [...(theirs.nonEmpty() ? theirs : pos.board.pawn)];
  if (king === undefined || !pawns.length) return 0;
  return Math.min(...pawns.map((p) => Math.max(Math.abs((p & 7) - (king & 7)), Math.abs((p >> 3) - (king >> 3)))));
}
/**
 * Of the other side's equal best replies, the one that leaves you the fewest moves that keep the goal
 * (the hardest to answer). `after`: the tablebase's answer once it's played (unknown: after the known
 * ones); `ends`: it would end the drill (a repetition, a draw locked in…), only if they all do; `risk`:
 * material it gives away (materialLost), only if they all do; `again`: it brings back a position already on the board, only
 * if they all do; `lets`: it lets you queen, in a draw (letsQueen), only if the rest repeat or lose something; `times`: how
 * often you've played against it, fewest first of those that test you as much; `far`: its king's way to the pawns, the
 * shortest of those. Ties keep the order given. In a draw, one you can't answer wrong (every move holds, or you have only
 * one) is no test, however few they are: after those that are.
 */
export function pickReply(options: ReplyOption[], goal: Outcome): TbMove | undefined {
  const left = (after: TbAnswer) => {
    const n = keepersOf(after, goal).length;
    return n + (goal === 'draw' && n === after.moves.length ? NO_TEST : 0);
  };
  const score = (o: ReplyOption) => (o.ends ? 1e6 : 0) + (o.risk ?? 0) * 1e4 + (o.again ? 5e3 : 0) + (o.lets ? 4e3 : 0) + (o.after ? left(o.after) : 1e3);
  const least = Math.min(...options.map(score));
  const tied = options.filter((o) => score(o) === least);
  // (Only of the same kind: a draw the 50-move rule alone saves is harder than another.)
  const same = tied.filter((o) => o.move.category === tied[0].move.category);
  const by = (o: ReplyOption) => (o.times ?? 0) * 100 + (o.far ?? 0);
  return same.reduce<ReplyOption | undefined>((best, o) => (best && by(best) <= by(o) ? best : o), undefined)?.move;
}

/** (More than the moves there are in any ending.) */
const NO_TEST = 200;

/**
 * You can queen at once and have something for it: nothing takes the new queen, or you take back what does (a queen given
 * for the pawn: 1...Qb4 2.f8=Q Qxf8+ 3.Kxf8). Holding a draw, that's the end of the test. Your move; `after`: the tablebase's answer
 * for it, if it's there (queening has to hold the draw).
 */
export function letsQueen(pos: Position, after?: TbAnswer): boolean {
  const last = pos.turn === 'white' ? 7 : 0;
  const holds = after && new Set(keepersOf(after, 'draw').map((m) => m.uci));
  return movesFrom(pos).some((m) => {
    if (!pos.board.pawn.has(m.from) || m.to >> 3 !== last) return false;
    const queen: NormalMove = { ...m, promotion: 'queen' };
    if (holds && !holds.has(makeUci(queen))) return false;
    const queened = played(pos, queen);
    return movesFrom(queened).every((t) => t.to !== m.to || canTake(played(queened, t), m.to));
  });
}

/**
 * A draw where your pawn is about to queen (queen or rook against it): the other side's drawing moves that don't let it, for
 * the tablebase to weigh. Every one of them is 0.00 to it and to Stockfish, and there can be thirty, most of them just
 * waiting while you queen. `stop`: in turns, the quiet ones (a pin, a guard on the last square) and the checks, those that
 * leave you the fewest moves first, a piece left to be taken last; `rest`: the ones that let you queen. Undefined: nothing to
 * choose, no move of theirs does or they all do.
 */
export function stopsQueening(pos: Position, tb: TbAnswer): { stop: TbMove[]; rest: TbMove[] } | undefined {
  const all = movesByOutcome(tb).draw.flatMap((m) => {
    const move = parseUci(m.uci);
    if (!move) return [];
    const next = played(pos, move);
    return [{ m, lets: letsQueen(next), check: next.isCheck(), replies: movesFrom(next).length, risk: materialRisk(pos, m.uci) }];
  });
  if (!all.some((x) => x.lets) || all.every((x) => x.lets)) return undefined;
  const stops = all.filter((x) => !x.lets).sort((a, b) => a.risk - b.risk || a.replies - b.replies);
  const [quiet, checks] = [stops.filter((x) => !x.check), stops.filter((x) => x.check)];
  const turns = stops.flatMap((_, i) => [quiet[i], checks[i]]).filter((x) => !!x);
  return { stop: [...turns.filter((x) => !x.risk), ...turns.filter((x) => x.risk)].map((x) => x.m), rest: all.filter((x) => x.lets).map((x) => x.m) };
}

/**
 * Winning, and you can queen at once with nothing to take the queen: the drill would be over (see finished). `after`: the
 * tablebase's answer for the position, your move.
 */
export function queensAtOnce(pos: Position, after: TbAnswer): boolean {
  return keepersOf(after, 'win').some((m) => {
    const move = m.uci.endsWith('q') ? parseUci(m.uci) : undefined;
    if (!move || !('from' in move)) return false;
    return !canTake(played(pos, move), move.to);
  });
}

/** The position after a move. */
function played(pos: Position, move: Move): Position {
  const next = pos.clone();
  next.play(move);
  return next;
}
const movesFrom = (pos: Position): NormalMove[] => [...pos.allDests()].flatMap(([from, dests]) => [...dests].map((to): NormalMove => ({ from, to })));

/**
 * Queening here runs into a trick: a check after it that every answer pays for, with the queen (taken next) or a stalemate.
 * Your move. Looked up on the device, no tablebase: it's which of their tries to ask about first.
 */
export function queeningTrapped(pos: Position): boolean {
  const last = pos.turn === 'white' ? 7 : 0;
  return movesFrom(pos).some((m) => {
    if (!pos.board.pawn.has(m.from) || m.to >> 3 !== last) return false;
    const queened = played(pos, { ...m, promotion: 'queen' });
    if (canTake(queened, m.to)) return false;
    return movesFrom(queened).some((check) => {
      const checked = played(queened, check);
      if (!checked.isCheck()) return false;
      const you = checked.turn;
      return movesFrom(checked).every((answer) => {
        const after = played(checked, answer);
        return after.isStalemate() || [...after.board[you].intersect(after.board.queen)].some((q) => canTake(after, q));
      });
    });
  });
}

/**
 * The losing side's other tries, when its slowest loss lets you queen at once (Saavedra: the longest way to mate is to let
 * the pawn through and play rook against queen, so its stalemate trick never came up): every other losing move, the ones
 * that set a trap for the queen first, then checks, then the slowest.
 */
export function otherTries(pos: Position, tb: TbAnswer, not: readonly TbMove[]): TbMove[] {
  const by = movesByOutcome(tb);
  if (by.win.length || by.draw.length) return [];
  const order = (m: TbMove) => {
    const move = parseUci(m.uci);
    if (!move) return 3;
    const next = played(pos, move);
    return queeningTrapped(next) ? 0 : next.isCheck() ? 1 : 2;
  };
  return rankByDistance(by.loss, 'loss')
    .moves.filter((m) => !not.includes(m))
    .map((m, i) => ({ m, i, o: order(m) }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.m);
}

/**
 * Material (in pawns) a reply loses by force in the next two moves: a pawn or a piece left to be taken, or a fork. Your first
 * move is one that keeps the goal (a rook you can't take without stalemate isn't lost). `next`: the position after the
 * reply, your move; `after`: the tablebase's answer for it (without one, any move of yours: a first guess, on the device).
 */
export function materialLost(pos: Position, uci: string, next: Position, after: TbAnswer | undefined, goal: Outcome): number {
  const yours = after ? keepersOf(after, goal).map((m) => m.uci) : movesFrom(next).map((m) => makeUci(m));
  const won = yours.map((u) => {
    const move = parseUci(u);
    return move ? materialTaken(next, u) - gain(played(next, move), true) : 0;
  });
  return Math.max(0, Math.max(0, ...won) - materialTaken(pos, uci));
}
/** What the side to move wins with its best move (`any`), or only by taking something (or nothing: it needn't). */
function gain(pos: Position, any: boolean): number {
  const moves = movesFrom(pos);
  if (!moves.length) return pos.isCheck() ? -MATED : 0;
  let best = any ? -MATED : 0;
  for (const m of moves) {
    const takes = materialTaken(pos, makeUci(m));
    if (!any && !takes) continue;
    best = Math.max(best, takes - gain(played(pos, pos.board.pawn.has(m.from) && (m.to < 8 || m.to >= 56) ? { ...m, promotion: 'queen' } : m), false));
  }
  return best;
}
/** (Being mated: worse than losing everything.) */
const MATED = 100;

/** Pieces on the board, kings included (the tablebase knows up to 7). */
export function pieceCount(pos: Position): number {
  return pos.board.occupied.size();
}
export const TB_PIECES = 7;

/** The other side has nothing but its king. */
export function bareKing(pos: Position, side: Color): boolean {
  return pos.board[side].size() === 1;
}

/** The side to move can take what's on `sq` (a legal capture there). */
export function canTake(pos: Position, sq: number): boolean {
  for (const [, dests] of pos.allDests()) if (dests.has(sq)) return true;
  return false;
}

/**
 * Their king alone against your queen or rook: the rest is a basic mate. (Against a bishop, a knight or
 * pawns it isn't: the pawn still has to queen, the bishop may be the wrong one for a rook's pawn, and
 * stalemate is never far away.) Not while their king can take the piece (then it isn't over yet).
 */
export function basicMateLeft(pos: Position, you: Color): boolean {
  if (!bareKing(pos, you === 'white' ? 'black' : 'white')) return false;
  for (const sq of pos.board[you].intersect(pos.board.queen.union(pos.board.rook))) if (pos.turn === you || !canTake(pos, sq)) return true;
  return false;
}

/**
 * A drill is done: mated (or, for a win that isn't a mating drill, you promoted and the new piece can't
 * be taken at once, or their king is alone against your queen or rook, with the win intact); a draw
 * held for HOLD_MOVES of your moves, the game drawn, or the draw locked in (they can't mate you with
 * what they have left).
 */
export const HOLD_MOVES = 10;

export function finished(opts: {
  pos: Position;
  you: Color;
  goal: 'win' | 'draw';
  mateOnly?: boolean;
  /** Your moves so far (all keeping the goal). */
  yourMoves: number;
  /** Your last move, when it promoted (UCI, e.g. a2a1q). */
  promoted?: string;
  /** The position has come up three times. */
  repeated?: boolean;
}): string | undefined {
  const { pos, you, goal } = opts;
  if (pos.isCheckmate()) return pos.turn === you ? undefined : 'Checkmate.';
  if (goal === 'win') {
    if (opts.mateOnly) return undefined;
    // (A queen they take next move is no promotion: then it goes on. A rook or less is there for a reason, such as
    // stalemate, and rook against rook still has to be won: it goes on too.)
    const to = opts.promoted ? parseUci(opts.promoted) : undefined;
    if (to && 'from' in to && to.promotion === 'queen' && !canTake(pos, to.to)) return 'Promoted, and it’s still a win.';
    if (basicMateLeft(pos, you)) return 'Their king is on its own against your major piece: the rest is a basic mate.';
    return undefined;
  }
  if (pos.isStalemate()) return 'Stalemate: drawn.';
  if (pos.isInsufficientMaterial()) return 'Not enough material left to mate: drawn.';
  // The draw can't slip any more: they have nothing to mate you with.
  if (pos.hasInsufficientMaterial(you === 'white' ? 'black' : 'white')) return 'They don’t have enough left to mate you: drawn.';
  if (opts.repeated) return 'The same position a third time: drawn.';
  if (opts.yourMoves >= HOLD_MOVES) return `You held it for ${HOLD_MOVES} moves.`;
  return undefined;
}

/**
 * Repetition when you're the one winning: a position on the board a third time is a draw, so moving
 * about without getting anywhere throws the win away even though every move "keeps it". What your
 * move does (`after`: the position it leaves; `before`: every position up to it, the start included):
 * - 'third': the same position a third time;
 * - 'lets-them': their `reply` would make one a third time;
 * - 'second': the same position a second time (a warning).
 * Only moves that undo nothing (no capture, no pawn move) can bring a position back.
 */
export type Repetition = { kind: 'third' } | { kind: 'lets-them'; reply: string } | { kind: 'second' };

export function repetitionAfter(after: Position, before: readonly Position[]): Repetition | undefined {
  const seen = new Map<string, number>();
  for (const p of before) seen.set(keyOf(p), (seen.get(keyOf(p)) ?? 0) + 1);
  const times = (seen.get(keyOf(after)) ?? 0) + 1;
  if (times >= 3) return { kind: 'third' };
  for (const [from, dests] of after.allDests()) {
    if (after.board.pawn.has(from)) continue;
    for (const to of dests) {
      if (after.board.occupied.has(to)) continue;
      const r = after.clone();
      const move = { from, to };
      const san = makeSan(r, move);
      r.play(move);
      if ((seen.get(keyOf(r)) ?? 0) >= 2) return { kind: 'lets-them', reply: san };
    }
  }
  return times === 2 ? { kind: 'second' } : undefined;
}

/** A position you added yourself (from a video, a book, a lesson): what it is and where it's from. */
export interface CustomEndgame {
  title: string;
  /** The idea, in your words (shown as the hint). */
  idea?: string;
  /** Where it's from: a video (with its time), a page. */
  url?: string;
  /** The moves shown there (SAN, from the position): guessed through before you play it. */
  line?: string[];
  addedAt: number;
}

/** How a position from your game went wrong. */
export type GameSlipKind =
  /** A move let the result slip (the tablebase, 7 pieces or fewer). */
  | 'slip'
  /** You resigned a position the tablebase says you could hold (or win). */
  | 'resigned'
  /** You agreed a draw in a position the tablebase says you were winning. */
  | 'agreed'
  /** Clearly winning (more than 7 pieces) and you didn't win: from where the win stopped being simple. */
  | 'conversion'
  /** About level (more than 7 pieces) and you lost: from where it went wrong. */
  | 'hold';

/** Your record with a drill, synced: when it comes back, and how it went. */
export interface EndgameProgress {
  /**
   * A drill's id (data/endgames); `g:${gameId}` for a position from one of your games (`p:${gameId}`
   * with more than 7 pieces); `c:${id}` for one you added.
   */
  id: string;
  source: 'set' | 'game' | 'custom';
  /** A game's or your own drill: the position (with its clocks), the goal, and the game. */
  fen?: string;
  goal?: 'win' | 'draw';
  game?: {
    id: string;
    opponent: string;
    playedAt: number;
    you: Color;
    ply: number;
    played: string;
    best: string[];
    kind?: GameSlipKind;
    /** Your clock there (seconds), when the game had clocks. */
    clock?: number;
  };
  /** More than 7 pieces: played against a weaker Stockfish and judged by the result, not the tablebase. */
  practical?: boolean;
  /** A position you added. */
  custom?: CustomEndgame;
  /** Your note after a try (what went wrong in the game, the plan): shown next time. */
  note?: string;
  tries: number;
  /** Finished without a slip (or help). */
  clean: number;
  /** Clean in a row. */
  streak: number;
  /** Index into REVIEW_DAYS. */
  step: number;
  due?: number;
  lastAt?: number;
  lastClean?: boolean;
  modifiedAt?: number;
}

/** A game whose endgame has been checked (nothing to practice, or its drill made): `scan:${gameId}`. */
export const scanId = (gameId: string) => `scan:${gameId}`;
export const gameDrillId = (gameId: string) => `g:${gameId}`;
/** A game checked for endgames with more than 7 pieces you didn't convert or hold (from its computer review). */
export const practicalScanId = (gameId: string) => `pscan:${gameId}`;
export const practicalDrillId = (gameId: string) => `p:${gameId}`;
export const customDrillId = (id: string) => `c:${id}`;
/** A row that's a drill to play (not a note that a game was checked). */
export const isDrillRow = (p: EndgameProgress) => !!p.fen && (p.source === 'custom' || !!p.game);

/**
 * Days until a drill comes back, by clean finishes in a row. Past two months the gaps keep growing:
 * the classics are learned once and kept up now and then (Müller: "you learn it once and you profit
 * for a lifetime"), not drilled forever.
 */
export const REVIEW_DAYS = [1, 3, 7, 21, 60, 150, 365];

/* -------------------------------------------------------------- the clock */

/** A drill's clock: seconds to start with, and added after each of your moves. */
export interface DrillClock {
  base: number;
  inc: number;
}
/** Clean finishes in a row before a drill is played against the clock (first learn it, then do it in time). */
export const TIMED_AFTER = 2;
export const timedNow = (p: Pick<EndgameProgress, 'streak'> | undefined) => (p?.streak ?? 0) >= TIMED_AFTER;
/** About a blitz game's endgame: a minute for most, more for the long mates and the practical ones. */
export function clockFor(d: { practical?: boolean; hard?: boolean }): DrillClock {
  if (d.practical) return { base: 240, inc: 3 };
  return d.hard ? { base: 150, inc: 3 } : { base: 60, inc: 3 };
}
/** "1:05" */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------- practical endgames */

/**
 * A practical endgame (more than 7 pieces) is judged by its result, not move by move (Nate Solon: an
 * engine's "best" isn't the point; getting there is). Against a weaker Stockfish, with the engine's
 * evaluation after each of its replies (yours, in centipawns; a mate counts as ±10000):
 * - win: done once it's clearly decided (WON_CP for two replies running) or the tablebase (7 pieces
 *   or fewer) says it's won; slipped once the edge is gone (under GONE_CP for three) or it's lost;
 * - draw: held once you've kept it level for HELD_MOVES moves or the tablebase says it's held; slipped
 *   once it's clearly lost (LOST_CP for two replies running).
 */
export const PRACTICAL = { WON_CP: 500, GONE_CP: 80, LOST_CP: -300, HELD_MOVES: 20, LEVEL_CP: -150 } as const;
export type PracticalVerdict = { result: 'done' | 'slipped'; why: string };

export function practicalVerdict(evals: readonly number[], goal: 'win' | 'draw', yourMoves: number, you: Color = 'white'): PracticalVerdict | undefined {
  const last = (n: number) => (evals.length >= n ? evals.slice(-n) : undefined);
  // (Written from White's side, like every evaluation here: yours, turned round when you're Black.)
  const pawns = (cp: number) => (Math.abs(cp) >= 10_000 ? 'a forced mate' : whiteSide(you === 'white' ? cp : -cp));
  const now = () => pawns(evals[evals.length - 1]);
  const lost = last(2)?.every((e) => e <= PRACTICAL.LOST_CP);
  if (goal === 'win') {
    if (last(2)?.every((e) => e >= PRACTICAL.WON_CP)) return { result: 'done', why: `It's clearly won now (${now()}).` };
    if (lost) return { result: 'slipped', why: `It's turned against you (${now()}).` };
    if (last(3)?.every((e) => e < PRACTICAL.GONE_CP)) return { result: 'slipped', why: `The win is gone (${now()}): it's about level now.` };
    return undefined;
  }
  if (lost) return { result: 'slipped', why: `It's lost now (${now()}).` };
  if (yourMoves >= PRACTICAL.HELD_MOVES && (evals[evals.length - 1] ?? 0) >= PRACTICAL.LEVEL_CP) return { result: 'done', why: `You held it for ${PRACTICAL.HELD_MOVES} moves.` };
  return undefined;
}

/** Centipawns from White's side as pawns: "+1.2" (White is better), "−0.4" (Black is), "0.0". */
export function whiteSide(cp: number): string {
  const v = Math.round(cp / 10) / 10;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

/** What the tablebase's verdict (once it's down to 7 pieces) means for a practical endgame. */
export function practicalByTablebase(o: Outcome | undefined, goal: 'win' | 'draw'): PracticalVerdict | undefined {
  if (!o) return undefined;
  if (holds(o, goal)) return { result: 'done', why: goal === 'win' ? 'Down to 7 pieces, and the tablebase says it’s a win: converted.' : 'Down to 7 pieces, and the tablebase says you hold it.' };
  return { result: 'slipped', why: `Down to 7 pieces, and the tablebase says it’s ${o === 'loss' ? 'lost' : 'only a draw'}.` };
}

/* ------------------------------------------- the opponent in a practical endgame */

/** The opponent's setting for the most testing defense: Stockfish's best move, every time. */
export const BEST_DEFENSE = 3200;

/** The opponent in words. */
export const opponentText = (elo: number) => (elo >= BEST_DEFENSE ? 'Stockfish defends as well as it can' : `Stockfish plays the other side at about ${elo}`);

/** A move Stockfish looked at, with its evaluation (White's view). */
export interface Candidate {
  uci: string;
  eval: { cp?: number; mate?: number };
  /** Material it takes, and material it leaves en prise (materialRisk), in pawns. */
  takes?: number;
  risk?: number;
}

/** Past this (centipawns, either way) a position is decided: the side to move plays its best, the hardest to beat (or the best defense). */
export const DECIDED_CP = 300;

/** An evaluation for the side that plays the move: centipawns; a mate ±10000, a quicker mate better, a slower defeat better. */
export function moverScore(e: Candidate['eval'], mover: Color): number {
  const s = e.mate !== undefined ? (e.mate > 0 ? 10_000 - e.mate : -10_000 - e.mate) : (e.cp ?? 0);
  return mover === 'white' ? s : -s;
}

/** How much worse than Stockfish's best a weaker opponent's move may be (centipawns): small slips, never a hung piece. */
export function slipMargin(elo: number): number {
  if (elo >= BEST_DEFENSE) return 0;
  return Math.max(30, Math.min(200, (2900 - elo) / 8));
}

/**
 * The opponent's move: at full strength, Stockfish's best (the most testing defense). Weaker, one of
 * its top moves no more than slipMargin worse than the best, the best most of the time (65% at about
 * 2000), and only while the position is still in the balance (decided, it plays its best: a losing
 * side fights hardest) and never a piece left hanging or a recapture skipped: a club player's
 * inaccuracies, not Stockfish's own strength limit, which now and then plays a random move and hangs a
 * rook no 2000 player would.
 */
export function pickOpponentMove(cands: readonly Candidate[], mover: Color, elo: number, rnd: () => number = Math.random): Candidate | undefined {
  if (!cands.length) return undefined;
  const top = cands[0];
  const best = moverScore(top.eval, mover);
  if (Math.abs(best) > DECIDED_CP) return top;
  const margin = slipMargin(elo);
  const close = cands
    .slice(1)
    .filter((c) => best - moverScore(c.eval, mover) <= margin && (c.risk ?? 0) <= (top.risk ?? 0) && (c.takes ?? 0) >= (top.takes ?? 0) - 1);
  const pBest = Math.max(0.35, Math.min(0.95, 0.35 + (elo - 1400) / 2000));
  if (!close.length || elo >= BEST_DEFENSE || rnd() < pBest) return cands[0];
  return close[Math.min(close.length - 1, Math.floor(rnd() * close.length))];
}

/** The engine's evaluation (White's view) as yours: centipawns, a mate as ±10000. */
export function evalFor(e: { cp?: number; mate?: number }, you: Color): number {
  const white = e.mate !== undefined ? (e.mate > 0 ? 10_000 : -10_000) : (e.cp ?? 0);
  return you === 'white' ? white : -white;
}
const DAY = 86_400_000;

/** After a try: a clean finish waits longer each time; a slip brings it back tomorrow. */
export function afterTry(p: EndgameProgress, clean: boolean, now: number): EndgameProgress {
  const step = clean ? Math.min(REVIEW_DAYS.length - 1, p.tries ? p.step + 1 : 1) : 0;
  return {
    ...p,
    tries: p.tries + 1,
    clean: p.clean + (clean ? 1 : 0),
    streak: clean ? p.streak + 1 : 0,
    step,
    due: startOfDay(now) + REVIEW_DAYS[step] * DAY,
    lastAt: now,
    lastClean: clean,
  };
}

export function newProgress(id: string, source: EndgameProgress['source'] = 'set'): EndgameProgress {
  return { id, source, tries: 0, clean: 0, streak: 0, step: 0 };
}

export const isDue = (p: EndgameProgress | undefined, now: number) => !!p && p.tries > 0 && p.due !== undefined && p.due <= now;

/**
 * Where you let an endgame slip in a game: the first of your moves (in positions the tablebase
 * knows) that left you worse off than the position before it.
 */
export interface Slip {
  ply: number;
  fen: string;
  goal: 'win' | 'draw';
  played: string;
  best: string[];
  kind?: GameSlipKind;
}

/** Your score as an outcome. */
export function resultOf(score: number | undefined): Outcome | undefined {
  return score === 1 ? 'win' : score === 0.5 ? 'draw' : score === 0 ? 'loss' : undefined;
}
