/**
 * Playing a position out against Maia or Stockfish (pages/PlayOut): how Maia's move is picked, when it's decided,
 * and where it slipped. Nothing here knows the board or the engines.
 */
import type { Color } from './chess';
import { formatEvalShort, winFor, type Score } from './review';

/** Who plays the other side: Maia at a Lichess rating, or Stockfish's best moves. */
export type Opponent = number | 'stockfish';

/** Three ratings to pick from: yours, and one easier and one harder (as far as Maia goes). */
export function opponentPicks(yours: number, ratings: readonly number[]): number[] {
  const [low, high] = [ratings[0], ratings[ratings.length - 1]];
  const mid = Math.min(high - 200, Math.max(low + 200, yours));
  return [mid - 200, mid, mid + 200];
}

/** A move under this share, or this far behind the likeliest one, isn't played. */
const RARE = 0.05;
const FAR_BEHIND = 0.15;
/**
 * Maia's move: any of the ones players there really choose, as often as they do. Without the rare ones, which a net
 * that never looks ahead gives to blunders too: played on from 78 real games between 2000 and 2250 (Lichess, June
 * 2024), all of them in proportion lost 5.4 points of win chance a move in middlegames and 4.1 in endings, and these
 * 4.2 and 3.0. The people in those games lost 4.4 and 2.9. (Big blunders stay a little more common than theirs: 4.8 a 100
 * moves in middlegames, not 3.4.)
 */
export function pickHuman<M extends { share: number }>(moves: readonly M[], random = Math.random()): M | undefined {
  const top = Math.max(0, ...moves.map((m) => m.share));
  const real = moves.filter((m) => m.share >= Math.max(RARE, top * FAR_BEHIND));
  const from = real.length ? real : moves.filter((m) => m.share === top);
  let left = random * from.reduce((s, m) => s + m.share, 0);
  for (const m of from) if ((left -= m.share) < 0) return m;
  return from[from.length - 1];
}

const MATE = 100_000;
/** An evaluation as centipawns for `you`; a mate is past any of them. */
const forYou = (e: Score, you: Color) => (e.mate !== undefined ? (e.mate > 0 ? MATE : -MATE) : (e.cp ?? 0)) * (you === 'white' ? 1 : -1);

/** How you stand, in words: "a little better". */
export function standing(e: Score, you: Color): string {
  const cp = forYou(e, you);
  const much = Math.abs(cp);
  if (much < 40) return 'about level';
  const side = cp > 0 ? 'better' : 'worse';
  if (much < 120) return `a little ${side}`;
  if (much < 300) return `clearly ${side}`;
  return cp > 0 ? 'winning' : 'losing';
}

/** Decided from here on (centipawns), unless it was near that already: then only this much more, or mate. */
const DECIDED = 700;
const NEAR = 450;
const MORE = 300;
/**
 * Won or lost already? `turns`: the evaluations on your turns, the latest last. Two running say so, and a game that
 * began close to won isn't over because it's won: it has to get that much better, or to mate.
 */
export function decided(start: Score | undefined, turns: readonly Score[], you: Color): 'won' | 'lost' | undefined {
  const last = turns.slice(-2).map((e) => forYou(e, you));
  if (last.length < 2) return undefined;
  const from = start ? forYou(start, you) : 0;
  const past = (sign: 1 | -1) => {
    const near = from * sign >= NEAR;
    return last.every((cp) => (near ? cp * sign < MATE && cp * sign >= from * sign + MORE : cp * sign >= DECIDED));
  };
  return past(1) ? 'won' : past(-1) ? 'lost' : undefined;
}

/** A move of yours, with what it cost. */
export interface YourMove {
  /** Which of the play-out's moves (0: the first one played). */
  at: number;
  uci: string;
  /** Before it (best play) and after it, White's view. */
  before: Score;
  after: Score;
  best?: string;
}
export interface Costly extends YourMove {
  /** Points of win chance it gave away. */
  lost: number;
}

/** A mistake, as a review counts it (lib/review judge). */
const SLIP = 10;
/** Less than this isn't worth naming. */
const NAMED = 3;

/** Where it slipped: the move that cost the most, and any other mistakes (`more`, in order). `drift`: no move was a mistake, this one was the costliest. */
export function whereItSlipped(moves: readonly YourMove[], you: Color): { slip?: Costly; more: Costly[]; drift?: Costly } {
  const cost = moves.map((m): Costly => ({ ...m, lost: m.uci === m.best ? 0 : Math.max(0, winFor(m.before, you) - winFor(m.after, you)) }));
  const worst = cost.reduce<Costly | undefined>((a, b) => (!a || b.lost > a.lost ? b : a), undefined);
  if (!worst || worst.lost < NAMED) return { more: [] };
  if (worst.lost < SLIP) return { more: [], drift: worst };
  return { slip: worst, more: cost.filter((m) => m !== worst && m.lost >= SLIP) };
}

/** "+1.4 → +0.2" */
export const fromTo = (m: YourMove) => `${formatEvalShort(m.before)} → ${formatEvalShort(m.after)}`;
