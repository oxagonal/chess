/**
 * A written line's arrows as a trail (puzzles, "Write the line first"): the earlier a move, the quieter
 * its arrow — lighter, more see-through and a little thinner — and the latest the strongest, so the eye
 * lands on the end of the line. Lightness, opacity and width all change, not only the hue, so the trail
 * reads without telling colors apart. Your moves and their replies keep their own colors (yours green,
 * theirs blue); both follow the same trail, by their place in the line. The move numbers' tags follow it
 * too, from a muted shade to the full color, every one dark enough for white text.
 * Pure: colors only.
 */

export type TrailSide = 'mine' | 'theirs';

/** How a step is drawn: its arrow (chessground's units: width 10 is a normal arrow) and its number's tag. */
export interface TrailStep {
  arrow: { color: string; opacity: number; lineWidth: number };
  /** The number's tag background (a CSS color; the number on it is white). */
  label: string;
}

/** The ends of the ramp: [latest, oldest]. The latest is the arrow as it always was. */
const ARROW: Record<TrailSide, [string, string]> = {
  mine: ['#15781b', '#5ea063'],
  theirs: ['#003088', '#4669bd'],
};
const LABEL: Record<TrailSide, [string, string]> = {
  mine: ['#1f8a2b', '#4f8054'],
  theirs: ['#2b5bb5', '#5470a6'],
};
const OPACITY: [number, number] = [1, 0.6];
const WIDTH: [number, number] = [10, 8];
/**
 * How many steps back the ramp reaches: a line's own length, but at least MIN_SPAN (a short line fades
 * gently: in a line of two moves the first is only a third of the way down) and at most MAX_SPAN (in a
 * long line the last few moves still stand apart; anything further back stays at the quietest).
 */
const MIN_SPAN = 3;
const MAX_SPAN = 8;

/**
 * How far step `i` (0 = the first move) of a line of `n` has faded: 0 for the latest, 1 for the
 * quietest. Eased, so the latest move stands apart from the ones just before it.
 */
export function trailFade(i: number, n: number): number {
  if (n <= 1) return 0;
  const span = Math.min(Math.max(n - 1, MIN_SPAN), MAX_SPAN);
  const t = Math.min(Math.max(n - 1 - i, 0) / span, 1);
  return 1 - (1 - t) ** 1.5;
}

/** How step `i` of a line of `n` moves is drawn, for your move or their reply. */
export function trailStep(i: number, n: number, side: TrailSide): TrailStep {
  const f = trailFade(i, n);
  return {
    arrow: {
      color: mix(ARROW[side][0], ARROW[side][1], f),
      opacity: round(lerp(OPACITY[0], OPACITY[1], f), 2),
      lineWidth: round(lerp(WIDTH[0], WIDTH[1], f), 1),
    },
    label: mix(LABEL[side][0], LABEL[side][1], f),
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;

/** Two #rrggbb colors mixed: t = 0 is `a`, 1 is `b`. */
function mix(a: string, b: string, t: number): string {
  const ca = rgb(a);
  const cb = rgb(b);
  return '#' + ca.map((x, k) => Math.round(lerp(x, cb[k], t)).toString(16).padStart(2, '0')).join('');
}

/** #rrggbb → [r, g, b] (0–255). */
export function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
