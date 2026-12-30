/**
 * The 1/3 rule (Noël Studer): training time split evenly between tactics, your games (playing and
 * reviewing them) and study — one study topic at a time, openings at most a third. Totals for a period
 * from what the app recorded (services/activity), what you logged and the games you played. Pure.
 */
import type { Activity, StoredGame, StudyTopic, Third } from './types';
import type { PlanSlot } from '../db/settings';
import { inferIncrement } from './clocks';
import { pickStream } from './gamePicks';
import { clockOf } from './gameSearch';

export const THIRDS: Third[] = ['tactics', 'games', 'study'];
export const THIRD_LABEL: Record<Third, string> = { tactics: 'Tactics', games: 'Your games', study: 'Study' };
export const TOPIC_LABEL: Record<StudyTopic, string> = { openings: 'Openings', endgames: 'Endgames', positional: 'Positional play', other: 'Other' };
/** Speeds a played game can be (StoredGame.timeClass). */
export const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical'] as const;

const MIN = 60_000;
const DAY = 86_400_000;

/** Monday 00:00 (local time) of the week `t` is in. */
export function weekStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Typical length of a game when its clocks weren't recorded. */
const TYPICAL_MIN: Record<string, number> = { bullet: 2, blitz: 7, rapid: 20, classical: 60 };

/** What a move takes besides the time on the clock (sending it, the last think before the end), in seconds. */
const MOVE_EXTRA = 0.25;

/**
 * How long a game took, from the clocks after each move (seconds left): the time each side used, with the seconds a
 * move adds back in, plus a quarter of a second a move. Within 4% of the real time over 3,300 games of 1 to 5 minutes
 * (start to end, as Chess.com and Lichess keep them). Without clocks, a typical length.
 */
export function gameDurationMs(g: Pick<StoredGame, 'clocks' | 'sans' | 'timeClass' | 'timeControl'>): number {
  const c = g.clocks;
  const clock = clockOf(g);
  if (!c || c.length < 4 || !clock) return (TYPICAL_MIN[g.timeClass] ?? 0) * MIN;
  const inc = clock.inc ?? inferIncrement(c);
  let used = 0;
  for (const side of [0, 1]) {
    const moves = Math.ceil((c.length - side) / 2);
    const left = c[side + 2 * (moves - 1)];
    // (Half the time or less after the first move: a berserk on Lichess, which starts at half and adds nothing.)
    const berserk = c[side] <= clock.seconds / 2;
    used += Math.max(0, berserk ? c[side] - left : clock.seconds + inc * moves - left);
  }
  return Math.round((used + MOVE_EXTRA * c.length) * 1000);
}

export interface PlanTotals {
  /** By third (ms). */
  by: Record<Third, number>;
  total: number;
  /** Your games: playing them, and reviewing them. */
  playing: number;
  reviewing: number;
  /** Study, by topic. */
  topics: Record<StudyTopic, number>;
  /** Openings in the builder ("build"; part of topics.openings — the rest is training them). */
  build: number;
  /** How many games were played (of the counted speeds). */
  gamesPlayed: number;
  /** How many of those you've reviewed ("Done reviewing" in the game review). */
  gamesReviewed: number;
  /** How many were picked as worth reviewing (lib/gamePicks: 2–3 a session; the rest count as looked at). */
  picked: number;
  /** The picked ones still to review, newest first. */
  toReview: string[];
}

export function emptyTotals(): PlanTotals {
  return {
    by: { tactics: 0, games: 0, study: 0 },
    total: 0,
    playing: 0,
    reviewing: 0,
    topics: { openings: 0, endgames: 0, positional: 0, other: 0 },
    build: 0,
    gamesPlayed: 0,
    gamesReviewed: 0,
    picked: 0,
    toReview: [],
  };
}

/** Add time recorded in the app or logged by hand. */
export function addActivity(t: PlanTotals, a: Activity): void {
  t.by[a.third] += a.ms;
  t.total += a.ms;
  if (a.third === 'study') {
    const topic = a.topic ?? 'other';
    t.topics[topic] += a.ms;
    if (topic === 'openings' && a.what === 'builder') t.build += a.ms;
  }
  if (a.third === 'games') {
    if (a.what === 'review') t.reviewing += a.ms;
    else t.playing += a.ms;
  }
}

/** Add a game you played: games of the given speeds count as play (not over the board ones). */
export function addGame(t: PlanTotals, g: StoredGame, speeds: readonly string[]): void {
  if (g.source === 'otb' || !speeds.includes(g.timeClass)) return;
  const ms = gameDurationMs(g);
  t.by.games += ms;
  t.playing += ms;
  t.total += ms;
  t.gamesPlayed++;
  if (g.reviewedAt) t.gamesReviewed++;
}

/** Add a game picked as worth reviewing (lib/gamePicks). Add them oldest first; finishTotals puts the ones to review newest first. */
export function addPick(t: PlanTotals, g: StoredGame): void {
  t.picked++;
  if (!g.reviewedAt) t.toReview.push(g.id);
}

export function finishTotals(t: PlanTotals): PlanTotals {
  t.toReview.reverse();
  return t;
}

/** Totals for activities and games between `from` and `to` (games of the given speeds count as play). */
export function planTotals(activities: readonly Activity[], games: readonly StoredGame[], from: number, to: number, speeds: readonly string[]): PlanTotals {
  const t = emptyTotals();
  for (const a of activities) if (a.start >= from && a.start < to) addActivity(t, a);
  const inRange = games.filter((g) => g.playedAt >= from && g.playedAt < to).sort((a, b) => a.playedAt - b.playedAt);
  const picks = pickStream(speeds, (p) => addPick(t, p.game));
  for (const g of inRange) {
    addGame(t, g, speeds);
    picks.add(g);
  }
  picks.done();
  return finishTotals(t);
}

/** Midnight (local time) of the day `t` is in. */
export function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The midnight `n` days after the one `t` is in (days can be 23 or 25 hours long). */
export function addDays(t: number, n: number): number {
  const d = new Date(dayStart(t));
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** Monday 0 … Sunday 6. */
export const weekday = (t: number) => (new Date(t).getDay() + 6) % 7;

export interface DayTargets {
  by: Record<Third, number>;
  total: number;
  /** From your week plan's slots for that weekday (else a day's share of your weekly hours, a third each). */
  planned: boolean;
}

/**
 * What a day of the week asks for: its slots in your week plan, else a day's share of your weekly time, a third
 * each: a seventh of it, or with your training days set (Plan → Your plan), a training day's share, and nothing on
 * the other days.
 */
export function dayTargets(slots: readonly Pick<PlanSlot, 'day' | 'third' | 'minutes'>[], weeklyMinutes: number, day: number, trainDays?: readonly number[]): DayTargets {
  const own = slots.filter((x) => x.day === day);
  if (own.length) {
    const by = { tactics: 0, games: 0, study: 0 } as Record<Third, number>;
    for (const x of own) by[x.third] += x.minutes * MIN;
    return { by, total: by.tactics + by.games + by.study, planned: true };
  }
  const days = trainDays?.length ? trainDays : undefined;
  const total = days ? (days.includes(day) ? (weeklyMinutes * MIN) / days.length : 0) : (weeklyMinutes * MIN) / 7;
  return { by: { tactics: total / 3, games: total / 3, study: total / 3 }, total, planned: false };
}

/** How much of a day's time can go beyond its thirds' planned shares and still count as split like the plan. */
export const EVEN_SLACK = 0.2;

/**
 * What a day's training went to (the year view's color): 'even' when it was split about like the plan
 * (no more than EVEN_SLACK of it beyond a third's planned share), else the third that took the most
 * beyond its share. Undefined: no training.
 */
export function dayKind(by: Record<Third, number>, targets: Record<Third, number>): Third | 'even' | undefined {
  const total = by.tactics + by.games + by.study;
  if (total <= 0) return undefined;
  const planned = targets.tactics + targets.games + targets.study;
  const over = THIRDS.map((t) => [t, by[t] - (planned > 0 ? targets[t] / planned : 1 / 3) * total] as const);
  const beyond = over.reduce((s, [, x]) => s + Math.max(0, x), 0);
  if (beyond <= EVEN_SLACK * total) return 'even';
  return over.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** How full a day's square is (the year view's size): its time against its plan, at most 1. */
export function dayFill(total: number, target: number): number {
  if (total <= 0) return 0;
  return Math.min(1, total / (target > 0 ? target : 60 * MIN));
}

/** The third furthest behind its share of the target (or of what's been done, with no target). */
export function behind(t: PlanTotals, targetMs: number): Third {
  const goal = Math.max(targetMs, t.total) / 3;
  return THIRDS.reduce((a, b) => (goal - t.by[b] > goal - t.by[a] ? b : a));
}

/** The third furthest behind its own target (targets by third, e.g. today's planned slots). */
export function behindTargets(t: PlanTotals, targets: Record<Third, number>): Third {
  return THIRDS.reduce((a, b) => (targets[b] - t.by[b] > targets[a] - t.by[a] ? b : a));
}

/** Openings took more than a third of the training (with enough of it to say): Studer's cap. */
export function tooMuchOpenings(t: PlanTotals): boolean {
  return t.total >= 60 * MIN && t.topics.openings > t.total / 3;
}

/** A period's bounds: today, this week, last week, or the last 30 days. */
export function periodBounds(period: 'today' | 'week' | 'last' | '30d', now = Date.now()): { from: number; to: number; days: number } {
  if (period === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    const from = d.getTime();
    d.setDate(d.getDate() + 1);
    return { from, to: d.getTime(), days: 1 };
  }
  const w = weekStart(now);
  if (period === 'week') return { from: w, to: w + 7 * DAY, days: 7 };
  if (period === 'last') return { from: w - 7 * DAY, to: w, days: 7 };
  return { from: now - 30 * DAY, to: now + 1, days: 30 };
}

export const minutes = (ms: number) => Math.round(ms / MIN);

/** "1 h 25 min", "40 min". */
export function fmtDuration(ms: number): string {
  const m = minutes(ms);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** A training day's time, in minutes: your weekly time over your training days (every day, unset). */
export const minutesADay = (weeklyMinutes: number, trainDays?: readonly number[]) => Math.round(weeklyMinutes / (trainDays?.length || 7));

/**
 * Where the week stands against the plan (Plan → Your plan): the time done and planned this week, and with some
 * left, about how much a training day it takes from today to the end of the week (missed days move onto the
 * rest; at most half again a day's time, so a missed week doesn't pile onto one day).
 */
export function weekCatchUp(doneMs: number, weeklyMinutes: number, today: number, trainDays?: readonly number[]): { doneMs: number; plannedMs: number; daysLeft: number; perDayMs: number } {
  const plannedMs = weeklyMinutes * MIN;
  const days = trainDays?.length ? trainDays : [0, 1, 2, 3, 4, 5, 6];
  const daysLeft = days.filter((d) => d >= today).length;
  const leftMs = Math.max(0, plannedMs - doneMs);
  const dayMs = plannedMs / days.length;
  const perDayMs = daysLeft ? Math.min(leftMs / daysLeft, dayMs * 1.5) : 0;
  return { doneMs, plannedMs, daysLeft, perDayMs };
}
