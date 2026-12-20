import { describe, expect, it } from 'vitest';
import { rgb, trailFade, trailStep, type TrailSide } from '../lib/lineTrail';

/** WCAG contrast of white text on a #rrggbb background. */
function contrastWithWhite(hex: string): number {
  const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(hex).map(lin);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** Relative lightness (0–255 average), enough to compare steps of one color. */
const light = (hex: string) => rgb(hex).reduce((a, b) => a + b) / 3;

describe("a written line's arrows as a trail", () => {
  it('the latest move is the arrow as it always was; a single move has nothing to fade', () => {
    expect(trailStep(0, 1, 'mine').arrow).toEqual({ color: '#15781b', opacity: 1, lineWidth: 10 });
    expect(trailStep(4, 5, 'theirs').arrow).toEqual({ color: '#003088', opacity: 1, lineWidth: 10 });
    expect(trailStep(4, 5, 'mine').label).toBe('#1f8a2b');
  });

  it('the earlier a move, the lighter, fainter and thinner its arrow, for both sides', () => {
    for (const side of ['mine', 'theirs'] as TrailSide[]) {
      const steps = Array.from({ length: 6 }, (_, i) => trailStep(i, 6, side).arrow);
      for (let i = 1; i < steps.length; i++) {
        expect(steps[i].opacity).toBeGreaterThan(steps[i - 1].opacity);
        expect(steps[i].lineWidth).toBeGreaterThanOrEqual(steps[i - 1].lineWidth);
        expect(light(steps[i].color)).toBeLessThan(light(steps[i - 1].color));
      }
      expect(steps[0].opacity).toBeGreaterThanOrEqual(0.6); // still there, only quieter
    }
  });

  it('a short line fades gently; a long one never runs out of steps, and its end stays distinct', () => {
    expect(trailFade(0, 2)).toBeLessThan(0.5);
    expect(trailFade(0, 4)).toBe(1);
    for (const n of [9, 20, 60]) {
      const fades = Array.from({ length: n }, (_, i) => trailFade(i, n));
      expect(fades.every((f) => f >= 0 && f <= 1)).toBe(true);
      expect(fades[n - 1]).toBe(0);
      expect(fades[0]).toBe(1);
      for (let i = 1; i < n; i++) expect(fades[i]).toBeLessThanOrEqual(fades[i - 1]);
      // Your previous move (two back) is clearly quieter than the latest, however long the line.
      expect(fades[n - 3]).toBeGreaterThan(0.3);
    }
    expect(trailFade(-3, 5)).toBe(1);
    expect(trailFade(9, 5)).toBe(0);
  });

  it('every number stays readable: white on its tag at least as clear as before', () => {
    for (const side of ['mine', 'theirs'] as TrailSide[]) {
      for (let i = 0; i < 12; i++) expect(contrastWithWhite(trailStep(i, 12, side).label)).toBeGreaterThanOrEqual(4.4);
    }
  });
});
