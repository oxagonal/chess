import type { Api } from 'chessground/api';
import type { DrawBrush, DrawCurrent, DrawShape } from 'chessground/draw';
import { arrowSvg, squaresAway } from '../lib/arrowShape';
import { DRAWN } from '../lib/lineTrail';

/**
 * The arrows and circles you draw yourself (a right-click drag on a computer, two fingers on a touch screen), and the
 * circle on a square pointed at in a note: purple, as amber is your move and blue is theirs. Chessground takes the
 * drawing in; here each arrow gets the app's own shape (arrowShape.ts) instead of chessground's, which styles.css hides.
 * With Shift, Alt or both, a right-click still draws in red, blue or yellow.
 */
export const DRAWN_BRUSH = 'drawn';
/** (The circles are chessground's own, which it shows at 60%: as see-through as the arrows.) */
export const drawnBrush: DrawBrush = { key: DRAWN_BRUSH, color: DRAWN.color, opacity: 1, lineWidth: DRAWN.lineWidth };

/** Gives what's drawn on this board its look from now on, the arrow under the pointer included. `id`: the board's own. */
export function dressDrawings(cg: Api, id: string): void {
  const drawable = cg.state.drawable;
  const dress = <S extends DrawShape>(s: S): S => {
    if (s.brush === 'green') s.brush = DRAWN_BRUSH;
    // (Worked out each time the board draws, so it follows the pointer, a turned board and the other arrows.)
    if (!Object.getOwnPropertyDescriptor(s, 'customSvg'))
      Object.defineProperty(s, 'customSvg', {
        enumerable: true,
        get: () => {
          if (!s.dest || s.dest === s.orig) return undefined;
          const brush = drawable.brushes[s.brush ?? DRAWN_BRUSH] ?? drawnBrush;
          const look = { color: brush.color, opacity: DRAWN.opacity, lineWidth: DRAWN.lineWidth };
          const shared = drawable.shapes.some((o) => o.dest === s.dest && o.orig !== s.orig);
          return { html: arrowSvg(...squaresAway(s.orig, s.dest, cg.state.orientation), look, id, shared), center: 'orig' };
        },
      });
    return s;
  };
  drawable.onChange = (shapes) => shapes.forEach(dress);
  let current = drawable.current;
  Object.defineProperty(drawable, 'current', { configurable: true, enumerable: true, get: () => current, set: (c: DrawCurrent | undefined) => void (current = c && dress(c)) });
}
