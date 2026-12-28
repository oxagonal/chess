import { db, uid } from './db';
import { getSettings, type AppSettings } from './settings';
import { spacingFor } from './spacing';
import { moveId, RepGraph } from '../lib/graph';
import { toRepMove, edgesForLine } from '../lib/lines';
import { graphToPgn, pgnToEdges, type ImportedEdge } from '../lib/pgn';
import { easyAllowed, grade, gradeAhead, gradeForAnswer, newCard, Rating, State } from '../lib/srs';
import { keyOf, playSan, START_KEY, startPos, type Color } from '../lib/chess';
import type { Collection, Repertoire, RepMove, ReviewCard, ReviewSource } from '../lib/types';
import type { Grade } from 'ts-fsrs';
import { cardIdOf, catchAllName, chapterOfMoveId, lineOwner, ownWay, routeLine, sourcesOf, type LineRoute } from '../lib/chapters';
import { loadOpeningIndex } from '../lib/openingNames';
import { cleanAnnotation, type MoveAnnotation } from '../lib/annotations';
import { mergeGlyphs, mergeNote } from '../lib/mergeNotes';
import { chapterFollowed, inChapter, type ModelGame } from '../lib/modelGames';

export async function createRepertoire(name: string, color: Color): Promise<Repertoire> {
  const now = Date.now();
  const rep: Repertoire = { id: uid(), name: name.trim() || `${color === 'white' ? 'White' : 'Black'} repertoire`, color, createdAt: now, updatedAt: now };
  await db.repertoires.add(rep);
  return rep;
}

/* Repertoires: named sets of chapters of one color (stored as `collections`). */

export async function createCollection(name: string, color: Color, chapterIds: string[]): Promise<Collection> {
  const now = Date.now();
  const set: Collection = { id: uid(), name: name.trim() || 'Repertoire', color, chapterIds, createdAt: now, updatedAt: now };
  await db.collections.add(set);
  return set;
}

export async function updateCollection(id: string, patch: Partial<Pick<Collection, 'name' | 'chapterIds'>>) {
  await db.collections.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteCollection(id: string) {
  await db.transaction('rw', [db.collections, db.coverage], async () => {
    await db.collections.delete(id);
    await db.coverage.delete(`set:${id}`);
  });
}

/**
 * Split a chapter into new chapters, each given the ids of the chapter's moves it keeps (with their
 * notes). Your progress is untouched: cards belong to positions, not chapters. Unless `keepOriginal`,
 * the chapter is then deleted, and repertoires that had it get the new chapters instead.
 */
export async function splitChapter(chapterId: string, parts: { name: string; moveIds: string[] }[], opts: { keepOriginal?: boolean } = {}): Promise<string[]> {
  const ids: string[] = [];
  await db.transaction('rw', [db.repertoires, db.moves, db.cards, db.coverage, db.collections, db.modelGames], async () => {
    const chapter = await db.repertoires.get(chapterId);
    if (!chapter) throw new Error('Chapter not found');
    const moves = new Map((await db.moves.where('repId').equals(chapterId).toArray()).map((m) => [m.id, m]));
    const now = Date.now();
    const graphs: { id: string; graph: RepGraph }[] = [];
    for (const [i, part] of parts.entries()) {
      const id = uid();
      ids.push(id);
      await db.repertoires.add({ id, name: part.name.trim() || `${chapter.name} ${i + 1}`, color: chapter.color, createdAt: now, updatedAt: now, ...(chapter.oneInN ? { oneInN: chapter.oneInN } : {}) });
      const copies = part.moveIds.map((mid) => moves.get(mid)).filter((m): m is RepMove => !!m);
      await db.moves.bulkAdd(copies.map(({ modifiedAt: _m, ...m }) => ({ ...m, id: moveId(id, m.fromKey, m.san), repId: id })));
      graphs.push({ id, graph: new RepGraph(chapter.color, copies) });
    }
    if (opts.keepOriginal) return;
    // Its model games go with the new chapter whose lines each follows longest.
    await moveModelGames(chapterId, (g) => chapterFollowed(g.sans, graphs));
    await db.moves.where('repId').equals(chapterId).delete();
    await pruneCards([...moves.values()]);
    await db.coverage.delete(chapterId);
    await db.repertoires.delete(chapterId);
    await db.collections
      .filter((c) => c.chapterIds.includes(chapterId))
      .modify((c) => {
        c.chapterIds = c.chapterIds.flatMap((x) => (x === chapterId ? ids : [x]));
      });
  });
  return ids;
}

/**
 * Split lines off by hand: `startId` (a move, or several — say a few rare replies at one position)
 * and everything after it go to another chapter (a new one named `target.name`, or an existing one),
 * with the moves leading to it copied so it starts from move 1 (`withoutPath`: not, as the target
 * already gets to that position its own way). The original chapter loses what only those moves led
 * to (positions it reaches another way stay); with `keepCopy` it keeps everything. A note or symbol
 * the target's same move lacks comes along. Progress is untouched. Returns the target chapter's id.
 */
export async function splitOff(
  chapterId: string,
  startId: string | readonly string[],
  target: { name: string } | { chapterId: string },
  opts: { keepCopy?: boolean; withoutPath?: boolean } = {},
): Promise<string> {
  const startIds = typeof startId === 'string' ? [startId] : [...new Set(startId)];
  let targetId = '';
  await db.transaction('rw', [db.repertoires, db.moves, db.cards], async () => {
    const chapter = await db.repertoires.get(chapterId);
    if (!chapter) throw new Error('Chapter not found');
    const moves = await db.moves.where('repId').equals(chapterId).toArray();
    const graph = new RepGraph(chapter.color, moves);
    const starts = startIds.map((id) => graph.byId.get(id));
    if (!starts.length || starts.some((m) => !m)) throw new Error('Move not found');
    // The lines: the moves to each, the move, and everything that follows.
    const take = new Map<string, RepMove>(opts.withoutPath ? [] : starts.flatMap((start) => (graph.pathTo(start!.fromKey) ?? []).map((m) => [m.id, m] as const)));
    const stack = [...(starts as RepMove[])];
    while (stack.length) {
      const m = stack.pop()!;
      if (take.has(m.id)) continue;
      take.set(m.id, m);
      stack.push(...graph.childrenOf(m.toKey));
    }
    const now = Date.now();
    if ('chapterId' in target) {
      const t = await db.repertoires.get(target.chapterId);
      if (!t || t.color !== chapter.color) throw new Error('Pick a chapter of the same color');
      targetId = t.id;
    } else {
      targetId = uid();
      await db.repertoires.add({ id: targetId, name: target.name.trim() || (starts.length > 1 ? catchAllName(chapter.name) : `${chapter.name}${chapter.name.includes(':') ? ', ' : ': '}${starts[0]!.san}`), color: chapter.color, createdAt: now, updatedAt: now });
    }
    const copies = [...take.values()].map(({ modifiedAt: _m, ...m }) => ({ ...m, id: moveId(targetId, m.fromKey, m.san), repId: targetId }));
    const existing = await db.moves.bulkGet(copies.map((c) => c.id));
    await db.moves.bulkAdd(copies.filter((_, i) => !existing[i]));
    for (const [i, c] of copies.entries()) {
      const ex = existing[i];
      if (ex && ((c.comment && !ex.comment) || (c.glyphs?.length && !ex.glyphs?.length) || (c.plan && !ex.plan)))
        await db.moves.update(ex.id, { comment: ex.comment || c.comment, glyphs: ex.glyphs?.length ? ex.glyphs : c.glyphs, plan: ex.plan || c.plan });
    }
    await db.repertoires.update(targetId, { updatedAt: now });
    if (opts.keepCopy) return;
    // From the original: the moves and whatever only they led to.
    let rest = moves.filter((m) => !startIds.includes(m.id));
    const gone = [...startIds];
    for (;;) {
      const orphans = new RepGraph(chapter.color, rest).orphanMoves();
      if (!orphans.length) break;
      const ids = new Set(orphans.map((m) => m.id));
      gone.push(...ids);
      rest = rest.filter((m) => !ids.has(m.id));
    }
    await db.moves.bulkDelete(gone);
    await db.repertoires.update(chapterId, { updatedAt: now });
  });
  return targetId;
}

/**
 * Lines of a chapter that belong in another: they go on through that chapter's opening (`atKey`, a
 * more specific one — Semi-Slav lines in "Queen's Pawn Game: Other lines"). Moved there with the moves
 * to them, so they start from move 1, and taken out of this chapter along with the moves that only
 * led to them — not this chapter's own opening (`keep`: its moves). Progress is untouched.
 */
export async function moveLinesTo(fromId: string, intoId: string, atKey: string, keep: readonly string[] = []): Promise<void> {
  const chapter = await db.repertoires.get(fromId);
  if (!chapter) throw new Error('Chapter not found');
  const before = new RepGraph(chapter.color, await db.moves.where('repId').equals(fromId).toArray());
  const into = [...before.byId.values()].filter((m) => m.toKey === atKey).map((m) => m.id);
  if (!into.length) return;
  await splitOff(fromId, into, { chapterId: intoId });
  // What led only there now ends nowhere (a position that had moves after it and has none): out too.
  const kept = new Set(keep);
  await db.transaction('rw', [db.moves, db.repertoires], async () => {
    let rest = await db.moves.where('repId').equals(fromId).toArray();
    const gone: string[] = [];
    for (;;) {
      const g = new RepGraph(chapter.color, rest);
      const dead = new Set(rest.filter((m) => !kept.has(m.id) && !g.childrenOf(m.toKey).length && before.childrenOf(m.toKey).length > 0).map((m) => m.id));
      if (!dead.size) break;
      gone.push(...dead);
      rest = rest.filter((m) => !dead.has(m.id));
    }
    if (gone.length) {
      await db.moves.bulkDelete(gone);
      await db.repertoires.update(fromId, { updatedAt: Date.now() });
    }
  });
}

/**
 * Merge a chapter into another of the same color: its moves (with notes and symbols) join the
 * target, it's deleted, and repertoires that had it get the target instead. Progress is untouched.
 */
export async function mergeChapter(fromId: string, intoId: string) {
  if (fromId === intoId) return;
  await db.transaction('rw', [db.repertoires, db.moves, db.cards, db.coverage, db.collections, db.modelGames], async () => {
    const [from, into] = await Promise.all([db.repertoires.get(fromId), db.repertoires.get(intoId)]);
    if (!from || !into) throw new Error('Chapter not found');
    if (from.color !== into.color) throw new Error("Chapters of different colors can't be merged");
    const moves = await db.moves.where('repId').equals(fromId).toArray();
    const copies = moves.map(({ modifiedAt: _m, ...m }) => ({ ...m, id: moveId(intoId, m.fromKey, m.san), repId: intoId }));
    const have = await db.moves.bulkGet(copies.map((c) => c.id));
    const add: RepMove[] = [];
    for (const [i, c] of copies.entries()) {
      const ex = have[i];
      if (!ex) add.push(c);
      else if ((c.comment && !ex.comment) || (c.glyphs?.length && !ex.glyphs?.length) || (c.plan && !ex.plan))
        await db.moves.update(ex.id, { comment: ex.comment || c.comment, glyphs: ex.glyphs?.length ? ex.glyphs : c.glyphs, plan: ex.plan || c.plan });
    }
    await db.moves.bulkAdd(add);
    await db.moves.where('repId').equals(fromId).delete();
    await db.coverage.delete(fromId);
    await moveModelGames(fromId, () => intoId);
    await db.repertoires.delete(fromId);
    await db.repertoires.update(intoId, { updatedAt: Date.now() });
    await db.collections
      .filter((c) => c.chapterIds.includes(fromId))
      .modify((c) => {
        c.chapterIds = [...new Set(c.chapterIds.map((x) => (x === fromId ? intoId : x)))];
      });
  });
}

/** Which chapter of a color a line belongs in (see routeLine): one, a tie to choose from, or a new one. */
export async function routeNewLine(color: Color, sans: readonly string[]): Promise<LineRoute> {
  const { chapters, names } = await colorChapters(color);
  return routeLine(sans, chapters, names);
}

async function colorChapters(color: Color) {
  const [reps, names] = await Promise.all([db.repertoires.where('color').equals(color).toArray(), loadOpeningIndex().catch(() => undefined)]);
  const moves = reps.length ? await db.moves.where('repId').anyOf(reps.map((r) => r.id)).toArray() : [];
  const chapters = reps.map((r) => ({ id: r.id, name: r.name, graph: new RepGraph(color, moves.filter((m) => m.repId === r.id)) }));
  return { chapters, names };
}

/**
 * Where a line added while browsing all of a color's chapters goes (see routeLine). On a tie,
 * `choose` asks you (undefined: cancelled); a line no chapter claims gets a new chapter, named after
 * its opening.
 */
export async function chapterForNewLine(color: Color, sans: readonly string[], choose?: (ids: string[]) => Promise<string | undefined>): Promise<string | undefined> {
  const r = await routeNewLine(color, sans);
  if (r.kind === 'one') return r.id;
  if (r.kind === 'tie') return choose ? choose(r.ids) : r.ids[0];
  return (await createRepertoire(r.name || `${color === 'white' ? 'White' : 'Black'}: 1.${sans[0] ?? ''}`, color)).id;
}

/**
 * Where to open a line to work on it (a gap to answer, a game's position): the chapter it clearly
 * belongs in, or — on a tie, or when no chapter has it yet — all of the color's chapters, where
 * adding a move asks or starts the right chapter.
 */
export async function lineTarget(color: Color, sans: readonly string[]): Promise<string> {
  return (await gapTarget(color, sans)).id;
}

/**
 * Where to open a gap (or any line) to answer it: the chapter whose own lines the position is in, by
 * position (lineOwner), and that chapter's own way to it — so a Slav position the coverage run reached
 * by 1.Nf3 opens in your Slav chapter, by its own moves. Else as lineTarget, along the line as your
 * chapters get there (ownWay).
 */
export async function gapTarget(color: Color, sans: readonly string[]): Promise<{ id: string; line: string[] }> {
  const { chapters, names } = await colorChapters(color);
  const owner = lineOwner(sans, chapters, names);
  if (owner) return owner;
  const r = routeLine(sans, chapters, names);
  const graphs = chapters.map((c) => c.graph);
  if (r.kind !== 'one') return { id: color, line: ownWay(sans, graphs) };
  return { id: r.id, line: ownWay(sans, chapters.filter((c) => c.id === r.id).map((c) => c.graph)) };
}

/** A chapter to choose from, when a move could go in more than one. */
export interface ChapterChoice {
  id: string;
  name: string;
}

/**
 * Add one move of yours after `sans`, where you are (a game's review): in the chapter whose lines lead there, with
 * `note` as its comment. On a tie it says which chapters could take it (`choose`), to call again with the one picked
 * (`into`); a line none of them has starts its own, named after its opening. `undo` takes back what was added.
 */
export async function addMoveAt(
  color: Color,
  sans: readonly string[],
  san: string,
  { note, into }: { note?: string; into?: string } = {},
): Promise<{ id: string; undo: () => Promise<void> } | { choose: ChapterChoice[] }> {
  const target = await gapTarget(color, sans);
  const { line } = target;
  let { id } = target;
  if (into) id = into;
  else if (id === color) {
    const r = await routeNewLine(color, sans);
    if (r.kind === 'tie') {
      const reps = await db.repertoires.bulkGet(r.ids);
      return { choose: reps.flatMap((x) => (x ? [{ id: x.id, name: x.name }] : [])) };
    }
    id = (await chapterForNewLine(color, sans))!;
  }
  const { undo } = await addLine(id, [...line, san]);
  if (note) {
    let pos = startPos();
    for (const m of line) pos = playSan(pos, m)?.pos ?? pos;
    const m = await db.moves.where('[repId+fromKey]').equals([id, keyOf(pos)]).filter((x) => x.san === san).first();
    if (m && !m.comment?.trim()) await setMoveComment(m.id, note);
  }
  return { id, undo };
}

/** Delete a move of a union graph: from every chapter that has it (with what only it led to there). */
export async function deleteUnionMove(move: RepMove): Promise<number> {
  let n = 0;
  for (const id of sourcesOf(move)) n += await deleteMove(chapterOfMoveId(id), id);
  return n;
}

/**
 * Mark a move of yours not to train (or to train again), in every chapter that has it — it's the same
 * move, and one card. Its card (your progress) is kept, so turning it back on loses nothing.
 */
export async function setNoTrain(move: { fromKey: string; san: string }, off: boolean) {
  await db.moves
    .where('fromKey')
    .equals(move.fromKey)
    .filter((m) => m.san === move.san && m.mine)
    .modify((m) => {
      if (off) m.noTrain = true;
      else delete m.noTrain;
    });
}

/**
 * Mark a move as the start of a sharp line — prepared deeper than the coverage goal from there on (see
 * coverage DEEPER) — or not, in every chapter that has it (it's the same move).
 */
export async function setDeeper(move: { fromKey: string; san: string }, on: boolean) {
  await db.transaction('rw', [db.moves, db.repertoires], async () => {
    const moves = await db.moves.where('fromKey').equals(move.fromKey).filter((m) => m.san === move.san).toArray();
    await db.moves.bulkPut(moves.map(({ deeper: _d, ...m }) => (on ? { ...m, deeper: true } : m)));
    // What needs an answer changes: the chapters' coverage runs are out of date.
    const now = Date.now();
    for (const repId of new Set(moves.map((m) => m.repId))) await db.repertoires.update(repId, { updatedAt: now });
  });
}

/**
 * How often you play a move of yours where you have others too (see RepMove.share), or `undefined`
 * for an even split — in every chapter that has it (it's the same move).
 */
export async function setShare(move: { fromKey: string; san: string }, share: number | undefined) {
  await db.transaction('rw', [db.moves, db.repertoires], async () => {
    const moves = await db.moves.where('fromKey').equals(move.fromKey).filter((m) => m.san === move.san && m.mine).toArray();
    await db.moves.bulkPut(moves.map(({ share: _s, ...m }) => (share !== undefined ? { ...m, share } : m)));
    // How often positions come up changes: the chapters' coverage runs are out of date.
    const now = Date.now();
    for (const repId of new Set(moves.map((m) => m.repId))) await db.repertoires.update(repId, { updatedAt: now });
  });
}

/**
 * Mark a move of yours as played on purpose though the engine prefers another (see RepMove.onPurpose),
 * or not, in every chapter that has it (it's the same move). Nothing else changes, so coverage stays.
 */
export async function setOnPurpose(move: { fromKey: string; san: string }, on: boolean) {
  await db.moves
    .where('fromKey')
    .equals(move.fromKey)
    .filter((m) => m.san === move.san && m.mine)
    .modify((m) => {
      if (on) m.onPurpose = true;
      else delete m.onPurpose;
    });
}

export async function renameRepertoire(id: string, name: string) {
  await db.repertoires.update(id, { name, updatedAt: Date.now() });
}

/**
 * Sets the repertoire's coverage target (1 in N games). Leaves updatedAt alone: the moves haven't
 * changed, and a stored coverage result already goes stale when its threshold differs.
 */
export async function setRepertoireTarget(id: string, oneInN: number) {
  await db.repertoires.update(id, { oneInN });
}

/**
 * Delete a chapter. Cards (your progress) go only for moves no other chapter has; the review log
 * stays (it's history, and other chapters' cards share it).
 */
export async function deleteRepertoire(id: string) {
  await db.transaction('rw', [db.repertoires, db.moves, db.cards, db.coverage, db.collections, db.modelGames], async () => {
    const moves = await db.moves.where('repId').equals(id).toArray();
    await db.moves.where('repId').equals(id).delete();
    await pruneCards(moves);
    await db.coverage.delete(id);
    await db.modelGames.where('chapterId').equals(id).delete();
    await db.repertoires.delete(id);
    // Out of the repertoires that had it.
    await db.collections
      .filter((c) => c.chapterIds.includes(id))
      .modify((c) => {
        c.chapterIds = c.chapterIds.filter((x) => x !== id);
      });
  });
}

/**
 * A chapter's model games, to the chapter `to` picks for each (merging, splitting), with what you wrote
 * about them; a game the target already has keeps the target's copy, taking a plan only this one has.
 * (In a transaction with db.modelGames.)
 */
async function moveModelGames(fromId: string, to: (g: ModelGame) => string | undefined) {
  const games = await db.modelGames.where('chapterId').equals(fromId).toArray();
  for (const g of games) {
    const target = to(g);
    if (!target || target === fromId) continue;
    const moved = inChapter(g, target);
    const there = await db.modelGames.get(moved.id);
    if (!there) await db.modelGames.add(moved);
    else if (!there.plan && moved.plan) await db.modelGames.update(there.id, { plan: moved.plan });
  }
  await db.modelGames.where('chapterId').equals(fromId).delete();
}

/** After moves were deleted: drop the cards of those moves that no chapter has any more. */
async function pruneCards(deleted: readonly RepMove[]) {
  const mine = deleted.filter((m) => m.mine);
  if (!mine.length) return;
  const still = await db.moves.where('fromKey').anyOf([...new Set(mine.map((m) => m.fromKey))]).toArray();
  const kept = new Set(still.filter((m) => m.mine).map(cardIdOf));
  await db.cards.bulkDelete([...new Set(mine.map(cardIdOf))].filter((id) => !kept.has(id)));
}

export async function loadGraph(repId: string): Promise<{ rep: Repertoire; graph: RepGraph } | undefined> {
  const rep = await db.repertoires.get(repId);
  if (!rep) return undefined;
  const moves = await db.moves.where('repId').equals(repId).toArray();
  return { rep, graph: new RepGraph(rep.color, moves) };
}

/**
 * Add edges to a chapter (existing ones are kept; empty notes and symbols get filled in). A new move
 * of yours gets a fresh spaced-repetition card — unless another chapter already has that move, in
 * which case it shares that card (and what you've learned of it).
 */
/**
 * `known`: you already know these moves (Play from memory) — your cards start as learned (graded
 * Easy now), so they skip Learn and go straight into normal reviews.
 */
export async function addEdges(repId: string, edges: ImportedEdge[], opts: { known?: boolean } = {}): Promise<{ added: number; mineAdded: number; undo: () => Promise<void> }> {
  const rep = await db.repertoires.get(repId);
  if (!rep) throw new Error('Repertoire not found');
  const now = Date.now();
  let added: string[] = [];
  let mineAdded = 0;
  await db.transaction('rw', [db.moves, db.cards, db.repertoires], async () => {
    const candidates = edges.map((e, i) => toRepMove(repId, rep.color, e, now + i));
    const existing = await db.moves.bulkGet(candidates.map((m) => m.id));
    const mineIds = [...new Set(candidates.filter((m) => m.mine).map(cardIdOf))];
    const haveCard = new Set((await db.cards.bulkGet(mineIds)).filter((c): c is ReviewCard => !!c).map((c) => c.id));
    const toAdd: RepMove[] = [];
    const seen = new Set<string>();
    const cards: ReviewCard[] = [];
    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      const ex = existing[i];
      if (ex) {
        if ((m.comment && !ex.comment) || (m.glyphs?.length && !ex.glyphs?.length) || (m.plan && !ex.plan))
          await db.moves.update(ex.id, { comment: ex.comment || m.comment, glyphs: ex.glyphs?.length ? ex.glyphs : m.glyphs, plan: ex.plan || m.plan });
        continue;
      }
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      toAdd.push(m);
      if (m.mine && !haveCard.has(cardIdOf(m))) {
        haveCard.add(cardIdOf(m));
        const c = newCard({ id: cardIdOf(m), color: rep.color, fromKey: m.fromKey, san: m.san }, now);
        cards.push(opts.known ? grade(c, Rating.Easy, undefined, now) : c);
      }
    }
    await db.moves.bulkAdd(toAdd);
    await db.cards.bulkPut(cards);
    added = toAdd.map((m) => m.id);
    mineAdded = cards.length;
    if (added.length) await db.repertoires.update(repId, { updatedAt: now });
  });
  return {
    added: added.length,
    mineAdded,
    /** Takes back what was added (deleting the first takes the ones after it along). */
    undo: async () => {
      for (const id of added) if (await db.moves.get(id)) await deleteMove(repId, id);
    },
  };
}

export async function addLine(repId: string, sans: string[], startKey: string = START_KEY) {
  const edges = edgesForLine(sans, startKey);
  if (!edges) throw new Error('Illegal move in line');
  return addEdges(repId, edges);
}

/** Delete a move and everything that is only reachable through it. Returns number of moves removed. */
export async function deleteMove(repId: string, id: string): Promise<number> {
  let removed = 0;
  await db.transaction('rw', [db.moves, db.cards, db.repertoires], async () => {
    const rep = await db.repertoires.get(repId);
    if (!rep) return;
    const all = await db.moves.where('repId').equals(repId).toArray();
    let moves = all.filter((m) => m.id !== id);
    const doomed = [id];
    // Repeatedly drop moves whose origin became unreachable.
    for (;;) {
      const orphans = new RepGraph(rep.color, moves).orphanMoves();
      if (!orphans.length) break;
      const ids = new Set(orphans.map((m) => m.id));
      doomed.push(...ids);
      moves = moves.filter((m) => !ids.has(m.id));
    }
    await db.moves.bulkDelete(doomed);
    const gone = new Set(doomed);
    await pruneCards(all.filter((m) => gone.has(m.id)));
    await db.repertoires.update(repId, { updatedAt: Date.now() });
    removed = doomed.length;
  });
  return removed;
}

export async function setMoveComment(id: string, comment: string) {
  await db.moves.update(id, { comment: comment.trim() || undefined });
}

/** A move's plan (for the position after it); empty clears it. Writing one settles "still applies". */
export async function setMovePlan(id: string, plan: string) {
  const text = plan.trim();
  await db.moves.update(id, text ? { plan: text, planStill: undefined } : { plan: undefined });
}

/** At a line's end: the plan further back still applies here (or, `false`, no longer). */
export async function setPlanStill(ids: readonly string[], still: boolean) {
  await db.transaction('rw', db.moves, async () => {
    for (const id of ids) await db.moves.update(id, { planStill: still || undefined });
  });
}

/** Save a move's symbols and comment together (the right-click annotation menu). */
export async function setMoveAnnotation(id: string, a: MoveAnnotation | undefined) {
  const clean = cleanAnnotation(a);
  await db.moves.update(id, { comment: clean?.comment, glyphs: clean?.glyphs });
}

/**
 * Notes and symbols for moves (a line pasted from a course): on every chapter of the color that has
 * the move, after any note already there (mergeNote, mergeGlyphs). How many moves got something.
 */
export async function addMoveNotes(color: Color, notes: readonly { fromKey: string; san: string; note?: string; glyphs?: string[] }[]): Promise<number> {
  const chapters = new Set((await db.repertoires.where('color').equals(color).toArray()).map((r) => r.id));
  let changed = 0;
  await db.transaction('rw', db.moves, async () => {
    for (const n of notes) {
      if (!n.note?.trim() && !n.glyphs?.length) continue;
      const copies = (await db.moves.where('fromKey').equals(n.fromKey).toArray()).filter((m) => m.san === n.san && chapters.has(m.repId));
      let any = false;
      for (const m of copies) {
        const comment = mergeNote(m.comment, n.note);
        const glyphs = mergeGlyphs(m.glyphs, n.glyphs);
        if (comment === (m.comment?.trim() || undefined) && (glyphs ?? []).join() === (m.glyphs ?? []).join()) continue;
        await db.moves.update(m.id, { comment, glyphs });
        any = true;
      }
      if (any) changed++;
    }
  });
  return changed;
}

export async function importPgn(repId: string, pgn: string) {
  const loaded = await loadGraph(repId);
  if (!loaded) throw new Error('Repertoire not found');
  const result = pgnToEdges(pgn, loaded.graph.reachableKeys());
  const { added, mineAdded } = await addEdges(repId, result.edges);
  return { ...result, added, mineAdded };
}

export async function exportPgn(repId: string): Promise<string> {
  const loaded = await loadGraph(repId);
  if (!loaded) throw new Error('Repertoire not found');
  return graphToPgn(loaded.graph, {
    Event: loaded.rep.name,
    Orientation: loaded.rep.color,
  });
}

/** Whether the connected Lichess account lets us read its studies (private and unlisted ones too). */
export function canReadStudies(s: Pick<AppSettings, 'lichessToken' | 'lichessScopes'>): boolean {
  return !!s.lichessToken && s.lichessScopes.split(/\s+/).includes('study:read');
}

async function lichessHeaders(): Promise<HeadersInit> {
  const s = await getSettings();
  return s.lichessToken ? { Authorization: `Bearer ${s.lichessToken}` } : {};
}

/**
 * Fetch a Lichess study (all chapters) as PGN. Accepts a study or chapter URL or bare id. Sent with
 * your Lichess login, so your private and unlisted studies come through too.
 */
export async function fetchLichessStudy(urlOrId: string): Promise<string> {
  const m = urlOrId.match(/(?:study\/)?([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/);
  if (!m) throw new Error('Could not find a study id in that URL');
  const [, studyId, chapterId] = m;
  const url = chapterId
    ? `https://lichess.org/api/study/${studyId}/${chapterId}.pgn?comments=true&variations=true&clocks=false`
    : `https://lichess.org/api/study/${studyId}.pgn?comments=true&variations=true&clocks=false`;
  const res = await fetch(url, { headers: await lichessHeaders() });
  if (res.ok) return res.text();
  if (res.status === 404 || res.status === 403 || res.status === 401) {
    const s = await getSettings();
    throw new Error(
      canReadStudies(s)
        ? 'Study not found — check the link, and that your connected Lichess account can see it.'
        : s.lichessToken
          ? 'Study not found or private — reconnect Lichess (allowing it to read your studies) to import private and unlisted ones.'
          : 'Study not found or private — connect Lichess to import your private and unlisted studies.',
    );
  }
  throw new Error(`Lichess returned HTTP ${res.status}`);
}

export interface LichessStudyInfo {
  id: string;
  name: string;
  updatedAt: number;
}

/** Your own Lichess studies (private and unlisted included), most recently changed first. */
export async function listMyStudies(): Promise<LichessStudyInfo[]> {
  const s = await getSettings();
  if (!s.lichessAccount) throw new Error('Connect Lichess first.');
  const res = await fetch(`https://lichess.org/api/study/by/${encodeURIComponent(s.lichessAccount)}`, { headers: await lichessHeaders() });
  if (!res.ok) throw new Error(res.status === 401 ? 'Your Lichess connection has expired — reconnect Lichess.' : `Lichess returned HTTP ${res.status}`);
  const out: LichessStudyInfo[] = [];
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line) as { id?: string; name?: string; updatedAt?: number; createdAt?: number };
      if (j.id) out.push({ id: j.id, name: j.name ?? j.id, updatedAt: j.updatedAt ?? j.createdAt ?? 0 });
    } catch {
      /* skip a malformed line */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Where moves answered right in a session's missed-positions round are kept (kv; synced). */
export const RIGHT_AGAIN_KEY = 'rightAgain';

/**
 * A move answered right again in a session's missed-positions round, which isn't graded (the miss
 * was): kept with the time, so a move you forgot in a game and then got right counts as dealt with
 * in From your games. Entries older than three months are dropped.
 */
export async function markRightAgain(cardId: string): Promise<void> {
  const row = await db.kv.get(RIGHT_AGAIN_KEY);
  const now = Date.now();
  const map: Record<string, number> = {};
  for (const [k, t] of Object.entries((row?.value as Record<string, number> | undefined) ?? {})) if (now - t < 90 * 86_400_000) map[k] = t;
  map[cardId] = now;
  await db.kv.put({ key: RIGHT_AGAIN_KEY, value: map });
}

/** Grade a card and append to the review log. */
/** `ahead`: a drill — a correct answer before the move is due restarts its interval rather than growing it (see gradeAhead). */
export async function gradeCard(
  cardId: string,
  rating: Grade,
  source: ReviewSource,
  gameId?: string,
  opts: { ahead?: boolean } = {},
): Promise<ReviewCard | undefined> {
  const spacing = await spacingFor(await getSettings());
  return db.transaction('rw', [db.cards, db.reviewLog], async () => {
    const card = await db.cards.get(cardId);
    if (!card) return undefined;
    const now = Date.now();
    const srs = spacing(card);
    const next = opts.ahead ? gradeAhead(card, rating, srs, now) : grade(card, rating, srs, now);
    await db.cards.put(next);
    await db.reviewLog.add({ cardId, color: card.color, rating, state: card.state, reviewedAt: now, source, gameId });
    return next;
  });
}

/**
 * Grade a trainer answer: from whether you missed and how long you took (the answer timer), with Easy
 * only where easyAllowed says so — read here from the card and its last answer, so the grade the
 * trainer shows is the one saved.
 */
export async function gradeAnswer(
  cardId: string,
  answer: { missed: boolean; ms?: number; limitMs?: number },
  source: ReviewSource,
  opts: { ahead?: boolean } = {},
): Promise<{ card?: ReviewCard; rating: Grade }> {
  const card = await db.cards.get(cardId);
  const last = await db.reviewLog.where('cardId').equals(cardId).last();
  const rating = gradeForAnswer(answer.missed, answer.ms, answer.limitMs, !!card && easyAllowed(card, last?.rating));
  return { card: await gradeCard(cardId, rating, source, undefined, opts), rating };
}

/**
 * Count moves you never learned as learned: you've shown you know them (played them right in a review
 * line). Graded like Play from memory's known moves (Easy, straight into reviews), and not logged as
 * learned today, so they don't use up the day's new moves. Only new cards change; returns how many.
 */
export async function markKnown(cardIds: readonly string[]): Promise<number> {
  const spacing = await spacingFor(await getSettings());
  return db.transaction('rw', db.cards, async () => {
    const now = Date.now();
    const cards = (await db.cards.bulkGet([...new Set(cardIds)])).filter((c): c is ReviewCard => !!c && c.state === State.New);
    await db.cards.bulkPut(cards.map((c) => grade(c, Rating.Easy, spacing(c), now)));
    return cards.length;
  });
}

/** Make cards due right now (e.g. after forgetting them in a real game). */
export async function markForgotten(cardIds: string[], gameId?: string) {
  for (const id of cardIds) {
    const card = await db.cards.get(id);
    if (!card) continue;
    if (card.state === 0) continue; // never learned: nothing to forget, it's still in the learn queue
    await gradeCard(id, Rating.Again, 'game', gameId);
    // Relearning would normally wait a few minutes; a move forgotten over the board should be drilled now.
    await db.cards.update(id, { due: Date.now() });
  }
}

/** Forget what you've learned of a chapter's moves (shared cards too: they're the same moves). */
export async function resetCards(repId: string) {
  const moves = await db.moves.where('repId').equals(repId).toArray();
  const cards = (await db.cards.bulkGet([...new Set(moves.filter((m) => m.mine).map(cardIdOf))])).filter((c): c is ReviewCard => !!c);
  const now = Date.now();
  await db.cards.bulkPut(cards.map((c) => newCard({ id: c.id, color: c.color, fromKey: c.fromKey, san: c.san }, now)));
}
