/**
 * What kind of slip each big middlegame slip was, so "Where your points went" can say what to fix for each part
 * instead of "tactics" for all of it. Told only from what the computer review stored (evaluations, best moves,
 * second-best scores, the engine's lines), never by running Stockfish: the panel covers 200 games and stays fast.
 *
 * The main signal is material along the stored lines: the better move's line from the position before your move,
 * and your move followed by their best line from the position after it. Each line is played out to where it
 * settles (the last point within 11 plies whose next move isn't a capture), and its material is compared with
 * yours before the exchange in progress, if one is.
 *
 * - allowed: your move let them win 2 points or more (or mate) by force, and the better move's line doesn't lose it.
 * - missed: the better move won 2 points or more (or mated) by force: a check, a capture or a threat that stood out
 *   from the second-best move by 10 points of win chance. You played something else.
 * - miscalc: your move was forcing (a check, a capture that isn't just taking back, a threat) and its line lost
 *   2 points or more: you went into a forcing line and it failed.
 * - positional: the two lines come to the same material (within a pawn), the better move was quiet and the
 *   second-best was within 10 points of it: the evaluation sank without a tactic.
 * - thrown: you were clearly winning for your rating and let at least half of it go, whatever the mechanism (kept
 *   beside it, `how`). Decided apart (isThrownWin), as it needs the rating.
 * - unclear: mixed or too small to tell (a pawn's worth, a strong quiet move whose cost only shows later, both a
 *   win missed and material lost).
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
import type { GamePoints, Slip } from './winback';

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
    if (pos.isCheck() && pos.isCheckmate()) return { material: mats[mats.length - 1], mated: pos.turn };
  }
  for (let k = mats.length - 1; k > 0; k--) if (!caps[k]) return { material: mats[k] };
  return { material: mats[caps[0] ? mats.length - 1 : 0] };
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
  /** Their best line after your move. */
  replyLine?: readonly string[] | null;
}

/** How a slip went (a thrown win is decided apart, with your rating). */
export function tellSlip(f: SlipFacts): Mechanism | 'untold' {
  const you = f.before.turn;
  const them = opposite(you);
  const bestLine = f.best && f.bestLine?.[0] === f.best ? f.bestLine : undefined;
  if (!bestLine || !f.replyLine?.length || f.best === f.played) return 'untold';
  const better = settle(f.before, bestLine, you);
  const yours = settle(f.before, [f.played, ...f.replyLine], you);
  if (!better || !yours) return 'untold';
  const bestOut = better.mated === them || mateFor(f.evalBefore, you) ? f.base + MATE : better.material;
  const playedOut = yours.mated === you || mateFor(f.evalAfter, them) ? f.base - MATE : yours.material;
  const gain = bestOut - f.base;
  const loss = f.base - playedOut;
  const apart = bestOut - playedOut;
  const gap = f.second ? winFor(f.evalBefore, you) - winFor(f.second, you) : undefined;
  if (apart >= LINE_GAIN) {
    if (loss >= LINE_GAIN) {
      if (isForcing(f.before, f.played, f.retake)) return 'miscalc';
      return gain >= LINE_GAIN ? 'unclear' : 'allowed';
    }
    // (As the review's missed tactics do, an unknown second-best doesn't stop it.)
    if (gain >= LINE_GAIN && (gap === undefined || gap >= ONLY_MOVE_GAP) && isForcing(f.before, bestLine[0])) return 'missed';
    return 'unclear';
  }
  if (apart < SAME_MATERIAL && gap !== undefined && gap < ONLY_MOVE_GAP && !isForcing(f.before, bestLine[0])) return 'positional';
  return 'unclear';
}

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

/** How each of a game's middlegame slips went, by its move's index. */
export function tellGameSlips(game: PlayedGame, slips: readonly Slip[]): Map<number, Mechanism | 'untold'> {
  const out = new Map<number, Mechanism | 'untold'>();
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
    out.set(
      s.ply,
      tellSlip({ before, played, base, ...(retake !== undefined ? { retake } : {}), evalBefore: s.before, evalAfter: s.after, best: r.best[s.ply], bestLine: r.lines?.[s.ply], second: r.second?.[s.ply], replyLine: r.lines?.[s.ply + 1] }),
    );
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

/** A slip's kind: a thrown win (at your rating), else how it went. */
export function kindOf(slip: Pick<Slip, 'before' | 'after'>, how: Mechanism | 'untold', you: Color, rating?: number): SlipKind {
  return isThrownWin(slip.before, slip.after, you, rating) ? 'thrown' : how;
}

/* ------------------------------------------------------------------ the middlegame's split */

/** One game's slips, how each went, and your side and rating in it. */
export interface ToldGame {
  id: string;
  slips: readonly Slip[];
  told: ReadonlyMap<number, Mechanism | 'untold'>;
  you: Color;
  rating?: number;
}

export interface KindPart {
  kind: SlipKind;
  /** Points (the slips' value) and how many slips. */
  value: number;
  count: number;
}

/**
 * The middlegame's points by kind, in KINDS order (kinds with nothing left out), with the newest thrown win (the
 * first game given that has one: newest first) to play out.
 */
export function middlegameSplit(games: readonly ToldGame[]): { parts: KindPart[]; thrown?: { gameId: string; ply: number } } {
  const sum = new Map<SlipKind, KindPart>();
  let thrown: { gameId: string; ply: number } | undefined;
  for (const g of games) {
    for (const s of g.slips) {
      if (!toldHere(s)) continue;
      const kind = kindOf(s, g.told.get(s.ply) ?? 'untold', g.you, g.rating);
      const p = sum.get(kind) ?? { kind, value: 0, count: 0 };
      p.value += s.value;
      p.count++;
      sum.set(kind, p);
      if (kind === 'thrown' && !thrown) thrown = { gameId: g.id, ply: s.ply };
    }
  }
  return { parts: KINDS.filter((k) => sum.has(k)).map((k) => sum.get(k)!), ...(thrown ? { thrown } : {}) };
}

/* ------------------------------------------------------------------ against your own tags */

/**
 * Your reasons at a moment ("Why isn't it ideal?") that clearly say how it went. Left out: "Didn't see it" (your
 * move or theirs?), "Misjudged it" (the end of a line, or the position?), too fast and no time (when, not how).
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
  games: readonly { game: Pick<StoredGame, 'id' | 'userColor' | 'whiteElo' | 'blackElo' | 'source' | 'thinking'>; points: Pick<GamePoints, 'slips'>; told: ReadonlyMap<number, Mechanism | 'untold'> }[],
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
      moments.push({ kind: kindOf(s, how, g.userColor, rating), how, ...(tag ? { tag } : {}) });
    }
  }
  return { ...middlegameSplit(rows), agreement: agreement(moments), ...(usual !== undefined ? { rating: usual } : {}) };
}
