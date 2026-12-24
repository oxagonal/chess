import { describe, expect, it } from 'vitest';
import { illegalForTheKing, posFromFen } from '../lib/chess';

describe('why a move is illegal, when it is the king', () => {
  // White: Kg4, a pawn on d7 between its king and Black's bishop on c8.
  const pinned = posFromFen('r1b5/1k1P3q/2p3R1/1pB5/p2P2K1/6P1/8/8 w - -')!;
  it('a pinned piece: it would leave the king in check (the capture of the pinner is fine)', () => {
    expect(illegalForTheKing(pinned, 'd7', 'd8')).toBe('exposes');
    expect(illegalForTheKing(pinned, 'd7', 'c8')).toBeUndefined();
  });
  it('the king onto an attacked square: it would leave it in check', () => {
    expect(illegalForTheKing(pinned, 'g4', 'h5')).toBe('exposes');
  });
  it('a move the piece could never make: no reason given', () => {
    expect(illegalForTheKing(pinned, 'g6', 'h8')).toBeUndefined();
    expect(illegalForTheKing(pinned, 'e1', 'e2')).toBeUndefined();
  });
  it('in check, a move that does nothing about it', () => {
    // White king e1 in check from a rook on e8; a2-a3 doesn't help.
    const check = posFromFen('4r1k1/8/8/8/8/8/P7/4K3 w - -')!;
    expect(illegalForTheKing(check, 'a2', 'a3')).toBe('check');
    expect(illegalForTheKing(check, 'e1', 'd1')).toBeUndefined();
  });
});
