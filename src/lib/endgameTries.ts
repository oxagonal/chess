/**
 * An endgame try, kept (the drills against the tablebase and the practical ones from your games): its moves from
 * the drill's start, how it ended, your moves judged afterwards (inaccuracy, mistake, blunder: from the tablebase
 * with 7 pieces or fewer, else from Stockfish), what you wrote for each mistake and blunder (the four questions,
 * as in a game's review) and the lines you tried on the analysis board. Pure.
 */
import type { Color } from './chess';
import type { Outcome } from './endgame';
import { markTitle } from './judgeLine';
import { becameText } from './lessonAnswer';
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

/**
 * A move you took back in a drill against the tablebase (it let the result slip, or repeated a position
 * a third time): judged as you played it.
 */
export interface TrySlip {
  /** Where: the index in `moves` it was played at (before the move kept there). */
  at: number;
  uci: string;
  mark: TryMark;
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
  /** Your moves judged, by their index in `moves` (once, after the try; none for a drill's kept moves). */
  marks?: Record<string, TryMark>;
  /** The other side's moves that gave something up, the same way (the marks in the analysis board's move list). */
  theirs?: Record<string, TryMark>;
  /** How deep Stockfish looked at each position for these (none: before Jan 2027, at depth 12). */
  judgedTo?: number;
  /** The moves you took back (drills against the tablebase), in order. */
  slips?: TrySlip[];
  /** The four questions at each mistake and blunder, by its key (momentKey). */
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

/** A mark in words, for when the move is pointed at: "A mistake, by the tablebase (a win became a draw; best was Rg3)". */
export function tryMarkTitle(m: TryMark, bestSan?: string): string | undefined {
  if (!m.judgement) return undefined;
  if (m.bestEval && m.playedEval) return markTitle({ judgement: m.judgement, loss: m.loss, before: m.bestEval, after: m.playedEval }, 'Stockfish', bestSan);
  const label = m.judgement === 'inaccuracy' ? 'An inaccuracy' : m.judgement === 'mistake' ? 'A mistake' : 'A blunder';
  const why = [m.had && m.left ? becameText(m.had, m.left) : '', bestSan ? `best was ${bestSan}` : ''].filter(Boolean).join('; ');
  return `${label}${m.had && m.left ? ', by the tablebase' : ''}${why ? ` (${why})` : ''}`;
}

/** One of a try's judged moves: a kept move (key: its index in `moves`) or a slip taken back (`s${k}`). */
export interface TryMoment {
  key: string;
  /** The index in `moves` it was played at. */
  at: number;
  uci: string;
  mark: TryMark;
  /** Taken back (a slip in a drill). */
  slip?: boolean;
}

/** A try's judged moves with a judgement (inaccuracies too), in the order they were played. */
export function judgedMoves(t: Pick<EndgameTry, 'marks' | 'slips' | 'moves'>): TryMoment[] {
  const out: TryMoment[] = [];
  for (const [k, m] of Object.entries(t.marks ?? {})) if (m.judgement) out.push({ key: k, at: Number(k), uci: t.moves[Number(k)], mark: m });
  (t.slips ?? []).forEach((sl, k) => sl.mark.judgement && out.push({ key: `s${k}`, at: sl.at, uci: sl.uci, mark: sl.mark, slip: true }));
  // (A slip comes before the move kept in its place.)
  return out.sort((a, b) => a.at - b.at || Number(!a.slip) - Number(!b.slip));
}

/** The moves to go through with the four questions: every mistake and blunder, in order. */
export function tryMoments(t: Pick<EndgameTry, 'marks' | 'slips' | 'moves'>): TryMoment[] {
  return judgedMoves(t).filter((m) => m.mark.judgement === 'mistake' || m.mark.judgement === 'blunder');
}

/** Have all of a try's mistakes and blunders had their four questions answered (or been skipped)? */
export function tryReviewed(t: Pick<EndgameTry, 'marks' | 'slips' | 'moves' | 'thinking'>): boolean {
  return tryMoments(t).every((m) => {
    const th = t.thinking?.[m.key];
    return !!th && (th.skipped || th.dropped || (!!th.note?.trim() && !!th.wrong?.trim() && !!th.works?.trim() && !!th.next?.trim()));
  });
}

/** A try's judged moves, counted: "2 mistakes, 1 inaccuracy". */
export function marksText(t: Pick<EndgameTry, 'marks' | 'slips' | 'moves'>): string {
  const n = { blunder: 0, mistake: 0, inaccuracy: 0 } as Record<Judgement, number>;
  for (const m of judgedMoves(t)) n[m.mark.judgement!]++;
  const parts = (['blunder', 'mistake', 'inaccuracy'] as Judgement[]).filter((j) => n[j]).map((j) => `${n[j]} ${j}${n[j] === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : 'no mistakes';
}
