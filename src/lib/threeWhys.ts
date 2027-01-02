/**
 * Reviewing a game the 3×3 way (after Noël Studer): three moments of a game, your costliest mistakes (the biggest
 * inaccuracies make up three in a cleaner game; any other mistake is there to open, but not asked for), and ones you
 * pick because something felt wrong — and three questions at each: why did I play my move, why
 * isn't it ideal, why is the better move better; then what you'll do next time. Short enough to do
 * for every game (a blitz game shouldn't take 15 minutes), and aimed at the next game, not this one.
 * A move you can't understand yet is skipped: a wrong lesson is worse than none. Pure.
 */
import type { Color } from './chess';
import { swings, type GameReview, type Judgement, type Score } from './review';
import { clockBefore, SCRAMBLE } from './winback';

/** What went wrong in your thinking at a moment (one tap). */
export type WhyReason = 'unseen' | 'defence' | 'calc' | 'short' | 'eval' | 'doubted' | 'rushed' | 'time';

/** `short`: the chip's word or two, where a phone has three rows for all of them. */
export const WHY_REASONS: { key: WhyReason; label: string; short: string; tip: string }[] = [
  { key: 'unseen', label: "Didn't see it", short: "Didn't see it", tip: 'Before you move, look at your candidates: every check, capture, threat and pawn break — yours first.' },
  { key: 'defence', label: 'Missed their reply', short: 'Missed their reply', tip: "Before you move, ask what your opponent will do after it: their checks, captures and threats." },
  { key: 'calc', label: 'Miscalculated', short: 'Miscalculated', tip: 'Calculate to the end of the line, one move at a time, and picture each position before going on.' },
  { key: 'short', label: "Didn't calculate far enough", short: 'Stopped too soon', tip: "Don't stop at a capture or a check: go on until nothing hangs and they have no checks, captures or threats left, then judge the position." },
  { key: 'eval', label: 'Misjudged it', short: 'Misjudged it', tip: 'At the end of a line, count the material and look for their counterplay before calling it good.' },
  // (A device with an older version, sent this by sync, shows the key itself where it counts the reasons.)
  { key: 'doubted', label: 'Saw it, talked myself out of it', short: 'Talked out of it', tip: "When a move looks right but something holds you back, find the reply you're worried about and play it through. If there isn't one, play your move." },
  { key: 'rushed', label: 'Played too fast', short: 'Too fast', tip: 'At a critical moment (a capture, a check, a change in the pawns), slow down and look at your candidates.' },
  { key: 'time', label: 'Short of time', short: 'No time', tip: 'Spend less early on: keep time for the critical moments (and play faster in the opening you know).' },
];

/** What you wrote at one moment of a game (by its move's index on the game). */
export interface MomentThought {
  /** Why I played my move. */
  note?: string;
  /** Why it isn't ideal. */
  wrong?: string;
  /** Why the better move is better. */
  works?: string;
  /** Next time I will… */
  next?: string;
  reason?: WhyReason;
  /** You couldn't see why the better move is better: no lesson from this one (better than a wrong one). */
  skipped?: boolean;
  /** You picked this moment yourself (something felt wrong), or took it out of the three. */
  picked?: boolean;
  dropped?: boolean;
  /**
   * The better move the questions were about (UCI), kept with your answers: a deeper search that
   * prefers another move later mustn't change "Why is Qd2 better?" under what you wrote.
   */
  better?: string;
  /** What it's worth (White's view), when it's your own move, not the engine's: the review only has the engine's number. */
  betterEval?: Score;
  /** Your one try at a better move in the review found one (or didn't). */
  found?: boolean;
  /** An endgame slip: what you said the result was with best play (no longer asked: the endgame's drill asks it). */
  result?: 'win' | 'draw';
}

/** This many moments a game are asked for, the costliest; the other mistakes and blunders are extra. */
export const MOMENTS = 3;

export interface Moment {
  ply: number;
  judgement?: Judgement;
  /** The engine's move there (standard UCI), if known. */
  best?: string;
  /** Win chance lost (0–100). */
  loss: number;
  picked?: boolean;
  /** Past the three: there to open if you want it, never the next step. */
  extra?: boolean;
  /** Played in time trouble (under SCRAMBLE seconds): what you had left. */
  clock?: number;
}

const wrote = (t: MomentThought | undefined) => !!t && !!(t.note || t.wrong || t.works || t.next || t.reason || t.skipped);

/**
 * The game's moments: the ones you picked or wrote about, then your biggest swings (any judgment)
 * until there are three, and the mistakes and blunders left as extra — leaving out ones you took out. In game order.
 *
 * `clocks`: a move played in time trouble isn't one of the three, whatever it cost (with half a second left it says how the
 * time went, not how you think): it's extra, unless there's nothing else to go over.
 */
export function pickMoments(review: GameReview | undefined, you: Color, thinking: Record<string, MomentThought> = {}, clocks?: readonly number[]): Moment[] {
  const t = (ply: number) => thinking[String(ply)];
  const rushed = (ply: number) => (clockBefore(clocks, ply) ?? SCRAMBLE) < SCRAMBLE;
  const yours = review ? swings(review).filter((s) => s.mover === you && s.judgement) : [];
  const bySwing = new Map(yours.map((s) => [s.ply, s]));
  const chosen = new Map<number, Moment>();
  const add = (ply: number, picked = false) => {
    const s = bySwing.get(ply);
    // The better move your answers were written about, else the engine's.
    const best = t(ply)?.better ?? s?.best ?? review?.best[ply];
    chosen.set(ply, { ply, loss: s?.loss ?? 0, ...(s?.judgement ? { judgement: s.judgement } : {}), ...(best ? { best } : {}), ...(picked ? { picked } : {}), ...(rushed(ply) ? { clock: clockBefore(clocks, ply) } : {}) });
  };
  for (const [k, v] of Object.entries(thinking)) if (!v.dropped && (v.picked || wrote(v))) add(Number(k), !!v.picked);
  // Every mistake and blunder of yours (past the three, extra); inaccuracies only to make up three, and with time to think.
  for (const s of [...yours].sort((a, b) => Number(rushed(a.ply)) - Number(rushed(b.ply)) || b.loss - a.loss)) {
    const serious = s.judgement === 'mistake' || s.judgement === 'blunder';
    if (!serious && (chosen.size >= MOMENTS || rushed(s.ply))) continue;
    if (!chosen.has(s.ply) && !t(s.ply)?.dropped) add(s.ply);
  }
  // (Ranked by what they cost, so writing about an extra one never pushes out one of the three.)
  const all = [...chosen.values()].sort((a, b) => b.loss - a.loss);
  const keeps = (m: Moment) => m.picked || wrote(t(m.ply));
  const calm = all.filter((m) => m.clock === undefined);
  const hurried = all.filter((m) => m.clock !== undefined);
  // (One in time trouble you wrote about all the same is one of the three.)
  const spots = Math.max(0, MOMENTS - hurried.filter((m) => !m.picked && keeps(m)).length);
  for (const m of [...calm.slice(spots), ...(calm.length || hurried.some(keeps) ? hurried : hurried.slice(1))]) if (!keeps(m)) m.extra = true;
  return all.sort((a, b) => a.ply - b.ply);
}

/**
 * All four questions answered at a moment, next time included (a reason tapped answers why it isn't ideal, as in
 * isDone): what wins back a slip with nothing clear to find there (WinBack). Skipping doesn't count.
 */
export function allAnswered(t: MomentThought | undefined): boolean {
  return !!t && !!t.note?.trim() && (!!t.wrong?.trim() || !!t.reason) && !!t.works?.trim() && !!t.next?.trim();
}

/** How many of the three whys are still to answer (a reason tapped answers why it isn't ideal); none at one you skipped. */
export function whysLeft(t: MomentThought | undefined): number {
  if (t?.skipped) return 0;
  return [t?.note?.trim(), t?.wrong?.trim() || t?.reason, t?.works?.trim()].filter((a) => !a).length;
}

/** All three whys answered — or skipped, as one you can't learn from yet. */
export function isDone(t: MomentThought | undefined): boolean {
  return whysLeft(t) === 0;
}

/**
 * What keeps a review from being done: its moments' whys, never an extra one's, and not what you'll do next time (which
 * is up to you). In words, "2 moments left", and within the last one "1 question left"; undefined when it's all there.
 */
export function stillToAnswer(moments: readonly Moment[], thinking: Record<string, MomentThought> = {}): string | undefined {
  const open = moments.filter((m) => !m.extra && !isDone(thinking[String(m.ply)]));
  if (!open.length) return undefined;
  const n = open.length > 1 ? open.length : whysLeft(thinking[String(open[0].ply)]);
  return `${n} ${open.length > 1 ? 'moments' : n === 1 ? 'question' : 'questions'} left`;
}

/** What you wrote at a moment, for the scoresheet (under the move, like a comment). */
export function thoughtText(t: MomentThought | undefined, played: string, best?: string): string | undefined {
  if (!t) return undefined;
  const parts = [
    t.note?.trim() && `Why I played ${played}: ${t.note.trim()}`,
    (t.wrong?.trim() || t.reason) &&
      `Why it's not ideal: ${[t.reason && WHY_REASONS.find((r) => r.key === t.reason)?.label, t.wrong?.trim()].filter(Boolean).join('. ')}`,
    t.works?.trim() && `Why ${best ?? 'the better move'} is better: ${t.works.trim()}`,
    t.next?.trim() && `Next time: ${t.next.trim()}`,
  ].filter(Boolean);
  return parts.length ? parts.join('\n') : undefined;
}

/** Your reasons over many games, most common first. */
export function reasonTally(thoughts: Iterable<MomentThought>): { reason: WhyReason; count: number }[] {
  const n = new Map<WhyReason, number>();
  for (const t of thoughts) if (t.reason && !t.dropped) n.set(t.reason, (n.get(t.reason) ?? 0) + 1);
  return [...n].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

/** What you'll do next time, from each moment you wrote it at (in the game's order): the start of the game's takeaways. */
export function momentLessons(thinking: Record<string, MomentThought> = {}): { ply: number; next: string }[] {
  return Object.entries(thinking)
    .filter(([, t]) => !t.dropped && !!t.next?.trim())
    .map(([k, t]) => ({ ply: Number(k), next: t.next!.trim() }))
    .sort((a, b) => a.ply - b.ply);
}
