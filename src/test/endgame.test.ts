import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { reachesTablebase } from '../services/endgames';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { ENDGAME_DRILLS } from '../data/endgames';
import { afterTry, finished, HOLD_MOVES, judgeMove, newProgress, outcomeOf, pieceCount, REVIEW_DAYS, TB_PIECES, type TbAnswer, type TbMove } from '../lib/endgame';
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
    expect(finished({ pos: pos('8/8/8/8/8/2k5/8/K5Q1 b - - 0 1'), you, goal: 'win', yourMoves: 3, promoted: true })).toMatch(/Promoted/);
    // A mating drill wants the mate.
    expect(finished({ pos: pos('8/8/8/3k4/8/8/8/Q3K3 b - - 0 1'), you, goal: 'win', mateOnly: true, yourMoves: 3 })).toBeUndefined();
    expect(finished({ pos: pos('Q6k/8/6K1/8/8/8/8/8 b - - 0 1'), you, goal: 'win', mateOnly: true, yourMoves: 3 })).toBe('Checkmate.');
    // A draw: held long enough, or nothing left to mate with.
    expect(finished({ pos: pos('4k3/8/8/4K3/4P3/8/8/8 w - - 0 1'), you: 'black', goal: 'draw', yourMoves: HOLD_MOVES })).toMatch(/held/);
    expect(finished({ pos: pos('4k3/8/8/4K3/8/8/8/8 w - - 0 1'), you: 'black', goal: 'draw', yourMoves: 2 })).toMatch(/Not enough material/);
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
});
