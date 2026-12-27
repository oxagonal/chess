import { describe, expect, it } from 'vitest';
import { RepGraph } from '../lib/graph';
import { movesFromLines } from '../lib/lines';
import { ownWay } from '../lib/chapters';
import { addedSince, analyzeAsPlayed, analyzeGame, prepQuiet, prepThere, strayInPrep, type PrepSummary } from '../lib/prep';
import type { StoredGame } from '../lib/types';

const game = (sans: string, color: 'white' | 'black' = 'black'): StoredGame =>
  ({ id: 'g', source: 'lichess', account: 'me', url: '', white: 'W', black: 'B', userColor: color, result: '*', timeClass: 'blitz', rated: true, playedAt: 1, sans: sans.split(' ') }) as StoredGame;

describe('back in prep', () => {
  // Four Knights Sicilian, by 2.Nf3.
  const graph = new RepGraph('black', movesFromLines('r', 'black', ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Nf6']));
  const reps = [{ rep: { id: 'black', name: 'Black', color: 'black' as const }, graph }];

  it('notices when the game transposes back into your prep after leaving it', () => {
    // 2.Nc3 is off your book, but 5.Nxd4 brings the Four Knights back; your prep ends after 5...Nf6.
    const r = analyzeGame(game('e4 c5 Nc3 e6 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Ndb5'), reps, { rejoins: true });
    expect(r.kind).toBe('opponent-deviated');
    expect(r.ply).toBe(2);
    expect(r.rejoins).toHaveLength(1);
    expect(r.rejoins![0]).toMatchObject({ ply: 8, inBook: 1, left: { kind: 'end-of-prep', ply: 10, played: 'Ndb5' } });
  });

  it('says so when you leave it again once back, and stays quiet when the game never returns', () => {
    const r = analyzeGame(game('e4 c5 Nc3 e6 Nf3 Nc6 d4 cxd4 Nxd4 d6'), reps, { rejoins: true });
    expect(r.rejoins![0].left).toMatchObject({ kind: 'you-deviated', ply: 9, played: 'd6', expected: ['Nf6'] });
    expect(analyzeGame(game('e4 c5 c3 d5 exd5 Qxd5'), reps, { rejoins: true }).rejoins).toBeUndefined();
    expect(analyzeGame(game('e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Nf6'), reps).kind).toBe('still-in-book');
  });
});

describe('a gambit tried in one game', () => {
  // White's prep: 2.c4 against 1...d5, and the French Advance by 1.d4 e6 2.e4. The game goes 1.d4 d5 2.e4 e6, back in the French.
  const prep = ['d4 d5 c4 e6 Nc3', 'd4 e6 e4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3'];
  const played = 'd4 d5 e4 e6 e5 c5 c3 Nc6 Nf3 g6 Bd3';
  const sans = played.split(' ');
  const graph = new RepGraph('white', movesFromLines('r', 'white', prep));
  // The file after the game's own moves were added to it.
  const since = new RepGraph('white', movesFromLines('r', 'white', [...prep, played]).map((m) => ({ ...m, createdAt: graph.edge(m.fromKey, m.san) ? 0 : 5 })));

  it('opens by your prep’s own move order, so adding a move there doesn’t add the gambit', () => {
    expect(ownWay(sans, [graph])).toEqual('d4 e6 e4 d5 e5 c5 c3 Nc6 Nf3 g6 Bd3'.split(' '));
    // Before it came back, it's the game's own moves; so is a line your file has in that order.
    expect(ownWay(sans.slice(0, 3), [graph])).toEqual(['d4', 'd5', 'e4']);
    expect(ownWay('d4 d5 c4 e6 Nf3'.split(' '), [graph])).toEqual('d4 d5 c4 e6 Nf3'.split(' '));
    expect(ownWay(sans, [])).toEqual(sans);
  });

  it('is never your prep in that game’s review, even once it’s in your file', () => {
    const r = analyzeAsPlayed(game(played, 'white'), [{ rep: { id: 'white', name: 'White', color: 'white' as const }, graph: since }], { rejoins: true });
    expect(r).toMatchObject({ kind: 'you-deviated', played: 'e4', expected: ['c4'] });
    expect(since.childrenOf(r.key!).map((m) => m.san).sort()).toEqual(['c4', 'e4']);
    expect(prepThere(since, r.key!, [r.played]).map((m) => m.san)).toEqual(['c4']);
    expect(strayInPrep(since, r)?.san).toBe('e4');
    expect(strayInPrep(graph, r)).toBeUndefined();
  });
});

describe('replaying games', () => {
  it('works out the same positions when games share their first moves', async () => {
    const { gameKeys } = await import('../lib/prep');
    const { playSan, startPos, START_KEY } = await import('../lib/chess');
    const lines = ['e4 d5 e5 f5 exf6 Nxf6 Nf3 e6 Be2 Be7 O-O O-O', 'e4 d5 e5 f5 Nf3 e6 Be2 Be7 O-O Nh6', 'e4 d5 exd5 Qxd5 Nc3 Qa5', 'e4 d5 e5 f5 exf6 exf6 Qh5+ g6'];
    lines.forEach((l, i) => {
      const sans = l.split(' ');
      let pos = startPos();
      const want = [START_KEY];
      for (const s of sans) {
        const r = playSan(pos, s)!;
        want.push(r.key);
        pos = r.pos;
      }
      expect(gameKeys({ id: `t${i}`, sans }).keys).toEqual(want);
    });
    // A move that doesn't replay stops it there.
    expect(gameKeys({ id: 'bad', sans: ['e4', 'd5', 'Ke3'] }).keys).toHaveLength(3);
  });
});

describe('a game checked against your lines as they were when you played it', () => {
  // Before the game you had 4.Bd2 Be7; after it (they took on d2 and you played Nxd2) you added 5.Qxd2.
  const before = movesFromLines('r', 'white', ['d4 Nf6 c4 e6 g3 Bb4+ Bd2 Be7']).map((m) => ({ ...m, createdAt: 0 }));
  const after = movesFromLines('r', 'white', ['d4 Nf6 c4 e6 g3 Bb4+ Bd2 Bxd2+ Qxd2'])
    .filter((m) => !before.some((b) => b.id === m.id))
    .map((m) => ({ ...m, createdAt: 1_000 }));
  const graph = new RepGraph('white', [...before, ...after]);
  const reps = [{ rep: { id: 'white', name: 'White', color: 'white' as const }, graph }];
  const played = { ...game('d4 Nf6 c4 e6 g3 Bb4+ Bd2 Bxd2+ Nxd2 O-O', 'white'), playedAt: 500 };

  it("isn't forgot prep when the answer was added after the game: they left your lines, and you've added it since", () => {
    // Against your lines now it looks forgotten…
    expect(analyzeGame(played, reps)).toMatchObject({ kind: 'you-deviated', played: 'Nxd2', expected: ['Qxd2'] });
    // …but when you played it, 4...Bxd2+ wasn't in them.
    const r = analyzeAsPlayed(played, reps);
    expect(r).toMatchObject({ kind: 'opponent-deviated', played: 'Bxd2+', ply: 7 });
    expect(addedSince(played, graph, r)).toMatchObject({ ply: 8, moves: ['Qxd2'], played: 'Nxd2' });
    // And the line you added there since isn't the game "coming back into your prep".
    expect(analyzeAsPlayed(played, reps, { rejoins: true }).rejoins).toBeUndefined();
  });

  it('a game from before you had lines for it at all is checked against your lines now', () => {
    const newer = new RepGraph('white', [...before, ...after].map((m) => ({ ...m, createdAt: 1_000 })));
    const r = analyzeAsPlayed(played, [{ rep: { id: 'white', name: 'White', color: 'white' as const }, graph: newer }]);
    expect(r).toMatchObject({ kind: 'you-deviated', played: 'Nxd2' });
  });

  it('…as they were when its review was opened: a move added from the review stays the one added there', () => {
    const line = movesFromLines('r', 'white', ['d4 Nf6 c4 e6 g3 Bb4+ Bd2 Bxd2+ Nxd2']).map((m) => ({ ...m, createdAt: m.san === 'Nxd2' ? 2_000 : 1_000 }));
    const graph = new RepGraph('white', line);
    const reps = [{ rep: { id: 'white', name: 'White', color: 'white' as const }, graph }];
    // Against your lines now the place has moved on to the next move…
    expect(analyzeAsPlayed(played, reps)).toMatchObject({ kind: 'end-of-prep', ply: 9 });
    // …against those of when it was opened it hasn't.
    const r = analyzeAsPlayed(played, reps, { now: 1_500 });
    expect(r).toMatchObject({ kind: 'end-of-prep', ply: 8 });
    expect(addedSince(played, graph, r)).toMatchObject({ ply: 8, moves: ['Nxd2'] });
  });
});

describe('leaving your prep on purpose', () => {
  // White: the Italian by 2.Nf3; the game tried the Vienna (2.Nc3).
  const graph = new RepGraph('white', movesFromLines('w', 'white', ['e4 e5 Nf3 Nc6 Bc4 Bc5']));
  const reps = [{ rep: { id: 'white', name: 'White', color: 'white' as const }, graph }];

  it('is a different opening, not forgotten prep, once the game is marked so', () => {
    // Played after the lines were written.
    const vienna = { ...game('e4 e5 Nc3 Nf6 f4', 'white'), playedAt: Date.now() + 86_400_000 };
    expect(analyzeAsPlayed(vienna, reps)).toMatchObject({ kind: 'you-deviated', played: 'Nc3', expected: ['Nf3'] });
    const marked = { ...vienna, prepOnPurpose: true };
    expect(analyzeAsPlayed(marked, reps)).toMatchObject({ kind: 'other-opening', onPurpose: true, played: 'Nc3', expected: ['Nf3'] });
    // An opponent leaving your prep isn't changed by it.
    expect(analyzeAsPlayed({ ...game('e4 d5 exd5', 'white'), playedAt: vienna.playedAt, prepOnPurpose: true }, reps).kind).toBe('opponent-deviated');
  });
});

describe("Home's recent games against your prep", () => {
  const byKind = (over: Partial<Record<string, number>> = {}) =>
    ({ 'no-repertoire': 0, 'other-opening': 0, 'you-deviated': 0, 'opponent-deviated': 0, 'end-of-prep': 0, 'still-in-book': 0, ...over }) as PrepSummary['byKind'];

  it('says it in one line when all three figures are 0', () => {
    expect(prepQuiet({ games: 16, byKind: byKind({ 'no-repertoire': 16 }), avgBookPlies: 0 })).toBe('None of the 16 games in this period went down your lines.');
    expect(prepQuiet({ games: 1, byKind: byKind(), avgBookPlies: 0.05 })).toMatch(/^The one game/);
  });

  it('leaves it to the figures when any of them is not 0', () => {
    expect(prepQuiet({ games: 16, byKind: byKind(), avgBookPlies: 24.8 })).toBeUndefined();
    expect(prepQuiet({ games: 16, byKind: byKind({ 'you-deviated': 1 }), avgBookPlies: 0 })).toBeUndefined();
    expect(prepQuiet({ games: 16, byKind: byKind({ 'opponent-deviated': 2 }), avgBookPlies: 0 })).toBeUndefined();
    // (No games: "No games in this period", not this line.)
    expect(prepQuiet({ games: 0, byKind: byKind(), avgBookPlies: 0 })).toBeUndefined();
  });
});
