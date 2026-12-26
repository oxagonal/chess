import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { updateSettings, useSettings, type AppSettings } from '../db/settings';
import { useMediaQuery } from '../hooks';
import { TOUCH_QUERY } from './BoardControls';
import { ACTION_ICONS, STEP_ICONS } from './icons';
import { MoreMenu } from './ui';
import { HoldButton } from './HoldButton';

/**
 * How the buttons around a phone's board are laid out (Settings → Board, and asked on the first board: BoardLayoutAsk). Every board
 * that has them puts the same kinds of buttons in the same places: the step arrows, the main action (Check,
 * Show move, + Add line, Continue…), take back, the rarer ones and the menu.
 *
 * - `compact`: the most room for the board. The moves are a strip you flick (the step arrows), the buttons small
 *   icons at its end on your thumb's side; made small with the grip, the board leaves room beside it for the strip
 *   and a column of buttons. No bar at the bottom.
 * - `bar`: the strip under the board, then at the foot the main buttons with their names and under them a bar
 *   of big ⏮ ◀ ▶ ⏭ with ⋯ (the menu).
 * - `named`: the strip under the board, then one bar along the foot where every button is an icon over its name,
 *   ◀ ▶ at the thumb's end.
 *
 * On a computer every board has the same row of arrows under it whatever the choice; on an iPad (a touch screen)
 * the studio shows the strip there in `compact` and the arrows in the others.
 */
export type BoardLayout = AppSettings['boardLayout'];

export const BOARD_LAYOUTS: { id: BoardLayout; name: string; line: string }[] = [
  { id: 'compact', name: 'Compact', line: 'Most room for the board: flick the moves, small buttons beside them.' },
  { id: 'bar', name: 'Bottom bar', line: 'Big ⏮ ◀ ▶ ⏭ and ⋯ along the bottom. Similar to the Lichess app.' },
  { id: 'named', name: 'Named buttons', line: 'Every button named, in a bar along the bottom. Similar to the Chess.com app.' },
];

/** The layout's id, as a board takes it (anything else is compact). */
const layoutOf = (l: string | undefined): BoardLayout => (l === 'bar' || l === 'named' ? l : 'compact');

/** For a board with buttons: the layout chosen. (Its being on screen is what asks for a choice the first time: BoardLayoutAsk.) */
export function useBoardLayout(): BoardLayout {
  const l = useSettings().boardLayout;
  useEffect(() => {
    boardsShown++;
    tellBoards();
    return () => {
      boardsShown--;
      tellBoards();
    };
  }, []);
  return layoutOf(l);
}

/** How many boards with buttons are on screen. */
let boardsShown = 0;
const boardWatchers = new Set<() => void>();
const tellBoards = () => boardWatchers.forEach((f) => f());
const watchBoards = (f: () => void) => (boardWatchers.add(f), () => void boardWatchers.delete(f));

/**
 * The first time a board with buttons appears on a touch screen, before a layout has been chosen: a sheet over it
 * with the three layouts, and Keep this one. A tap on either is the choice. Settings → Board later.
 */
export function BoardLayoutAsk() {
  const s = useSettings();
  const shown = useSyncExternalStore(watchBoards, () => boardsShown > 0);
  const touch = useMediaQuery(TOUCH_QUERY);
  if (!s.loaded || s.boardLayoutPicked || !shown || !touch) return null;
  const current = BOARD_LAYOUTS.find((l) => l.id === layoutOf(s.boardLayout))!;
  return (
    <div className="bl-ask" role="dialog" aria-label="How the board's buttons look">
      <div className="bl-ask-box col">
        <b className="bl-ask-title">How should the board’s buttons look?</b>
        <span className="muted small">Pick the one that looks easiest. Settings → Board changes it any time.</span>
        <BoardLayoutChoice className="bl-ask-choice" />
        <button className="primary" onClick={() => void updateSettings({ boardLayoutPicked: true })}>
          Keep {current.name}
        </button>
      </div>
    </div>
  );
}

/** One of a board's buttons, described once and drawn for the layout chosen. */
export interface BoardAction {
  id: string;
  /** What it does, in full (the tooltip, and what a screen reader says). */
  label: string;
  /** Its name on the button or under its icon: a word or two. Else `label`. */
  short?: string;
  icon: ReactNode;
  onClick?: () => void;
  /** A link instead of a button. */
  href?: string;
  primary?: boolean;
  disabled?: boolean;
  /** Used less often: at the row's far end, away from the thumb (Solution, Skip, Help). */
  side?: boolean;
  /** Drawn as something else (a menu of its own, what + Add line just did): return undefined for the usual button. */
  render?: (style: ButtonStyle) => ReactNode;
}

/** `slim`: a small icon (compact); `labeled`: an icon and its name (the bottom bar's row); `cell`: an icon over its name. */
export type ButtonStyle = 'slim' | 'labeled' | 'cell';

/** The step arrows: back and forward, and the start and the end when there are such. */
export interface BoardSteps {
  first?: () => void;
  back: () => void;
  forward: () => void | boolean;
  last?: () => void;
  canBack: boolean;
  canForward: boolean;
  firstTitle?: string;
  lastTitle?: string;
}

const STYLE_CLASS: Record<ButtonStyle, string> = { slim: 'strip-btn', labeled: 'bb-btn', cell: 'bb-cell' };

export function ActionButton({ a, style, className = '' }: { a: BoardAction; style: ButtonStyle; className?: string }) {
  const custom = a.render?.(style);
  if (custom !== undefined) return <>{custom}</>;
  const cls = `${STYLE_CLASS[style]} ${a.primary ? 'primary' : ''} ${className}`;
  // (Named: beside the icon in the bottom bar's row, under it in a cell; CSS lays them out.)
  const inner =
    style === 'slim' ? (
      a.icon
    ) : (
      <>
        <span className="bb-ic">{a.icon}</span>
        <span className="bb-word">{a.short ?? a.label}</span>
      </>
    );
  if (a.href)
    return (
      <a className={cls} href={a.href} title={a.label} aria-label={a.label}>
        {inner}
      </a>
    );
  return (
    <button type="button" className={cls} onClick={a.onClick} disabled={a.disabled} title={a.label} aria-label={a.label}>
      {inner}
    </button>
  );
}

/**
 * An action's icon with a count on its corner: what's waiting there (moves due, new moves, places your games
 * left your lines). Nothing on it at 0.
 */
export function withCount(icon: ReactNode, n: number, tone: 'due' | 'new' | 'games'): ReactNode {
  return (
    <span className="ic-counted">
      {icon}
      {n > 0 && <i className={`ic-count ${tone}`}>{n > 99 ? '99+' : n}</i>}
    </span>
  );
}

/** The compact layout's small icon buttons, in the order given. */
export function SlimButtons({ actions }: { actions: (BoardAction | false | undefined | null)[] }) {
  return (
    <>
      {actions.filter((a): a is BoardAction => !!a).map((a) => (
        <ActionButton key={a.id} a={a} style="slim" />
      ))}
    </>
  );
}

/** A menu among the board's buttons, its button drawn for the style (⋯, or an icon over its name). */
export function BoardMenu({ style, label = 'More', icon = ACTION_ICONS.more, children }: { style: ButtonStyle | 'nav'; label?: string; icon?: ReactNode; children: ReactNode }) {
  const trigger =
    style === 'cell' || style === 'labeled' ? (
      <>
        <span className="bb-ic">{icon}</span>
        <span className="bb-word">{label}</span>
      </>
    ) : (
      icon
    );
  const cls = style === 'slim' ? 'strip-btn' : style === 'nav' ? 'bb-step bb-menu' : STYLE_CLASS[style];
  return (
    <MoreMenu label={label} trigger={trigger} triggerClass={cls}>
      {children}
    </MoreMenu>
  );
}

/**
 * The bottom bar of the `bar` and `named` layouts (on a phone, at the foot of the screen, over the app's tabs).
 * `bar`: the main buttons with their names in a row (the main one under your thumb, the rarer ones at the far end),
 * then ⋯ and big ⏮ ◀ ▶ ⏭ (with no arrows, ⋯ joins the row). `named`: one row of icons over their names — ⋯ and
 * the rarer ones at the far end, then the main ones, ◀ ▶ nearest your thumb.
 */
export function BoardBar({
  layout,
  steps,
  actions = [],
  menu,
  menuLabel = 'More',
  className = '',
}: {
  layout: Exclude<BoardLayout, 'compact'>;
  steps?: BoardSteps;
  actions?: (BoardAction | false | undefined | null)[];
  /** The menu's items (⋯): the rarer things, and the position in Lichess / Chessable / as a FEN. */
  menu?: ReactNode;
  menuLabel?: string;
  className?: string;
}) {
  const right = useSettings().thumbRight;
  const list = actions.filter((a): a is BoardAction => !!a);
  const main = list.filter((a) => !a.side);
  const side = list.filter((a) => a.side);
  const hand = right ? 'bb-right' : 'bb-left';
  if (layout === 'named')
    return (
      <div className={`board-bar bb-named ${hand} ${className}`}>
        {menu && (
          <BoardMenu style="cell" label={menuLabel}>
            {menu}
          </BoardMenu>
        )}
        {side.map((a) => (
          <ActionButton key={a.id} a={a} style="cell" />
        ))}
        {/* (The main one nearest the thumb: last on the right, first on the left.) */}
        <div className="bb-group">
          {main.map((a) => (
            <ActionButton key={a.id} a={a} style="cell" />
          ))}
        </div>
        {steps && (
          <div className="bb-group bb-arrows">
            <HoldButton className="bb-cell" onStep={steps.back} disabled={!steps.canBack} title="Back (←; hold to keep going)" label="Back">
              <span className="bb-ic">{STEP_ICONS.back}</span>
              <span className="bb-word">Back</span>
            </HoldButton>
            <HoldButton className="bb-cell" onStep={steps.forward} disabled={!steps.canForward} title="Forward (→; hold to keep going)" label="Forward">
              <span className="bb-ic">{STEP_ICONS.forward}</span>
              <span className="bb-word">Forward</span>
            </HoldButton>
          </div>
        )}
      </div>
    );
  const menuInRow = !steps && menu;
  return (
    <div className={`board-bar bb-bar ${hand} ${className}`}>
      {(list.length > 0 || menuInRow) && (
        <div className="bb-actions">
          <div className="bb-group">
            {main.map((a) => (
              <ActionButton key={a.id} a={a} style="labeled" />
            ))}
          </div>
          <span className="spacer" />
          {side.map((a) => (
            <ActionButton key={a.id} a={a} style="labeled" />
          ))}
          {menuInRow && (
            <BoardMenu style="labeled" label={menuLabel}>
              {menu}
            </BoardMenu>
          )}
        </div>
      )}
      {steps && (
        <div className="bb-nav">
          {menu && (
            <BoardMenu style="nav" label={menuLabel}>
              {menu}
            </BoardMenu>
          )}
          <div className="bb-arrows">
            {steps.first && (
              <button type="button" className="bb-step" onClick={steps.first} disabled={!steps.canBack} title={steps.firstTitle ?? 'Start'} aria-label="Start">
                {STEP_ICONS.first}
              </button>
            )}
            <HoldButton className="bb-step" onStep={steps.back} disabled={!steps.canBack} title="Back (←; hold to keep going)" label="Back">
              {STEP_ICONS.back}
            </HoldButton>
            <HoldButton className="bb-step" onStep={steps.forward} disabled={!steps.canForward} title="Forward (→; hold to keep going)" label="Forward">
              {STEP_ICONS.forward}
            </HoldButton>
            {steps.last && (
              <button type="button" className="bb-step" onClick={steps.last} disabled={!steps.canForward} title={steps.lastTitle ?? 'End'} aria-label="End">
                {STEP_ICONS.last}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Under a phone's board that has no move strip (an endgame drill, where you play on against the defense): the moves
 * so far in the strip's place, newest at the end; in the compact layout the small buttons at its end, as beside a
 * strip (back and forward too while watching one played), the main one nearest your thumb. They're plain: the
 * green one is the same button in full, at the foot of the sheet under them (ExerciseFrame's SheetMain).
 */
export function BoardRow({
  layout,
  line,
  steps,
  actions = [],
  menu,
  menuLabel = 'More',
}: {
  layout: BoardLayout;
  line: ReactNode;
  steps?: BoardSteps;
  actions?: (BoardAction | false | undefined | null)[];
  menu?: ReactNode;
  menuLabel?: string;
}) {
  const right = useSettings().thumbRight;
  const list = actions.filter((a): a is BoardAction => !!a);
  return (
    <div className={`pp-strip bb-row ${right ? 'right' : 'left'}`}>
      {/* (Reversed, so it opens scrolled to its end: the latest moves.) */}
      <div className="bb-line">
        <span>{line}</span>
      </div>
      {layout === 'compact' && (
        <>
          {steps && (
            <div className="ps-strip-buttons bb-row-steps">
              <HoldButton className="strip-btn" onStep={steps.back} disabled={!steps.canBack} title="Back (←; hold to keep going)" label="Back">
                {STEP_ICONS.back}
              </HoldButton>
              <HoldButton className="strip-btn" onStep={steps.forward} disabled={!steps.canForward} title="Forward (→; hold to keep going)" label="Forward">
                {STEP_ICONS.forward}
              </HoldButton>
            </div>
          )}
          <div className="ps-strip-buttons ps-extras">
            <SlimButtons actions={list.filter((a) => a.side)} />
            {menu && (
              <BoardMenu style="slim" label={menuLabel}>
                {menu}
              </BoardMenu>
            )}
          </div>
          <div className="ps-strip-buttons ps-main">
            <SlimButtons actions={list.filter((a) => !a.side).map((a) => ({ ...a, primary: false }))} />
          </div>
        </>
      )}
    </div>
  );
}

/** A small drawing of a phone screen in that layout (the board, the strip, the buttons), for choosing one. */
export function LayoutPreview({ layout }: { layout: BoardLayout }) {
  // 60×104: the screen, the board at the top (4×4 squares), the strip under it, the rest below.
  const squares = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) squares.push(<rect key={`${r}${c}`} className={(r + c) % 2 ? 'blp-dark' : 'blp-light'} x={6 + c * 12} y={8 + r * 12} width={12} height={12} />);
  return (
    <svg className="bl-preview" viewBox="0 0 60 104" width="60" height="104" aria-hidden="true">
      <rect className="blp-frame" x={1} y={1} width={58} height={102} rx={8} />
      {squares}
      {layout === 'compact' ? (
        <>
          <rect className="blp-strip" x={6} y={60} width={28} height={8} rx={2} />
          <rect className="blp-btn" x={36} y={60} width={8} height={8} rx={2} />
          <rect className="blp-main" x={46} y={60} width={8} height={8} rx={2} />
          <rect className="blp-text" x={6} y={74} width={48} height={3} rx={1.5} />
          <rect className="blp-text" x={6} y={81} width={40} height={3} rx={1.5} />
          <rect className="blp-text" x={6} y={88} width={44} height={3} rx={1.5} />
          <rect className="blp-text" x={6} y={95} width={30} height={3} rx={1.5} />
        </>
      ) : layout === 'bar' ? (
        <>
          <rect className="blp-strip" x={6} y={60} width={48} height={8} rx={2} />
          <rect className="blp-text" x={6} y={73} width={44} height={3} rx={1.5} />
          <rect className="blp-main" x={6} y={81} width={22} height={7} rx={2} />
          <rect className="blp-btn" x={30} y={81} width={14} height={7} rx={2} />
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={i} className={i ? 'blp-arrow' : 'blp-btn'} x={6 + i * 9.8} y={91} width={8.2} height={8} rx={2} />
          ))}
        </>
      ) : (
        <>
          <rect className="blp-strip" x={6} y={60} width={48} height={8} rx={2} />
          <rect className="blp-text" x={6} y={73} width={44} height={3} rx={1.5} />
          <rect className="blp-text" x={6} y={79} width={34} height={3} rx={1.5} />
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <circle className={i === 2 ? 'blp-main' : i > 2 ? 'blp-arrow' : 'blp-btn'} cx={10 + i * 10} cy={90} r={3} />
              <rect className="blp-text" x={7 + i * 10} y={96} width={6} height={2} rx={1} />
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

/** Choose the layout: three cards, each with a drawing of it, its name and a line on what it's like. */
export function BoardLayoutChoice({ className = '', pick = true }: { className?: string; pick?: boolean }) {
  // (Not useBoardLayout: a choice isn't a board, and shouldn't ask for itself.)
  const current = layoutOf(useSettings().boardLayout);
  return (
    <div className={`bl-choice ${className}`} role="radiogroup" aria-label="The buttons around the board">
      {BOARD_LAYOUTS.map((l) => (
        <button
          key={l.id}
          type="button"
          role="radio"
          aria-checked={current === l.id}
          className={`bl-option ${current === l.id ? 'active' : ''}`}
          onClick={() => void updateSettings({ boardLayout: l.id, ...(pick ? { boardLayoutPicked: true } : {}) })}
        >
          <LayoutPreview layout={l.id} />
          <span className="bl-text">
            <span className="bl-name">
              {l.name}
              {current === l.id && <span className="bl-check"> ✓</span>}
            </span>
            <span className="bl-line">{l.line}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
