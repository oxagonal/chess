/**
 * Lines written in a note, added to the chapter one at a time (lib/noteMoves writtenLines): a small menu on the move
 * right-clicked in the note (held, on a touch screen), and the list of them in the move's own menu. The note stays as
 * it is; each move added gets the words after it as its comment (db/noteLines).
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { updateSettings, useSettings } from '../db/settings';
import type { AddedLine } from '../db/noteLines';
import { turnOfKey, type Color } from '../lib/chess';
import { writtenLineAt, type NoteMove, type NoteSegment, type WrittenLine } from '../lib/noteMoves';
import { annotateProps, touchGuarded } from './NotePopover';

/** A move of a note asked about: where, and its note's words and moves. */
export interface NoteLineAsk {
  x: number;
  y: number;
  move: NoteMove;
  segs: readonly NoteSegment[];
}

/** Right-click (or a long press) on a move of a note: its own menu, not the one of the move the note is on. */
export function noteLineProps(open: (x: number, y: number) => void) {
  const p = annotateProps(open);
  return {
    ...p,
    onContextMenu: (e: ReactMouseEvent) => {
      e.stopPropagation();
      p.onContextMenu(e);
    },
    onPointerDown: (e: ReactPointerEvent) => {
      e.stopPropagation();
      p.onPointerDown(e);
    },
  };
}

export interface NoteLineActions {
  /** Your side: whose moves can be trained. */
  color: Color;
  isNew: (fromKey: string, san: string) => boolean;
  add: (l: WrittenLine, train: boolean) => Promise<AddedLine | undefined>;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const span = (l: WrittenLine) => (l.sans.length === 1 ? l.first : l.sans.length === 2 ? `${l.first} ${l.last.replace(/^\d+\.\.\./, '')}` : `${l.first} … ${l.last}`);
const newIn = (l: WrittenLine, a: NoteLineActions) => l.edges.filter((e) => a.isNew(e.fromKey, e.san));

/** Whether your moves in an added line are trained: remembered for the next one. */
function TrainToo() {
  const { noteLineTrain } = useSettings();
  return (
    <label className="note-line-train small muted">
      <input type="checkbox" checked={noteLineTrain} onChange={(e) => void updateSettings({ noteLineTrain: e.target.checked })} />
      Train my moves in it
    </label>
  );
}

export function NoteLineMenu({ ask, actions, onClose }: { ask: NoteLineAsk; actions: NoteLineActions; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: ask.x, top: ask.y });
  const { noteLineTrain } = useSettings();
  const byTouch = useRef(touchGuarded()).current;
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const gap = byTouch ? 28 : 6;
    const below = ask.y + gap;
    setPos({
      left: Math.max(8, Math.min(byTouch ? ask.x - r.width / 2 : ask.x + gap, window.innerWidth - r.width - 8)),
      top: below + r.height <= window.innerHeight - 8 ? below : Math.max(8, ask.y - gap - r.height),
    });
  }, [ask, byTouch]);
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    // (Esc closes this one only, not the move's menu under it.)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    const t = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    // (Not at once: the end of the scroll that brought the move into view closed it as it opened.)
    const s = setTimeout(() => window.addEventListener('scroll', away, true), 200);
    window.addEventListener('keydown', esc, true);
    return () => {
      clearTimeout(t);
      clearTimeout(s);
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('scroll', away, true);
    };
  }, [onClose]);

  const found = writtenLineAt(ask.segs, ask.move);
  const choices = found ? [...(found.whole ? [{ l: found.whole, label: 'Add the whole line' }] : []), { l: found.upTo, label: found.whole ? 'Add it up to here' : 'Add line' }] : [];
  const news = choices.map((c) => newIn(c.l, actions));
  const mine = news.some((n) => n.some((e) => turnOfKey(e.fromKey) === actions.color));
  const plan = ask.move.later && (ask.move.from.turn === 'white' ? 'Black' : 'White');
  return createPortal(
    <div
      className="note-line-menu menu-pop"
      ref={box}
      role="menu"
      aria-label={`Line in the note: ${ask.move.text}`}
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        if (!touchGuarded()) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {plan ? (
        <div className="small muted note-line-idea">
          <b className="keep-case">{ask.move.text}</b> is an idea for later. It’s {plan}’s move here, so there’s no line to add.
        </div>
      ) : !found ? (
        <div className="small muted note-line-idea">
          <b className="keep-case">{ask.move.text}</b> comes after a pass (--), so it can’t be one of your lines.
        </div>
      ) : (
        choices.map(({ l, label }, i) => (
          <button
            key={label}
            role="menuitem"
            disabled={!news[i].length}
            onClick={() => {
              onClose();
              void actions.add(l, noteLineTrain);
            }}
          >
            <span className="note-line-what">
              <b>{news[i].length ? `+ ${label}` : '✓ In your lines already'}</b>
              <span className="muted small keep-case">
                {span(l)}
                {news[i].length > 0 && ` · ${plural(news[i].length, 'new move')}`}
              </span>
            </span>
          </button>
        ))
      )}
      {mine && <TrainToo />}
    </div>,
    document.body,
  );
}

/** The lines a move's note has (not its ideas), each to add with a tap, in the move's own menu. */
export function NoteLineList({ lines, actions }: { lines: readonly WrittenLine[]; actions: NoteLineActions }) {
  const { noteLineTrain } = useSettings();
  const [done, setDone] = useState<Record<string, AddedLine>>({});
  const keyOfLine = (l: WrittenLine) => l.edges.map((e) => `${e.fromKey}|${e.san}`).join();
  const add = async (l: WrittenLine) => {
    const r = await actions.add(l, noteLineTrain);
    if (r?.added) setDone((d) => ({ ...d, [keyOfLine(l)]: r }));
  };
  const news = lines.map((l) => newIn(l, actions));
  const left = lines.filter((_, i) => news[i].length);
  if (!left.length && !Object.keys(done).length) return null;
  return (
    <div className="note-lines">
      <div className="anno-label">{lines.length === 1 ? 'The line in this note' : 'Lines in this note'}</div>
      {lines.map((l, i) => {
        const k = keyOfLine(l);
        const undo = done[k]?.undo;
        if (!news[i].length)
          return (
            <div key={k} className="note-line-row small muted">
              <span className="keep-case">✓ {span(l)}</span>
              {undo && (
                <button
                  className="linklike"
                  onClick={() => {
                    setDone(({ [k]: _, ...rest }) => rest);
                    void undo();
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          );
        return (
          <button key={k} className="small note-line-row" title={l.sans.join(' ')} onClick={() => void add(l)}>
            <span className="keep-case">+ {span(l)}</span>
            <span className="muted">{plural(news[i].length, 'move')}</span>
          </button>
        );
      })}
      {left.length > 1 && (
        <button
          className="small ghost note-line-row"
          onClick={async () => {
            for (const l of left) await add(l);
          }}
        >
          + All {left.length} lines
        </button>
      )}
      {news.some((n) => n.some((e) => turnOfKey(e.fromKey) === actions.color)) && <TrainToo />}
    </div>
  );
}
