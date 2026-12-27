import { describe, expect, it } from 'vitest';
import { cardPly, gameCards, gameMistakes, isDueCard, missedCard, mistakeAt, needsUpgrade, REVIEW_DAYS, reviewed, solutionLine, staleGameCard, startOfDay } from '../lib/tacticCards';
import { puzzleStart } from '../lib/puzzle';
import { missedTactics } from '../lib/review';
import { playSan, startPos } from '../lib/chess';
import type { StoredGame } from '../lib/types';
import type { LichessPuzzle } from '../lib/puzzle';

const puzzle = { game: { id: 'g', pgn: 'e4' }, puzzle: { id: 'abc', rating: 1800, plays: 1, solution: ['e2e4'], themes: [], initialPly: 0 } } as unknown as LichessPuzzle;
const DAY = 86_400_000;
const noon = new Date(2026, 10, 22, 12, 0).getTime();

describe('missed puzzles as spaced cards', () => {
  it('a miss comes back the next day, not in an hour', () => {
    const c = missedCard(puzzle, noon);
    expect(c.id).toBe('p:abc');
    expect(c.due).toBe(startOfDay(noon) + DAY);
    expect(isDueCard(c, noon + 3 * 3600_000)).toBe(false);
    expect(isDueCard(c, startOfDay(noon) + DAY + 1)).toBe(true);
  });
  it('a mistake from your game solved in time: 3 days, then done after two in a row; missed again: back to a day', () => {
    const c = { ...missedCard(puzzle, noon), source: 'game' as const };
    const once = reviewed(c, true, noon + DAY);
    expect([once.streak, once.step, once.retired]).toEqual([1, 1, undefined]);
    expect(once.due).toBe(startOfDay(noon + DAY) + REVIEW_DAYS[1] * DAY);
    const twice = reviewed(once, true, noon + 4 * DAY);
    expect(twice.retired).toBe(true);
    const again = reviewed(once, false, noon + 4 * DAY);
    expect([again.streak, again.step, again.retired]).toEqual([0, 0, undefined]);
    expect(again.due).toBe(startOfDay(noon + 4 * DAY) + DAY);
    expect(isDueCard(twice, noon + 100 * DAY)).toBe(false);
  });
  it('missing a puzzle you already had keeps when it was first missed', () => {
    const first = missedCard(puzzle, noon);
    const later = missedCard(puzzle, noon + 10 * DAY, reviewed(first, true, noon + DAY));
    expect([later.createdAt, later.streak, later.step]).toEqual([noon, 0, 0]);
  });
});

describe('mistakes in your games as cards', () => {
  it('a blunder where many moves held is put as every card is: your position before it, nothing said (your crucial swings, not theirs)', () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#. You are Black: 3...Nf6 is your blunder; 2.Qh5 isn't yours.
    const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
    const cp = (v: number) => ({ cp: v });
    const game = {
      id: 'lichess:abc', white: 'Opp', black: 'Me', whiteElo: 2000, blackElo: 2100, userColor: 'black', timeClass: 'blitz', playedAt: 5, sans,
      review: { depth: 18, analyzedAt: 1, complete: true, evals: [cp(30), cp(30), cp(20), cp(-50), cp(0), cp(10), { mate: 1 }, { mate: 0 }], best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d3', 'g7g6', 'h5f7', null] },
    } as unknown as StoredGame;
    const cards = gameCards(game, noon);
    expect(cards.map((c) => c.id)).toEqual(['g:lichess:abc:5']);
    const [c] = cards;
    // About equal before 3...Nf6?? (many moves held): a move that holds to find (g6, or another), their punishment
    // (4.Qxf7#) kept for a miss to play, and held kept for what a reason tapped means.
    expect([c.game!.kind, c.game!.held, c.game!.played, c.game!.opponent, c.puzzle.puzzle.solution, c.game!.punishLine, c.game!.theyPlayed]).toEqual(['best', true, 'Nf6', 'Opp', ['g7g6'], ['h5f7'], 'Qxf7#']);
    expect(c.game!.betterMove).toBeUndefined();
    // It starts before your 3...Nf6, Black to move, after their 3.Bc4.
    const start = puzzleStart(c.puzzle)!;
    expect([start.color, start.lastMove]).toEqual(['black', 'f1c4']);
    expect(c.due).toBe(startOfDay(noon) + DAY);
  });
});

describe('only real mistakes become cards', () => {
  const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
  const cp = (v: number) => ({ cp: v });
  const game = (evals: { cp?: number; mate?: number }[], best: (string | null)[], extra = {}) =>
    ({ id: 'lichess:w', white: 'Me', black: 'Opp', userColor: 'white', timeClass: 'blitz', playedAt: 5, sans, review: { depth: 18, analyzedAt: 1, complete: true, evals, best }, ...extra }) as unknown as StoredGame;
  it('two pawns given back in a won position is no mistake (+9.3 → +7.1: a few points of win chance)', () => {
    // You are White; 3.Bc4 drops from +9.3 to +7.1 — a 220-centipawn swing, but still winning.
    const g = game([cp(30), cp(30), cp(930), cp(930), cp(930), cp(710), cp(710), { mate: 0 }], ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'g1f3', 'g8f6', 'h5f7', null]);
    expect(gameMistakes(g).map((m) => m.ply)).not.toContain(4);
    expect(gameCards(g, noon)).toEqual([]);
  });
  it("the engine's own move is no mistake, whatever the numbers before and after it say", () => {
    const g = game([cp(30), cp(30), cp(20), cp(20), cp(300), cp(-300), cp(-300), { mate: 0 }], ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7', null]);
    expect(gameMistakes(g).map((m) => m.ply)).not.toContain(4);
  });
  it('old cards like that are dropped; real ones and the moves you marked stay', () => {
    const g = game([cp(30), cp(30), cp(20), cp(20), cp(20), cp(20), cp(20), { mate: 0 }], ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'd2d3', 'g8f6', 'h5f7', null]);
    const card = (kind: 'punish' | 'best', engine: string, before: number, after: number) =>
      ({ id: 'g:lichess:w:4', source: 'game', puzzle: { puzzle: { solution: [kind === 'best' ? engine : 'g8f6'] } }, game: { id: 'lichess:w', kind, best: cp(before), after: cp(after), ...(kind === 'punish' ? { betterMove: engine } : {}) } }) as never;
    // 3.Bc4 from +9.3 to +7.1: dropped.
    expect(staleGameCard(card('punish', 'd2d3', 930, 710), g)).toBe(true);
    // 3.Bc4 was the engine's pick (36.Kg2 in your game): dropped.
    expect(staleGameCard(card('punish', 'f1c4', 30, -200), g)).toBe(true);
    expect(staleGameCard(card('best', 'f1c4', 300, 0), g)).toBe(true);
    // A real blunder stays.
    expect(staleGameCard(card('punish', 'd2d3', 30, -300), g)).toBe(false);
    // Lost before it (−2.7, the best move −3.6 deeper): every move loses — dropped.
    expect(staleGameCard(card('punish', 'd2d3', -270, -510), g)).toBe(true);
    // Marked ? yourself: stays.
    const mine = { ...g, annotations: { 4: { glyphs: ['?'] } } } as unknown as StoredGame;
    expect(staleGameCard(card('punish', 'd2d3', 930, 710), mine)).toBe(false);
  });
});

describe('a blunder when you were worse', () => {
  it('many moves kept it at about −1.5, yours lost more: their punishment to find; old cards are sorted again', () => {
    const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
    const cp = (v: number) => ({ cp: v });
    // You are Black; before 3...Nf6 White is +1.5, the second-best move +1.9 (barely worse).
    const evals = [cp(30), cp(30), cp(20), cp(120), cp(140), cp(150), { mate: 1 }, { mate: 0 }];
    const game = {
      id: 'lichess:x:y', white: 'Opp', black: 'Me', userColor: 'black', timeClass: 'blitz', playedAt: 5, sans,
      review: { depth: 18, analyzedAt: 1, complete: true, evals, second: evals.map((_, i) => (i === 5 ? cp(190) : null)), best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d3', 'g7g6', 'h5f7', null] },
    } as unknown as StoredGame;
    const m = mistakeAt(game, 5);
    expect([m.kind, m.reply]).toEqual(['punish', 'h5f7']);
    // Already lost before it (+3.95, every move losing): no card.
    const lost = { ...game, review: { ...game.review!, evals: evals.map((e, i) => (i === 5 ? cp(395) : e)) } } as StoredGame;
    expect(gameCards(lost, noon).filter((x) => x.id.endsWith(':5'))).toEqual([]);
    const [c] = gameCards(game, noon).filter((x) => x.id.endsWith(':5'));
    // The game's id has colons; the move's index is the last part.
    expect([cardPly(c), c.game!.best, c.game!.after]).toEqual([5, cp(150), { mate: 1 }]);
    expect(needsUpgrade(c)).toBe(false);
    expect(needsUpgrade({ ...c, game: { ...c.game!, kind: undefined } })).toBe(true);
  });
});

describe('mistakes you marked yourself', () => {
  it('your ? and ?? moves count (not theirs), with the Stockfish box’s best move where it looked — no computer review needed', () => {
    const game = {
      id: 'g2', white: 'Me', black: 'Opp', userColor: 'white', timeClass: 'rapid', playedAt: 1,
      sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4'],
      annotations: { 2: { glyphs: ['?'] }, 3: { glyphs: ['??'] }, 4: { glyphs: ['!'] } },
      liveEvals: { 2: { cp: 40, depth: 20, best: 'd2d4' } },
    } as unknown as StoredGame;
    // Ply 2 (2.Nf3?) is yours and marked; ply 3 is theirs; ply 4 is marked "!".
    // About equal before it: a blunder where many moves held. The engine's move before yours is known (the Stockfish
    // box looked there): that's all its card needs.
    expect(gameMistakes(game)).toEqual([{ ply: 2, kind: 'punish', best: 'd2d4', before: { cp: 40, mate: undefined }, reply: undefined, after: undefined }]);
    expect(gameCards(game, noon).map((c) => [c.id, c.game!.kind, c.puzzle.puzzle.solution[0], c.game!.punishLine])).toEqual([['g:g2:2', 'best', 'd2d4', undefined]]);
    // With their reply known too (the Stockfish box looked there), it comes along for a miss to play.
    const seen = { ...game, liveEvals: { ...game.liveEvals, 3: { cp: 250, depth: 20, best: 'f8c5' } } } as unknown as StoredGame;
    expect(gameCards(seen, noon).map((c) => [c.id, c.game!.kind, c.puzzle.puzzle.solution[0], c.game!.played, c.game!.punishLine])).toEqual([['g:g2:2', 'best', 'd2d4', 'Nf3', ['f8c5']]]);
    // Marked where Stockfish hasn't looked: found, but without the engine's move yet (added when it's made a card).
    const unseen = { ...game, liveEvals: undefined } as StoredGame;
    expect(gameMistakes(unseen)).toEqual([{ ply: 2, kind: 'punish', best: undefined, before: undefined, reply: undefined, after: undefined }]);
    expect(gameCards(unseen, noon)).toEqual([]);
  });
});

describe('missed tactics', () => {
  it('a strong move that stood out, not played — not when the second-best was about as good', () => {
    const sans = ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'Nxe5', 'Bxd1', 'Bxf7+'];
    const ucis: string[] = [];
    let pos = startPos();
    for (const san of sans) {
      const r = playSan(pos, san)!;
      ucis.push(r.uci);
      pos = r.pos;
    }
    const ev = (cp: number) => ({ cp });
    // Before White's 5th move best play is +4 (ply 8); the move played leaves +0.2.
    const review = {
      depth: 18, analyzedAt: 1, complete: true,
      evals: [30, 30, 30, 40, 40, 40, 40, 40, 400, 20, 30, 30].map(ev),
      best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'b1c3', 'g8f6', 'h2h3', 'f8g7', 'c3d5', 'g4d1', null, null],
    };
    expect(missedTactics(review, ucis).map((t) => [t.ply, t.mover])).toEqual([[8, 'white']]);
    // The second-best move nearly as good: no single move to find.
    const near = { ...review, second: review.evals.map((_, i) => (i === 8 ? ev(380) : null)) };
    expect(missedTactics(near, ucis)).toEqual([]);
    // Far below: still a missed tactic, with how far it stood out.
    const far = { ...review, second: review.evals.map((_, i) => (i === 8 ? ev(30) : null)) };
    expect(missedTactics(far, ucis)[0].gap).toBeGreaterThan(20);
    // Played as Black, it's their missed tactic: your 4...g6 was a blunder they let you off. Its card is your
    // position before it (the engine's 4...Bg7 to find, or another that holds), the punishment they missed (5.Nd5)
    // kept for a miss to play.
    const game = {
      id: 'g3', white: 'Opp', black: 'Me', userColor: 'black', timeClass: 'blitz', playedAt: 1, sans, review: far,
    } as unknown as StoredGame;
    const cards = gameCards(game, noon);
    expect(cards.map((c) => [c.id, c.game!.kind, c.game!.held, c.game!.played, c.puzzle.puzzle.solution[0], c.game!.punishLine, c.game!.theyPlayed])).toContainEqual(['g:g3:7', 'best', true, 'g6', 'f8g7', ['c3d5'], 'Nxe5']);
    expect(cards.every((c) => Number(c.id.split(':').pop()) % 2 === 1)).toBe(true);
  });
});

describe('a game card asks for the whole line', () => {
  const play = (sans: string[]) => {
    let pos = startPos();
    const ucis: string[] = [];
    for (const san of sans) {
      const r = playSan(pos, san)!;
      ucis.push(r.uci);
      pos = r.pos;
    }
    return { pos, ucis };
  };
  const game =
    'd4 c6 c4 Nf6 Nf3 d5 g3 g6 Bg2 Bg7 O-O dxc4 Ne5 O-O Nc3 Nbd7 Nxc4 Re8 Bg5 h6 Bf4 g5 Bd2 Nb6 Ne5 Nfd7 Nf3 f5 e3 Nf6 Ne5 Be6 Rc1 Bf7 Na4 Nbd5 Nc5 Rb8 Nxf7 Kxf7 e4 fxe4 Nxe4 Nxe4 Bxe4 Nf6 Qb3+ Kf8 Qd3 Nxe4 Qxe4 e5 Bb4+ Kg8 dxe5 Rxe5 Qg6 Re2 Rcd1 Qe8 Qxe8+ Rbxe8 Rd7 Rxb2'.split(' ');
  it('a sacrifice: through the move that wins the material back (33.Rxg7+ Kxg7 34.Bc3+ Kg6 35.Bxb2)', () => {
    const { pos } = play(game);
    const after = (sans: string[]) => {
      let p = pos;
      return sans.map((san) => {
        const r = playSan(p, san)!;
        p = r.pos;
        return r.uci;
      });
    };
    const pv = after(['Rxg7+', 'Kxg7', 'Bc3+', 'Kg6', 'Bxb2', 'Re2', 'Rb1']);
    expect(solutionLine(pos, pv)).toEqual(pv.slice(0, 5));
  });
  it('a quiet line: all of it, ending on your move (cut to only moves later); a mate: through the mate', () => {
    const quiet = play(['e4', 'e5']);
    const ucis = play(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']).ucis.slice(2);
    expect(solutionLine(quiet.pos, ucis)).toEqual(ucis.slice(0, 3));
    const scholars = play(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6']);
    expect(solutionLine(scholars.pos, play([...['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'], 'Qxf7#']).ucis.slice(6))).toEqual(['h5f7']);
  });
});

describe('a missed tactic wins something; a strong positional move is not one', () => {
  it('Légal’s mate is a tactic; a quiet knight move (however good) is not', () => {
    const sans = ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'h3', 'Bxf3'];
    const ucis: string[] = [];
    let pos = startPos();
    for (const san of sans) {
      const r = playSan(pos, san)!;
      ucis.push(r.uci);
      pos = r.pos;
    }
    const ev = (cp: number) => ({ cp });
    const review = {
      depth: 18, analyzedAt: 1, complete: true,
      evals: [30, 30, 30, 40, 40, 40, 40, 40, 400, 20, 30].map(ev),
      best: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'b1c3', 'g8f6', 'h2h3', 'f8g7', 'f3e5', 'g4d1', null],
      second: [30, 30, 30, 40, 40, 40, 40, 40, 30, 20, 30].map(ev),
    };
    const at8 = (line: string[]) => missedTactics({ ...review, lines: review.evals.map((_, i) => (i === 8 ? line : null)) }, ucis).find((t) => t.ply === 8)!;
    // 5.Nxe5! Bxd1 6.Bxf7+ Ke7 7.Nd5#
    expect(at8(['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5']).tactic).toBe(true);
    // The same move with a quiet follow-up: no mate, no material kept.
    expect(at8(['f3e5', 'd6e5', 'd1g4', 'g8f6', 'g4e2']).tactic).toBe(false);
    // Line not known: can't tell yet.
    expect(missedTactics(review, ucis).find((t) => t.ply === 8)!.tactic).toBeUndefined();
  });
});

describe('a game puzzle ends where your move stops being the only good one', () => {
  it('cuts the line before a move of yours with a near-equal alternative (15…f6 next to 15…Ne7)', async () => {
    const { onlyMovesLine } = await import('../lib/lineGain');
    const { Chess } = await import('chessops/chess');
    const start = Chess.default();
    // A made-up line of 6 plies; your moves at 0, 2, 4.
    const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5'];
    const evals: Record<number, { best: string; cp: number; second?: number }> = {
      2: { best: 'g1f3', cp: 250, second: 40 }, // the only good move: kept
      4: { best: 'f1c4', cp: 213, second: 211 }, // about as good as another: the line ends before it
    };
    let ply = 0;
    const topTwo = async (pos: { fullmoves: number; turn: string }) => {
      ply = (pos.fullmoves - 1) * 2 + (pos.turn === 'black' ? 1 : 0);
      const e = evals[ply];
      return e && { best: { uci: e.best, cp: e.cp }, ...(e.second !== undefined ? { second: { cp: e.second } } : {}) };
    };
    expect(await onlyMovesLine(start, line, topTwo)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    // The engine now prefers another move at your second step: it ends after your first.
    evals[2].best = 'b1c3';
    expect(await onlyMovesLine(start, line, topTwo)).toEqual(['e2e4']);
  });
});

describe('isOnlyMove', () => {
  it("is the engine's best when every other move is far worse (19.gxf5 Nxf5 20.Qxb4: +1.8, next −4.7)", async () => {
    const { isOnlyMove } = await import('../lib/lineGain');
    expect(isOnlyMove({ best: { uci: 'h4b4', cp: 180 }, second: { cp: -467 } })).toBe(true);
    // Black's only move, from White's side: −1.0 against +3.0.
    expect(isOnlyMove({ best: { uci: 'e7e5', cp: -100 }, second: { cp: 300 } })).toBe(true);
    // Mate or nothing.
    expect(isOnlyMove({ best: { uci: 'd1h5', mate: 2 }, second: { cp: 20 } })).toBe(true);
  });
  it('is not when another move is about as good, or when it is the only legal move', async () => {
    const { isOnlyMove } = await import('../lib/lineGain');
    expect(isOnlyMove({ best: { uci: 'e2e4', cp: 40 }, second: { cp: 25 } })).toBe(false);
    // Both win easily: the win chance barely differs.
    expect(isOnlyMove({ best: { uci: 'a1a8', cp: 900 }, second: { cp: 700 } })).toBe(false);
    expect(isOnlyMove({ best: { uci: 'e8f8', cp: -50 } })).toBe(false);
  });
});

describe('a move that ends the game', () => {
  // Sam Loyd's ten-move stalemate: 10.Qe6 leaves Black no move.
  const sans = 'e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6'.split(' ');
  it('has no reply to punish it with, so its card is the better move to find', async () => {
    const { endsTheGame, mistakeAt } = await import('../lib/tacticCards');
    expect(endsTheGame({ sans }, 18)).toBe(true);
    expect(endsTheGame({ sans }, 16)).toBe(false);
    const game = { id: 'g', sans, userColor: 'white' } as unknown as Parameters<typeof mistakeAt>[0];
    expect(mistakeAt(game, 18).kind).toBe('best');
  });
});
