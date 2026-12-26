/**
 * How the app's own arrows are drawn: Lichess's shape (a straight line, a head with square barbs, sharp corners), with a
 * short fade where it starts, so the piece it leaves stays easy to see: clear in the middle of the piece, in full by the
 * time it's off the square. See-through all along: where two arrows lie on each other, both shapes show.
 * Pure: the drawing as SVG for chessground's custom shapes (a square is 100 × 100, its middle at 50, 50).
 */

export interface ArrowLook {
  /** #rrggbb. */
  color: string;
  /** 0–1: what's seen, as nothing else fades it. */
  opacity: number;
  /** Chessground's units: 10 is a normal arrow (64 a square). */
  lineWidth?: number;
}

/** How far from the piece's middle the fade ends (a square is 100). */
const FADE_END = 62;
/** The fade's steps: slow, then quick, then slow, so it has no edge. */
const FADE = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1].map((at) => [at, at * at * (3 - 2 * at)] as const);

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The arrow from one square's middle to `dx`, `dy` squares away (right and down on the screen). `shared`: another arrow
 * ends on the same square, so this one stops a little shorter. `id`: the board's own, for the fade's name on the page.
 */
export function arrowSvg(dx: number, dy: number, look: ArrowLook, id: string, shared = false): string {
  const length = Math.hypot(dx, dy) * 100;
  const w = ((look.lineWidth ?? 10) / 64) * 100;
  // (Chessground's own proportions: a head four times as wide as the line, three times as long.)
  const tip = length - ((shared ? 20 : 10) / 64) * 100 + 0.95 * w;
  const neck = Math.max(0, tip - 3 * w);
  const end = Math.min(FADE_END, Math.max(neck, 1));
  const name = `${id}-${look.color.slice(1)}-${Math.round(end)}`;
  const at = (x: number, y: number) => `${round(50 + x)} ${round(50 + y)}`;
  const path = `M${at(0, -w / 2)}L${at(neck, -w / 2)}L${at(neck, -2 * w)}L${at(tip, 0)}L${at(neck, 2 * w)}L${at(neck, w / 2)}L${at(0, w / 2)}Z`;
  const stops = FADE.map(([o, v]) => `<stop offset="${o}" stop-color="${look.color}" stop-opacity="${round(v)}"/>`).join('');
  return (
    `<defs><linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="50" y1="50" x2="${round(50 + end)}" y2="50">${stops}</linearGradient></defs>` +
    `<path d="${path}" fill="url(#${name})" opacity="${round(look.opacity)}" transform="rotate(${round((Math.atan2(dy, dx) * 180) / Math.PI)} 50 50)"/>`
  );
}

/** Squares right and down from one square to another, on a board seen from `side`. */
export function squaresAway(from: string, to: string, side: 'white' | 'black'): [number, number] {
  const flip = side === 'white' ? 1 : -1;
  return [(to.charCodeAt(0) - from.charCodeAt(0)) * flip, (Number(from[1]) - Number(to[1])) * flip];
}
