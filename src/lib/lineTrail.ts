/**
 * A written line's arrows as a trail (puzzles, "Write the line first"): each move a step along a color
 * gradient, the latest at the bright end and the least see-through, so the eye lands on the end of the line. All of them
 * are equally thick ("don't make the arrows thinner"). Your moves are
 * amber and theirs blue, on every board; each hue turns a little as it lightens, and at the same step the two are
 * equally light (OKLCH), so neither side stands out. The bright end is also the lighter one, so the trail reads without
 * telling hues apart. Both sides follow it by their place in the line. The move numbers' tags take the arrow's hue,
 * dark enough for white text. `sideArrow` and `sideArrows` are the same two colors for saved moves (the builder,
 * training, where a game left your prep), several of them weighed by how often each is played. All of them are about
 * half see-through: at half, two arrows on top of each other differ the most from each alone, so both shapes show
 * (arrowShape.ts draws them).
 * Pure: colors and weights only.
 */

export type TrailSide = 'mine' | 'theirs';

/** How a step is drawn: its arrow (as arrowShape.ts takes it: width 10 is a normal arrow) and its number's tag. */
export interface TrailStep {
  arrow: { color: string; opacity: number; lineWidth: number };
  /** The number's tag background (a CSS color; the number on it is white). */
  label: string;
}

/** Each side's gradient: [oldest, latest]. */
const RAMP: Record<TrailSide, [string, string]> = {
  mine: ['#b06215', '#d78707'],
  theirs: ['#3873de', '#439ffa'],
};
/** The width of an arrow with the least weight (the rarest of several moves) and with the most (and of every step of a line). */
const WIDTH = [5.5, 11.5];
/** And how much of it shows (0–1). */
const OPACITY = [0.44, 0.54];
/** `t` of the way (0–1) from the least weight to the most. */
const weigh = (t: number) => ({ opacity: OPACITY[0] + (OPACITY[1] - OPACITY[0]) * t, lineWidth: WIDTH[0] + (WIDTH[1] - WIDTH[0]) * t });
/** A move of yours or theirs on its own: about the middle of its gradient. */
const SIDE: Record<TrailSide, string> = { mine: '#c77815', theirs: '#3a8df5' };

/** An arrow for a move of yours (or theirs) that isn't a step of a line being written. */
export const sideArrow = (mine: boolean): TrailStep['arrow'] => ({ color: SIDE[mine ? 'mine' : 'theirs'], opacity: OPACITY[1], lineWidth: 10 });
/**
 * The verdicts, Stockfish's best (or the right) move and the mistake: the app's own green and red (--good, --bad) as *seen*.
 * About half see-through over a tan square the exact ones go pale and olive, so the green is the color that comes out as its
 * own on a light square. The app's red is a light one, made for near-black: on cream a light red is what people call pink, so
 * the board's has the same hue, deeper, and less of the square shows through it.
 */
export const VERDICT = { good: '#0a9e0e', bad: '#d00d14' };
/** How much of a verdict's arrow shows (0–1). */
export const VERDICT_OPACITY = { good: OPACITY[1], bad: 0.68 };
/**
 * A move that's neither a verdict nor a side's: the game's move beside Stockfish's, another idea as good. A deeper blue than
 * their moves', far enough from their arrows and last-move squares to tell apart on both woods (OKLab), and not gray.
 */
export const OTHER_MOVE = '#0047cc';
/**
 * What you draw on a board yourself (components/drawnShapes): purple, the study purple's hue (--third-study) a step
 * deeper, as at one lightness purple and the blue are the same color to some colorblind readers.
 */
export const DRAWN = { color: '#773ac1', opacity: 0.58, lineWidth: 10 };
/** The picker's number on the chosen move's square: its side's color, dark enough for white text. */
export const sideTag = (mine: boolean): string => (mine ? '#ab6900' : '#307bd0');

/**
 * Every move you have here, as arrows weighed by how often each is played (`shares`, 0–1, beside the moves): the
 * commonest thick, the rarest thin and a little fainter, the wide ones underneath so two on top of each other (e6 and e5,
 * Be3 and Bf4) both show. Not knowing how often, they're all alike.
 */
export function sideArrows<T extends { uci: string; mine: boolean }>(moves: readonly T[], shares?: readonly (number | undefined)[]): { uci: string; paint: TrailStep['arrow'] }[] {
  if (moves.length < 2) return moves.map((m) => ({ uci: m.uci, paint: sideArrow(m.mine) }));
  const most = Math.max(0, ...moves.map((_, i) => shares?.[i] ?? 0));
  return moves
    .map((m, i) => {
      // (By the square root, so a move played a tenth as often is still a third of the way up.)
      const t = Math.sqrt((shares?.[i] ?? 0) / most);
      return { uci: m.uci, paint: { ...sideArrow(m.mine), ...(most ? weigh(t) : { opacity: 0.5, lineWidth: 10 }) } };
    })
    .sort((a, b) => b.paint.lineWidth - a.paint.lineWidth);
}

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
  const back = trailFade(i, n);
  const color = ramp(latest, oldest, back);
  const [l, c, h] = oklch(color);
  return { arrow: { color, ...weigh(1 - back), lineWidth: WIDTH[1] }, label: hex(Math.min(l, LABEL_LIGHTNESS), c, h) };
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
