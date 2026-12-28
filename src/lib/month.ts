/**
 * Your month (#/month, from the Plan tab once a month is over): what it came to, against the month before. Days, hours and
 * games reviewed, what changed, a move you finally got, one that still slips, and one thing for the month that's starting.
 * Facts, no praise. Pure; services/month reads what it needs.
 */
import type { Grade } from 'ts-fsrs';
import type { LessonPart } from './lessonPart';
import { strengthOf } from './map';
import { gradeAhead, newCard, type SrsSettings } from './srs';
import type { ReviewCard, ReviewLogEntry, StudyTopic } from './types';

const DAY = 86_400_000;

/** A calendar month, on your own clock. */
export interface Month {
  /** "2026-12". */
  id: string;
  from: number;
  to: number;
  days: number;
}

const monthAt = (year: number, month: number): Month => {
  const [a, b] = [new Date(year, month, 1), new Date(year, month + 1, 1)];
  return { id: `${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, '0')}`, from: a.getTime(), to: b.getTime(), days: new Date(year, month + 1, 0).getDate() };
};
/** The month `t` is in, or one `by` months from it. */
export const monthOf = (t: number, by = 0): Month => monthAt(new Date(t).getFullYear(), new Date(t).getMonth() + by);
/** "2026-12" as a month. */
export function monthFromId(id: string | null | undefined): Month | undefined {
  const m = id?.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  return m ? monthAt(Number(m[1]), Number(m[2]) - 1) : undefined;
}
export const monthName = (m: Month): string => new Date(m.from).toLocaleDateString(undefined, { month: 'long' });

/** The Plan tab offers last month's until you've looked, in the new month's first two weeks. */
const OFFER_DAYS = 14;
export const monthOffered = (now: number, seen: string | undefined): Month | undefined => {
  const last = monthOf(now, -1);
  return seen !== last.id && now < last.to + OFFER_DAYS * DAY ? last : undefined;
};

/* ------------------------------------------------------------------ moves */

/** A move asked on a day: the day's first answer is the one that says whether you knew it (not its very first ever). */
export interface Asked {
  at: number;
  right: boolean;
}

type Log = Pick<ReviewLogEntry, 'cardId' | 'rating' | 'state' | 'reviewedAt'>;
const dayOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Each move's days, oldest first. */
export function askedByDay(logs: readonly Log[]): Map<string, Asked[]> {
  const by = new Map<string, Asked[]>();
  for (const l of [...logs].sort((a, b) => a.reviewedAt - b.reviewedAt)) {
    if (l.state === 0) continue;
    const had = by.get(l.cardId);
    if (!had) by.set(l.cardId, [{ at: l.reviewedAt, right: l.rating > 1 }]);
    else if (dayOf(had[had.length - 1].at) !== dayOf(l.reviewedAt)) had.push({ at: l.reviewedAt, right: l.rating > 1 });
  }
  return by;
}

export interface GotIt {
  cardId: string;
  /** How often it was missed since the start of the month before, the last of them, and the right answers since. */
  missed: number;
  lastMiss: number;
  right: number;
}

/** Missed this often before, then right this many times, the last miss at least a week behind. */
const GOT = { missed: 3, right: 3, days: 7 };

/** The move you finally got: missed the most over the two months, and right every time since (up to today). */
export function gotIt(asked: ReadonlyMap<string, readonly Asked[]>, month: Month, before: Month): GotIt | undefined {
  let best: GotIt | undefined;
  for (const [cardId, all] of asked) {
    const days = all.filter((a) => a.at >= before.from);
    const last = days.map((a) => a.right).lastIndexOf(false);
    if (last < 0) continue;
    const since = days.slice(last + 1);
    const it = { cardId, missed: days.filter((a) => !a.right).length, lastMiss: days[last].at, right: since.length };
    // (Got in this month: right in it, and enough of a wait since the miss to say so.)
    if (it.missed < GOT.missed || it.right < GOT.right || !since.some((a) => a.at >= month.from && a.at < month.to) || month.to - it.lastMiss < GOT.days * DAY) continue;
    if (!best || it.missed > best.missed || (it.missed === best.missed && it.right > best.right)) best = it;
  }
  return best;
}

export interface StillSlips {
  cardId: string;
  missed: number;
  /** Of the last this many times. */
  of: number;
}

/** Of a move's last this many times; missed at least this often in them. */
const SLIPS = { of: 6, missed: 2 };

/** The one that still slips: missed the most of its last times up to the month's end, once more in the month and not right twice since. */
export function stillSlips(asked: ReadonlyMap<string, readonly Asked[]>, month: Month): StillSlips | undefined {
  let best: (StillSlips & { at: number }) | undefined;
  for (const [cardId, all] of asked) {
    const last = all.filter((a) => a.at < month.to).slice(-SLIPS.of);
    const missed = last.filter((a) => !a.right).length;
    const miss = last.filter((a) => !a.right).pop();
    if (!miss || missed < SLIPS.missed || miss.at < month.from || !last.slice(-2).includes(miss)) continue;
    if (!best || missed > best.missed || (missed === best.missed && (last.length < best.of || (last.length === best.of && miss.at > best.at)))) best = { cardId, missed, of: last.length, at: miss.at };
  }
  return best && { cardId: best.cardId, missed: best.missed, of: best.of };
}

/** Whether a move was known well (the lines map's Growing or Solid) at each of these times, its answers played through the scheduler. */
export function knownAt(card: ReviewCard, logs: readonly Pick<ReviewLogEntry, 'rating' | 'reviewedAt'>[], ends: readonly number[], srs: SrsSettings | undefined): boolean[] {
  const well = (c: ReviewCard) => ['growing', 'solid'].includes(strengthOf(c));
  // (Marked as known, never asked: as it is now, from the day it was added.)
  if (!logs.length) return ends.map((end) => card.createdAt < end && well(card));
  let c = newCard({ id: card.id, color: card.color, fromKey: card.fromKey, san: card.san }, card.createdAt);
  let i = 0;
  return ends.map((end) => {
    for (; i < logs.length && logs[i].reviewedAt < end; i++) c = gradeAhead(c, logs[i].rating as Grade, srs, logs[i].reviewedAt);
    return i > 0 && well(c);
  });
}

/* ------------------------------------------------------------------ what changed, and what's next */

/** A month's numbers, each left out when there's too little to say it. */
export interface MonthNumbers {
  /** Opening moves known well at its end. */
  known?: number;
  /** New puzzles, and those solved the first time. */
  puzzles: number;
  solved: number;
  /** Games with a computer review, and the pieces hung in them. */
  games: number;
  hung: number;
}

export interface Change {
  label: string;
  before?: string;
  after: string;
}

/** Fewer than these, and a share says nothing. */
const PUZZLES_MIN = 20;
const GAMES_MIN = 10;

/** What changed since the month before: a row only with this month's number, the one before it when that had enough. */
export function changes(now: MonthNumbers, before: MonthNumbers): Change[] {
  const row = (label: string, of: (n: MonthNumbers) => string | undefined): Change[] => {
    const after = of(now);
    return after === undefined ? [] : [{ label, before: of(before), after }];
  };
  const per10 = (n: MonthNumbers) => (10 * n.hung) / n.games;
  return [
    ...(now.known ? row('Opening moves you know well', (n) => (n.known === undefined ? undefined : String(n.known))) : []),
    ...row('New puzzles solved first time', (n) => (n.puzzles < PUZZLES_MIN ? undefined : `${Math.round((100 * n.solved) / n.puzzles)}%`)),
    ...row('Pieces hung, per 10 games', (n) => (n.games < GAMES_MIN ? undefined : per10(n) < 9.95 ? per10(n).toFixed(1).replace(/\.0$/, '') : String(Math.round(per10(n))))),
  ];
}

/** The points your games' mistakes cost, by the part of your training they belong to. */
export type PartPoints = Partial<Record<LessonPart, number>>;

export interface NextUp {
  /** What cost the most of all, and the study topic that cost the most (the same one, or what's behind tactics). */
  top: LessonPart;
  topic?: StudyTopic;
  points: PartPoints;
  total: number;
}

/** Less than this in a month, and it's one game's story. */
const POINTS_MIN = 0.3;

/** One thing for the month that's starting: the study topic that cost the most points (tactics is a third of its own). */
export function nextUp(points: PartPoints): NextUp | undefined {
  const parts = (Object.entries(points) as [LessonPart, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = parts.reduce((a, [, v]) => a + v, 0);
  if (!parts.length || total < POINTS_MIN) return undefined;
  const topic = parts.find(([p]) => p !== 'tactics')?.[0] as StudyTopic | undefined;
  return { top: parts[0][0], ...(topic ? { topic } : {}), points, total };
}
