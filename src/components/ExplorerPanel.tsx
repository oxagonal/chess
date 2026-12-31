import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_SETTINGS, EXPLORER_COLUMNS_VERSION, updateSettings, useSettings, type ExplorerColumn } from '../db/settings';
import { ConnectLichessButton } from './LichessConnect';
import { explorerWaitLeft, fetchExplorer, knownExplorer, onExplorerStatus, paramsLabel, prefetchExplorer, type ExplorerParams } from '../services/explorer';
import { getOtbManifest, otbMoves } from '../services/otbExplorer';
import { statsOf } from '../lib/otbExplorer';
import { OtbFilterBar } from './OtbFilterBar';
import { lichessParams, MASTERS } from '../services/coverage';
import { useYourIndex } from '../db/yourIndex';
import { moveGames, type MoveStat, type PositionStats, type TopGame } from '../lib/types';
import { opposite, playUci, posFromFen, turnOfKey, type Color } from '../lib/chess';
import { EQUAL_MARGIN, QUIET_MOVES } from '../lib/sharp';
import { holdingAfter } from '../services/sharpness';
import { PlayersBar, filterBySource, scoutFilter, useHeldGames, usePlayerGames, useScoutIndex, useScoutPlayerId, type ScoutSource } from './PlayersScout';
import { MISS, lookupPlayerPosition, lookupPlayerPositionNow, prefetchPlayerPosition } from '../services/playerIndex';
import { accountsOf, siteName } from '../lib/players';
import { useRecentGames } from '../hooks';
import { GameRangeSelect } from './GameRangeSelect';
import { rangeLabel } from '../lib/gameRange';
import { TableWrap, WdlBar, agoLabel, agoShort, fmtDate, shortCount } from './ui';
import { oneIn, oneInShort } from '../lib/coverage';
import { cloudMoveEvals, engineLinesFor, evalScore, formatEval, onEngineLines, type EngineLine, type MoveEval } from '../services/engine';
import { href } from '../router';
import { LocalGames, SampleGames } from './ExplorerGames';
import { SOURCE_ICONS, VIEW_ICONS } from './paneIcons';
import type { RepGraph } from '../lib/graph';
import type { Repertoire, RepMove } from '../lib/types';
import { keepFor, liveChapters, liveMoves, movesOfChapters } from '../db/live';
import { useStepPause } from './useStepPause';
import { useWeights } from './Weigh';
import { friendlyError } from '../lib/friendlyError';

type Tab = 'lichess' | 'masters' | 'otb' | 'mine' | 'players';

/** A move saved in your repertoire at this position. */
export interface SavedMove {
  id: string;
  san: string;
  mine: boolean;
  /** Standard UCI, used for engine evals of saved moves the database doesn't list. */
  uci?: string;
  /** Extra badges shown in the row (review status…). */
  extras?: ReactNode;
  /** How much of what follows the move is prepared (builder) — its own column, shown if chosen in ⚙. */
  prepared?: ReactNode;
  /** You play it on purpose though the engine prefers another move (its evaluation isn't marked down). */
  onPurpose?: boolean;
}

const TOP_ROWS = 12;
/** The Stockfish column evaluates the most played moves (and every saved one). */
const MAX_EVAL_MOVES = 10;
/** Moves within this many centipawns of the best all count as best. */
const TIE_CP = 10;
/** The most played replies checked for sharpness (Lichess cloud analysis of the position after each). */
const SHARP_ROWS = 6;

/** The explorer table's optional columns, in table order. */
const COLUMNS: { id: ExplorerColumn; label: string; hint: string; where?: string }[] = [
  { id: 'games', label: 'Games', hint: 'How many games played the move' },
  { id: 'share', label: '%', hint: 'Share of the games in this position that played the move' },
  { id: 'reach', label: '1 in N', hint: "How often you reach the position after the opponent's move", where: "opponent's moves" },
  { id: 'eval', label: 'Stockfish', hint: "Evaluation after the move: Lichess's cloud analysis, and the Stockfish box's lines" },
  { id: 'result', label: 'Result', hint: 'White wins · draws · Black wins' },
  { id: 'learn', label: 'To know', hint: 'Your moves under a move you have, to your coverage goal', where: 'builder' },
  { id: 'last', label: 'Last played', hint: 'When the move was last played', where: 'My games, Players' },
  {
    id: 'prepared',
    label: 'Prepared',
    hint: 'Prepared from the position after your saved move: the share of games reaching it that stay in your prep',
    where: 'builder',
  },
];

/**
 * Evaluations after each move (White's point of view): Lichess's cloud analysis, plus the lines the
 * Stockfish box is working on in this position (the deeper of the two wins).
 */
function useMoveEvals(key: string, ucis: string[], enabled: boolean): Map<string, MoveEval> {
  const [cloud, setCloud] = useState<Map<string, MoveEval>>(new Map());
  const [engine, setEngine] = useState<EngineLine[] | undefined>();
  const sig = ucis.join(',');
  const pause = useStepPause(250);
  useEffect(() => {
    setCloud(new Map());
    if (!enabled || !ucis.length) return;
    let stop: (() => void) | undefined;
    const t = setTimeout(() => (stop = cloudMoveEvals(key, ucis, setCloud)), pause());
    return () => {
      clearTimeout(t);
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sig, enabled]);
  useEffect(() => {
    setEngine(enabled ? engineLinesFor(key) : undefined);
    if (!enabled) return;
    return onEngineLines((k, lines) => k === key && setEngine(lines));
  }, [key, enabled]);
  return useMemo(() => {
    const out = new Map(cloud);
    for (const l of engine ?? []) {
      const u = l.moves[0];
      const c = u ? out.get(u) : undefined;
      if (u && (!c || l.eval.depth >= c.depth)) out.set(u, l.eval);
    }
    return out;
  }, [cloud, engine]);
}

/**
 * ⚙: which columns the table shows. Saved with your settings, so it follows you to other devices. The
 * menu floats over the page (the tabs row it sits in scrolls sideways and would clip it), below the
 * button or above it when there's no room — clear of the phone's tab bar — and follows the button
 * when the page or a pane scrolls.
 */
function ColumnsMenu({ value, view, top, marked }: { value: ExplorerColumn[]; view?: ReactNode; top?: ReactNode; marked?: boolean }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => button.current?.contains(t as Node) || pop.current?.contains(t as Node);
    const outside = (e: Event) => !inside(e.target) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    document.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
      document.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);
  /** Under the button (right edges lined up), or above it if it would run past the bottom. */
  const place = () => {
    const b = button.current?.getBoundingClientRect();
    const p = pop.current;
    if (!b || !p) return;
    const nav = document.querySelector('.topbar .nav');
    // (Not when it's hidden: the builder on a phone is full screen.)
    const bottom = nav && nav.getClientRects().length && getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect().top : window.innerHeight;
    const { offsetWidth: w, offsetHeight: h } = p;
    const below = b.bottom + 6;
    const top = below + h <= bottom - 8 ? below : Math.max(8, b.top - 6 - h);
    setAt({ top, left: Math.max(8, Math.min(b.right - w, window.innerWidth - w - 8)) });
  };
  useLayoutEffect(() => {
    if (open) place();
    else setAt(null);
  }, [open]);
  // Ticks change at once; the saved setting catches up a moment later.
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const on = new Set(local);
  const toggle = (id: ExplorerColumn) => {
    const next = new Set(on);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const cols = COLUMNS.map((c) => c.id).filter((c) => next.has(c));
    setLocal(cols);
    void updateSettings({ explorerColumns: cols, explorerColumnsVersion: EXPLORER_COLUMNS_VERSION });
  };
  return (
    <>
      <button
        ref={button}
        className={`small ghost explorer-cols ${open ? 'is-open' : ''} ${marked ? 'marked' : ''}`}
        title={view ? 'Explorer settings: the moves or the games, columns and which games' : 'Explorer settings: columns and which games'}
        aria-label="Explorer settings"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ⚙
      </button>
      {open &&
        createPortal(
          <div ref={pop} className="menu-pop columns-pop" role="dialog" aria-label="Explorer settings" style={at ? { top: at.top, left: at.left } : { visibility: 'hidden' }}>
            {view && <div className="columns-top columns-view">{view}</div>}
            {top && <div className="columns-top">{top}</div>}
            <div className="menu-note muted small">Columns</div>
            {COLUMNS.map((c) => (
              <label key={c.id} className="check" title={c.hint}>
                <input type="checkbox" checked={on.has(c.id)} onChange={() => toggle(c.id)} />
                <span>{c.label}</span>
                {c.where && <span className="muted small">{c.where}</span>}
              </label>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** A magnifying glass (the emoji is too loud at this size). */
function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" style={{ display: 'block' }}>
      <circle cx="6.5" cy="6.5" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M10.2 10.2 14.5 14.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

interface Props {
  fenKey: string;
  /** Repertoire color — "My games" shows games where you had this color. */
  color: Color;
  /** Moves saved in the repertoire at this position; merged into the table. */
  saved?: SavedMove[];
  /** Shown above the table (e.g. "end of line"). */
  notes?: ReactNode;
  title?: string;
  onPlay: (san: string) => void;
  onAdd?: (san: string) => void;
  onDelete?: (id: string, san: string) => void;
  onOpening?: (name: string | undefined) => void;
  /** Share of your games that reach this position — enables the per-move Reach column on the opponent's turn. */
  reachHere?: number;
  /** The move that led here (for "your usual answer" to it). */
  lastSan?: string;
  /** Moves made to reach the board's position (move numbers in the games under the moves). */
  ply?: number;
  /** Remembers the tab under this name (per device): each explorer pane keeps its own. */
  remember?: string;
  /** Table or List as a line in ⚙ rather than a switch beside the sources (a game's review: its tabs get the room). */
  viewInMenu?: boolean;
  /**
   * Your lines (all of the color's chapters), your coverage goal and what you've learned: To know
   * counts your moves under the moves you have.
   */
  weigh?: { graph: RepGraph; threshold: number; isLearned?: (m: RepMove) => boolean };
}

const TABS: Tab[] = ['lichess', 'masters', 'otb', 'mine', 'players'];
/** The sources, as the strip at the top shows them (the short names on a narrow pane). */
const SOURCES: { id: Tab; label: string; short: string; title?: string }[] = [
  { id: 'lichess', label: 'Lichess', short: 'Lichess' },
  { id: 'masters', label: 'Masters', short: 'Masters', title: 'Over-the-board games between masters (Lichess’s masters database)' },
  { id: 'otb', label: 'OTB', short: 'OTB', title: 'Over-the-board games of every level (Lumbra’s Gigabase), by rating, years and time control' },
  { id: 'mine', label: 'My games', short: 'Mine', title: 'Your own games with this color' },
  { id: 'players', label: 'Players', short: 'Players', title: 'A player you’re preparing for' },
];
const tabKey = (name: string) => `chess-prep:explorerTab:${name}`;
/** Each pane's view: Table (the moves played here) or List (the games). */
type View = 'moves' | 'games';
const viewKey = (name: string) => `chess-prep:explorerView:${name}`;

/** The view this pane was left on. */
function useRememberedView(name: string | undefined): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      return name && localStorage.getItem(viewKey(name)) === 'games' ? 'games' : 'moves';
    } catch {
      return 'moves';
    }
  });
  const set = (v: View) => {
    setView(v);
    try {
      if (name) localStorage.setItem(viewKey(name), v);
    } catch {
      /* private mode: just not remembered */
    }
  };
  return [view, set];
}

/** The tab this pane was left on. */
function useRememberedTab(name: string | undefined): [Tab, (t: Tab) => void] {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const t = name ? localStorage.getItem(tabKey(name)) : null;
      return TABS.includes(t as Tab) ? (t as Tab) : 'lichess';
    } catch {
      return 'lichess';
    }
  });
  const set = (t: Tab) => {
    setTab(t);
    try {
      if (name) localStorage.setItem(tabKey(name), t);
    } catch {
      /* private mode: just not remembered */
    }
  };
  return [tab, set];
}

/** "2026-11" → "November 2026". */
function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function ExplorerPanel({ fenKey, color, saved = [], notes, title, onPlay, onAdd, onDelete, onOpening, reachHere, lastSan, ply, remember, viewInMenu, weigh }: Props) {
  const settings = useSettings();
  const cols = new Set(settings.explorerColumns);
  // On your own turn every move you choose is reached as often as the position itself, so it's only useful for replies.
  const showReach = cols.has('reach') && reachHere !== undefined && turnOfKey(fenKey) !== color;
  const [tab, setTab] = useRememberedTab(remember);
  const [view, setView] = useRememberedView(remember);
  // Your games and a scouted player's: when each move was last played, and a link to those games.
  const fromGames = tab === 'mine' || tab === 'players';
  const showLast = cols.has('last') && fromGames;
  const showEval = cols.has('eval');
  const showPrepared = cols.has('prepared') && saved.some((s) => s.prepared !== undefined);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [fenKey]);
  const [data, setData] = useState<PositionStats | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(false);
  // The Lichess tab answered from our own export while Lichess made us wait: asked again once the wait is over.
  const [retry, setRetry] = useState(0);
  const [waitUntil, setWaitUntil] = useState<number | undefined>();
  const games = useRecentGames('opponentRange');
  // Counted ahead, a moment after an explorer opens, so My games answers at once.
  const [ahead, setAhead] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setAhead(true), 500);
    return () => clearTimeout(t);
  }, []);
  const mine = useYourIndex(color, ahead || tab === 'mine');
  // Players tab: what a scouted player plays here — by default with the color your opponents have.
  const [playerId, setPlayerId] = useScoutPlayerId();
  const [playerAs, setPlayerAs] = useState<Color>(opposite(color));
  useEffect(() => setPlayerAs(opposite(color)), [color]);
  // Their moves come from their games' position index (services/playerIndex): only the position on
  // the board is read, not their games (a player can have 150,000).
  const { summary: scout, index: scoutIndex, win: scoutWin, extra: scoutExtra } = useScoutIndex(tab === 'players' ? playerId : undefined);
  const [playerSource, setPlayerSource] = useState<ScoutSource>('all');
  const scoutReady = scoutIndex.ready;
  const counting = scoutIndex.counting;
  const player = scout?.player;
  const filter = useMemo(() => (player && scoutWin ? scoutFilter(player, scoutWin, playerAs, playerSource) : undefined), [player, scoutWin, playerAs, playerSource]);
  // What the Players tab reads, as one thing (a new one whenever the answer may change).
  const scoutLookup = useMemo(
    () => (playerId && scoutReady && filter ? { playerId, ready: scoutReady, filter, extra: scoutExtra } : undefined),
    [playerId, scoutReady, filter, scoutExtra],
  );
  // The position's rows are read while the rest loads (the player, settings, your games vs them).
  useEffect(() => {
    if (tab === 'players' && playerId) prefetchPlayerPosition(playerId, fenKey, playerAs);
  }, [tab, playerId, fenKey, playerAs]);
  // The List view lists their games themselves: read when it's shown.
  const listScout = usePlayerGames(tab === 'players' && view === 'games' ? playerId : undefined);
  const { loading: reading } = useHeldGames(tab === 'players' && view === 'games' ? playerId : undefined);
  // Their other accounts' games (a speedrun account…), counted apart in their own color.
  const altNames =
    tab === 'players' && scout?.alts && playerSource !== 'otb'
      ? accountsOf(scout.player)
          .filter((a) => a.alt)
          .map((a) => `${siteName(a.site)} ${a.username}`)
          .join(', ')
      : '';
  const params: ExplorerParams | undefined = tab === 'lichess' ? lichessParams(settings) : tab === 'masters' ? MASTERS : undefined;
  const paramsKey = params ? paramsLabel(params) : tab;

  useEffect(() => onExplorerStatus((s) => setWaitUntil(s.waitingUntil)), []);
  // What this tab reads (`scoutLookup` is a new object each time more games are counted in). A count
  // finishing in the background doesn't reload another tab.
  const counted = tab === 'mine' ? mine : tab === 'players' ? scoutLookup : undefined;

  // OTB: the counts are filtered here, so a change of filter doesn't fetch again.
  const otbFilterKey = JSON.stringify(settings.otbFilter);
  const [otbGames, setOtbGames] = useState<number>();
  // Which player and choice of games the answer shown is for (Players tab).
  const scoutShown = useRef('');
  // (Before the frame is painted: what's known already is there with the move.)
  useLayoutEffect(() => {
    setError(undefined);
    setNeedsLogin(false);
    if (tab !== 'players') scoutShown.current = '';
    if (tab === 'mine') {
      // (While they're counted the last table stays up, dimmed, as when Lichess is asked.)
      if (mine) setData(mine.get(fenKey));
      setLoading(!mine);
      return;
    }
    if (tab === 'players') {
      setLoading(false);
      if (!scoutLookup) {
        setData(undefined);
        scoutShown.current = '';
        return;
      }
      const { playerId: id, filter: f, extra } = scoutLookup;
      const shownFor = `${id}|${f.color}|${f.online}|${f.db}`;
      // Read already (the positions after the commonest moves are read ahead): straight away.
      const now = lookupPlayerPositionNow(id, fenKey, f, extra);
      if (now !== MISS) {
        setData(now);
        scoutShown.current = shownFor;
        return;
      }
      // Else a few small rows read from the database: the last answer for these games stays up meanwhile.
      if (scoutShown.current !== shownFor) {
        setData(undefined);
        setLoading(true);
      }
      let off = false;
      lookupPlayerPosition(id, fenKey, f, extra).then(
        (d) => {
          if (off) return;
          setData(d);
          setLoading(false);
          scoutShown.current = shownFor;
        },
        (e: Error) => {
          if (off) return;
          setError(friendlyError(e, 'the players’ games'));
          setLoading(false);
        },
      );
      return () => {
        off = true;
      };
    }
    if (tab === 'otb') {
      if (!settings.loaded) return;
      let off = false;
      setLoading(true);
      getOtbManifest()
        .then((m) => {
          if (!off) setOtbGames(m.games);
          return otbMoves(fenKey);
        })
        .then((moves) => !off && setData(statsOf(fenKey, moves, settings.otbFilter)))
        .catch((e: Error) => {
          if (off) return;
          setData(undefined);
          setError(friendlyError(e, 'the over-the-board games'));
        })
        .finally(() => !off && setLoading(false));
      return () => {
        off = true;
      };
    }
    if (!settings.loaded || !params) return;
    const known = knownExplorer(params, fenKey);
    if (known) {
      setData(known);
      setLoading(false);
      onOpening?.(known.opening?.name);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    let again: ReturnType<typeof setTimeout> | undefined;
    fetchExplorer(params, fenKey, ctrl.signal)
      .then((d) => {
        setData(d);
        if (tab === 'lichess' || tab === 'masters') onOpening?.(d.opening?.name);
        // From our own export while Lichess made us wait: Lichess's own counts once the wait is over.
        const left = explorerWaitLeft();
        if (tab === 'lichess' && d.sample && settings.lichessToken && left > 0) again = setTimeout(() => setRetry((r) => r + 1), left + 1500);
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        setError(friendlyError(e, 'the opening explorer'));
        setNeedsLogin(e.name === 'LichessLoginRequired');
      })
      .finally(() => setLoading(false));
    return () => {
      ctrl.abort();
      clearTimeout(again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fenKey, tab, paramsKey, counted, retry, settings.loaded, settings.lichessToken, tab === 'otb' ? otbFilterKey : '']);

  // The tables after the moves listed here, read ahead from what's kept on this device (nothing is asked for).
  useEffect(() => {
    if (!params || !data) return;
    const pos = posFromFen(fenKey);
    const t = pos && setTimeout(() => void prefetchExplorer(params, [...data.moves.slice(0, TOP_ROWS).map((m) => m.uci), ...saved.map((s) => s.uci)].flatMap((u) => (u && playUci(pos, u)?.key) || [])), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, paramsKey]);

  const total = data?.total ?? 0;
  // Database moves in popularity order, with your saved moves merged in; saved moves the database
  // has never seen go at the bottom.
  const bySan = new Map(saved.map((s) => [s.san, s]));
  const rows: { san: string; stat?: MoveStat; rep?: SavedMove }[] = (data?.moves ?? []).map((m) => ({ san: m.san, stat: m, rep: bySan.get(m.san) }));
  const listed = new Set(rows.map((r) => r.san));
  for (const s of saved) if (!listed.has(s.san)) rows.push({ san: s.san, rep: s });
  // Most positions list dozens of rare moves; show the popular ones plus anything you've saved.
  const visibleRows = showAll ? rows : rows.filter((r, i) => i < TOP_ROWS || r.rep);
  const hiddenCount = rows.length - visibleRows.length;

  const rowUci = (r: (typeof rows)[number]) => r.stat?.uci ?? r.rep?.uci;
  // To know: your moves under the ones you have, to your goal.
  const showLearn = cols.has('learn') && !!weigh && saved.length > 0;
  const { weights, loading: weighing } = useWeights({
    graph: weigh?.graph,
    fenKey,
    sans: visibleRows.map((r) => r.san),
    color,
    reach: reachHere,
    threshold: weigh?.threshold ?? 1 / 300,
    isLearned: weigh?.isLearned,
    enabled: showLearn,
  });
  const evalMoves = [...new Set(rows.filter((r, i) => i < MAX_EVAL_MOVES || r.rep).map(rowUci).filter((u): u is string => !!u))];
  // Your turn: a move you already play in other positions, as good as the best here (your usual move) —
  // its evaluation is fetched for that even when the Eval column is hidden.
  const theirTurn = turnOfKey(fenKey) !== color;
  const usual = useUsualMoves(color);
  const usualElsewhere = (san: string) => {
    const at = usual?.moves.get(san);
    return (at?.size ?? 0) - (at?.has(fenKey) ? 1 : 0);
  };
  // Their move that led here (the line's, else the repertoire's moves into this position).
  const theirLast = lastSan ? [bareSan(lastSan)] : [...(usual?.into.get(fenKey) ?? [])];
  /** How many other positions you answer their move here with `san` (…Bg4 → h3 elsewhere too). */
  const answeredElsewhere = (san: string) => {
    let n = 0;
    for (const t of theirLast) {
      const at = usual?.answers.get(t)?.get(bareSan(san));
      if (at) n = Math.max(n, at.size - (at.has(fenKey) ? 1 : 0));
    }
    return n;
  };
  const wantUsual =
    !theirTurn && rows.some((r, i) => (i < MAX_EVAL_MOVES || r.rep) && (answeredElsewhere(r.san) >= 1 || (!r.rep && usualElsewhere(r.san) >= 2)));
  const evals = useMoveEvals(fenKey, evalMoves, (showEval || wantUsual) && settings.loaded);
  const sign = turnOfKey(fenKey) === 'white' ? 1 : -1;
  const moverScores = [...evals.values()].map((e) => evalScore(e) * sign);
  const best = Math.max(...moverScores);
  const bestCount = moverScores.filter((x) => best - x <= TIE_CP).length;
  // The opponent's turn: replies after which only one or two of your moves hold (⚡ sharp).
  const sharpTargets = theirTurn ? visibleRows.slice(0, SHARP_ROWS).map(rowUci).filter((u): u is string => !!u).join(',') : '';
  const holding = useHoldingAfterReplies(fenKey, sharpTargets);
  // The usual move, among those rated about as good as the best here — just one, or the badge would
  // say nothing: first your usual answer to their move (what you play after it elsewhere, even if it's
  // already your move here), else the move you play in the most other positions (at least 2).
  const usualSan = (() => {
    if (theirTurn || evals.size < 2) return undefined;
    let pick: { san: string; n: number; answer: boolean; rank: number; score: number } | undefined;
    for (const r of rows) {
      const u = rowUci(r);
      const e = u ? evals.get(u) : undefined;
      if (!e) continue;
      const score = evalScore(e) * sign;
      if (best - score > EQUAL_MARGIN) continue;
      const a = answeredElsewhere(r.san);
      const n = r.rep ? 0 : usualElsewhere(r.san);
      const rank = a >= 1 ? 1000 + a : n >= 2 ? n : 0;
      if (!rank) continue;
      if (!pick || rank > pick.rank || (rank === pick.rank && score > pick.score)) pick = { san: r.san, n: a >= 1 ? a : n, answer: a >= 1, rank, score };
    }
    return pick;
  })();

  /** The games behind the table (all, or those that played `san` here), as a list on the Games page. */
  const gamesHref = (san?: string) =>
    tab === 'mine'
      ? href('games', { at: fenKey, move: san, color, range: settings.opponentRange })
      : tab === 'players' && playerId
        ? href('games', { player: playerId, as: playerAs, src: playerSource === 'all' ? undefined : playerSource, at: fenKey, move: san })
        : undefined;
  const whose = tab === 'mine' ? 'your games' : `${scout?.player.name ?? 'their'} games`;
  const myGames = useMemo(() => games?.filter((g) => g.userColor === color), [games, color]);
  const theirGames = useMemo(() => (listScout ? filterBySource(listScout.games, playerSource).filter((g) => g.userColor === playerAs) : undefined), [listScout, playerSource, playerAs]);
  // A Lichess position read before the explorer was asked for its example games: asked again, fresh, when you want them.
  const [sample, setSample] = useState<{ key: string; top?: TopGame[]; recent?: TopGame[]; busy?: boolean; error?: string }>();
  const askGames = () => {
    if (!params) return;
    setSample({ key: fenKey, busy: true });
    fetchExplorer(params, fenKey, undefined, 'high', true).then(
      (d) => setSample({ key: fenKey, top: d.topGames ?? [], recent: d.recentGames ?? [] }),
      (e: Error) => setSample({ key: fenKey, error: friendlyError(e, 'the opening explorer') }),
    );
  };
  const sampleHere = sample?.key === fenKey ? sample : undefined;
  const hasSamples = !!data && (data.topGames !== undefined || data.recentGames !== undefined);
  // The Games view on a position read before then: ask for its games straight away.
  const askNow = view === 'games' && (tab === 'lichess' || tab === 'masters') && !!data && total > 0 && !hasSamples && !sampleHere;
  useEffect(() => {
    if (askNow) askGames();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askNow, fenKey]);
  const search = (san?: string) => {
    const to = gamesHref(san);
    return (
      to && (
        <a className="btn ghost small icon-btn" href={to} title={san ? `List ${whose} with ${san} here` : `List ${whose} that reached this position`} onClick={(e) => e.stopPropagation()}>
          <SearchIcon />
        </a>
      )
    );
  };
  const viewSwitch = (
    <div className="ex-view" role="group" aria-label="Show">
      {(['moves', 'games'] as View[]).map((v) => (
        <button
          key={v}
          className={view === v ? 'active' : ''}
          onClick={() => setView(v)}
          aria-pressed={view === v}
          title={v === 'moves' ? 'Table: the moves played here, how often and how they scored' : 'List: the games through this position, newest first, with the moves after it'}
          aria-label={v === 'moves' ? 'Table' : 'List'}
        >
          {VIEW_ICONS[v]}
          <span className="ex-view-label">{v === 'moves' ? 'Table' : 'List'}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="panel explorer">
      {title && <h3>{title}</h3>}
      {/* One row: where the games come from (like the Repertoire tab's views), the moves or the games, and ⚙ (columns, which of your games, the Lichess pool). */}
      <div className="ex-head">
        <div className="src-tabs" role="tablist" aria-label="Games from">
          {SOURCES.map((src) => (
            <button
              key={src.id}
              role="tab"
              aria-selected={tab === src.id}
              className={`src-tab s-${src.id} ${tab === src.id ? 'active' : ''}`}
              onClick={() => setTab(src.id)}
              title={src.id === 'lichess' ? `Lichess games at your rating: ${lichessParams(settings).ratings.join('/')} · ${lichessParams(settings).speeds.join(', ')} (change in Settings)` : src.title}
            >
              <span className="src-tab-icon">{SOURCE_ICONS[src.id]}</span>
              <span className="src-long">{src.label}</span>
              <span className="src-short">{src.short}</span>
            </button>
          ))}
        </div>
        {!viewInMenu && viewSwitch}
        <ColumnsMenu
          value={settings.explorerColumns}
          view={viewInMenu ? viewSwitch : undefined}
          marked={tab === 'mine' && settings.opponentRange !== DEFAULT_SETTINGS.opponentRange}
          top={
            tab === 'mine' ? (
              <label className="columns-range">
                <span className="muted small">Your games from</span>
                <GameRangeSelect setting="opponentRange" />
              </label>
            ) : tab === 'lichess' ? (
              <div className="muted small">
                Lichess games rated {lichessParams(settings).ratings.join(', ')} · {lichessParams(settings).speeds.join(', ')}. <a href={href('settings')}>Change in Settings</a>
              </div>
            ) : undefined
          }
        />
      </div>
      {tab === 'players' && <PlayersBar
          playerId={playerId}
          onSelect={(id) => {
            setPlayerId(id);
            setPlayerSource('all');
          }}
          as={playerAs}
          onAs={setPlayerAs}
          source={playerSource}
          onSource={setPlayerSource}
          scout={scout}
        />}
      {tab === 'otb' && <OtbFilterBar games={otbGames} />}
      {waitUntil && tab !== 'otb' && <div className="note">Lichess rate limit — pausing about a minute before the next lookup.</div>}
      {error && (
        // OTB not deployed yet is a note, not an error.
        <div className={`${tab === 'otb' ? 'note' : 'error'} row`} style={{ alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1 }}>{error}</span>
          {needsLogin && <ConnectLichessButton />}
        </div>
      )}
      {view === 'moves' && notes}
      {tab === 'players' && reading && (
        <div className="muted small">
          Loading their games: {reading.done.toLocaleString()} of {reading.total.toLocaleString()}…
        </div>
      )}
      {tab === 'players' && counting && (
        <div className="muted small">
          Counting {scout ? `${scout.player.name}’s` : 'their'} games: {counting.done.toLocaleString()} of {counting.total.toLocaleString()}…
        </div>
      )}
      {view === 'moves' && (
        <>
      {loading && !data && !saved.length && <div className="muted">Loading…</div>}
      {!loading && !error && !rows.length && !(tab === 'players' && !scoutReady) && (
        <div className="muted">
          {tab === 'mine'
            ? 'You have not reached this position in your imported games.'
            : tab === 'players'
              ? scout
                ? `${scout.player.name} hasn't reached this position as ${playerAs} in the games we have.`
                : null
              : 'No games in this position.'}
        </div>
      )}
      {rows.length > 0 && (
        <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>Move</th>
              {cols.has('games') && <th className="num">Games</th>}
              {cols.has('share') && <th className="num">%</th>}
              {showReach && (
                <th className="num" title="You reach the position after this move once every this many games (saved in your repertoire or not)">
                  1 in
                </th>
              )}
              {showEval && (
                <th className="num" title="Evaluation after the move, White's point of view (Lichess cloud analysis, and the Stockfish box's lines)">
                  Eval
                </th>
              )}
              {cols.has('result') && <th className="result">Result</th>}
              {showLearn && (
                <th className="num nowrap" title="Your moves under a move you have that come up at least as often as your goal (as if you always played it)">
                  To know
                </th>
              )}
              {showLast && (
                <th className="nowrap" title="When the move was last played">
                  <span className="hide-sm">Last played</span>
                  <span className="show-sm">Last</span>
                </th>
              )}
              {showPrepared && (
                <th className="num" title="Prepared from the position after the move: the share of games reaching it that stay in your prep">
                  Prepared
                </th>
              )}
              <th>
                <div className="list-actions" style={{ justifyContent: 'flex-end' }}>
                  {total > 0 && search()}
                </div>
              </th>
            </tr>
          </thead>
          <tbody style={{ opacity: loading ? 0.5 : 1 }}>
            {visibleRows.map((row) => {
              const { san, stat, rep } = row;
              const n = stat ? moveGames(stat) : 0;
              const uci = rowUci(row);
              const ev = showEval && uci ? evals.get(uci) : undefined;
              // How much worse than the best move, from the mover's side: mistakes stand out.
              const loss = ev ? best - evalScore(ev) * sign : 0;
              const grade = !ev || evals.size < 2 ? '' : loss <= TIE_CP ? 'best' : loss >= 100 ? 'mistake' : loss >= 40 ? 'inaccuracy' : '';
              return (
                <tr key={san} className={`clickable ${rep ? `inrep ${rep.mine ? 'mine' : 'theirs'}` : ''}`} onClick={() => onPlay(san)}>
                  <td>
                    <b className="san">{san}</b>
                    {rep && ' ✓'}
                    {(() => {
                      const n = uci ? holding.get(uci) : undefined;
                      return n !== undefined && n < QUIET_MOVES ? (
                        <span className="move-badge sharp" title={`Sharp: after ${san} only ${n === 1 ? 'one of your moves holds' : 'two of your moves hold'}`}>
                          ⚡
                        </span>
                      ) : null;
                    })()}
                    {usualSan?.san === san && (
                      <span
                        className="move-badge usual"
                        title={
                          usualSan.answer
                            ? `Your usual answer to ${theirLast[0]}: you play ${san} after ${theirLast[0]} in ${usualSan.n === 1 ? 'another position' : `${usualSan.n} other positions`}, and here it's about as good as the best — one less thing to remember`
                            : `Your usual move: you play ${san} in ${usualSan.n} other positions, and here it's about as good as the best — one less thing to remember`
                        }
                      >
                        ↻
                      </span>
                    )}
                  </td>
                  {cols.has('games') && (
                    <td className="num nowrap" title={stat ? `${n.toLocaleString()} games${altNames && stat.alt ? `: ${stat.alt.toLocaleString()} from ${altNames}` : ''}` : undefined}>
                      {!stat ? (
                        '—'
                      ) : altNames && stat.alt ? (
                        <>
                          {n > stat.alt && <>{shortCount(n - stat.alt)} </>}
                          <span className="alt-count">{shortCount(stat.alt)}</span>
                        </>
                      ) : (
                        shortCount(n)
                      )}
                    </td>
                  )}
                  {cols.has('share') && <td className="num">{stat && total ? ((n / total) * 100).toFixed(1) : '—'}</td>}
                  {showReach && (
                    <td className="num" title={stat && total && n ? `${oneIn((reachHere! * n) / total)} games` : undefined}>
                      {stat && total ? <b>{n ? oneInShort((reachHere! * n) / total) : 'never'}</b> : '—'}
                    </td>
                  )}
                  {showEval && (
                    <td
                      className="num"
                      title={
                        ev
                          ? `${ev.source === 'cloud' ? 'Lichess cloud' : 'Stockfish'} depth ${ev.depth}${
                              grade === 'best'
                                ? bestCount > 1
                                  ? ` · one of ${bestCount} equally good moves`
                                  : ' · best move here'
                                : loss > TIE_CP
                                  ? ` · ${(loss / 100).toFixed(1)} worse than the best`
                                  : ''
                            }`
                          : 'Not evaluated (no cloud analysis; the Stockfish box covers its best lines)'
                      }
                    >
                      {ev ? (
                        <>
                          <span className={`evalbox ${(rep?.onPurpose && grade !== 'best' ? '' : grade) || (evalScore(ev) >= 0 ? 'white' : 'black')}`}>{formatEval(ev)}</span>
                          {rep?.onPurpose && grade !== 'best' && (
                            <span className="move-badge on-purpose" title="You play it on purpose though the engine prefers another move">
                              ◎
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  )}
                  {cols.has('result') && (
                    <td className="result">{stat ? <WdlBar white={stat.white} draws={stat.draws} black={stat.black} /> : <span className="muted small">{loading && !data ? '…' : 'not in database'}</span>}</td>
                  )}
                  {showLearn && (
                    <td
                      className="num"
                      title={(() => {
                        const l = weights.get(san)?.lines;
                        return l ? `${l.know} of your moves to know under it (${l.learned} learned)${l.open ? `; ${l.open} replies still to answer` : ''}` : undefined;
                      })()}
                    >
                      {weights.get(san)?.lines ? weights.get(san)!.lines!.know : <span className="muted">{rep && weighing ? '…' : '—'}</span>}
                    </td>
                  )}
                  {showLast && (
                    <td className="small nowrap" title={stat?.lastPlayed ? fmtDate(stat.lastPlayed) : undefined}>
                      {stat?.lastPlayed ? (
                        <>
                          <span className="hide-sm">{agoLabel(stat.lastPlayed)}</span>
                          <span className="show-sm">{agoShort(stat.lastPlayed)}</span>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  )}
                  {showPrepared && <td className="num">{rep?.prepared}</td>}
                  <td>
                    <div className="list-actions" style={{ justifyContent: 'flex-end', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                      {rep?.extras}
                      {stat && n > 0 && search(san)}
                      {rep && onDelete && (
                        <button className="ghost small danger" title="Delete this move (and what follows)" onClick={() => onDelete(rep.id, san)}>
                          🗑
                        </button>
                      )}
                      {!rep && onAdd && (
                        <button className="ghost small" title="Add this move to the repertoire" onClick={() => onAdd(san)}>
                          +
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {data && total > 0 && (
            // All the games here, as Lichess shows under its moves.
            <tfoot>
              <tr className="ex-total">
                <td title={`Every game that reached this position${tab === 'mine' ? ` (${rangeLabel(settings.opponentRange).toLowerCase()}; change with ⚙)` : ''}${data.opening ? ` · ${data.opening.eco} ${data.opening.name}` : ''}`}>
                  <b>Σ</b>
                  {tab === 'mine' && <span className="ex-total-range">{rangeLabel(settings.opponentRange).replace(/^Last /, '')}</span>}
                </td>
                {cols.has('games') && (
                  <td className="num nowrap" title={`${total.toLocaleString()} games${altNames && data.alt ? `: ${data.alt.toLocaleString()} from ${altNames}` : ''}`}>
                    {altNames && data.alt ? (
                      <>
                        {total > data.alt && <>{shortCount(total - data.alt)} </>}
                        <span className="alt-count">{shortCount(data.alt)}</span>
                      </>
                    ) : (
                      shortCount(total)
                    )}
                  </td>
                )}
                {cols.has('share') && <td className="num">100</td>}
                {showReach && (
                  <td className="num" title={reachHere ? `This position: ${oneIn(reachHere)} games` : undefined}>
                    {reachHere ? oneInShort(reachHere) : '—'}
                  </td>
                )}
                {showEval && <td />}
                {cols.has('result') && (
                  <td className="result">
                    <WdlBar white={data.white} draws={data.draws} black={data.black} />
                  </td>
                )}
                {showLearn && <td />}
                {showLast && (
                  <td className="small nowrap" title={data.lastPlayed ? fmtDate(data.lastPlayed) : undefined}>
                    {data.lastPlayed ? (
                      <>
                        <span className="hide-sm">{agoLabel(data.lastPlayed)}</span>
                        <span className="show-sm">{agoShort(data.lastPlayed)}</span>
                      </>
                    ) : null}
                  </td>
                )}
                {showPrepared && <td />}
                <td />
              </tr>
            </tfoot>
          )}
        </table>
        </TableWrap>
      )}
      {tab === 'lichess' && data?.sample && (
        // From our own export of Lichess's games (src/services/lichessIndex), standing in for Lichess's explorer.
        <div className="muted small ex-sample" title="Our own count of Lichess's open database, used when Lichess's explorer can't answer.">
          From our own count of {data.sample.every > 1 ? `1 in ${data.sample.every} of ` : ''}Lichess's games of {monthName(data.sample.month)}:{' '}
          {!settings.lichessToken
            ? 'sign in to Lichess in Settings for its own counts of all its games.'
            : explorerWaitLeft() > 0
              ? 'Lichess is making us wait a minute (its rate limit). Its own counts come back after.'
              : 'Lichess’s explorer isn’t answering right now.'}
        </div>
      )}
      {hiddenCount > 0 && (
        <button className="small ghost show-all" onClick={() => setShowAll(true)}>
          Show all {rows.length} moves
        </button>
      )}
      {showAll && rows.length > TOP_ROWS && (
        <button className="small ghost show-all" onClick={() => setShowAll(false)}>
          Show fewer
        </button>
      )}
        </>
      )}
      {view === 'games' &&
        (tab === 'otb' ? (
          <div className="muted small">
            The over-the-board tab counts moves, not games. For strong games with this pawn structure, from any opening, see Positional.
          </div>
        ) : tab === 'mine' ? (
          <LocalGames fenKey={fenKey} games={myGames} orientation={color} onPlay={onPlay} mine />
        ) : tab === 'players' ? (
          theirGames ? <LocalGames fenKey={fenKey} games={theirGames} orientation={color} onPlay={onPlay} mine={false} /> : null
        ) : loading && !data ? (
          <div className="muted">Loading…</div>
        ) : !data || !total ? (
          !error && <div className="muted">No games in this position.</div>
        ) : (
          <>
            <div className="muted small ex-games-about">
              {tab === 'masters' ? 'The highest rated master games here.' : 'Example games here: the highest rated and the most recent (Lichess gives four of each).'}
            </div>
            {hasSamples ? (
              <SampleGames fenKey={fenKey} db={tab === 'masters' ? 'masters' : 'lichess'} top={data.topGames} recent={data.recentGames} orientation={color} onPlay={onPlay} ply={ply} />
            ) : sampleHere && !sampleHere.busy && !sampleHere.error ? (
              <SampleGames fenKey={fenKey} db={tab === 'masters' ? 'masters' : 'lichess'} top={sampleHere.top} recent={sampleHere.recent} orientation={color} onPlay={onPlay} ply={ply} />
            ) : (
              <div className="muted small">
                {sampleHere?.busy ? (
                  'Asking Lichess…'
                ) : (
                  <>
                    {sampleHere?.error && <span className="warn-text">{sampleHere.error} </span>}
                    <button className="link-btn small" onClick={askGames}>
                      Show the example games
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        ))}
    </div>
  );
}

/**
 * After each reply (UCI, comma-separated in `targets`) in position `fenKey`: how many of your moves
 * hold (services/sharpness — Lichess's cloud analysis, cached). Asked one reply at a time, and while you
 * step through moves only once you stop.
 */
function useHoldingAfterReplies(fenKey: string, targets: string): Map<string, number> {
  const [found, setFound] = useState<{ key: string; by: Map<string, number> }>();
  const pause = useStepPause(400);
  useEffect(() => {
    if (!targets) return;
    let off = false;
    const t = setTimeout(async () => {
      const pos = posFromFen(fenKey);
      if (!pos) return;
      const by = new Map<string, number>();
      for (const uci of targets.split(',')) {
        const next = playUci(pos, uci);
        if (!next) continue;
        const n = await holdingAfter(fenKey, uci, next.key).catch(() => undefined);
        if (off) return;
        if (n === undefined) continue;
        by.set(uci, n);
        setFound({ key: fenKey, by: new Map(by) });
      }
    }, pause());
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [fenKey, targets]);
  return found?.key === fenKey ? found.by : EMPTY;
}
const EMPTY = new Map<string, number>();

/** A move without its check or mate sign (…Bg4 and …Bg4+ are the same idea for "your usual answer"). */
const bareSan = (san: string) => san.replace(/[+#]$/, '');

/**
 * Over all your chapters of a color: where you play each move (SAN → the positions), their moves into
 * each position, and what you answer each of their moves with (their SAN → your SAN → the positions).
 */
function useUsualMoves(color: Color) {
  // (From the reads everything shares: a live query of its own through the chapters' index read a row at a time,
  // keeping each row's key, a second and more of the main thread after each edit with a big repertoire.)
  const chapters = liveChapters.use();
  const moves = liveMoves.use();
  return chapters && moves ? usualMovesOf[color](chapters, moves) : undefined;
}
const usualIn = (color: Color) =>
  keepFor((chapters: readonly Repertoire[], every: readonly RepMove[]) => {
    const all = movesOfChapters(every, chapters.filter((c) => c.color === color).map((c) => c.id));
    const moves = new Map<string, Set<string>>();
    const into = new Map<string, Set<string>>();
    for (const m of all) {
      if (m.noTrain) continue;
      if (m.mine) {
        const at = moves.get(m.san) ?? new Set<string>();
        at.add(m.fromKey);
        moves.set(m.san, at);
      } else {
        const at = into.get(m.toKey) ?? new Set<string>();
        at.add(bareSan(m.san));
        into.set(m.toKey, at);
      }
    }
    const answers = new Map<string, Map<string, Set<string>>>();
    for (const m of all) {
      if (!m.mine || m.noTrain) continue;
      for (const theirs of into.get(m.fromKey) ?? []) {
        const byMine = answers.get(theirs) ?? new Map<string, Set<string>>();
        const at = byMine.get(bareSan(m.san)) ?? new Set<string>();
        at.add(m.fromKey);
        byMine.set(bareSan(m.san), at);
        answers.set(theirs, byMine);
      }
    }
    return { moves, into, answers };
  });
const usualMovesOf = { white: usualIn('white'), black: usualIn('black') };

