import { describe, expect, it } from 'vitest';
import { clockOf, endOf, parseSearch, playedMoves, sameMove, searchMatches, termLabel, withoutTerm } from '../lib/gameSearch';
import type { StoredGame } from '../lib/types';

const game = (extra: Partial<StoredGame> = {}): StoredGame =>
  ({
    id: 'lichess:1',
    source: 'lichess',
    account: 'me',
    url: '',
    white: 'me',
    black: 'Hooligan, Hans',
    whiteElo: 2100,
    blackElo: 2150,
    userColor: 'white',
    result: '1-0',
    userScore: 1,
    timeClass: 'blitz',
    timeControl: '180+0',
    rated: true,
    playedAt: new Date(2025, 2, 14, 20).getTime(),
    opening: 'Caro-Kann Defense: Advance Variation',
    eco: 'B12',
    sans: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 Nd7 O-O Ne7 Nbd2 h6 Nb3 g5 Ne1 Bg7 Nd3 O-O f4 gxf4 Nxf4 Qb6'.split(' '),
    termination: 'resign',
    ...extra,
  }) as StoredGame;
const ctx = { openingOf: (g: StoredGame) => g.opening };
const finds = (q: string, g = game()) => searchMatches(g, parseSearch(q), ctx);
const labels = (q: string) => parseSearch(q).map(termLabel);

describe('the games search box', () => {
  it('reads what each part looks like', () => {
    expect(labels('blitz won as white lichess')).toEqual(['Blitz', 'Won', 'As White', 'Lichess']);
    expect(labels('3+0 180+2 10 min')).toEqual(['3 min', '3+2', '10 min'].map((x, i) => (i === 0 ? '3+0' : x)));
    expect(labels('lost on time over the board checkmate')).toEqual(['Lost', 'On time', 'Over the board', 'Checkmate']);
    expect(labels('>2000 1800-2000 2200+ <1500')).toEqual(['Opponent 1800–2000', 'Opponent 2000+', 'Opponent up to 1500', 'Opponent 2200+']);
    expect(labels('2025 march this week under 30 moves')).toEqual(['This week', 'Under 30 moves', '2025', 'March']);
    expect(labels('Nxe5 e4 e5 Nf3 1.e4 c6 2.d4')).toEqual(['Played Nxe5 e4 e5 Nf3', 'Moves 1.e4 c6 2.d4']);
    expect(labels('"caro kann" najdorf vs magnus')).toEqual(['“caro kann”', '“najdorf”', 'vs magnus']);
    expect(labels('rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2 blitz')).toEqual(['Reached this position', 'Blitz']);
  });

  it('finds the games every part holds for', () => {
    expect(finds('blitz won white 3+0')).toBe(true);
    expect(finds('bullet')).toBe(false);
    expect(finds('caro advance')).toBe(true);
    expect(finds('B12 hooligan resigned')).toBe(true);
    expect(finds('najdorf')).toBe(false);
    expect(finds('2025 march >2100')).toBe(true);
    expect(finds('>2200')).toBe(false);
    expect(finds('Bf5, gxf4, O-O')).toBe(true);
    expect(finds('Bf5 gxf4 O-O')).toBe(false); // (a line in that order: not this game's)
    expect(finds('e5 Bf5 Nf3')).toBe(true);
    expect(finds('1.e4 c6 2.d4 d5')).toBe(true);
    expect(finds('2.e4')).toBe(false);
    expect(finds('Qh5')).toBe(false);
    expect(finds('under 20 moves')).toBe(true);
    expect(finds('over 20 moves')).toBe(false);
  });

  it('a move typed loosely: the same piece to the same square; what is typed has to hold', () => {
    expect(sameMove('Nfxe5', 'Nxe5')).toBe(true);
    expect(sameMove('Nxe5', 'Ne5')).toBe(true);
    expect(sameMove('Ne5', 'Nxe5')).toBe(false);
    expect(sameMove('exd5', 'exd5+')).toBe(true);
    expect(sameMove('cxd5', 'exd5')).toBe(false);
    expect(sameMove('e8=Q+', 'e8Q')).toBe(true);
    expect(sameMove('O-O', '0-0')).toBe(true);
    expect(sameMove('O-O-O', 'O-O')).toBe(false);
    expect(playedMoves(['e4', 'c5', 'Nf3', 'd6'], ['c5', 'Nf3'])).toBe(true);
    expect(playedMoves(['e4', 'c5', 'Nf3', 'd6'], ['c5', 'Nf3'], 0)).toBe(false);
  });

  it('the clock: as kept, else from its first readings; how it ended, from either site', () => {
    expect(clockOf({ timeControl: '300+3' })).toEqual({ seconds: 300, inc: 3 });
    expect(clockOf({ clocks: [178.4, 179.9, 170] })).toEqual({ seconds: 180 });
    expect(finds('3+2', game({ timeControl: undefined, clocks: [179, 180] }))).toBe(true);
    expect(finds('5+0', game({ timeControl: undefined, clocks: [179, 180] }))).toBe(false);
    expect([endOf({ termination: 'outoftime' }), endOf({ termination: 'timeout' }), endOf({ termination: 'checkmated' }), endOf({ termination: 'mate' })]).toEqual(['time', 'time', 'mate', 'mate']);
  });

  it('a chip’s ✕ takes its part out of the box', () => {
    const q = 'blitz caro Nxe5 won';
    const t = parseSearch(q).find((x) => x.kind === 'moves')!;
    expect(withoutTerm(q, t)).toBe('blitz caro won');
  });
});
