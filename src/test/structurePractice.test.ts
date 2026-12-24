import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import {
  isSharedStrongGameId,
  isStructureChapter,
  keptGames,
  ownGameIds,
  practiceTally,
  strongGameId,
  strongGameIdOf,
  structureChapterId,
  structureModelGame,
  structureOfChapter,
  withOwnGameId,
} from '../lib/structurePractice';
import { modelGameId, studyStart, type ModelGame } from '../lib/modelGames';
import { encodeMoves } from '../lib/gamesdb';
import { playSan, startPos } from '../lib/chess';
import { structureKey } from '../lib/structureKey';
import { matchStructure } from '../lib/structureSearch';
import type { StructureGame } from '../lib/otbExplorer';

describe('structure practice', () => {
  it('keeps a structure and color in a model game chapter id, and reads them back', () => {
    const id = structureChapterId('black', 'd5:e6|c:c6|a1b1');
    expect(isStructureChapter(id)).toBe(true);
    expect(structureOfChapter(id)).toEqual({ color: 'black', key: 'd5:e6|c:c6|a1b1' });
    expect(isStructureChapter('rep-123')).toBe(false);
    expect(structureOfChapter('rep-123')).toBeUndefined();
  });

  it('makes a strong game a model game that starts guessing where the structure does', () => {
    const sans = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7'.split(' ');
    const g = structureModelGame('white', 'K', ['abc', 'Alpha', 'Beta', 2500, 0, 19950101, 2, 8, 'Open', ''], sans, 5);
    expect(g.gameId).toBe(strongGameId('Alpha', 'Beta', 1995, sans));
    expect(g.id).toBe(modelGameId(structureChapterId('white', 'K'), g.gameId));
    expect(g.chapterId).toBe(structureChapterId('white', 'K'));
    expect(g.result).toBe('0-1');
    expect(g.winner).toBe('black');
    expect(g.year).toBe(1995);
    expect(g.whiteElo).toBe(2500);
    expect(g.blackElo).toBeUndefined();
    expect(studyStart(g)).toBe(8);
  });

  it('counts only the games played to the end', () => {
    expect(practiceTally([{ studiedAt: 1, guesses: { right: 3, total: 5 } }, { studiedAt: 2, guesses: { right: 1, total: 5 } }, {}])).toEqual({ played: 2, right: 4, total: 10 });
  });
});

describe('find the plan', () => {
  it('reads strong players’ pawn moves on your position: one step, two from the first rank, a capture', async () => {
    const { playSan, startPos } = await import('../lib/chess');
    const { pawnMoveOn, otherPawnSteps } = await import('../lib/structurePractice');
    let pos = startPos();
    for (const san of 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 O-O Qc2 Nbd7 Nge2 Re8 O-O Nf8'.split(' ')) pos = playSan(pos, san)!.pos;
    expect(pawnMoveOn(pos, 'white', 'b4')?.label).toBe('b2–b4');
    expect(pawnMoveOn(pos, 'white', 'f3')?.label).toBe('f2–f3');
    // b5 comes after b4: not a move from b2.
    expect(pawnMoveOn(pos, 'white', 'b5')).toBeUndefined();
    expect(pawnMoveOn(pos, 'black', 'c5')?.label).toBe('c6–c5');
    expect(pawnMoveOn(pos, 'black', 'a5')?.label).toBe('a7–a5');
    expect(pawnMoveOn(pos, 'white', 'Nf4')).toBeUndefined();
    const others = otherPawnSteps(pos, 'white', new Set(['b2', 'f2'])).map((o) => o.label);
    expect(others).toContain('a2–a3');
    expect(others).not.toContain('b2–b3');
  });
});

describe('Find the plan for pieces', () => {
  it('offers where strong players’ pieces went (pieces you have, squares not yours) and others to choose from', async () => {
    const { pieceOptions } = await import('../lib/structurePractice');
    const { playSan, startPos } = await import('../lib/chess');
    let pos = startPos();
    for (const san of 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7 Qc2 O-O'.split(' ')) pos = playSan(pos, san)!.pos;
    const opts = pieceOptions(pos, 'white', [
      { move: 'Nge2', games: 40, score: 0.55 },
      { move: 'Nf3', games: 30, score: 0.5 },
      { move: 'Bd3', games: 20, score: 0.5 }, // a bishop of yours is already there: left out
      { move: 'Kg2', games: 10, score: 0.5 }, // kings aren't asked about
    ].map((i) => ({ ...i, move: i.move.length === 4 ? `${i.move[0]}${i.move.slice(-2)}` : i.move })));
    const keys = opts.map((o) => o.key);
    expect(keys).toContain('Ne2');
    expect(keys).toContain('Nf3');
    expect(keys).not.toContain('Bd3');
    expect(keys).not.toContain('Kg2');
    expect(opts.filter((o) => !o.idea).length).toBeGreaterThanOrEqual(1);
    expect(opts.length).toBeLessThanOrEqual(4);
    expect(opts.find((o) => o.key === 'Ne2')!.label).toBe('knight to e2');
  });
});

/* ------------------------------------------------------------- each strong game its own id */

// Two made-up strong games that reach the same pawns (a Carlsbad after 4.cxd5 exd5), as the structure index files them.
const lineA = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 O-O Qc2 Nbd7 Nge2 Re8 O-O Nf8'.split(' ');
const lineB = 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7 Qc2 O-O Nf3 Re8 O-O Nf8'.split(' ');
const atPly = (sans: string[], ply: number) => sans.slice(0, ply).reduce((pos, san) => playSan(pos, san)!.pos, startPos());
const KEY = structureKey(atPly(lineA, 8));
const gameA: StructureGame = [KEY, 'Ostrova, Mila', 'Brandt, Jonas', 2510, 2475, 20190300, 1, 8, 'Made-up Open', encodeMoves(lineA)];
const gameB: StructureGame = [KEY, 'Halloran, Pia', 'Ostrova, Mila', 2440, 2530, 20210500, 3, 8, 'Made-up Cup', encodeMoves(lineB)];
const CHAPTER = structureChapterId('white', KEY);
/** The structure's strong games as the position search finds them (the moves decoded from the index). */
const found = () => {
  const m = matchStructure([gameA, gameB], KEY, atPly(lineA, 8));
  return { a: m.find((x) => x.game === gameA)!, b: m.find((x) => x.game === gameB)! };
};
/** A row as the app kept it before: under the structure's id, `lumbra:<its pawns>`, the same for both games. */
const oldRow = (g: StructureGame, sans: string[], extra: Partial<ModelGame> = {}): ModelGame => ({
  ...structureModelGame('white', KEY, g, sans, 1_000),
  id: modelGameId(CHAPTER, `lumbra:${g[0]}`),
  gameId: `lumbra:${g[0]}`,
  ...extra,
});

describe('a strong game played through: its own id', () => {
  it('gives each game with one structure an id of its own, under the structure, the same every time', () => {
    const { a, b } = found();
    const ga = structureModelGame('white', KEY, a.game, a.sans);
    const gb = structureModelGame('white', KEY, b.game, b.sans);
    expect(ga.chapterId).toBe(CHAPTER);
    expect(gb.chapterId).toBe(CHAPTER);
    expect(isStructureChapter(ga.chapterId)).toBe(true);
    expect(ga.gameId).toMatch(/^lumbra:[0-9a-f]{16}$/);
    expect(ga.id).not.toBe(gb.id);
    // From the game alone: found again (or on another device), the same id.
    expect(structureModelGame('white', KEY, gameA, lineA, 99).id).toBe(ga.id);
    expect(strongGameIdOf(a.game, a.sans)).toBe(ga.gameId);
    // The players, the year and the moves tell games apart.
    expect(strongGameId('Ostrova, Mila', 'Brandt, Jonas', 2019, lineA)).toBe(ga.gameId);
    expect(strongGameId('Ostrova, Mila', 'Brandt, Jonas', 2020, lineA)).not.toBe(ga.gameId);
    expect(strongGameId('Ostrova, Mila', 'Brandt, Jonas', 2019, lineB)).not.toBe(ga.gameId);
    expect(isSharedStrongGameId(ga.gameId)).toBe(false);
    // By the first 20 moves: the index keeping more or fewer of a game's moves (60 plies now) doesn't change it.
    const long = Array.from({ length: 60 }, (_, i) => `m${i}`);
    expect(strongGameId('A', 'B', 2000, long)).toBe(strongGameId('A', 'B', 2000, long.slice(0, 40)));
    expect(strongGameId('A', 'B', 2000, long)).not.toBe(strongGameId('A', 'B', 2000, long.slice(0, 39)));
  });

  it('marks only the game you played through, not every game with its pawns', () => {
    const { a, b } = found();
    const played = { ...structureModelGame('white', KEY, a.game, a.sans), studiedAt: 10, guesses: { right: 5, total: 8 } };
    const keptOf = keptGames([played]);
    expect(keptOf(a.game, a.sans)?.studiedAt).toBe(10);
    expect(keptOf(b.game, b.sans)).toBeUndefined();
    // The second one played: two rows, each its own.
    const second = { ...structureModelGame('white', KEY, b.game, b.sans), studiedAt: 20 };
    const both = keptGames([played, second]);
    expect(both(a.game, a.sans)?.guesses).toEqual({ right: 5, total: 8 });
    expect(both(b.game, b.sans)?.studiedAt).toBe(20);
    expect(practiceTally([played, second]).played).toBe(2);
  });
});

describe('model games kept under the structure’s id, moved to their own', () => {
  const stops = { 12: { kind: 'break' as const, plan: 'b4–b5, the minority attack', at: 900 } };
  const everything: Partial<ModelGame> = { studiedAt: 900, guesses: { right: 7, total: 11, good: 2 }, plan: 'Minority attack', stops, notes: { 9: 'Bg5 pins first' }, intro: 'A model Carlsbad', modifiedAt: 950 };

  it('moves an old row to its game’s id with everything on it, and leaves the rest alone', () => {
    const old = oldRow(gameA, lineA, everything);
    expect(isSharedStrongGameId(old.gameId)).toBe(true);
    const moved = withOwnGameId(old)!;
    // The id the position search gives the same game now.
    const { a } = found();
    expect(moved.id).toBe(structureModelGame('white', KEY, a.game, a.sans).id);
    expect(moved).toEqual({ ...old, id: moved.id, gameId: moved.gameId });
    // Not concerned: a chapter's master game, one from "Find model games" (players and date), one already moved.
    const master = { ...old, id: 'rep1|abc12345', chapterId: 'rep1', gameId: 'abc12345' };
    const finder = { ...old, id: 'rep1|lumbra:Ostrova, Mila|Brandt, Jonas|20190300', chapterId: 'rep1', gameId: 'lumbra:Ostrova, Mila|Brandt, Jonas|20190300' };
    for (const g of [master, finder, moved]) expect(withOwnGameId(g)).toBeUndefined();
    // One that keeps too little to tell which game it was stays as it is (and still counts).
    const bare = oldRow(gameB, lineB, { sans: [], studiedAt: 5 });
    expect(withOwnGameId(bare)).toBeUndefined();
    const { rows, moved: map } = ownGameIds([master, old, bare]);
    expect(rows.map((r) => r.id)).toEqual([master.id, moved.id, bare.id]);
    expect([...map]).toEqual([[old.id, moved.id]]);
    expect(practiceTally(rows.filter((r) => r.chapterId === CHAPTER)).played).toBe(2);
  });

  it('keeps one row when both ids reach it (the old one from a device not yet updated): newer fields, older ones filled in', () => {
    const old = oldRow(gameA, lineA, everything);
    // Opened again on an updated device, not played yet: newer, with less on it.
    const fresh = { ...structureModelGame('white', KEY, gameA, lineA, 2_000), notes: { 3: 'c4 first' }, modifiedAt: 2_000 };
    const { rows } = ownGameIds([fresh, old]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: fresh.id, studiedAt: 900, guesses: everything.guesses, plan: 'Minority attack', stops, createdAt: 1_000, modifiedAt: 2_000 });
    expect(rows[0].notes).toEqual({ 3: 'c4 first', 9: 'Bg5 pins first' });
  });

  it('moves them when the database upgrades, keeping when each was last changed', async () => {
    const name = `v17-${Math.random()}`;
    const old = new Dexie(name);
    old.version(17).stores({ modelGames: 'id, chapterId', syncState: 'key' });
    const a = oldRow(gameA, lineA, everything);
    const bare = oldRow(gameB, lineB, { sans: [], studiedAt: 5, modifiedAt: 60 });
    // (gameB's old id is gameA's: the bug. Kept apart here under another chapter to have both.)
    const bareRow = { ...bare, chapterId: structureChapterId('black', KEY), id: modelGameId(structureChapterId('black', KEY), bare.gameId) };
    await old.table('modelGames').bulkAdd([a, bareRow]);
    old.close();

    const { openDb } = await import('../db/db');
    const fresh = openDb(name);
    const rows = await fresh.modelGames.toArray();
    const want = structureModelGame('white', KEY, gameA, lineA).id;
    expect(rows.map((r) => r.id).sort()).toEqual([bareRow.id, want].sort());
    expect(await fresh.modelGames.get(want)).toEqual({ ...a, id: want, gameId: want.slice(CHAPTER.length + 1), modifiedAt: 950 });
    expect((await fresh.modelGames.get(bareRow.id))?.modifiedAt).toBe(60);
    fresh.close();
    await fresh.delete();
  });
});
