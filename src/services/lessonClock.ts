/**
 * Time spent on a video lesson (pages/Watch). Watching alone isn't study: the time waits until you've answered a position
 * in the lesson, and then counts, with the video that led up to it, under that position's part of your training
 * (lib/lessonPart). What's watched after the last answer keeps waiting, for the next one. One row per part and visit.
 */
import { db } from '../db/db';
import { partThird, type LessonPart } from '../lib/lessonPart';
import type { Activity } from '../lib/types';
import { ActivityClock, MIN_MS } from './activity';

export class LessonClock extends ActivityClock {
  /** Since the last answer: not counted (yet). */
  private waiting = 0;
  /** The answered position you're still at: its time counts as it goes. */
  private at?: string;
  private readonly spent = new Map<string, { part: LessonPart; ms: number }>();
  private readonly wrote = new Set<LessonPart>();

  constructor() {
    super();
  }

  protected override ticked(ms: number) {
    const here = this.at === undefined ? undefined : this.spent.get(this.at);
    if (here) here.ms += ms;
    else this.waiting += ms;
  }

  /** You've answered this position: the time that waited is its, and so is what follows until you're back at the video. */
  answered(stop: string, part: LessonPart) {
    this.tick();
    this.goOver(stop, part);
    this.spent.get(stop)!.ms += this.waiting;
    this.waiting = 0;
  }

  /** Going over a position answered before (its tries, the four questions). */
  goOver(stop: string, part: LessonPart) {
    this.tick();
    this.spent.set(stop, { part, ms: this.spent.get(stop)?.ms ?? 0 });
    this.at = stop;
  }

  /** Back at the video, or at a position not answered yet. */
  watching() {
    this.tick();
    this.at = undefined;
  }

  /** Its tag was changed: what this visit counted for it moves along. */
  retag(stop: string, part: LessonPart) {
    const s = this.spent.get(stop);
    if (!s || s.part === part) return;
    s.part = part;
    this.saved = -1;
    void this.save();
  }

  protected override async write() {
    const by = new Map<LessonPart, number>();
    for (const s of this.spent.values()) by.set(s.part, (by.get(s.part) ?? 0) + s.ms);
    const id = (p: LessonPart) => `${this.id}:${p}`;
    const rows: Activity[] = [...by].filter(([, ms]) => ms >= MIN_MS).map(([p, ms]) => ({ id: id(p), ...partThird(p), what: 'lesson', start: this.start, ms }));
    const gone = [...this.wrote].filter((p) => !rows.some((r) => r.id === id(p)));
    for (const p of gone) this.wrote.delete(p);
    for (const [p] of by) if (rows.some((r) => r.id === id(p))) this.wrote.add(p);
    if (gone.length) await db.activity.bulkDelete(gone.map(id));
    if (rows.length) await db.activity.bulkPut(rows);
  }
}
