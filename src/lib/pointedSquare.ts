/**
 * The square pointed at in a note ("the knight goes to h6"): circled on the page's board (components/Board) while the
 * pointer is on the word, or for a moment after a tap.
 */
let current: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<(square: string | undefined) => void>();

/** How long a tapped square stays circled: a finger has no "pointing away". */
export const TAP_MS = 2500;

/** Circle a square (none: take the circle away), for `ms` if given. */
export function pointSquare(square: string | undefined, ms?: number) {
  clearTimeout(timer);
  if (square && ms) timer = setTimeout(() => pointSquare(undefined), ms);
  if (square === current) return;
  current = square;
  listeners.forEach((f) => f(square));
}

export const pointedSquare = () => current;

/** Told every time the square changes; returns how to stop. */
export function onPointedSquare(f: (square: string | undefined) => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** A square named on its own, or with the piece on it ("the Nc3"), or as an end of a path ("Nc3–d5", "the a1-h8 diagonal"). */
const SQUARE = /(?<![A-Za-z0-9])[KQRBN]?([a-h][1-8])(?![A-Za-z0-9])/g;

/** Words cut at the squares they name. */
export function squareParts(text: string): { text: string; square?: string }[] {
  const out: { text: string; square?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(SQUARE)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[0], square: m[1] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
