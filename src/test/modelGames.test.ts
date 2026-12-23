import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readPastedLine } from '../lib/pasteLine';
import { db } from '../db/db';
import { addLine, createRepertoire, deleteRepertoire, loadGraph, mergeChapter, setMovePlan, splitChapter } from '../db/repertoire';
import { addModelGame, removeModelGame, saveStudy } from '../db/modelGames';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { playSan, START_KEY, startPos, type Color } from '../lib/chess';
import { emptySnapshot, mergeSync } from '../lib/syncMerge';
import {
  appendPlan,
  branchLabel,
  branchTail,
  chapterBranches,
  chapterFollowed,
  countGuesses,
  markGood,
  followLines,
  guessAt,
  inChapter,
  intoOtherChapter,
  isSpecialist,
  isYourPly,
  leavesOnYourMove,
  modelGameFromPgn,
  modelGameId,
  ownGameId,
  prepExit,
  variationSide,
  withPastedNotes,
  engineFindings,
  branchesWithout,
  gameReaches,
  planIdeas,
  planOf,
  rankByPrep,
  rankGames,
  reveal,
  specialists,
  studyStart,
  type ModelGame,
} from '../lib/modelGames';
import type { TopGame } from '../lib/types';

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

const graphOf = (color: Color, lines: string[]) => new RepGraph(color, movesFromLines('c', color, lines));
const split = (line: string) => line.split(' ');

describe("a chapter's main branches", () => {
  it('splits where the lines first fork, biggest first, each looked up after your one answer', () => {
    const g = graphOf('white', ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O', 'e4 e5 Nf3 Nc6 Bc4 Be7 d4']);
    const bs = chapterBranches(g);
    expect(bs.map(branchLabel)).toEqual(['3...Bc5 4.c3', '3...Nf6 4.d3', '3...Be7 4.d4']);
    expect(bs.map((b) => b.size)).toEqual([4, 4, 2]);
    expect(bs[0].key).toBe(keyAfter(split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3')));
    expect(bs[0].sans).toEqual(split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3'));
  });

  it('splits a branch that holds most of the chapter again, from the opening position on', () => {
    const g = graphOf('black', [
      'e4 c6 d4 d5 e5 Bf5 Nf3 e6',
      'e4 c6 d4 d5 e5 Bf5 Nc3 e6',
      'e4 c6 d4 d5 exd5 cxd5 c4 Nf6',
      'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5',
      'e4 c6 Nc3 d5 Nf3 Bg4',
    ]);
    const bs = chapterBranches(g, { key: keyAfter(['e4', 'c6']), sans: ['e4', 'c6'] });
    // 2.d4 is 16 of the 20 moves: split again at 2...d5 3.e5 / 3.exd5 / 3.Nc3; 2.Nc3 stays a branch.
    expect(bs.map(branchLabel)).toEqual(['3.e5 Bf5', '3.exd5 cxd5', '3.Nc3 dxe4', '2.Nc3 d5']);
    expect(bs.map((b) => b.size)).toEqual([6, 4, 4, 4]);
    expect(chapterBranches(g, { key: keyAfter(['e4', 'c6']), sans: ['e4', 'c6'] }, 2)).toHaveLength(2);
  });

  it('your own alternatives are branches too (not extended); one line is one branch; no moves, none', () => {
    const alt = chapterBranches(graphOf('white', ['e4 e5 Nf3', 'e4 e5 Bc4']));
    expect(alt.map(branchLabel)).toEqual(['2.Nf3', '2.Bc4']);
    const one = graphOf('white', ['d4 d5 c4 e6 Nc3']);
    const start = { key: keyAfter(['d4', 'd5', 'c4']), sans: ['d4', 'd5', 'c4'] };
    expect(chapterBranches(one, start)).toEqual([{ sans: start.sans, key: start.key, at: 3, size: 5 }]);
    expect(branchLabel(chapterBranches(one, start)[0])).toBe('Main line');
    expect(chapterBranches(new RepGraph('white', []))).toEqual([]);
  });

  it('names a kept game by the last moves of its branch', () => {
    expect(branchTail(split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3'))).toBe('3...Bc5 4.c3');
    expect(branchTail(['e4'])).toBe('1.e4');
    expect(branchTail([])).toBe('');
  });
});

const top = (id: string, white: [string, number?], black: [string, number?], winner?: Color): TopGame => ({
  id,
  white: { name: white[0], rating: white[1] },
  black: { name: black[0], rating: black[1] },
  ...(winner ? { winner } : {}),
});

describe('choosing model games', () => {
  const games = [
    top('a', ['Alpha, A.', 2700], ['Beta, B.', 2650], 'black'),
    top('b', ['Gamma, G.', 2550], ['Delta, D.', 2720], 'white'),
    top('c', ['Alpha, A.', 2690], ['Eps, E.', 2600], 'white'),
    top('d', ['Zeta, Z.', 2800], ['Eta, E.', 2700]),
    top('e', ['Theta, T.'], ['Iota, I.', 2500], 'white'),
  ];

  it("puts your side's wins first, then draws, then losses, each by your side's rating", () => {
    expect(rankGames(games, 'white').map((g) => g.id)).toEqual(['c', 'b', 'e', 'd', 'a']);
    expect(rankGames(games, 'black').map((g) => g.id)).toEqual(['a', 'd', 'b', 'c', 'e']);
  });

  it('marks a player of your side who comes up in two or more games as a specialist', () => {
    const spec = specialists(games, 'white');
    expect(isSpecialist(spec, 'Alpha, A.')).toBe(2);
    expect(isSpecialist(spec, ' alpha, a. ')).toBe(2);
    expect(isSpecialist(spec, 'Gamma, G.')).toBeUndefined();
    // Black's players: no one twice. The same game twice doesn't make a specialist.
    expect(specialists(games, 'black').size).toBe(0);
    expect(specialists([games[0], games[0]], 'white').size).toBe(0);
  });
});

describe('reading a master game', () => {
  it('takes the main line of the PGN as SANs, with the players, ratings, result and year', () => {
    const pgn = [
      '[Event "Made-up Open"]',
      '[Site "Nowhere"]',
      '[Date "1999.??.??"]',
      '[White "Alpha, A."]',
      '[Black "Beta, B."]',
      '[Result "1-0"]',
      '[WhiteElo "2650"]',
      '[BlackElo "2600"]',
      '',
      '1. e4 {a comment} e5 2. Nf3 (2. f4 exf4) Nc6 3. Bb5 a6 $1 4. Ba4 Nf6 5. O-O Be7 1-0',
      '',
    ].join('\n');
    expect(modelGameFromPgn(pgn)).toEqual({
      white: 'Alpha, A.',
      black: 'Beta, B.',
      whiteElo: 2650,
      blackElo: 2600,
      result: '1-0',
      winner: 'white',
      year: 1999,
      sans: split('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7'),
    });
    const draw = modelGameFromPgn('[White "X"]\n[Black "Y"]\n[Date "2004.05.06"]\n[Result "1/2-1/2"]\n\n1. d4 d5 2. c4 1/2-1/2\n')!;
    expect([draw.result, draw.winner, draw.year, draw.whiteElo, draw.sans]).toEqual(['1/2-1/2', undefined, 2004, undefined, ['d4', 'd5', 'c4']]);
    expect(modelGameFromPgn('[White "X"]\n[Black "Y"]\n\n*\n')).toBeUndefined();
    expect(modelGameFromPgn('')).toBeUndefined();
  });
});

describe('a game and your lines', () => {
  const g = graphOf('white', ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3', 'Nf3 Nc6 e4']);

  it('how far a game keeps to your prep: to the end of your line, until a rare reply, or until one of your gaps', () => {
    // To the end of the line (9.d3), then on.
    expect(prepExit(g, split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O'))).toEqual({ kind: 'end', ply: 9, played: 'd6' });
    // They left with 4...d6, a reply your lines don't have: rare, unless it's one of your gaps.
    const left = split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 d6 d4');
    expect(prepExit(g, left)).toEqual({ kind: 'rare', ply: 7, played: 'd6' });
    const gapAt = keyAfter(split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3'));
    expect(prepExit(g, left, (k, san) => k === gapAt && san === 'd6')).toEqual({ kind: 'gap', ply: 7, played: 'd6' });
    // Your move played otherwise (4.d3 for your 4.c3); never out of them (a short game).
    expect(prepExit(g, split('e4 e5 Nf3 Nc6 Bc4 Bc5 d3'))).toEqual({ kind: 'yours', ply: 6, played: 'd3', yours: ['c3'] });
    expect(prepExit(g, split('e4 e5 Nf3'))).toEqual({ kind: 'none', ply: 3 });
    // Another move order back into your lines counts as keeping to them.
    expect(prepExit(g, split('Nf3 Nc6 e4 e5 Bc4 Nf6 d3 Be7')).kind).toBe('end');
  });

  it('the games that keep to your prep longest first, your side’s losses last', () => {
    const games = [top('short-win', ['A', 2600], ['B', 2500], 'white'), top('deep-draw', ['C', 2500], ['D', 2500]), top('deep-loss', ['E', 2700], ['F', 2600], 'black'), top('deep-win', ['G', 2400], ['H', 2400], 'white')];
    const exits = new Map([
      ['short-win', { kind: 'rare' as const, ply: 8 }],
      ['deep-draw', { kind: 'end' as const, ply: 21 }],
      ['deep-loss', { kind: 'end' as const, ply: 24 }],
      ['deep-win', { kind: 'end' as const, ply: 20 }],
    ]);
    expect(rankByPrep(games, 'white', exits).map((x) => x.id)).toEqual(['deep-win', 'deep-draw', 'short-win', 'deep-loss']);
  });

  it('a game you paste: its moves alone will do, and the same moves are the same game', () => {
    const read = modelGameFromPgn('1. e4 c6 2. d4 d5 3. e5 Bf5 4. Nf3 e6 1/2-1/2')!;
    expect(read.sans).toEqual(split('e4 c6 d4 d5 e5 Bf5 Nf3 e6'));
    expect(ownGameId(read.sans)).toBe(ownGameId(split('e4 c6 d4 d5 e5 Bf5 Nf3 e6')));
    expect(ownGameId(read.sans)).not.toBe(ownGameId(split('e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2')));
    expect(ownGameId(read.sans)).toMatch(/^own:/);
    expect(modelGameFromPgn('just some notes, no moves')).toBeUndefined();
  });

  it('follows the lines to the end of one: a line end to put the plan on', () => {
    const f = followLines(g, split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O'));
    expect(f.inLines).toBe(9);
    expect(f.lineEnd?.san).toBe('d3');
    expect(f.lineEnd?.toKey).toBe(keyAfter(split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3')));
  });

  it('leaving where your lines go on (they played another move) is not a line end', () => {
    const f = followLines(g, split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 d6 d4'));
    expect([f.inLines, f.last?.san, f.lineEnd]).toEqual([7, 'c3', undefined]);
    // A game that stops in the middle of a line: not a line end either.
    expect(followLines(g, split('e4 e5 Nf3')).lineEnd).toBeUndefined();
    expect(followLines(g, split('d4 d5'))).toEqual({ inLines: 0, last: undefined });
  });

  it("a model game has to play your moves: one that leaves your lines on a move of yours doesn't follow them", () => {
    // Your lines: 8.dxe5 in the King's Indian; the master played 8.d5.
    const kid = graphOf('white', ['d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O e5 dxe5 dxe5', 'd4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 c5 d5']);
    const off = leavesOnYourMove(kid, split('d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O e5 d5 Ne7 e4'))!;
    expect([off.ply, off.played, off.yours]).toEqual([14, 'd5', ['dxe5']]);
    // Where games that play your move are found: the position after it.
    expect(off.next).toBe(keyAfter(split('d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O e5 dxe5')));
    // Following them to their end, or leaving on the other side's move (8...Qe7), is fine.
    expect(leavesOnYourMove(kid, split('d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O e5 dxe5 dxe5 Qxd8 Rxd8 Bg5'))).toBeUndefined();
    expect(leavesOnYourMove(kid, split('d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nc6 O-O e5 dxe5 Qe7'))).toBeUndefined();
    // Another move order into your lines counts as playing them.
    expect(leavesOnYourMove(kid, split('d4 Nf6 c4 g6 Nc3 Bg7 g3 O-O Bg2 d6 Nf3 Nc6 O-O e5 dxe5'))).toBeUndefined();
  });

  it("a Closed Sicilian game that turns into your Open Sicilian chapter's lines belongs with that chapter", () => {
    const closed = graphOf('black', ['e4 c5 Nc3 e6 g3 d5']);
    const fourKnights = graphOf('black', ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Nf6']);
    // Paravyan–Carlsen: 3.Nf3 and 4.d4 make it an Open Sicilian; 5.Nxd4 is your Four Knights position.
    const game = split('e4 c5 Nc3 e6 Nf3 Nc6 d4 cxd4 Nxd4 Qc7 Be2');
    expect(intoOtherChapter(game, closed, [{ id: 'fk', graph: fourKnights }])).toBe('fk');
    expect(intoOtherChapter(split('e4 c5 Nc3 e6 g3 d5 exd5 exd5 Bg2'), closed, [{ id: 'fk', graph: fourKnights }])).toBeUndefined();
    // And there it doesn't play your move: 5...Qc7, where your lines (any chapter's) play 5...Nf6.
    const all = graphOf('black', ['e4 c5 Nc3 e6 g3 d5', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Nf6']);
    const off = leavesOnYourMove(all, game)!;
    expect([off.ply, off.played, off.yours]).toEqual([9, 'Qc7', ['Nf6']]);
  });

  it('a move order that gets back into your lines counts as in them', () => {
    // 1.Nf3 Nc6 2.e4 e5 is 1.e4 e5 2.Nf3 Nc6.
    const f = followLines(g, split('Nf3 Nc6 e4 e5 Bc4 Nf6 d3 Be7'));
    expect(f.inLines).toBe(7);
    expect(f.lineEnd?.san).toBe('d3');
  });

  it('picks the chapter whose lines a game follows longest', () => {
    const a = { id: 'a', graph: graphOf('white', ['e4 e5 Nf3 Nc6 Bc4']) };
    const b = { id: 'b', graph: graphOf('white', ['e4 e5 Nf3 Nc6 Bb5 a6']) };
    expect(chapterFollowed(split('e4 e5 Nf3 Nc6 Bb5 a6 Ba4'), [a, b])).toBe('b');
    expect(chapterFollowed(split('d4'), [a, b])).toBe('a');
    expect(chapterFollowed(split('d4'), [])).toBeUndefined();
  });
});

describe('playing a game through', () => {
  const game = { sans: split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4'), branch: split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3') };

  it('starts past the branch and your lines, never past the end', () => {
    expect(studyStart(game)).toBe(7);
    expect(studyStart(game, 8)).toBe(8);
    expect(studyStart(game, 20)).toBe(9);
    expect(isYourPly(0, 'white')).toBe(true);
    expect(isYourPly(7, 'black')).toBe(true);
    expect(isYourPly(8, 'black')).toBe(false);
  });

  it('counts the first try at each of your moves; a move shown first is a miss', () => {
    let marks = guessAt(game, 8, 'd3', {}).marks;
    expect(guessAt(game, 8, 'd3', {}).right).toBe(false);
    expect(guessAt(game, 8, 'd3', {}).san).toBe('d4');
    // Right after a wrong guess (or after it was shown) still counts as missed.
    expect(guessAt(game, 8, 'd4', marks)).toEqual({ right: true, san: 'd4', marks: { 8: 'missed' } });
    marks = guessAt(game, 6, 'c3', marks).marks;
    marks = reveal(marks, 4);
    expect(reveal(marks, 6)).toBe(marks);
    expect(marks).toEqual({ 4: 'missed', 6: 'right', 8: 'missed' });
    expect(countGuesses(marks)).toEqual({ right: 1, total: 3, good: 0 });
    expect(countGuesses({})).toEqual({ right: 0, total: 0, good: 0 });
    // A move Stockfish rated about as good as the game's counts as found, and is told apart.
    expect(countGuesses(markGood(marks, 8))).toEqual({ right: 2, total: 3, good: 1 });
  });

  it('takes a move however it is written', () => {
    expect(guessAt({ sans: ['e4', 'e5', 'Nf3'] }, 2, 'Ng1f3', {}).right).toBe(true);
    expect(guessAt({ sans: ['e4'] }, 1, 'e5', {}).right).toBe(false);
  });
});

describe('plans from model games', () => {
  it('goes after a plan already there, as a new paragraph, and not twice', () => {
    expect(appendPlan(undefined, '  Push f5 ')).toBe('Push f5');
    expect(appendPlan('Castle short', 'Push f5')).toBe('Castle short\n\nPush f5');
    expect(appendPlan('Castle short\n\nPush f5', 'Push f5')).toBe('Castle short\n\nPush f5');
    expect(appendPlan('Castle short', '  ')).toBe('Castle short');
  });
});

/* ------------------------------------------------------------------ stored */

const row = (chapterId: string, gameId: string, extra: Partial<ModelGame> = {}): ModelGame => ({
  id: modelGameId(chapterId, gameId),
  chapterId,
  color: 'white',
  white: 'Alpha, A.',
  black: 'Beta, B.',
  result: '1-0',
  winner: 'white',
  gameId,
  sans: split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6'),
  branch: split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3'),
  createdAt: 1,
  ...extra,
});

describe('model games in the database', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('go with their chapter when it is deleted', async () => {
    const a = await createRepertoire('Italian', 'white');
    const b = await createRepertoire('Ruy Lopez', 'white');
    await addModelGame(row(a.id, 'g1'));
    await addModelGame(row(a.id, 'g2'));
    await addModelGame(row(b.id, 'g3'));
    // Adding the same game again keeps the one there.
    await addModelGame(row(a.id, 'g1', { plan: 'other' }));
    expect((await db.modelGames.get(modelGameId(a.id, 'g1')))!.plan).toBeUndefined();
    expect((await db.modelGames.get(modelGameId(a.id, 'g1')))!.modifiedAt).toBeTypeOf('number');
    await deleteRepertoire(a.id);
    expect((await db.modelGames.toArray()).map((g) => g.gameId)).toEqual(['g3']);
    await removeModelGame(modelGameId(b.id, 'g3'));
    expect(await db.modelGames.count()).toBe(0);
  });

  it('move to the chapter a chapter is merged into, keeping what you wrote', async () => {
    const a = await createRepertoire('Italian', 'white');
    const b = await createRepertoire('Italian 2', 'white');
    await addLine(a.id, split('e4 e5 Nf3 Nc6 Bc4'));
    await addLine(b.id, split('e4 e5 Nf3 Nc6 Bc4 Bc5'));
    await addModelGame(row(a.id, 'g1', { plan: 'Mine', studiedAt: 5 }));
    await addModelGame(row(a.id, 'g2', { plan: 'From a' }));
    await addModelGame(row(b.id, 'g2'));
    await mergeChapter(a.id, b.id);
    const all = (await db.modelGames.toArray()).sort((x, y) => x.gameId.localeCompare(y.gameId));
    expect(all.map((g) => [g.id, g.chapterId, g.plan, g.studiedAt])).toEqual([
      [modelGameId(b.id, 'g1'), b.id, 'Mine', 5],
      [modelGameId(b.id, 'g2'), b.id, 'From a', undefined],
    ]);
    expect(inChapter(row('x', 'g'), 'y')).toEqual(row('y', 'g'));
  });

  it('go with the part a split chapter whose lines they follow longest', async () => {
    const big = await createRepertoire('e4', 'white');
    await addLine(big.id, split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3'));
    await addLine(big.id, split('e4 c5 Nf3 d6 d4'));
    const { graph } = (await loadGraph(big.id))!;
    const ids = (line: string) => graph.pathTo(keyAfter(split(line)))!.map((m) => m.id);
    await addModelGame(row(big.id, 'italian'));
    await addModelGame(row(big.id, 'sicilian', { sans: split('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6') }));
    const [it, si] = await splitChapter(big.id, [
      { name: 'Italian', moveIds: ids('e4 e5 Nf3 Nc6 Bc4 Bc5 c3') },
      { name: 'Sicilian', moveIds: ids('e4 c5 Nf3 d6 d4') },
    ]);
    const all = await db.modelGames.toArray();
    expect(Object.fromEntries(all.map((g) => [g.gameId, g.chapterId]))).toEqual({ italian: it, sicilian: si });
  });

  it('saving a study keeps the plan and guesses, and adds the plan to the end of your line', async () => {
    const ch = await createRepertoire('Italian', 'white');
    await addLine(ch.id, split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3'));
    const { graph } = (await loadGraph(ch.id))!;
    const end = followLines(graph, row(ch.id, 'g').sans).lineEnd!;
    expect(end.san).toBe('d3');
    await setMovePlan(end.id, 'Nbd2-f1-g3');
    await addModelGame(row(ch.id, 'g', { guesses: { right: 1, total: 2 } }));
    const id = modelGameId(ch.id, 'g');
    await saveStudy(id, { plan: ' Kingside play with Ng3 and f4 ', lineEnd: end.id });
    let g = (await db.modelGames.get(id))!;
    expect([g.plan, g.guesses, typeof g.studiedAt]).toEqual(['Kingside play with Ng3 and f4', { right: 1, total: 2 }, 'number']);
    expect((await db.moves.get(end.id))!.plan).toBe('Nbd2-f1-g3\n\nKingside play with Ng3 and f4');
    // Again: not twice. Without the line end, only the game's plan.
    await saveStudy(id, { plan: 'Kingside play with Ng3 and f4', guesses: { right: 3, total: 4 }, lineEnd: end.id });
    await saveStudy(id, { plan: 'Something else', guesses: { right: 0, total: 0 } });
    g = (await db.modelGames.get(id))!;
    expect([g.plan, g.guesses]).toEqual(['Something else', { right: 3, total: 4 }]);
    expect((await db.moves.get(end.id))!.plan).toBe('Nbd2-f1-g3\n\nKingside play with Ng3 and f4');
  });

  it('are in backups', async () => {
    const { exportBackup, importBackup } = await import('../services/backup');
    const ch = await createRepertoire('Italian', 'white');
    await addModelGame(row(ch.id, 'g1', { plan: 'A plan' }));
    const file = await exportBackup();
    await db.modelGames.clear();
    await importBackup(file);
    expect((await db.modelGames.toArray()).map((g) => g.plan)).toEqual(['A plan']);
  });
});

describe('model games in sync', () => {
  it("drops a model game whose chapter is gone on the other device", () => {
    const local = emptySnapshot();
    local.repertoires.set('kept', { id: 'kept', name: 'Kept', color: 'white', createdAt: 1, updatedAt: 1 });
    local.modelGames.set('kept|g', row('kept', 'g'));
    local.modelGames.set('gone|g', row('gone', 'g'));
    const result = mergeSync({ local, remote: null, base: null, now: 100 });
    expect(result.deletes.modelGames).toEqual(['gone|g']);
    expect(result.doc.tables.modelGames.rows.map((r) => r.id)).toEqual(['kept|g']);
  });
  it("keeps a pawn structure's model games (from Positional and the library): their chapter is a structure", () => {
    const local = emptySnapshot();
    const id = 'pos:white:e4.d4|lumbra:123';
    local.modelGames.set(id, row('pos:white:e4.d4', 'lumbra:123'));
    const result = mergeSync({ local, remote: null, base: null, now: 100 });
    expect(result.deletes.modelGames ?? []).toEqual([]);
    expect(result.doc.tables.modelGames.rows.map((r) => r.id)).toEqual([id]);
  });
});

describe('a model game’s notes, from your course', () => {
  // (Made up, laid out as Chessable copies a line: the move numbers and notes, no moves.)
  const copy = readFileSync(new URL('./fixtures/chessableCopy.txt', import.meta.url), 'utf8');
  const game = 'd4 d5 c4 c6 Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O Ne5 Nfd7 Nc3 Nxe5 dxe5 dxc4 Qxd8 Rxd8 Bg5 Re8 Ne4 Nd7 Bf4'.split(' ');

  it("puts Chessable's notes on the moves entered by hand, by number, and the rest once their moves are in", () => {
    const first = withPastedNotes({ sans: game.slice(0, 12) }, readPastedLine(copy, game.slice(0, 12), 12, 'white'), true);
    expect(first.sans).toEqual(game.slice(0, 12)); // (no moves in Chessable's copy: none go on)
    expect(Object.keys(first.notes).map(Number)).toEqual([3, 4, 5, 6, 7, 11]);
    expect(first.notes[3]).toMatch(/^Black keeps the bishop's diagonal open/);
    // The rest of the moves entered, the same copy pasted again: only the notes still missing go on.
    const all = withPastedNotes({ sans: game, notes: first.notes }, readPastedLine(copy, game, game.length, 'white'), true);
    expect(all.notesAdded).toBe(7);
    expect(all.notes[3]).toBe(first.notes[3]);
  });

  it('a copy with the moves in it puts its notes on them, and goes on with a game you’re entering', () => {
    const text = '1.e4 c6 2.d4 d5 The main move. 3.e5! Bf5';
    const r = withPastedNotes({ sans: ['e4'] }, readPastedLine(text, ['e4'], 1, 'white'), true);
    expect(r.sans).toEqual(split('e4 c6 d4 d5 e5 Bf5'));
    expect([r.notes[3], r.glyphs[4], r.movesAdded]).toEqual(['The main move.', ['!'], 5]);
    // A master game's moves stay as they are; where the copy disagrees with the game, its notes stop.
    const master = withPastedNotes({ sans: split('e4 c6 d4 d5 Nc3') }, readPastedLine(text, split('e4 c6 d4 d5 Nc3'), 5, 'white'), false);
    expect([master.sans.length, master.notes[3], master.glyphs[4]]).toEqual([5, 'The main move.', undefined]);
  });

  it('a variation is one of yours or one of theirs by the move it replaces', () => {
    expect([variationSide({ ply: 10 }, 'white'), variationSide({ ply: 11 }, 'white'), variationSide({ ply: 11 }, 'black')]).toEqual(['yours', 'theirs', 'yours']);
  });
});

describe('the engine pass and the branches left', () => {
  it('splits what the engine found into your side’s misses and their better defenses, the engine’s own moves aside', () => {
    const sans = split('e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5');
    // Before each move: level, then White's Nxe5 (ply 6) gives a lot away and Black's 3...Nd4 (ply 5) a little.
    const evals = [20, 20, 20, 20, 20, 30, 250, -300, -310].map((cp) => ({ cp }));
    const best = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'd4d5', null, null];
    const f = engineFindings({ sans, color: 'white', engine: { depth: 16, analyzedAt: 1, evals, best } });
    expect(f.yours.map((x) => [x.ply, x.judgement])).toEqual([[6, 'blunder']]);
    expect(f.theirs.map((x) => x.ply)).toEqual([5]);
    // Your moves that were the engine's own lose nothing, whatever the next look says.
    const same = engineFindings({ sans, color: 'white', engine: { depth: 16, analyzedAt: 1, evals, best: best.map((b, i) => (i === 6 ? 'f3e5' : b)) } });
    expect(same.yours).toEqual([]);
    expect(engineFindings({ sans, color: 'white' })).toEqual({ yours: [], theirs: [] });
  });

  it('the main branches no kept game reaches, by any move order', () => {
    const g = graphOf('white', ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3']);
    const bs = chapterBranches(g);
    expect(bs.map((b) => b.sans.at(-1))).toEqual(['c3', 'd3']);
    expect(gameReaches(split('Nf3 Nc6 e4 e5 Bc4 Bc5 c3 Nf6'), bs[0].key)).toBe(true);
    expect(branchesWithout(bs, [{ sans: split('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4') }]).map((b) => b.sans.at(-1))).toEqual(['d3']);
    expect(branchesWithout(bs, [])).toHaveLength(2);
  });
});

describe('what a model game teaches: two or three ideas', () => {
  it('keeps them one a line in the plan, and a plan written as one sentence before is one idea', () => {
    expect(planOf(['Pressure on h7 and f7.', '', ' g4 wins the pawn back.\nThen Bg2. ', 'Bd5 hits f7.'])).toBe('Pressure on h7 and f7.\ng4 wins the pawn back. Then Bg2.\nBd5 hits f7.');
    expect(planIdeas('Pressure on h7 and f7.\ng4 wins the pawn back. Then Bg2.\n\nBd5 hits f7.')).toEqual(['Pressure on h7 and f7.', 'g4 wins the pawn back. Then Bg2.', 'Bd5 hits f7.']);
    expect(planIdeas('Play for the f5 break.')).toEqual(['Play for the f5 break.']);
    expect([planIdeas(undefined), planOf(['', ' '])]).toEqual([[], undefined]);
  });
});
