/**
 * The end of a session, in two lines: one thing that beat your own usual (or nothing), and one thing to fix (or
 * nothing). Only facts, worked out from what's already stored: a tie, a weak session or too little to compare with
 * ends in silence, and a kind of fact speaks at most once a week, so it never turns into a line you stop reading.
 */
import type { PuzzleAttempt, ReviewLogEntry } from './types';
import { PUZZLE_THEMES, runCombo } from './puzzle';

const DAY = 86_400_000;
/** "Your usual": the same kind of session in the last 30 days. */
export const USUAL_DAYS = 30;
/** Fewer earlier sessions than this in it, and there's no usual to beat yet. */
export const USUAL_MIN = 5;
/** The same kind of fact is said again after this long at the soonest. */
export const SAY_AGAIN_DAYS = 7;
/** Time away that ends a sitting, for attempts from before a sitting was kept with them. */
const SITTING_GAP = 25 * 60_000;

export type Try = Pick<PuzzleAttempt, 'puzzleId' | 'rating' | 'themes' | 'win' | 'soft' | 'overTime' | 'startedAt'>;
export type SittingKind = 'run' | 'block' | 'games';
export interface Sitting {
  kind: SittingKind;
  at: number;
  tries: Try[];
}

/** Solved whole, right the first time, within your time. */
export const isClean = (t: Pick<Try, 'win' | 'soft' | 'overTime'>) => t.win && !t.soft && !t.overTime;
const share = (tries: readonly Try[]) => (tries.length ? tries.filter((t) => t.win).length / tries.length : 0);
const fromGame = (t: Try) => t.themes.includes('your game');
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/* ------------------------------------------------------------- the fact */

/** Something found this session (clean) that had been missed, every time, on earlier days. */
export interface Found {
  id: string;
  /** "the back-rank mate you missed", "12.O-O, missed": the dates come after it. */
  name: string;
  missedOn: number[];
}
/** A number of this session's, and the same number in each earlier one. */
export interface Measure {
  kind: string;
  value: number;
  /** Under this it isn't worth a word, whatever came before. */
  least: number;
  before: { at: number; value: number }[];
  /** "7 clean in a row" */
  text: string;
  /** What the earlier ones are, for "your most in 23 runs". */
  unit: string;
}
export interface SessionFacts {
  /** When this session started. */
  at: number;
  found: Found[];
  /** In the order they're tried. */
  measures: Measure[];
  /** How it went as a whole (0 to 1), and each earlier one of its kind: under the middle one, nothing is said. */
  whole: { value: number; before: { at: number; value: number }[] };
}
export interface Fact {
  kind: string;
  text: string;
}
/** What was said, and at the end of which session: kept on the device. */
export interface Said {
  kind: string;
  at: number;
}

const usual = <T extends { at: number }>(before: readonly T[], at: number) => before.filter((b) => b.at < at && b.at >= at - USUAL_DAYS * DAY);
const dayOf = (t: number, now: number) =>
  new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(new Date(t).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
const datesOf = (ts: readonly number[], now: number) => {
  const days = [...new Set([...ts].sort((a, b) => a - b).map((t) => dayOf(t, now)))];
  return days.length === 1 ? `on ${days[0]}` : days.length === 2 ? `on ${days[0]} and ${days[1]}` : `${days.length} times since ${days[0]}`;
};

/** Under your middle result (or, with too few to compare, under half): no session to say something good about. */
export function weakSession({ at, whole }: SessionFacts): boolean {
  const past = usual(whole.before, at).map((b) => b.value);
  return past.length >= USUAL_MIN ? whole.value < median(past) : whole.value < 0.5;
}

/** Strictly over every one of the last 30 days', with enough of them: a tie isn't a record. */
function beats(m: Measure, at: number): boolean {
  const past = usual(m.before, at);
  return m.value >= m.least && past.length >= USUAL_MIN && past.every((b) => b.value < m.value);
}

/**
 * The one fact, or none. Tried rarest first: something found that you'd missed twice or more; then the session's
 * numbers, each against the same number in the last 30 days; then something found that you'd missed once.
 */
export function sessionFact(s: SessionFacts, said: readonly Said[] = []): Fact | undefined {
  if (weakSession(s)) return undefined;
  const free = (kind: string) => !said.some((x) => x.kind === kind && x.at !== s.at && x.at <= s.at && x.at > s.at - SAY_AGAIN_DAYS * DAY);
  const found = [...s.found].sort((a, b) => b.missedOn.length - a.missedOn.length || a.missedOn[0] - b.missedOn[0] || (a.id < b.id ? -1 : 1));
  const often = found.find((f) => f.missedOn.length > 1);
  if (often && free('found-often')) return { kind: 'found-often', text: `You found ${often.name} ${datesOf(often.missedOn, s.at)}` };
  for (const m of s.measures) {
    if (!beats(m, s.at) || !free(m.kind)) continue;
    // (The last time it was as good: over 30 days ago, or never.)
    const last = m.before.filter((b) => b.at < s.at && b.value >= m.value).sort((a, b) => b.at - a.at)[0];
    return { kind: m.kind, text: `${m.text}, your most ${last ? `since ${dayOf(last.at, s.at)}` : `in ${m.before.filter((b) => b.at < s.at).length + 1} ${m.unit}`}` };
  }
  const once = found.find((f) => f.missedOn.length === 1);
  if (once && free('found')) return { kind: 'found', text: `You found ${once.name} ${datesOf(once.missedOn, s.at)}` };
  return undefined;
}

/* ------------------------------------------------------------- from the puzzle log */

/**
 * Your log cut into sittings: by the block an attempt was done in (`sitting`), else by the time between them. An
 * older one is a run when it starts at beginner level and climbs with every puzzle, as Lichess's streak does.
 */
export function sittingsOf(log: readonly (Try & { sitting?: number; run?: boolean })[]): Sitting[] {
  const out: (Sitting & { key?: number; games: boolean; last: number })[] = [];
  for (const t of [...log].sort((a, b) => a.startedAt - b.startedAt)) {
    const cur = out[out.length - 1];
    const same = cur && cur.games === fromGame(t) && (t.sitting !== undefined || cur.key !== undefined ? cur.key === t.sitting : t.startedAt - cur.last < SITTING_GAP);
    if (same) {
      cur.tries.push(t);
      cur.last = t.startedAt;
    } else out.push({ kind: fromGame(t) ? 'games' : t.run ? 'run' : 'block', at: t.sitting ?? t.startedAt, tries: [t], key: t.sitting, games: fromGame(t), last: t.startedAt });
  }
  for (const s of out) {
    if (s.key !== undefined || s.kind !== 'block' || s.tries.length < 4) continue;
    const climbs = s.tries.filter((t, i) => i > 0 && t.rating >= s.tries[i - 1].rating).length;
    if (s.tries[0].rating <= 1250 && climbs >= 0.8 * (s.tries.length - 1)) s.kind = 'run';
  }
  return out.map(({ kind, at, tries }) => ({ kind, at, tries }));
}

const MOTIF_NAMES: Record<string, string> = {
  backRankMate: 'back-rank mate', smotheredMate: 'smothered mate', anastasiaMate: "Anastasia's mate", arabianMate: 'Arabian mate', bodenMate: "Boden's mate",
  mateIn1: 'mate in 1', mateIn2: 'mate in 2', mateIn3: 'mate in 3', mateIn4: 'mate in 4',
  fork: 'fork', pin: 'pin', skewer: 'skewer', discoveredAttack: 'discovered attack', discoveredCheck: 'discovered check', doubleCheck: 'double check',
  xRayAttack: 'X-ray attack', deflection: 'deflection', attraction: 'attraction', clearance: 'clearance', interference: 'interference', intermezzo: 'in-between move',
  capturingDefender: 'capture of the defender', hangingPiece: 'hanging piece', trappedPiece: 'trapped piece', promotion: 'promotion', underPromotion: 'underpromotion',
  sacrifice: 'sacrifice', quietMove: 'quiet move', defensiveMove: 'defensive move', zugzwang: 'zugzwang',
};
/** A puzzle by its idea: "the back-rank mate"; one with no idea in its themes is just "the puzzle". */
export function puzzleName(themes: readonly string[]): string {
  const t = Object.keys(MOTIF_NAMES).find((k) => themes.includes(k));
  return `the ${t ? MOTIF_NAMES[t] : 'puzzle'}`;
}

/** The misses in a row that came right before a try, on earlier days than it (none if the one before was solved). */
function missesBefore(t: Try, log: readonly Try[]): number[] {
  const day = new Date(t.startedAt).setHours(0, 0, 0, 0);
  const earlier = log.filter((x) => x.puzzleId === t.puzzleId && x.startedAt < day).sort((a, b) => b.startedAt - a.startedAt);
  const solved = earlier.findIndex((x) => x.win);
  return (solved < 0 ? earlier : earlier.slice(0, solved)).map((x) => x.startedAt).reverse();
}

/**
 * A run's, a block's or a Win back's facts, from the puzzle log. `nameOf`: a game mistake's words ("the better move
 * for 16.Bc4 vs quiet.knight, missed"); a puzzle is named by its idea.
 */
export function puzzleFacts(now: Sitting, log: readonly Try[], nameOf: (puzzleId: string) => string | undefined = () => undefined): SessionFacts {
  // (A puzzle or two on their own aren't a session to be compared with.)
  const past = sittingsOf(log.filter((t) => t.startedAt < now.at)).filter((s) => s.kind === now.kind && s.tries.length >= Math.min(5, now.tries.length));
  const of = (kind: string, value: (s: Sitting) => number | undefined, more: Pick<Measure, 'least' | 'unit'> & { text: (v: number) => string }): Measure[] => {
    const v = value(now);
    return v === undefined ? [] : [{ kind, value: v, least: more.least, unit: more.unit, text: more.text(v), before: past.flatMap((s) => { const x = value(s); return x === undefined ? [] : [{ at: s.at, value: x }]; }) }];
  };
  const unit = now.kind === 'run' ? 'runs' : now.kind === 'block' ? 'blocks' : 'Win backs';
  const inARow = of('row', (s) => runCombo(s.tries).best, { least: 5, unit, text: (v) => `${v} clean in a row` });
  // (Only runs that ended on as many misses: with more misses allowed, more get solved.)
  const strikes = (s: Sitting) => 99 - runCombo(s.tries, 99).left;
  const solved = of('solved', (s) => (strikes(s) === strikes(now) ? s.tries.filter((t) => t.win).length : undefined), { least: 8, unit, text: (v) => `${v} solved in one run` });
  // (Only blocks at least as hard, on the whole, count for how many: easier puzzles make no record.)
  const level = (s: Sitting) => s.tries.reduce((n, t) => n + t.rating, 0) / s.tries.length;
  const ofBlock = (s: Sitting) => (s.tries.length === now.tries.length && level(now) >= level(s) - 50 ? s.tries.filter((t) => t.win && !t.overTime).length : undefined);
  const inTime = now.tries.length >= 5 ? of('in-time', ofBlock, { least: Math.ceil(now.tries.length * 0.7), unit, text: (v) => `${v} of ${now.tries.length} solved within your time` }) : [];
  return {
    at: now.at,
    found: now.tries.filter(isClean).flatMap((t) => {
      const missedOn = missesBefore(t, log);
      return missedOn.length ? [{ id: t.puzzleId, name: nameOf(t.puzzleId) ?? `${puzzleName(t.themes)} you missed`, missedOn }] : [];
    }),
    measures: now.kind === 'run' ? [...inARow, ...solved] : now.kind === 'block' ? [...inARow, ...inTime] : inARow,
    whole: { value: share(now.tries), before: past.map((s) => ({ at: s.at, value: share(s.tries) })) },
  };
}

/* ------------------------------------------------------------- from the openings' review log */

export type Graded = Pick<ReviewLogEntry, 'cardId' | 'rating' | 'reviewedAt' | 'source'>;
const right = (r: Graded) => r.rating > 1;
/** The moves missed in a row right before this session, the last on an earlier day. */
const lapses = (cardId: string, at: number, log: readonly Graded[]) => {
  const day = new Date(at).setHours(0, 0, 0, 0);
  const earlier = log.filter((r) => r.cardId === cardId && r.reviewedAt < day && r.source === 'review').sort((a, b) => b.reviewedAt - a.reviewedAt);
  const ok = earlier.findIndex(right);
  return (ok < 0 ? earlier : earlier.slice(0, ok)).map((r) => r.reviewedAt).reverse();
};

/** A review of your openings: moves right in a row, and a move you'd missed that you had this time. */
export function openingFacts(at: number, log: readonly Graded[], nameOf: (cardId: string) => string | undefined): SessionFacts {
  const rows = log.filter((r) => r.source === 'review').sort((a, b) => a.reviewedAt - b.reviewedAt);
  const now = rows.filter((r) => r.reviewedAt >= at);
  const past: Graded[][] = [];
  for (const r of rows.filter((x) => x.reviewedAt < at)) {
    const cur = past[past.length - 1];
    if (cur && r.reviewedAt - cur[cur.length - 1].reviewedAt < SITTING_GAP) cur.push(r);
    else past.push([r]);
  }
  const row = (rs: readonly Graded[]) => rs.reduce((s, r) => (right(r) ? { n: s.n + 1, best: Math.max(s.best, s.n + 1) } : { n: 0, best: s.best }), { n: 0, best: 0 }).best;
  const whole = (rs: readonly Graded[]) => (rs.length ? rs.filter(right).length / rs.length : 0);
  return {
    at,
    // (Missed once and right the next day is how a review works: only a move missed twice running is news.)
    found: now.filter(right).flatMap((r) => {
      const missedOn = lapses(r.cardId, at, log);
      const name = nameOf(r.cardId);
      return missedOn.length > 1 && name ? [{ id: r.cardId, name: `${name}, missed`, missedOn }] : [];
    }),
    measures: [{ kind: 'moves-row', value: row(now), least: 15, unit: 'reviews', text: `${row(now)} moves right in a row`, before: past.map((rs) => ({ at: rs[0].reviewedAt, value: row(rs) })) }],
    whole: { value: whole(now), before: past.map((rs) => ({ at: rs[0].reviewedAt, value: whole(rs) })) },
  };
}

/* ------------------------------------------------------------- the one thing to fix */

/** Themes you can drill on their own: ideas, not lengths or phases of the game. */
const DRILLABLE = new Set(PUZZLE_THEMES.map(([k]) => k).filter((k) => !['mix', 'opening', 'middlegame', 'endgame', 'short', 'long'].includes(k)));
const PLURAL: Record<string, string> = { mateIn1: 'Mates in 1', mateIn2: 'Mates in 2', mateIn3: 'Mates in 3', discoveredAttack: 'Discovered attacks', doubleCheck: 'Double checks', zugzwang: 'Zugzwang', deflection: 'Deflections', attraction: 'Attractions' };
/** "Forks", "Pins", "Mates in 2". */
export const themePlural = (key: string) => PLURAL[key] ?? `${PUZZLE_THEMES.find(([k]) => k === key)?.[1] ?? key}s`;

export interface ThemeFix {
  theme: string;
  solved: number;
  tries: number;
  /** The miss of this session it's shown with. */
  puzzleId: string;
}
/**
 * The idea behind this session's misses that you clearly miss more than the rest: at least 6 tries and 3 misses in 30
 * days, and more misses than luck at your own rate would often make (1.5 standard deviations over it: at a plain
 * "more than your rate", some idea always is). The one with the most extra misses.
 */
export function themeToFix(now: Sitting, log: readonly Try[]): ThemeFix | undefined {
  const last = [...log.filter((t) => t.startedAt < now.at && t.startedAt >= now.at - USUAL_DAYS * DAY), ...now.tries].filter((t) => !fromGame(t));
  const rate = last.length ? last.filter((t) => !t.win).length / last.length : 0;
  let best: (ThemeFix & { extra: number }) | undefined;
  for (const miss of now.tries.filter((t) => !t.win))
    for (const theme of miss.themes) {
      if (!DRILLABLE.has(theme) || best?.theme === theme) continue;
      const of = last.filter((t) => t.themes.includes(theme));
      const missed = of.filter((t) => !t.win).length;
      const extra = missed - of.length * rate;
      if (of.length >= 6 && missed >= 3 && extra >= 1.5 * Math.sqrt(of.length * rate * (1 - rate)) && (!best || extra > best.extra)) best = { theme, solved: of.length - missed, tries: of.length, puzzleId: miss.puzzleId, extra };
    }
  if (!best) return undefined;
  const { extra: _, ...fix } = best;
  return fix;
}

/** Missed this session, and every time since it was last solved: the one missed most, at least twice in a row. */
export function repeatToFix(now: Sitting, log: readonly Try[]): { puzzleId: string; times: number } | undefined {
  return now.tries
    .filter((t) => !t.win)
    .map((t) => ({ puzzleId: t.puzzleId, times: missesBefore(t, log).length + 1 }))
    .filter((x) => x.times >= 2)
    .sort((a, b) => b.times - a.times)[0];
}

/** An opening move missed this session and at least once more in the last 30 days: the one missed most. */
export function moveToFix(at: number, missed: readonly string[], log: readonly Graded[]): { cardId: string; times: number } | undefined {
  return missed
    .map((cardId) => {
      const day = new Date(at).setHours(0, 0, 0, 0);
      return { cardId, times: 1 + log.filter((r) => r.cardId === cardId && r.source === 'review' && !right(r) && r.reviewedAt < day && r.reviewedAt >= at - USUAL_DAYS * DAY).length };
    })
    .filter((x) => x.times >= 2)
    .sort((a, b) => b.times - a.times)[0];
}
