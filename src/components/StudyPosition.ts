/**
 * Study's position on Home's Today list (see lib/todayPosition): with openings as your study focus, a
 * position from your repertoire to drill or to add to; otherwise an endgame or a pawn structure (which one:
 * lib/studyPick). undefined while it's being worked out, null when there's none.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { anyRows, db } from '../db/db';
import { useSettings } from '../db/settings';
import { COLORS, scopeOf, trainingGraph } from '../db/scopes';
import { liveChapters, liveCollections, liveCoverage, liveMoves } from '../db/live';
import { ENDGAME_DRILLS } from '../data/endgames';
import { useNow } from '../hooks';
import type { Color } from '../lib/chess';
import { likeliestAcross } from '../lib/byColor';
import type { EndgameProgress } from '../lib/endgame';
import { rangeCutoff, type GameRange } from '../lib/gameRange';
import { gameStructures, type HeldStructure } from '../lib/structureKey';
import { commonestStructure, endgamePick, notePick, openingPick, openingStart, STRUCTURE_START, structurePick, studyFocusOf, type StudyGo, type StudyPick } from '../lib/studyPick';
import type { TodayPosition } from '../lib/todayPosition';
import type { ReviewCard, StoredGame } from '../lib/types';
import { scopeGaps } from '../pages/Coverage';
import { href } from '../router';
import { isCoverageFresh } from '../services/coverage';
import { endgameHref } from '../services/exercises';
import { choosePhoneTab } from './PhoneStudio';
import { POSITIONAL_KV, type PositionalState } from '../lib/positionalProject';

const NO_GAMES: StoredGame[] = [];

/** Your reviews that are due, how many times you missed each (answered Again, in the review log), and the new moves. */
async function dueReviews(now: number): Promise<{ due: ReviewCard[]; fresh: ReviewCard[]; misses: Map<string, number> }> {
  // (Read whole and sorted out here: a filter, or anyOf, reads a row at a time, each waiting its turn behind
  // everything else Home reads as it opens.)
  const all = await db.cards.where('due').belowOrEqual(now).toArray();
  const due = all.filter((c) => c.state !== 0);
  const misses = new Map<string, number>();
  const logs = await Promise.all(due.map((c) => db.reviewLog.where('cardId').equals(c.id).toArray()));
  for (const l of logs.flat()) if (l.rating === 1) misses.set(l.cardId, (misses.get(l.cardId) ?? 0) + 1);
  return { due, fresh: all.filter((c) => c.state === 0), misses };
}

/**
 * Openings (`on`): the position before your move on the most pressing review that's due, among your trained
 * lines (as the due counts take them); else the likeliest gap of both colors, from their coverage runs while
 * those are up to date (as Home's Biggest gap); else somewhere to start (openingStart). The due reviews are read; the chapters, moves and runs are the
 * reads everything on screen shares (db/live). null when there's none (or it isn't wanted).
 */
function useOpeningPick(on: boolean, tick: number): StudyPick | null | undefined {
  const settings = useSettings();
  const chapters = liveChapters.use();
  const collections = liveCollections.use();
  const moves = liveMoves.use();
  const runs = liveCoverage.use();
  const reviews = useLiveQuery(() => (on ? dueReviews(Date.now()) : null), [on, tick]);
  // (Your latest games, only while there's no chapter: what you play is where to start one.)
  const none = on && chapters?.length === 0;
  const games = useLiveQuery(() => (none ? db.games.orderBy('playedAt').reverse().limit(200).toArray() : NO_GAMES), [none]);
  return useMemo(() => {
    if (!on) return null;
    if (!reviews || (none && !games) || !settings.loaded || !chapters || !collections || !moves || !runs) return undefined;
    const scope = (color: Color) => scopeOf(color, chapters, collections, settings);
    const gaps = () =>
      likeliestAcross(
        COLORS.map((color) => {
          const s = scope(color);
          const run = runs.find((r) => r.repId === color);
          return { color, items: s && run && isCoverageFresh(run, s, settings) ? scopeGaps(run) : [] };
        }),
      );
    const graphOf = (color: Color) => {
      const s = scope(color);
      return s && trainingGraph(s, moves);
    };
    // (With openings to fix each day, the gaps are theirs: a new move to learn comes before any more of them.)
    const noMore = () => [];
    return openingPick(reviews.due, reviews.misses, graphOf, settings.fixesPerDay && reviews.fresh.length ? noMore : gaps) ?? openingStart(reviews.fresh, graphOf, games ?? NO_GAMES) ?? null;
  }, [on, reviews, settings, chapters, collections, moves, runs, none, games]);
}

/** The endgame drills you have progress in or that are yours: not the notes that a game was checked (one per game). */
async function endgameRows(): Promise<EndgameProgress[]> {
  const [games, practical, custom, classics] = await Promise.all([
    db.endgames.where('id').startsWith('g:').toArray(),
    db.endgames.where('id').startsWith('p:').toArray(),
    db.endgames.where('id').startsWith('c:').toArray(),
    db.endgames.bulkGet(ENDGAME_DRILLS.map((d) => d.id)),
  ]);
  return [...games, ...practical, ...custom, ...classics.filter((p): p is EndgameProgress => !!p)];
}

/** Positional: the plan due for recall the longest (the one the Positional page asks first). */
async function notePickDue(now: number): Promise<StudyPick | null> {
  for (const note of await db.structureNotes.where('due').belowOrEqual(now).sortBy('due')) {
    const pick = notePick(note);
    if (pick) return pick;
  }
  return null;
}

/** Each game's main structure, read once per game per visit to the app (a game's moves don't change). */
const heldOf = new Map<string, HeldStructure | null>();

/**
 * Your commonest structure in the Games tab's period, as Positional finds it (`on`: only when it's wanted),
 * your games read a slice at a time so Home stays responsive: undefined while they're read, null for none.
 */
function useCommonestStructure(on: boolean, range: GameRange): StudyPick | null | undefined {
  // (Your Positional project, when you've started one: its structure instead.)
  const project = useLiveQuery(async () => ((await db.kv.get(POSITIONAL_KV))?.value as PositionalState | undefined)?.project ?? null, []) ?? undefined;
  const games = useLiveQuery(async (): Promise<StoredGame[] | null> => (on ? db.games.where('playedAt').aboveOrEqual(rangeCutoff(range)).toArray() : null), [on, range]);
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (!games) return;
    let i = 0;
    let stop = false;
    const step = () => {
      if (stop) return;
      const end = Math.min(games.length, i + 60);
      for (; i < end; i++) {
        const g = games[i];
        if (!heldOf.has(g.id)) heldOf.set(g.id, gameStructures(g.sans).main ?? null);
      }
      if (i < games.length) setTimeout(step, 0);
      else setRead((n) => n + 1);
    };
    step();
    return () => {
      stop = true;
    };
  }, [games]);
  return useMemo(() => {
    if (games === undefined) return undefined;
    if (!games) return null;
    if (!games.every((g) => heldOf.has(g.id))) return undefined;
    const group = commonestStructure(games, (id) => heldOf.get(id), project);
    return (group && structurePick(group)) ?? null;
    // `read` changes once every game is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, read, project]);
}

/** Where a tap goes. */
function hrefOf(go: StudyGo): string {
  switch (go.to) {
    case 'review':
      // (Train gives the session its `t` when it opens.)
      return href('train', { rep: go.color, mode: 'review', at: go.at });
    case 'learn':
      return href('train', { rep: go.color, mode: 'learn', at: go.at });
    case 'builder':
      return href(`repertoire/${go.color}`, { line: go.line.join(' ') });
    case 'endgame':
      return endgameHref(go.id);
    case 'recall':
    case 'positional':
      return href('positional');
    case 'playout':
      return href('positional/play', { game: go.gameId, ply: String(go.ply) });
    case 'structure':
      return href('positional', { open: `${go.color}|${go.key}` });
  }
}

function todayOf({ go, ...pick }: StudyPick): TodayPosition {
  // A gap opens in the builder with the explorer up (on a phone), to find your answer.
  return { ...pick, href: hrefOf(go), ...(go.to === 'builder' ? { onClick: () => choosePhoneTab('builder', 'explorer') } : {}) };
}

/** `on`: false where only Today's counts are wanted (an exercise's top bar): nothing is read. `topic`: not your study focus but this one. */
export function useStudyPosition(on = true, topic?: 'openings'): TodayPosition | null | undefined {
  const settings = useSettings();
  // Asked again each minute (what's come due), and whenever what's read changes: as of then.
  const tick = useNow(60_000);
  const focus = settings.loaded && on ? (topic ?? studyFocusOf(settings.studyFocus)) : undefined;
  const opening = useOpeningPick(focus === 'openings', tick);
  const endgame = useLiveQuery(async () => (focus === 'endgames' ? (endgamePick(await endgameRows(), ENDGAME_DRILLS, Date.now()) ?? null) : null), [focus, tick]);
  const note = useLiveQuery(() => (focus === 'positional' ? notePickDue(Date.now()) : null), [focus, tick]);
  // A structure from your games only when no plan is due (reading your games costs more).
  const structure = useCommonestStructure(focus === 'positional' && note === null, settings.gameRange);
  const pick = focus === 'openings' ? opening : focus === 'endgames' ? endgame : focus === 'positional' ? (note === undefined ? undefined : (note ?? (structure === null ? STRUCTURE_START : structure))) : undefined;
  return useMemo(() => (pick ? todayOf(pick) : pick), [pick]);
}

/**
 * Whether Positional has something to do for you (so Home offers it): a plan of yours to recall, or a structure
 * your games in the Games tab's period reach often enough to group. undefined while it's being worked out.
 */
export function usePositionalReady(on = true): boolean | undefined {
  const settings = useSettings();
  const notes = useLiveQuery(() => (on ? anyRows(db.structureNotes) : -1), [on]);
  // (Your games are read only when there's no plan: the same reading as a Positional study focus.)
  const structure = useCommonestStructure(settings.loaded && notes === 0, settings.gameRange);
  if (notes === -1) return false;
  if (notes === undefined) return undefined;
  if (notes > 0) return true;
  return structure === undefined ? undefined : !!structure;
}
