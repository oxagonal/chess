import { createElement, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawBrushes, DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import type { Position } from 'chessops/chess';
import { liveQuery } from 'dexie';
import { fenOf, isPromotion, legalDests, playUci, uciSquares, type Color } from '../lib/chess';
import { DEFAULT_SETTINGS, getSettings } from '../db/settings';
import { arrowSvg, squaresAway, type ArrowLook } from '../lib/arrowShape';
import { OTHER_MOVE, sideArrow, VERDICT, VERDICT_OPACITY } from '../lib/lineTrail';
import { addBoard, closePeek, onPeek, peekOn } from '../lib/boardPeek';
import { kindOfSan, soundBetween, soundKey } from '../lib/moveSound';
import { onPointedSquare, pointedSquare } from '../lib/pointedSquare';
import { loadSounds, playSound, steppedNow } from '../services/boardSound';
import { bindTwoFingerDrawing } from './twoFingerDraw';
import { DRAWN_BRUSH, dressDrawings, drawnBrush } from './drawnShapes';

/** The two-finger drawing setting, watched once for every board. */
let twoFingerDraw = DEFAULT_SETTINGS.twoFingerDraw;
/** Pieces glide to their squares (Settings); off, they jump. Every board on screen follows a change. */
let boardAnimation = DEFAULT_SETTINGS.boardAnimation;
const animationListeners = new Set<(on: boolean) => void>();
let watchingSettings = false;
function watchTwoFingerDraw() {
  if (watchingSettings) return;
  watchingSettings = true;
  liveQuery(getSettings).subscribe({
    next: (s) => {
      twoFingerDraw = s.twoFingerDraw;
      if (s.boardAnimation !== boardAnimation) {
        boardAnimation = s.boardAnimation;
        animationListeners.forEach((f) => f(boardAnimation));
      }
    },
    error: () => {},
  });
}

export interface Arrow {
  uci: string;
  brush?: 'green' | 'red' | 'blue' | 'yellow' | 'paleBlue' | 'paleGreen' | 'paleGrey';
  /** A color of its own instead of a brush (e.g. a step of a written line's trail). */
  paint?: ArrowPaint;
}

/** An arrow's own color (#rrggbb), opacity (0–1) and width (chessground's units: 10 is a normal arrow). */
export type ArrowPaint = ArrowLook;

/** A small tag in the corner of a square (e.g. the number of the move that lands there). */
export interface SquareLabel {
  square: string;
  text: string;
  /** Its background (a CSS color). */
  color?: string;
}

interface BoardProps {
  pos: Position;
  orientation: Color;
  /** Your side, for the last move's color (default: the side at the bottom; said where a board can be flipped). */
  you?: Color;
  /** Allow the side to move to play (dests computed from `pos`). */
  interactive?: boolean;
  lastMove?: string;
  arrows?: Arrow[];
  /** Called with a UCI string (promotion suffix included). */
  onMove?: (uci: string) => void;
  /** Colored flash around the board for training feedback. */
  flash?: 'good' | 'bad' | 'hint' | null;
  /** Square to mark (e.g. where you deviated). */
  markSquare?: string;
  /** Rank and file letters along the edges (off for a small preview). */
  coordinates?: boolean;
  /** The board's bottom right corner folds, to come back to the position (Home lists them: src/db/folds.ts). */
  fold?: { on: boolean; toggle: () => void };
  /** Circles on squares (e.g. the square you picked). */
  circles?: { square: string; brush?: Arrow['brush'] }[];
  squareLabels?: SquareLabel[];
  /**
   * Enter moves by tapping squares instead of moving pieces: every tap on the board is passed on
   * (writing a puzzle's solution while the board stays still). The board itself takes no moves then.
   */
  onSquareClick?: (square: string) => void;
  /** With onSquareClick: a mouse drag (left or right button, like drawing an arrow) from one square to another. */
  onSquareDrag?: (from: string, to: string) => void;
  /** How the arrow under such a drag looks (yours, unless said otherwise). */
  dragPaint?: ArrowPaint;
  /**
   * A promotion to choose on the board itself, in the same column as moving a pawn there brings up:
   * for a board that takes taps (onSquareClick), where the board doesn't make the move itself.
   */
  promotion?: { square: string; color: Color; onChoose: (role: PromoRole) => void; onCancel: () => void };
}

type PromoRole = 'q' | 'r' | 'b' | 'n';

/** A glide's length, and how far into it the piece's sound is due: as it settles on its square. */
const GLIDE_MS = 180;
const LANDS_MS = 150;

/**
 * Chessground board driven entirely by a chessops Position.
 * After every user move we re-apply the props, so a move the parent rejects snaps back.
 */
/** After the promotion column comes up, taps this soon don't count (the end of the move that brought it up). */
const PROMO_SETTLE_MS = 250;

export function Board(props: BoardProps) {
  const { orientation, onMove, flash, coordinates = true, onSquareClick, onSquareDrag, dragPaint } = props;
  const wrap = useRef<HTMLDivElement>(null);
  // A move pointed at in a note (lib/boardPeek): its position, darkened, without the arrows and marks of the board's own,
  // and taking no moves.
  const peek = useSyncExternalStore(onPeek, () => peekOn(wrap.current));
  const { pos, interactive = false, lastMove, arrows, markSquare, circles, squareLabels, promotion }: Omit<BoardProps, 'orientation'> = peek ? { pos: peek.pos, lastMove: peek.lastMove } : props;
  useEffect(() => addBoard(wrap.current!), []);
  const ownFen = useMemo(() => fenOf(props.pos), [props.pos]);
  // (Its own position changed, by a key, a button or a reply: that's what to look at now.)
  useEffect(() => closePeek(wrap.current), [ownFen]);
  // A sound for a move that's come onto the board (not one shown for a note: those are looks ahead, not moves).
  useEffect(loadSounds, []);
  const heard = useRef({ pos: props.pos, lastMove: props.lastMove });
  useEffect(() => {
    const from = heard.current;
    heard.current = { pos: props.pos, lastMove: props.lastMove };
    const sound = from.pos !== props.pos && soundBetween(from, heard.current);
    if (sound) playSound(sound.kind, sound.back || steppedNow() ? 'step' : 'theirs', { inMs: boardAnimation ? LANDS_MS : 0, key: soundKey(props.pos) });
  }, [ownFen]);
  /** Your own move, the moment you make it (the page may still turn it down: the piece did land). */
  const hearOwn = (uci: string, dragged: boolean) => {
    const played = playUci(posRef.current, uci);
    if (played) playSound(kindOfSan(played.san), 'yours', { inMs: dragged || !boardAnimation ? 0 : LANDS_MS, key: soundKey(played.pos) });
  };
  const el = useRef<HTMLDivElement>(null);
  // (Names the arrows' fades on the page: each board its own, as two can be on screen.)
  const arrowId = `fade${useId().replace(/\W/g, '')}`;
  const pendingShapes = useRef<DrawShape[] | null>(null);
  /** The board's width as last seen: asking for it afresh with every move had the page laid out twice. */
  const width = useRef<number | undefined>(undefined);
  const api = useRef<Api | null>(null);
  const drawn = useRef<{ fen: string; shapes: DrawShape[] } | undefined>(undefined);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const posRef = useRef(pos);
  posRef.current = pos;
  const [tick, setTick] = useState(0);
  const [promo, setPromo] = useState<{ orig: string; dest: string } | null>(null);
  // Square input: where a mouse drag started, and the arrow it draws so far.
  const dragFrom = useRef<{ square: string; button: number } | null>(null);
  const [dragArrow, setDragArrow] = useState<{ from: string; to: string } | null>(null);

  const fen = useMemo(() => fenOf(pos), [pos]);
  const turn = pos.turn;
  const dests = useMemo(() => (interactive ? legalDests(pos) : new Map<string, string[]>()), [pos, interactive]);

  useEffect(() => {
    const node = el.current!;
    api.current = Chessground(node, {
      fen,
      orientation,
      coordinates,
      animation: { enabled: boardAnimation, duration: GLIDE_MS },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        showDests: true,
        events: {
          after: (orig, dest) => {
            if (isPromotion(posRef.current, orig, dest)) {
              setPromo({ orig, dest });
            } else {
              hearOwn(orig + dest, !!api.current?.state.stats.dragged);
              onMoveRef.current?.(orig + dest);
            }
            setTick((t) => t + 1);
          },
        },
      },
      draggable: { showGhost: true },
      drawable: { enabled: true, visible: true, brushes: { ...ownBrushes, [DRAWN_BRUSH]: drawnBrush } as unknown as DrawBrushes },
      // (---cg-width: the squares' own width, a few pixels short of the box's: chessground rounds it to whole squares.)
      addDimensionsCssVarsTo: wrap.current!,
    });
    dressDrawings(api.current, arrowId);
    // Skip redraws while the board has no size (e.g. a studio pane being moved): chessground would
    // draw arrows at NaN coordinates. Arrows set meanwhile are applied once it's visible again.
    const ro = new ResizeObserver(() => {
      width.current = node.clientWidth;
      if (!width.current) return;
      if (pendingShapes.current) {
        api.current?.setAutoShapes(pendingShapes.current);
        pendingShapes.current = null;
      }
      api.current?.redrawAll();
    });
    ro.observe(node);
    // Chessground doesn't take focus when you play on it, so a checkbox or field you used last would
    // keep it, and ← → would go there instead of through the moves. Using the board lets go of it.
    const release = () => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && !node.contains(active)) active.blur();
      // Where the board is, measured afresh as you press on it: chessground keeps it from its last redraw, and a
      // board moved without changing size (its pane widened, the board centered in it) put the piece you dragged
      // off to one side of the pointer.
      api.current?.state.dom.bounds.clear();
    };
    node.addEventListener('pointerdown', release, true);
    watchTwoFingerDraw();
    const unbindDrawing = bindTwoFingerDrawing(node, () => api.current, () => twoFingerDraw);
    const onAnimation = (on: boolean) => api.current?.set({ animation: { enabled: on } });
    animationListeners.add(onAnimation);
    return () => {
      animationListeners.delete(onAnimation);
      node.removeEventListener('pointerdown', release, true);
      unbindDrawing();
      ro.disconnect();
      api.current?.destroy();
      api.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const cg = api.current;
    if (!cg) return;
    const lm = lastMove ? (uciSquares(lastMove) as [Key, Key] | undefined) : undefined;
    // (Chessground drops the arrows you drew with every new position: kept while the board shows a note's move.)
    if (peek) drawn.current ??= { fen: ownFen, shapes: cg.state.drawable.shapes };
    const back = !peek && drawn.current?.fen === ownFen ? drawn.current.shapes : undefined;
    if (!peek) drawn.current = undefined;
    cg.set({
      // (Which square the piece left: marked paler than the one it landed on.)
      highlight: { custom: lm && new Map([[lm[0], 'lm-from']]) },
      fen,
      orientation,
      turnColor: turn,
      check: pos.isCheck() ? turn : false,
      lastMove: lm,
      movable: {
        color: interactive ? turn : undefined,
        dests: dests as Map<Key, Key[]>,
      },
    });
    if (back?.length) cg.setShapes(back);
  }, [fen, orientation, turn, interactive, dests, lastMove, tick, pos]);

  // A square pointed at in a note: circled, as a right-click on it would.
  const pointed = useSyncExternalStore(onPointedSquare, pointedSquare);
  // Arrows are compared by content so re-renders with a fresh array don't touch the board.
  const shapesKey = JSON.stringify([orientation, arrows ?? [], markSquare ?? null, circles ?? [], dragArrow, dragPaint ?? null, pointed ?? null]);
  useEffect(() => {
    const cg = api.current;
    if (!cg) return;
    const moves = (arrows ?? []).flatMap((a) => {
      const sq = uciSquares(a.uci);
      return sq ? [{ from: sq[0], to: sq[1], look: a.paint ?? brushLook(cg.state.drawable.brushes, a.brush ?? 'green') }] : [];
    });
    if (dragArrow) moves.push({ ...dragArrow, look: dragPaint ?? sideArrow(true) });
    const shapes: DrawShape[] = moves.map(({ from, to, look }) => ({
      orig: from as Key,
      customSvg: { html: arrowSvg(...squaresAway(from, to, orientation), look, arrowId, moves.some((m) => m.to === to && m.from !== from)), center: 'orig' },
    }));
    if (markSquare) shapes.push({ orig: markSquare as Key, brush: 'red' });
    for (const c of circles ?? []) shapes.push({ orig: c.square as Key, brush: c.brush ?? 'green' });
    if (pointed) shapes.push({ orig: pointed as Key, brush: DRAWN_BRUSH });
    if (!(width.current ?? el.current?.clientWidth)) {
      pendingShapes.current = shapes;
      return;
    }
    cg.setAutoShapes(shapes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapesKey, tick]);

  const choose = (role: PromoRole) => {
    if (promo) {
      hearOwn(promo.orig + promo.dest + role, true);
      onMoveRef.current?.(promo.orig + promo.dest + role);
    }
    setPromo(null);
    setTick((t) => t + 1);
  };

  const cancelPromo = () => {
    setPromo(null);
    setTick((t) => t + 1);
  };
  // The choice of piece on the promotion square itself, as on Lichess and Chess.com: a column from
  // that square toward the middle of the board — queen, knight, rook, bishop. A click elsewhere cancels.
  // (A move made on the board, or one the page asks about: a move written by tapping squares.)
  const ask = peek ? undefined : promo ? { square: promo.dest, color: turn, onChoose: choose, onCancel: cancelPromo } : promotion;
  // On a phone the finger that dragged the pawn up often lets go a little below the square, and the tap it ends with
  // lands on the piece that has just appeared under it (the knight, one square in from the queen). So a piece is
  // chosen only by a tap that starts on it after the column is up (and nothing in the first moments counts, a
  // cancel included); the keyboard chooses as before.
  const promoAt = useRef(0);
  const armed = useRef<PromoRole | null>(null);
  const promoKey = ask ? `${ask.square}|${ask.color}` : '';
  useEffect(() => {
    promoAt.current = promoKey ? performance.now() : 0;
    armed.current = null;
  }, [promoKey]);
  const settled = () => performance.now() - promoAt.current > PROMO_SETTLE_MS;
  const promoColumn = ask && (() => {
    const file = 'abcdefgh'.indexOf(ask.square[0]);
    const col = orientation === 'white' ? file : 7 - file;
    const atTop = (ask.square[1] === '8') === (orientation === 'white');
    return (
      <div className="promo-overlay" onClick={() => settled() && ask.onCancel()}>
        <div className={`promo-column cg-wrap ${atTop ? 'top' : 'bottom'}`} style={{ left: `${col * 12.5}%` }} onClick={(e) => e.stopPropagation()}>
          {(['q', 'n', 'r', 'b'] as const).map((r) => (
            <button
              key={r}
              className="promo-btn"
              onPointerDown={() => {
                armed.current = settled() ? r : null;
              }}
              onPointerUp={() => {
                if (armed.current === r && settled()) ask.onChoose(r);
                armed.current = null;
              }}
              onPointerLeave={() => {
                if (armed.current === r) armed.current = null;
              }}
              // (The keyboard: Enter or Space on a focused piece.)
              onClick={(e) => e.detail === 0 && ask.onChoose(r)}
              title={`Promote to ${roleName(r)}`}
              aria-label={`Promote to ${roleName(r)}`}
            >
              {createElement('piece', { className: `${roleName(r)} ${ask.color}` })}
            </button>
          ))}
        </div>
      </div>
    );
  })();
  // Square input: which square a pointer is over. A tap passes its square on; a mouse drag (either
  // button — the right one draws arrows elsewhere) passes from and to.
  const squareAt = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const fy = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (fx < 0 || fx > 7 || fy < 0 || fy > 7) return undefined;
    const file = orientation === 'white' ? fx : 7 - fx;
    const rank = orientation === 'white' ? 8 - fy : fy + 1;
    return `${'abcdefgh'[file]}${rank}`;
  };
  const squareInput = onSquareClick && (
    <div
      className="square-input"
      onPointerDown={(e) => {
        const square = squareAt(e);
        if (!square || (e.button !== 0 && e.button !== 2)) return;
        dragFrom.current = { square, button: e.button };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const from = dragFrom.current;
        if (!from || e.pointerType !== 'mouse') return;
        const to = squareAt(e);
        setDragArrow(to && to !== from.square ? { from: from.square, to } : null);
      }}
      onPointerUp={(e) => {
        const from = dragFrom.current;
        dragFrom.current = null;
        setDragArrow(null);
        const to = squareAt(e);
        if (!from || !to) return;
        if (to !== from.square) onSquareDrag?.(from.square, to);
        else if (from.button === 0) onSquareClick(to);
      }}
      onPointerCancel={() => {
        dragFrom.current = null;
        setDragArrow(null);
      }}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
  const labels = squareLabels?.length ? (
    <div className="square-labels" aria-hidden>
      {squareLabels.map((l, i) => {
        const file = 'abcdefgh'.indexOf(l.square[0]);
        const rank = Number(l.square[1]);
        const col = orientation === 'white' ? file : 7 - file;
        const row = orientation === 'white' ? 8 - rank : rank - 1;
        return (
          <span key={`${l.square}${i}`} className="sq-label" style={{ left: `${col * 12.5}%`, top: `${row * 12.5}%` }}>
            <span style={l.color ? { background: l.color } : undefined}>{l.text}</span>
          </span>
        );
      })}
    </div>
  ) : null;
  return (
    <div ref={wrap} className={`board-wrap ${flash ? `flash-${flash}` : ''} ${peek ? 'peek' : ''} ${turn === (props.you ?? orientation) ? 'your-turn' : ''}`}>
      <div ref={el} className="cg-wrap-host" />
      {labels}
      {props.fold && (
        <button
          type="button"
          className={`board-fold ${props.fold.on ? 'on' : ''}`}
          onClick={props.fold.toggle}
          aria-pressed={props.fold.on}
          aria-label="Come back to this position"
          title={props.fold.on ? 'Folded: Home lists it under Come back to. Click to unfold' : 'Fold the corner to come back to this position'}
        />
      )}
      {squareInput}
      {promoColumn}
      {/* (Darkened, a tap on the board brings back its own position, and does nothing else.) */}
      {peek && <div className="peek-cover" onClick={() => closePeek(wrap.current)} />}
      {peek?.caption && <div className="peek-caption small">{peek.caption}</div>}
    </div>
  );
}

/** Chessground's green, red and blue are Lichess's: the board's are the app's own (it keeps the rest of each brush). */
const ownBrushes = { green: { color: VERDICT.good }, paleGreen: { color: VERDICT.good }, red: { color: VERDICT.bad }, blue: { color: OTHER_MOVE }, paleBlue: { color: OTHER_MOVE } };

/** One of chessground's brushes as an arrow's own look (as see-through as the others, the red a little less: lineTrail.ts). */
function brushLook(brushes: DrawBrushes, name: string): ArrowPaint {
  const b = brushes[name] ?? brushes.green;
  return { color: b.color, opacity: b.opacity * (name === 'red' ? VERDICT_OPACITY.bad : VERDICT_OPACITY.good), lineWidth: b.lineWidth };
}

function roleName(r: PromoRole) {
  return { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[r];
}
