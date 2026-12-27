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
/**
 * With another study focus, this many opening moves a day still, after it (about five minutes): picked by what they're
 * worth (trainer usefulFirst), and with your games counting as reviews, that keeps what you know while the rest waits.
 */
export const UPKEEP_CAP = 20;
/** The day's opening reviews at most, by study focus. */
export const openingCap = (focus: string) => (focus === 'endgames' || focus === 'positional' ? UPKEEP_CAP : REVIEW_CAP);
/** Endgames due, at most this many a day (study's, and your games' endgames in Win back). */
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

export const add = (a: Items, b: Items): Items => ({ done: a.done + b.done, total: a.total + b.total });

/** Tactics: a block's worth of puzzles (your block size); a run counts its puzzles toward it too. */
export function tacticsItems(size: number, doneToday: number): Items {
  const total = Math.max(1, size);
  return { done: Math.min(total, Math.max(0, doneToday)), total };
}

/**
 * Your games, two steps: Win back (the game mistakes that are due, capped at a block, then the endgames from
 * your games that are due, ENDGAME_CAP at most), then Review a game (the games picked to review, up to your
 * reviews a day). `games`: picked and not reviewed yet.
 */
export function gamesItems(at: {
  mistakesToday: number;
  mistakesDue: number;
  cap: number;
  endgamesToday?: number;
  endgamesDue?: number;
  endgameCap?: number;
  reviewedToday: number;
  games: number;
  perDay: number;
}): Items & { mistakes: Items; endgames: Items; solve: Items; reviews: Items } {
  const mistakes = planned(at.mistakesToday, at.mistakesDue, at.cap);
  const endgames = planned(at.endgamesToday ?? 0, at.endgamesDue ?? 0, at.endgameCap ?? ENDGAME_CAP);
  const solve = add(mistakes, endgames);
  const reviews = planned(at.reviewedToday, at.games, Math.max(1, at.perDay));
  return { ...add(solve, reviews), mistakes, endgames, solve, reviews };
}

/**
 * Whether your games' Win back is done for today on Today's list. A session that's over closes it (what it passed
 * over counts as done: it's left for another day), unless Time today (`fitted`) holds more of your game mistakes than
 * it took, as after a longer time picked once it was over, or Keep going's round: then `another` block of it is next.
 * Without a session over: its mistakes and endgames done, or none to do.
 */
export function solveAgainDone(at: { sessionOver: boolean; fitted: boolean; mistakesDue: number; mistakes: Items; solve: Items }): { done: boolean; another: boolean } {
  const another = at.sessionOver && at.fitted && at.mistakesDue > 0 && at.mistakes.done < at.mistakes.total;
  return { another, done: !another && (at.sessionOver || !at.solve.total || finished(at.solve)) };
}

/**
 * Openings: the moves due to review (capped), then today's new moves (your new moves a day, none while the
 * reviews are piled up past LEARN_WAITS_OVER).
 */
export function openingsItems(at: { reviewedToday: number; due: number; learnedToday: number; fresh: number; newPerDay: number; reviewCap?: number; learnCap?: number }): Items & { reviews: Items; learn: Items } {
  const reviews = planned(at.reviewedToday, at.due, at.reviewCap ?? REVIEW_CAP);
  const room = at.due > LEARN_WAITS_OVER ? 0 : Math.max(0, at.newPerDay - at.learnedToday);
  const learn = planned(at.learnedToday, Math.min(at.fresh, room), at.learnCap ?? Math.max(at.learnedToday, at.newPerDay));
  return { ...add(reviews, learn), reviews, learn };
}

/** One of Today's parts, as the orange numbers count it: positions to go, study's by topic. */
export interface PartLeft {
  id: 'tactics' | 'games' | 'study';
  left: number;
  topics?: Partial<Record<'openings' | 'positional' | 'endgames', number>>;
  done: boolean;
  /** Nothing to do there yet (no games at all). */
  idle?: boolean;
}

/** What's left of today, together and by part: nothing once a part is done, whatever else is due. */
export function leftOf(parts: readonly PartLeft[]) {
  const out = { all: 0, tactics: 0, games: 0, study: 0, openings: 0, positional: 0, endgames: 0 };
  for (const p of parts) {
    if (p.done || p.idle) continue;
    out[p.id] += p.left;
    out.all += p.left;
    for (const [k, n] of Object.entries(p.topics ?? {}) as ['openings' | 'positional' | 'endgames', number][]) out[k] += n;
  }
  return out;
}

/** About how long a part takes, in minutes (an estimate for the head line, not a target). */
export const MINUTES_PER = { puzzle: 1.5, mistake: 1, game: 8, fix: 3, review: 0.25, learn: 0.5, endgame: 3, recall: 2 } as const;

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

/* ------------------------------------------------------------------ time today */

/** The times a day's session can be fitted to ("Time today" on Home): undefined is the whole day's list. */
export const TIME_CHOICES = [15, 30, 45, 60] as const;

/** What today's session would do, by kind (each part's own: what's left of it). */
export interface DayWant {
  puzzles: number;
  mistakes: number;
  /** The endgames from your games that are due (your games' third: Win back plays them after the mistakes). */
  gameEndgames: number;
  games: number;
  /** Openings to fix (lib/fixToday). */
  fixes: number;
  reviews: number;
  learn: number;
  endgames: number;
  recalls: number;
}

/** A game's review needs at least this much of the games' share of the time, or it waits for a longer day. */
const GAME_NEEDS = 12;

/**
 * The day's session fitted to `minutes`: a third of the time each for tactics, your games and study (the 1/3
 * rule), the most overdue first in each (a part's own order: mistakes, then your games' endgames, with the game's
 * review when there's room for it; reviews, then openings to fix, then new moves),
 * and what one part doesn't need (nothing more due) going to the others. A short day keeps every part, smaller;
 * what isn't done stays due for tomorrow. `upkeep`: the study focus isn't openings, so study's endgames or plans come
 * before the opening moves.
 */
export function fitTo(minutes: number, want: DayWant, upkeep = false): DayWant {
  const per = MINUTES_PER;
  const out: DayWant = { puzzles: 0, mistakes: 0, gameEndgames: 0, games: 0, fixes: 0, reviews: 0, learn: 0, endgames: 0, recalls: 0 };
  const fill = (share: number, part: 'tactics' | 'games' | 'study'): number => {
    let left = share;
    const take = (k: keyof DayWant, each: number, max = Infinity) => {
      const n = Math.min(want[k] - out[k], max, Math.floor(left / each + 1e-9));
      if (n > 0) {
        out[k] += n;
        left -= n * each;
      }
    };
    if (part === 'tactics') take('puzzles', per.puzzle);
    else if (part === 'games') {
      // The game's review only with room for it beside a few mistakes; else the mistakes take the time.
      if (want.games - out.games > 0 && left >= GAME_NEEDS) {
        out.games += 1;
        left -= per.game;
      }
      take('mistakes', per.mistake);
      take('gameEndgames', per.endgame);
    } else {
      const openings = () => {
        take('reviews', per.review);
        take('fixes', per.fix);
        take('learn', per.learn);
      };
      if (!upkeep) openings();
      take('endgames', per.endgame);
      take('recalls', per.recall);
      if (upkeep) openings();
    }
    return left;
  };
  const parts = ['tactics', 'games', 'study'] as const;
  const open = (p: (typeof parts)[number]) =>
    p === 'tactics'
      ? out.puzzles < want.puzzles
      : p === 'games'
        ? out.games < want.games || out.mistakes < want.mistakes || out.gameEndgames < want.gameEndgames
        : out.reviews < want.reviews || out.fixes < want.fixes || out.learn < want.learn || out.endgames < want.endgames || out.recalls < want.recalls;
  let spare = parts.map((p) => fill(minutes / 3, p)).reduce((t, x) => t + x, 0);
  // What a part didn't need, to the parts that still have something to do, until it's used up (a few rounds: a
  // part can fill up with its share and give some back).
  for (let round = 0; round < 6 && spare >= 0.25; round++) {
    const still = parts.filter(open);
    if (!still.length) break;
    const next = still.map((p) => fill(spare / still.length, p)).reduce((t, x) => t + x, 0);
    if (next >= spare - 1e-9) break;
    spare = next;
  }
  return out;
}
