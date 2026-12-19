import { liveQuery } from 'dexie';
import { Fragment, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { getSettings, updateSettings } from '../db/settings';

export type IconRole = 'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn';

/**
 * The board's own pieces (chessground's cburnett set, by Colin M.L. Burnett, GPLv2+) as one-color
 * figurines, like Chess.com's: drawn in the text color, with their inner lines cut out in the color behind
 * them (`--icon-cut` on a container; the page's background by default). `filled`: the solid piece (White's
 * on this dark theme); otherwise its outline (Black's).
 */
export function PieceIcon({ role, filled, className = '' }: { role: IconRole; filled: boolean; className?: string }) {
  return (
    <svg className={`pc-icon ${className}`} viewBox="0 0 45 45" aria-hidden="true">
      {filled ? SOLID[role] : OUTLINE[role]}
    </svg>
  );
}

// The color the inner lines are cut out in (a style: var() doesn't work in an SVG attribute).
const CUT: CSSProperties = { fill: 'var(--icon-cut, var(--bg))' };
const CUT_LINE: CSSProperties = { stroke: 'var(--icon-cut, var(--bg))' };
const CUT_BOTH: CSSProperties = { fill: 'var(--icon-cut, var(--bg))', stroke: 'var(--icon-cut, var(--bg))' };
const INK = 'currentColor';
const G = { fill: 'none', fillRule: 'evenodd', stroke: INK, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const PAWN = 'M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z';
const BISHOP_BODY = [
  'M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z',
  'M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z',
  'M25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z',
];
const BISHOP_LINES = 'M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5';
const KNIGHT_BODY = ['M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21', 'M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3'];
const KNIGHT_EYE = 'M9.5 25.5a.5.5 0 1 1-1 0 .5.5 0 1 1 1 0zm5.433-9.75a.5 1.5 30 1 1-.866-.5.5 1.5 30 1 1 .866.5z';
const QUEEN_BASE = 'M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z';
const KING_HEART = 'M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5';
const KING_BODY = 'M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z';
const KING_BANDS = 'M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0';

// The white pieces: filled with the cut color, drawn in ink.
const OUTLINE: Record<IconRole, ReactNode> = {
  pawn: <path d={PAWN} style={CUT} stroke={INK} strokeWidth={1.5} strokeLinecap="round" />,
  bishop: (
    <g {...G}>
      <g style={CUT} strokeLinecap="butt">
        {BISHOP_BODY.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <path d={BISHOP_LINES} strokeLinejoin="miter" />
    </g>
  ),
  knight: (
    <g {...G}>
      {KNIGHT_BODY.map((d) => (
        <path key={d} d={d} style={CUT} />
      ))}
      <path d={KNIGHT_EYE} fill={INK} />
    </g>
  ),
  rook: (
    <g {...G} style={CUT}>
      <path d="M9 39h27v-3H9v3zm3-3v-4h21v4H12zm-1-22V9h4v2h5V9h5v2h5V9h4v5" strokeLinecap="butt" />
      <path d="M34 14l-3 3H14l-3-3" />
      <path d="M31 17v12.5H14V17" strokeLinecap="butt" strokeLinejoin="miter" />
      <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
      <path d="M11 14h23" fill="none" style={{ fill: 'none' }} strokeLinejoin="miter" />
    </g>
  ),
  queen: (
    <g {...G} style={CUT}>
      <path d="M8 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0zm16.5-4.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM41 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM16 8.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM33 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0z" />
      <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z" strokeLinecap="butt" />
      <path d={QUEEN_BASE} strokeLinecap="butt" />
      <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" style={{ fill: 'none' }} />
    </g>
  ),
  king: (
    <g {...G}>
      <path d="M22.5 11.63V6M20 8h5" strokeLinejoin="miter" />
      <path d={KING_HEART} style={CUT} strokeLinecap="butt" strokeLinejoin="miter" />
      <path d={KING_BODY} style={CUT} />
      <path d={KING_BANDS} />
    </g>
  ),
};

// The black pieces: solid ink, their inner lines in the cut color.
const SOLID: Record<IconRole, ReactNode> = {
  pawn: <path d={PAWN} fill={INK} stroke={INK} strokeWidth={1.5} strokeLinecap="round" />,
  bishop: (
    <g {...G}>
      <g fill={INK} strokeLinecap="butt">
        {BISHOP_BODY.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <path d={BISHOP_LINES} style={CUT_LINE} strokeLinejoin="miter" />
    </g>
  ),
  knight: (
    <g {...G}>
      {KNIGHT_BODY.map((d) => (
        <path key={d} d={d} fill={INK} />
      ))}
      <path d={KNIGHT_EYE} style={CUT_BOTH} />
      <path
        d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39l-.05.5h2.25l.05-.5c.5-10.06-.88-16.85-3.25-21.34-2.37-4.49-5.79-6.64-9.19-7.16l-.51-.1z"
        style={{ ...CUT, stroke: 'none' }}
      />
    </g>
  ),
  rook: (
    <g {...G} fill={INK}>
      <path d="M9 39h27v-3H9v3zm3.5-7l1.5-2.5h17l1.5 2.5h-20zm-.5 4v-4h21v4H12z" strokeLinecap="butt" />
      <path d="M14 29.5v-13h17v13H14z" strokeLinecap="butt" strokeLinejoin="miter" />
      <path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z" strokeLinecap="butt" />
      <path d="M12 35.5h21m-20-4h19m-18-2h17m-17-13h17M11 14h23" fill="none" style={CUT_LINE} strokeWidth={1} strokeLinejoin="miter" />
    </g>
  ),
  queen: (
    <g {...G} fill={INK}>
      <g stroke="none">
        {[
          [6, 12],
          [14, 9],
          [22.5, 8],
          [31, 9],
          [39, 12],
        ].map(([cx, cy]) => (
          <circle key={cx} cx={cx} cy={cy} r={2.75} />
        ))}
      </g>
      <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" strokeLinecap="butt" />
      <path d={QUEEN_BASE} strokeLinecap="butt" />
      <path d="M11 38.5a35 35 1 0 0 23 0" fill="none" strokeLinecap="butt" />
      <path d="M11 29a35 35 1 0 1 23 0m-21.5 2.5h20m-21 3a35 35 1 0 0 22 0m-23 3a35 35 1 0 0 24 0" fill="none" style={CUT_LINE} />
    </g>
  ),
  king: (
    <g {...G}>
      <path d="M22.5 11.63V6" strokeLinejoin="miter" />
      <path d={KING_HEART} fill={INK} strokeLinecap="butt" strokeLinejoin="miter" />
      <path d={KING_BODY} fill={INK} />
      <path d="M20 8h5" strokeLinejoin="miter" />
      <path d="M32 29.5s8.5-4 6.03-9.65C34.15 14 25 18 22.5 24.5l.01 2.1-.01-2.1C20 18 9.906 14 6.997 19.85c-2.497 5.65 4.853 9 4.853 9" style={CUT_LINE} />
      <path d={KING_BANDS} style={CUT_LINE} />
    </g>
  ),
};

const LETTER: Record<string, IconRole> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

/**
 * A move in SAN with its piece letter as a figurine (and a promotion's piece too): `white` for White's
 * moves (the solid piece) or Black's (the outline). Plain text when figurines are off.
 */
export function San({ san, white }: { san: string; white: boolean }) {
  const icons = useMoveIcons();
  if (!icons) return <>{san}</>;
  // (One piece, so a move cell that spreads its parts apart, e.g. the eval at its end, keeps icon and text together.)
  return <span className="san-fig">{figurine(san, white)}</span>;
}

/** `san` with its piece letters as icons (always, whatever the setting). */
export function figurine(san: string, white: boolean): ReactNode {
  const parts: ReactNode[] = [];
  let rest = san;
  const lead = LETTER[rest[0]];
  if (lead) {
    parts.push(<PieceIcon key="p" role={lead} filled={white} />);
    rest = rest.slice(1);
  }
  const promo = rest.match(/=([QRBN])/);
  if (promo && promo.index !== undefined) {
    parts.push(<Fragment key="a">{rest.slice(0, promo.index + 1)}</Fragment>);
    parts.push(<PieceIcon key="q" role={LETTER[promo[1]]} filled={white} />);
    rest = rest.slice(promo.index + 2);
  }
  if (rest) parts.push(<Fragment key="r">{rest}</Fragment>);
  return parts;
}

// The figurine setting, read once for every move on the page (not a database query per move).
let iconsOn = false;
const listeners = new Set<() => void>();
let subscription: { unsubscribe(): void } | undefined;
function subscribe(listener: () => void) {
  listeners.add(listener);
  subscription ??= liveQuery(getSettings).subscribe({
    next: (s) => {
      const on = !!s.moveIcons;
      if (on === iconsOn) return;
      iconsOn = on;
      for (const l of listeners) l();
    },
    error: () => undefined,
  });
  return () => {
    listeners.delete(listener);
  };
}

/** Whether moves show their pieces as figurines (Settings: Moves with piece icons). */
export function useMoveIcons(): boolean {
  return useSyncExternalStore(subscribe, () => iconsOn);
}

/** Settings (and the builder's ⋯ View): moves written with letters, or with piece icons. */
export function MoveIconsChoice({ className = '' }: { className?: string }) {
  const on = useMoveIcons();
  return (
    <div className={`row thumb-choice ${className}`}>
      <span>Moves as</span>
      <span className="segmented" role="group" aria-label="How moves are written">
        <button type="button" className={`small ${on ? '' : 'active'}`} aria-pressed={!on} onClick={() => updateSettings({ moveIcons: false })}>
          Nf3
        </button>
        <button type="button" className={`small ${on ? 'active' : ''}`} aria-pressed={on} onClick={() => updateSettings({ moveIcons: true })} aria-label="Piece icons">
          {figurine('Nf3', true)}
        </button>
      </span>
    </div>
  );
}
