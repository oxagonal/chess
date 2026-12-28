/**
 * What you use, from what the app already records (Settings → Data → What you use): time per page from the
 * activity table, the days you used it, and counts from the review and puzzle logs. Only page names, minutes
 * and counts: no usernames, games, opponents or notes go in, so none can come out. Nothing here is sent
 * anywhere; the text is for you to copy and share if you want to.
 */
import type { Activity, PuzzleAttempt, ReviewLogEntry, StudyTopic, Third } from './types';

export const USAGE_DAYS = 30;
const DAY = 86_400_000;

const THIRD_NAME: Record<Third, string> = { tactics: 'Tactics', games: 'Your games', study: 'Study' };
const TOPIC_NAME: Record<StudyTopic, string> = { openings: 'openings', endgames: 'endgames', positional: 'positional', other: 'other' };

/** The pages that record time (useActivityClock), by name. */
const PAGE_NAME: Record<string, string> = {
  puzzles: 'Puzzles',
  mistakes: 'Your mistakes',
  review: 'Game review',
  builder: 'Builder',
  'train-learn': 'Opening training: learn',
  'train-review': 'Opening training: review',
  'train-drill': 'Opening training: drill',
  'model-game': 'Model game',
  'out-of-book': 'Out of book',
  structures: 'Positional: structures',
  'play-out': 'A position played out',
  endgames: 'Endgames',
  lesson: 'Lessons',
  log: 'Logged by hand',
};

/** A page's name: its own, or (a page added later) its code, which is never anything you typed. */
export function pageName(what: string): string {
  return PAGE_NAME[what] ?? (what.startsWith('train-') ? `Opening training: ${what.slice(6)}` : what.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'Other');
}

/** Just what the summary reads of each row: page, minutes, counts (not the note or the game it was about). */
export type UsageActivity = Pick<Activity, 'third' | 'topic' | 'what' | 'start' | 'ms'>;
export type UsageReview = Pick<ReviewLogEntry, 'reviewedAt' | 'rating'>;
export type UsagePuzzle = Pick<PuzzleAttempt, 'startedAt' | 'win' | 'review' | 'level'>;

export interface UsagePlace {
  third: Third;
  topic?: StudyTopic;
  what: string;
  name: string;
  ms: number;
  visits: number;
}

export interface UsageSummary {
  /** The period: the last `days` days up to `now`. */
  days: number;
  now: number;
  /** Days with anything recorded (time, a review or a puzzle). */
  daysUsed: number;
  totalMs: number;
  byThird: { third: Third; ms: number }[];
  /** Every page with time, the most first. */
  places: UsagePlace[];
  reviews: { n: number; missed: number };
  puzzles: { n: number; right: number; again: number; inRuns: number };
  gamesReviewed: number;
}

/** The local day a time falls on (its midnight). */
function dayOf(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function summarizeUsage({
  activity,
  reviews,
  puzzles,
  gamesReviewed,
  now,
  days = USAGE_DAYS,
}: {
  activity: readonly UsageActivity[];
  reviews: readonly UsageReview[];
  puzzles: readonly UsagePuzzle[];
  gamesReviewed: number;
  now: number;
  days?: number;
}): UsageSummary {
  const from = dayOf(now) - (days - 1) * DAY;
  const inPeriod = (t: number) => t >= from && t <= now;
  const act = activity.filter((a) => inPeriod(a.start) && a.ms > 0);
  const rev = reviews.filter((r) => inPeriod(r.reviewedAt));
  const puz = puzzles.filter((p) => inPeriod(p.startedAt));
  const used = new Set([...act.map((a) => dayOf(a.start)), ...rev.map((r) => dayOf(r.reviewedAt)), ...puz.map((p) => dayOf(p.startedAt))]);
  const third: Record<Third, number> = { tactics: 0, games: 0, study: 0 };
  const places = new Map<string, UsagePlace>();
  for (const a of act) {
    third[a.third] = (third[a.third] ?? 0) + a.ms;
    const key = `${a.third}|${a.topic ?? ''}|${a.what}`;
    const p = places.get(key) ?? { third: a.third, topic: a.topic, what: a.what, name: pageName(a.what), ms: 0, visits: 0 };
    p.ms += a.ms;
    p.visits++;
    places.set(key, p);
  }
  return {
    days,
    now,
    daysUsed: used.size,
    totalMs: act.reduce((t, a) => t + a.ms, 0),
    byThird: (['tactics', 'games', 'study'] as Third[]).map((t) => ({ third: t, ms: third[t] })).sort((a, b) => b.ms - a.ms),
    places: [...places.values()].sort((a, b) => b.ms - a.ms || b.visits - a.visits || a.name.localeCompare(b.name)),
    reviews: { n: rev.length, missed: rev.filter((r) => r.rating === 1).length },
    puzzles: { n: puz.length, right: puz.filter((p) => p.win).length, again: puz.filter((p) => p.review).length, inRuns: puz.filter((p) => !!p.level).length },
    gamesReviewed,
  };
}

/** "3 h 5 min", "12 min", "under a minute". */
export function usageTime(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (!m) return ms > 0 ? 'under a minute' : '0 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Where a page sits: "tactics", "study, openings". */
export function placeOf(p: Pick<UsagePlace, 'third' | 'topic'>): string {
  return p.third === 'study' && p.topic ? `study, ${TOPIC_NAME[p.topic]}` : THIRD_NAME[p.third].toLowerCase();
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '0%');

/** The summary as plain text, to copy: page names, minutes and counts only. */
export function usageText(s: UsageSummary): string {
  const lines = [
    `Tabiya usage, the last ${s.days} days (to ${new Date(s.now).toISOString().slice(0, 10)})`,
    `Days used: ${s.daysUsed} of ${s.days}`,
    `Time recorded: ${usageTime(s.totalMs)}`,
    ...s.byThird.map((t) => `  ${THIRD_NAME[t.third]}: ${usageTime(t.ms)} (${pct(t.ms, s.totalMs)})`),
    'By page:',
    ...(s.places.length ? s.places.map((p) => `  ${p.name} (${placeOf(p)}): ${usageTime(p.ms)}, ${p.visits} visit${p.visits === 1 ? '' : 's'}`) : ['  (no time recorded)']),
    'Counts:',
    `  Opening moves reviewed or learned: ${s.reviews.n} (${s.reviews.missed} missed)`,
    `  Puzzles: ${s.puzzles.n} (${s.puzzles.right} right, ${s.puzzles.again} solved again, ${s.puzzles.inRuns} in runs)`,
    `  Games reviewed: ${s.gamesReviewed}`,
    'Only page names, minutes and counts: no usernames, games, opponents or notes.',
  ];
  return lines.join('\n');
}
