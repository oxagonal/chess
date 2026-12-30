import { describe, expect, it } from 'vitest';
import { playSan, posFromFen, positionsOf } from '../lib/chess';
import { guesses, NATURAL, tapWhy, whyLabel, whyPlayed } from '../lib/whyPlayed';

/** The guesses for a move of a game, given by its moves (the ply counts from 0). */
function inGame(line: string, ply: number, most?: number): string[] {
  const sans = line.split(' ');
  const ps = positionsOf(sans);
  const uci = (k: number) => (sans[k] ? playSan(ps[k], sans[k])?.uci : undefined);
  const then = uci(ply + 2);
  return guesses({ pos: ps[ply], uci: uci(ply)!, last: uci(ply - 1), before: ps[ply - 1], then: then ? { uci: then, pos: ps[ply + 2] } : undefined }, most).map((w) => w.text);
}
const at = (fen: string, san: string) => {
  const pos = posFromFen(fen)!;
  return guesses({ pos, uci: playSan(pos, san)!.uci }).map((w) => w.text);
};

describe('why you might have played a move', () => {
  it('says what a capture was for: taking back, winning, trading, giving up', () => {
    expect(inGame('e4 d5 exd5 Qxd5', 3)[0]).toBe('To take back on d5');
    expect(inGame('e4 e5 Nf3 a6 Nxe5', 4)[0]).toBe('To win the pawn on e5');
    expect(inGame('e4 e5 Nf3 Nc6 Bb5 a6 Bxc6', 6)[0]).toBe('To trade my bishop for their knight');
    expect(inGame('e4 e5 Bc4 a6 Bxf7+', 4)[0]).toBe('To give up my bishop for the pawn on f7');
  });

  it('sees what the move attacks, protects and gets out of attack', () => {
    // 2...Nc6 protects the pawn on e5; 3.Bb5 is for the knight.
    expect(inGame('e4 e5 Nf3 Nc6', 3)).toContain('To protect the pawn on e5');
    expect(inGame('e4 Nf6 e5 Nd5', 3)[0]).toBe('To get my knight out of attack');
    expect(inGame('e4 Nf6 e5', 2)[0]).toBe('To push the knight on f6 away');
    // A fork names both.
    expect(at('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'Nc7+')[0]).toMatch(/^To attack the rook on a8|^To check/);
  });

  it('says when it threatens mate, and when it stops one', () => {
    expect(inGame('e4 e5 Bc4 Nc6 Qh5', 4)[0]).toBe('To threaten mate on f7');
    expect(inGame('e4 e5 Bc4 Nc6 Qh5 g6', 5)).toContain('To stop mate on f7');
  });

  it('takes the move you went on to play as the plan, when this one made it possible', () => {
    // b3, then Ba3; not a plan when the next move could be played anyway.
    expect(inGame('d4 d5 b3 e6 Ba3', 2)).toContain('To play Ba3 next');
    expect(inGame('d4 d5 h3 e6 Nf3', 2)).not.toContain('To play Nf3 next');
  });

  it('offers a pin only when it is new', () => {
    expect(inGame('d4 d5 Nc3 e6 e3 Bb4', 5)).toContain('To pin the knight on c3');
    const again = '4k3/8/4n3/8/8/8/4R3/4K3 w - - 0 1';
    expect(at(again, 'Re3').some((t) => t.startsWith('To pin'))).toBe(false);
  });

  it('is short: three at most, the likeliest first, none twice, and vague only alone', () => {
    const all = whyPlayed({ pos: posFromFen('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1')!, uci: 'f3g5' });
    expect(all.map((w) => w.weight)).toEqual([...all.map((w) => w.weight)].sort((a, b) => b - a));
    const few = inGame('e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5', 6);
    expect(few.length).toBeLessThanOrEqual(3);
    expect(new Set(few).size).toBe(few.length);
    expect(few.some((t) => t.includes('better square'))).toBe(false);
  });

  it('puts a tapped reason after what is written, and takes it out again', () => {
    expect(tapWhy('', 'To win the pawn on e5')).toBe('To win the pawn on e5');
    const two = tapWhy('Wanted activity', 'To win the pawn on e5');
    expect(two).toBe('Wanted activity. To win the pawn on e5');
    expect(tapWhy(two, 'To win the pawn on e5')).toBe('Wanted activity.');
    expect(tapWhy(tapWhy('To win the pawn on e5', NATURAL), 'To win the pawn on e5')).toBe(NATURAL);
    expect(whyLabel('To win the pawn on e5')).toBe('Win the pawn on e5');
    expect(whyLabel(NATURAL)).toBe(NATURAL);
  });
});
