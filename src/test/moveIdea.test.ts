import { describe, expect, it } from 'vitest';
import { playSan, posFromFen } from '../lib/chess';
import { ideaAsks, ideaLines, laterTake, takesOffered } from '../lib/moveIdea';

const at = (fen: string) => posFromFen(fen)!;
const offered = (fen: string, san: string) => {
  const pos = at(fen);
  return takesOffered(pos, playSan(pos, san)!);
};

describe('what a move gives up', () => {
  it('a pawn left to be taken, not one you take back', () => {
    // a4-a5 with the queen on c7 to take it: a pawn, unless a rook stands behind it.
    expect(offered('4k3/2q5/8/8/P7/8/8/4K2R w - - 0 1', 'a5')).toEqual(['c7a5']);
    expect(offered('4k3/2q5/8/8/P7/8/8/R3K3 w - - 0 1', 'a5')).toEqual([]);
  });
  it('a piece for a pawn is; an even trade is not', () => {
    // Bxh7+ (a bishop for a pawn), and Nxd5 with the knight on d5 taken back by the pawn: even.
    expect(offered('5rk1/5ppp/8/8/8/3B4/8/4K3 w - - 0 1', 'Bxh7+')).toEqual(['g8h7']);
    expect(offered('4k3/8/2p5/3n4/8/2N5/8/4K3 w - - 0 1', 'Nxd5')).toEqual([]);
  });
});

describe('the lines behind the better move', () => {
  // White's a5 (the pawn can be taken); the engine's lines are made up here.
  const pos = at('4k3/2q5/1p6/8/P7/2N5/5PPP/4K2R w K - 0 20');
  const asks = ideaAsks(pos, 'a4a5', 'h2h3', 38);
  const of = (kind: string) => asks.find((a) => a.kind === kind)!;

  it('asks for best play first, then taking, the threat and your move', () => {
    expect(asks.map((a) => a.kind)).toEqual(['best', 'take', 'threat', 'yours']);
    expect(of('take').searchMoves!.sort()).toEqual(['b6a5']);
    // (The threat: White to move again.)
    expect(of('threat').key.split(' ')[1]).toBe('w');
    // Nothing to compare when the better move is the one played, and no threat to look for after a check.
    expect(ideaAsks(pos, 'h2h3', 'h2h3', 38)).toEqual([]);
    expect(ideaAsks(at('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'), 'a1a8', 'a1a2', 0).map((a) => a.kind)).toEqual(['best', 'yours']);
  });

  it('tells each as a numbered line with how it comes out, from White\'s side', () => {
    const lines = ideaLines(pos, [
      { ask: of('best'), line: { eval: { cp: 80 }, moves: ['c7c5', 'a5b6', 'c5b6'] } },
      { ask: of('take'), line: { eval: { cp: 210 }, moves: ['b6a5', 'c3b5', 'c7c6', 'b5d4'] } },
      { ask: of('threat'), line: { eval: { cp: 320 }, moves: ['c3b5', 'c7c6', 'a5b6'] } },
      { ask: of('yours'), line: { eval: { cp: -40 }, moves: ['c7c3'] } },
    ]);
    expect(lines.map((l) => [l.lead, l.text.split(' ')[0], l.result])).toEqual([
      ['If they take', '20...bxa5', 'a pawn down, +2.1'],
      ['It threatens', '21.Nb5', 'wins a pawn, +3.2'],
      ['Best play', '20...Qc5', '+0.8'],
      ['After your h3', '20...Qxc3+', 'loses a piece, −0.4'],
    ]);
  });

  it('never stops in the middle of a trade', () => {
    const [line] = ideaLines(pos, [{ ask: of('best'), line: { eval: { cp: 80 }, moves: ['c7c5', 'a5b6', 'c5b6', 'h2h3'] } }]);
    expect(line.text).toBe('20...Qc5 21.axb6 Qxb6');
    const [on] = ideaLines(pos, [{ ask: of('best'), line: { eval: { cp: 80 }, moves: ['e8e7', 'h2h3', 'b6a5', 'h1h2', 'c7c5'] } }]);
    expect(on.text.split(' ').length).toBeGreaterThanOrEqual(3);
  });

  it('leaves out a threat that wins nothing, and best play when that is taking', () => {
    const lines = ideaLines(pos, [
      { ask: of('best'), line: { eval: { cp: 80 }, moves: ['b6a5', 'c3b5'] } },
      { ask: of('take'), line: { eval: { cp: 80 }, moves: ['b6a5', 'c3b5'] } },
      { ask: of('threat'), line: { eval: { cp: 90 }, moves: ['h2h3'] } },
      { ask: of('yours') },
    ]);
    expect(lines.map((l) => l.kind)).toEqual(['take']);
  });

  it('a sacrifice further along that they leave alone: what if they take it', () => {
    // After 20.h3 Qd6 21.a5 the pawn could be taken; they play 21...Qe6+ instead.
    const best = ideaAsks(pos, 'h2h3', 'a4a5', 38)[0];
    expect(laterTake(best, ['c7d6', 'a4a5', 'd6e6'])).toMatchObject({ move: '21.a5', searchMoves: ['b6a5'], ply: 41 });
    expect(laterTake(best, ['c7d6', 'a4a5', 'b6a5'])).toBeUndefined();
  });
});
