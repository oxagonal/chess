/**
 * The day's three parts as every exercise screen's top bar shows them (components/ExerciseFrame): each part
 * filled as far as it's come today, the done ones full, and the part this exercise counts toward lit. Worked
 * out from Today's steps (components/TodayCard useToday), so the bar and Home's Today always agree.
 */
import { fmtDuration, THIRD_LABEL, THIRDS } from './plan';
import type { Third } from './types';

/** What the bar needs of a step of Today (TodayStep has all of it). */
export interface StripStep {
  id: Third;
  title: string;
  items?: { done: number; total: number };
  time: { done: number; target: number };
  done: boolean;
  idle?: boolean;
}

export interface StripPart {
  id: Third;
  title: string;
  /** How full its bar is, 0 to 100. */
  fill: number;
  done: boolean;
  /** Nothing to do there yet (your games, with no games): left out of the count, drawn faint. */
  idle: boolean;
  /** The part this exercise counts toward: lit. */
  here: boolean;
  /** "4 of 10", or its time ("12 min of 20 min"). */
  progress: string;
}

export interface DayStrip {
  parts: StripPart[];
  /** Parts done, of those counted (idle ones aren't). */
  done: number;
  counted: number;
  /** "Today: 1 of 3 parts done. Tactics 4 of 10 (this one), Your games 0 of 13, Study done." */
  label: string;
  /** "1 of 3 done", for the bar where there's room. */
  short: string;
}

/** How full a part's bar is: its positions done, or its time against its share. */
export function partFill(s: Pick<StripStep, 'items' | 'time'>): number {
  if (s.items) return s.items.total ? Math.min(100, (100 * s.items.done) / s.items.total) : 0;
  return s.time.target ? Math.min(100, (100 * s.time.done) / s.time.target) : 0;
}

/** A part's progress in words: "4 of 10", or its time against its share. */
export function partProgress(s: Pick<StripStep, 'items' | 'time'>): string {
  return s.items ? `${s.items.done} of ${s.items.total}` : `${fmtDuration(s.time.done)} of ${fmtDuration(s.time.target)}`;
}

/**
 * The strip for an exercise of part `here`. A part Today has no row for (study with nothing to count and no
 * time planned) is drawn idle, so the bar always has the three thirds in the same places.
 */
export function dayStrip(steps: readonly StripStep[], here: Third): DayStrip {
  const parts: StripPart[] = THIRDS.map((id) => {
    const s = steps.find((x) => x.id === id);
    if (!s) return { id, title: THIRD_LABEL[id], fill: 0, done: false, idle: true, here: false, progress: '' };
    const idle = !!s.idle;
    return { id, title: s.title, fill: s.done ? 100 : idle ? 0 : partFill(s), done: s.done && !idle, idle, here: id === here && !idle, progress: idle ? '' : partProgress(s) };
  });
  const counted = parts.filter((p) => !p.idle);
  const done = counted.filter((p) => p.done).length;
  const said = counted.map((p) => `${p.title} ${p.done ? 'done' : p.progress}${p.here ? ' (this one)' : ''}`).join(', ');
  return {
    parts,
    done,
    counted: counted.length,
    label: `Today: ${done} of ${counted.length} part${counted.length === 1 ? '' : 's'} done${said ? `. ${said}` : ''}.`,
    short: done === counted.length && counted.length ? 'Day done' : `${done} of ${counted.length} done`,
  };
}
