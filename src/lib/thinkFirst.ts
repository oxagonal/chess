/**
 * "Think first" game review (András Tóth): the engine stays hidden; at each of your mistakes and
 * blunders you write down your candidate moves and calculate the line before you look — then compare
 * with Stockfish, see where your thinking went wrong, and say why. Writing it first keeps you honest,
 * and the reasons, added up over your games, show what to work on. Pure.
 */
import type { Color } from './chess';
import { swings, winChanceOf, type GameReview, type Score, type Swing } from './review';

/** Why you went wrong at a moment (the puzzles' reasons, and the clock). */
export type ThinkReason = 'unseen' | 'defence' | 'calc' | 'eval' | 'rushed' | 'time';

export const THINK_REASONS: { key: ThinkReason; label: string; tip: string }[] = [
  { key: 'unseen', label: "Didn't see the move", tip: 'Before you move, look at every check, capture and threat — yours first.' },
  { key: 'defence', label: 'Missed their reply', tip: "At each step of your line, look for their checks, captures and threats: their best reply, not the one you hope for." },
  { key: 'calc', label: 'Miscalculated', tip: 'One move at a time: picture each position before going on, and calculate to the end of the line.' },
  { key: 'eval', label: 'Misjudged the position', tip: 'At the end of a line, count the material and look for their counterplay before calling it good.' },
  { key: 'rushed', label: 'Played too fast', tip: 'At a critical moment (a capture, a check, a change in the pawns), slow down and look at your candidates.' },
  { key: 'time', label: 'Short of time', tip: 'Spend less early on: keep time for the critical moments (and play faster in the opening you know).' },
];

/**
 * What you wrote at one of your mistakes, and how it compared — Noël Studer's three questions about a
 * mistake (why you played it, why it's wrong, why the better move works) around Tóth's candidates.
 */
export interface MomentThought {
  /** Why you played your move: what you saw and were going for in the game (before you compare). */
  note?: string;
  /** Why your move was wrong, and why Stockfish's move works (after you compare). */
  wrong?: string;
  works?: string;
  /** When you compared with Stockfish (until then you're still thinking). */
  revealedAt?: number;
  /**
   * Your candidates as you compared: each one's line (SAN), its evaluation (White's view), and
   * Stockfish's line after the same first move (where you calculated further than it).
   */
  candidates?: { line: string[]; eval?: Score; engine?: string[] }[];
  /** Stockfish's move there and its line (SAN), with its evaluation. */
  best?: { line: string[]; eval?: Score };
  reason?: ThinkReason;
}

/** Studer's quick review looks at your three biggest mistakes. */
export const TOP_MOMENTS = 3;

/**
 * The moments to think about: your mistakes and blunders, in game order — the `top` costliest (all of
 * them without), plus any you've already written about.
 */
export function moments(review: GameReview | undefined, you: Color, top?: number, keep: (ply: number) => boolean = () => false): Swing[] {
  if (!review) return [];
  const all = swings(review).filter((s) => s.mover === you && (s.judgement === 'mistake' || s.judgement === 'blunder'));
  const biggest = new Set([...all].sort((a, b) => b.loss - a.loss).slice(0, top ?? all.length).map((s) => s.ply));
  return all.filter((s) => biggest.has(s.ply) || keep(s.ply)).sort((a, b) => a.ply - b.ply);
}

/** What you wrote at a moment, for the scoresheet (under the move, like a comment). */
export function thoughtText(t: MomentThought | undefined, played: string, best?: string): string | undefined {
  if (!t) return undefined;
  const parts = [
    t.note?.trim() && `Why I played ${played}: ${t.note.trim()}`,
    t.wrong?.trim() && `Why it's wrong: ${t.wrong.trim()}`,
    t.works?.trim() && `Why ${best ?? 'the better move'} works: ${t.works.trim()}`,
  ].filter(Boolean);
  return parts.length ? parts.join('\n') : undefined;
}

/** How a candidate compares with Stockfish's move (win chance lost, by the side to move). */
export type CandidateVerdict = 'best' | 'good' | 'playable' | 'bad';

export function verdictOf(mine: Score, best: Score, you: Color): { verdict: CandidateVerdict; loss: number } {
  const loss = you === 'white' ? winChanceOf(best) - winChanceOf(mine) : winChanceOf(mine) - winChanceOf(best);
  return { loss, verdict: loss < 2 ? 'best' : loss < 5 ? 'good' : loss < 10 ? 'playable' : 'bad' };
}

export const VERDICT_LABEL: Record<CandidateVerdict, string> = {
  best: 'as good as Stockfish’s',
  good: 'good',
  playable: 'playable, a bit worse',
  bad: 'not good',
};

/**
 * Where your calculated line (your move first) parts from Stockfish's best play after the same first
 * move: their reply you didn't expect, or a move of yours it does differently. Undefined: it agrees as
 * far as you calculated (or you wrote only the first move).
 */
export function whereItParts(yours: readonly string[], engine: readonly string[]): { index: number; whose: 'you' | 'them'; yours: string; engine: string } | undefined {
  for (let i = 1; i < Math.min(yours.length, engine.length); i++)
    if (yours[i] !== engine[i]) return { index: i, whose: i % 2 === 1 ? 'them' : 'you', yours: yours[i], engine: engine[i] };
  return undefined;
}

/** Your reasons over many games, most common first. */
export function reasonTally(thoughts: Iterable<MomentThought>): { reason: ThinkReason; count: number }[] {
  const n = new Map<ThinkReason, number>();
  for (const t of thoughts) if (t.reason) n.set(t.reason, (n.get(t.reason) ?? 0) + 1);
  return [...n].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}
