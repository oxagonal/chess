import { useEffect, useRef, type ReactNode } from 'react';
import { moveNumberPrefix } from '../lib/chess';
import { San } from './PieceIcon';

/**
 * Bring `el` into view by scrolling the box it scrolls in (e.g. a move list with a height limit) —
 * never the page. scrollIntoView would also scroll the page, and on a phone, where the move list sits
 * under the board, every move played would carry the board off screen.
 */
export function revealInBox(el: Element | null | undefined) {
  for (let box = el?.parentElement; el && box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
    const oy = getComputedStyle(box).overflowY;
    if ((oy !== 'auto' && oy !== 'scroll') || box.scrollHeight <= box.clientHeight) continue;
    const r = el.getBoundingClientRect();
    const top = box.getBoundingClientRect().top + box.clientTop;
    if (r.top < top) box.scrollTop -= top - r.top;
    else if (r.bottom > top + box.clientHeight) box.scrollTop += Math.min(r.bottom - top - box.clientHeight, r.top - top);
    return;
  }
}

/**
 * What reads where things are, put off to just before the frame is painted: by then every change the move made is in, and the
 * page is laid out once for all of it. Read right after the move, it was laid out there and again for the rest.
 */
export function beforePaint(f: () => void): () => void {
  const frame = requestAnimationFrame(f);
  return () => cancelAnimationFrame(frame);
}

/** One move in the list. */
export interface ListMove {
  san: string;
  /** Extra classes, e.g. "out" for a move that isn't saved. */
  className?: string;
  title?: string;
  /** Has a note (shown as a dot). */
  note?: boolean;
  /** The note's text, shown under the move's row (the line you're on shows its notes); its moves may be links (NoteText). */
  comment?: ReactNode;
  /** Something the app has to say about the move (e.g. what the tablebase says), under its row before the note. */
  notice?: ReactNode;
  /** Right-click / long-press handlers (e.g. to annotate it). */
  menu?: Record<string, unknown>;
  /** Small text at the end of the move's cell (e.g. the eval in a game review). */
  extra?: ReactNode;
  /**
   * Shown in a column at the right end of the move's row, White's above Black's, like Chess.com's
   * move times. When any move has one, every row gets the column.
   */
  aside?: ReactNode;
  /** The position after it has its corner folded (to come back to): so does its cell. */
  folded?: boolean;
  /** Your own name for the position after it (db/nicknames), beside the move. */
  name?: string;
  /** A mark right after the move (a mistake of yours won back). */
  mark?: ReactNode;
}

/** A side line: a one-line alternative to the move at its ply, shown under the row where it branches. */
export interface SideLine {
  key: string;
  /** Its moves, the first being the alternative itself. */
  moves: ListMove[];
  /** Go to the j-th move of the side line (0-based). */
  onSelect: (j: number) => void;
  /** Shown after the moves, e.g. how many more choices follow. */
  tail?: ReactNode;
}

/**
 * A move of a side line written as inline notation (game review): what follows it — the first is the
 * line's own continuation, the others branch off in ( … ) — and whether the board is on it.
 */
export interface SideNode extends ListMove {
  onSelect: () => void;
  current?: boolean;
  next: SideNode[];
  /** Shown right after the move (e.g. a button removing the line that ends here). */
  tail?: ReactNode;
}

/** Spaces between tokens, so the text wraps between moves (each move keeps its number). */
function spaced(nodes: ReactNode[]): ReactNode[] {
  return nodes.flatMap((n, i) => (i === 0 ? [n] : [' ', n]));
}

/**
 * The variation starting with `first` (an alternative to the move at `ply`) as inline notation: its
 * moves read straight on; where it branches, the other moves follow in ( … ), nested as deep as the
 * lines go — like a Lichess study.
 */
function inlineVariation(first: SideNode, ply: number, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let kids: SideNode[] = [first];
  let p = ply;
  let numbered = true;
  let n = 0;
  while (kids.length) {
    const [main, ...alts] = kids;
    const prefix = moveNumberPrefix(p, numbered);
    out.push(
      <span key={`${key}.${n++}`} className="ml-tok">
        {prefix && <span className="num">{prefix}</span>}
        <span
          className={`mv ${main.current ? 'current' : ''} ${main.note && !main.comment ? 'has-note' : ''} ${main.className ?? ''}`}
          title={main.title}
          onClick={main.onSelect}
          {...main.menu}
        >
          <San san={main.san} white={p % 2 === 0} />
        </span>
        {main.name && <span className="move-name"> {main.name}</span>}
        {main.tail}
      </span>,
    );
    numbered = false;
    if (main.comment) {
      out.push(
        <span key={`${key}.${n++}`} className="ml-side-comment" {...main.menu}>
          {main.comment}
        </span>,
      );
      numbered = true;
    }
    for (const alt of alts) {
      const k = `${key}.${n++}`;
      out.push(
        <span key={k} className="ml-var">
          ({spaced(inlineVariation(alt, p, k))})
        </span>,
      );
      numbered = true;
    }
    kids = main.next;
    p++;
  }
  return out;
}

/**
 * A scoresheet like a Lichess study or ChessBase: the line you're on, two moves per row; where the
 * line has alternatives, they appear as short one-line side lines tucked under that row. Click a move
 * to go there. Generic — the builder and game review both use it.
 */
export function MoveList({
  moves,
  current,
  onSelect,
  sideLines,
  sideTree,
  startPly = 0,
  empty = 'Starting position',
}: {
  /** The line, from `startPly`. */
  moves: ListMove[];
  /** Number of moves played (0 = before the first). */
  current: number;
  onSelect: (plies: number) => void;
  /** Side lines branching at move i (alternatives to moves[i]). */
  sideLines?: (i: number) => SideLine[];
  /** …or, as inline notation in ( … ): the alternatives to moves[i], each with what follows it. */
  sideTree?: (i: number) => SideNode[];
  startPly?: number;
  empty?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return beforePaint(() => revealInBox(box.current?.querySelector('.ml-move.current')));
  }, [current, moves.length]);

  if (!moves.length) return <div className="movelist2 empty muted">{empty}</div>;

  const cells: ReactNode[] = [];
  let restart = true; // a black move needs its own row start (first move, or after side lines)
  const withAside = moves.some((m) => m.aside !== undefined);
  let rowAsides: ReactNode[] = [];
  let rowOpen = false;
  const endRow = (i: number) => {
    if (withAside) cells.push(<div key={`a${i}`} className="ml-aside">{rowAsides}</div>);
    rowAsides = [];
    rowOpen = false;
  };
  moves.forEach((m, i) => {
    const ply = startPly + i;
    const white = ply % 2 === 0;
    if (white) {
      cells.push(<span key={`n${i}`} className="ml-num">{Math.floor(ply / 2) + 1}</span>);
    } else if (restart) {
      cells.push(<span key={`n${i}`} className="ml-num">{Math.floor(ply / 2) + 1}</span>);
      cells.push(<span key={`e${i}`} className="ml-move ml-empty">…</span>);
    }
    restart = false;
    cells.push(
      <span
        key={`m${i}`}
        className={`ml-move ${m.folded ? 'folded' : ''} ${m.name ? 'named' : ''} ${current === i + 1 ? 'current' : ''} ${m.note && !m.comment ? 'has-note' : ''} ${m.className ?? ''}`}
        title={m.title}
        onClick={() => onSelect(i + 1)}
        {...m.menu}
      >
        {m.mark ? (
          <span className="ml-marked">
            <San san={m.san} white={white} />
            {m.mark}
          </span>
        ) : (
          <San san={m.san} white={white} />
        )}
        {m.name && (
          <span className="move-name" title={m.name}>
            {m.name}
          </span>
        )}
        {m.extra !== undefined && <span className="ml-extra">{m.extra}</span>}
      </span>,
    );
    rowOpen = true;
    if (withAside) rowAsides.push(<div key={i} className="ml-aside-item">{m.aside}</div>);
    const sides = sideLines?.(i) ?? [];
    const tree = sideTree?.(i) ?? [];
    const breaks = !!m.comment || !!m.notice || sides.length > 0 || tree.length > 0;
    if (breaks && white) cells.push(<span key={`g${i}`} className="ml-move ml-empty">…</span>);
    if (breaks || !white) endRow(i);
    if (m.notice) {
      cells.push(
        <div key={`x${i}`} className="ml-notice" onClick={() => onSelect(i + 1)}>
          {m.notice}
        </div>,
      );
      restart = true;
    }
    // A note on the line you're on reads under the move, like a comment in a Lichess study.
    if (m.comment) {
      cells.push(
        <div key={`c${i}`} className="ml-comment" {...m.menu}>
          {m.comment}
        </div>,
      );
      restart = true;
    }
    if (tree.length) {
      cells.push(
        <div key={`t${i}`} className="ml-sides ml-inline">
          {spaced(
            tree.map((alt, k) => (
              <span key={k} className="ml-var">
                ({spaced(inlineVariation(alt, ply, `${i}.${k}`))})
              </span>
            )),
          )}
        </div>,
      );
      restart = true;
    }
    if (sides.length) {
      cells.push(
        <div key={`s${i}`} className="ml-sides">
          {sides.map((s) => (
            <div key={s.key} className="ml-side">
              {/* (A name on its first move is the whole line's: in front, as a title.) */}
              {s.moves[0]?.name && <span className="move-name">{s.moves[0].name}</span>}
              {s.moves.map((sm, j) => {
                const prefix = moveNumberPrefix(ply + j, j === 0);
                return (
                  <span key={j} style={{ display: 'contents' }}>
                    {prefix && <span className="num">{prefix}</span>}
                    <span className={`mv ${sm.note ? 'has-note' : ''} ${sm.className ?? ''}`} title={sm.title} onClick={() => s.onSelect(j)} {...sm.menu}>
                      <San san={sm.san} white={(ply + j) % 2 === 0} />
                    </span>
                    {j > 0 && sm.name && <span className="move-name">{sm.name}</span>}
                    {sm.comment && (
                      <span className="ml-side-comment" {...sm.menu}>
                        {sm.comment}
                      </span>
                    )}
                  </span>
                );
              })}
              {s.tail}
            </div>
          ))}
        </div>,
      );
      restart = true;
    }
  });
  // The game ended on a White move: fill Black's cell so the aside column lines up.
  if (rowOpen && withAside) {
    cells.push(<span key="end" className="ml-move ml-empty" />);
    endRow(moves.length);
  }
  return (
    <div className={`movelist2 ${withAside ? 'with-aside' : ''}`} ref={box}>
      {cells}
    </div>
  );
}
