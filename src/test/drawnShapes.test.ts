import { describe, expect, it } from 'vitest';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import { DRAWN_BRUSH, drawnBrush, dressDrawings } from '../components/drawnShapes';
import { DRAWN } from '../lib/lineTrail';

/** A board's drawing state, as chessground keeps it. */
function board(orientation: 'white' | 'black' = 'white') {
  const red = { key: 'r', color: '#882020', opacity: 1, lineWidth: 10 };
  const state = { orientation, drawable: { shapes: [] as DrawShape[], current: undefined as DrawShape | undefined, brushes: { [DRAWN_BRUSH]: drawnBrush, red }, onChange: undefined as ((s: DrawShape[]) => void) | undefined } };
  dressDrawings({ state } as unknown as Api, 'b1');
  return state;
}
const html = (s: DrawShape) => (s.customSvg as { html: string } | undefined)?.html;

describe('what you draw on the board yourself', () => {
  it('is purple, an arrow in the app’s own shape and a circle as chessground draws it', () => {
    const { drawable } = board();
    const shapes: DrawShape[] = [{ orig: 'e2', dest: 'e4', brush: 'green' }, { orig: 'h6', brush: 'green' }];
    drawable.onChange!(shapes);
    expect(shapes.map((s) => s.brush)).toEqual([DRAWN_BRUSH, DRAWN_BRUSH]);
    expect(html(shapes[0])).toContain(DRAWN.color);
    expect(shapes[1].customSvg).toBeUndefined();
  });

  it('keeps the other colors (Shift, Alt)', () => {
    const { drawable } = board();
    const s: DrawShape = { orig: 'a1', dest: 'a4', brush: 'red' };
    drawable.onChange!([s]);
    expect(s.brush).toBe('red');
    expect(html(s)).toContain('#882020');
  });

  it('dresses the one under the pointer, and follows it to another square and a turned board', () => {
    const state = board();
    state.drawable.current = { orig: 'e2', brush: 'green' };
    const at = state.drawable.current;
    expect(at.brush).toBe(DRAWN_BRUSH);
    expect(at.customSvg).toBeUndefined(); // (still on its own square: a circle)
    at.dest = 'e4';
    const up = html(at);
    expect(up).toContain('rotate(-90 50 50)');
    state.orientation = 'black';
    expect(html(at)).toContain('rotate(90 50 50)');
    state.drawable.current = undefined;
    expect(state.drawable.current).toBeUndefined();
  });
});
