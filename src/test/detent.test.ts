import { describe, expect, it } from 'vitest';
import { detent } from '../components/BoardGrip';

describe('detent (soft snapping of the board grip)', () => {
  it('sticks to a stop within a few pixels', () => {
    expect(detent(305, [300, 250])).toBe(300);
    expect(detent(246, [300, 250])).toBe(250);
  });
  it('moves freely between stops', () => {
    expect(detent(280, [300, 250])).toBe(280);
    expect(detent(312.5, [300, 250])).toBe(312.5);
  });
  it('takes the nearest stop when two are close', () => {
    expect(detent(296, [300, 290])).toBe(300);
    expect(detent(294, [300, 290])).toBe(290);
  });
});
