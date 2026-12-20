/**
 * An endgame try, kept (the drills against the tablebase and the practical ones from your games): its moves from
 * the drill's start, how it ended, your moves judged afterwards (inaccuracy, mistake, blunder: from the tablebase
 * with 7 pieces or fewer, else from Stockfish), what you wrote for each mistake and blunder (the four questions,
 * as in a game's review) and the lines you tried on the analysis board. Pure.
 */
import type { Color } from './chess';
import type { Outcome } from './endgame';
import { judge, type Judgement, type Score } from './review';
import type { MomentThought } from './threeWhys';

/** One of your moves, judged. */
export interface TryMark {
  judgement?: Judgement;
  /** The better move (UCI): the tablebase's best, or Stockfish's. */
  best?: string;
  /** Win chance lost (0–100); with the tablebase: 50 for a result thrown one step, 100 for two. */
  loss: number;
  /** Stockfish's evaluations (White's view) with the better move and after yours, when it judged. */
  bestEval?: Score;
  playedEval?: Score;
  /** The tablebase's: what you had, and what your move left you. */
  had?: Outcome;
  left?: Outcome;
}

export interface EndgameTry {
  /** `${drillId}|${at}`. */
  id: string;
  /** The drill's id (its progress row: a set drill, `g:` / `p:` from your games, `c:` your own). */
  drillId: string;
  title: string;
  /** The drill's start position. */
  fen: string;
  you: Color;
  goal: 'win' | 'draw';
  /** Both sides' moves from the start (UCI). */
  moves: string[];
  /** When it ended. */
  at: number;
  result: 'done' | 'slipped' | 'given up';
  /** Your moves judged, by their index in `moves` (once, after the try). */
  marks?: Record<string, TryMark>;
  /** The four questions at each mistake and blunder, by the move's index in `moves`. */
  thinking?: Record<string, MomentThought>;
  /** The lines tried on the analysis board, each a path of moves from the start (UCI, space-separated). */
  analysis?: string[];
  modifiedAt?: number;
}

export const tryId = (drillId: string, at: number) => `${drillId}|${at}`;

/** The tablebase's verdict on a move: what you had before it and what it left you. */
export function judgeOutcomes(had: Outcome, left: Outcome): { judgement?: Judgement; loss: number } {
  const rank = { loss: 0, draw: 1, win: 2 } as const;
  const steps = rank[had] - rank[left];
  if (steps <= 0) return { loss: 0 };
  return steps >= 2 ? { judgement: 'blunder', loss: 100 } : { judgement: 'mistake', loss: 50 };
}

/** Stockfish's verdict: the win chance (for you, 0–100) with the best move against after yours. */
export function judgeChances(best: number, after: number): { judgement?: Judgement; loss: number } {
  const loss = Math.max(0, best - after);
  return { judgement: judge(loss), loss };
}

/** The moves to go through with the four questions: every mistake and blunder, in order. */
export function tryMoments(t: Pick<EndgameTry, 'marks'>): number[] {
  return Object.entries(t.marks ?? {})
    .filter(([, m]) => m.judgement === 'mistake' || m.judgement === 'blunder')
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
}

/** Have all of a try's mistakes and blunders had their four questions answered (or been skipped)? */
export function tryReviewed(t: Pick<EndgameTry, 'marks' | 'thinking'>): boolean {
  return tryMoments(t).every((i) => {
    const th = t.thinking?.[String(i)];
    return !!th && (th.skipped || (!!th.note?.trim() && !!th.wrong?.trim() && !!th.works?.trim() && !!th.next?.trim()));
  });
}

/** A try's judged moves, counted: "2 mistakes, 1 inaccuracy". */
export function marksText(t: Pick<EndgameTry, 'marks'>): string {
  const n = { blunder: 0, mistake: 0, inaccuracy: 0 } as Record<Judgement, number>;
  for (const m of Object.values(t.marks ?? {})) if (m.judgement) n[m.judgement]++;
  const parts = (['blunder', 'mistake', 'inaccuracy'] as Judgement[]).filter((j) => n[j]).map((j) => `${n[j]} ${j}${n[j] === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : 'no mistakes';
}
