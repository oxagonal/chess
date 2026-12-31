/**
 * Inaccuracies, mistakes and blunders along a line, the way Lichess marks a game: by how much of the
 * mover's winning chances a move gives up against the best move (lib/review's curve and thresholds).
 * Evaluations are White's point of view, one per position along the line (the start, then after each move).
 */
import { formatEvalShort, judge, winChanceOf, type Judgement } from './review';

export interface LineEval {
  cp?: number;
  mate?: number;
  /** The engine's best move there (standard UCI), if known. */
  best?: string;
}

export interface MoveJudgement {
  judgement: Judgement;
  /** Winning chances given up, in points of 100, from the mover's side. */
  loss: number;
  before: LineEval;
  after: LineEval;
}

/** A mark in words: "A blunder, by Stockfish (+0.3 → −2.1; best was Rg3)". */
export function markTitle(j: MoveJudgement, by: string, bestSan?: string): string {
  const label = j.judgement === 'inaccuracy' ? 'An inaccuracy' : j.judgement === 'mistake' ? 'A mistake' : 'A blunder';
  return `${label}, by ${by} (${formatEvalShort(j.before)} → ${formatEvalShort(j.after)}${bestSan ? `; best was ${bestSan}` : ''})`;
}

/** For each move (index i: from position i to position i + 1), its judgement when it's worth one. */
export function judgeLine(evals: readonly (LineEval | undefined)[], ucis: readonly string[], whiteFirst: boolean): (MoveJudgement | undefined)[] {
  return ucis.map((uci, i) => {
    const a = evals[i];
    const b = evals[i + 1];
    if (!a || !b) return undefined;
    const white = whiteFirst ? i % 2 === 0 : i % 2 === 1;
    const drop = white ? winChanceOf(a) - winChanceOf(b) : winChanceOf(b) - winChanceOf(a);
    // The engine's own move gives nothing up (a drop then is two searches disagreeing).
    const loss = a.best === uci ? Math.min(0, drop) : drop;
    const judgement = judge(loss);
    return judgement ? { judgement, loss, before: a, after: b } : undefined;
  });
}
