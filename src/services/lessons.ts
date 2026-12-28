/**
 * Lessons (lib/lessons): the videos to solve along with, read from the program on your computer once it's
 * connected; what you've done with each; and a position's solution, worked out ahead while the video plays (Stockfish,
 * with the tablebase's word on the result where there are 7 pieces or fewer).
 */
import { db } from '../db/db';
import { markQuiet } from '../db/changes';
import { keyOf, playUci, posFromFen } from '../lib/chess';
import { afterMove, outcomeOf, TB_PIECES, type Outcome, type TbAnswer } from '../lib/endgame';
import { tryId, type EndgameTry, type TryMark } from '../lib/endgameTries';
import { becameText, withTablebase } from '../lib/lessonAnswer';
import { fenOf, keptSteps, turnOf, type Episode, type Lesson, type LessonStep, type LessonWork, type MoreLesson, type Series } from '../lib/lessons';
import { sortPosition, type LessonPart } from '../lib/lessonPart';
import { judge, winFor } from '../lib/review';
import { solutionTree, type Ask, type SolutionTree } from '../lib/solutionTree';
import type { SolverSnapshot } from '../components/PuzzleSolver';
import { analyseInBackground } from './engine';
import { probe } from './tablebase';
import { judgeAgainstBest, type MoveJudged } from './tactics';
import { ask as askProgram, lessonKept, NoAnswer, programConnected } from './videoList';

/* ------------------------------------------------------------- the videos */

/** The lists to solve along with, as the program last had them (synced, so a phone knows the series too). */
const SERIES_KEY = 'lessonSeries';
/** The other videos on your list whose speaker asks you to solve something (names only: a video's positions come when it's opened). */
const MORE_KEY = 'lessonsMore';
/** Videos you added yourself, by their address: a row each, so two devices that each add one keep both. (Before, one row with the list.) */
const ADDED = 'lessonAdded:';
const ADDED_KEY = 'lessonsAdded';
type AddedRow = Episode & { addedAt?: number };

export const seriesNow = async (): Promise<Series[]> => ((await db.kv.get(SERIES_KEY))?.value as Series[] | undefined) ?? [];
export const moreNow = async (): Promise<MoreLesson[]> => ((await db.kv.get(MORE_KEY))?.value as MoreLesson[] | undefined) ?? [];
const listAdded = async (): Promise<Episode[]> => ((await db.kv.get(ADDED_KEY))?.value as Episode[] | undefined) ?? [];
/** In the order you added them. */
export async function addedNow(): Promise<Episode[]> {
  const [list, rows] = await Promise.all([listAdded(), db.kv.where('key').startsWith(ADDED).toArray()]);
  const own = rows.map((r) => r.value as AddedRow).sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0));
  const ids = new Set(own.map((e) => e.id));
  return [...list.filter((e) => !ids.has(e.id)), ...own.map(({ addedAt: _, ...e }) => e)];
}

export async function addVideo(id: string, patch: Partial<Episode> = {}) {
  await db.transaction('rw', db.kv, async () => {
    const own = (await db.kv.get(ADDED + id))?.value as AddedRow | undefined;
    const had = own ?? (await listAdded()).find((e) => e.id === id);
    const next: AddedRow = { ...(had ?? { id, title: '', seconds: null, state: 'new', addedAt: Date.now() }), ...patch };
    if (had && JSON.stringify(had) === JSON.stringify(next)) return;
    await db.kv.put({ key: ADDED + id, value: next });
  });
}
/** Off your list: the video, and what was noted for it (tries stay with the endgames' own). */
export async function dropVideo(id: string) {
  await db.transaction('rw', db.kv, db.lessonWork, async () => {
    await db.kv.delete(ADDED + id);
    const list = await listAdded();
    if (list.some((e) => e.id === id)) await db.kv.put({ key: ADDED_KEY, value: list.filter((e) => e.id !== id) });
    await db.lessonWork.delete(id);
  });
}

const STATES: readonly Episode['state'][] = ['new', 'later', 'waits', 'read', 'none', 'skip'];
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export interface LessonsRead {
  /** 'off': this browser isn't connected to a program; 'old': the program there doesn't know about lessons yet. */
  from: 'off' | 'old' | 'program';
  /** Videos read since the last look. */
  fresh: number;
}

let reading: Promise<LessonsRead> | undefined;
/** What the program has and this device doesn't: the series as they are now, and each video read since. Throws when it doesn't answer. */
export function readLessons(): Promise<LessonsRead> {
  reading ??= read().finally(() => (reading = undefined));
  return reading;
}

async function read(): Promise<LessonsRead> {
  if (!(await programConnected())) return { from: 'off', fresh: 0 };
  const res = await askProgram('/v1/series');
  if (!res.ok) return { from: 'old', fresh: 0 };
  const answer = (await res.json().catch(() => undefined)) as { series?: { id: unknown; name: unknown; videos?: Record<string, unknown>[] }[]; more?: Record<string, unknown>[] } | undefined;
  const got = answer?.series;
  if (!Array.isArray(got)) throw new NoAnswer('Something on this computer answered, but not with a list of videos.');
  const newest = new Map<string, number>();
  const series: Series[] = got.map((s) => ({
    id: str(s.id),
    name: str(s.name),
    videos: (s.videos ?? []).map((v): Episode => {
      if (v.state === 'read' && num(v.read)) newest.set(str(v.id), num(v.read)!);
      return { id: str(v.id), title: str(v.title), seconds: num(v.seconds), state: STATES.includes(v.state as Episode['state']) ? (v.state as Episode['state']) : 'new' };
    }),
  }));
  // (An empty answer is a program that started over: what's known here stays.)
  if (series.some((s) => s.videos.length) && JSON.stringify(series) !== JSON.stringify(await seriesNow())) await db.kv.put({ key: SERIES_KEY, value: series });
  if (Array.isArray(answer?.more) && answer.more.length) {
    const more = answer.more.map((v): MoreLesson => ({ id: str(v.id), title: str(v.title), channel: str(v.channel), seconds: num(v.seconds), read: num(v.read) ?? 0, cues: num(v.cues) ?? 0 }));
    if (JSON.stringify(more) !== JSON.stringify(await moreNow())) await db.kv.put({ key: MORE_KEY, value: more });
    // (Only those opened before are kept up to date here: all of them would be a sync too big for a phone.)
    const opened = new Set(await db.lessons.toCollection().primaryKeys());
    for (const m of more) if (opened.has(m.id)) newest.set(m.id, m.read);
  }
  let fresh = 0;
  let problem: unknown;
  for (const [id, when] of newest) {
    if (((await db.lessons.get(id))?.read ?? 0) >= when) continue;
    try {
      if (await keep(await lessonFromProgram(id))) fresh++;
    } catch (e) {
      // (One it can't give now doesn't keep the others away.)
      problem ??= e;
    }
  }
  if (problem && !fresh) throw problem;
  return { from: 'program', fresh };
}

/** One video's positions from the program; undefined when it doesn't have them. Throws when it doesn't answer. */
export async function lessonFromProgram(id: string): Promise<Lesson | undefined> {
  const one = await askProgram(`/v1/lesson/${encodeURIComponent(id)}`);
  return one.ok ? lessonFrom(await one.json().catch(() => undefined)) : undefined;
}
async function keep(l: Lesson | undefined): Promise<boolean> {
  if (l) await db.lessons.put(l);
  return !!l;
}

/**
 * One video's positions onto this device: from the program where it's connected, else as your computer put them in your
 * account with the video list. False when neither has them; throws when they couldn't be asked.
 */
export async function openLesson(id: string): Promise<boolean> {
  if ((await programConnected()) && (await keep(await lessonFromProgram(id).catch(() => undefined)))) return true;
  return keep(lessonFrom(await lessonKept(id)));
}

/** A lesson as the program sends it, checked, without the positions that only flash by. */
export function lessonFrom(v: unknown): Lesson | undefined {
  const x = v as Record<string, unknown> | undefined;
  if (!x || typeof x.id !== 'string' || !Array.isArray(x.steps)) return undefined;
  const steps = (x.steps as unknown[]).filter((s): s is LessonStep => Array.isArray(s) && num(s[0]) !== null && typeof s[1] === 'string' && typeof s[2] === 'string');
  return {
    id: x.id,
    title: str(x.title),
    channel: str(x.channel),
    seconds: num(x.seconds),
    read: num(x.read) ?? 0,
    steps: keptSteps(steps),
    cues: Array.isArray(x.cues) ? x.cues.filter((c): c is number => num(c) !== null) : null,
  };
}

/* ------------------------------------------------------------- your side of it */

/**
 * A change to what you've done with a video. `quiet`: where the video's at while it plays, kept on this device now and
 * then (a crash loses little), and synced with the next change that counts (paused, solved, left).
 */
export async function saveWork(id: string, change: (w: LessonWork) => Partial<LessonWork>, quiet = false) {
  await db.transaction('rw', db.lessonWork, async (tx) => {
    if (quiet) markQuiet(tx);
    const w = (await db.lessonWork.get(id)) ?? { id };
    await db.lessonWork.put({ ...w, ...change(w), id });
  });
}

/* ------------------------------------------------------------- a position's solution */

export interface Answer extends SolutionTree {
  goal: 'win' | 'draw';
  /** Whoever is to move is lost with best play: more likely the other side's move. */
  lost: boolean;
  /** The part of your training it belongs to, as the app sorts it. */
  part: LessonPart;
}

/** Stockfish's depth for the move to find (these are endgames: it gets there quickly). */
const FIRST_DEPTH = 22;
/** Below this win chance the side to move is lost; at or above WINS it's winning. */
const LOST = 10;
const WINS = 70;

const pieces = (key: string) => (key.split(' ')[0].match(/[a-z]/gi) ?? []).length;
const tablebase = (key: string, background: boolean): Promise<TbAnswer | undefined> => (pieces(key) > TB_PIECES ? Promise.resolve(undefined) : probe(`${key} 0 1`, undefined, { background }).catch(() => undefined));

const ask: Ask = async (pos, lines, depth) => {
  const key = keyOf(pos);
  const [engine, tb] = await Promise.all([analyseInBackground(key, depth, lines), tablebase(key, true)]);
  return tb ? withTablebase(engine, tb, pos.turn, lines) : engine;
};

const answers = new Map<string, Promise<Answer>>();
/** Its solution, if it's been worked out already. */
const ready = new Map<string, Answer>();
export const readyAnswer = (key: string) => ready.get(key);

/** The solution of a position (its first four FEN fields), worked out once while the app is open. Throws when Stockfish can't say. */
export function answerFor(key: string): Promise<Answer> {
  let a = answers.get(key);
  if (!a) {
    a = work(key);
    answers.set(key, a);
    a.then((x) => ready.set(key, x), () => answers.delete(key));
  }
  return a;
}

async function work(key: string): Promise<Answer> {
  const pos = posFromFen(key);
  if (!pos) throw new Error('Not a position');
  const lines = await ask(pos, 3, FIRST_DEPTH);
  const [top] = lines;
  if (!top?.moves[0]) throw new Error("Stockfish didn't answer");
  const chance = winFor(top.eval, pos.turn);
  const tree = await solutionTree(pos, top.moves[0], ask);
  return { ...tree, goal: chance >= WINS ? 'win' : 'draw', lost: chance < LOST, part: sortPosition(pos, lines) };
}

let ahead: Promise<void> = Promise.resolve();
/** Work these out in turn, in the background: the next positions of the video that's playing. */
export function prepareAnswers(keys: readonly string[]) {
  for (const k of keys) if (!answers.has(k)) ahead = ahead.then(() => answerFor(k).then(() => undefined, () => undefined));
}

/** What a move of yours came to: the solver's verdict, and what's kept with the try. */
export interface LessonVerdict extends MoveJudged {
  mark: TryMark;
}

/** Does this move hold? By the tablebase where it can say, else by Stockfish (as a mistake from your games is judged). */
export async function judgeLessonMove(key: string, uci: string, best: string | undefined): Promise<LessonVerdict> {
  const you = turnOf(key) ?? 'white';
  const tb = await tablebase(key, false);
  const move = tb?.moves.find((m) => m.uci === uci);
  const had = tb && outcomeOf(tb.category);
  const left = move && afterMove(move);
  if (tb && had && left) {
    const ok = rank(left) >= rank(had);
    return { ok, ...(ok ? {} : { why: becameText(had, left) }), mark: { ...(ok ? { loss: 0 } : { judgement: rank(had) - rank(left) > 1 ? ('blunder' as const) : ('mistake' as const), loss: 50 * (rank(had) - rank(left)) }), best: best ?? tb.moves[0]?.uci, had, left } };
  }
  const v = await judgeAgainstBest(key, uci, undefined, you, best);
  const loss = v.mine && v.ref ? Math.max(0, winFor(v.ref, you) - winFor(v.mine, you)) : v.ok ? 0 : 20;
  // (It didn't hold: a mistake at least, so the four questions are asked.)
  const judged = judge(loss);
  return {
    ...v,
    mark: { ...(v.ok ? {} : { judgement: judged === 'blunder' ? judged : ('mistake' as const) }), loss, ...((best ?? v.refMove) ? { best: best ?? v.refMove } : {}), ...(v.mine && v.ref ? { bestEval: v.ref, playedEval: v.mine } : {}) },
  };
}
const rank = (o: Outcome) => ({ loss: 0, draw: 1, win: 2 })[o];

/* ------------------------------------------------------------- a try, kept */

/** The moves of a node on the solver's tree (its id is their path). */
const pathOf = (id: string) => id.split(' ').slice(1);

/**
 * A finished try, as an endgame try (its own drill per position): your answer up to the move that went wrong, that move
 * judged, and every line you wrote. `mark`: the wrong move's verdict.
 */
export function lessonTry(o: { drillId: string; title: string; key: string; goal: 'win' | 'draw'; at: number; snap: SolverSnapshot; mark?: TryMark }): EndgameTry {
  const mine = o.snap.tree.filter(([, tags]) => tags.includes('mine')).map(([id]) => id);
  const leaves = mine.filter((id) => !mine.some((x) => x.startsWith(`${id} `))).map(pathOf);
  const wrong = o.snap.won ? undefined : o.snap.wrong;
  const moves = wrong ? pathOf(wrong) : (leaves[0] ?? []);
  return {
    id: tryId(o.drillId, o.at),
    drillId: o.drillId,
    title: o.title,
    fen: fenOf(o.key),
    you: turnOf(o.key) ?? 'white',
    goal: o.goal,
    moves: playable(o.key, moves),
    at: o.at,
    result: o.snap.won ? 'done' : wrong ? 'slipped' : 'given up',
    marks: wrong ? { [String(moves.length - 1)]: o.mark ?? { judgement: 'mistake', loss: 20 } } : {},
    ...(leaves.length ? { analysis: leaves.map((l) => l.join(' ')) } : {}),
  };
}
/** (As far as they play.) */
function playable(key: string, moves: readonly string[]): string[] {
  const out: string[] = [];
  let pos = posFromFen(key);
  for (const uci of moves) {
    const r = pos && playUci(pos, uci);
    if (!r) break;
    out.push(r.uci);
    pos = r.pos;
  }
  return out;
}

export const saveLessonTry = (t: EndgameTry) => db.endgameTries.put(t);
