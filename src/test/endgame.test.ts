import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { reachesTablebase } from '../services/endgames';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { ENDGAME_DRILLS } from '../data/endgames';
import { afterTry, bestReplies, finished, HOLD_MOVES, judgeMove, mateIn, materialRisk, moveEffect, movesByOutcome, newProgress, outcomeOf, pickReply, pieceCount, rankByDistance, repetitionAfter, REVIEW_DAYS, safestFirst, TB_PIECES, testingReplies, wantsEngine, type TbAnswer, type TbMove } from '../lib/endgame';
import { playSan } from '../lib/chess';
import { startOfDay } from '../lib/tacticCards';

const pos = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
const mv = (uci: string, san: string, category: TbMove['category']): TbMove => ({ uci, san, category, dtz: null, dtm: null, checkmate: false, stalemate: false });

describe('endgame drills', () => {
  it('are legal positions the tablebase knows, each with a unique id', () => {
    expect(new Set(ENDGAME_DRILLS.map((d) => d.id)).size).toBe(ENDGAME_DRILLS.length);
    for (const d of ENDGAME_DRILLS) {
      const p = pos(d.fen);
      expect(pieceCount(p), d.id).toBeLessThanOrEqual(TB_PIECES);
      expect(p.isEnd(), d.id).toBe(false);
      // A mating drill has no pawns to promote.
      if (d.mate) expect(p.board.pawn.size(), d.id).toBe(0);
    }
  });

  it('judges a move by what it leaves you, and lists the moves that kept it', () => {
    // Réti: only Kg7 draws (after it the other side has a draw); the rest lose.
    const tb: TbAnswer = {
      category: 'draw',
      dtz: 0,
      dtm: 0,
      checkmate: false,
      stalemate: false,
      insufficient_material: false,
      moves: [mv('h8g7', 'Kg7', 'draw'), mv('c6c7', 'c7', 'win'), mv('h8h7', 'Kh7', 'win')],
    };
    expect(judgeMove(tb, 'h8g7', 'draw')).toMatchObject({ ok: true, now: 'draw' });
    const slip = judgeMove(tb, 'c6c7', 'draw');
    expect(slip).toMatchObject({ ok: false, now: 'loss' });
    expect(slip.keepers.map((m) => m.san)).toEqual(['Kg7']);
    // A cursed win (the 50-move rule saves them) is a draw: it doesn't keep a win.
    expect(outcomeOf('cursed-win')).toBe('draw');
    expect(judgeMove({ ...tb, moves: [mv('a1a2', 'Ra2', 'blessed-loss')] }, 'a1a2', 'win').ok).toBe(false);
  });

  it('knows when a drill is done', () => {
    const you = 'white' as const;
    // Promoted with the win intact (a win that isn't a mating drill).
    expect(finished({ pos: pos('6Q1/8/8/8/8/2k5/8/K7 b - - 0 1'), you, goal: 'win', yourMoves: 3, promoted: 'g7g8q' })).toMatch(/Promoted/);
    // …not when the new queen is taken next move (57...a1=Q+ 58.Kxa1): it goes on.
    const taken = pos('8/8/8/8/1kb5/1p6/1K6/q7 w - - 0 58');
    expect(finished({ pos: taken, you: 'black', goal: 'win', yourMoves: 3, promoted: 'a2a1q' })).toBeUndefined();
    // (Nor is a bare king against that queen a basic mate yet.)
    expect(finished({ pos: pos('8/8/8/8/1k6/8/1K6/q7 w - - 0 58'), you: 'black', goal: 'win', yourMoves: 3 })).toBeUndefined();
    expect(finished({ pos: pos('8/8/8/8/1k6/8/2K5/q7 w - - 0 58'), you: 'black', goal: 'win', yourMoves: 3 })).toMatch(/basic mate/);
    // A mating drill wants the mate.
    expect(finished({ pos: pos('8/8/8/3k4/8/8/8/Q3K3 b - - 0 1'), you, goal: 'win', mateOnly: true, yourMoves: 3 })).toBeUndefined();
    expect(finished({ pos: pos('Q6k/8/6K1/8/8/8/8/8 b - - 0 1'), you, goal: 'win', mateOnly: true, yourMoves: 3 })).toBe('Checkmate.');
    // A draw: held long enough, or nothing left to mate with.
    expect(finished({ pos: pos('4k3/8/8/4K3/4P3/8/8/8 w - - 0 1'), you: 'black', goal: 'draw', yourMoves: HOLD_MOVES })).toMatch(/held/);
    expect(finished({ pos: pos('4k3/8/8/4K3/8/8/8/8 w - - 0 1'), you: 'black', goal: 'draw', yourMoves: 2 })).toMatch(/Not enough material/);
    // The draw is locked in once they can't mate you any more, whatever you have left.
    expect(finished({ pos: pos('4k3/8/8/8/8/8/8/R3K3 b - - 0 1'), you: 'white', goal: 'draw', yourMoves: 2 })).toMatch(/enough left to mate you/);
    expect(finished({ pos: pos('4k3/8/8/8/8/8/7r/R3K3 b - - 0 1'), you: 'white', goal: 'draw', yourMoves: 2 })).toBeUndefined();
    // (A win isn't over because they're short of material.)
    expect(finished({ pos: pos('4k3/8/8/8/8/8/8/R3K3 b - - 0 1'), you: 'white', goal: 'win', mateOnly: true, yourMoves: 2 })).toBeUndefined();
  });

  it('a bare king is the end of a win only against a queen or rook', () => {
    // Their king alone against your rook: a basic mate from here.
    expect(finished({ pos: pos('4k3/8/8/8/8/8/8/R3K3 b - - 0 1'), you: 'white', goal: 'win', yourMoves: 2 })).toMatch(/basic mate/);
    // A bishop and pawns against a cornered king isn't (the a-pawn's bishop is the wrong color, and
    // stalemate is one careless move away: Kc3 here).
    expect(finished({ pos: pos('8/8/8/3b4/2k5/1p6/p7/K7 w - - 1 57'), you: 'black', goal: 'win', yourMoves: 1 })).toBeUndefined();
    // Nor is king and pawn against king: the pawn still has to queen.
    expect(finished({ pos: pos('4k3/8/4K3/4P3/8/8/8/8 b - - 0 1'), you: 'white', goal: 'win', yourMoves: 1 })).toBeUndefined();
    expect(finished({ pos: pos('4k3/8/8/8/8/8/8/2B1KB2 b - - 0 1'), you: 'white', goal: 'win', yourMoves: 1 })).toBeUndefined();
  });

  it('has the other side pick, of its equal best moves, the one that leaves you the fewest that keep it', () => {
    const at = (m: TbMove, dtz: number | null, dtm: number | null): TbMove => ({ ...m, dtz, dtm });
    const reply: TbAnswer = {
      category: 'loss',
      dtz: -20,
      dtm: -20,
      checkmate: false,
      stalemate: false,
      insufficient_material: false,
      moves: [at(mv('e5d5', 'Kd5', 'win'), 19, 19), at(mv('e5f5', 'Kf5', 'win'), 19, 19), at(mv('e5e6', 'Ke6', 'win'), 17, 17)],
    };
    // Equal: the same result, as slow. (Ke6 loses quicker.)
    expect(bestReplies(reply).map((m) => m.san)).toEqual(['Kd5', 'Kf5']);
    // Lichess lists a losing side's moves by DTZ; the defense goes by DTM, the longest way to mate, and
    // weighs every move that holds out as long (a Lucena: Ra3, Ke6 and Rb2 all mate in 39).
    const losing = (moves: TbMove[]): TbAnswer => ({ ...reply, moves });
    const lucena = losing([at(mv('a2a3', 'Ra3', 'win'), 13, 39), at(mv('d7e6', 'Ke6', 'win'), 11, 39), at(mv('a2b2', 'Rb2', 'win'), 5, 39), at(mv('a2a4', 'Ra4', 'win'), 11, 35)]);
    expect(bestReplies(lucena).map((m) => m.san)).toEqual(['Ra3', 'Ke6', 'Rb2']);
    // The longest DTZ isn't always the longest way to mate: a pawn that should run, runs.
    expect(bestReplies(losing([at(mv('e2e1', 'Ke1', 'win'), 15, 21), at(mv('d2d1q', 'd1=Q', 'win'), 1, 41)])).map((m) => m.san)).toEqual(['d1=Q']);
    // With 6 or 7 pieces (no DTM): the longest DTZ.
    expect(bestReplies(losing([at(mv('e2e1', 'Ke1', 'win'), 15, null), at(mv('d2d1q', 'd1=Q', 'win'), 1, null)])).map((m) => m.san)).toEqual(['Ke1']);
    // A move that saves the game beats any that loses; of draws, one only the 50-move rule saves you from first.
    expect(bestReplies(losing([at(mv('e2e1', 'Ke1', 'win'), 15, 21), at(mv('e2f1', 'Kf1', 'draw'), 0, 0), at(mv('e2f2', 'Kf2', 'blessed-loss'), 3, null)])).map((m) => m.san)).toEqual(['Kf2', 'Kf1']);
    // Winning, the quickest win.
    expect(bestReplies(losing([at(mv('a1a2', 'Ra2', 'loss'), -9, -21), at(mv('a1a8', 'Ra8+', 'loss'), -3, -7), at(mv('a1b1', 'Rb1', 'draw'), 0, 0)])).map((m) => m.san)).toEqual(['Ra8+']);
    const answer = (cats: TbMove['category'][]): TbAnswer => ({ ...reply, category: 'win', moves: cats.map((c, i) => mv(`a${i + 1}a8`, `M${i}`, c)) });
    const [d5, f5] = bestReplies(reply);
    // After Kd5 three of your moves keep the win, after Kf5 one.
    expect(pickReply([{ move: d5, after: answer(['loss', 'loss', 'loss', 'draw']) }, { move: f5, after: answer(['loss', 'draw', 'draw']) }], 'win')?.san).toBe('Kf5');
    // One that would end the drill only if they all do; one not known after the known ones; a tie keeps the order.
    expect(pickReply([{ move: d5, after: answer(['loss', 'loss']) }, { move: f5, after: answer(['loss']), ends: true }], 'win')?.san).toBe('Kd5');
    expect(pickReply([{ move: d5 }, { move: f5, after: answer(['loss', 'loss']) }], 'win')?.san).toBe('Kf5');
    expect(pickReply([{ move: d5, after: answer(['loss']) }, { move: f5, after: answer(['loss']) }], 'win')?.san).toBe('Kd5');
    expect(pickReply([], 'win')).toBeUndefined();
  });

  it('only replays games with enough captures to get down to 7 pieces', () => {
    expect(reachesTablebase({ sans: ['e4', 'd5', 'exd5'] })).toBe(false);
    expect(reachesTablebase({ sans: Array.from({ length: 25 }, () => 'Nxe5') })).toBe(true);
  });

  it('brings a drill back later after a clean finish, tomorrow after a slip', () => {
    const now = new Date(2026, 11, 1, 15).getTime();
    const day = 86_400_000;
    const first = afterTry(newProgress('reti'), true, now);
    expect(first).toMatchObject({ tries: 1, clean: 1, streak: 1, step: 1 });
    expect(first.due).toBe(startOfDay(now) + REVIEW_DAYS[1] * day);
    const slip = afterTry(first, false, now);
    expect(slip).toMatchObject({ tries: 2, clean: 1, streak: 0, step: 0, lastClean: false });
    expect(slip.due).toBe(startOfDay(now) + REVIEW_DAYS[0] * day);
  });

  it('when winning, a position a third time is a draw: repeating, or letting them repeat, throws it away', () => {
    // Black wins (Kb7, Bd5, e6 against Kb5, b6, e5) but the bishop just goes back and forth.
    const start = pos('8/1k6/1P2p3/1K1bP3/8/8/8/8 b - - 0 58');
    const hist = [start];
    const play = (san: string) => {
      const r = playSan(hist[hist.length - 1], san);
      if (!r) throw new Error(san);
      hist.push(r.pos as typeof start);
      return r.pos;
    };
    // A move that gets somewhere: nothing to say.
    expect(repetitionAfter(playSan(start, 'Kc8')!.pos, hist)).toBeUndefined();
    for (const san of ['Bg2', 'Kc5', 'Bd5', 'Kb5']) play(san);
    // Back to a position a second time: a warning.
    expect(repetitionAfter(playSan(hist[hist.length - 1], 'Bg2')!.pos, hist)).toEqual({ kind: 'second' });
    play('Bg2');
    play('Kc5');
    // Bd5 now lets White play Kb5: the start position a third time.
    expect(repetitionAfter(playSan(hist[hist.length - 1], 'Bd5')!.pos, hist)).toEqual({ kind: 'lets-them', reply: 'Kb5' });
    play('Bd5');
    play('Kb5');
    play('Bg2');
    play('Kc5');
    // …and Bd5 again is the same position a third time.
    expect(repetitionAfter(playSan(hist[hist.length - 1], 'Bd5')!.pos, hist)).toEqual({ kind: 'third' });
  });

  it('in a draw, the side trying to win plays any drawing move but doesn\'t give material away', () => {
    // White can't win this (Black to hold the draw); the tablebase lists Nxf5 first, a capture with a
    // distance of 0 that the other drawing moves don't have, but after Kxf5 White is just a knight down.
    const p = pos('8/1r6/4k3/3p1p2/8/3K2N1/8/2R5 w - - 0 45');
    const draw = (uci: string, san: string, dtm: number | null): TbMove => ({ ...mv(uci, san, 'draw'), dtz: 0, dtm });
    const tb: TbAnswer = {
      category: 'draw',
      dtz: 0,
      dtm: null,
      checkmate: false,
      stalemate: false,
      insufficient_material: false,
      moves: [draw('g3f5', 'Nxf5', 0), draw('g3f1', 'Nf1', null), draw('c1c6', 'Rc6+', null), draw('d3e3', 'Ke3', null)],
    };
    expect(bestReplies(tb).map((m) => m.san)).toEqual(['Nxf5', 'Nf1', 'Rc6+', 'Ke3']);
    expect(materialRisk(p, 'g3f5')).toBe(2);
    expect(materialRisk(p, 'g3f1')).toBe(0);
    expect(materialRisk(p, 'c1c6')).toBe(0);
    expect(safestFirst(p, bestReplies(tb)).map((m) => m.san)).toEqual(['Nf1', 'Rc6+', 'Ke3', 'Nxf5']);
    // Even if it leaves you the fewest moves, a move that gives material away is the last resort.
    const answer = (n: number): TbAnswer => ({ ...tb, moves: Array.from({ length: n }, (_, i) => mv(`a${i + 1}a8`, `M${i}`, 'draw')) });
    const [nxf5, nf1] = bestReplies(tb);
    expect(pickReply([{ move: nxf5, after: answer(1), risk: 2 }, { move: nf1, after: answer(5), risk: 0 }], 'draw')?.san).toBe('Nf1');
    // An even trade gives nothing away: a rook taken, the rook that took it can be taken back.
    expect(materialRisk(pos('8/8/8/8/8/1k6/r7/R3K3 w - - 0 1'), 'a1a2')).toBe(0);
    // …and a free rook is free.
    expect(materialRisk(pos('4k3/8/8/8/8/8/r7/R3K3 w - - 0 1'), 'a1a2')).toBe(0);
    // A rook put where a pawn takes it.
    expect(materialRisk(pos('4k3/8/8/3p4/8/8/8/2R1K3 w - - 0 1'), 'c1c4')).toBe(5);
  });
});

describe('the analysis board’s tablebase box', () => {
  // Black to play in a game position (8/5P2/r7/3pB3/8/2P1k3/8/3K4 b): only Ra1+ wins; Kd3, played in
  // the game, draws; Ra4 loses (the pawn queens).
  const mv = (san: string, category: TbMove['category'], dtm: number | null = null): TbMove => ({ uci: san, san, category, dtz: null, dtm, checkmate: false, stalemate: false });
  const tb: TbAnswer = {
    category: 'win',
    dtz: 7,
    dtm: null,
    checkmate: false,
    stalemate: false,
    insufficient_material: false,
    moves: [mv('Ra1+', 'loss'), mv('Kd3', 'draw'), mv('Ra8', 'draw'), mv('Ra4', 'win')],
  };
  it('sorts the moves by what they leave the side that plays them, best first', () => {
    const g = movesByOutcome(tb);
    expect(g.win.map((m) => m.san)).toEqual(['Ra1+']);
    expect(g.draw.map((m) => m.san)).toEqual(['Kd3', 'Ra8']);
    expect(g.loss.map((m) => m.san)).toEqual(['Ra4']);
  });
  it('says what a move did: the only one that kept the win, or let it slip', () => {
    expect(moveEffect(tb, 'Ra1+')).toEqual({ was: 'win', now: 'win', only: true });
    expect(moveEffect(tb, 'Kd3')).toEqual({ was: 'win', now: 'draw', only: false });
    expect(moveEffect(tb, 'Ra4')).toEqual({ was: 'win', now: 'loss', only: false });
    expect(moveEffect(tb, 'Kf2')).toBeUndefined();
  });
  it('turns a distance to mate in plies into moves', () => {
    expect(mateIn(1)).toBe(1);
    expect(mateIn(-4)).toBe(2);
    expect(mateIn(23)).toBe(12);
    expect(mateIn(null)).toBeUndefined();
  });
});

describe('the tablebase in a game review', () => {
  const at = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
  it('finds where a game gets down to 7 pieces', async () => {
    const { tablebaseFrom } = await import('../components/TablebasePanel');
    const eight = at('8/5P2/r7/3pB3/8/2P1k3/4P3/3K4 b - - 0 52');
    const seven = at('8/5P2/r7/3pB3/8/2P1k3/8/3K4 b - - 0 52');
    expect(tablebaseFrom([eight, eight, seven, seven])).toBe(2);
    expect(tablebaseFrom([eight])).toBeUndefined();
  });
  it('says who wins, and what a move did, in words', async () => {
    const { effectText, verdictText } = await import('../components/TablebasePanel');
    const pos = at('8/5P2/r7/3pB3/8/2P1k3/8/3K4 b - - 0 52');
    const mv = (uci: string, san: string, category: TbMove['category']): TbMove => ({ uci, san, category, dtz: null, dtm: null, checkmate: false, stalemate: false });
    const tb: TbAnswer = { category: 'win', dtz: 7, dtm: null, checkmate: false, stalemate: false, insufficient_material: false, moves: [mv('a6a1', 'Ra1+', 'loss'), mv('e3d3', 'Kd3', 'draw')] };
    expect(verdictText(pos, tb)).toBe('Black wins with best play.');
    expect(verdictText(pos, { ...tb, category: 'loss', dtm: -23 })).toBe('White wins with best play (mate in 12).');
    expect(verdictText(pos, { ...tb, category: 'cursed-win' })).toMatch(/^A draw: Black could mate/);
    expect(effectText('Kd3', tb, 'e3d3')).toEqual({ good: false, text: 'Kd3 let the win slip: it’s a draw now.' });
    expect(effectText('Ra1+', tb, 'a6a1')).toEqual({ good: true, text: 'Ra1+ was the only move that kept the win.' });
  });
});

describe('rankByDistance', () => {
  const mv = (san: string, dtz: number | null, dtm: number | null): TbMove => ({ uci: san, san, category: 'loss', dtz, dtm, checkmate: false, stalemate: false });
  it('puts the fastest mate first when every winning move has a DTM', () => {
    const r = rankByDistance([mv('Qd1', -12, -12), mv('Qe4', -10, -10), mv('Qb2+', -12, -12), mv('Qf5', -10, -10)], 'win');
    expect(r.by).toBe('dtm');
    expect(r.moves.map((m) => m.san)).toEqual(['Qe4', 'Qf5', 'Qd1', 'Qb2+']);
    expect(r.best.map((m) => m.san)).toEqual(['Qe4', 'Qf5']);
  });
  it('falls back to DTZ when a move has no DTM (6 or 7 pieces)', () => {
    const r = rankByDistance([mv('b4', -10, null), mv('Rxh1', -2, -26), mv('b3', -4, null)], 'win');
    expect(r.by).toBe('dtz');
    expect(r.moves.map((m) => m.san)).toEqual(['Rxh1', 'b3', 'b4']);
    expect(r.best.map((m) => m.san)).toEqual(['Rxh1']);
  });
  it('losing, holds out longest first; a draw keeps its order', () => {
    const lose = rankByDistance([mv('Ka2', 3, 9), mv('Kb2', 7, 21)], 'loss');
    expect(lose.best.map((m) => m.san)).toEqual(['Kb2']);
    const draw = rankByDistance([mv('Ka2', 0, 0), mv('Kb2', 0, 0)], 'draw');
    expect(draw.moves.map((m) => m.san)).toEqual(['Ka2', 'Kb2']);
    expect(draw.best).toEqual([]);
  });
});

describe('a lost defense the tablebase can only count to the next pawn move', () => {
  // White Ke3 Bf6 g3, Black Ke6 Nd6 d5 e5: every move loses, and all have a DTZ of 1 (Black can push a pawn at once).
  const tbMove = (uci: string, san: string, dtm: number | null = null): TbMove => ({ uci, san, category: 'win', dtz: 1, dtm, zeroing: false, checkmate: false, stalemate: false, insufficient_material: false }) as unknown as TbMove;
  const lost = { category: 'loss', dtz: -2, dtm: null, checkmate: false, stalemate: false, insufficient_material: false, moves: [tbMove('f6h4', 'Bh4'), tbMove('f6g5', 'Bg5'), tbMove('f6d8', 'Bd8'), tbMove('e3d2', 'Kd2')] } as unknown as TbAnswer;
  const engine = [
    { uci: 'f6d8', cp: -350 },
    { uci: 'f6g5', cp: -380 },
    { uci: 'f6h4', cp: -600 },
    { uci: 'e3d2', cp: -690 },
  ];
  it("is the engine's best and what's about as good, not the bishop given to a fork (38.Bh4 Nf5+)", () => {
    expect(wantsEngine(lost)).toBe(true);
    expect(testingReplies(lost, engine, 'white').map((m) => m.san)).toEqual(['Bd8', 'Bg5']);
    // Evaluations are White's: for Black to defend, the lowest is best.
    expect(testingReplies(lost, engine.map((e) => ({ ...e, cp: -e.cp })), 'black').map((m) => m.san)).toEqual(['Bd8', 'Bg5']);
  });
  it('is the longest mate where the tablebase knows it, and the tablebase alone without an engine', () => {
    const five = { ...lost, moves: [tbMove('f6h4', 'Bh4', 20), tbMove('f6d8', 'Bd8', 40)] };
    expect(wantsEngine(five)).toBe(false);
    expect(testingReplies(five, engine, 'white').map((m) => m.san)).toEqual(['Bd8']);
    expect(testingReplies(lost, [], 'white')).toEqual(bestReplies(lost));
  });
  it('a mate counts as the worst of all, and only moves that keep the best result are asked about', () => {
    const mated = [{ uci: 'f6d8', mate: -9 }, { uci: 'e3d2', cp: -900 }];
    expect(testingReplies(lost, mated, 'white').map((m) => m.san)).toEqual(['Kd2']);
    const draw = { ...lost, category: 'draw', moves: [...lost.moves.slice(0, 2).map((m) => ({ ...m, category: 'draw' })), ...lost.moves.slice(2)] } as unknown as TbAnswer;
    expect(testingReplies(draw, engine, 'white').map((m) => m.san)).toEqual(['Bg5']);
  });
});
