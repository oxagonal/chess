/**
 * Today's session as a set of positions with a finish line (Home's Today, option B): each third of the 1/3 rule
 * is a part with a number of positions, capped so a backlog waits for tomorrow instead of making the day long
 * (the Chessable advice: reviews first, about ten minutes, the rest tomorrow). The time is still recorded, for
 * the Plan tab and the week's 1/3 split; a part that has nothing to count (nothing due, nothing new) is measured
 * by its share of time instead, as before.
 *
 * A part's size is what's done today plus what's left, capped: solving one moves it from left to done, so the
 * size holds still as you go.
 */

/** At most this many opening moves to review in a day's session (about ten minutes). */
export const REVIEW_CAP = 40;
/** Endgames due, at most this many a day. */
export const ENDGAME_CAP = 3;
/** Plans of pawn structures to recall, at most this many a day. */
export const RECALL_CAP = 5;
/** Past this many moves due, no new ones are learned until you've caught up (as the Openings overview says). */
export const LEARN_WAITS_OVER = 60;

export interface Items {
  done: number;
  total: number;
}

/** What's done today plus what's left, capped (and never less than what's done, up to the cap). */
export function planned(doneToday: number, left: number, cap = Infinity): Items {
  const total = Math.min(cap, Math.max(0, doneToday) + Math.max(0, left));
  return { done: Math.min(total, Math.max(0, doneToday)), total };
}

export const finished = (i: Items) => i.total > 0 && i.done >= i.total;

const add = (a: Items, b: Items): Items => ({ done: a.done + b.done, total: a.total + b.total });

/** Tactics: a block's worth of puzzles (your block size); a run counts its puzzles toward it too. */
export function tacticsItems(size: number, doneToday: number): Items {
  const total = Math.max(1, size);
  return { done: Math.min(total, Math.max(0, doneToday)), total };
}

/**
 * Your games: the game mistakes that are due (capped at a block), then the games picked to review (up to your
 * reviews a day). `games`: picked and not reviewed yet.
 */
export function gamesItems(at: { mistakesToday: number; mistakesDue: number; cap: number; reviewedToday: number; games: number; perDay: number }): Items & { mistakes: Items; reviews: Items } {
  const mistakes = planned(at.mistakesToday, at.mistakesDue, at.cap);
  const reviews = planned(at.reviewedToday, at.games, Math.max(1, at.perDay));
  return { ...add(mistakes, reviews), mistakes, reviews };
}

/**
 * Openings: the moves due to review (capped), then today's new moves (your new moves a day, none while the
 * reviews are piled up past LEARN_WAITS_OVER).
 */
export function openingsItems(at: { reviewedToday: number; due: number; learnedToday: number; fresh: number; newPerDay: number }): Items & { reviews: Items; learn: Items } {
  const reviews = planned(at.reviewedToday, at.due, REVIEW_CAP);
  const room = at.due > LEARN_WAITS_OVER ? 0 : Math.max(0, at.newPerDay - at.learnedToday);
  const learn = planned(at.learnedToday, Math.min(at.fresh, room), Math.max(at.learnedToday, at.newPerDay));
  return { ...add(reviews, learn), reviews, learn };
}

/** About how long a part takes, in minutes (an estimate for the head line, not a target). */
export const MINUTES_PER = { puzzle: 1.5, mistake: 1, game: 8, review: 0.25, learn: 0.5, endgame: 3, recall: 2 } as const;

export function estimate(kinds: Partial<Record<keyof typeof MINUTES_PER, number>>): number {
  let m = 0;
  for (const [k, n] of Object.entries(kinds) as [keyof typeof MINUTES_PER, number][]) m += MINUTES_PER[k] * Math.max(0, n);
  return Math.round(m);
}

/** "about 35 min", "about 1 h 10 min". */
export function aboutMinutes(m: number): string {
  if (m < 1) return 'a minute';
  return `about ${m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`}`;
}

/** The week's days, Monday first: whether each had training (a set of local midnights), and which is today. */
export function weekDays(trained: ReadonlySet<number>, weekStart: number, today: number): { day: number; trained: boolean; today: boolean; future: boolean }[] {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    const day = d.getTime();
    out.push({ day, trained: trained.has(day), today: day === today, future: day > today });
  }
  return out;
}
