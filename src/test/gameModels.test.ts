import { describe, expect, it } from 'vitest';
import { encodeMoves } from '../lib/gamesdb';
import { lumbraCandidate, lumbraThrough, rankCandidates, type ModelCandidate } from '../lib/gameModels';
import type { StructureGame } from '../lib/otbExplorer';

const g = (white: string, black: string, sans: string, result: 1 | 2 | 3, elo = 2500, date = 20200101): StructureGame => ['k', white, black, elo, elo, date, result, 16, 'Ev', encodeMoves(sans.split(' '))];

describe('model games for one of your games', () => {
  const path = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3'.split(' ');
  const same = g('A', 'B', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6', 1);
  const other = g('C', 'D', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6', 1); // the same position by another order
  const short = g('E', 'F', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3', 3); // ends there: nothing after it to learn from

  it('takes the games that played exactly the game’s moves and went on', () => {
    expect(lumbraThrough([same, other, short], path).map((x) => x[1])).toEqual(['A']);
    const c = lumbraCandidate(same, path);
    expect(c).toMatchObject({ source: 'lumbra', white: 'A', black: 'B', winner: 'white', year: 2020 });
    expect(c.next).toEqual(['Nf6', 'd3', 'd6']);
  });

  it('puts your side’s wins first, then the strongest, and lists a game only once', () => {
    const c = (white: string, winner: 'white' | 'black' | undefined, whiteElo: number, source: 'masters' | 'lumbra' = 'masters'): ModelCandidate => ({ source, id: white + source, white, black: 'X', whiteElo, winner, next: [], year: 2020 });
    const ranked = rankCandidates([c('Lost', 'black', 2800), c('Drew', undefined, 2800), c('Won', 'white', 2400), c('Won2', 'white', 2600), c('Won2', 'white', 2600, 'lumbra')], 'white');
    expect(ranked.map((x) => x.white)).toEqual(['Won2', 'Won', 'Drew', 'Lost']);
  });
});
