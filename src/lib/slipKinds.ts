/**
 * What kind of slip each big middlegame slip was, so "Where your points went" can say what to fix for each part
 * instead of "tactics" for all of it. Told only from what the computer review stored (evaluations, best moves,
 * second-best scores, the engine's lines), never by running Stockfish: the panel covers 200 games and stays fast.
 *
 * The main signal is material along the stored lines: the better move's line from the position before your move,
 * and your move followed by their best line from the position after it. Each line is played out to where it
 * settles (the last point within 11 plies whose next move isn't a capture), and its material is compared with
 * yours before the exchange in progress, if one is. The rules were checked against real games judged by hand at
 * depth 20 (docs/games.md).
 *
 * - allowed: your move let them win 2 points or more (or mate) by force, and the better move's line doesn't lose it;
 *   or a pawn, when their first reply takes it.
 * - missed: the better move won 2 points or more (or mated) by force: a check, a capture or a threat that stood out
 *   from the second-best move by 10 points of win chance, or a second-best about as good but yours a big slip below
 *   both; or a pawn, when the better move takes it. You played something else.
 * - where the lines come to nothing sure (unclear by the above), the side that had one move to find: their reply 10
 *   points or more above their second-best is allowed (miscalc when your move started a line), your better move, a
 *   forcing one, that far above your second-best is missed.
 * - miscalc: your move started a line (a capture that isn't just taking back, a check, a promotion) and the line
 *   lost: you went into a forcing line and it failed. (A quiet threat whose line fails is allowed.)
 * - positional: the two lines come to the same material (within a pawn), the better move was quiet (a pawn break
 *   counts, and so does taking back another way), others were about as good and the slip under LATER_COST: the
 *   evaluation sank without a tactic. Also a single pawn lost late in your line (a slow squeeze).
 * - thrown: you were clearly winning for your rating, before their last move too, and let at least half of it go,
 *   whatever the mechanism (kept beside it, `how`). Decided apart (kindOf), as it needs the rating.
 * - unclear: the rest, each with its reason (UnclearReason), for the panel to show and the rules to be tuned from.
 * - untold: no engine line stored for it (a review from before lines were kept).
 *
 * Also here: the rating-dependent threshold for a thrown win (clearWinPawns), and the check against your own tags
 * (tagKind, agreement). Pure.
 */
import { normalizeMove, type Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { NormalMove, Role, Square } from 'chessops/types';
import { parseUci } from 'chessops/util';
import { opposite, type Color } from './chess';
import { LINE_GAIN, LINE_MAX_PLIES } from './lineGain';
import { ONLY_MOVE_GAP, winFor, type GameReview, type Score } from './review';
import type { MissReason, TacticCard } from './tacticCards';
import type { WhyReason } from './threeWhys';
import type { GameSource, StoredGame } from './types';
import { SLIP, type GamePoints, type Slip } from './winback';

/** How a slip went, told from the lines. */
export type Mechanism = 'allowed' | 'missed' | 'miscalc' | 'positional' | 'unclear';
/** What the panel shows: the mechanism, or a thrown win (which overrides it), or untold (no line to tell from). */
export type SlipKind = Mechanism | 'thrown' | 'untold';

/** The order the kinds are shown in (the bar, the legend). */
export const KINDS: readonly SlipKind[] = ['allowed', 'missed', 'miscalc', 'thrown', 'positional', 'unclear', 'untold'];

/** A mate within this many moves counts as a line that mates (the lines are 11 plies long). */
export const MATE_SOON = 6;
/** A mate, in points of material. */
const MATE = 100;
/** Under this much material apart (points), the two lines come to the same: nothing lost within them. */
const SAME_MATERIAL = 1;

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const ROLES = ['pawn', 'knight', 'bishop', 'rook', 'queen'] as const;

/** Points `side` is ahead in material (behind: negative). */
function materialFor(pos: Position, side: Color): number {
  const b = pos.board;
  let m = 0;
  for (const role of ROLES) m += VALUE[role] * (b[role].intersect(b[side]).size() - b[role].intersect(b[opposite(side)]).size());
  return m;
}

/** A move played without its SAN (fast): the position after it, and whether it took something. */
function play(pos: Position, uci: string): { next: Position; move: NormalMove; capture: boolean } | undefined {
  const raw = parseUci(uci);
  if (!raw || !('from' in raw)) return undefined;
  const move = normalizeMove(pos, raw) as NormalMove;
  if (!pos.isLegal(move)) return undefined;
  const target = pos.board.get(move.to);
  const pawn = pos.board.getRole(move.from) === 'pawn';
  const capture = (!!target && target.color !== pos.turn) || (pawn && move.to === pos.epSquare && (move.from & 7) !== (move.to & 7));
  const next = pos.clone();
  next.play(move);
  return { next, move, capture };
}

/** Where a line settles: your material there, or who got mated within it. */
export interface Settled {
  material: number;
  mated?: Color;
  /** The point (plies into the line) from which the material stood where it settles, exchanges in between passed over. */
  at: number;
}

/**
 * Your material where a line settles: the deepest point within `horizon` plies whose next move (when the line
 * goes on) isn't a capture, so an exchange is counted once it's over. undefined when its first move isn't legal.
 */
export function settle(start: Position, moves: readonly string[], you: Color, horizon = LINE_MAX_PLIES): Settled | undefined {
  let pos = start;
  const mats = [materialFor(start, you)];
  /** caps[k]: the move from point k is a capture. */
  const caps: boolean[] = [];
  for (let i = 0; i < moves.length && i <= horizon; i++) {
    const r = play(pos, moves[i]);
    if (!r) {
      if (i === 0) return undefined;
      break;
    }
    caps.push(r.capture);
    // (The move past the horizon is only looked at: is the last point in the middle of an exchange?)
    if (i === horizon) break;
    pos = r.next;
    mats.push(materialFor(pos, you));
    if (pos.isCheck() && pos.isCheckmate()) return { material: mats[mats.length - 1], mated: pos.turn, at: mats.length - 1 };
  }
  let k = mats.length - 1;
  while (k > 0 && caps[k]) k--;
  if (k === 0 && caps[0]) k = mats.length - 1;
  let at = k;
  for (let j = k - 1; j >= 0; j--) {
    // (A point in the middle of an exchange is passed over.)
    if (caps[j] && j > 0) continue;
    if (mats[j] !== mats[k]) break;
    at = j;
  }
  return { material: mats[k], at };
}

/** Enemy pieces (not pawns or the king) `by` attacks that are undefended or attacked by something cheaper. */
function threatened(pos: Position, by: Color): SquareSet {
  const b = pos.board;
  const them = opposite(by);
  let out = SquareSet.empty();
  for (const sq of b[them].diff(b.pawn).diff(b.king)) {
    const attackers = pos.kingAttackers(sq, by, b.occupied);
    if (attackers.isEmpty()) continue;
    const value = VALUE[b.getRole(sq)!];
    let cheapest = Infinity;
    for (const a of attackers) cheapest = Math.min(cheapest, b.getRole(a) === 'king' ? 100 : VALUE[b.getRole(a)!]);
    if (cheapest < value || pos.kingAttackers(sq, them, b.occupied).isEmpty()) out = out.with(sq);
  }
  return out;
}

/** `by` could mate in one if it were their move again (a quiet move that threatens mate). */
function threatensMate(after: Position, by: Color): boolean {
  if (after.isCheck()) return false;
  const p = after.clone();
  p.turn = by;
  p.epSquare = undefined;
  for (const [from, dests] of p.allDests()) {
    const pawn = p.board.getRole(from) === 'pawn';
    for (const to of dests) {
      const q = p.clone();
      q.play({ from, to, ...(pawn && (to >> 3 === 0 || to >> 3 === 7) ? { promotion: 'queen' as const } : {}) });
      if (q.isCheck() && q.isCheckmate()) return true;
    }
  }
  return false;
}

/**
 * A forcing move: a check, a capture, a promotion, or a threat (a piece of theirs newly attacked that's undefended
 * or worth more than its attacker, or mate in one threatened). `retake`: the square their last move captured on;
 * taking back there is the expected move, not a line you chose.
 */
export function isForcing(pos: Position, uci: string, retake?: Square): boolean {
  const r = play(pos, uci);
  if (!r) return false;
  if (r.capture && retake !== undefined && r.move.to === retake) return false;
  if (r.capture || r.move.promotion || r.next.isCheck()) return true;
  const before = threatened(pos, pos.turn);
  for (const sq of threatened(r.next, pos.turn)) if (!before.has(sq)) return true;
  return threatensMate(r.next, pos.turn);
}

/** A mate for `side` within MATE_SOON moves, by the evaluation. */
const mateFor = (s: Score, side: Color) => s.mate !== undefined && s.mate !== 0 && Math.abs(s.mate) <= MATE_SOON && s.mate > 0 === (side === 'white');

/** What the review stored about one slip: the position, your move and the lines on either side of it. */
export interface SlipFacts {
  /** The position before your move (you to move). */
  before: Position;
  /** Your move (standard UCI). */
  played: string;
  /** Your material before the exchange in progress (the position's own when none is). */
  base: number;
  /** The square their last move captured on, if it did (taking back there isn't a forcing move of yours). */
  retake?: Square;
  /** Evaluations (White's view): with best play before your move, and after it. */
  evalBefore: Score;
  evalAfter: Score;
  /** The engine's better move, its line from `before` (starting with it), and the second-best move's evaluation. */
  best?: string | null;
  bestLine?: readonly string[] | null;
  second?: Score | null;
  /** Their best line after your move, and their second-best reply's evaluation. */
  replyLine?: readonly string[] | null;
  replySecond?: Score | null;
}

/**
 * Why a slip is unclear, what kept it from a kind (shown on the panel's Unclear row, to tune the rules from). In all of
 * them neither side had one move that stood out (or yours did, and was quiet):
 * - pawn: the lines only a pawn apart, but the pawn doesn't go at once (their first reply, or your better move, isn't
 *   the capture) and it isn't a slow squeeze either;
 * - mixed: the lines apart by a little of each (a pawn won by the better move, a pawn lost by yours);
 * - quietWin: the better move won material, but quietly (no check, capture or threat to start it);
 * - notOnly: the better move won material by force, but another move was about as good and yours wasn't much worse
 *   than that one;
 * - forcing: no material between the lines, and the better move a check, a capture or a piece's threat: a tactic
 *   past the lines or a forcing positional move, can't tell which;
 * - standout: no material between the lines, and a quiet better move that stood out from the second-best: a
 *   positional miss, or a tactic past the lines (on judged games it was rarely positional);
 * - later: no material between the lines, but the slip cost too much for a positional one: the cost shows past them;
 * - perpetual: level after your move with their line all checks: a perpetual check, not a positional slip;
 * - noSecond: no material between the lines, a quiet better move, and no second-best score to say others were as good.
 */
export type UnclearReason = 'pawn' | 'mixed' | 'quietWin' | 'notOnly' | 'forcing' | 'standout' | 'later' | 'perpetual' | 'noSecond';
export const UNCLEAR_REASONS: readonly UnclearReason[] = ['pawn', 'mixed', 'quietWin', 'notOnly', 'forcing', 'standout', 'later', 'perpetual', 'noSecond'];

/** Each reason in a few words, and what it means (the panel's Unclear row and its tooltip). */
export const UNCLEAR_WHY: Record<UnclearReason, { label: string; means: string }> = {
  pawn: { label: 'a pawn’s worth', means: 'the lines a pawn apart, but the pawn doesn’t go at once, and it isn’t a slow squeeze' },
  mixed: { label: 'mixed signals', means: 'the lines apart by a little of each: a pawn the better move won, a pawn yours lost' },
  quietWin: { label: 'a quiet win', means: 'the better move won material, but quietly (no check, capture or threat to start it)' },
  notOnly: { label: 'not the only win', means: 'the better move won material by force, but another was about as good and yours not much worse than that one' },
  forcing: { label: 'a forcing move, nothing won', means: 'nothing lost along the lines, and the better move was a check, a capture or a threat: a tactic past them, or a forcing positional move' },
  standout: { label: 'a quiet move that stood out', means: 'nothing lost along the lines, and the better move was quiet but stood out: a positional miss, or a tactic past the lines' },
  later: { label: 'a cost that shows later', means: 'nothing lost along the lines, but the slip cost too much for a positional one' },
  perpetual: { label: 'a perpetual check', means: 'level after your move, and their line is all checks' },
  noSecond: { label: 'no second-best score', means: 'nothing lost along the lines and a quiet better move, but no second-best score to say if others were as good' },
};

/** How a slip went, and why when it's unclear. */
export interface Told {
  how: Mechanism | 'untold';
  why?: UnclearReason;
}

/**
 * A positional slip costs less than this much win chance (0–100): twice Lichess's blunder (15), near level about 3.7
 * pawns. With nothing lost along the lines, a bigger slip's cost shows past them.
 */
export const LATER_COST = 30;
/** A pawn lost to a slow squeeze: you're a pawn down only from this point of your move's line (plies, your move the first). */
export const SLOW_PLIES = 5;

const unclear = (why: UnclearReason): Told => ({ how: 'unclear', why });

/** A capture (not taking back what they just took), a check or a promotion: a move that starts a line you chose. */
function startsLine(pos: Position, uci: string, retake?: Square): boolean {
  const r = play(pos, uci);
  if (!r || (r.capture && retake !== undefined && r.move.to === retake)) return false;
  return r.capture || !!r.move.promotion || r.next.isCheck();
}

/** A pawn move that attacks a piece and does nothing else forcing (no capture, check or mate threat): a pawn break. */
function pawnBreak(pos: Position, uci: string): boolean {
  const r = play(pos, uci);
  return !!r && pos.board.getRole(r.move.from) === 'pawn' && !r.capture && !r.move.promotion && !r.next.isCheck() && !threatensMate(r.next, pos.turn);
}

/** Your move and the better one both take back on the square they just took on: how to recapture, a positional choice. */
function recapture(pos: Position, a: string, b: string, retake?: Square): boolean {
  if (retake === undefined) return false;
  const ra = play(pos, a);
  const rb = play(pos, b);
  return !!ra?.capture && !!rb?.capture && ra.move.to === retake && rb.move.to === retake;
}

/** Their line after your move is a run of checks, and level: a perpetual check. */
function perpetual(before: Position, played: string, reply: readonly string[], evalAfter: Score): boolean {
  if (evalAfter.mate !== undefined || evalAfter.cp !== 0) return false;
  let pos = play(before, played)?.next;
  let checks = 0;
  for (let i = 0; pos && i < reply.length; i++) {
    pos = play(pos, reply[i])?.next;
    if (i % 2 === 0 && pos?.isCheck()) checks++;
  }
  return checks >= 2;
}

/** How a slip went (a thrown win is decided apart, with your rating), and why when it's unclear. */
export function tellSlipWhy(f: SlipFacts): Told {
  const told = tellByLines(f);
  return told.how === 'unclear' ? (tellByOnlyMove(f) ?? told) : told;
}

/**
 * Where the lines don't say (the win or the loss is past them, or it's in the king's trouble, not in material): which
 * side had one move to find. Their reply far above their second-best: your move let it in (allowed, or miscalculated
 * when your move started a line). Your better move, a forcing one, far above your second-best: you missed it. With both,
 * the one that stood out more. Neither: still unclear.
 */
function tellByOnlyMove(f: SlipFacts): Told | undefined {
  const you = f.before.turn;
  const yours = f.second ? winFor(f.evalBefore, you) - winFor(f.second, you) : 0;
  const theirs = f.replySecond ? winFor(f.replySecond, you) - winFor(f.evalAfter, you) : 0;
  if (theirs >= ONLY_MOVE_GAP && theirs > yours) return { how: startsLine(f.before, f.played, f.retake) ? 'miscalc' : 'allowed' };
  if (yours >= ONLY_MOVE_GAP && f.best && isForcing(f.before, f.best, f.retake)) return { how: 'missed' };
  return undefined;
}

/** How a slip went by the material along the two lines. */
function tellByLines(f: SlipFacts): Told {
  const you = f.before.turn;
  const them = opposite(you);
  const bestLine = f.best && f.bestLine?.[0] === f.best ? f.bestLine : undefined;
  if (!bestLine || !f.replyLine?.length || f.best === f.played) return { how: 'untold' };
  const better = settle(f.before, bestLine, you);
  const yours = settle(f.before, [f.played, ...f.replyLine], you);
  if (!better || !yours) return { how: 'untold' };
  const bestOut = better.mated === them || mateFor(f.evalBefore, you) ? f.base + MATE : better.material;
  const playedOut = yours.mated === you || mateFor(f.evalAfter, them) ? f.base - MATE : yours.material;
  const gain = bestOut - f.base;
  const loss = f.base - playedOut;
  const apart = bestOut - playedOut;
  const gap = f.second ? winFor(f.evalBefore, you) - winFor(f.second, you) : undefined;
  const cost = winFor(f.evalBefore, you) - winFor(f.evalAfter, you);
  // The better move stood out, or there were two ways to win and yours was a big slip below the second-best too.
  const toFind = gap === undefined || gap >= ONLY_MOVE_GAP || (!!f.second && winFor(f.second, you) - winFor(f.evalAfter, you) >= SLIP);
  let bestF: boolean | undefined;
  const bestForcing = () => (bestF ??= isForcing(f.before, bestLine[0]));
  // Miscalculated: your move started a line (a capture, a check, a promotion) and the line lost.
  const lost = (): Told => (startsLine(f.before, f.played, f.retake) ? { how: 'miscalc' } : { how: 'allowed' });
  if (apart >= LINE_GAIN) {
    if (loss >= LINE_GAIN) {
      if (startsLine(f.before, f.played, f.retake)) return { how: 'miscalc' };
      // (A quiet move that both missed a win and lost material: the bigger side decides.)
      return gain >= LINE_GAIN && gain > loss ? { how: 'missed' } : { how: 'allowed' };
    }
    if (gain >= LINE_GAIN) {
      if (!bestForcing()) return unclear('quietWin');
      // (As the review's missed tactics do, an unknown second-best doesn't stop it.)
      return toFind ? { how: 'missed' } : unclear('notOnly');
    }
    return unclear('mixed');
  }
  if (apart >= SAME_MATERIAL) {
    // A pawn-sized tactic: the pawn goes at once, to their first reply or to your better move.
    if (loss >= 1 && gain < 1 && play(play(f.before, f.played)!.next, f.replyLine[0])?.capture) return lost();
    if (gain >= 1 && loss < 1 && play(f.before, bestLine[0])?.capture) return { how: 'missed' };
    // A pawn lost to a slow squeeze: your line a pawn down only late, the better move quiet and winning nothing.
    const quiet = !bestForcing() || pawnBreak(f.before, bestLine[0]) || recapture(f.before, f.played, bestLine[0], f.retake);
    if (loss >= 1 && gain < 1 && cost < LATER_COST && yours.at >= SLOW_PLIES && quiet) return { how: 'positional' };
    return unclear('pawn');
  }
  // No material between the lines: positional when the better move was quiet (a pawn break counts, and so does
  // taking back another way) and others were about as good, the slip no bigger than a positional one is.
  if (cost >= LATER_COST) return unclear('later');
  if (perpetual(f.before, f.played, f.replyLine, f.evalAfter)) return unclear('perpetual');
  if (bestForcing() && !pawnBreak(f.before, bestLine[0]) && !recapture(f.before, f.played, bestLine[0], f.retake)) return unclear('forcing');
  if (gap === undefined) return unclear('noSecond');
  return gap < ONLY_MOVE_GAP ? { how: 'positional' } : unclear('standout');
}

/** How a slip went (a thrown win is decided apart, with your rating). */
export const tellSlip = (f: SlipFacts): Mechanism | 'untold' => tellSlipWhy(f).how;

/* ------------------------------------------------------------------ a game's slips */

/** Your material before the exchange in progress at `ply` (the run of captures on one square ending with their last move), and its square. */
function baseAt(positions: readonly Position[], ucis: readonly string[], ply: number, you: Color): { base: number; retake?: Square } {
  let start = ply;
  let square: Square | undefined;
  for (let j = ply - 1; j >= 0; j--) {
    const r = play(positions[j], ucis[j]);
    if (!r?.capture || (square !== undefined && r.move.to !== square)) break;
    square = r.move.to;
    start = j;
  }
  return { base: materialFor(positions[start], you), ...(square !== undefined ? { retake: square } : {}) };
}

/** A game's moves as played: the positions (before each move) and the moves (standard UCI). */
export interface PlayedGame {
  positions: readonly Position[];
  ucis: readonly string[];
  review?: GameReview;
}

/** Which slips are told: the middlegame's, out of time trouble (the ones in the panel's middlegame part). */
export const toldHere = (s: Pick<Slip, 'phase' | 'scramble'>) => s.phase === 'middlegame' && !s.scramble;

/**
 * How each of a game's middlegame slips went, by its move's index; why for each unclear one; and the evaluation
 * before their last move (was the win there before it? a thrown win needs it to have been).
 */
export interface GameTold extends Map<number, Mechanism | 'untold'> {
  why: Map<number, UnclearReason>;
  prev: Map<number, Score | null>;
}

/** How each of a game's middlegame slips went, by its move's index (and `why`, each unclear one's reason; `prev`, the evaluation before their last move). */
export function tellGameSlips(game: PlayedGame, slips: readonly Slip[]): GameTold {
  const out: GameTold = Object.assign(new Map<number, Mechanism | 'untold'>(), { why: new Map<number, UnclearReason>(), prev: new Map<number, Score | null>() });
  const r = game.review;
  for (const s of slips) {
    if (!toldHere(s)) continue;
    const before = game.positions[s.ply];
    const played = game.ucis[s.ply];
    if (!r || !before || !played) {
      out.set(s.ply, 'untold');
      continue;
    }
    const { base, retake } = baseAt(game.positions, game.ucis, s.ply, before.turn);
    const t = tellSlipWhy({ before, played, base, ...(retake !== undefined ? { retake } : {}), evalBefore: s.before, evalAfter: s.after, best: r.best[s.ply], bestLine: r.lines?.[s.ply], second: r.second?.[s.ply], replyLine: r.lines?.[s.ply + 1], replySecond: r.second?.[s.ply + 1] });
    out.set(s.ply, t.how);
    if (t.why) out.why.set(s.ply, t.why);
    out.prev.set(s.ply, r.evals[s.ply - 1] ?? null);
  }
  return out;
}

/* ------------------------------------------------------------------ a thrown win, by rating */

/**
 * Clearly winning, by rating: the advantage (pawns, from your side) players of that rating score 75% from, three
 * games in four. Read off Chess Engine Lab's chart of White's score by evaluation in Lichess 3+0 games, both
 * players in the same 300-point band ("How the Evaluation and Clock impact Results of Blitz Games", 2023), at
 * each band's middle (1400-1700, 1700-2000, 2000-2300, 2300-2600, 2600+). Lichess ratings.
 */
export const CLEAR_WIN: readonly { rating: number; pawns: number }[] = [
  { rating: 1550, pawns: 5.0 },
  { rating: 1850, pawns: 4.6 },
  { rating: 2150, pawns: 4.1 },
  { rating: 2450, pawns: 3.8 },
  { rating: 2700, pawns: 3.2 },
];
/** Without a rating: where Lichess's own curve (fitted on 2300-rated players' rapid games) puts 75%. */
export const CLEAR_WIN_UNRATED = 3.0;
/** Clearly winning: scoring this share (0–100) at your rating. */
export const CLEAR_WIN_SCORE = 75;

/** The advantage (pawns) that's clearly winning at a rating (Lichess's scale): between the bands, in proportion; past the ends, the end's. */
export function clearWinPawns(rating?: number): number {
  if (rating === undefined || !Number.isFinite(rating)) return CLEAR_WIN_UNRATED;
  const t = CLEAR_WIN;
  if (rating <= t[0].rating) return t[0].pawns;
  for (let i = 1; i < t.length; i++) {
    if (rating <= t[i].rating) return t[i - 1].pawns + ((rating - t[i - 1].rating) / (t[i].rating - t[i - 1].rating)) * (t[i].pawns - t[i - 1].pawns);
  }
  return t[t.length - 1].pawns;
}

/**
 * Your expected score (0–100) at an evaluation, at your rating: Lichess's curve made as flat as players of that
 * rating convert (half at level, CLEAR_WIN_SCORE at clearWinPawns). A mate is 100 (or 0).
 */
export function expectedAt(s: Score, side: Color, rating?: number): number {
  if (s.mate !== undefined && s.mate !== 0) return s.mate > 0 === (side === 'white') ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, s.cp ?? 0)) * (side === 'white' ? 1 : -1);
  // 50 + 50·(2/(1+e^(−k·cp)) − 1) is 75 at k·cp = ln 3.
  const k = Math.log(3) / (100 * clearWinPawns(rating));
  return 50 + 50 * (2 / (1 + Math.exp(-k * cp)) - 1);
}

/** A thrown win: clearly winning at your rating before the move, and at least half of that edge over a level game gone after it. */
export function isThrownWin(before: Score, after: Score, you: Color, rating?: number): boolean {
  const b = expectedAt(before, you, rating);
  return b >= CLEAR_WIN_SCORE && expectedAt(after, you, rating) <= 50 + (b - 50) / 2;
}

/**
 * Chess.com blitz ratings and the Lichess blitz ratings of the same players (ChessGoals' rating comparison, players
 * with accounts on both): Chess.com's pool rates the same player lower.
 */
const CHESSCOM_ON_LICHESS: readonly [number, number][] = [
  [800, 1290],
  [1000, 1425],
  [1200, 1555],
  [1400, 1685],
  [1500, 1755],
  [1600, 1820],
  [1800, 1950],
  [2000, 2080],
  [2200, 2210],
];

/** A rating on Lichess's scale (what CLEAR_WIN is in): Chess.com's moved over, Lichess's and over-the-board ones as they are. */
export function onLichessScale(rating: number, source: GameSource): number {
  if (source !== 'chesscom') return rating;
  const t = CHESSCOM_ON_LICHESS;
  const at = (i: number) => t[i - 1][1] + ((rating - t[i - 1][0]) / (t[i][0] - t[i - 1][0])) * (t[i][1] - t[i - 1][1]);
  if (rating <= t[0][0]) return t[0][1] - (t[0][0] - rating) * ((t[1][1] - t[0][1]) / (t[1][0] - t[0][0]));
  for (let i = 1; i < t.length; i++) if (rating <= t[i][0]) return at(i);
  return t[t.length - 1][1] + (rating - t[t.length - 1][0]) * ((t[t.length - 1][1] - t[t.length - 2][1]) / (t[t.length - 1][0] - t[t.length - 2][0]));
}

/** Your rating in a game, on Lichess's scale, if it has one. */
export function ratingIn(game: { userColor: Color; whiteElo?: number; blackElo?: number; source: GameSource }): number | undefined {
  const r = game.userColor === 'white' ? game.whiteElo : game.blackElo;
  return r && r > 0 ? onLichessScale(r, game.source) : undefined;
}

/**
 * A slip's kind: a thrown win (at your rating), else how it went. `prev`, the evaluation before their last move:
 * a win that came only from their blunder just before isn't a won position thrown away, it's their mistake left
 * unpunished, so the mechanism stands (null: not evaluated, no thrown win; left out: not asked).
 */
export function kindOf(slip: Pick<Slip, 'before' | 'after'>, how: Mechanism | 'untold', you: Color, rating?: number, prev?: Score | null): SlipKind {
  if (!isThrownWin(slip.before, slip.after, you, rating)) return how;
  return prev === undefined || (prev !== null && expectedAt(prev, you, rating) >= CLEAR_WIN_SCORE) ? 'thrown' : how;
}

/* ------------------------------------------------------------------ the middlegame's split */

/** How a game's slips went, by its move's index, with the unclear ones' reasons (`why`) and the evaluations before their last moves (`prev`) when they were kept. */
export type ToldSlips = ReadonlyMap<number, Mechanism | 'untold'> & { why?: ReadonlyMap<number, UnclearReason>; prev?: ReadonlyMap<number, Score | null> };

/** One game's slips, how each went, and your side and rating in it. */
export interface ToldGame {
  id: string;
  slips: readonly Slip[];
  told: ToldSlips;
  you: Color;
  rating?: number;
}

export interface KindPart {
  kind: SlipKind;
  /** Points (the slips' value) and how many slips. */
  value: number;
  count: number;
  /** Unclear: its points and slips by reason, biggest first. */
  why?: { reason: UnclearReason; value: number; count: number }[];
}

/**
 * The middlegame's points by kind, in KINDS order (kinds with nothing left out), with the newest thrown win (the
 * first game given that has one: newest first) to play out.
 */
export function middlegameSplit(games: readonly ToldGame[]): { parts: KindPart[]; thrown?: { gameId: string; ply: number } } {
  const sum = new Map<SlipKind, KindPart>();
  const why = new Map<UnclearReason, { reason: UnclearReason; value: number; count: number }>();
  let thrown: { gameId: string; ply: number } | undefined;
  for (const g of games) {
    for (const s of g.slips) {
      if (!toldHere(s)) continue;
      const kind = kindOf(s, g.told.get(s.ply) ?? 'untold', g.you, g.rating, g.told.prev?.get(s.ply));
      const p = sum.get(kind) ?? { kind, value: 0, count: 0 };
      p.value += s.value;
      p.count++;
      sum.set(kind, p);
      if (kind === 'thrown' && !thrown) thrown = { gameId: g.id, ply: s.ply };
      const reason = kind === 'unclear' ? g.told.why?.get(s.ply) : undefined;
      if (reason) {
        const w = why.get(reason) ?? { reason, value: 0, count: 0 };
        w.value += s.value;
        w.count++;
        why.set(reason, w);
      }
    }
  }
  const unclear = sum.get('unclear');
  if (unclear && why.size) unclear.why = [...why.values()].sort((a, b) => b.value - a.value);
  return { parts: KINDS.filter((k) => sum.has(k)).map((k) => sum.get(k)!), ...(thrown ? { thrown } : {}) };
}

/* ------------------------------------------------------------------ against your own tags */

/**
 * Your reasons at a moment ("Why isn't it ideal?") that clearly say how it went. Left out: "Didn't see it" (your
 * move or theirs?), "Misjudged it" (the end of a line, or the position?), "Talked myself out of it" (why, not how: the
 * better move could have won material or only been the better plan), too fast and no time (when, not how).
 */
export const WHY_KIND: Partial<Record<WhyReason, Mechanism>> = { defence: 'allowed', calc: 'miscalc', short: 'miscalc' };

/**
 * Why you missed a game mistake's puzzle when solving it again, by the puzzle's kind. Finding the move that was
 * there: not seeing it is a missed tactic, their defense or the calculation a line that failed. Finding their
 * punishment: not seeing it is the reply you allowed (the rest say how you solved the puzzle, not how the game went).
 */
export const MISS_KIND: Record<'best' | 'punish', Partial<Record<MissReason, Mechanism>>> = {
  best: { unseen: 'missed', defence: 'miscalc', calc: 'miscalc', short: 'miscalc' },
  punish: { unseen: 'allowed' },
};

/** What your tags at a moment say it was: the review's reason first, else the puzzle's (undefined: no clear tag). */
export function tagKind(t: { why?: WhyReason; miss?: MissReason; card?: 'best' | 'punish' }): Mechanism | undefined {
  const why = t.why ? WHY_KIND[t.why] : undefined;
  if (why) return why;
  return t.miss && t.card ? MISS_KIND[t.card][t.miss] : undefined;
}

/** The agreement is shown once you've tagged this many of the moments it tells (fewer: one moment moves it by over ten points). */
export const AGREE_MIN = 10;

/**
 * How often the kinds agree with your own tags, over the moments you tagged clearly: a thrown win by how it went;
 * untold ones (no line) left out, unclear ones counted as not agreeing.
 */
export function agreement(moments: readonly { kind: SlipKind; how?: Mechanism | 'untold'; tag?: Mechanism }[]): { agree: number; tagged: number } {
  let agree = 0;
  let tagged = 0;
  for (const m of moments) {
    const told = m.kind === 'thrown' ? m.how : m.kind;
    if (!m.tag || !told || told === 'untold') continue;
    tagged++;
    if (told === m.tag) agree++;
  }
  return { agree, tagged };
}

/* ------------------------------------------------------------------ over your games */

/**
 * The middlegame's points by kind over these games (newest first), how often the kinds match your own tags, and
 * your usual rating (the median of the games' ratings: a game without yours in it is judged at it).
 */
export function kindsOver(
  games: readonly { game: Pick<StoredGame, 'id' | 'userColor' | 'whiteElo' | 'blackElo' | 'source' | 'thinking'>; points: Pick<GamePoints, 'slips'>; told: ToldSlips }[],
  cardOf: (id: string) => Pick<TacticCard, 'reason' | 'game'> | undefined,
): ReturnType<typeof middlegameSplit> & { agreement: { agree: number; tagged: number }; rating?: number } {
  const ratings = games.map((g) => ratingIn(g.game)).filter((r): r is number => r !== undefined).sort((a, b) => a - b);
  const usual = ratings.length ? ratings[Math.floor(ratings.length / 2)] : undefined;
  const rows: ToldGame[] = [];
  const moments: { kind: SlipKind; how?: Mechanism | 'untold'; tag?: Mechanism }[] = [];
  for (const { game: g, points, told } of games) {
    if (!points.slips.some(toldHere)) continue;
    const rating = ratingIn(g) ?? usual;
    rows.push({ id: g.id, slips: points.slips, told, you: g.userColor, ...(rating !== undefined ? { rating } : {}) });
    for (const s of points.slips) {
      if (!toldHere(s)) continue;
      const how = told.get(s.ply) ?? 'untold';
      const thought = g.thinking?.[String(s.ply)];
      const card = cardOf(`g:${g.id}:${s.ply}`);
      const tag = tagKind({ ...(thought?.reason && !thought.dropped ? { why: thought.reason } : {}), ...(card?.reason ? { miss: card.reason } : {}), ...(card?.game?.kind ? { card: card.game.kind } : {}) });
      moments.push({ kind: kindOf(s, how, g.userColor, rating, told.prev?.get(s.ply)), how, ...(tag ? { tag } : {}) });
    }
  }
  return { ...middlegameSplit(rows), agreement: agreement(moments), ...(usual !== undefined ? { rating: usual } : {}) };
}
