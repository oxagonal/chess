/**
 * Study's position on Home's Today list (see lib/todayPosition): with openings as your study focus, a
 * position from your repertoire to drill or to add to; otherwise an endgame or a pawn structure (which one:
 * lib/studyPick). undefined while it's being worked out, null when there's none.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { getSettings, useSettings } from '../db/settings';
import { COLORS, loadScopeGraph, scopeOf } from '../db/scopes';
import { ENDGAME_DRILLS } from '../data/endgames';
import { useNow } from '../hooks';
import { likeliestAcross } from '../lib/byColor';
import { cardsOf } from '../lib/chapters';
import type { EndgameProgress } from '../lib/endgame';
import { rangeCutoff, type GameRange } from '../lib/gameRange';
import type { RepGraph } from '../lib/graph';
import { gameStructures, type HeldStructure } from '../lib/structureKey';
import { byPressing, commonestStructure, drillPick, endgamePick, gapPick, notePick, structurePick, studyFocusOf, type StudyGo, type StudyPick } from '../lib/studyPick';
import type { TodayPosition } from '../lib/todayPosition';
import type { StoredGame } from '../lib/types';
import { scopeGaps } from '../pages/Coverage';
import { href } from '../router';
import { isCoverageFresh } from '../services/coverage';
import { endgameHref } from '../services/exercises';
import { choosePhoneTab } from './PhoneStudio';

/**
 * Openings: the position before your move on the most pressing review that's due, among your trained
 * lines (as the due counts take them); else the likeliest gap of both colors, from their coverage runs
 * while those are up to date (as Home's Biggest gap). Nothing to read beyond the due cards while some are due.
 */
async function openingsPick(now: number): Promise<StudyPick | null> {
  const due = await db.cards.where('due').belowOrEqual(now).filter((c) => c.state !== 0).toArray();
  if (due.length) {
    const misses = new Map<string, number>();
    for (const l of await db.reviewLog.where('cardId').anyOf(due.map((c) => c.id)).toArray()) if (l.rating === 1) misses.set(l.cardId, (misses.get(l.cardId) ?? 0) + 1);
    const graphs = new Map<string, RepGraph>();
    for (const color of COLORS) {
      if (!due.some((c) => c.color === color)) continue;
      const loaded = await loadScopeGraph(color);
      if (loaded) graphs.set(color, loaded.graph);
    }
    const trained = COLORS.flatMap((color) => {
      const graph = graphs.get(color);
      return graph ? cardsOf(graph, due.filter((c) => c.color === color)) : [];
    });
    for (const card of byPressing(trained, misses)) {
      const path = graphs.get(card.color)?.pathTo(card.fromKey);
      if (path) return drillPick(card, path);
    }
  }
  const [settings, chapters, collections, runs] = await Promise.all([getSettings(), db.repertoires.toArray(), db.collections.toArray(), db.coverage.bulkGet(COLORS)]);
  const parts = COLORS.map((color, i) => {
    const scope = scopeOf(color, chapters, collections, settings);
    const run = runs[i];
    return { color, items: scope && run && isCoverageFresh(run, scope, settings) ? scopeGaps(run) : [] };
  });
  for (const gap of likeliestAcross(parts)) {
    const pick = gapPick(gap);
    if (pick) return pick;
  }
  return null;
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
    const group = commonestStructure(games, (id) => heldOf.get(id));
    return (group && structurePick(group)) ?? null;
    // `read` changes once every game is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, read]);
}

/** Where a tap goes. */
function hrefOf(go: StudyGo): string {
  switch (go.to) {
    case 'review':
      // (Train gives the session its `t` when it opens.)
      return href('train', { rep: go.color, mode: 'review', at: go.at });
    case 'builder':
      return href(`repertoire/${go.color}`, { line: go.line.join(' ') });
    case 'endgame':
      return endgameHref(go.id);
    case 'recall':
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

export function useStudyPosition(): TodayPosition | null | undefined {
  const settings = useSettings();
  // Asked again each minute (what's come due), and whenever what's read changes: as of then.
  const tick = useNow(60_000);
  const focus = settings.loaded ? studyFocusOf(settings.studyFocus) : undefined;
  const opening = useLiveQuery(() => (focus === 'openings' ? openingsPick(Date.now()) : null), [focus, tick]);
  const endgame = useLiveQuery(async () => (focus === 'endgames' ? (endgamePick(await endgameRows(), ENDGAME_DRILLS, Date.now()) ?? null) : null), [focus, tick]);
  const note = useLiveQuery(() => (focus === 'positional' ? notePickDue(Date.now()) : null), [focus, tick]);
  // A structure from your games only when no plan is due (reading your games costs more).
  const structure = useCommonestStructure(focus === 'positional' && note === null, settings.gameRange);
  const pick = focus === 'openings' ? opening : focus === 'endgames' ? endgame : focus === 'positional' ? (note === undefined ? undefined : (note ?? structure)) : undefined;
  return useMemo(() => (pick ? todayOf(pick) : pick), [pick]);
}

/**
 * Whether Positional has something to do for you (so Home offers it): a plan of yours to recall, or a structure
 * your games in the Games tab's period reach often enough to group. undefined while it's being worked out.
 */
export function usePositionalReady(): boolean | undefined {
  const settings = useSettings();
  const notes = useLiveQuery(() => db.structureNotes.limit(1).count(), []);
  // (Your games are read only when there's no plan: the same reading as a Positional study focus.)
  const structure = useCommonestStructure(settings.loaded && notes === 0, settings.gameRange);
  if (notes === undefined) return undefined;
  if (notes > 0) return true;
  return structure === undefined ? undefined : !!structure;
}
