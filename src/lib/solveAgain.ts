/**
 * Your games' two paths, in plain words (Tesler's law: the app keeps the rules, you see what's next):
 *
 * - Win back: one queue for everything from your games that's due to redo, your game mistakes (a block,
 *   in the mistakes solver) and then the endgames from your games (played out in the endgame drill);
 * - Review a game: the next picked game, in the game review.
 *
 * And each game's points, as one line at the top of its review: what's left to win back and what comes
 * next for it ("0.42 to win back · 21...f5 comes back tomorrow to solve again (0 of 2)"). The points
 * themselves are lib/winback's. Pure.
 */
import { ENDGAME_CAP } from './dayParts';
import type { EndgameProgress } from './endgame';
import { fmtPoints, type MomentState } from './winback';

const DAY = 86_400_000;

/* ------------------------------------------------------------------ the queue */

export interface SolvePlan {
  /** The block of game mistakes: how many (0: none due, or none fitted into today's time). */
  mistakes: number;
  /** Then the endgames from your games, in order (their drill ids). */
  endgames: string[];
}

/**
 * Today's Win back: a block of the game mistakes that are due (your block size, or what Time today fitted),
 * then the endgames from your games that are due (ENDGAME_CAP at most, or what Time today fitted), the ones
 * waiting longest first. `endgames`: those that are due (services/exercises gameEndgameDue).
 */
export function planSolveAgain(at: { mistakesDue: number; blockSize: number; endgames: readonly EndgameProgress[]; fit?: { mistakes?: number; endgames?: number } }): SolvePlan {
  const mistakes = Math.max(0, Math.min(at.mistakesDue, at.fit?.mistakes ?? at.blockSize));
  const cap = Math.max(0, at.fit?.endgames ?? ENDGAME_CAP);
  const endgames = [...at.endgames]
    .sort((a, b) => (a.due ?? 0) - (b.due ?? 0) || (b.game?.playedAt ?? 0) - (a.game?.playedAt ?? 0) || (a.id < b.id ? -1 : 1))
    .slice(0, cap)
    .map((e) => e.id);
  return { mistakes, endgames };
}

/** "10 mistakes, then 2 endgames", "3 endgames", "1 mistake". */
export function planText(p: { mistakes: number; endgames: number }): string {
  const m = p.mistakes ? `${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}` : '';
  const e = p.endgames ? `${p.endgames} endgame${p.endgames === 1 ? '' : 's'}` : '';
  return m && e ? `${m}, then ${e}` : m || e;
}

/* ------------------------------------------------------------------ when, in words */

/** When something comes back, in words: "later today", "tomorrow", "Thursday", "Jan 4". */
export function backOn(t: number, now: number): string {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((day(t) - day(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return new Date(t).toLocaleDateString('en-US', { weekday: 'long' });
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/* ------------------------------------------------------------------ a game's line */

/** One of a game's counted slips (its big ones after the opening, with time on the clock) and what came of it. */
export interface LineSlip {
  ply: number;
  /** "21...f5". */
  label: string;
  value: number;
  state: MomentState;
  /**
   * How it's won back: its card (solved again), the game's endgame (played out), or, with neither (nothing clear
   * to find there), by answering its questions in the review.
   */
  via: 'card' | 'endgame' | 'answers';
  /** When its card or endgame is due. */
  due?: number;
  /** Solved in a row so far (a card): it's won back at 2. */
  streak?: number;
  /** The endgame's drill id. */
  drill?: string;
}

/** What the line's link does: solve a slip now, play the endgame out, answer a slip's questions here. */
export type LineGo = { kind: 'solve'; ply: number } | { kind: 'endgame'; drill: string } | { kind: 'answer'; ply: number };

export interface ReviewLine {
  /** "0.42 to win back". */
  lead: string;
  /** "21...f5 comes back tomorrow to solve again (0 of 2)". */
  text: string;
  go?: LineGo;
}

const and = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const moreThan = (first: string, n: number) => (n > 1 ? `${first} and ${n - 1} more` : first);

/**
 * The line at the top of a game's review: what's left to win back in it, and the one thing that's next for it.
 * Not reviewed yet: which ones come back once you're done (`coming`, lib/comeBack: the two that cost most). Reviewed: a slip due now (solve it), else the game's
 * endgame to play out, else a slip to answer the questions at, else when the next one comes back.
 */
export function reviewLine(at: { toWinBack: number; reviewed: boolean; slips: readonly LineSlip[]; coming?: readonly Pick<LineSlip, 'ply' | 'label'>[]; now: number }): ReviewLine {
  const { slips, now } = at;
  if (!slips.length) return { lead: 'Nothing to win back', text: 'no big slips after the opening' };
  const won = Math.min(at.toWinBack, slips.filter((s) => s.state === 'won').reduce((t, s) => t + s.value, 0));
  const left = Math.max(0, at.toWinBack - won);
  if (!at.reviewed) {
    const coming = at.coming?.length ? at.coming : slips;
    const all = new Set([...coming, ...slips].map((s) => s.ply)).size;
    const names = `${and(coming.map((s) => s.label))}${all > coming.length ? `, the costliest of ${all},` : ''}`;
    return { lead: `${fmtPoints(at.toWinBack)} to win back`, text: `${names} ${coming.length === 1 ? 'comes' : 'come'} back to solve again once you're done reviewing` };
  }
  const open = slips.filter((s) => s.state !== 'won');
  if (!open.length || left < 0.005) return { lead: `${fmtPoints(at.toWinBack)} won back`, text: slips.length === 1 ? 'well done' : `all ${slips.length} slips` };
  const lead = `${fmtPoints(left)} to win back${won >= 0.005 ? ` (${fmtPoints(won)} won back)` : ''}`;
  const cardsDue = open.filter((s) => s.via === 'card' && s.due !== undefined && s.due <= now);
  if (cardsDue.length) return { lead, text: `${moreThan(cardsDue[0].label, cardsDue.length)} ${cardsDue.length === 1 ? 'is' : 'are'} due to solve again now`, go: { kind: 'solve', ply: cardsDue[0].ply } };
  const endgame = open.find((s) => s.via === 'endgame' && s.drill && (s.due === undefined || s.due <= now));
  if (endgame) return { lead, text: `the endgame from ${endgame.label} is due to play out`, go: { kind: 'endgame', drill: endgame.drill! } };
  const answer = open.find((s) => s.via === 'answers');
  if (answer) return { lead, text: `answer the questions at ${answer.label} to win it back`, go: { kind: 'answer', ply: answer.ply } };
  const next = open.filter((s) => s.due !== undefined).sort((a, b) => a.due! - b.due!)[0];
  if (!next) return { lead, text: '' };
  return {
    lead,
    text:
      next.via === 'endgame'
        ? `the endgame from ${next.label} comes back ${backOn(next.due!, now)} to play out`
        : `${next.label} comes back ${backOn(next.due!, now)} to solve again (${next.streak ?? 0} of 2)`,
  };
}

/* ------------------------------------------------------------------ old addresses */

/**
 * Where an old Win back address goes now: its page (#/winback) to the Games tab, a game's page (#/winback/<id>) to
 * that game's review, and its session (#/winback/session) to Win back (which sends you on to the Games tab
 * when there's nothing to solve).
 */
export function oldWinBackPath(path: readonly string[]): string {
  const sub = path[1];
  if (!sub) return 'games';
  if (sub === 'session') return 'solve';
  return `games/${encodeURIComponent(sub)}`;
}
