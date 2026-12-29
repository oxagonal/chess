/**
 * Lessons: an endgame series, or any other video lesson, with the video stopping at each position for you to solve first. A lesson is one
 * video: its positions with the second each comes on the board, and, when the speaker's words were read, the seconds at
 * which they ask you to solve something. From those come its stops; yours (added, moved, taken out, turned to the other
 * side to move) are kept apart from it, so a video that's read again keeps them. Pure.
 */
import type { Chess } from 'chessops/chess';
import { keyOf, legalMoves, posFromFen, type Color } from './chess';
import type { EndgameTry } from './endgameTries';
import type { PartsSaid } from './lessonPart';
import { startOfDay } from './tacticCards';

/**
 * [second, position, label] at every change of the board; "" for no board. The position is a FEN's first four fields, with
 * `?` for the side to move where nothing in the video says. A position set up from nothing has the label "position".
 */
export type LessonStep = [sec: number, key: string, label: string];

/** A video to solve along with, as it was read. */
export interface Lesson {
  /** YouTube's id. */
  id: string;
  title: string;
  channel: string;
  seconds: number | null;
  /** When it was read (epoch seconds): a newer reading replaces it. */
  read: number;
  steps: LessonStep[];
  /** When the speaker has just asked for a solution; null: their words weren't read. */
  cues: number[] | null;
  modifiedAt?: number;
}

/** What you've done with one, its positions' tags included (yours and the app's): its row has the video's id. */
export interface LessonWork extends PartsSaid {
  id: string;
  /** Where you left off (seconds), and when. */
  at?: number;
  watchedAt?: number;
  /** Stops that aren't positions to solve, by id. */
  removed?: string[];
  /** Stops at another second, by id. */
  moved?: Record<string, number>;
  /** Whose move it is, as you said, by the stop's id. */
  sides?: Record<string, 'w' | 'b'>;
  /** Your own (`unsure`: whose move it is isn't said yet). */
  added?: { id: string; sec: number; key: string; unsure?: boolean }[];
  /** The other positions set up in it are stops too (where the speaker's words were read, only what they ask is). */
  wide?: boolean;
  notes?: string;
  modifiedAt?: number;
}

/** A place where the video stops. One per position in a video, so its id stays when the video is read again. */
export interface Stop {
  id: string;
  sec: number;
  /** The position, with whose move it is: said by you or by the video, else a guess (`sure` is false: ask). */
  key: string;
  sure: boolean;
  /** You said it. */
  told?: boolean;
  /** Asked by the speaker, a position set up and left standing, or your own. */
  from: 'said' | 'setup' | 'yours';
}

/** A position set up counts as one to solve once it has stood this long within WITHIN seconds of its first showing. */
export const STANDS = 15;
const WITHIN = 60;
/** The video stops this long after such a position comes up (you hear what it's about), but not past half its time. */
export const HEAR = 10;
/** Asked twice about one position within this: the video stops at the later one. */
const ASKED_AGAIN = 60;
/** A new position set up this soon after "try this one": that's the one meant, if the one on the board was asked before. */
const SET_UP_SOON = 8;
/** Asked with no board in sight: the last one shown, if it was this recent. */
const LAST_SHOWN = 20;

const placement = (key: string) => key.split(' ')[0];
export const turnOf = (key: string): Color | undefined => ({ w: 'white', b: 'black' })[key.split(' ')[1] as 'w' | 'b'] as Color | undefined;
/** The same pieces with this side to move (castling as it was; no en passant, which belongs to a move just played). */
export const withTurn = (key: string, turn: 'w' | 'b') => (key.split(' ')[1] === turn ? key : `${placement(key)} ${turn} ${key.split(' ')[2] ?? '-'} -`);
const flip = (t: 'w' | 'b') => (t === 'w' ? 'b' : 'w');

/** A position's id in a video (FNV-1a over its pieces, base 36). */
export function stopId(key: string): string {
  let h = 0x811c9dc5;
  for (const c of placement(key)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

/** Its tries' drill id: per side to move, so a try made with the wrong side doesn't mix with the right one's. */
export const tryDrill = (video: string, stop: Pick<Stop, 'id' | 'key'>) => `${tryPrefix(video)}${stop.id}:${stop.key.split(' ')[1]}`;
export const tryPrefix = (video: string) => `v:${video}:`;

/** The step showing at this second, by its index; -1 before the first. */
export function stepAt(steps: readonly LessonStep[], sec: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid][0] <= sec) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** The position on the video's board at this second ("" when none shows). */
export const boardAt = (steps: readonly LessonStep[], sec: number) => steps[stepAt(steps, sec)]?.[1] ?? '';

/** A position as chess knows it; undefined when it can't be (the side to move could take the king). */
export function lessonPos(key: string): Chess | undefined {
  return posFromFen(key) as Chess | undefined;
}

/**
 * Whose move it is in the step's position: as the video has it when a move is played from it (then or later) or led to
 * it; as the position has it when only one side can be to move; else a guess.
 */
function sideAt(steps: readonly LessonStep[], i: number, playedOn: (key: string) => boolean): { key: string; sure: boolean } {
  const [, key, label] = steps[i];
  const t = key.split(' ')[1];
  const can = (['w', 'b'] as const).filter((s) => lessonPos(withTurn(key, s)));
  if (can.length === 1) return { key: withTurn(key, can[0]), sure: true };
  if (t === '?') return { key: withTurn(key, 'w'), sure: false };
  return { key, sure: label !== 'position' || playedOn(key) };
}

/** Is some move played from this position in the video? */
function playsOn(steps: readonly LessonStep[]) {
  const known = new Map<string, boolean>();
  return (key: string) => {
    let yes = known.get(key);
    if (yes === undefined) {
      const pos = lessonPos(key);
      const after = new Set(pos ? legalMoves(pos).map((m) => m.key) : []);
      yes = steps.some((s, i) => s[1] === key && i + 1 < steps.length && after.has(steps[i + 1][1]));
      known.set(key, yes);
    }
    return yes;
  };
}

/** The positions set up from nothing that weren't on the board before, each with how long it stands early on. */
function setUps(l: Pick<Lesson, 'steps' | 'seconds'>): { i: number; stands: number }[] {
  const seen = new Set<string>();
  const out: { i: number; stands: number }[] = [];
  const until = (i: number) => l.steps[i + 1]?.[0] ?? l.seconds ?? l.steps[i][0];
  l.steps.forEach(([sec, key, label], i) => {
    if (!key) return;
    const at = placement(key);
    if (label === 'position' && !seen.has(at)) {
      let stands = 0;
      for (let k = i; k < l.steps.length && l.steps[k][0] < sec + WITHIN; k++) if (placement(l.steps[k][1]) === at) stands += Math.max(0, until(k) - l.steps[k][0]);
      out.push({ i, stands });
    }
    seen.add(at);
  });
  return out;
}

/**
 * Where the video stops by itself: where the speaker asks (when their words were read and they do ask), else at every
 * position they set up and leave standing. `wide`: both.
 */
export function suggestedStops(l: Pick<Lesson, 'steps' | 'cues' | 'seconds'>, wide = false): Stop[] {
  const { steps } = l;
  const on = playsOn(steps);
  const jumps = setUps(l);
  const out: Stop[] = [];
  const has = (key: string) => out.find((s) => s.id === stopId(key));
  for (const cue of l.cues ?? []) {
    let i = stepAt(steps, cue);
    let sec = cue;
    if (i >= 0 && !steps[i][1] && i > 0 && cue - steps[i][0] <= LAST_SHOWN) i--;
    const here = i >= 0 ? steps[i][1] : '';
    const soon = jumps.find((j) => steps[j.i][0] > cue && steps[j.i][0] <= cue + SET_UP_SOON);
    if (soon && (!here || has(here))) {
      i = soon.i;
      sec = steps[i][0] + 2;
    }
    if (i < 0 || !steps[i][1]) continue;
    const old = has(steps[i][1]);
    if (old) {
      // (Asked again before anything was played: at the later one, when it's all been said.)
      if (sec - old.sec <= ASKED_AGAIN && stepAt(steps, old.sec) === i) old.sec = sec;
      continue;
    }
    out.push({ id: stopId(steps[i][1]), sec, ...sideAt(steps, i, on), from: 'said' });
  }
  if (!out.length || wide)
    for (const { i, stands } of jumps) {
      if (stands < STANDS || has(steps[i][1])) continue;
      const stay = (steps[i + 1]?.[0] ?? l.seconds ?? steps[i][0]) - steps[i][0];
      out.push({ id: stopId(steps[i][1]), sec: Math.round((steps[i][0] + Math.min(HEAR, stay / 2)) * 10) / 10, ...sideAt(steps, i, on), from: 'setup' });
    }
  return out.filter((s) => playable(s.key)).sort((a, b) => a.sec - b.sec);
}

/** A position there's something to solve in: legal, and not over. */
function playable(key: string) {
  const pos = lessonPos(key);
  return !!pos && !pos.isEnd();
}

/** The lesson's stops with your changes, in order. */
export function stopsOf(l: Pick<Lesson, 'steps' | 'cues' | 'seconds'> | undefined, w: LessonWork | undefined): Stop[] {
  const out = l ? suggestedStops(l, w?.wide) : [];
  for (const a of w?.added ?? []) {
    const was = out.findIndex((s) => s.id === a.id);
    if (was >= 0) out.splice(was, 1);
    out.push({ id: a.id, sec: a.sec, key: a.key, sure: !a.unsure, from: 'yours' });
  }
  return out
    .filter((s) => !w?.removed?.includes(s.id))
    .map((s) => ({ ...s, sec: w?.moved?.[s.id] ?? s.sec, ...(w?.sides?.[s.id] ? { key: withTurn(s.key, w.sides[s.id]), sure: true, told: true } : {}) }))
    .filter((s) => playable(s.key))
    .sort((a, b) => a.sec - b.sec);
}

/** Positions set up that aren't stops, when only what the speaker asks is one: offered to be stops too. */
export function otherSetUps(l: Pick<Lesson, 'steps' | 'cues' | 'seconds'> | undefined, w: LessonWork | undefined): number {
  if (!l || w?.wide) return 0;
  const now = new Set(suggestedStops(l).map((s) => s.id));
  return suggestedStops(l, true).filter((s) => !now.has(s.id)).length;
}

/** A stop for the position at this second: the one it has already, else a new one of yours. Undefined with no board there. */
export function stopHere(l: Pick<Lesson, 'steps' | 'cues' | 'seconds'>, stops: readonly Stop[], sec: number): Stop | undefined {
  const { steps } = l;
  let i = stepAt(steps, sec);
  if (i > 0 && !steps[i][1] && sec - steps[i][0] <= LAST_SHOWN) i--;
  if (i < 0 || !steps[i][1]) return undefined;
  const id = stopId(steps[i][1]);
  const had = stops.find((s) => s.id === id);
  if (had) return had;
  const s: Stop = { id, sec: Math.round(sec * 10) / 10, ...sideAt(steps, i, playsOn(steps)), from: 'yours' };
  return playable(s.key) ? s : undefined;
}

/** The other side to move, when that's a position too. */
export function turned(key: string): string | undefined {
  const other = withTurn(key, flip((key.split(' ')[1] as 'w' | 'b') ?? 'w'));
  return playable(other) ? other : undefined;
}

/**
 * The stop the video has just run into, playing from one second to the next. (A jump on or back isn't running into
 * anything: `most` is as far as it plays between two looks, a hidden tab's slow ones included.)
 */
export function ranInto(stops: readonly Stop[], from: number, to: number, most = 5): Stop | undefined {
  if (to <= from || to - from > most) return undefined;
  return stops.find((s) => s.sec > from && s.sec <= to);
}

/** How long before a position the video is played from when you go to it: they set it up and ask. */
const LEAD_S = 12;

/** Skipping on from a second of the video: the next position you haven't tried, and where to play from so that it stops there. */
export function skipTo(stops: readonly Stop[], sec: number, tried: (s: Stop) => boolean): { stop: Stop; from: number } | undefined {
  const stop = stops.find((s) => s.sec > sec && !tried(s));
  return stop && { stop, from: Math.max(sec, leadIn(stop)) };
}
export const leadIn = (s: Stop): number => Math.max(0, s.sec - LEAD_S);

/** How a position went, by its latest try. */
export type StopState = 'solved' | 'missed' | undefined;
export function stopStates(video: string, stops: readonly Stop[], tries: readonly Pick<EndgameTry, 'drillId' | 'at' | 'result'>[]): Map<string, { state: StopState; tries: number }> {
  const out = new Map<string, { state: StopState; tries: number }>();
  for (const s of stops) {
    const mine = tries.filter((t) => t.drillId === tryDrill(video, s)).sort((a, b) => b.at - a.at);
    out.set(s.id, { state: mine[0] && (mine[0].result === 'done' ? 'solved' : 'missed'), tries: mine.length });
  }
  return out;
}

/** A missed position comes back a day after the miss, and once more a week after you've solved it; then it's done. */
const AGAIN_DAYS = [1, 7];
/** How many come back in a day. */
export const AGAIN_A_DAY = 5;

/** The missed positions to try again today, the longest waiting first: what's left of the day's few. `on`: is it (still) a stop? */
export function toTryAgain(tries: readonly Pick<EndgameTry, 'drillId' | 'at' | 'result'>[], now: number, on: (drillId: string) => boolean): string[] {
  const by = new Map<string, Pick<EndgameTry, 'at' | 'result'>[]>();
  for (const t of tries) by.set(t.drillId, [...(by.get(t.drillId) ?? []), t]);
  const today = startOfDay(now);
  const due: { id: string; since: number }[] = [];
  let done = 0;
  for (const [id, all] of by) {
    all.sort((a, b) => a.at - b.at);
    const missed = all.map((t) => t.result !== 'done').lastIndexOf(true);
    // (Tried again today, after an earlier day's miss: one of today's.)
    if (all[all.length - 1].at >= today && all.some((t) => t.at < today && t.result !== 'done')) done++;
    if (missed < 0 || !on(id)) continue;
    const days = AGAIN_DAYS[all.length - 1 - missed];
    if (days === undefined) continue;
    const since = startOfDay(all[all.length - 1].at) + days * 86_400_000;
    // (Half a day's slack: a day the clocks change isn't 24 hours.)
    if (since - 43_200_000 <= today) due.push({ id, since });
  }
  return due.sort((a, b) => a.since - b.since).slice(0, Math.max(0, AGAIN_A_DAY - done)).map((d) => d.id);
}

/** The steps worth keeping: a position gone again within a second is only passed through on the way to the next. */
export function keptSteps(steps: readonly LessonStep[], shortest = 1): LessonStep[] {
  const out: LessonStep[] = [];
  steps.forEach((s, i) => {
    const next = steps[i + 1]?.[0];
    // (Set up, or played from: kept, or whose move it was would be lost with it.)
    if (next !== undefined && next - s[0] < shortest && s[2] !== 'position' && steps[i - 1]?.[2] !== 'position') return;
    if (out.length && out[out.length - 1][1] === s[1]) return;
    out.push([s[0], s[1], s[2]]);
  });
  return out;
}

/** A video's id from what was pasted: a YouTube address of any shape, or the id itself. */
export function youtubeId(text: string): string | undefined {
  const t = text.trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return undefined;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const id = host === 'youtu.be' ? url.pathname.split('/')[1] : /^youtube(-nocookie)?\.com$/.test(host) ? (url.searchParams.get('v') ?? /^\/(?:embed|shorts|live)\/([^/]+)/.exec(url.pathname)?.[1]) : undefined;
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

/** A video on a list to solve along with, read or not. */
export interface Episode {
  id: string;
  title: string;
  seconds: number | null;
  state: 'new' | 'later' | 'waits' | 'read' | 'none' | 'skip';
}
/** Another video on your list with something to solve in it: `cues` times they ask. */
export interface MoreLesson {
  id: string;
  title: string;
  channel: string;
  seconds: number | null;
  read: number;
  cues: number;
}
/** Those whose title or channel has every word typed. */
export function lessonsFor(more: readonly MoreLesson[], typed: string): MoreLesson[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return more.filter((m) => words.every((w) => `${m.title} ${m.channel}`.toLowerCase().includes(w)));
}
export interface Series {
  id: string;
  name: string;
  videos: Episode[];
}

/** The episode to go on with: the one you were last in unless it's finished, else the first one you haven't been through. */
export function nextEpisode<T extends { id: string }>(episodes: readonly T[], work: ReadonlyMap<string, LessonWork>, finished: (id: string) => boolean): T | undefined {
  const last = [...episodes].filter((e) => work.get(e.id)?.watchedAt).sort((a, b) => work.get(b.id)!.watchedAt! - work.get(a.id)!.watchedAt!)[0];
  if (last && !finished(last.id)) return last;
  const from = last ? episodes.indexOf(last) + 1 : 0;
  return [...episodes.slice(from), ...episodes.slice(0, from)].find((e) => !finished(e.id));
}

/** The series about endgames, by its name or most of its videos' (the Endgames page has a way straight to it). */
export function endgameSeries(series: readonly Series[]): Series | undefined {
  const says = (t: string) => /\bend(\s|-)?(game|ing)s?\b/i.test(t);
  return series.find((s) => s.videos.length && (says(s.name) || s.videos.filter((v) => says(v.title)).length > s.videos.length / 2));
}

/** Is a try's position still one its video stops at, as far as your changes say? (`drillId`: v:<video>:<stop>:<side>.) */
export function stillAsked(drillId: string, work: ReadonlyMap<string, LessonWork>): boolean {
  const [, video, stop, side] = drillId.split(':');
  const w = work.get(video);
  return !w?.removed?.includes(stop) && (w?.sides?.[stop] ?? side) === side;
}

/** Watched to (nearly) the end. */
export const watchedThrough = (seconds: number | null | undefined, w: LessonWork | undefined) => !!seconds && (w?.at ?? 0) >= seconds - 20;

/** The position a try starts from, as a whole FEN. */
export const fenOf = (key: string) => {
  const pos = lessonPos(key);
  return pos ? `${keyOf(pos)} 0 1` : `${key} 0 1`;
};
