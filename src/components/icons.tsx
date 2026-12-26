/** Small line icons for the phone tab bar (24×24, drawn with the current text color). */
import { useState, type ReactNode } from 'react';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const NAV_ICONS: Record<string, ReactNode> = {
  '': (
    <Icon>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
    </Icon>
  ),
  repertoire: (
    <Icon>
      <path d="M2.5 4.5h6a3.5 3.5 0 0 1 3.5 3.5v12a2.5 2.5 0 0 0-2.5-2.5h-7z" />
      <path d="M21.5 4.5h-6A3.5 3.5 0 0 0 12 8v12a2.5 2.5 0 0 1 2.5-2.5h7z" />
    </Icon>
  ),
  train: (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </Icon>
  ),
  map: (
    <Icon>
      <path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2z" />
      <path d="M9 4.5v13M15 6.5v13" />
    </Icon>
  ),
  plan: (
    <Icon>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
      <path d="M8 14h3M8 17h6" />
    </Icon>
  ),
  puzzles: (
    <Icon>
      <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z" />
    </Icon>
  ),
  games: (
    <Icon>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
      <path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17" />
    </Icon>
  ),
  settings: (
    <Icon>
      <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
      <circle cx="15" cy="6" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="17" cy="18" r="2" />
    </Icon>
  ),
};

/** The icons of a phone's bottom bar (BarButton): an icon over its word, as in Chess.com's apps. */
export const BAR_ICONS: Record<'flip' | 'add' | 'skip' | 'pass' | 'hint' | 'end' | 'edit' | 'next' | 'back' | 'copy' | 'chessable', ReactNode> = {
  flip: (
    <Icon>
      <path d="M7 20V5M3.5 8.5 7 5l3.5 3.5" />
      <path d="M17 4v15m3.5-3.5L17 19l-3.5-3.5" />
    </Icon>
  ),
  add: (
    <Icon>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  ),
  skip: (
    <Icon>
      <path d="M5 6l8 6-8 6z" />
      <path d="M18 6v12" />
    </Icon>
  ),
  // (Over a move, without playing it.)
  pass: (
    <Icon>
      <path d="M4 14a8.2 8.2 0 0 1 15-3.2" />
      <path d="M19.6 5.4v5.6H14" />
      <circle cx="12" cy="17.5" r="1.6" fill="currentColor" />
    </Icon>
  ),
  hint: (
    <Icon>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z" />
    </Icon>
  ),
  end: (
    <Icon>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  ),
  edit: (
    <Icon>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </Icon>
  ),
  next: (
    <Icon>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </Icon>
  ),
  back: (
    <Icon>
      <path d="M20 12H5M11 6l-6 6 6 6" />
    </Icon>
  ),
  copy: (
    <Icon>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </Icon>
  ),
  chessable: (
    <Icon>
      <path d="M13.5 4.5h6v6M19.5 4.5l-8 8" />
      <path d="M17.5 14v4.5a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2H10" />
    </Icon>
  ),
};

/** The board's other buttons (components/BoardButtons): small, with a name beside or under them in the bar layouts. */
export const ACTION_ICONS: Record<'check' | 'takeBack' | 'solution' | 'restart' | 'more' | 'play' | 'pause' | 'analysis', ReactNode> = {
  check: (
    <Icon>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  ),
  takeBack: (
    <Icon>
      <path d="M9 14 4.5 9.5 9 5" />
      <path d="M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3" />
    </Icon>
  ),
  solution: (
    <Icon>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </Icon>
  ),
  restart: (
    <Icon>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5v4h4" />
    </Icon>
  ),
  more: (
    <Icon>
      <circle cx="5.5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.2" fill="currentColor" />
    </Icon>
  ),
  play: (
    <Icon>
      <path d="M7.5 5.5v13l11-6.5z" />
    </Icon>
  ),
  pause: (
    <Icon>
      <path d="M8.5 5.5v13M15.5 5.5v13" />
    </Icon>
  ),
  analysis: (
    <Icon>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </Icon>
  ),
};

/** The move buttons under a board on a computer (chevrons, as Chess.com's), and Fit for the board's pane. */
export const STEP_ICONS: Record<'first' | 'back' | 'forward' | 'last' | 'fit', ReactNode> = {
  first: (
    <Icon>
      <path d="M6.5 6v12M17 6l-6 6 6 6" />
    </Icon>
  ),
  back: (
    <Icon>
      <path d="M14.5 6l-6 6 6 6" />
    </Icon>
  ),
  forward: (
    <Icon>
      <path d="M9.5 6l6 6-6 6" />
    </Icon>
  ),
  last: (
    <Icon>
      <path d="M17.5 6v12M7 6l6 6-6 6" />
    </Icon>
  ),
  fit: (
    <Icon>
      <path d="M4 5v14M20 5v14M7.5 12h9M10 9.5 7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5" />
    </Icon>
  ),
};

/**
 * Chessable's rook (its logo), from Chess.com's brand resources: loaded from Chess.com's own server as the
 * page shows it, never copied into this app. Only on the buttons that open Chessable.
 */
export const CHESSABLE_ROOK = 'https://images.chesscomfiles.com/uploads/v1/images_users/tiny_mce/PedroPinhata/phpXfC7NR.png';

/** Chessable's mark: its white rook on its blue, as its app icon shows it (an arrow out, offline). */
/**
 * Lichess's logo, white (for the app's dark buttons), loaded from Lichess's own server like Chessable's rook, never
 * copied in: on the Analyze on Lichess buttons. Offline, a knight in its place.
 */
export const LICHESS_LOGO = 'https://lichess1.org/assets/logo/lichess-white.svg';
/** Tabiya's mark, "Dog-ear": a 2x2 board (a1 dark) whose far corner is folded in, green under the fold.
 *  Drawn on whole pixels at 20 px; the favicon and app icons in public/ are the same drawing. */
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="10" height="10" fill="#f0d9b5" />
      <rect x="10" y="0" width="10" height="10" fill="#b58863" />
      <rect x="0" y="10" width="10" height="10" fill="#b58863" />
      <path d="M10 10H20L10 20Z" fill="var(--accent)" />
    </svg>
  );
}

export function LichessMark({ size = 20 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="lichess-mark" style={{ width: size, height: size }} aria-hidden="true">
      {failed ? <span className="lichess-mark-alt">♞</span> : <img src={LICHESS_LOGO} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
    </span>
  );
}

export function ChessableMark({ size = 24 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="chessable-mark" style={{ width: size, height: size }} aria-hidden="true">
      {failed ? (
        <svg viewBox="0 0 24 24" width="70%" height="70%" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13.5 4.5h6v6M19.5 4.5l-8 8" />
          <path d="M17.5 14v4.5a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2H10" />
        </svg>
      ) : (
        <img src={CHESSABLE_ROOK} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      )}
    </span>
  );
}

/** Next gap: the next position you have no answer for (a target). */
export const GAP_ICON = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3.2" />
  </svg>
);
