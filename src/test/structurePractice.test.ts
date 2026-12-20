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
