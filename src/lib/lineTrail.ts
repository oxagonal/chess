/**
 * A written line's arrows as a trail (puzzles, "Write the line first"): each move a step along a color
 * gradient, the latest at the bright end, so the eye lands on the end of the line. Your moves are amber and
 * theirs blue, on every board; each hue turns a little as it lightens, and at the same step the two are equally
 * light (OKLCH), so neither side stands out. Every arrow stays fully drawn, only its color moves. The bright end
 * is also the lighter one, so the trail reads without telling hues apart. Both sides follow it by their place in
 * the line. The move numbers' tags take the arrow's hue, dark enough for white text. `sideArrow` is the same two
 * colors for a saved move (the builder, training, where a game left your prep).
 * Pure: colors only.
 */

export type TrailSide = 'mine' | 'theirs';

/** How a step is drawn: its arrow (chessground's units: width 10 is a normal arrow) and its number's tag. */
export interface TrailStep {
  arrow: { color: string; opacity: number; lineWidth: number };
  /** The number's tag background (a CSS color; the number on it is white). */
  label: string;
}

/** Each side's gradient: [oldest, latest]. */
const RAMP: Record<TrailSide, [string, string]> = {
  mine: ['#995600', '#c48300'],
  theirs: ['#3065be', '#3e96ea'],
};
/** A move of yours or theirs on its own: about the middle of its gradient. */
const SIDE: Record<TrailSide, string> = { mine: '#ab6900', theirs: '#307bd0' };

/** An arrow for a move of yours (or theirs) that isn't a step of a line being written. */
export const sideArrow = (mine: boolean): TrailStep['arrow'] => ({ color: SIDE[mine ? 'mine' : 'theirs'], opacity: 1, lineWidth: 10 });
/**
 * Every move you have here, as arrows. Several are see-through and wider, so two on top of each other (e6 and e5, Be3 and
 * Bf4) show as two: where they cross is darker. Solid ones ran together into one shape.
 */
export const sideArrows = <T extends { uci: string; mine: boolean }>(moves: T[]): { uci: string; paint: TrailStep['arrow'] }[] =>
  moves.map((m) => ({ uci: m.uci, paint: { ...sideArrow(m.mine), ...(moves.length > 1 && { opacity: 0.7, lineWidth: 14 }) } }));

/** The tags' lightness at most (OKLab), so white numbers stay readable on every step. */
const LABEL_LIGHTNESS = 0.48;
/**
 * How many steps back the gradient reaches: a line's own length, but at least MIN_SPAN (in a line of two
 * moves the first is only a third of the way back) and at most MAX_SPAN (in a long line the last few moves
 * still stand apart; anything further back stays at the oldest color).
 */
const MIN_SPAN = 3;
const MAX_SPAN = 8;

/** How far back along the gradient step `i` (0 = the first move) of a line of `n` is: 0 latest, 1 oldest. */
export function trailFade(i: number, n: number): number {
  if (n <= 1) return 0;
  const span = Math.min(Math.max(n - 1, MIN_SPAN), MAX_SPAN);
  return Math.min(Math.max(n - 1 - i, 0) / span, 1);
}

/** How step `i` of a line of `n` moves is drawn, for your move or their reply. */
export function trailStep(i: number, n: number, side: TrailSide): TrailStep {
  const [oldest, latest] = RAMP[side];
  const color = ramp(latest, oldest, trailFade(i, n));
  const [l, c, h] = oklch(color);
  return { arrow: { color, opacity: 1, lineWidth: 10 }, label: hex(Math.min(l, LABEL_LIGHTNESS), c, h) };
}

/** Two #rrggbb colors mixed through OKLCH (the hue the short way round): t = 0 is `a`, 1 is `b`. */
function ramp(a: string, b: string, t: number): string {
  const [l1, c1, h1] = oklch(a);
  const [l2, c2, h2] = oklch(b);
  let dh = h2 - h1;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return hex(l1 + (l2 - l1) * t, c1 + (c2 - c1) * t, h1 + dh * t);
}

/** #rrggbb → [r, g, b] (0–255). */
export function rgb(color: string): [number, number, number] {
  const v = parseInt(color.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** #rrggbb → OKLCH [lightness 0–1, chroma, hue in degrees]. */
function oklch(color: string): [number, number, number] {
  const [r, g, b] = rgb(color).map((x) => toLinear(x / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

/** OKLCH → #rrggbb (clipped to what a screen shows). */
function hex(L: number, C: number, H: number): string {
  const A = C * Math.cos((H * Math.PI) / 180);
  const B = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + out.map((c) => Math.round(Math.min(1, Math.max(0, toGamma(c))) * 255).toString(16).padStart(2, '0')).join('');
}
