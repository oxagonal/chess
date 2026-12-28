// A lesson's time: nothing until a position is answered, then under that position's part.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { LessonClock } from '../services/lessonClock';

let hidden = false;
const listeners = () => ({ addEventListener: () => undefined, removeEventListener: () => undefined });
beforeEach(async () => {
  hidden = false;
  vi.stubGlobal('window', listeners());
  vi.stubGlobal('document', { ...listeners(), get visibilityState() { return hidden ? 'hidden' : 'visible'; } });
  await db.activity.clear();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Watching or solving for this long (a playing video keeps it going). */
const pass = (c: LessonClock, seconds: number) => {
  for (let i = 0; i < seconds; i++) {
    c.busy();
    vi.advanceTimersByTime(1000);
  }
};
const rows = async () => (await db.activity.toArray()).map((a) => [a.third, a.topic, a.what, Math.round(a.ms / 1000)]).sort();
const settle = async () => {
  vi.useRealTimers();
  await new Promise((r) => setTimeout(r, 30));
};

describe('a lesson’s clock', () => {
  it('watching alone is nothing, however long', async () => {
    const c = new LessonClock();
    c.begin();
    pass(c, 600);
    c.end();
    await settle();
    expect(await rows()).toEqual([]);
  });
  it('an answer brings in the video before it; what’s watched after waits for the next one', async () => {
    const c = new LessonClock();
    c.begin();
    pass(c, 100);
    c.answered('a', 'endgames');
    pass(c, 20); // the four questions
    c.watching();
    pass(c, 60);
    c.answered('b', 'tactics');
    c.watching();
    pass(c, 300);
    c.end();
    await settle();
    expect(await rows()).toEqual([
      ['study', 'endgames', 'lesson', 120],
      ['tactics', undefined, 'lesson', 60],
    ]);
  });
  it('going over earlier tries counts by itself, without the video before it', async () => {
    const c = new LessonClock();
    c.begin();
    pass(c, 100);
    c.goOver('a', 'positional');
    pass(c, 30);
    c.end();
    await settle();
    expect(await rows()).toEqual([['study', 'positional', 'lesson', 30]]);
  });
  it('a changed tag takes this visit’s time along, and the old part’s row goes', async () => {
    const c = new LessonClock();
    c.begin();
    pass(c, 130);
    c.answered('a', 'positional');
    pass(c, 1);
    (c as unknown as { save(): Promise<void> }).save();
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 30));
    expect(await rows()).toEqual([['study', 'positional', 'lesson', 131]]);
    c.retag('a', 'tactics');
    await new Promise((r) => setTimeout(r, 30));
    expect(await rows()).toEqual([['tactics', undefined, 'lesson', 131]]);
    c.end();
  });
});
