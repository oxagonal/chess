import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAP_MS, onPointedSquare, pointSquare, pointedSquare, squareParts } from '../lib/pointedSquare';

const squares = (t: string) => squareParts(t).flatMap((p) => p.square ?? []);

describe('squares named in a note', () => {
  it('finds a square on its own, with its piece, and at the ends of a path', () => {
    expect(squares('The knight goes to h6 or e7.')).toEqual(['h6', 'e7']);
    expect(squares('the e5-pawn, c3/d4, (f7)')).toEqual(['e5', 'c3', 'd4', 'f7']);
    expect(squares('the Nc3 heads for d5: Nc3–d5 on the a1-h8 diagonal')).toEqual(['c3', 'd5', 'c3', 'd5', 'a1', 'h8']);
  });

  it('leaves other words alone, and all the text as it was', () => {
    expect(squares('exd5, Nxe5, e9, Room b52, ECO B12, h7h8')).toEqual([]);
    for (const t of ['The knight goes to h6 or e7.', 'h6', '', 'no squares\nhere']) expect(squareParts(t).map((p) => p.text).join('')).toBe(t);
  });
});

describe('the square pointed at', () => {
  afterEach(() => {
    pointSquare(undefined);
    vi.useRealTimers();
  });

  it('tells the board, once a change', () => {
    const seen: (string | undefined)[] = [];
    const stop = onPointedSquare((s) => seen.push(s));
    pointSquare('h6');
    pointSquare('h6');
    pointSquare(undefined);
    stop();
    pointSquare('e7');
    expect(seen).toEqual(['h6', undefined]);
    expect(pointedSquare()).toBe('e7');
  });

  it('goes out by itself after a tap, and not early when another is pointed at', () => {
    vi.useFakeTimers();
    pointSquare('h6', TAP_MS);
    vi.advanceTimersByTime(TAP_MS - 1);
    pointSquare('e7', TAP_MS);
    vi.advanceTimersByTime(TAP_MS - 1);
    expect(pointedSquare()).toBe('e7');
    vi.advanceTimersByTime(1);
    expect(pointedSquare()).toBeUndefined();
  });
});
