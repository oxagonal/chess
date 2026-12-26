/**
 * A move pointed at in a note, shown on the page's own board: its position instead of the board's, darkened, for as
 * long as you point at it (or until you go back, once it's clicked or tapped). As ChessMonitor's Studio does it, but
 * without its flash of the bright board between one move and the next.
 */
import type { Position } from 'chessops/chess';

export interface Peek {
  /** The board it's shown on (boardInView). */
  board: Element;
  pos: Position;
  lastMove?: string;
  /** A line under the board: whose plan it is, or how to step on. */
  caption?: string;
  /** Kept on (clicked or tapped): shown, and taken away, at once. */
  pinned?: boolean;
  /** Told when the board goes back by itself: it was tapped, or its own position changed. */
  onClose?: () => void;
}

/** Before the board changes: a mouse only crossing the note changes nothing. */
export const IN_MS = 40;
/** Before it goes back: the gap between two moves doesn't show the page's own position for a moment. */
export const OUT_MS = 90;

let current: Peek | undefined;
/** What the board is about to show, or shows and isn't about to stop showing. */
let wanted: Peek | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function show(p: Peek | undefined) {
  clearTimeout(timer);
  wanted = p;
  if (p === current) return;
  current = p;
  listeners.forEach((f) => f());
}

/** Show a position on its board (at once if a board is showing one already). */
export function peekAt(p: Peek) {
  clearTimeout(timer);
  wanted = p;
  if (current || p.pinned) show(p);
  else timer = setTimeout(() => show(p), IN_MS);
}

/** Stop showing it, unless another move has taken its place. */
export function unpeek(p: Peek) {
  if (wanted !== p) return;
  clearTimeout(timer);
  wanted = undefined;
  if (p.pinned || !current) show(undefined);
  else timer = setTimeout(() => show(undefined), OUT_MS);
}

/** What a board shows instead of its own position. */
export const peekOn = (board: Element | null): Peek | undefined => (board && current?.board === board ? current : undefined);

/** The board goes back to its own position now. */
export function closePeek(board: Element | null) {
  const p = wanted?.board === board ? wanted : peekOn(board);
  if (!p) return;
  show(undefined);
  p.onClose?.();
}

/** Told every time what's shown changes; returns how to stop. */
export function onPeek(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Where the mouse was last seen to move. */
let mouse: { x: number; y: number } | undefined;
const follow = (e: PointerEvent) => (mouse = { x: e.clientX, y: e.clientY });
/**
 * Whether the mouse came to a move, rather than the move to the mouse: Stockfish's lines change under it as they get
 * deeper, and after a click the next ones land there. The board mustn't change by itself.
 */
export const cameTo = (e: { clientX: number; clientY: number }) => !mouse || e.clientX !== mouse.x || e.clientY !== mouse.y;

const boards = new Set<Element>();
/** A board on the page (components/Board); returns how to take it off. */
export function addBoard(board: Element): () => void {
  if (!boards.size) window.addEventListener?.('pointermove', follow, { capture: true, passive: true });
  boards.add(board);
  return () => {
    boards.delete(board);
    closePeek(board);
  };
}

/** Narrower than this, the small board shows as much. */
const MIN_WIDTH = 200;

/** Settings → Board → Moves you point at: always the small board (App tells it when the settings change). */
let small = false;
export const alwaysSmall = (on: boolean) => void (small = on);

/**
 * The page's board, to show a move on: the biggest one that can be seen whole, with nothing over it (a sheet, a phone's
 * keyboard). None: the small board shows it.
 */
export function boardInView(): Element | undefined {
  if (small) return undefined;
  const seen = window.visualViewport;
  const top = seen?.offsetTop ?? 0;
  const bottom = seen ? top + seen.height : window.innerHeight;
  let best: { board: Element; width: number } | undefined;
  for (const board of boards) {
    const r = board.getBoundingClientRect();
    if (r.width < MIN_WIDTH || r.width <= (best?.width ?? 0)) continue;
    // (Its middle and near its corners: a sliver off the edge doesn't matter.)
    const clear = [[0.5, 0.5], [0.08, 0.08], [0.92, 0.08], [0.08, 0.92], [0.92, 0.92]].every(([fx, fy]) => {
      const y = r.top + r.height * fy;
      return y >= top && y <= bottom && board.contains(document.elementFromPoint(r.left + r.width * fx, y));
    });
    if (clear) best = { board, width: r.width };
  }
  return best?.board;
}
