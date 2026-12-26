import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { moveNumberPrefix } from '../lib/chess';
import { shareText, type PickerRow } from '../lib/variationPicker';

/**
 * The builder's variation picker (lib/variationPicker): at a branch, the chapter's moves from the position, the
 * commonest first and chosen, each with how often it's played at your level and how far your lines go after it.
 * On a computer it sits over the board (its lower part, or its upper part when the moves' arrows are there), small;
 * on a phone it's a sheet from the bottom, its rows big and near your thumb. The keys are the builder's (↑↓ choose,
 * → or Enter play, ← or Esc close, 1–9 play that row); a click or a tap on a row plays it.
 */
export function VariationPicker({
  rows,
  selected,
  ply,
  sheet = false,
  place = 'bottom',
  onChoose,
  onPlay,
  onClose,
}: {
  rows: PickerRow[];
  selected: number;
  /** How many moves were played to reach the position (for the moves' numbers). */
  ply: number;
  /** A phone: a sheet from the bottom of the screen. */
  sheet?: boolean;
  place?: 'top' | 'bottom';
  onChoose: (i: number) => void;
  onPlay: (i: number) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The chosen row stays in sight as ↑↓ go through a long list.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('.vp-row.chosen')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  // A phone's sheet never covers the board: it's as tall as the room under it (or a few rows, at least).
  const [room, setRoom] = useState<number>();
  useLayoutEffect(() => {
    if (!sheet) return;
    const measure = () => {
      const board = document.querySelector('.ps-board')?.getBoundingClientRect();
      setRoom(board ? Math.max(200, window.innerHeight - board.bottom - 6) : undefined);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [sheet]);
  const number = moveNumberPrefix(ply, true);
  return (
    <div
      className={`vp ${sheet ? 'vp-sheet' : `vp-board vp-${place}`}`}
      role="dialog"
      aria-label="Variations"
      style={sheet && room ? { maxHeight: room } : undefined}
      // (A press in it isn't a move on the board under it.)
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="vp-head">
        <b>Variations</b>
        {!sheet && <span className="vp-keys muted">↑↓ choose · → play · Esc</span>}
        <span className="spacer" />
        <button type="button" className="vp-close ghost small" onClick={onClose} aria-label="Close" title="Close (Esc or ←)">
          ✕
        </button>
      </div>
      <div className="vp-list" ref={list} role="listbox" aria-activedescendant={`vp-row-${selected}`}>
        {rows.map((r, i) => (
          <button
            key={r.san}
            id={`vp-row-${i}`}
            type="button"
            role="option"
            aria-selected={i === selected}
            className={`vp-row ${i === selected ? 'chosen' : ''} ${r.mine ? 'mine' : 'theirs'}`}
            onClick={() => onPlay(i)}
            onPointerEnter={(e) => e.pointerType === 'mouse' && onChoose(i)}
            title={rowTitle(r)}
          >
            {i < 9 && <kbd className="vp-n">{i + 1}</kbd>}
            <span className="vp-san">
              <span className="vp-num">{number}</span>
              {r.san}
              {r.name && <span className="move-name">{r.name}</span>}
            </span>
            <span className="vp-share">
              {r.share !== undefined && (
                <>
                  <span className="vp-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(3, Math.round(r.share * 100))}%` }} />
                  </span>
                  <span className="vp-pct">{shareText(r.share)}</span>
                </>
              )}
            </span>
            <span className="vp-depth muted">{depthText(r)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Moves (a move each side) from plies, at least one. */
const movesOf = (plies: number) => Math.max(1, Math.round(plies / 2));

/** How far your lines go after a move: "avg 6 moves · 282 lines", "3 moves · 1 line", or that they stop there. */
export function depthText(r: Pick<PickerRow, 'plies' | 'mine' | 'lines' | 'avgPlies'>): string {
  if (r.plies === 0) return r.mine ? 'ends here' : 'no answer yet';
  const n = movesOf(r.lines > 1 ? r.avgPlies : r.plies);
  const moves = `${n} move${n === 1 ? '' : 's'}`;
  return r.lines > 1 ? `avg ${moves} · ${r.lines} lines` : `${moves} · 1 line`;
}

function rowTitle(r: PickerRow): string {
  const often = r.share === undefined ? '' : r.mine ? `You play it in ${shareText(r.share)} of your games here. ` : `Played in ${shareText(r.share)} of the games here at your level. `;
  const far =
    r.plies === 0
      ? r.mine
        ? 'Your line ends with it.'
        : 'You have no answer to it yet.'
      : r.lines > 1
        ? `Your ${r.lines} lines go on about ${movesOf(r.avgPlies)} moves after it on average, the deepest to move ${r.toMove}.`
        : `Your line goes on to move ${r.toMove}.`;
  return often + far;
}
