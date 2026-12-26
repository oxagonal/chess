import { describe, expect, it } from 'vitest';
import { arrowSvg, squaresAway } from '../lib/arrowShape';

const look = { color: '#c77815', opacity: 0.54, lineWidth: 10 };
/** The path's points, before it's turned: [along, across] from the first square's middle. */
const points = (svg: string) => [...svg.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map((m) => [Number(m[1]) - 50, Number(m[2]) - 50]);

describe('the app’s own arrows', () => {
  it('Lichess’s shape: from the middle of the piece, a head four lines wide with square barbs, a tip near the middle', () => {
    const p = points(arrowSvg(3, 0, look, 'a'));
    const w = (10 / 64) * 100;
    expect(p[0][0]).toBe(0);
    const [, neck, barb, tip] = p;
    expect(neck[0]).toBe(barb[0]);
    expect(barb[1]).toBeCloseTo(-2 * w, 1);
    expect(tip[0] - barb[0]).toBeCloseTo(3 * w, 1);
    expect(tip[0]).toBeGreaterThan(290);
    expect(tip[0]).toBeLessThan(305);
    // Another arrow on the same square: a little shorter.
    expect(points(arrowSvg(3, 0, look, 'a', true))[3][0]).toBeCloseTo(tip[0] - (10 / 64) * 100, 1);
  });

  it('clear at the piece, in full by the edge of its square, the same on a long arrow as on a short one', () => {
    for (const far of [2, 7]) {
      const svg = arrowSvg(far, 0, look, 'a');
      expect(svg).toContain('x1="50" y1="50" x2="112"');
      expect(svg).toMatch(/offset="0" stop-color="#c77815" stop-opacity="0"/);
      expect(svg).toMatch(/offset="1" stop-color="#c77815" stop-opacity="1"/);
    }
    // One square: the fade is over before the head.
    const one = arrowSvg(0, 1, look, 'a');
    const neck = points(one)[1][0];
    expect(Number(/x2="([\d.]+)"/.exec(one)![1]) - 50).toBeLessThanOrEqual(neck + 0.01);
  });

  it('turns the way the board is seen', () => {
    expect(squaresAway('e2', 'e4', 'white')).toEqual([0, -2]);
    expect(squaresAway('e2', 'e4', 'black')).toEqual([-0, 2]);
    expect(squaresAway('f8', 'b4', 'black')).toEqual([4, -4]);
    expect(arrowSvg(...squaresAway('e2', 'e4', 'white'), look, 'a')).toContain('rotate(-90 50 50)');
  });

  it('each board and color names its own fade', () => {
    const name = (id: string, color: string) => /id="([^"]+)"/.exec(arrowSvg(2, 0, { ...look, color }, id))![1];
    expect(new Set([name('a', '#c77815'), name('b', '#c77815'), name('a', '#3a8df5')]).size).toBe(3);
  });
});
