import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { anyRows, db } from '../db/db';
import { updateSettings, useHideRatings, useSettings } from '../db/settings';
import { lineTarget, markForgotten } from '../db/repertoire';
import { sourcesOf } from '../lib/chapters';
import { useAllGraphs, useGames, useNow, usePositionSearch } from '../hooks';
import { checkRecentGames, onSyncActivity, stopSyncs, syncActivity, syncSource, syncStatus, type SyncResult } from '../services/sync';
import { analyzeAsPlayed, gameKeys, summarize, PREP_LABEL, prepThere, type PrepKind, type PrepResult, type RepWithGraph } from '../lib/prep';
import { openingAlong, openingLabel } from '../lib/openingNames';
import { useOpeningIndex } from '../components/ChapterTree';
import { useNicknames } from '../db/nicknames';
import { lineOf } from '../lib/folds';
import { momentFrom } from '../lib/momentLink';
import { formatLine } from '../lib/chess';
import type { GameSource, StoredGame } from '../lib/types';
import { MoveNote } from '../components/MoveNote';
import { ColorPill, Empty, MoreMenu, PageHeader, Stat, TableWrap, fmtDate, timeAgo } from '../components/ui';
import { GamesWork, useSlipMarks } from './WinBack';
import { rematchTitle } from '../lib/rematch';
import { href, navigate, replaceHash } from '../router';
import { rangeCutoff } from '../lib/gameRange';
import { hasFilters, PANEL_KEYS, passes, readFilters, sortGames, withFilters, type GameFilters, type GameSort } from '../lib/gameFilters';
import { parseSearch, searchMatches, termLabel, withoutTerm, type SearchTerm } from '../lib/gameSearch';
import { keyOf, posFromFen } from '../lib/chess';
import { needsReview } from '../lib/toReview';
import { PlayerGames } from './PlayerGames';
import { PositionFilterNote, PositionSearchProgress } from '../components/PositionFilterNote';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { OtbGameEditor } from './OtbGame';
import { GameReview } from './GameReview';
import { momentLessons } from '../lib/threeWhys';
import { listToRestore, rememberGamesList, setInGame } from './gamesPlace';

/** "Lichess", "Chess.com" or "Over the board". */
export function sourceName(source: GameSource): string {
  return source === 'lichess' ? 'Lichess' : source === 'chesscom' ? 'Chess.com' : 'Over the board';
}

export function GamesPage({ route }: PageProps) {
  const id = route.path[1];
  // Back from a game by the Games tab (the plain list): the list as you left it, filters and all.
  const restore = !id && !route.query.get('player') ? listToRestore(route.query) : undefined;
  useLayoutEffect(() => {
    if (restore) replaceHash(restore);
    setInGame(!!id);
  });
  if (restore) return null;
  if (id === 'new') return <OtbGameEditor key="new" initialOpponent={route.query.get('opponent') ?? undefined} />;
  if (id === 'edit' && route.path[2]) return <OtbGameEditor key={route.path[2]} editId={route.path[2]} />;
  // ?ply= opens the game at a position (e.g. from a list of the games that reached it).
  const ply = Number(route.query.get('ply') ?? NaN);
  const initialPly = Number.isInteger(ply) && ply >= 0 ? ply : undefined;
  // (&line=, &fold=1: a position you folded the board's corner on, from Home.)
  if (id) return <GameReview key={`${id}|${initialPly ?? ''}`} id={id} initialPly={initialPly} initialLine={lineOf(route.query.get('line'))} fresh={route.query.has('fold')} backTo={momentFrom(route.query.get('back'))} />;
  // From the explorer's Players tab: a scouted player's games (in a position).
  if (route.query.get('player')) return <PlayerGames key={route.query.toString()} query={route.query} />;
  // (the filters change the address, not the page: only a new position search starts it afresh)
  return <GamesOverview key={`${route.query.get('at') ?? ''}|${route.query.get('move') ?? ''}`} query={route.query} />;
}

function usePrepResults(games: StoredGame[] | undefined, graphs: RepWithGraph[] | undefined) {
  return useMemo(() => {
    const out = new Map<string, PrepResult>();
    if (!games || !graphs) return out;
    for (const g of games) out.set(g.id, analyzeAsPlayed(g, graphs));
    return out;
  }, [games, graphs]);
}

const KIND_BADGE: Record<PrepKind, string> = {
  'you-deviated': 'bad',
  'opponent-deviated': 'due',
  'end-of-prep': 'good',
  'still-in-book': 'good',
  'other-opening': '',
  'no-repertoire': '',
};

/* ---------------------------------------------------------------- sync */

const SITE_NAME: Record<GameSource, string> = { lichess: 'Lichess', chesscom: 'Chess.com', otb: 'Over the board' };
const names = (sources: GameSource[]) => sources.map((x) => SITE_NAME[x]).join(' and ');

/** Chess.com's list of your games this old when it was read: the line says so. */
const LIST_OLD_MS = 5 * 60_000;

/**
 * One line at the top of the list: when your games were last looked for, and "Check now". Opening the
 * tab looks by itself (no more than every 10 minutes, or a minute after a try that failed); a try
 * that failed says so. The accounts themselves are set in Settings.
 */
function SyncLine({ hideEmpty = false }: { hideEmpty?: boolean }) {
  const settings = useSettings();
  const users: Partial<Record<GameSource, string>> = { lichess: settings.lichessUsername.trim(), chesscom: settings.chesscomUsername.trim() };
  const sources = (['lichess', 'chesscom'] as const).filter((x) => users[x]);
  const key = sources.map((x) => `${x}:${users[x]}`).join('|');
  const status = useLiveQuery(() => Promise.all(sources.map((x) => syncStatus(x, users[x]!))), [key]);
  const act = useSyncExternalStore(onSyncActivity, syncActivity);
  const [added, setAdded] = useState<number | undefined>();
  useNow(30_000);
  const show = (out: SyncResult[]) => setAdded(out.some((r) => !r.error && !r.stopped) ? out.reduce((n, r) => n + r.added, 0) : undefined);
  useEffect(() => {
    if (settings.loaded && key) void checkRecentGames({ first: true }).then((out) => out.length && show(out));
  }, [settings.loaded, key]);
  const checkNow = async () => {
    setAdded(undefined);
    const out: SyncResult[] = [];
    for (const x of sources) out.push(await syncSource(x));
    show(out);
  };

  if (!settings.loaded) return null;
  // (No accounts: the list's place asks for them, or with games already, a line here.)
  if (!sources.length)
    return hideEmpty ? null : (
      <div className="sync-line muted small">
        To download your games, add your Lichess or Chess.com username in <a href={href('settings')}>Settings</a>.
      </div>
    );
  const busy = act.busy.filter((x) => users[x]);
  if (busy.length) {
    const p = act.progress[busy[0]];
    return (
      <div className="sync-line small" role="status">
        <span className="muted">
          Checking {names(busy)} for new games…{p?.games ? ` ${p.games} so far` : ''}
          {p?.detail ? ` (${p.detail})` : ''}
        </span>{' '}
        <button className="linklike small" onClick={stopSyncs}>
          Stop
        </button>
      </div>
    );
  }
  // The latest try at each site: one that failed since the last download that worked is said plainly.
  const failed = (status ?? []).filter((st) => !!st?.failedAt && st.failedAt > (st.lastSyncAt ?? 0)).map((st) => st!);
  const fine = sources.filter((x) => !failed.some((st) => st.source === x));
  const checked = fine.map((x) => status?.find((st) => st?.source === x)?.lastSyncAt);
  const oldest = checked.every((t) => t) ? Math.min(...(checked as number[])) : undefined;
  // Chess.com hands out a copy of your games until it makes a new one: an old one is said, or a game missing from it
  // looks like one that was skipped.
  const chesscom = fine.includes('chesscom') ? status?.find((st) => st?.source === 'chesscom') : undefined;
  const listOld = chesscom?.listedAt && chesscom.lastSyncAt && chesscom.lastSyncAt - chesscom.listedAt > LIST_OLD_MS ? chesscom.listedAt : undefined;
  return (
    <div className="sync-line small" title={`${sources.map((x) => `${SITE_NAME[x]}: ${users[x]}`).join(', ')} — games since ${settings.importSince} (${settings.importTimeClasses.join(', ')})`}>
      {failed.map((st) => (
        <span key={st.source} className="sync-failed">
          Couldn't check {SITE_NAME[st.source]} {timeAgo(st.failedAt!)}: {st.error}.{' '}
        </span>
      ))}
      {added !== undefined && (
        <span className={added ? 'good-text' : 'muted'}>
          {added ? `${added} new game${added === 1 ? '' : 's'}` : 'No new games'} ·{' '}
        </span>
      )}
      {fine.length > 0 && (
        <span className="muted">
          {failed.length ? `${names(fine)} checked` : 'Checked'} {oldest ? timeAgo(oldest) : 'never'} ·{' '}
        </span>
      )}
      <button className="linklike small" onClick={() => void checkNow()}>
        {failed.length ? 'Try again' : 'Check now'}
      </button>
      {listOld && (
        <span
          className="muted sync-old"
          title="Chess.com makes a new list of your games every so often, by its own account up to 12 hours apart. A game you finished after this one was made comes in once there's a new one."
        >
          Chess.com's list is from {timeAgo(listOld)}
        </span>
      )}
    </div>
  );
}

/**
 * The Games tab with no games and no accounts yet: your usernames right here (as in Settings → Connections), and
 * Bring in my games, which saves them and starts the download.
 */
function BringInGames() {
  const settings = useSettings();
  const [lichess, setLichess] = useState('');
  const [chesscom, setChesscom] = useState('');
  const go = async () => {
    const patch = { ...(lichess.trim() ? { lichessUsername: lichess.trim() } : {}), ...(chesscom.trim() ? { chesscomUsername: chesscom.trim() } : {}) };
    if (!Object.keys(patch).length) return;
    // (The list's sync line then sees the accounts and looks for your games by itself.)
    await updateSettings(patch);
  };
  if (!settings.loaded) return null;
  return (
    <div className="panel col bring-games">
      <h2 style={{ margin: 0 }}>Where do you play?</h2>
      <p className="muted" style={{ margin: 0 }}>
        Your games show where they left your openings, and your mistakes come back as puzzles.
      </p>
      <label className="field">
        <span>Lichess username</span>
        <input value={lichess} onChange={(e) => setLichess(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} onKeyDown={(e) => e.key === 'Enter' && void go()} />
      </label>
      <label className="field">
        <span>Chess.com username</span>
        <input value={chesscom} onChange={(e) => setChesscom(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} onKeyDown={(e) => e.key === 'Enter' && void go()} />
      </label>
      <button className="primary bring-games-go" disabled={!lichess.trim() && !chesscom.trim()} onClick={() => void go()}>
        Bring in my games
      </button>
      <p className="muted small" style={{ margin: 0 }}>
        Only your public games are read. <a href={href('settings', { go: 'set-connections' })}>Connect Lichess</a> in Settings for more: the full
        explorer, and puzzles at your rating. Played over the board? <a href={href('games/new')}>Add a game</a>.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- overview */

/** Won, drawn and lost, of these games. */
function tally(games: StoredGame[]) {
  return {
    games: games.length,
    won: games.filter((g) => g.userScore === 1).length,
    drawn: games.filter((g) => g.userScore === 0.5).length,
    lost: games.filter((g) => g.userScore === 0).length,
  };
}

/**
 * The search box (lib/gameSearch: anything, read as what it looks like). What you type goes into the address a
 * moment after you stop (so a game opened from the list comes back to it), and the box follows the address when
 * it's changed elsewhere (a chip's ✕, Clear).
 */
function SearchBox({ value, onChange }: { value?: string; onChange: (v: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '');
  const wrote = useRef(value);
  useEffect(() => {
    if (value === wrote.current) return;
    wrote.current = value;
    setText(value ?? '');
  }, [value]);
  useEffect(() => {
    const v = text.trim() || undefined;
    if (v === wrote.current) return;
    const t = setTimeout(() => {
      wrote.current = v;
      onChange(v);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <input
      type="search"
      className="games-search"
      placeholder="Search: blitz, won, Caro-Kann, Nxe5, 3+0, >2000, march…"
      aria-label="Search your games: a time control, result, opening, a move played, a name, a date, a rating…"
      value={text}
      onChange={(e) => setText(e.target.value)}
    />
  );
}

const TC_CHOICES: [string, string][] = [
  ['bullet', 'Bullet'],
  ['blitz', 'Blitz'],
  ['rapid', 'Rapid'],
  ['classical', 'Classical'],
  ['correspondence', 'Daily'],
];
const END_CHOICES: [NonNullable<GameFilters['end']>, string][] = [
  ['mate', 'Checkmate'],
  ['resign', 'Resignation'],
  ['time', 'On time'],
  ['draw', 'A draw'],
  ['abandoned', 'Abandoned'],
];
const SORT_CHOICES: [GameSort | '', string][] = [
  ['', 'Newest first'],
  ['old', 'Oldest first'],
  ['strong', 'Strongest opponents'],
  ['weak', 'Weakest opponents'],
  ['long', 'Longest games'],
  ['short', 'Shortest games'],
];
const RESULT_LABEL = { win: 'Won', draw: 'Drawn', loss: 'Lost' } as const;

/** The Filters panel's choices as chips: their words, and what clears each. */
function filterChips(f: GameFilters): { label: string; clear: Partial<GameFilters> }[] {
  const out: { label: string; clear: Partial<GameFilters> }[] = [];
  if (f.site) out.push({ label: sourceName(f.site), clear: { site: undefined } });
  if (f.color) out.push({ label: f.color === 'white' ? 'As White' : 'As Black', clear: { color: undefined } });
  const tcs = f.tc?.split(',') ?? [];
  for (const t of tcs) out.push({ label: TC_CHOICES.find(([v]) => v === t)?.[1] ?? t, clear: { tc: tcs.filter((x) => x !== t).join(',') || undefined } });
  if (f.result) out.push({ label: RESULT_LABEL[f.result], clear: { result: undefined } });
  if (f.rated) out.push({ label: f.rated === 'yes' ? 'Rated' : 'Unrated', clear: { rated: undefined } });
  if (f.end) out.push({ label: END_CHOICES.find(([v]) => v === f.end)?.[1] ?? f.end, clear: { end: undefined } });
  if (f.rmin || f.rmax) out.push({ label: `Opponent ${f.rmin && f.rmax ? `${f.rmin}–${f.rmax}` : f.rmin ? `${f.rmin}+` : `up to ${f.rmax}`}`, clear: { rmin: undefined, rmax: undefined } });
  if (f.from || f.to) out.push({ label: f.from && f.to ? `${f.from} to ${f.to}` : f.from ? `From ${f.from}` : `Up to ${f.to}`, clear: { from: undefined, to: undefined } });
  if (f.prep) out.push({ label: PREP_LABEL[f.prep], clear: { prep: undefined } });
  if (f.review) out.push({ label: f.review === 'done' ? 'Reviewed' : 'Not reviewed', clear: { review: undefined } });
  if (f.vs) out.push({ label: `vs ${f.vs}`, clear: { vs: undefined } });
  return out;
}

/** Two boxes for a range of numbers, kept when you leave them (or press Enter). */
function RangeInputs({ min, max, onChange, placeholder }: { min?: string; max?: string; onChange: (min?: string, max?: string) => void; placeholder: [string, string] }) {
  const [lo, setLo] = useState(min ?? '');
  const [hi, setHi] = useState(max ?? '');
  useEffect(() => setLo(min ?? ''), [min]);
  useEffect(() => setHi(max ?? ''), [max]);
  const save = () => onChange(lo.trim() || undefined, hi.trim() || undefined);
  const box = (v: string, set: (v: string) => void, ph: string) => (
    <input inputMode="numeric" value={v} placeholder={ph} onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 4))} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
  );
  return (
    <span className="row gf-range">
      {box(lo, setLo, placeholder[0])}
      {box(hi, setHi, placeholder[1])}
    </span>
  );
}

/**
 * The search box over the list (anything: a time control, result, opening, a move played, a name, a date, a
 * rating; lib/gameSearch), how it was read as chips (each with ✕), and the Filters panel (Chess.com's choices).
 */
function GameSearchBar({
  f,
  terms,
  setFilter,
  clearHref,
  counts,
  searchingAll,
}: {
  f: GameFilters;
  terms: SearchTerm[];
  setFilter: (patch: Partial<GameFilters>) => void;
  clearHref: string;
  counts: { notReviewed: number; reviewed: number; byKind: Record<PrepKind, number> };
  /** A search or a filter is on: all your games, not the period's. */
  searchingAll: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelCount = PANEL_KEYS.filter((k) => f[k] !== undefined).length;
  const chips = [
    ...terms.filter((t) => t.kind !== 'fen').map((t) => ({ label: termLabel(t), clear: () => setFilter({ q: withoutTerm(f.q ?? '', t) || undefined }) })),
    ...filterChips(f).map((c) => ({ label: c.label, clear: () => setFilter(c.clear) })),
  ];
  const seg = <K extends keyof GameFilters>(key: K, choices: [GameFilters[K] | undefined, string][]) => (
    <div className="segmented">
      {choices.map(([v, label]) => (
        <button key={label} className={f[key] === v ? 'active' : ''} onClick={() => setFilter({ [key]: v } as Partial<GameFilters>)}>
          {label}
        </button>
      ))}
    </div>
  );
  const tcs = f.tc?.split(',') ?? [];
  return (
    <div className="col games-searchbar">
      <div className="row games-search-row">
        <SearchBox value={f.q} onChange={(q) => setFilter({ q })} />
        <button className={`small gf-toggle ${open || panelCount ? 'active' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
          Filters{panelCount ? ` · ${panelCount}` : ''}
        </button>
        <select className="gf-sort" value={f.sort ?? ''} onChange={(e) => setFilter({ sort: (e.target.value || undefined) as GameSort | undefined })} aria-label="Order">
          {SORT_CHOICES.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        {hasFilters({ ...f, sort: undefined }) && (
          <a className="small" href={clearHref} title="Every game of the period again">
            Clear
          </a>
        )}
      </div>
      {chips.length > 0 && (
        <div className="row games-chips">
          {chips.map((c, i) => (
            <span key={`${c.label}${i}`} className="gf-chip">
              {c.label}
              <button className="linklike" onClick={c.clear} aria-label={`Remove ${c.label}`} title="Remove">
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {open && (
        <div className="panel gf-panel">
          <div className="field gf-wide">
            <span>Time control</span>
            <div className="row gf-checks">
              {TC_CHOICES.map(([v, label]) => (
                <button
                  key={v}
                  className={`small ${tcs.includes(v) ? 'active' : ''}`}
                  aria-pressed={tcs.includes(v)}
                  onClick={() => setFilter({ tc: (tcs.includes(v) ? tcs.filter((x) => x !== v) : [...tcs, v]).join(',') || undefined })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Result</span>
            {seg('result', [
              [undefined, 'Any'],
              ['win', 'Won'],
              ['draw', 'Drawn'],
              ['loss', 'Lost'],
            ])}
          </div>
          <div className="field">
            <span>Your color</span>
            {seg('color', [
              [undefined, 'Any'],
              ['white', 'White'],
              ['black', 'Black'],
            ])}
          </div>
          <div className="field">
            <span>Rated</span>
            {seg('rated', [
              [undefined, 'Any'],
              ['yes', 'Rated'],
              ['no', 'Unrated'],
            ])}
          </div>
          <label className="field">
            <span>Site</span>
            <select value={f.site ?? ''} onChange={(e) => setFilter({ site: (e.target.value || undefined) as GameSource | undefined })}>
              <option value="">All sites</option>
              <option value="lichess">Lichess</option>
              <option value="chesscom">Chess.com</option>
              <option value="otb">Over the board</option>
            </select>
          </label>
          <label className="field">
            <span>How it ended</span>
            <select value={f.end ?? ''} onChange={(e) => setFilter({ end: (e.target.value || undefined) as GameFilters['end'] })}>
              <option value="">Any way</option>
              {END_CHOICES.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Opponent's rating</span>
            <RangeInputs min={f.rmin} max={f.rmax} placeholder={['Min', 'Max']} onChange={(rmin, rmax) => setFilter({ rmin, rmax })} />
          </div>
          <div className="field">
            <span>Played</span>
            <span className="row gf-range">
              <input type="date" value={f.from ?? ''} aria-label="From" onChange={(e) => setFilter({ from: e.target.value || undefined })} />
              <input type="date" value={f.to ?? ''} aria-label="To" onChange={(e) => setFilter({ to: e.target.value || undefined })} />
            </span>
          </div>
          <div className="field">
            <span>Period</span>
            {/* The period is the shared setting, unless the list was opened for a period of its own; a search looks
                through every game (Played narrows it). */}
            {searchingAll ? (
              <span className="small muted">All your games while you search or filter (the period is for the plain list; Played narrows it)</span>
            ) : (
              <GameRangeSelect value={f.range} onChange={f.range ? (range) => setFilter({ range }) : undefined} />
            )}
          </div>
          <label className="field">
            <span>Your prep</span>
            <select value={f.prep ?? ''} onChange={(e) => setFilter({ prep: (e.target.value || undefined) as PrepKind | undefined })}>
              <option value="">Any</option>
              {(Object.keys(PREP_LABEL) as PrepKind[]).map((k) => (
                <option key={k} value={k}>
                  {PREP_LABEL[k]} ({counts.byKind[k]})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Reviewed</span>
            <select value={f.review ?? ''} onChange={(e) => setFilter({ review: (e.target.value || undefined) as GameFilters['review'] })}>
              <option value="">Reviewed or not</option>
              <option value="todo">Not reviewed ({counts.notReviewed})</option>
              <option value="done">Reviewed ({counts.reviewed})</option>
            </select>
          </label>
          <div className="gf-wide small muted">
            The search box reads anything too: <i>blitz</i>, <i>3+0</i>, <i>won</i>, <i>as black</i>, <i>lichess</i>, <i>checkmate</i>, <i>on time</i>,{' '}
            <i>2025</i>, <i>march</i>, <i>this week</i>, <i>&gt;2000</i>, <i>1800-2000</i>, <i>under 30 moves</i>, a move (<i>Nxe5</i>, <i>O-O-O</i>), a line
            (<i>e4 e5 Nf3</i>, or <i>1.e4 c6 2.d4</i> from the start; commas keep moves apart: <i>Bf5, gxf4</i>), a position (paste its FEN), and
            any opening, ECO code, name or event.
          </div>
        </div>
      )}
    </div>
  );
}

function GamesOverview({ query }: { query: URLSearchParams }) {
  const hideRatings = useHideRatings();
  // Each game's points to win back, as a pill in its row.
  const slipMarks = useSlipMarks();
  const graphs = useAllGraphs();
  // The filters live in the address (lib/gameFilters), so coming back from a game finds them set.
  const f = readFilters(query);
  const setFilter = (patch: Partial<GameFilters>) => replaceHash(href('games', withFilters(query, { ...f, ...patch })));
  const here = window.location.hash;
  useEffect(() => rememberGamesList(here), [here]);
  const { gameRange: rangeSetting, trainingSpeeds, lichessUsername, chesscomUsername } = useSettings();
  const hasAccounts = !!(lichessUsername.trim() || chesscomUsername.trim());
  // Opened from the explorer's 🔍: only games that reached its position (and played its move), over
  // the explorer's period, so the list matches the count you clicked.
  const at = query.get('at') ?? undefined;
  const atMove = query.get('move') ?? undefined;
  const gameRange = f.range ?? rangeSetting;
  // Found a slice at a time, with progress showing meanwhile (thousands of games take a moment).
  // A search (or a filter) looks through all your games, as Chess.com's does: the period is for the plain list
  // (unless the list was opened for a period of its own; the Played dates narrow a search).
  const searchingAll = !f.range && !!(f.q || f.vs || f.site || f.color || f.tc || f.result || f.rated || f.end || f.rmin || f.rmax || f.from || f.to);
  // (Only the games listed are read: years of them take a moment, and most visits want the last month's.)
  const games = useGames(searchingAll || at !== undefined ? 'all' : gameRange);
  const anyGames = useLiveQuery(() => anyRows(db.games), []);
  const search = usePositionSearch(games, at, atMove);
  const paths = search.paths;
  const searching = at !== undefined && !paths;
  const [limit, setLimit] = useState(100);
  // Each game's opening: your name for it and the book's (worked out for the games on screen).
  const openingIndex = useOpeningIndex();
  const nicknames = useNicknames();
  const openingOf = (g: StoredGame) => openingLabel(openingAlong(gameKeys(g, 40).keys, openingIndex, nicknames)) ?? g.opening;
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const [openNote, setOpenNote] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!games) return [];
    const cutoff = searchingAll ? 0 : rangeCutoff(gameRange);
    // (the prep outcome, whether it's reviewed and the player searched for pick from these below: the
    // counts beside them, and the numbers under the list, are of these)
    return games.filter((g) => passes(g, { ...f, review: undefined, vs: undefined }) && (at === undefined || !!paths?.has(g.id)) && g.playedAt >= cutoff);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, f.site, f.color, f.tc, f.result, f.rated, f.end, f.rmin, f.rmax, f.from, f.to, gameRange, at, paths, searchingAll]);
  // The search box, read (a position pasted in goes to the position search, as the explorer's 🔍 does).
  const terms = useMemo(() => parseSearch(f.q ?? ''), [f.q]);
  const fen = terms.find((t) => t.kind === 'fen');
  useEffect(() => {
    if (!fen || fen.kind !== 'fen') return;
    const pos = posFromFen(fen.fen);
    replaceHash(href('games', { ...withFilters(query, { ...f, q: withoutTerm(f.q ?? '', fen) || undefined }), ...(pos ? { at: keyOf(pos), move: undefined } : {}) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen?.raw]);
  // Each game's opening for the search, worked out once (only when the search has words to look for).
  const openingCache = useMemo(() => new Map<string, string | undefined>(), [openingIndex, nicknames]);
  const searchCtx = {
    openingOf: (g: StoredGame) => {
      if (!openingCache.has(g.id)) openingCache.set(g.id, openingOf(g));
      return openingCache.get(g.id);
    },
  };
  // Your prep in just the games listed.
  const results = usePrepResults(filtered, graphs);
  const summary = useMemo(() => summarize(filtered, results), [filtered, results]);
  const shown = sortGames(
    filtered.filter((g) => (!f.prep || results.get(g.id)?.kind === f.prep) && passes(g, { review: f.review, vs: f.vs }) && searchMatches(g, terms, searchCtx)),
    f.sort,
  );
  const searched = hasFilters({ ...f, range: undefined, sort: undefined });
  const score = searched ? tally(shown) : undefined;
  const notReviewed = filtered.filter((g) => !g.reviewedAt).length;

  if (!games || !graphs || anyGames === undefined) return at !== undefined ? <PositionSearchProgress /> : <div className="muted">Loading…</div>;

  const graphOf = (repId: string) => graphs.find((x) => x.rep.id === repId);
  const pathOf = (repId: string, key: string) => (graphOf(repId)?.graph.pathTo(key) ?? []).map((m) => m.san);
  /** Your moves there, but not the ones you left your prep with (`played`). */
  const prepAt = (repId: string, key: string, played: readonly (string | undefined)[]) => {
    const g = graphOf(repId)?.graph;
    return g ? prepThere(g, key, played) : [];
  };

  /**
   * Drill the line through the position you left prep in — new (never learned) moves included, which
   * a review would skip. Moves you had learned count as forgotten first.
   */
  const drill = async (repId: string, key: string, played: readonly string[]) => {
    await markForgotten(prepAt(repId, key, played).map((m) => m.id));
    navigate('train', { rep: repId, mode: 'drill', at: key, t: String(Date.now()) });
  };

  const applyAll = async () => {
    const cardsToFail = new Set<string>();
    const gameIds: string[] = [];
    for (const g of filtered) {
      const r = results.get(g.id);
      if (g.prepApplied || r?.kind !== 'you-deviated' || !r.repId || !r.key) continue;
      for (const { id } of prepAt(r.repId, r.key, [r.played])) {
        const card = await db.cards.get(id);
        if (card && card.state !== 0 && card.createdAt < g.playedAt) cardsToFail.add(id);
      }
      gameIds.push(g.id);
    }
    await markForgotten([...cardsToFail]);
    await db.games.bulkUpdate(gameIds.map((id) => ({ key: id, changes: { prepApplied: true } })));
    setApplyMsg(
      cardsToFail.size
        ? `${cardsToFail.size} forgotten move${cardsToFail.size === 1 ? ' is' : 's are'} now due for review.`
        : 'Nothing new to schedule (moves must have been learned before the game was played).',
    );
  };

  const pendingApply = filtered.filter((g) => !g.prepApplied && results.get(g.id)?.kind === 'you-deviated').length;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="col games-head">
        <PageHeader
          title="Games"
          action={
            <MoreMenu label="More">
              <button onClick={() => navigate('games/new')}>+ Over-the-board game</button>
            </MoreMenu>
          }
        />
        <SyncLine hideEmpty={!anyGames} />
      </div>
      {/* Your games' two paths (Win back, Review a game) and the score: points won back. */}
      {anyGames && <GamesWork />}
      {!anyGames && !hasAccounts ? (
        <BringInGames />
      ) : !anyGames ? (
        <Empty>
          No games yet. Once your Lichess or Chess.com username is in <a href={href('settings')}>Settings</a>, they download here, or{' '}
          <a href={href('games/new')}>add a game you played over the board</a>. Each one then shows where it left your prep, with a short
          review, and your mistakes come back as puzzles.
        </Empty>
      ) : (
        <>
          <GameSearchBar
            f={f}
            terms={terms}
            setFilter={setFilter}
            clearHref={href('games', withFilters(query, {}))}
            counts={{ notReviewed, reviewed: filtered.length - notReviewed, byKind: summary.byKind }}
            searchingAll={searchingAll}
          />
          {searching ? (
            <PositionSearchProgress done={search.done} total={search.total} />
          ) : (
            paths && <PositionFilterNote path={filtered.length ? paths.get(filtered[0].id) : undefined} move={atMove} count={filtered.length} clearHref={href('games')} />
          )}

          {!searching && (
            <>
              <div className="panel">
                <div className="row recent-head">
                  <h2 style={{ margin: 0 }}>{searched ? 'Found' : 'Recent games'}</h2>
                  {score && (
                    <span className="muted small">
                      {score.games.toLocaleString()} game{score.games === 1 ? '' : 's'}
                      {score.games > 0 && ` · ${score.won} won, ${score.drawn} drawn, ${score.lost} lost`}
                      {score.games > 0 && ` (${Math.round((100 * (score.won + score.drawn / 2)) / score.games)}%)`}
                      {searchingAll ? ' · in all your games' : ''}
                    </span>
                  )}
                </div>
                {/* The list scrolls in its box (more coming in as you near the end), so what's under it is near. */}
                <div
                  className="recent-games"
                  onScroll={(e) => {
                    const el = e.target as HTMLElement;
                    if (el.scrollTop + el.clientHeight > el.scrollHeight - 300 && shown.length > limit) setLimit(limit + 200);
                  }}
                >
                <TableWrap>
                <table className="data" style={{ marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="hide-sm" />
                      <th>Opponent</th>
                      <th>Result</th>
                      <th title="✓ = review done, with what the game says to work on. ?? and ? = your mistakes; ! = one you've won back">Review</th>
                      <th className="hide-sm hide-md">Type</th>
                      <th className="hide-sm">Opening</th>
                      {/* (On a phone Prep folds away, as the work tags do: it's in the game, and Result and Review stay in view.) */}
                      <th className="hide-sm">Prep</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.slice(0, limit).map((g) => {
                      const r = results.get(g.id);
                      const opp = g.userColor === 'white' ? g.black : g.white;
                      const oppElo = hideRatings ? undefined : g.userColor === 'white' ? g.blackElo : g.whiteElo;
                      return (
                        <tr
                          key={g.id}
                          className="clickable"
                          onClick={() => navigate(`games/${encodeURIComponent(g.id)}`, paths?.has(g.id) ? { ply: String(paths.get(g.id)!.length) } : undefined)}
                        >
                          <td className="small nowrap">
                            <span className="hide-sm">{fmtDate(g.playedAt)}</span>
                            <span className="show-sm">{shortDate(g.playedAt)}</span>
                            {/* (On a tablet the Type column folds in here, to leave the opening room.) */}
                            <span className="show-md muted">
                              {g.source === 'otb' ? 'OTB' : sourceName(g.source)} · {g.timeClass}
                            </span>
                          </td>
                          <td className="hide-sm">
                            <ColorPill color={g.userColor} />
                          </td>
                          <td className="games-opp" title={opp}>
                            {opp} {g.source === 'otb' && <span className="badge otb" title="Over the board">OTB</span>}{' '}
                            {oppElo ? <span className="muted small">({oppElo})</span> : null}
                          </td>
                          <td>
                            <span className={`badge ${g.userScore === 1 ? 'good' : g.userScore === 0 ? 'bad' : ''}`}>
                              {g.userScore === 1 ? 'Won' : g.userScore === 0 ? 'Lost' : g.userScore === 0.5 ? 'Draw' : '—'}
                            </span>
                            {g.rematch && (
                              <span className="badge good rematch-won" title={rematchTitle(g.rematch)}>
                                Rematch
                              </span>
                            )}
                          </td>
                          <td className="review-cell">
                            {/* Still to review (a game of the speeds you train with, or over the board). */}
                            {needsReview(g, trainingSpeeds) && (
                              <span className="badge to-review" title="Not reviewed yet: open it for the quick review">
                                To review
                              </span>
                            )}
                            {g.reviewedAt && (
                              <span className="reviewed-check" title={[`Reviewed ${fmtDate(g.reviewedAt)}`, ...momentLessons(g.thinking).map((l) => l.next), g.takeaways?.trim(), g.workOn?.join(', ')].filter(Boolean).join(' — ')}>
                                ✓
                              </span>
                            )}
                            {slipMarks(g)}
                          </td>
                          <td className="small muted hide-sm hide-md">
                            {g.source === 'otb' ? 'OTB' : sourceName(g.source)} · {g.timeClass}
                          </td>
                          <td className="small hide-sm">
                            {/* (Two lines at most: a long name doesn't make the row tall.) */}
                            <span className="clamp2" title={openingOf(g) ?? undefined}>
                              {openingOf(g) ?? ''}
                            </span>
                          </td>
                          <td className="hide-sm">
                            {r && (
                              <span className={`badge wrap prep-badge ${KIND_BADGE[r.kind]}`} title={r.ply !== undefined ? `Move ${Math.floor(r.ply / 2) + 1}` : ''}>
                                {PREP_LABEL[r.kind]}
                                {/* (on a phone the move is in the game: the column is narrow) */}
                                {r.ply !== undefined && r.kind !== 'other-opening' ? <span className="hide-sm"> · m{Math.floor(r.ply / 2) + 1}</span> : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </TableWrap>
                {!shown.length && <Empty>{f.vs ? `No games against “${f.vs}” with these filters.` : 'No games match this search.'}</Empty>}
                {shown.length > limit && (
                  <div style={{ textAlign: 'center', margin: '8px 0' }}>
                    <button onClick={() => setLimit(limit + 200)}>Show more ({shown.length - limit} left)</button>
                  </div>
                )}
                </div>
              </div>

              <div className="grid3">
                <Stat value={summary.games} label="Games" />
                <Stat value={summary.byKind['you-deviated']} label="Forgot prep" hint="Games where you left your repertoire while it had a move for you" />
                <Stat value={summary.byKind['opponent-deviated']} label="They left your prep" hint="Your opponent played a move your repertoire doesn't cover" />
                <Stat value={(summary.avgBookPlies / 2).toFixed(1)} label="Avg moves in book" hint="Full moves played inside your repertoire (games with a matching repertoire)" />
              </div>

              <div className="grid2">
                <div className="panel">
                  <div className="row">
                    <h2 style={{ margin: 0 }}>Where you forget your prep</h2>
                    <span className="spacer" />
                    {pendingApply > 0 && (
                      <button className="small" onClick={applyAll} title="Grade each forgotten move as 'Again' so it comes back for review">
                        Schedule forgotten moves ({pendingApply})
                      </button>
                    )}
                  </div>
                  {applyMsg && <div className="note" style={{ marginTop: 6 }}>{applyMsg}</div>}
                  {summary.forgotten.length === 0 ? (
                    <Empty>No forgotten prep in these games. 💪</Empty>
                  ) : (
                    <TableWrap>
                    <table className="data" style={{ marginTop: 6 }}>
                      <thead>
                        <tr>
                          <th>Position</th>
                          <th>Prep</th>
                          <th>You played</th>
                          <th className="num hide-sm">×</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {summary.forgotten.slice(0, 25).map((f) => (
                          <Fragment key={f.repId + f.key}>
                          <tr>
                            <td className="mono small line-cell">{formatLine(pathOf(f.repId, f.key)) || 'Start'}</td>
                            <td>
                              <b style={{ color: 'var(--mine)' }}>{f.expected.join(', ')}</b>
                            </td>
                            <td>
                              {Object.entries(f.played)
                                .map(([san, n]) => (n > 1 ? `${san} ×${n}` : san))
                                .join(', ')}
                            </td>
                            <td className="num hide-sm">{f.count}</td>
                            <td>
                              <div className="list-actions">
                                <button className="small" onClick={() => drill(f.repId, f.key, Object.keys(f.played))}>
                                  Drill
                                </button>
                                <button
                                  className={`small ${openNote === f.repId + f.key ? 'blue' : ''}`}
                                  title="Read or edit the note on your prepared move"
                                  onClick={() => setOpenNote(openNote === f.repId + f.key ? null : f.repId + f.key)}
                                >
                                  Note
                                </button>
                                <a className="btn small" href={href(`games/${encodeURIComponent(f.gameIds[0])}`)}>
                                  Game
                                </a>
                              </div>
                            </td>
                          </tr>
                          {openNote === f.repId + f.key && (
                            <tr>
                              <td colSpan={5}>
                                {prepAt(f.repId, f.key, Object.keys(f.played)).map((m) => (
                                  <MoveNote key={m.id} id={sourcesOf(m)[0]} san={m.san} compact autoFocus prompt />
                                ))}
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                    </TableWrap>
                  )}
                </div>

                <div className="panel">
                  <h2>Where they left your prep</h2>
                  {summary.surprises.length === 0 ? (
                    <Empty>Your opponents stayed inside your prep.</Empty>
                  ) : (
                    <TableWrap>
                    <table className="data" style={{ marginTop: 6 }}>
                      <thead>
                        <tr>
                          <th>After</th>
                          <th>They played</th>
                          <th className="num hide-sm">×</th>
                          <th className="num">Score</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {summary.surprises.slice(0, 25).map((s) => {
                          const path = pathOf(s.repId, s.key);
                          return (
                            <tr key={s.repId + s.key + s.san}>
                              <td className="mono small line-cell">{formatLine(path) || 'Start'}</td>
                              <td>
                                <b>{s.san}</b>
                              </td>
                              <td className="num hide-sm">{s.count}</td>
                              <td className="num">{Math.round(s.score * 100)}%</td>
                              <td>
                                <button
                                  className="small"
                                  onClick={async () => {
                                    const g = graphOf(s.repId);
                                    if (!g) return;
                                    const line = [...path, s.san];
                                    navigate(`repertoire/${await lineTarget(g.rep.color, line)}`, { line: line.join(' ') });
                                  }}
                                >
                                  Prepare
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </TableWrap>
                  )}
                </div>
              </div>

            </>
          )}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- viewer */

/** "Nov 16" this year, "Nov 16, 2025" before. */
function shortDate(ts: number): string {
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: '2-digit' });
}

