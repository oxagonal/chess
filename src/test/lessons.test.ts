// Lessons: where a video stops, what you've changed about it, and a try as it's kept. Made-up lessons only.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { videoProgram } from '../dev/videos';
import { made } from '../dev/lessons';
import { tryMoments } from '../lib/endgameTries';
import { withTablebase } from '../lib/lessonAnswer';
import { AGAIN_A_DAY, boardAt, keptSteps, leadIn, lessonsFor, nextEpisode, otherSetUps, ranInto, skipTo, stopHere, stopId, stopsOf, stopStates, suggestedStops, toTryAgain, tryDrill, turned, watchedThrough, youtubeId, type Lesson, type LessonStep, type LessonWork } from '../lib/lessons';
import { addVideo, addedNow, dropVideo, lessonFrom, lessonTry, moreNow, openLesson, readLessons, saveWork, seriesNow } from '../services/lessons';
import type { TbAnswer } from '../lib/endgame';

const program = vi.hoisted(() => ({ connected: true, answer: undefined as undefined | ((path: string) => Promise<Response>), kept: new Map<string, unknown>() }));
vi.mock('../services/videoList', async (orig) => ({
  ...(await orig<typeof import('../services/videoList')>()),
  programConnected: async () => program.connected,
  lessonKept: async (id: string) => program.kept.get(id),
  ask: (path: string) => program.answer!(path),
}));

const from = (id: string) => videoProgram(new URL(`http://x/v1/lesson/${id}`)).then((r) => r.json());
const lesson = async (id: string): Promise<Lesson> => lessonFrom(await from(id))!;

/** Kings and a pawn, set up; then played from. */
const A = '4k3/8/4K3/4P3/8/8/8/8 w - -';
const A1 = '4k3/8/3K4/4P3/8/8/8/8 b - -';
const B = '8/8/8/3k4/8/3K4/3P4/8 ? - -';
const C = '7K/8/k1P5/7p/8/8/8/8 w - -';
const steps: LessonStep[] = [
  [10, A, 'position'],
  [60, A1, '1.Kd6'],
  [100, '', ''],
  [120, B, 'position'],
  [200, C, 'position'],
  [207, '', ''],
];
const of = (cues: number[] | null, more: Partial<Lesson> = {}) => ({ steps, cues, seconds: 400, ...more });
const at = (l: Parameters<typeof suggestedStops>[0], wide?: boolean) => suggestedStops(l, wide).map((s) => [s.sec, s.key.split(' ')[0], s.sure, s.from]);

describe('where a video stops', () => {
  it('stops where they ask, and whose move it is is only sure when the video says', () => {
    expect(at(of([24, 140]))).toEqual([
      [24, A.split(' ')[0], true, 'said'],
      [140, B.split(' ')[0], false, 'said'],
    ]);
  });
  it('stops at what’s set up and left standing when their words weren’t read, or they never ask', () => {
    const set = [
      [20, A.split(' ')[0], true, 'setup'],
      [130, B.split(' ')[0], false, 'setup'],
    ];
    expect(at(of(null))).toEqual(set);
    expect(at(of([]))).toEqual(set);
  });
  it('asked twice about one position: once, at the later one; asked just before a new one comes up: the new one', () => {
    expect(at(of([24, 40]))).toEqual([[40, A.split(' ')[0], true, 'said']]);
    // (The first is asked; "now try this one" comes as the board changes to the next.)
    expect(at(of([140, 196])).map((s) => s[0])).toEqual([140, 202]);
  });
  it('asked with the board just gone: the one that was there', () => {
    expect(at(of([105]))).toEqual([[105, A1.split(' ')[0], true, 'said']]);
  });
  it('offers the others that are set up, and stops there too once asked to', () => {
    const l = of([24]);
    expect(otherSetUps(l, undefined)).toBe(1);
    expect(stopsOf(l, { id: 'v', wide: true }).map((s) => s.from)).toEqual(['said', 'setup']);
    expect(otherSetUps(l, { id: 'v', wide: true })).toBe(0);
  });
  it('never stops where there’s nothing to play', () => {
    const mate = '7k/6Q1/6K1/8/8/8/8/8 b - -';
    expect(suggestedStops({ steps: [[5, mate, 'position']], cues: [10], seconds: 60 })).toEqual([]);
  });
});

describe('your changes to them', () => {
  const l = of([24, 140]);
  const [a, b] = suggestedStops(l);
  it('taken out, moved, turned to the other side, added: kept when the video is read again', () => {
    const w: LessonWork = { id: 'v', removed: [a.id], moved: { [b.id]: 150 }, sides: { [b.id]: 'b' }, added: [{ id: stopId(C), sec: 203, key: C }] };
    const now = stopsOf(l, w);
    expect(now.map((s) => [s.id, s.sec, s.key.split(' ')[1], s.sure, s.from])).toEqual([
      [b.id, 150, 'b', true, 'said'],
      [stopId(C), 203, 'w', true, 'yours'],
    ]);
    // Read again, the times a little off: the same positions, so the same changes.
    const again = { ...l, steps: steps.map(([s, k, x]): LessonStep => [s + 0.4, k, x]), cues: [24.5, 140.3] };
    expect(stopsOf(again, w).map((s) => [s.id, s.sec])).toEqual(now.map((s) => [s.id, s.sec]));
  });
  it('"Solve this position" is the stop that’s there, or a new one', () => {
    const stops = stopsOf(l, undefined);
    expect(stopHere(l, stops, 30)).toBe(stops[0]);
    expect(stopHere(l, stops, 70)).toMatchObject({ sec: 70, key: A1, from: 'yours', sure: true });
    expect(stopHere(l, stops, 5)).toBeUndefined();
  });
  it('turns to the other side only where that’s a position too', () => {
    expect(turned(A)).toBe('4k3/8/4K3/4P3/8/8/8/8 b - -');
    // Black's king attacked: only Black can be to move.
    expect(turned('4k3/8/4K3/8/8/8/8/4R3 b - -')).toBeTruthy();
    expect(turned('4k3/8/8/8/8/8/4R3/4K3 b - -')).toBeUndefined();
  });
  it('runs into a stop as it plays, not when you jump past it', () => {
    expect(ranInto([a, b], 23.8, 24.1)).toBe(a);
    expect(ranInto([a, b], 24.1, 24.4)).toBeUndefined();
    expect(ranInto([a, b], 10, 139)).toBeUndefined();
    expect(ranInto([a, b], 141, 139)).toBeUndefined();
  });
  it('skips on to the next position you haven’t tried, a little before it', () => {
    const none = () => false;
    expect(skipTo([a, b], 0, none)).toEqual({ stop: a, from: a.sec - 12 });
    // (Nearly there: it plays on from here.)
    expect(skipTo([a, b], a.sec - 3, none)).toEqual({ stop: a, from: a.sec - 3 });
    expect(skipTo([a, b], 0, (s) => s === a)?.stop).toBe(b);
    expect(skipTo([a, b], b.sec, none)).toBeUndefined();
    expect(leadIn({ ...a, sec: 5 })).toBe(0);
  });
});

describe('a video as it’s read', () => {
  it('leaves out what only passes by, but not a position that’s played from', () => {
    const s: LessonStep[] = [[1, A, 'position'], [1.5, A1, '1.Kd6'], [1.8, '4k3/8/3KP3/8/8/8/8/8 b - -', 'e6'], [2, '3k4/8/3KP3/8/8/8/8/8 w - -', 'Kd8']];
    expect(keptSteps(s).map((x) => x[0])).toEqual([1, 1.5, 2]);
  });
  it('knows the board at a second', () => {
    expect(boardAt(steps, 9)).toBe('');
    expect(boardAt(steps, 61)).toBe(A1);
    expect(boardAt(steps, 110)).toBe('');
  });
  it('isn’t taken from something that isn’t one', () => {
    expect(lessonFrom(undefined)).toBeUndefined();
    expect(lessonFrom({ id: 'x' })).toBeUndefined();
    expect(lessonFrom({ id: 'x', steps: [['a'], [1, A, 'position'], [2, 3]], cues: [5, 'words'] })).toMatchObject({ id: 'x', title: '', seconds: null, steps: [[1, A, 'position']], cues: [5] });
  });
  it('the made-up ones play and stop (the dev server’s)', async () => {
    const read = made.flatMap((s) => s.videos).filter((v) => v.state === 'read');
    const got = await Promise.all(read.map((v) => lesson(v.id)));
    expect(got.map((l) => suggestedStops(l).length)).toEqual([3, 3, 2]);
    expect(got.map((l) => l.cues === null)).toEqual([false, false, true]);
  });
});

describe('YouTube’s addresses', () => {
  it('takes any of its shapes, and nothing else', () => {
    for (const t of ['https://www.youtube.com/watch?v=abcdefghijk&t=30s', 'youtu.be/abcdefghijk?si=x', 'https://m.youtube.com/live/abcdefghijk', 'https://www.youtube-nocookie.com/embed/abcdefghijk', ' abcdefghijk '])
      expect(youtubeId(t)).toBe('abcdefghijk');
    for (const t of ['', 'https://example.com/watch?v=abcdefghijk', 'https://www.youtube.com/playlist?list=PLabc', 'hello there']) expect(youtubeId(t)).toBeUndefined();
  });
});

describe('the episode to go on with', () => {
  const eps = ['a', 'b', 'c'].map((id) => ({ id }));
  const work = (o: Record<string, number>) => new Map(Object.entries(o).map(([id, watchedAt]) => [id, { id, watchedAt }]));
  it('the last one you were in, the one after it once it’s finished, or the first', () => {
    expect(nextEpisode(eps, new Map(), () => false)?.id).toBe('a');
    expect(nextEpisode(eps, work({ a: 1, b: 2 }), () => false)?.id).toBe('b');
    expect(nextEpisode(eps, work({ a: 1, b: 2 }), (id) => id === 'b')?.id).toBe('c');
    expect(nextEpisode(eps, work({ c: 1 }), (id) => id === 'c')?.id).toBe('a');
    expect(nextEpisode(eps, work({ c: 1 }), () => true)).toBeUndefined();
  });
  it('watched through is watched to its last seconds', () => {
    expect(watchedThrough(600, { id: 'a', at: 585 })).toBe(true);
    expect(watchedThrough(600, { id: 'a', at: 500 })).toBe(false);
    expect(watchedThrough(null, { id: 'a', at: 500 })).toBe(false);
  });
});

describe('Stockfish’s lines, put right by the tablebase', () => {
  const m = (uci: string, category: string) => ({ uci, san: uci, category, dtz: 1, dtm: null, zeroing: false, checkmate: false, stalemate: false, insufficient_material: false });
  const tb = { category: 'win', dtz: 1, dtm: null, checkmate: false, stalemate: false, insufficient_material: false, moves: [m('e6d6', 'loss'), m('e6f6', 'loss'), m('e6d5', 'draw')] } as unknown as TbAnswer;
  it('a draw it liked is a draw, and a win it left out is there', () => {
    const got = withTablebase([{ eval: { cp: 700 }, moves: ['e6d5', 'e8e7'] }, { eval: { cp: 300 }, moves: ['e6d6', 'e8d8'] }], tb, 'white', 3);
    expect(got.map((l) => [l.moves[0], l.eval.cp])).toEqual([
      ['e6d6', 900],
      ['e6f6', 900],
      ['e6d5', 0],
    ]);
    // From White's side, for Black too.
    expect(withTablebase([{ eval: { cp: -300 }, moves: ['e6d6'] }], tb, 'black', 1)[0].eval.cp).toBe(-900);
  });
});

describe('a try, kept', () => {
  const stop = { id: stopId(A), key: A };
  const tree = (...paths: [string, string[]][]) => paths.map(([p, tags]) => [`root ${p}`, tags]) as never;
  it('a miss: your answer up to the move that went wrong, its verdict, and every line you wrote', () => {
    const t = lessonTry({
      drillId: tryDrill('v', stop),
      title: 'Made up · 0:24',
      key: A,
      goal: 'win',
      at: 5,
      snap: { tree: tree(['e6d6', ['mine']], ['e6d6 e8d8', ['mine']], ['e6d6 e8d8 e5e6', ['mine']], ['e6d6 e8f7', ['mine']], ['e6d6 e8f7 d6d5', ['mine']], ['e6f6', ['solution']]), cursor: 'root', phase: 'done', won: false, wrong: 'root e6d6 e8f7 d6d5' },
      mark: { judgement: 'mistake', loss: 50, best: 'd6d7', had: 'win', left: 'draw' },
    });
    expect(t).toMatchObject({ drillId: `v:v:${stop.id}:w`, you: 'white', goal: 'win', result: 'slipped', moves: ['e6d6', 'e8f7', 'd6d5'], analysis: ['e6d6 e8d8 e5e6', 'e6d6 e8f7 d6d5'], fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1' });
    expect(tryMoments(t).map((x) => [x.at, x.uci])).toEqual([[2, 'd6d5']]);
  });
  it('solved, or given up with nothing written', () => {
    const o = { drillId: 'd', title: '', key: A, goal: 'win' as const, at: 5 };
    expect(lessonTry({ ...o, snap: { tree: tree(['e6d6', ['mine', 'solution']]), cursor: 'root', phase: 'done', won: true } })).toMatchObject({ result: 'done', moves: ['e6d6'], marks: {} });
    const gave = lessonTry({ ...o, snap: { tree: tree(['e6d6', ['solution']]), cursor: 'root', phase: 'done', won: false } });
    expect(gave).toMatchObject({ result: 'given up', moves: [], marks: {} });
    expect(gave.analysis).toBeUndefined();
  });
  it('a position’s state is its latest try’s, per side to move', () => {
    const s = { ...stop, sec: 1, sure: true, from: 'said' as const };
    const t = (at: number, result: 'done' | 'slipped', drillId = tryDrill('v', s)) => ({ at, result, drillId });
    expect(stopStates('v', [s], [t(1, 'done'), t(2, 'slipped')]).get(s.id)).toEqual({ state: 'missed', tries: 2 });
    expect(stopStates('v', [s], [t(1, 'done', `v:v:${s.id}:b`)]).get(s.id)).toEqual({ state: undefined, tries: 0 });
  });
});

describe('from the program on your computer', () => {
  beforeEach(async () => {
    await Promise.all([db.lessons.clear(), db.lessonWork.clear(), db.kv.clear()]);
    program.connected = true;
    program.answer = (path) => videoProgram(new URL(`http://x${path}`));
  });
  it('takes the series and what’s been read, once', async () => {
    expect(await readLessons()).toEqual({ from: 'program', fresh: 3 });
    expect((await seriesNow())[0].videos.map((v) => v.state)).toEqual(['read', 'read', 'read', 'later', 'new']);
    expect(await readLessons()).toEqual({ from: 'program', fresh: 0 });
    // Read again on the computer: the newer one replaces it, what you did with it stays.
    await saveWork('lesson00001', () => ({ at: 77 }));
    await db.lessons.update('lesson00001', { read: 5 });
    expect((await readLessons()).fresh).toBe(1);
    expect((await db.lessonWork.get('lesson00001'))?.at).toBe(77);
  });
  it('an older program, none connected, and one that started over leave what’s here', async () => {
    await readLessons();
    program.answer = async () => new Response('', { status: 404 });
    expect((await readLessons()).from).toBe('old');
    program.answer = async () => Response.json({ series: [] });
    expect((await readLessons()).from).toBe('program');
    program.connected = false;
    expect((await readLessons()).from).toBe('off');
    expect((await seriesNow())[0].videos).toHaveLength(5);
  });
  it('the other lessons: their names only, until one is opened', async () => {
    await readLessons();
    const more = await moreNow();
    expect(more.length).toBeGreaterThan(20);
    expect(more[0]).toMatchObject({ id: 'lesson00101', channel: 'Example Chess Coach', cues: 3 });
    expect(await db.lessons.get('lesson00101')).toBeUndefined();
    expect(await openLesson('lesson00101')).toBe(true);
    expect(stopsOf(await db.lessons.get('lesson00101'), undefined)).toHaveLength(3);
    expect(await openLesson('nothing')).toBe(false);
    // Opened once, it's kept up to date like the others.
    await db.lessons.update('lesson00101', { read: 5 });
    expect((await readLessons()).fresh).toBe(1);
    // On another device they come from the account, where the computer put them.
    program.connected = false;
    expect(await openLesson('lesson00201')).toBe(false);
    program.kept.set('lesson00201', await from('lesson00201'));
    expect(await openLesson('lesson00201')).toBe(true);
    expect((await db.lessons.get('lesson00201'))?.title).toBeTruthy();
    // And on the computer too, when the program is closed.
    program.connected = true;
    const answers = program.answer;
    program.answer = () => Promise.reject(new Error('closed'));
    program.kept.set('lesson00202', await from('lesson00202'));
    expect(await openLesson('lesson00202')).toBe(true);
    program.answer = answers;
    // An older program doesn't send them: they stay.
    program.answer = async () => Response.json({ series: [] });
    await readLessons();
    expect(await moreNow()).toHaveLength(more.length);
    expect(lessonsFor(more, 'coach  SPEEDRUN').map((m) => m.id)).toEqual(['lesson00101']);
  });
  it('one video it can’t give doesn’t keep the others away', async () => {
    program.answer = (path) => (path.endsWith('00002') ? Promise.reject(new Error('busy')) : videoProgram(new URL(`http://x${path}`)));
    expect((await readLessons()).fresh).toBe(2);
    expect(await db.lessons.count()).toBe(2);
  });
  it('a video of your own: added once, named once YouTube says, taken off with its notes', async () => {
    await addVideo('abcdefghijk');
    await addVideo('abcdefghijk', { title: 'Made up', seconds: 300 });
    await addVideo('abcdefghijk');
    expect(await addedNow()).toEqual([{ id: 'abcdefghijk', title: 'Made up', seconds: 300, state: 'new' }]);
    await saveWork('abcdefghijk', () => ({ notes: 'x' }));
    await dropVideo('abcdefghijk');
    expect([await addedNow(), await db.lessonWork.count()]).toEqual([[], 0]);
  });
  it('two devices that each add a video keep both', async () => {
    const rowsOf = async () => new Map((await db.kv.where('key').startsWith('lessonAdded').toArray()).map((r) => [r.key, r]));
    // (One from the time the list was a single row, which both devices have.)
    await db.kv.put({ key: 'lessonsAdded', value: [{ id: 'oldoldoldol', title: 'Old', seconds: 60, state: 'new' }] });
    await addVideo('phonephonep');
    const phone = await rowsOf();
    await dropVideo('phonephonep');
    await addVideo('deskdeskdes');
    // The phone's row comes in beside this one's: neither replaces the other.
    await db.kv.bulkPut([...phone.values()]);
    expect((await addedNow()).map((e) => e.id).sort()).toEqual(['deskdeskdes', 'oldoldoldol', 'phonephonep']);
    await dropVideo('oldoldoldol');
    expect((await addedNow()).map((e) => e.id).sort()).toEqual(['deskdeskdes', 'phonephonep']);
  });
  it('where the video’s at while it plays is kept without syncing', async () => {
    await saveWork('v', () => ({ at: 10 }));
    const stamped = (await db.lessonWork.get('v'))?.modifiedAt;
    await new Promise((r) => setTimeout(r, 5));
    await saveWork('v', () => ({ at: 40 }), true);
    expect(await db.lessonWork.get('v')).toMatchObject({ at: 40, modifiedAt: stamped });
  });
});

describe('missed before, to try again', () => {
  const now = new Date(2026, 5, 20, 15).getTime();
  const t = (drillId: string, daysAgo: number, ok = false) => ({ drillId, at: now - daysAgo * 86_400_000, result: ok ? ('done' as const) : ('slipped' as const) });
  const again = (tries: ReturnType<typeof t>[], on = (_: string) => true) => toTryAgain(tries, now, on);
  it('comes back the day after a miss, and once more a week after it’s solved', () => {
    expect(again([t('a', 0)])).toEqual([]);
    expect(again([t('a', 1)])).toEqual(['a']);
    expect(again([t('a', 9), t('a', 3, true)])).toEqual([]);
    expect(again([t('a', 9), t('a', 7, true)])).toEqual(['a']);
    expect(again([t('a', 30), t('a', 20, true), t('a', 10, true)])).toEqual([]);
    expect(again([t('a', 30, true)])).toEqual([]);
    expect(again([t('a', 3)], () => false)).toEqual([]);
  });
  it('a few a day, the longest waiting first', () => {
    const many = Array.from({ length: 9 }, (_, i) => t(`d${i}`, i + 1));
    expect(again(many)).toEqual(['d8', 'd7', 'd6', 'd5', 'd4']);
    expect(again([...many, t('d8', 0, true), t('d7', 0)])).toEqual(['d6', 'd5', 'd4']);
    expect(AGAIN_A_DAY).toBe(5);
  });
});
