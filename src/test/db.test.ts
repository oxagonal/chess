import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { addLine, createRepertoire, deleteMove, exportPgn, gradeCard, importPgn, loadGraph, markForgotten, setMoveAnnotation } from '../db/repertoire';
import { Rating } from '../lib/srs';
import { importBackup, exportBackup } from '../services/backup';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('repertoire annotations', () => {
  it('saves symbols and a note on a move, clears them, and carries symbols through PGN', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3']);
    const nf3 = (await db.moves.toArray()).find((m) => m.san === 'Nf3')!;
    await setMoveAnnotation(nf3.id, { glyphs: ['±', '!?'], comment: '  main line ' });
    expect(await db.moves.get(nf3.id)).toMatchObject({ glyphs: ['!?', '±'], comment: 'main line' });

    const pgn = await exportPgn(rep.id);
    expect(pgn).toContain('Nf3 $5 $16');
    const other = await createRepertoire('W2', 'white');
    await importPgn(other.id, pgn);
    const back = (await db.moves.where('repId').equals(other.id).toArray()).find((m) => m.san === 'Nf3')!;
    expect(back).toMatchObject({ glyphs: ['!?', '±'], comment: 'main line' });

    await setMoveAnnotation(nf3.id, undefined);
    const cleared = (await db.moves.get(nf3.id))!;
    expect(cleared.glyphs).toBeUndefined();
    expect(cleared.comment).toBeUndefined();
  });
});

describe('repertoire persistence', () => {
  it('takes back just what a line added: the moves you had, and their cards, stay', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3']);
    const had = (await db.moves.toArray()).map((m) => m.id).sort();
    const cards = (await db.cards.toArray()).map((c) => c.id).sort();
    const { added, mineAdded, undo } = await addLine(rep.id, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']);
    expect([added, mineAdded]).toEqual([4, 2]);
    await undo();
    expect((await db.moves.toArray()).map((m) => m.id).sort()).toEqual(had);
    expect((await db.cards.toArray()).map((c) => c.id).sort()).toEqual(cards);
  });

  it('adds lines, creates cards only for your moves, and prunes on delete', async () => {
    const rep = await createRepertoire('Sicilian', 'black');
    await addLine(rep.id, ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']);
    await addLine(rep.id, ['e4', 'c5', 'Nc3', 'Nc6']);
    expect(await db.moves.count()).toBe(8);
    const cards = await db.cards.toArray();
    expect(cards.map((c) => c.san).sort()).toEqual(['Nc6', 'c5', 'cxd4', 'd6']);

    const { graph } = (await loadGraph(rep.id))!;
    const nf3 = [...graph.byId.values()].find((m) => m.san === 'Nf3')!;
    const removed = await deleteMove(rep.id, nf3.id);
    expect(removed).toBe(4); // Nf3 d6 d4 cxd4
    expect((await db.cards.toArray()).map((c) => c.san).sort()).toEqual(['Nc6', 'c5']);
  });

  it('keeps transposed positions alive when one path is deleted', async () => {
    const rep = await createRepertoire('QGD', 'black');
    await addLine(rep.id, ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6']);
    await addLine(rep.id, ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'd5', 'Bg5', 'Be7']);
    const { graph } = (await loadGraph(rep.id))!;
    const firstNf6 = [...graph.byId.values()].find((m) => m.san === 'Nf6' && m.fromKey.startsWith('rnbqkbnr/ppp2ppp'))!;
    await deleteMove(rep.id, firstNf6.id);
    const after = (await loadGraph(rep.id))!.graph;
    expect([...after.byId.values()].some((m) => m.san === 'Be7')).toBe(true);
  });

  it('imports and exports PGN', async () => {
    const rep = await createRepertoire('W', 'white');
    const r = await importPgn(rep.id, '1. e4 e5 (1... c5 2. c3 {Alapin}) 2. Nf3 *');
    expect(r.added).toBe(5);
    expect(r.mineAdded).toBe(3);
    const pgn = await exportPgn(rep.id);
    expect(pgn).toContain('Alapin');
    expect(pgn).toMatch(/1\. e4 e5 \( 1\.\.\. c5 2\. c3 \{ Alapin \} \) 2\. Nf3/);
  });

  it('grades cards and marks forgotten prep', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4']);
    const [card] = await db.cards.toArray();
    await markForgotten([card.id]); // still new → ignored
    expect((await db.cards.get(card.id))!.lapses).toBe(0);
    await gradeCard(card.id, Rating.Good, 'learn');
    for (let i = 0; i < 3; i++) await gradeCard(card.id, Rating.Good, 'review');
    await markForgotten([card.id], 'g1');
    const after = (await db.cards.get(card.id))!;
    expect(after.lapses).toBe(1);
    expect((await db.reviewLog.toArray()).filter((l) => l.source === 'game')).toHaveLength(1);
  });

  it('round-trips a backup', async () => {
    const rep = await createRepertoire('W', 'white');
    await addLine(rep.id, ['e4', 'e5', 'Nf3']);
    const json = await exportBackup();
    await Promise.all(db.tables.map((t) => t.clear()));
    await importBackup(json);
    expect(await db.moves.count()).toBe(3);
    expect(await db.cards.count()).toBe(2);
  });

  it('keeps the Lichess login out of backups and on this device across a restore', async () => {
    const { getSettings, updateSettings } = await import('../db/settings');
    await updateSettings({ lichessToken: 'lio_old', lichessAccount: 'me', rating: 1700 });
    const json = await exportBackup();
    expect(json).not.toContain('lio_old');

    await updateSettings({ lichessToken: 'lio_new', lichessAccount: 'me2', rating: 1200 });
    await importBackup(json);
    const s = await getSettings();
    expect(s.rating).toBe(1700); // restored from the backup
    expect(s.lichessToken).toBe('lio_new'); // this device's login survives
    expect(s.lichessAccount).toBe('me2');
  });
});

describe('Lichess login', () => {
  it('derives the PKCE S256 challenge as unpadded base64url(SHA-256(verifier))', async () => {
    const { codeChallenge } = await import('../services/lichessAuth');
    const { createHash } = await import('node:crypto');
    for (const verifier of ['dBjftJeZ4CVP-mJ92K9qtjMqk3jMvnDm1cF0EJ1nmwE', 'a'.repeat(43), 'x-_~.Zz09'.repeat(9)]) {
      const challenge = await codeChallenge(verifier);
      expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
      expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });
});

describe('reach along a line', () => {
  it('multiplies opponent move frequencies and ignores your own moves', async () => {
    const { reachAlongLine } = await import('../services/coverage');
    const { edgesForLine } = await import('../lib/lines');
    const line = edgesForLine(['e4', 'c5', 'Nf3', 'd6'])!;
    const stats = (moves: [string, number][]) => ({
      total: moves.reduce((a, [, n]) => a + n, 0), white: 0, draws: 0, black: 0,
      moves: moves.map(([san, n]) => ({ san, uci: '', white: n, draws: 0, black: 0 })),
    });
    const db: Record<string, ReturnType<typeof stats>> = {
      [line[0].toKey]: stats([['c5', 40], ['e5', 60]]),
      [line[2].toKey]: stats([['d6', 50], ['Nc6', 50]]),
    };
    const p = await reachAlongLine(line, 'white', async (k) => db[k]);
    expect(p).toBeCloseTo(0.4 * 0.5);
    // 1.e4 played in half your games (two prepared moves on move 1, split evenly)
    expect(await reachAlongLine(line, 'white', async (k) => db[k], (k) => (k === line[0].fromKey ? 0.5 : 1))).toBeCloseTo(0.1);
    // as Black, White's 1.e4 has no data here → 0
    expect(await reachAlongLine(line, 'black', async (k) => db[k])).toBe(0);
  });
});

describe('depth estimate', () => {
  it('follows replies until they get rarer than 1 in N and averages line length', async () => {
    const { estimateDepth } = await import('../lib/depth');
    const { edgesForLine } = await import('../lib/lines');
    const { START_KEY } = await import('../lib/chess');
    const st = (moves: [string, string, number][]) => ({
      total: moves.reduce((a, [, , n]) => a + n, 0), white: 0, draws: 0, black: 0,
      moves: moves.map(([san, uci, n]) => ({ san, uci, white: n, draws: 0, black: 0 })),
    });
    const k = (l: string) => edgesForLine(l.split(' '))!.at(-1)!.toKey;
    const data: Record<string, ReturnType<typeof st>> = {
      [START_KEY]: st([['e4', 'e2e4', 70], ['d4', 'd2d4', 30]]),
      [k('e4')]: st([['c5', 'c7c5', 50], ['e5', 'e7e5', 50]]),
      [k('e4 c5')]: st([['Nf3', 'g1f3', 100]]),
      [k('e4 e5')]: st([['Nf3', 'g1f3', 100]]),
      [k('e4 c5 Nf3')]: st([['d6', 'd7d6', 90], ['a6', 'a7a6', 10]]),
      [k('e4 e5 Nf3')]: st([['Nc6', 'b8c6', 100]]),
    };
    const r = await estimateDepth('white', async (key) => data[key], 4);
    // As White we always play 1.e4 (top move). Lines: c5 Nf3 d6 (p .45), e5 Nf3 Nc6 (.5); a6 (.05) is below 1/4.
    expect(r.lines).toBe(2);
    expect(r.myMoves).toBe(3); // 1.e4, then 2.Nf3 in each line
    expect(r.mass).toBeCloseTo(0.95);
    expect(r.maxMoves).toBe(2); // 1.e4 c5 2.Nf3 d6 / 1.e4 e5 2.Nf3 Nc6
    expect(r.avgMoves).toBeCloseTo(2);
  });
});

describe('coverage target per repertoire', () => {
  it('uses the repertoire’s own target, falling back to the default, and coverage goes stale when it changes', async () => {
    const { repTarget, DEFAULT_SETTINGS } = await import('../db/settings');
    const { setRepertoireTarget } = await import('../db/repertoire');
    const { isCoverageFresh } = await import('../services/coverage');
    const { COVERAGE_ALGO, DEEPER } = await import('../lib/coverage');
    const s = { ...DEFAULT_SETTINGS, oneInN: 200 };
    const rep = await createRepertoire('d4', 'white');
    expect(repTarget(rep, s)).toBe(200);

    await setRepertoireTarget(rep.id, 300);
    const updated = (await db.repertoires.get(rep.id))!;
    expect(repTarget(updated, s)).toBe(300);
    expect(updated.updatedAt).toBe(rep.updatedAt); // the moves didn't change

    const { sourceLabel } = await import('../services/coverage');
    const result = { repId: rep.id, computedAt: Date.now(), threshold: 1 / 200, source: s.probabilitySource, paramsLabel: sourceLabel(s), probs: {}, gaps: [], unfinished: [], noData: [], queried: 0, coverage: {}, algo: COVERAGE_ALGO, chapterOneInN: s.chapterOneInN, deeper: DEEPER };
    expect(isCoverageFresh(result, rep, s)).toBe(true);
    // Each chapter's own goal changed: run again.
    expect(isCoverageFresh(result, rep, { ...s, chapterOneInN: 300 })).toBe(false);
    // So did how much deeper sharp lines go (and a run from before it was a setting was at 10×).
    expect(isCoverageFresh(result, rep, { ...s, deeperFactor: 5 })).toBe(false);
    expect(isCoverageFresh({ ...result, deeper: undefined }, rep, s)).toBe(false);
    expect(isCoverageFresh({ ...result, deeper: undefined }, rep, { ...s, deeperFactor: 10 })).toBe(true);
    expect(isCoverageFresh(result, updated, s)).toBe(false);
    expect(isCoverageFresh({ ...result, threshold: 1 / 300 }, updated, s)).toBe(true);
  });
});
