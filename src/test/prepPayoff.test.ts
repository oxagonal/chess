import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { unionGraph } from '../lib/chapters';
import { keysAlong } from '../lib/pgn';
import { exitGroups, fmtPawns, prepGames, prepStats, verdictOf, wdlText, yourCp } from '../lib/prepPayoff';
import type { RepMove, StoredGame } from '../lib/types';

let n = 0;
const game = (sans: string, score: number, extra: Partial<StoredGame> = {}): StoredGame =>
  ({
    id: `g${++n}`,
    source: 'lichess',
    account: 'me',
    url: '',
    white: 'W',
    black: 'B',
    userColor: 'black',
    result: '*',
    userScore: score,
    timeClass: 'blitz',
    rated: true,
    playedAt: n,
    sans: sans.split(' '),
    ...extra,
  }) as StoredGame;
const keyAfter = (line: string) => keysAlong(line ? line.split(' ') : []).keys.at(-1)!;

describe('prep payoff', () => {
  // Two Sicilian chapters: the Najdorf, and a catch-all for the rest of 1.e4 c5 (there before any game).
  const before = (moves: RepMove[]) => moves.map((m) => ({ ...m, createdAt: 0 }));
  const najdorf = before(movesFromLines('naj', 'black', ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6']));
  const other = before(movesFromLines('oth', 'black', ['e4 c5 c3 d5', 'e4 c5 Nc3 Nc6']));
  const chapters = [
    { id: 'naj', color: 'black' as const, graph: new RepGraph('black', najdorf), anchor: keyAfter('e4 c5 Nf3 d6') },
    { id: 'oth', color: 'black' as const, graph: new RepGraph('black', other), anchor: keyAfter('e4 c5'), catchAll: true },
  ];
  const colorGraphs = [{ rep: { id: 'black', name: 'Black', color: 'black' as const }, graph: unionGraph('black', [...najdorf, ...other]) }];

  it('sorts each game into the chapter it was played in, with how it left your prep', () => {
    const games = [
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5', 1), // line ended (Najdorf)
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e5', 0), // they left (Najdorf)
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 g6', 0), // you forgot 4...Nf6 (Najdorf)
      game('e4 c5 b3 Nc6', 0.5), // they left right where the Sicilian starts: the catch-all
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6', 0), // you forgot 5...a6: in the Najdorf's lines, if before its name
      game('e4 e5 Nf3', 0), // you chose another opening: left out
      game('d4 d5', 1), // they left before any chapter's opening
    ];
    const pg = prepGames(games, colorGraphs, chapters);
    expect(pg.map((g) => [g.chapterId, g.kind])).toEqual([
      ['naj', 'end-of-prep'],
      ['naj', 'opponent-deviated'],
      ['naj', 'you-deviated'],
      ['oth', 'opponent-deviated'],
      ['naj', 'you-deviated'],
      [undefined, 'opponent-deviated'],
    ]);
    // Where the evaluation is taken: the end of your line, or after the move that left it.
    expect(pg[0].outKey).toBe(keyAfter('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'));
    expect(pg[1].outKey).toBe(keyAfter('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3'));
    expect(pg[2]).toMatchObject({ played: 'g6', expected: ['Nf6'], bookPlies: 7 });
  });

  it('adds up score, prep length and the evaluation from your side, and says what stands out', () => {
    const games = [
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e5', 0),
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e6', 0),
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 g6', 0),
      game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 g6', 1),
    ];
    const pg = prepGames(games, colorGraphs, chapters);
    // White's view: +0.8 after 5.f3 is −0.8 for you.
    const s = prepStats(pg, (g) => (g.kind === 'opponent-deviated' ? { cp: 80 } : { cp: -20 }));
    expect(s).toMatchObject({ games: 4, points: 1, evaluated: 4, worse: 2, better: 0, wdl: { won: 1, drawn: 0, lost: 3 } });
    expect(s.wdlByKind['you-deviated']).toEqual({ won: 1, drawn: 0, lost: 1 });
    expect(wdlText(s.wdl)).toBe('1 won, 3 lost');
    expect(s.avgEval).toBeCloseTo((-80 - 80 + 20 + 20) / 4);
    // And by how each game left: they left your lines at −0.8 for you, you forgot at +0.2.
    expect(s.evalByKind).toEqual({ 'opponent-deviated': -80, 'you-deviated': 20 });
    expect(s.byKind['you-deviated']).toBe(2);
    expect(verdictOf(s)).toMatchObject({ tone: 'bad', act: 'drill' });
    // Both 4...g6 games are one place to work on (the latest first); the two 5.f3 games too.
    const groups = exitGroups(pg);
    expect(groups.map((x) => [x.kind, x.played, x.games.length])).toEqual([
      ['you-deviated', 'g6', 2],
      ['opponent-deviated', 'f3', 2],
    ]);
  });

  it('counts mates as clearly won or lost, and writes pawns plainly', () => {
    expect(yourCp({ mate: 3 }, 'black')).toBe(-400);
    expect(yourCp({ cp: 1200 }, 'white')).toBe(400);
    expect(fmtPawns(-123)).toBe('−1.2');
    expect(fmtPawns(40)).toBe('+0.4');
    expect(fmtPawns(2)).toBe('0.0');
  });
  it('checks each game against your lines as they were when it was played', () => {
    // After a game where they played 6.f3, you added 6.f3 e5 to the Najdorf (with a note): the game
    // still left your prep on their move, not on yours, and the place is marked answered since.
    const later = movesFromLines('naj', 'black', ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e5']).map((m) => ({ ...m, createdAt: m.createdAt === 0 ? 0 : 1_000 }));
    const naj2 = [...najdorf, ...later.filter((m) => !najdorf.some((x) => x.id === m.id))];
    const graphs = [{ rep: { id: 'black', name: 'Black', color: 'black' as const }, graph: unionGraph('black', [...naj2, ...other]) }];
    const refs = [{ ...chapters[0], graph: new RepGraph('black', naj2) }, chapters[1]];
    const [old, recent] = prepGames([game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e6', 0, { playedAt: 500 }), game('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 f3 e6', 0, { playedAt: 2_000 })], graphs, refs);
    expect(old).toMatchObject({ kind: 'opponent-deviated', played: 'f3', answeredSince: true, chapterId: 'naj' });
    // A game played after you added it: you did forget your answer.
    expect(recent).toMatchObject({ kind: 'you-deviated', played: 'e6', expected: ['e5'] });
    expect(recent.answeredSince).toBeUndefined();
    // Games from before you had any lines for that color are left out.
    const blank = [{ rep: { id: 'black', name: 'Black', color: 'black' as const }, graph: unionGraph('black', later.map((m) => ({ ...m, createdAt: 1_000 }))) }];
    expect(prepGames([game('e4 c5 Nf3 d6', 0, { playedAt: 500 })], blank, refs)).toEqual([]);
  });
});
