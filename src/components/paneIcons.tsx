/**
 * Line icons for the builder's panes and the explorer's sources (16×16 by default, drawn in the
 * current color), in the style of the Openings overview's views. Each pane has a color of its own
 * (styles.css, `.k-<kind>` sets --kc): Moves green, Explorer pink, Coverage blue (as on the
 * Openings overview), Stockfish amber, Overview violet; the rest stay gray.
 */
import type { ReactNode } from 'react';

function Svg({ children, w = 2 }: { children: ReactNode; w?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const PANE_ICONS: Record<string, ReactNode> = {
  // A scoresheet: numbered rows.
  moves: (
    <Svg>
      <path d="M4 6h2M4 12h2M4 18h2M9.5 6H20M9.5 12H20M9.5 18H16" />
    </Svg>
  ),
  // A checked list: the game's review (the quick review, your notes, the computer's).
  review: (
    <Svg>
      <path d="m4 7 2 2 3.5-3.5M4 15.5l2 2 3.5-3.5" />
      <path d="M13 7.5h7M13 16h7" />
    </Svg>
  ),
  // A compass: where the games go from here.
  explorer: (
    <Svg>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.5 8.5-2 5-5 2 2-5z" />
    </Svg>
  ),
  // A target, as on the Repertoire tab.
  coverage: (
    <Svg w={2.2}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.8" />
      <circle cx="12" cy="12" r="0.9" fill="currentColor" />
    </Svg>
  ),
  // A pulse: the engine thinking.
  stockfish: (
    <Svg>
      <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />
    </Svg>
  ),
  // Players: what people play.
  maia: (
    <Svg w={1.9}>
      <circle cx="9" cy="8.5" r="3.4" />
      <path d="M2.8 19.5c.6-3.6 3-5.4 6.2-5.4s5.6 1.8 6.2 5.4" />
      <path d="M15.6 5.4a3.4 3.4 0 0 1 0 6.2M17.6 14.6c2 .7 3.2 2.3 3.6 4.9" />
    </Svg>
  ),
  board: (
    <Svg w={1.8}>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
      <path d="M4 12h16M12 4v16" />
      <path d="M4 8h4M8 4v4M12 16h4M16 12v8M8 12v4M4 16h4M16 4v4M12 8h4M20 8h-4" opacity=".55" />
    </Svg>
  ),
  chapters: (
    <Svg w={1.9}>
      <path d="M3 5.5h6a3 3 0 0 1 3 3V20a2.5 2.5 0 0 0-2.5-2.5H3z" />
      <path d="M21 5.5h-6a3 3 0 0 0-3 3V20a2.5 2.5 0 0 1 2.5-2.5H21z" />
    </Svg>
  ),
  // A dashboard: the Openings overview, everything about the chapter or color at a glance.
  overview: (
    <Svg w={1.9}>
      <rect x="3.5" y="3.5" width="7" height="9" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="5" rx="1.5" />
      <rect x="13.5" y="11.5" width="7" height="9" rx="1.5" />
      <rect x="3.5" y="15.5" width="7" height="5" rx="1.5" />
    </Svg>
  ),
  // Two boards, one behind the other.
  similar: (
    <Svg w={1.9}>
      <rect x="8" y="3.5" width="12.5" height="12.5" rx="1.5" />
      <path d="M16 20.5H5a1.5 1.5 0 0 1-1.5-1.5V8M11 7v3h3V7M14 10v3h3v-3" />
    </Svg>
  ),
  // A play button.
  videos: (
    <Svg w={1.9}>
      <rect x="3" y="5.5" width="18" height="13" rx="3" />
      <path d="m10 9.5 5 2.5-5 2.5z" fill="currentColor" />
    </Svg>
  ),
  tablebase: (
    <Svg w={1.9}>
      <ellipse cx="12" cy="6" rx="7.5" ry="2.8" />
      <path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
    </Svg>
  ),
};

export const SOURCE_ICONS: Record<'lichess' | 'masters' | 'otb' | 'mine' | 'players', ReactNode> = {
  // Online games: a globe.
  lichess: (
    <Svg w={1.9}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5z" />
    </Svg>
  ),
  // The masters: a crown.
  masters: (
    <Svg w={1.9}>
      <path d="M4 17.5 3 7.5l5 4 4-6 4 6 5-4-1 10z" />
      <path d="M4.5 20.5h15" />
    </Svg>
  ),
  // Over-the-board games: a chess clock.
  otb: (
    <Svg w={1.9}>
      <rect x="3" y="8.5" width="18" height="11" rx="2.5" />
      <circle cx="8.5" cy="14" r="2.6" />
      <circle cx="15.5" cy="14" r="2.6" />
      <path d="M7 8.5V6.5h3v2M14 8.5V6.5h3v2" />
    </Svg>
  ),
  // Your games: you.
  mine: (
    <Svg w={1.9}>
      <circle cx="12" cy="8" r="3.8" />
      <path d="M4.5 20.5c.8-4 3.7-6 7.5-6s6.7 2 7.5 6" />
    </Svg>
  ),
  // Scouting a player: binoculars.
  players: (
    <Svg w={1.9}>
      <circle cx="6.8" cy="15.5" r="3.6" />
      <circle cx="17.2" cy="15.5" r="3.6" />
      <path d="M10.4 15.5h3.2M5 12l2-7h2.5l.5 7M19 12l-2-7h-2.5l-.5 7" />
    </Svg>
  ),
};

/** The explorer's two views: the moves (rows with bars), the games (stacked cards). */
export const VIEW_ICONS: Record<'moves' | 'games', ReactNode> = {
  moves: (
    <Svg>
      <path d="M4 6.5h4M4 12h4M4 17.5h4" />
      <path d="M11 6.5h9M11 12h6M11 17.5h3" strokeWidth="3" />
    </Svg>
  ),
  games: (
    <Svg w={1.9}>
      <rect x="4" y="4" width="16" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="16" height="6.5" rx="1.5" />
    </Svg>
  ),
};
