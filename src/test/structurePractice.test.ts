import { describe, expect, it } from 'vitest';
import { isStructureChapter, practiceTally, structureChapterId, structureModelGame, structureOfChapter } from '../lib/structurePractice';
import { studyStart } from '../lib/modelGames';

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
    expect(g.gameId).toBe('lumbra:abc');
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
