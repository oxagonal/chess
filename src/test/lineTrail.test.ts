import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OTHER_MOVE, rgb, sideArrow, sideArrows, trailFade, trailStep, VERDICT, VERDICT_OPACITY, type TrailSide } from '../lib/lineTrail';
import { toOklch } from '../../scripts/color.mjs';

/** WCAG contrast of white text on a #rrggbb background. */
function contrastWithWhite(hex: string): number {
  const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(hex).map(lin);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** Relative lightness (0–255 average), enough to compare steps of one gradient. */
const light = (hex: string) => rgb(hex).reduce((a, b) => a + b) / 3;
/** Close to a #rrggbb color (rounding through OKLCH can move a channel by one). */
const near = (a: string, b: string) => rgb(a).every((x, k) => Math.abs(x - rgb(b)[k]) <= 2);

describe("a written line's arrows as a color trail", () => {
  it('the latest move is at the bright end, the oldest at the deep end; equally thick, a little stronger toward the latest, all see-through', () => {
    expect(near(trailStep(7, 8, 'mine').arrow.color, '#d78707')).toBe(true);
    expect(near(trailStep(0, 8, 'mine').arrow.color, '#b06215')).toBe(true);
    expect(near(trailStep(7, 8, 'theirs').arrow.color, '#439ffa')).toBe(true);
    expect(near(trailStep(0, 8, 'theirs').arrow.color, '#3873de')).toBe(true);
    const steps = Array.from({ length: 8 }, (_, i) => trailStep(i, 8, 'mine').arrow);
    expect(steps.every((w) => w.opacity > 0.4 && w.opacity < 0.6 && w.lineWidth === 11.5)).toBe(true);
    for (let i = 1; i < 8; i++) expect(steps[i].opacity).toBeGreaterThan(steps[i - 1].opacity);
    // A single move is the latest.
    expect(near(trailStep(0, 1, 'mine').arrow.color, '#d78707')).toBe(true);
  });

  it('the colors move step by step toward the latest, lighter as they go, for both sides', () => {
    for (const side of ['mine', 'theirs'] as TrailSide[]) {
      const colors = Array.from({ length: 6 }, (_, i) => trailStep(i, 6, side).arrow.color);
      expect(new Set(colors).size).toBe(6);
      for (let i = 1; i < colors.length; i++) expect(light(colors[i])).toBeGreaterThan(light(colors[i - 1]));
    }
  });

  it('yours and theirs are equally light: neither side stands out', () => {
    const contrast = (i: number, side: TrailSide) => contrastWithWhite(trailStep(i, 8, side).arrow.color);
    for (let i = 0; i < 8; i++) expect(Math.abs(contrast(i, 'mine') - contrast(i, 'theirs'))).toBeLessThan(0.35);
    expect(Math.abs(contrastWithWhite(sideArrow(true).color) - contrastWithWhite(sideArrow(false).color))).toBeLessThan(0.35);
  });

  it('the best move is seen in the app’s own green on a light square, the mistake in its red a step deeper', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    const token = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)![1];
    const light = [240, 217, 181]; // (chessground's brown board)
    const seen = (which: 'good' | 'bad') => rgb(VERDICT[which]).map((x, i) => x * VERDICT_OPACITY[which] + light[i] * (1 - VERDICT_OPACITY[which]));
    seen('good').forEach((x, i) => expect(Math.abs(x - rgb(token('good'))[i])).toBeLessThan(2));
    // (As light as the token it looked pink there: the same hue, darker and no paler.)
    const [bad, own] = [seen('bad'), rgb(token('bad'))].map((c) => toOklch(`#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`));
    expect(Math.abs(bad.h - own.h)).toBeLessThan(3);
    expect(own.l - bad.l).toBeGreaterThan(0.05);
    expect(bad.c).toBeGreaterThan(own.c);
  });

  it('the blue of another move stands apart from the blue of their moves, on both woods', () => {
    const lab = (c: number[]) => {
      const [r, g, b] = c.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
      const [l, m, s] = [0.4122 * r + 0.5363 * g + 0.0514 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.2817 * g + 0.63 * b].map(Math.cbrt);
      return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
    };
    for (const wood of [[240, 217, 181], [191, 174, 144]]) {
      const over = (color: string, alpha: number) => lab(rgb(color).map((x, i) => x * alpha + wood[i] * (1 - alpha)));
      const apart = (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i]));
      expect(apart(over(OTHER_MOVE, 0.54), over(sideArrow(false).color, 0.54))).toBeGreaterThan(0.1);
      expect(apart(over(OTHER_MOVE, 0.54), over('#88bcf3', 0.76))).toBeGreaterThan(0.15); // (--board-theirs-to)
    }
  });

  it('several moves at once weigh by how often each is played, the wide ones underneath', () => {
    const moves = [{ uci: 'e7e5', mine: false }, { uci: 'e7e6', mine: false }, { uci: 'g8f6', mine: false }];
    const [first, ...rest] = sideArrows(moves, [0.09, 0.36, 0.04]);
    expect(first).toEqual({ uci: 'e7e6', paint: { color: sideArrow(false).color, opacity: 0.54, lineWidth: 11.5 } });
    expect(rest.map((a) => a.uci)).toEqual(['e7e5', 'g8f6']);
    expect(rest[0].paint).toMatchObject({ opacity: 0.49, lineWidth: 8.5 });
    expect(rest[1].paint.lineWidth).toBeLessThan(rest[0].paint.lineWidth);
    // One nobody plays, or not known, still shows.
    expect(sideArrows(moves, [0.09, 0.36, undefined])[2].paint).toMatchObject({ opacity: 0.44, lineWidth: 5.5 });
  });

  it('not knowing how often: all alike; one alone is an arrow of its side', () => {
    const two = sideArrows([{ uci: 'e7e6', mine: false }, { uci: 'e7e5', mine: false }]);
    expect(two.map((a) => a.uci)).toEqual(['e7e6', 'e7e5']);
    for (const a of two) expect(a.paint).toMatchObject({ color: sideArrow(false).color, opacity: 0.5, lineWidth: 10 });
    expect(sideArrows([{ uci: 'e2e4', mine: true }], [0.2])[0].paint).toEqual(sideArrow(true));
  });

  it('two on top of each other show both shapes: twice over is clearly stronger than once', () => {
    // (Seen through to the board: once 1 - a, twice (1 - a)². The difference is largest at half.)
    for (const paint of [sideArrow(true), trailStep(0, 6, 'mine').arrow, trailStep(5, 6, 'theirs').arrow]) {
      const through = 1 - paint.opacity;
      expect(through - through ** 2).toBeGreaterThan(0.24);
    }
  });

  it('a short line moves gently; a long one never runs out of steps, and its end stays distinct', () => {
    expect(trailFade(0, 2)).toBeLessThan(0.5);
    expect(trailFade(0, 4)).toBe(1);
    for (const n of [9, 20, 60]) {
      const fades = Array.from({ length: n }, (_, i) => trailFade(i, n));
      expect(fades.every((f) => f >= 0 && f <= 1)).toBe(true);
      expect(fades[n - 1]).toBe(0);
      expect(fades[0]).toBe(1);
      for (let i = 1; i < n; i++) expect(fades[i]).toBeLessThanOrEqual(fades[i - 1]);
      // Your previous move (two back) is clearly along the way from the latest, however long the line.
      expect(fades[n - 3]).toBeGreaterThan(0.2);
    }
    expect(trailFade(-3, 5)).toBe(1);
    expect(trailFade(9, 5)).toBe(0);
  });

  it('every number stays readable: white on its tag', () => {
    for (const side of ['mine', 'theirs'] as TrailSide[]) {
      for (let i = 0; i < 12; i++) expect(contrastWithWhite(trailStep(i, 12, side).label)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
