import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, openDb } from '../db/db';
import { addLine, addMoveAt, chapterForNewLine, createRepertoire, deleteMove, deleteRepertoire, deleteUnionMove, loadGraph, mergeChapter, moveLinesTo, setMoveComment, setNoTrain, splitChapter, splitOff } from '../db/repertoire';
import { loadScopeGraph, repertoireScopeId } from '../db/scopes';
import { cardIdOf, cardsOf, catchAllName, catchAllOf, chapterConflicts, chapterForLine, chapterGap, chapterHoles, chapterPosition, chapterTerritory, chapterTrunk, entersOtherChapter, entersOtherOpening, holds, lineOwner, matchChapter, migrateCardRows, misfiledLines, nextHole, outranks, routeLine, scopeAt, trainable, unionGraph, type ChapterPart, type ClaimRules } from '../lib/chapters';
import openings from '../data/openings.json';
import { buildOpeningIndex } from '../lib/openingNames';
import { moveId, RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { playSan, START_KEY, startPos } from '../lib/chess';
import { emptyDoc, SYNC_FORMAT, upgradeSyncDoc } from '../lib/syncMerge';
import { exportBackup, importBackup } from '../services/backup';
import type { RepMove } from '../lib/types';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const keyAfter = (sans: string[]) => {
  let pos = startPos();
  let key = START_KEY;
  for (const s of sans) {
    const r = playSan(pos, s)!;
    pos = r.pos;
    key = r.key;
  }
  return key;
};

describe('cards shared by chapters', () => {
  it('gives the same move in two chapters one card, and keeps it until no chapter has the move', async () => {
    const italian = await createRepertoire('Italian', 'white');
    const ck = await createRepertoire('Caro-Kann Exchange', 'white');
    await addLine(italian.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    await addLine(ck.id, ['e4', 'c6', 'd4', 'd5', 'exd5']);
    const cards = await db.cards.toArray();
    // e4 once, Nf3, Bc4, d4, exd5.
    expect(cards.map((c) => c.san).sort()).toEqual(['Bc4', 'Nf3', 'd4', 'e4', 'exd5']);
    expect(cards.every((c) => c.color === 'white')).toBe(true);

    // Training e4 in one chapter is training it in both.
    const e4 = cardIdOf({ fromKey: START_KEY, san: 'e4' });
    await db.cards.update(e4, { reps: 3 });
    const { graph: ckGraph } = (await loadGraph(ck.id))!;
    expect(cardsOf(ckGraph, await db.cards.toArray()).find((c) => c.san === 'e4')!.reps).toBe(3);

    // Deleting e4 from the Italian keeps the card (the Caro-Kann has it); the Italian's own moves go.
    const { graph: itGraph } = (await loadGraph(italian.id))!;
    await deleteMove(italian.id, itGraph.edge(START_KEY, 'e4')!.id);
    expect((await db.cards.toArray()).map((c) => c.san).sort()).toEqual(['d4', 'e4', 'exd5']);
    await deleteRepertoire(ck.id);
    expect(await db.cards.count()).toBe(0);
  });

  it('a repertoire trains the union of its chapters, and loses a deleted chapter', async () => {
    const a = await createRepertoire('Italian', 'white');
    const b = await createRepertoire('Fantasy', 'white');
    await addLine(a.id, ['e4', 'e5', 'Nf3']);
    await addLine(b.id, ['e4', 'c6', 'd4', 'd5', 'f3']);
    await db.collections.add({ id: 'set1', name: 'Tournament', color: 'white', chapterIds: [a.id, b.id], createdAt: 1, updatedAt: 1 });
    const loaded = (await loadScopeGraph(repertoireScopeId('set1')))!;
    expect(loaded.scope.kind).toBe('repertoire');
    // e4 is in both chapters but once in the union; its id is its card's.
    expect(loaded.graph.childrenOf(START_KEY).map((m) => m.id)).toEqual([cardIdOf({ fromKey: START_KEY, san: 'e4' })]);
    expect(cardsOf(loaded.graph, await db.cards.toArray()).map((c) => c.san).sort()).toEqual(['Nf3', 'd4', 'e4', 'f3']);
    await deleteRepertoire(b.id);
    expect((await db.collections.get('set1'))!.chapterIds).toEqual([a.id]);
  });
});

describe('splitting a chapter', () => {
  it('moves lines into new chapters with their notes, keeps progress, and updates repertoires', async () => {
    const big = await createRepertoire('Black', 'black');
    await addLine(big.id, ['e4', 'c5', 'Nf3', 'e6']);
    await addLine(big.id, ['d4', 'Nf6', 'c4', 'e6']);
    await db.collections.add({ id: 's', name: 'Open', color: 'black', chapterIds: [big.id], createdAt: 1, updatedAt: 1 });
    const { graph } = (await loadGraph(big.id))!;
    const e4 = graph.edge(START_KEY, 'e4')!;
    await setMoveComment(graph.edge(e4.toKey, 'c5')!.id, 'Sicilian!');
    const c5card = cardIdOf(graph.edge(e4.toKey, 'c5')!);
    await db.cards.update(c5card, { reps: 7 });
    const ofLine = (first: string) => {
      const ids: string[] = [];
      let key = START_KEY;
      let m = graph.edge(key, first);
      while (m) {
        ids.push(m.id);
        key = m.toKey;
        m = graph.childrenOf(key)[0];
      }
      return ids;
    };
    const [sic, qp] = await splitChapter(big.id, [
      { name: 'Sicilian', moveIds: ofLine('e4') },
      { name: 'Queen pawn', moveIds: ofLine('d4') },
    ]);
    expect(await db.repertoires.get(big.id)).toBeUndefined();
    const sicGraph = (await loadGraph(sic))!.graph;
    expect(sicGraph.size).toBe(4);
    expect(sicGraph.edge(sicGraph.edge(START_KEY, 'e4')!.toKey, 'c5')!.comment).toBe('Sicilian!');
    expect((await loadGraph(qp))!.graph.size).toBe(4);
    expect((await db.cards.get(c5card))!.reps).toBe(7);
    expect(await db.cards.count()).toBe(4);
    expect((await db.collections.get('s'))!.chapterIds).toEqual([sic, qp]);
  });
});

describe('splitting a line off by hand', () => {
  it('moves the line from a move on (with the moves to it) and keeps what else reaches it', async () => {
    const ch = await createRepertoire('Sicilian', 'black');
    await addLine(ch.id, ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nc6']);
    await addLine(ch.id, ['e4', 'c5', 'c3', 'd5']);
    await db.cards.update(cardIdOf({ fromKey: keyAfter(['e4', 'c5', 'c3']), san: 'd5' }), { reps: 4 });
    const { graph } = (await loadGraph(ch.id))!;
    const c3 = graph.edge(keyAfter(['e4', 'c5']), 'c3')!;
    const alapin = await splitOff(ch.id, c3.id, { name: 'Alapin' });
    const a = (await loadGraph(alapin))!;
    expect(a.rep.name).toBe('Alapin');
    expect([...a.graph.byId.values()].map((m) => m.san).sort()).toEqual(['c3', 'c5', 'd5', 'e4']);
    const left = (await loadGraph(ch.id))!.graph;
    expect(left.edge(keyAfter(['e4', 'c5']), 'c3')).toBeUndefined();
    expect(left.size).toBe(8);
    expect((await db.cards.get(cardIdOf({ fromKey: keyAfter(['e4', 'c5', 'c3']), san: 'd5' })))!.reps).toBe(4);
    // Into an existing chapter, keeping a copy.
    const other = await createRepertoire('Open', 'black');
    const nf3 = left.edge(keyAfter(['e4', 'c5']), 'Nf3')!;
    expect(await splitOff(ch.id, nf3.id, { chapterId: other.id }, { keepCopy: true })).toBe(other.id);
    expect((await loadGraph(other.id))!.graph.size).toBe(8);
    expect((await loadGraph(ch.id))!.graph.size).toBe(8);
  });

  it('moves several replies at one position into one chapter together', async () => {
    const ch = await createRepertoire('Italian', 'white');
    for (const reply of ['Bc5 c3', 'Nf6 Ng5', 'h6 d4', 'Be7 d4', 'g6 d4']) await addLine(ch.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', ...reply.split(' ')]);
    const { graph } = (await loadGraph(ch.id))!;
    const at = keyAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    const rare = ['h6', 'Be7', 'g6'].map((san) => graph.edge(at, san)!.id);
    const id = await splitOff(ch.id, rare, { name: '' });
    expect((await loadGraph(id))!.rep.name).toBe('Italian: Other lines');
    const moved = (await loadGraph(id))!.graph;
    expect(moved.childrenOf(at).map((m) => m.san).sort()).toEqual(['Be7', 'g6', 'h6']);
    expect(moved.size).toBe(5 + 6);
    const left = (await loadGraph(ch.id))!.graph;
    expect(left.childrenOf(at).map((m) => m.san).sort()).toEqual(['Bc5', 'Nf6']);
    expect(left.size).toBe(5 + 4);
  });
});

describe('a chapter at a glance', () => {
  const g = new RepGraph('black', movesFromLines('c', 'black', ['e4 c5 c3 d5 exd5 Qxd5', 'e4 c5 c3 Nf6 e5 Nd5']));
  it('finds where it branches', () => {
    const { trunk, key } = chapterTrunk(g);
    expect(trunk.map((m) => m.san)).toEqual(['e4', 'c5', 'c3']);
    expect(key).toBe(keyAfter(['e4', 'c5', 'c3']));
    expect(chapterTrunk(new RepGraph('black', movesFromLines('c', 'black', ['e4 c5', 'd4 Nf6']))).trunk).toEqual([]);
  });
  it("finds the position that defines its opening, not the chapter's single replies after it", () => {
    const names = buildOpeningIndex(openings as [string, string, string][]);
    // A Pirc chapter that only prepares 2.d4, then plays 2...Nf6: the Pirc is 1.e4 d6.
    const pirc = new RepGraph('black', movesFromLines('p', 'black', ['e4 d6 d4 Nf6 Nc3 g6', 'e4 d6 d4 Nf6 f3 e5']));
    const pos = chapterPosition(pirc, names);
    expect(pos.moves.map((m) => m.san)).toEqual(['e4', 'd6']);
    // Without names: everything up to where it branches.
    expect(chapterPosition(pirc, undefined).moves.map((m) => m.san)).toEqual(['e4', 'd6', 'd4', 'Nf6']);
    // A Dutch chapter that also gets there by 1...e6: the Dutch is 1.d4 f5, not the shared 1.d4.
    const dutch = new RepGraph('black', movesFromLines('d', 'black', ['d4 f5 c4 Nf6 g3 e6', 'd4 e6 c4 f5 g3 Nf6', 'd4 f5 Nf3 Nf6 g3 g6']));
    expect(chapterPosition(dutch, names).moves.map((m) => m.san)).toEqual(['d4', 'f5']);
  });

  it('gives its biggest gap from the start and among games reaching it', () => {
    const cov = {
      gaps: [
        { path: ['e4', 'c5', 'c3', 'd5'], san: 'e5', prob: 0.004 },
        { path: ['e4', 'c5', 'Nf3'], san: 'x', prob: 0.2 }, // not in this chapter
      ],
      unfinished: [{ path: ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5'], prob: 0.002 }],
      probs: { [keyAfter(['e4', 'c5', 'c3'])]: 0.04 },
    };
    expect(chapterGap(g, cov)).toEqual({ sans: ['e4', 'c5', 'c3', 'd5', 'e5'], prob: 0.004, inChapter: 0.1, beyondTarget: false });
    // Rarer than the target, it still shows — from the run's sub-threshold holes.
    expect(chapterGap(g, { gaps: [], unfinished: [], minorGaps: [{ path: ['e4', 'c5', 'c3', 'd5'], san: 'Nf3', prob: 0.00125 }], probs: {}, threshold: 0.005 })).toMatchObject({ prob: 0.00125, beyondTarget: true });
    expect(chapterGap(g, { gaps: [], unfinished: [], probs: {} })).toBeUndefined();
    // A hole right after 1.e4 c5 is the business of the chapter whose opening that is, not the Alapin's.
    const early = { gaps: [{ path: ['e4', 'c5'], san: 'b3', prob: 0.01 }], unfinished: [], probs: {} };
    const open = new RepGraph('black', movesFromLines('o', 'black', ['e4 c5 Nf3 e6', 'e4 c5 d4 cxd4']));
    expect(chapterGap(g, early)).toBeUndefined();
    expect(chapterGap(open, early)?.sans).toEqual(['e4', 'c5', 'b3']);
    // All of a color's chapters: any hole in the graph, whatever its "opening".
    expect(chapterGap(g, early, undefined, undefined, true)?.sans).toEqual(['e4', 'c5', 'b3']);
  });

  it('lists its holes for Next gap, and stops at the goal', () => {
    const cov = {
      gaps: [
        { path: ['e4', 'c5', 'c3', 'd5'], san: 'e5', prob: 0.004 },
        { path: ['e4', 'c5', 'c3', 'd5'], san: 'd3', prob: 0.02 },
      ],
      unfinished: [{ path: ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5'], prob: 0.008 }],
      minorGaps: [{ path: ['e4', 'c5', 'c3', 'd5'], san: 'Nf3', prob: 0.01 }],
      probs: {},
      threshold: 0.0025,
    };
    // Those needing an answer first (likeliest first), then the rarer ones, however common.
    const holes = chapterHoles(g, cov);
    expect(holes.map((h) => [h.sans[h.sans.length - 1], h.beyondTarget])).toEqual([
      ['d3', false],
      ['Nd5', false],
      ['e5', false],
      ['Nf3', true],
    ]);
    const line = (h?: { sans: string[] }) => h?.sans.join(' ');
    // The likeliest, not where you are, not one you've been past (round again after the last).
    expect(line(nextHole(holes, [], new Set()))).toBe('e4 c5 c3 d5 d3');
    expect(line(nextHole(holes, holes[0].sans, new Set()))).toBe('e4 c5 c3 Nf6 e5 Nd5');
    expect(line(nextHole(holes, holes[1].sans, new Set([line(holes[0])!])))).toBe('e4 c5 c3 d5 e5');
    expect(line(nextHole(holes, holes[2].sans, new Set([line(holes[0])!, line(holes[1])!])))).toBe('e4 c5 c3 d5 d3');
    // Done to the goal: no next gap, however many rarer holes there are.
    expect(nextHole(holes.filter((h) => h.beyondTarget), [], new Set())).toBeUndefined();
  });
});

describe('browsing all of a color', () => {
  it('files a new line in the chapter it continues, or a new chapter named after its opening', async () => {
    const alapin = await createRepertoire('Alapin', 'black');
    await addLine(alapin.id, ['e4', 'c5', 'c3', 'd5']);
    const union = (await loadScopeGraph('black'))!.graph;
    expect(await chapterForNewLine('black', ['e4', 'c5', 'c3', 'Nf6'])).toBe(alapin.id);
    expect(union.size).toBe(4);
    const fresh = (await chapterForNewLine('black', ['d4', 'd5', 'c4', 'c6']))!;
    expect(fresh).not.toBe(alapin.id);
    expect((await db.repertoires.get(fresh))!.name).toBe('Slav Defense');
  });

  it('deletes a move from every chapter that has it', async () => {
    const a = await createRepertoire('A', 'white');
    const b = await createRepertoire('B', 'white');
    await addLine(a.id, ['e4', 'e5', 'Nf3']);
    await addLine(b.id, ['e4', 'c6', 'd4']);
    const union = (await loadScopeGraph('white'))!.graph;
    await deleteUnionMove(union.edge(START_KEY, 'e4')!);
    expect(await db.moves.count()).toBe(0);
  });
});

describe('which chapter a line belongs in', () => {
  const names = buildOpeningIndex(openings as [string, string, string][]);
  const ch = (id: string, name: string, lines: string[]) => ({ id, name, graph: new RepGraph('black', movesFromLines(id, 'black', lines)) });
  const botvinnik = ch('bot', 'Semi-Slav Defense: Botvinnik Variation', [
    'd4 d5 c4 c6 Nc3 Nf6 Nf3 e6 Bg5 dxc4',
    'Nf3 d5 d4 Nf6 c4 c6 Nc3 e6 Bg5 dxc4',
  ]);
  const other = ch('oth', 'Sicilian Defense — other lines', ['e4 c5 b3 Nc6', 'e4 c5 g3 Nc6']);
  const alapin = ch('ala', 'Sicilian Defense: Alapin Variation', ['e4 c5 c3 d5 exd5 Qxd5']);

  it("doesn't file a line in a chapter whose opening it never reaches", () => {
    // 1.Nf3 d5 2.b3: the Botvinnik reaches the Semi-Slav by 1.Nf3 d5, but this isn't the Semi-Slav.
    const r = routeLine(['Nf3', 'd5', 'b3'], [botvinnik, other, alapin], names);
    expect(r.kind).toBe('new');
    expect(r.kind === 'new' && r.name).not.toMatch(/Semi-Slav/);
  });

  it('gives a line to the most specific chapter whose opening it goes through, and asks on a tie', () => {
    expect(routeLine(['e4', 'c5', 'c3', 'Nf6'], [botvinnik, other, alapin], names)).toEqual({ kind: 'one', id: 'ala' });
    expect(routeLine(['e4', 'c5', 'Nc3'], [botvinnik, other, alapin], names)).toEqual({ kind: 'one', id: 'oth' });
    const alapin2 = ch('ala2', 'Sicilian Defense: Alapin Variation', ['e4 c5 c3 Nf6 e5 Nd5']);
    expect(routeLine(['e4', 'c5', 'c3', 'e6'], [alapin, alapin2], names)).toEqual({ kind: 'tie', ids: ['ala', 'ala2'] });
  });

  it('sends new lines of an opening to its "Other lines" chapter, and lines already in a chapter there', () => {
    const italian = ch('it', 'Italian Game', ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3']);
    // Mostly Hungarian Defense, but a catch-all is anchored at its opening, after 3.Bc4.
    const other = ch('ot', 'Italian Game: Other lines', ['e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6', 'e4 e5 Nf3 Nc6 Bc4 Be7 d4 exd4', 'e4 e5 Nf3 Nc6 Bc4 h6 d4']);
    expect(chapterPosition(other.graph, names, other.name).key).toBe(keyAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']));
    const route = (line: string) => routeLine(line.split(' '), [italian, other], names);
    expect(route('e4 e5 Nf3 Nc6 Bc4 d6 d4')).toEqual({ kind: 'one', id: 'ot' });
    expect(route('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4')).toEqual({ kind: 'one', id: 'it' });
    expect(route('e4 e5 Nf3 Nc6 Bc4 h6 d4 exd4 O-O')).toEqual({ kind: 'one', id: 'ot' });
  });

  it('names catch-alls like other chapters', () => {
    expect(catchAllName('Italian Game')).toBe('Italian Game: Other lines');
    expect(catchAllName('Sicilian Defense: Najdorf Variation')).toBe('Sicilian Defense: Najdorf Variation, Other lines');
    expect(catchAllOf('Italian Game: Other lines')).toBe('Italian Game');
    expect(catchAllOf('Sicilian Defense: Najdorf Variation, other lines')).toBe('Sicilian Defense: Najdorf Variation');
    expect(catchAllOf('Other lines')).toBe('');
    expect(catchAllOf('Sicilian Defense — other lines')).toBe('Sicilian Defense');
    expect(catchAllOf('Italian Game')).toBeUndefined();
    expect(catchAllOf('Brother lines')).toBeUndefined();
  });
});

describe('moves not to train', () => {
  it('leaves out the move and what only it leads to, from training but not from the chapter', async () => {
    const ch = await createRepertoire('Italian', 'white');
    await addLine(ch.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    // An example blunder with its refutation: 2.Qh5?? Nc6 3.Bc4 ... — and a transposition back stays.
    await addLine(ch.id, ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6']);
    const qh5 = { fromKey: keyAfter(['e4', 'e5']), san: 'Qh5' };
    await setNoTrain(qh5, true);
    const { graph } = (await loadScopeGraph('white'))!;
    expect(graph.edge(qh5.fromKey, 'Qh5')).toBeUndefined();
    expect(graph.has(keyAfter(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4']))).toBe(false);
    expect(cardsOf(graph, await db.cards.toArray()).map((c) => c.san).sort()).toEqual(['Bc4', 'Nf3', 'e4']);
    // Still in the chapter, and back with its progress when turned on again.
    expect((await loadGraph(ch.id))!.graph.edge(qh5.fromKey, 'Qh5')?.noTrain).toBe(true);
    await setNoTrain(qh5, false);
    expect((await loadScopeGraph('white'))!.graph.edge(qh5.fromKey, 'Qh5')).toBeDefined();
    expect(trainable('white', [])).toEqual([]);
  });
});

describe('merging chapters', () => {
  it('matches an incoming chapter to the existing one covering the same part of the tree', () => {
    const g = (lines: string[]) => new RepGraph('black', movesFromLines('x', 'black', lines));
    const existing = [
      { id: 'all', graph: g(['e4 c5 Nf3 e6', 'd4 Nf6 c4 e6']) }, // a catch-all, branching at the start
      { id: 'alapin', graph: g(['e4 c5 c3 d5 exd5 Qxd5', 'e4 c5 c3 Nf6 e5 Nd5']) },
      { id: 'nimzo', graph: g(['d4 Nf6 c4 e6 Nc3 Bb4']) },
    ];
    // A study chapter on the Alapin with a new sideline: the Alapin chapter, not the catch-all.
    expect(matchChapter(g(['e4 c5 c3 d5 exd5 Qxd5 d4 Nf6', 'e4 c5 c3 e6']), existing)?.id).toBe('alapin');
    expect(matchChapter(g(['d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O']), existing)?.id).toBe('nimzo');
    // Nothing on 1.c4 yet.
    expect(matchChapter(g(['c4 e5 Nc3 Nf6']), existing)).toBeUndefined();
  });

  it('merges one chapter into another, keeping notes and fixing repertoires', async () => {
    const a = await createRepertoire('Alapin 1', 'black');
    const b = await createRepertoire('Alapin 2', 'black');
    await addLine(a.id, ['e4', 'c5', 'c3', 'd5']);
    await addLine(b.id, ['e4', 'c5', 'c3', 'Nf6']);
    const { graph } = (await loadGraph(b.id))!;
    await setMoveComment(graph.edge(keyAfter(['e4', 'c5']), 'c3')!.id, 'Alapin');
    await db.collections.add({ id: 's', name: 'S', color: 'black', chapterIds: [a.id, b.id], createdAt: 1, updatedAt: 1 });
    const before = await db.cards.count();
    await mergeChapter(b.id, a.id);
    const merged = (await loadGraph(a.id))!.graph;
    expect([...merged.byId.values()].map((m) => m.san).sort()).toEqual(['Nf6', 'c3', 'c5', 'd5', 'e4']);
    expect(merged.edge(keyAfter(['e4', 'c5']), 'c3')!.comment).toBe('Alapin');
    expect(await db.repertoires.get(b.id)).toBeUndefined();
    expect((await db.collections.get('s'))!.chapterIds).toEqual([a.id]);
    expect(await db.cards.count()).toBe(before);
  });
});

describe('union graphs', () => {
  const mv = (repId: string, sans: string[], comment?: string): RepMove => {
    const before = sans.slice(0, -1);
    const san = sans[sans.length - 1];
    const fromKey = keyAfter(before);
    return { id: `${repId}|${fromKey}|${san}`, repId, fromKey, toKey: keyAfter(sans), san, uci: '', mine: before.length % 2 === 0, comment, createdAt: 1 };
  };

  it('merges chapters by position, keeping each note once, and finds the chapter a line belongs to', () => {
    const moves = [mv('it', ['e4'], 'Best by test'), mv('it', ['e4', 'e5']), mv('ck', ['e4'], 'Best by test'), mv('ck', ['e4', 'c6']), mv('ck', ['e4', 'c6', 'd4'], 'Main')];
    const g = unionGraph('white', moves);
    const e4 = g.edge(START_KEY, 'e4')!;
    expect(e4.comment).toBe('Best by test');
    expect(g.childrenOf(e4.toKey).map((m) => m.san).sort()).toEqual(['c6', 'e5']);
    expect(chapterForLine(g, ['e4', 'c6', 'd4', 'd5'])).toBe('ck');
    expect(chapterForLine(g, ['e4', 'e5', 'Nf3'])).toBe('it');
  });

  it('finds where chapters played together give you different moves', () => {
    const exchange = [mv('ex', ['e4']), mv('ex', ['e4', 'c6']), mv('ex', ['e4', 'c6', 'd4']), mv('ex', ['e4', 'c6', 'd4', 'd5']), mv('ex', ['e4', 'c6', 'd4', 'd5', 'exd5'])];
    const fantasy = [mv('fa', ['e4']), mv('fa', ['e4', 'c6']), mv('fa', ['e4', 'c6', 'd4']), mv('fa', ['e4', 'c6', 'd4', 'd5']), mv('fa', ['e4', 'c6', 'd4', 'd5', 'f3'])];
    const [c] = chapterConflicts('white', [...exchange, ...fantasy]);
    expect(c.path).toEqual(['e4', 'c6', 'd4', 'd5']);
    expect(c.options.map((o) => `${o.san}:${o.chapters.join()}`).sort()).toEqual(['exd5:ex', 'f3:fa']);
    // Two moves in one chapter is a choice you made, not a conflict.
    const both = [...exchange, mv('ex', ['e4', 'c6', 'd4', 'd5', 'f3'])];
    expect(chapterConflicts('white', both)).toEqual([]);
  });
});

describe('moving to chapters', () => {
  const k1 = keyAfter(['e4', 'c5']);
  const oldRows = () => ({
    cards: [
      // The same move in two old repertoires: the learned, more recently reviewed one wins.
      { id: `r1|${k1}|Nf3`, repId: 'r1', fromKey: k1, san: 'Nf3', state: 2, reps: 4, lastReview: 50, createdAt: 1 },
      { id: `r2|${k1}|Nf3`, repId: 'r2', fromKey: k1, san: 'Nf3', state: 0, reps: 0, createdAt: 2 },
    ],
    logs: [{ cardId: `r1|${k1}|Nf3`, repId: 'r1', rating: 3, state: 0, reviewedAt: 50, source: 'review' }],
  });

  it('turns per-repertoire cards into per-position cards', () => {
    const { cards, logs } = oldRows();
    const next = migrateCardRows(cards, logs);
    expect(next.cards).toHaveLength(1);
    expect(next.cards[0]).toMatchObject({ id: `${k1}|Nf3`, color: 'white', reps: 4 });
    expect(next.cards[0]).not.toHaveProperty('repId');
    expect(next.logs[0]).toMatchObject({ cardId: `${k1}|Nf3`, color: 'white' });
    // Already moved: unchanged.
    expect(migrateCardRows(next.cards, next.logs)).toEqual(next);
  });

  it('upgrades a database from before chapters', async () => {
    const name = `old-${Math.random()}`;
    const old = new Dexie(name);
    old.version(3).stores({
      repertoires: 'id, color',
      moves: 'id, repId, [repId+fromKey], [repId+toKey]',
      cards: 'id, repId, due, state, [repId+state]',
      reviewLog: '++id, cardId, repId, reviewedAt',
      games: 'id, playedAt, source, account, userColor',
      explorerCache: 'key, fetchedAt',
      coverage: 'repId',
      kv: 'key',
      syncState: 'key',
      players: 'id, name',
      playerGames: 'id, playerId, [playerId+source]',
    });
    const { cards, logs } = oldRows();
    await old.table('repertoires').bulkAdd([
      { id: 'r1', name: 'A', color: 'white', createdAt: 1, updatedAt: 1, oneInN: 50 },
      { id: 'r2', name: 'B', color: 'white', createdAt: 1, updatedAt: 1, oneInN: 100 },
    ]);
    await old.table('cards').bulkAdd(cards);
    await old.table('reviewLog').bulkAdd(logs);
    await old.table('coverage').add({ repId: 'r1', computedAt: 1 });
    old.close();

    const fresh = openDb(name);
    const upgraded = await fresh.cards.toArray();
    expect(upgraded.map((c) => c.id)).toEqual([`${k1}|Nf3`]);
    expect((await fresh.reviewLog.toArray())[0].cardId).toBe(`${k1}|Nf3`);
    expect(await fresh.coverage.count()).toBe(0);
    expect(((await fresh.kv.get('settings'))!.value as { scopeTargets: Record<string, number> }).scopeTargets).toEqual({ white: 100 });
    fresh.close();
    await fresh.delete();
  });

  it('upgrades a synced copy and a backup saved before chapters', async () => {
    const { cards, logs } = oldRows();
    const doc = emptyDoc(1);
    doc.format = 1;
    doc.tables.cards.rows = cards;
    doc.tables.reviewLog.rows = logs;
    doc.tables.cards.tombs = { [`r1|${k1}|e4`]: 5 };
    const up = upgradeSyncDoc(doc);
    expect(up.format).toBe(SYNC_FORMAT);
    expect(up.tables.cards.rows.map((c) => c.id)).toEqual([`${k1}|Nf3`]);
    expect(up.tables.cards.tombs).toEqual({});

    await importBackup(JSON.stringify({ app: 'chess-prep', version: 1, repertoires: [], moves: [], cards, reviewLog: logs, coverage: [{ repId: 'r1' }] }));
    expect((await db.cards.toArray()).map((c) => c.id)).toEqual([`${k1}|Nf3`]);
    expect(await db.coverage.count()).toBe(0);
    expect(JSON.parse(await exportBackup()).version).toBe(2);
  });
});

describe('a line going into another chapter', () => {
  const names = buildOpeningIndex(openings as [string, string, string][]);
  /** A line as the builder would save it: each move with the position before and after it. */
  const path = (line: string) => movesFromLines('x', 'white', [line]).map((m) => ({ fromKey: m.fromKey, key: m.toKey, san: m.san }));

  it("is caught where it goes into the other chapter's own part, not on the moves chapters share", async () => {
    const { chapterTerritory, entersOtherChapter } = await import('../lib/chapters');
    const pianissimo = new RepGraph('white', movesFromLines('p', 'white', ['e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3']));
    const t = chapterTerritory(pianissimo, names, 'Italian Game: Giuoco Pianissimo')!;
    // Its own part starts at 4.d3 (the Giuoco Piano before it is shared with other Italians).
    expect(t.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3']);
    const others = [{ id: 'p', ...t }];
    const nothing = () => false;
    // A Center Attack line shares the Giuoco Piano only: nothing to warn about.
    expect(entersOtherChapter(path('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4'), nothing, others)).toBeUndefined();
    // A Bishop's Opening line that transposes into it with 4.d3 — caught at that move.
    const hit = entersOtherChapter(path('e4 e5 Bc4 Nc6 Nf3 Bc5 d3 Nf6'), nothing, others)!;
    expect([hit.index, hit.other.id]).toEqual([6, 'p']);
    // Moves the chapter already has aren't new: no warning for them.
    expect(entersOtherChapter(path('e4 e5 Bc4 Nc6 Nf3 Bc5 d3'), () => true, others)).toBeUndefined();
  });
});

describe('a line on its way to this chapter’s opening', () => {
  const names = buildOpeningIndex(openings as [string, string, string][]);
  const path = (line: string) => movesFromLines('x', 'black', [line]).map((m) => ({ fromKey: m.fromKey, key: m.toKey, san: m.san }));

  it("stays in this chapter though it passes through a catch-all's opening (1.d4)", async () => {
    const { chapterTerritory, entersOtherChapter } = await import('../lib/chapters');
    // "Queen's Pawn Game: Other lines" starts at 1.d4 and has its own lines from there.
    const qp = new RepGraph('black', movesFromLines('q', 'black', ['d4 d5 Bf4 Nf6 e3 c5', 'd4 d5 Nf3 Nf6 Bg5 e6']));
    const t = chapterTerritory(qp, names, "Queen's Pawn Game: Other lines")!;
    expect(t.moves.map((m) => m.san)).toEqual(['d4']);
    const others = [{ id: 'q', ...t }];
    // A Semi-Slav Accepted chapter that only has the 1.c4 and 1.Nf3 move orders so far.
    const ss = new RepGraph('black', movesFromLines('s', 'black', ['c4 c6 d4 d5 Nf3 Nf6 Nc3 e6 Bg5 dxc4 e4 b5', 'Nf3 d5 d4 Nf6 c4 c6 Nc3 e6 Bg5 dxc4']));
    const own = chapterPosition(ss, names, 'Semi-Slav Defense Accepted');
    expect(own.moves.at(-1)?.san).toBe('dxc4');
    const has = (fromKey: string, san: string) => !!ss.edge(fromKey, san);
    // The 1.d4 move order, to the chapter's own opening and on: no question.
    expect(entersOtherChapter(path('d4 d5 c4 c6 Nc3 Nf6 Nf3 e6 Bg5 dxc4 e4 b5 e5 h6'), has, others, own.key)).toBeUndefined();
    // A London (1.d4 d5 2.Bf4) never gets there: still asked, at 1.d4.
    expect(entersOtherChapter(path('d4 d5 Bf4 Nf6'), has, others, own.key)?.index).toBe(0);
  });
});

describe('lines filed in the wrong chapter', () => {
  it('move to the chapter whose opening they go through, with the moves that only led there', async () => {
    const { chapterTerritory } = await import('../lib/chapters');
    const names = buildOpeningIndex(openings as [string, string, string][]);
    const qp = await createRepertoire("Queen's Pawn Game — other lines", 'black');
    const ss = await createRepertoire('Semi-Slav Defense Accepted', 'black');
    await addLine(qp.id, 'd4 d5 Bf4 Nf6 e3 c5'.split(' '));
    // Semi-Slav lines that ended up in the catch-all, by the 1.d4 move order.
    await addLine(qp.id, 'd4 d5 c4 c6 Nc3 Nf6 Nf3 e6 Bg5 dxc4 e4 b5'.split(' '));
    await addLine(qp.id, 'd4 d5 c4 c6 Nc3 Nf6 Nf3 e6 Bg5 dxc4 a4 Bb4'.split(' '));
    await addLine(ss.id, 'c4 c6 d4 d5 Nf3 Nf6 Nc3 e6 Bg5 dxc4 e4 b5 e5 h6'.split(' '));
    const g = async (id: string) => (await loadGraph(id))!.graph;
    const qpGraph = await g(qp.id);
    const own = chapterTerritory(qpGraph, names, qp.name)!;
    const theirs = chapterTerritory(await g(ss.id), names, ss.name)!;
    expect(own.keys.has(theirs.key)).toBe(true); // the catch-all has them
    await moveLinesTo(qp.id, ss.id, theirs.key, chapterPosition(qpGraph, names, qp.name).moves.map((m) => m.id));
    const lines = (graph: RepGraph) => graph.leaves().map((k) => (graph.pathTo(k) ?? []).map((m) => m.san).join(' ')).sort();
    // The catch-all keeps its London only; the Semi-Slav gets the 1.d4 move order and its lines.
    expect(lines(await g(qp.id))).toEqual(['d4 d5 Bf4 Nf6 e3 c5']);
    const after = await g(ss.id);
    expect(after.childrenOf(START_KEY).map((m) => m.san).sort()).toEqual(['c4', 'd4']);
    expect(after.childrenOf(theirs.key).map((m) => m.san).sort()).toEqual(['a4', 'e4']);
    expect(lines(after)).toHaveLength(2);
  });
});

describe('lines that get to another chapter by another move order', () => {
  const names = buildOpeningIndex(openings as [string, string, string][]);
  const after = (line: string) => keyAfter(line.split(' '));
  const chapter = (id: string, name: string, lines: string[]) => {
    const graph = new RepGraph('black', movesFromLines(id, 'black', lines));
    return { id, name, graph, ...chapterTerritory(graph, names, name)! };
  };
  // 1.Nf3 d5 2.d4 Nf6 3.c4 c6 is the Slav's 1.d4 d5 2.c4 c6 3.Nf3 Nf6.
  const zukLines = ['Nf3 d5 d4 Nf6 c4 c6 Nc3 e6', 'Nf3 d5 d4 Nf6 c4 c6 e3 Bf5', 'Nf3 d5 d4 Nf6 Bf4 c5', 'Nf3 d5 g3 Nf6 Bg2 c6'];
  const zuk = chapter('z', 'Zukertort Opening', zukLines);
  const slav = chapter('s', 'Slav Defense', ['d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5', 'd4 d5 c4 c6 Nc3 Nf6 e3 a6']);
  const exchangeOnly = chapter('x', 'Slav Defense', ['d4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6']);

  it('are found where they come in: the first position the other chapter has', () => {
    expect(misfiledLines(zuk.graph, names, zuk.name, [slav])).toEqual([{ id: 's', key: after('Nf3 d5 d4 Nf6 c4 c6') }]);
    // Not the other way round: a Zukertort is less specific than a Slav.
    expect(misfiledLines(slav.graph, names, slav.name, [zuk])).toEqual([]);
  });

  it("or, if it has none of them, at the first positions named for the other chapter's opening", () => {
    const r = misfiledLines(zuk.graph, names, zuk.name, [exchangeOnly]);
    expect(r.map((x) => x.key).sort()).toEqual([after('Nf3 d5 d4 Nf6 c4 c6 Nc3'), after('Nf3 d5 d4 Nf6 c4 c6 e3')].sort());
  });

  it('stay in a more specific chapter they pass through the other on the way to', () => {
    const botvinnik = chapter('b', 'Semi-Slav Defense: Botvinnik Variation', ['d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 dxc4 e4 b5']);
    expect(misfiledLines(botvinnik.graph, names, botvinnik.name, [slav, exchangeOnly])).toEqual([]);
  });

  it("stay where the position is still in this chapter's own opening", () => {
    // 1.e4 c5 2.c3 Nf6 3.e5 Nd5 4.d4 cxd4 is the Smith-Morra Declined's 2.d4 cxd4 3.c3 Nf6 4.e5 Nd5,
    // a deeper opening, but by name it's still an Alapin.
    const alapin = chapter('a', 'Sicilian Defense: Alapin Variation', ['e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 cxd4 d6 Nf3 Nc6']);
    const smithMorra = chapter('m', 'Sicilian Defense: Smith-Morra Gambit Declined', ['e4 c5 d4 cxd4 c3 Nf6 e5 Nd5 cxd4 d6 Nf3 Nc6']);
    expect(smithMorra.moves.length).toBeGreaterThan(alapin.moves.length);
    expect(misfiledLines(alapin.graph, names, alapin.name, [smithMorra])).toEqual([]);
    const both = [alapin, smithMorra].map(({ id, name, graph }) => ({ id, name, graph }));
    expect(routeLine('e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 cxd4 d6 Bc4'.split(' '), both, names)).toEqual({ kind: 'one', id: 'a' });
  });

  it('are filed there when added browsing a color, and asked about in a chapter', () => {
    const chapters = [zuk, slav].map(({ id, name, graph }) => ({ id, name, graph }));
    expect(routeLine('Nf3 d5 d4 Nf6 c4 c6 Qc2 dxc4'.split(' '), chapters, names)).toEqual({ kind: 'one', id: 's' });
    expect(routeLine('Nf3 d5 d4 Nf6 c4 c6 Nc3 e6'.split(' '), [zuk, exchangeOnly], names)).toEqual({ kind: 'one', id: 'x' });
    expect(routeLine('Nf3 d5 g3 Nf6 Bg2 c6 O-O'.split(' '), chapters, names)).toEqual({ kind: 'one', id: 'z' });
    // In the Zukertort chapter: a new 4.e3 line is asked about at 4.e3 (a Slav, Quiet Variation).
    const path = movesFromLines('p', 'black', ['Nf3 d5 d4 Nf6 c4 c6 e3 Bf5']).map((m) => ({ fromKey: m.fromKey, key: m.toKey, san: m.san }));
    const scope = scopeAt(names, exchangeOnly.key, exchangeOnly.name)!;
    expect(scope).toEqual({ name: 'Slav Defense', variation: false });
    expect(entersOtherOpening(path, () => false, names, undefined, [{ id: 'x', scope }])).toEqual({ index: 6, id: 'x' });
    // Umbrella names say too little to go by: a Zukertort chapter has no scope.
    expect(scopeAt(names, zuk.key, zuk.name)).toBeUndefined();
  });

  it('move there from that position, and the chapter keeps its way to it', async () => {
    const z = await createRepertoire('Zukertort Opening', 'black');
    const s = await createRepertoire('Slav Defense', 'black');
    for (const l of zukLines) await addLine(z.id, l.split(' '));
    await addLine(s.id, 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4'.split(' '));
    await setMoveComment(moveId(z.id, after('Nf3 d5 d4 Nf6 c4 c6'), 'Nc3'), 'Main line');
    const g = async (id: string) => (await loadGraph(id))!.graph;
    const at = after('Nf3 d5 d4 Nf6 c4 c6');
    await splitOff(z.id, (await g(z.id)).childrenOf(at).map((m) => m.id), { chapterId: s.id }, { withoutPath: true });
    const lines = (graph: RepGraph) => graph.leaves().map((k) => (graph.pathTo(k) ?? []).map((m) => m.san).join(' ')).sort();
    expect(lines(await g(z.id))).toEqual(['Nf3 d5 d4 Nf6 Bf4 c5', 'Nf3 d5 d4 Nf6 c4 c6', 'Nf3 d5 g3 Nf6 Bg2 c6']);
    const sg = await g(s.id);
    expect(sg.childrenOf(START_KEY).map((m) => m.san)).toEqual(['d4']);
    expect(sg.childrenOf(at).map((m) => m.san).sort()).toEqual(['Nc3', 'e3']);
    expect(sg.childrenOf(sg.edge(at, 'Nc3')!.toKey).map((m) => m.san).sort()).toEqual(['dxc4', 'e6']);
    // The note on 4.Nc3 comes along to the Slav's 4.Nc3, which had none.
    expect(sg.edge(at, 'Nc3')!.comment).toBe('Main line');
  });
});

describe('transpositions between chapters', () => {
  const names = buildOpeningIndex(openings as [string, string, string][]);
  const chapter = (id: string, name: string, lines: string[]) => {
    const graph = new RepGraph('black', movesFromLines(id, 'black', lines));
    return { id, name, graph, ...chapterTerritory(graph, names, name)! };
  };
  const path = (line: string) => movesFromLines('p', 'black', [line]).map((m) => ({ fromKey: m.fromKey, key: m.toKey, san: m.san }));
  /** The claim rules the builder uses for a chapter, against the others. */
  const rules = (self: ChapterPart, others: ChapterPart[]): ClaimRules<ChapterPart> => {
    const all = [self, ...others];
    return {
      goesOn: (k) => self.graph.childrenOf(k).length > 0,
      goesOnThere: (o, k) => o.graph.childrenOf(k).length > 0,
      holds: (o, k) => holds(o, k, all),
      outranks: (o, k) => outranks(self, o, k, names),
    };
  };
  const has = (c: ChapterPart) => (fromKey: string, san: string) => !!c.graph.edge(fromKey, san);
  // 1.Nf3 Nf6 2.c4 c6 3.d4 d5 4.g3 g6 5.Bg2 is the Slav Indian's 1.d4 Nf6 2.c4 c6 3.Nf3 d5 4.g3 g6 5.Bg2.
  const zuk = chapter('z', 'Zukertort Opening', ['Nf3 Nf6 c4 c6 d4 d5 g3 g6 Bg2 Bg7 O-O O-O', 'Nf3 d5 g3 Nf6 Bg2 c6']);
  const slav = chapter('s', 'Slav Indian', ['d4 Nf6 c4 c6 Nf3 d5 g3 g6 Bg2 Bg7 O-O O-O', 'd4 Nf6 c4 c6 Nc3 d5']);
  // A King's Indian, Fianchetto chapter whose 3...c6 line has got to 4...d5 (its gap: 5.Nf3).
  const kid = chapter('k', "King's Indian Defense: Fianchetto Variation", ['d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nf3 d6', 'd4 Nf6 c4 g6 g3 c6 Bg2 d5']);

  it('a less specific chapter (a Zukertort) never takes a Slav Indian’s positions', () => {
    expect(slav.moves).toHaveLength(4);
    expect(zuk.moves).toHaveLength(1);
    const line = path('d4 Nf6 c4 c6 Nf3 d5 g3 g6 Bg2 Bg7 O-O O-O Nbd2');
    const fresh = chapter('s2', 'Slav Indian', ['d4 Nf6 c4 c6 Nc3 d5']);
    // Before: asked at 3.Nf3, the Zukertort's 1.Nf3 Nf6 2.c4 c6 3.d4.
    expect(entersOtherChapter(line, has(fresh), [zuk], fresh.key)?.index).toBe(4);
    // Now: the Slav Indian is the more specific opening, so its line stays in it.
    expect(entersOtherChapter(line, has(fresh), [zuk], fresh.key, rules(fresh, [zuk]))).toBeUndefined();
    // …while the Zukertort's own line into it is still asked about (it belongs in the Slav Indian).
    expect(entersOtherChapter(path('Nf3 Nf6 c4 c6 d4 d5 g3 g6 Bg2 Bg7 O-O O-O Nbd2'), () => false, [slav], zuk.key, rules(zuk, [slav]))?.index).toBe(4);
  });

  it('a transposition into another specific chapter is asked about, and the move into it makes no claim of its own', () => {
    const hit = entersOtherChapter(path('d4 Nf6 c4 g6 g3 c6 Bg2 d5 Nf3 Bg7'), has(kid), [slav, zuk], kid.key, rules(kid, [slav, zuk]));
    expect([hit?.index, hit?.other.id]).toEqual([8, 's']);
    // "Continue in Slav Indian": the King's Indian keeps 5.Nf3, its way in.
    const linked = chapter('k', kid.name, ['d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nf3 d6', 'd4 Nf6 c4 g6 g3 c6 Bg2 d5 Nf3']);
    const x = keyAfter('d4 Nf6 c4 c6 Nf3 d5 g3 g6 Bg2'.split(' '));
    expect(linked.keys.has(x)).toBe(true);
    // The Slav Indian's lines from there are its own; the King's Indian only has the move in.
    expect(holds(slav, x, [slav, linked])).toBe(true);
    expect(holds(linked, x, [slav, linked])).toBe(false);
    // So a line that gets there another way isn't asked about the King's Indian…
    expect(entersOtherChapter(path('Nf3 Nf6 c4 c6 g3 d5 Bg2 g6 d4 Bg7'), has(slav), [linked], slav.key, rules(slav, [linked]))).toBeUndefined();
    // (…though the King's Indian's own 4...d5 position, which it goes on from, is its own.)
    expect(entersOtherChapter(path('d4 Nf6 c4 c6 g3 d5 Bg2 g6 Nf3'), has(slav), [linked], slav.key, rules(slav, [linked]))?.other.id).toBe('k');
    // …and going on from 5.Nf3 in the King's Indian is: its lines from there are in the Slav Indian.
    const on = entersOtherChapter(path('d4 Nf6 c4 g6 g3 c6 Bg2 d5 Nf3 Bf5'), has(linked), [slav], linked.key, rules(linked, [slav]));
    expect([on?.index, on?.other.id]).toEqual([9, 's']);
  });

  it('a hole is the chapter’s whose position it is, however the run got there, reached its own way', () => {
    // The run reached the Slav Indian's 6...O-O by 1.Nf3: 7.b3 isn't answered.
    const cov = { gaps: [{ path: 'Nf3 Nf6 c4 c6 d4 d5 g3 g6 Bg2 Bg7 O-O O-O'.split(' '), san: 'b3', prob: 0.01 }], unfinished: [], probs: {} };
    const parts = [zuk, slav, kid];
    const others = (c: ChapterPart) => parts.filter((p) => p !== c);
    expect(chapterHoles(slav.graph, cov, names, slav.name, false, others(slav)).map((h) => h.sans.join(' '))).toEqual(['d4 Nf6 c4 c6 Nf3 d5 g3 g6 Bg2 Bg7 O-O O-O b3']);
    expect(chapterHoles(zuk.graph, cov, names, zuk.name, false, others(zuk))).toEqual([]);
    expect(chapterHoles(kid.graph, cov, names, kid.name, false, others(kid))).toEqual([]);
    // Opening it from the Map or Home: the Slav Indian, its own way — even by the King's Indian's 5.Nf3.
    const linked = chapter('k', kid.name, ['d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nf3 d6', 'd4 Nf6 c4 g6 g3 c6 Bg2 d5 Nf3']);
    const chapters = [zuk, slav, linked].map(({ id, name, graph }) => ({ id, name, graph }));
    expect(lineOwner('d4 Nf6 c4 g6 g3 c6 Bg2 d5 Nf3 Bg7 O-O O-O b3'.split(' '), chapters, names)).toEqual({ id: 's', line: 'd4 Nf6 c4 c6 Nf3 d5 g3 g6 Bg2 Bg7 O-O O-O b3'.split(' ') });
    // Its gap before that (4...d5, answered now by 5.Nf3's transposition) is the King's Indian's.
    expect(lineOwner('d4 Nf6 c4 g6 g3 c6 Bg2 d5 Qc2'.split(' '), chapters, names)?.id).toBe('k');
  });
});

describe('one move added from a review', () => {
  const at = async (id: string, sans: string[]) => (await db.moves.where('[repId+fromKey]').equals([id, keyAfter(sans.slice(0, -1))]).toArray()).find((m) => m.san === sans.at(-1));

  it('goes in the chapter whose lines lead there, with your reason as its note; Undo takes it all back', async () => {
    const qg = await createRepertoire("Queen's Gambit", 'white');
    await createRepertoire('Italian', 'white').then((r) => addLine(r.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']));
    await addLine(qg.id, ['d4', 'd5', 'c4', 'e6', 'Nc3']);
    const before = await db.moves.count();
    const r = await addMoveAt('white', ['d4', 'd5', 'c4', 'e5'], 'dxe5', { note: 'Center you.' });
    if ('choose' in r) throw new Error('asked');
    expect(r.id).toBe(qg.id);
    expect((await at(qg.id, ['d4', 'd5', 'c4', 'e5']))?.san).toBe('e5');
    expect((await at(qg.id, ['d4', 'd5', 'c4', 'e5', 'dxe5']))?.comment).toBe('Center you.');
    await r.undo();
    expect(await db.moves.count()).toBe(before);
  });

  it('asks which chapter on a tie, adding nothing until one is picked', async () => {
    const names = { a: 'Vienna Game: Stanley Variation', b: 'Vienna Game: Vienna Gambit' };
    const a = await createRepertoire(names.a, 'white');
    const b = await createRepertoire(names.b, 'white');
    await addLine(a.id, ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4', 'Qh5']);
    await addLine(b.id, ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5']);
    const line = ['e4', 'e5', 'Nc3', 'Bc5'];
    const before = await db.moves.count();
    const asked = await addMoveAt('white', line, 'Nf3');
    expect(asked).toEqual({ choose: expect.arrayContaining([{ id: a.id, name: names.a }, { id: b.id, name: names.b }]) });
    expect(await db.moves.count()).toBe(before);
    expect(await addMoveAt('white', line, 'Nf3', { into: b.id })).toMatchObject({ id: b.id });
    expect(await at(b.id, [...line, 'Nf3'])).toBeDefined();
    expect(await at(a.id, [...line, 'Nf3'])).toBeUndefined();
  });

  it('keeps a note the move already had', async () => {
    const qg = await createRepertoire("Queen's Gambit", 'white');
    await addLine(qg.id, ['d4', 'd5', 'c4', 'e5', 'dxe5']);
    await setMoveComment((await at(qg.id, ['d4', 'd5', 'c4', 'e5', 'dxe5']))!.id, 'mine');
    await addMoveAt('white', ['d4', 'd5', 'c4', 'e5'], 'dxe5', { note: 'new' });
    expect((await at(qg.id, ['d4', 'd5', 'c4', 'e5', 'dxe5']))?.comment).toBe('mine');
  });
});
