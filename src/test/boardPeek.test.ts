import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IN_MS, OUT_MS, addBoard, alwaysSmall, boardInView, closePeek, onPeek, peekAt, peekOn, unpeek, type Peek } from '../lib/boardPeek';
import { posFromFen } from '../lib/chess';

const pos = posFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')!;
/** A stand-in for a board on the page (the tests have no page). */
const boardAt = (left: number, top: number, width: number) => {
  const b = { contains: (e: unknown) => e === b, getBoundingClientRect: () => ({ left, top, width, height: width }) };
  return b as unknown as Element;
};
const board = boardAt(0, 0, 400);
const peek = (more: Partial<Peek> = {}): Peek => ({ board, pos, ...more });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  closePeek(board);
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a note's move on the page's board", () => {
  it('waits a moment, so a mouse crossing the note changes nothing', () => {
    const p = peek();
    peekAt(p);
    expect(peekOn(board)).toBeUndefined();
    unpeek(p);
    vi.advanceTimersByTime(IN_MS + OUT_MS);
    expect(peekOn(board)).toBeUndefined();
    peekAt(p);
    vi.advanceTimersByTime(IN_MS);
    expect(peekOn(board)).toBe(p);
    expect(peekOn(boardAt(0, 0, 300))).toBeUndefined();
  });

  it('goes from one move to the next without showing the board in between', () => {
    const seen: (Peek | undefined)[] = [];
    const stop = onPeek(() => seen.push(peekOn(board)));
    const [a, b] = [peek(), peek()];
    peekAt(a);
    vi.advanceTimersByTime(IN_MS);
    unpeek(a);
    vi.advanceTimersByTime(OUT_MS - 10);
    peekAt(b);
    unpeek(a); // (the move left says so late: the next one stays)
    vi.advanceTimersByTime(500);
    expect(seen).toEqual([a, b]);
    unpeek(b);
    vi.advanceTimersByTime(OUT_MS);
    expect(seen).toEqual([a, b, undefined]);
    stop();
  });

  it('comes and goes at once when clicked or tapped', () => {
    const p = peek({ pinned: true });
    peekAt(p);
    expect(peekOn(board)).toBe(p);
    unpeek(p);
    expect(peekOn(board)).toBeUndefined();
  });

  it('goes back when the board says so, or leaves the page, and tells the note', () => {
    const onClose = vi.fn();
    vi.stubGlobal('window', { addEventListener: () => {} });
    const off = addBoard(board);
    peekAt(peek({ pinned: true, onClose }));
    closePeek(boardAt(0, 0, 300)); // (another board's: nothing)
    expect(onClose).not.toHaveBeenCalled();
    closePeek(board);
    expect(peekOn(board)).toBeUndefined();
    expect(onClose).toHaveBeenCalledTimes(1);
    peekAt(peek({ onClose })); // (still waiting to show)
    off();
    vi.advanceTimersByTime(500);
    expect(peekOn(board)).toBeUndefined();
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('which board shows it', () => {
  /** A page of boards, the last on top; `keyboard`: how much of the bottom a phone's keyboard covers. */
  const page = (boards: Element[], over?: { top: number }, keyboard = 0) => {
    vi.stubGlobal('window', { innerHeight: 800, addEventListener: () => {}, visualViewport: { offsetTop: 0, height: 800 - keyboard } });
    vi.stubGlobal('document', {
      elementFromPoint: (x: number, y: number) => {
        if (y < 0 || y > 800) return null;
        if (over && y >= over.top) return {};
        return [...boards].reverse().find((b) => { const r = b.getBoundingClientRect(); return x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height; }) ?? null;
      },
    });
    const offs = boards.map(addBoard);
    const found = boardInView();
    offs.forEach((off) => off());
    return found;
  };

  it('the biggest one seen whole', () => {
    const [big, small, tiny] = [boardAt(0, 100, 500), boardAt(600, 100, 300), boardAt(950, 0, 180)];
    expect(page([small, big, tiny])).toBe(big);
    expect(page([tiny])).toBeUndefined();
    expect(page([])).toBeUndefined();
  });

  it('none when it is scrolled off, covered, or behind the keyboard: the small board then', () => {
    const b = boardAt(0, 100, 380);
    expect(page([b])).toBe(b);
    expect(page([boardAt(0, -200, 380)])).toBeUndefined();
    expect(page([b], { top: 300 })).toBeUndefined();
    expect(page([b], undefined, 400)).toBeUndefined();
    expect(page([boardAt(0, -200, 500), boardAt(600, 100, 300)])?.getBoundingClientRect().width).toBe(300);
  });

  it('none with the small board picked in Settings', () => {
    const b = boardAt(0, 100, 500);
    alwaysSmall(true);
    expect(page([b])).toBeUndefined();
    alwaysSmall(false);
    expect(page([b])).toBe(b);
  });
});
