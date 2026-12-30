/**
 * Endgames (the study third): the endgames every player should be able to win or hold, and those from
 * your own games where you let one slip, played against perfect defense — Lichess's tablebase knows
 * every position with up to 7 pieces, so a move that lets the result slip is caught at once, with
 * the moves that would have kept it. Each drill comes back spaced: a clean finish waits longer, a
 * slip brings it back tomorrow. Time here counts as study (endgames) on the Plan tab.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { db } from '../db/db';
import { updateSettings, useSettings } from '../db/settings';
import { AddEndgame } from '../components/AddEndgame';
import { PracticalDrill } from '../components/PracticalDrill';
import { AskFirst, ClockFace, DrillNote, EndgameFrameSettings, LineQuiz, useDrillClock } from '../components/EndgameParts';
import { endgameStats, endgamesMatter, fmtSeconds, noEndgameStats, type EndgameStats } from '../lib/endgameGames';
import { videoTime } from '../lib/endgameInput';
import { PHONE_QUERY, useActivityClock, useMediaQuery, useNow } from '../hooks';
import { Board } from '../components/Board';
import { useBoardScale } from '../components/BoardGrip';
import { BoardBar, BoardMenu, BoardRow, useBoardLayout, type BoardAction, type BoardSteps } from '../components/BoardButtons';
import { BoardControls, StepButtons } from '../components/BoardControls';
import { ACTION_ICONS, BAR_ICONS } from '../components/icons';
import { EndgameAnalysis } from '../components/EndgameAnalysis';
import { MiniBoard } from '../components/MiniBoard';
import { PositionText } from '../components/NoteText';
import { fmtDate, PageHeader } from '../components/ui';
import { ENDGAME_DRILLS, methodChoices, type EndgameDrill } from '../data/endgames';
import { formatLine, keyOf, playUci, type Color } from '../lib/chess';
import { BEST_DEFENSE, clockFor, finished, isDue, timedNow, judgeMove, keepersOf, outcomeOf, pieceCount, rankByDistance, repetitionAfter, REVIEW_DAYS, TB_PIECES, type EndgameProgress, type TbAnswer, type TbMove } from '../lib/endgame';
import { ENDGAME_FAMILIES, familyOf } from '../lib/endgameKind';
import { linesPlayed, saveTry } from '../services/endgameTries';
import { judgeOutcomes, type EndgameTry, type TrySlip } from '../lib/endgameTries';
import { defenseLines } from '../services/engine';
import { chooseReply, onScan, recordTry, saveEndgameNote, scanCutShort, scanGames, scanState, variantOf, type ScanState } from '../services/endgames';
import { plainText, type Variant } from '../lib/endgameVariants';
import { endgameSeries } from '../lib/lessons';
import { seriesNow } from '../services/lessons';
import { holdBackground, probe, TablebaseError } from '../services/tablebase';
import { href, navigate, replaceHash } from '../router';
import { endgameHref, getDrill, keepDrill, type DrillSnapshot } from '../services/exercises';
import { goOn, TodayContinue, TodayNext, useTodayOn } from '../components/TodayCard';
import { openedFromToday } from '../services/fromToday';
import { endNext } from '../lib/endNext';
import { EndgameMark, EndgameOnce } from '../components/WonMarks';
import { FeedbackSheet, FrameBar, SheetMain, useExerciseBoard, type SheetKind } from '../components/ExerciseFrame';
import { sessionEndgameBackHref, sessionHref, skipSessionEndgame, useWinbackSession } from '../services/winbackSession';
import type { PageProps } from '../App';
import { friendlyError } from '../lib/friendlyError';

/** A drill to play: a classic one, a position from your game, or one you added. */
interface Playable {
  id: string;
  title: string;
  fen: string;
  goal: 'win' | 'draw';
  mate?: boolean;
  hint?: string;
  /** From your game: what you played there, and what kept it. */
  game?: NonNullable<EndgameProgress['game']>;
  progress?: EndgameProgress;
  /** More than 7 pieces: against Stockfish, judged by the result. */
  practical?: boolean;
  /** One you added: where it's from, and the moves shown there. */
  custom?: EndgameProgress['custom'];
  /** A classic: its kind, its method (asked before you play it again), whether it's core. */
  group?: string;
  method?: string;
  core?: boolean;
  hard?: boolean;
}

/** To play today: due again, or from your games or added by you and never tried. */
const isUp = (p: Playable, now: number) => isDue(p.progress, now) || (!!(p.game || p.custom) && !p.progress?.tries);

const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
/** Waiting this long for the tablebase's answer, the drill says it's slow. */
const SLOW_MS = 5000;
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');
const goalText = (p: Pick<Playable, 'fen' | 'goal'>) => `${sideName(turnOf(p.fen))} to play and ${p.goal}`;

function fromDrill(d: EndgameDrill, progress?: EndgameProgress): Playable {
  return { id: d.id, title: plainText(d.title), fen: d.fen, goal: d.goal, mate: d.mate, hint: plainText(d.hint), progress, group: d.group, method: d.method, core: d.core, hard: d.hard };
}
function fromGame(p: EndgameProgress): Playable | undefined {
  if (!p.fen || !p.goal || !p.game) return undefined;
  return { id: p.id, title: `Against ${p.game.opponent}, ${fmtDate(p.game.playedAt)}`, fen: p.fen, goal: p.goal, game: p.game, progress: p, practical: p.practical };
}
function fromCustom(p: EndgameProgress): Playable | undefined {
  if (!p.fen || !p.goal || !p.custom) return undefined;
  return { id: p.id, title: p.custom.title, fen: p.fen, goal: p.goal, hint: p.custom.idea, custom: p.custom, progress: p, practical: p.practical };
}

/** Where they're from: the page's filter. */
type From = 'all' | 'games' | 'yours' | 'core';
const FROM: Record<From, [name: string, is: (p: Playable) => boolean]> = {
  all: ['All', () => true],
  games: ['Your games', (p) => !!p.game],
  yours: ['Added', (p) => !!p.custom],
  core: ['Core', (p) => !!p.core],
};
/** The filter, and the kinds opened or closed by hand: as you left them, until the app is closed. */
let left: { from: From; open: Record<string, boolean> } = { from: 'all', open: {} };

/** What happened in your game there, in a few words (the card's tag). */
const KIND_TAG: Record<NonNullable<NonNullable<EndgameProgress['game']>['kind']>, string> = {
  slip: 'Slipped',
  resigned: 'Resigned too soon',
  agreed: 'Drawn too soon',
  conversion: 'Not converted',
  hold: 'Not held',
};

/**
 * The list, or a drill: #/endgames?drill=<id> plays it, picking it up where you were if you'd left it
 * (services/exercises keeps its moves for the session); ?drill=next plays the next one due (with &of=study,
 * not one from your games: those are your games' third, in Win back); ?add=1 adds a position of your own,
 * ?edit=<id> changes one. A drill that's one of today's Win back goes on with that session (Next).
 */
export function EndgamesPage({ route }: PageProps) {
  const rows = useLiveQuery(() => db.endgames.toArray(), []);
  const series = useLiveQuery(async () => endgameSeries(await seriesNow()), []);
  const now = useNow();
  const drillId = route.query.get('drill') ?? undefined;
  // Today's study part: the next one that's study's (not from your games).
  const studyOnly = route.query.get('of') === 'study';
  const solveAgain = useWinbackSession();
  const adding = route.query.get('add') === '1';
  const editId = route.query.get('edit') ?? undefined;
  const scan = useScan();
  // Your new games' endgames are checked whenever you come here (each game once), once the page is up;
  // not on its own if the last check was cut off while it read them.
  const [held, setHeld] = useState(scanCutShort);
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => void scanGames(), 800);
    return () => clearTimeout(t);
  }, [held]);
  const progress = useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows]);
  const fromGames = useMemo(
    () => (rows ?? []).filter((r) => r.source === 'game' && r.fen).map(fromGame).filter((x): x is Playable => !!x).sort((a, b) => b.game!.playedAt - a.game!.playedAt),
    [rows],
  );
  const yours = useMemo(
    () => (rows ?? []).filter((r) => r.source === 'custom').map(fromCustom).filter((x): x is Playable => !!x).sort((a, b) => (b.custom?.addedAt ?? 0) - (a.custom?.addedAt ?? 0)),
    [rows],
  );
  const all = useMemo(() => [...fromGames, ...yours, ...ENDGAME_DRILLS.map((d) => fromDrill(d, progress.get(d.id)))], [fromGames, yours, progress]);
  // Next: what's due (your games' first, then yours), then the classics you haven't done, in order.
  const due = all.filter((p) => isUp(p, now));
  const fresh = all.filter((p) => !p.game && !p.custom && !p.progress?.tries);
  const next = (skip?: string) => [...due, ...fresh].find((p) => p.id !== skip);
  // "The next one": its own address in its place (the list if there's none).
  const nextId = rows && drillId === 'next' ? ((studyOnly ? [...due, ...fresh].find((p) => !p.game) : next())?.id ?? '') : undefined;
  useEffect(() => {
    if (nextId !== undefined) replaceHash(nextId ? endgameHref(nextId) : href('endgames'));
  }, [nextId]);
  const setPlaying = useCallback((p: Playable) => navigate('endgames', { drill: p.id }), []);
  // By kind of ending, wherever a position is from: what's due first, then your games', then yours, then the classics in their order.
  const [view, setView] = useState(left);
  const change = (v: Partial<typeof left>) => setView((left = { ...view, ...v }));
  const { from } = view;
  const families = useMemo(() => {
    const rank = (p: Playable) => (isUp(p, now) ? 0 : p.game ? 1 : p.custom ? 2 : 3);
    const shown = all.filter(FROM[from][1]).sort((a, b) => rank(a) - rank(b));
    return ENDGAME_FAMILIES.map((name) => ({ name, id: `eg-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, items: shown.filter((p) => familyOf(p.fen) === name) })).filter((f) => f.items.length);
  }, [all, from, now]);
  const playing = drillId && drillId !== 'next' ? all.find((p) => p.id === drillId) : undefined;
  // Time here is study (endgames); going over your own games' endgames is part of reviewing your games.
  useActivityClock(playing?.game ? { third: 'games', what: 'review', refId: playing.game.id } : { third: 'study', topic: 'endgames', what: 'endgames' });

  if (!rows || drillId === 'next') return null;
  if (adding || editId)
    return (
      <AddEndgame
        key={editId ?? 'new'}
        editing={editId ? progress.get(editId) : undefined}
        initialFen={route.query.get('fen') ?? undefined}
        onDone={(id) => (id && !editId ? replaceHash(endgameHref(id)) : navigate('endgames'))}
      />
    );
  if (playing) {
    // One of today's Win back (services/winbackSession): Next goes on with it.
    const inSession = !!solveAgain?.endgames.includes(playing.id);
    const back = () => {
      // Left on purpose: nothing to pick up again. (One of Win back's: back to the session once it's played,
      // else to the Games tab, since the session would open this same drill again.)
      keepDrill(null);
      if (inSession) replaceHash(sessionEndgameBackHref(solveAgain!, playing.progress?.lastAt));
      else navigate('endgames');
    };
    const backLabel = inSession ? 'Win back' : 'Endgames';
    const onNext = () => {
      if (inSession) {
        // (Passed over before it was played: the session goes on without it.)
        if ((playing.progress?.lastAt ?? 0) < solveAgain!.startedAt) skipSessionEndgame(playing.id);
        return replaceHash(sessionHref());
      }
      const n = next(playing.id);
      if (n) replaceHash(endgameHref(n.id));
    };
    if (playing.practical)
      return (
        <PracticalDrill
          key={playing.id}
          drill={{ ...playing, url: playing.custom?.url, line: playing.custom?.line, editHref: playing.custom ? href('endgames', { edit: playing.id }) : undefined }}
          onBack={back}
          onNext={onNext}
          hasNext={inSession || !!next(playing.id)}
          inSession={inSession}
          backLabel={backLabel}
        />
      );
    return <Player key={playing.id} drill={playing} onBack={back} onNext={onNext} hasNext={inSession || !!next(playing.id)} inSession={inSession} backLabel={backLabel} />;
  }

  const learned = (ps: Playable[]) => ps.filter((p) => (p.progress?.clean ?? 0) > 0).length;
  const classics = all.filter((p) => !p.game && !p.custom);
  const core = classics.filter((p) => p.core);
  const coreDone = core.length > 0 && learned(core) === core.length;
  const up = next();
  // Nothing due or new: when the first comes back.
  const back = up ? undefined : Math.min(...all.map((p) => p.progress?.due ?? Infinity));
  const upDue = !!up && isUp(up, now);
  const checking = `Checking your games’ endgames…${scan.total ? ` ${scan.done} of ${scan.total}` : ''}${scan.found ? ` · ${scan.found} found` : ''}`;
  return (
    <div className="col endgames-page" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 4 }}>
        <PageHeader
          title="Endgames"
          sub="A short core until you can play it cold, then real endgames: from your games, and positions you add."
          action={
            <a className="btn" href={href('endgames', { add: '1' })}>
              + Add a position
            </a>
          }
        />
        <details className="how-it-works small muted">
          <summary>How it works</summary>
          With 7 pieces or fewer you play against perfect defense from Lichess’s tablebase; with more, against Stockfish at your chosen strength,
          judged by the result. Each comes back later, sooner if it went wrong. Time here counts as study on the <a href={href('plan')}>Plan</a> tab
          (your games’ endgames count as reviewing your games).
          <br />
          <b>From your games</b> of the last six months: with 7 pieces or fewer, where the tablebase says you let a win or a draw slip (or resigned, or
          agreed a draw, too soon); with more, from games the computer has reviewed, where you were clearly winning and didn’t win, or level and lost.
        </details>
      </div>

      <div className="panel eg-hero">
        {up ? (
          <>
            <button className="eg-hero-board" onClick={() => setPlaying(up)} aria-label={`Play ${up.title}`}>
              <Thumb fen={up.fen} />
            </button>
            <div className="col eg-hero-text">
              <span className="eg-kicker">
                {upDue ? (up.game ? 'Up next · from your game' : up.custom ? 'Up next · your position' : 'Up next · due again') : 'Up next · new'}
              </span>
              <h2 style={{ margin: 0 }}>{up.progress?.tries && up.group ? `${up.group}: what’s the result?` : up.title}</h2>
              <GoalChip p={up} />
              {up.game && <span className="muted small">{up.game.kind && up.game.kind !== 'slip' ? KIND_TAG[up.game.kind] : `You played ${up.game.played} there`}.</span>}
              <div className="row eg-hero-actions">
                <button className="primary" onClick={() => setPlaying(up)}>
                  {due.length > 1 ? `Practice ${due.length} due` : 'Play'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="col eg-hero-text">
            <span className="eg-kicker">All caught up</span>
            <h2 style={{ margin: 0 }}>Nothing due</h2>
            <span className="muted small">{Number.isFinite(back) ? `The next one comes back ${fmtDate(back!)}.` : 'Every drill is done.'} Any of them can be played again below.</span>
          </div>
        )}
        <div className="eg-stats">
          <Stat value={`${learned(core)}/${core.length}`} label="core learned" />
          <Stat value={String(due.length)} label="due" warn={due.length > 0} />
          <Stat value={String(fromGames.length)} label="from your games" />
        </div>
      </div>
      {coreDone && (
        <div className="note small">
          <b>Core done.</b> You know the positions you can’t play without; from here they only come back now and then (the gaps grow to a year). Put
          your endgame time into practical endgames: the ones from your games, and positions you add.
        </div>
      )}

      <div className="row eg-from" role="group" aria-label="Where they’re from">
        {(Object.keys(FROM) as From[]).map((k) => (
          <button
            key={k}
            className={`small chip-btn ${from === k ? 'active' : ''} ${k === 'games' && scan.running ? 'eg-checking' : ''}`}
            aria-pressed={from === k}
            onClick={() => change({ from: k })}
            {...(k === 'games' && scan.running && { title: checking, style: { '--p': scan.total ? `${(100 * scan.done) / scan.total}%` : '0%' } as CSSProperties })}
          >
            {FROM[k][0]} <span className="eg-count">{all.filter(FROM[k][1]).length}</span>
          </button>
        ))}
      </div>
      {!scan.running && (scan.error || held) && (
        <div className="row small eg-check">
          <span className="muted">{held ? 'The last check of your games was cut off before it finished, so it waits for you this time.' : <span className="error-text">{scan.error}</span>}</span>
          <button
            className="small"
            onClick={() => {
              setHeld(false);
              void scanGames();
            }}
          >
            {held ? 'Check them now' : 'Try again'}
          </button>
        </div>
      )}
      <div className="col eg-families">
        {families.map((f) => {
          // (Asked for just your games', or yours: they're open. Else the kind you're working on is.)
          const open = view.open[`${from} ${f.id}`] ?? (from !== 'all' || (!!up && f.items.some((x) => x.id === up.id)));
          return (
            <FoldGroup
              key={f.id}
              id={f.id}
              name={f.name}
              items={f.items}
              learned={learned(f.items)}
              due={f.items.filter((p) => isUp(p, now)).length}
              open={open}
              onToggle={() => change({ open: { ...view.open, [`${from} ${f.id}`]: !open } })}
            >
              <DrillCards items={f.items} now={now} onPlay={setPlaying} />
            </FoldGroup>
          );
        })}
        {!families.length && (
          <div className="muted small">
            {from === 'yours' ? (
              <>
                None yet: positions from videos, books and lessons, as a FEN, a Lichess link or set up by hand (<b>+ Add a position</b>).
              </>
            ) : scan.running ? (
              checking
            ) : scan.total ? (
              'Nothing to practice in the games checked.'
            ) : (
              'None yet: they show up here as your games are checked.'
            )}
          </div>
        )}
      </div>

      <a className="panel eg-watch" href={href('watch', series ? { series: series.id } : undefined)}>
        <span className="col">
          <b>{series ? series.name : 'Lessons'}</b>
          <span className="muted small">{series ? 'Your endgame series: each video stops at its positions for you to solve first' : 'Videos that stop at each position for you to solve first'}</span>
        </span>
        <span aria-hidden>›</span>
      </a>
      <EndgameStatsPanel />
      <details className="eg-settings-fold">
        <summary>Settings</summary>
        <EndgameSettings />
      </details>
    </div>
  );
}

/** Do endgames decide your games? From your games with a computer review (the last 300 of three months). */
function EndgameStatsPanel() {
  const settings = useSettings();
  // Once when the page opens (not live: the background review writes to your games every few seconds).
  const [stats, setStats] = useState<EndgameStats>();
  useEffect(() => {
    let off = false;
    void (async () => {
      const since = Date.now() - 90 * 86_400_000;
      const s = noEndgameStats();
      // A few at a time, the newest 1500 at most, counted as they come: reviews are big (a phone can't hold months
      // of them at once), and going through the moves of 300 games in one go held the page up.
      const ids = (await db.games.where('playedAt').aboveOrEqual(since).reverse().primaryKeys()).slice(0, 1500);
      for (let i = 0; i < ids.length && s.analyzed < 300 && !off; i += 25) {
        let until = performance.now() + 8;
        for (const g of await db.games.bulkGet(ids.slice(i, i + 25))) {
          if (s.analyzed >= 300) break;
          if (g?.review?.evals?.length && g.review.complete !== false) endgameStats([g], s);
          if (performance.now() < until) continue;
          await new Promise((r) => setTimeout(r, 0));
          until = performance.now() + 8;
        }
      }
      if (!off) setStats(s);
    })();
    return () => {
      off = true;
    };
  }, []);
  if (!stats || stats.analyzed < 10) return null;
  const dropped = stats.decided + stats.decidedBefore;
  const matter = endgamesMatter(stats);
  return (
    <section className="col eg-section panel" id="eg-stats" style={{ gap: 6 }}>
      <h2 style={{ margin: 0 }}>Do endgames decide your games?</h2>
      <div className="small">
        Of your last {stats.analyzed} games the computer reviewed, {stats.reached} got to an endgame.
        {dropped > 0 && (
          <>
            {' '}
            In the {dropped} you didn’t win where one move cost you the most, it came in the endgame in <b>{stats.decided}</b> (
            {Math.round((100 * stats.decided) / dropped)}%).
          </>
        )}
        {stats.winning > 0 && (
          <>
            {' '}
            You won <b>{stats.converted}</b> of the {stats.winning} endgames where you were clearly winning.
          </>
        )}
      </div>
      <div className="muted small">
        The middlegame always shows the bigger swings, so a small share here is normal (Nate Solon). Studer and Solon both say: study endgames if
        your own games are decided in them.
      </div>
      {matter && settings.studyFocus !== 'endgames' && (
        <div className="row" style={{ gap: 8 }}>
          <span className="small">Endgames cost you points: they’re a good study focus.</span>
          <button className="small" onClick={() => void updateSettings({ studyFocus: 'endgames' })}>
            Make endgames my study focus
          </button>
        </div>
      )}
      {settings.studyFocus === 'endgames' && <div className="muted small">Endgames are your study focus (Plan tab).</div>}
    </section>
  );
}

/** The clock and the practical opponent's strength. */
function EndgameSettings() {
  const s = useSettings();
  if (!s.loaded) return null;
  return (
    <section className="col eg-section" id="eg-settings">
      <label className="check small">
        <input type="checkbox" checked={s.endgameClock} onChange={(e) => void updateSettings({ endgameClock: e.target.checked })} />
        Play drills I know against a clock (after 2 clean finishes in a row: a minute plus 3 seconds a move, more for the long ones)
      </label>
      <label className="field small" style={{ maxWidth: 360 }}>
        <span>How Stockfish defends in practical endgames (more than 7 pieces)</span>
        <select value={s.endgameElo >= BEST_DEFENSE ? BEST_DEFENSE : s.endgameElo} onChange={(e) => void updateSettings({ endgameElo: Number(e.target.value) })}>
          <option value={BEST_DEFENSE}>Its best moves (the most testing)</option>
          {[2400, 2200, 2000, 1800, 1600, 1400].map((e) => (
            <option key={e} value={e}>
              About {e} (small slips, never a hung piece)
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function useScan(): ScanState {
  const [s, setS] = useState(scanState());
  useEffect(() => onScan(setS), []);
  return s;
}

/**
 * The position, small (Black's at the bottom when Black is to play), in a box of its own size (CSS).
 * Only drawn while it's on or near the screen: the page has 50 and more of them, and every one at
 * once was more than a phone's Safari could hold (the page crashed).
 */
const positions = new Map<string, Chess | null>();
function Thumb({ fen, first = false }: { fen: string; first?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(box, first);
  let pos = positions.get(fen);
  if (pos === undefined) {
    const setup = parseFen(fen);
    const p = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
    pos = p?.isOk ? p.value : null;
    positions.set(fen, pos);
  }
  return (
    <span ref={box} className="eg-thumb-box">
      {near && pos && <MiniBoard pos={pos} orientation={turnOf(fen)} size="fill" />}
    </span>
  );
}

/** Whether the element is within a screen or so of what's shown (in the box that scrolls it); `first`: taken to be, until it's looked at. */
function useNearScreen(ref: RefObject<HTMLElement | null>, first: boolean): boolean {
  const [near, setNear] = useState(first);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    // On a phone the app scrolls inside .app, not the window: the margin has to be the scroller's.
    let root: HTMLElement | null = el.parentElement;
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { root, rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return near;
}

/**
 * "White to win", with a dot for the side; once you've played it, only "White to play": the result is
 * yours to say before you move.
 */
function GoalChip({ p }: { p: Pick<Playable, 'fen' | 'goal' | 'mate' | 'progress'> }) {
  const side = turnOf(p.fen);
  return (
    <span className="eg-goal">
      <i className={`eg-side ${side}`} />
      {p.progress?.tries ? `${sideName(side)} to play` : `${sideName(side)} to ${p.goal === 'draw' ? 'draw' : p.mate ? 'mate' : 'win'}`}
    </span>
  );
}

function Stat({ value, label, warn }: { value: string; label: string; warn?: boolean }) {
  return (
    <div className="eg-stat">
      <b className={warn ? 'warn-text' : undefined}>{value}</b>
      <span className="muted small">{label}</span>
    </div>
  );
}

/** A kind of ending, as one line until it's opened: its name, how many are due and learned, its bar. */
function FoldGroup({ id, name, items, learned, due, open, onToggle, children }: { id: string; name: string; items: Playable[]; learned: number; due: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={`col eg-section eg-fold ${open ? 'open' : ''}`} id={id}>
      <button className="eg-fold-head" aria-expanded={open} onClick={onToggle}>
        <SectionHead name={name} items={items} learned={learned}>
          {due > 0 && <span className="badge due">{due} due</span>}
          <span className="eg-fold-chev" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
        </SectionHead>
      </button>
      {open && children}
    </section>
  );
}

function SectionHead({ name, items, learned, children }: { name: string; items: Playable[]; learned: number; children?: ReactNode }) {
  const n = items.length;
  return (
    <div className="eg-section-head">
      <div className="row" style={{ gap: 8 }}>
        <h2 style={{ margin: 0 }}>{name}</h2>
        <span className="spacer" />
        {n > 0 && <span className="muted small">{learned} of {n} learned</span>}
        {children}
      </div>
      {n > 0 && (
        <div className="eg-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={n} aria-valuenow={learned} aria-label={`${name}: ${learned} of ${n} learned`}>
          <div style={{ width: `${(100 * learned) / n}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * The drills, as cards: the position, what to do, and where you are with it: due or new, or how far
 * along the spacing it is (a pip per clean finish in a row, up to the longest wait) and when it's back.
 */
const DrillCards = memo(function DrillCards({ items, now, onPlay }: { items: Playable[]; now: number; onPlay: (p: Playable) => void }) {
  return (
    <div className="eg-cards">
      {items.map((p, i) => {
        const pr = p.progress;
        const tried = !!pr?.tries;
        const due = tried && isDue(pr, now);
        const fresh = !tried;
        const pips = REVIEW_DAYS.length - 1;
        const time = videoTime(p.custom?.url);
        return (
          <button key={p.id} className={`eg-card${due || (fresh && (p.game || p.custom)) ? ' due' : ''}`} onClick={() => onPlay(p)} title={tried ? `${pr!.clean} of ${pr!.tries} clean` : undefined}>
            <span className="eg-thumb">
              {/* (A kind just opened: its first boards come with it, not a moment later.) */}
              <Thumb fen={p.fen} first={i < 6} />
            </span>
            <span className="eg-card-body">
              <span className="eg-card-title">
                {p.title}{' '}
                {p.game && <span className="eg-tag from">Your game</span>} {p.custom && <span className="eg-tag from">Added</span>}{' '}
                {p.core && <span className="eg-tag from">Core</span>} {p.hard && <span className="eg-tag">Hard</span>}{' '}
                {p.practical && <span className="eg-tag practical" title="More than 7 pieces: against Stockfish, judged by the result">Practical</span>}
              </span>
              <GoalChip p={p} />
              {p.game && <span className="muted small">{p.game.kind && p.game.kind !== 'slip' ? KIND_TAG[p.game.kind] : `You played ${p.game.played}`}</span>}
              {p.custom && (
                <span className="muted small">
                  {p.custom.line?.length ? `${p.custom.line.length} moves shown` : 'Your position'}
                  {time ? ` · video at ${time}` : ''}
                </span>
              )}
              <span className="eg-status">
                {due ? (
                  <span className="badge due">Due</span>
                ) : fresh ? (
                  p.game || p.custom ? <span className="badge due">New</span> : <span className="faint small">Not tried yet</span>
                ) : (
                  <>
                    <span className="eg-pips" aria-label={`${Math.min(pr!.step, pips)} of ${pips}`}>
                      {Array.from({ length: pips }, (_, i) => (
                        <i key={i} className={i < pr!.step ? 'on' : ''} />
                      ))}
                    </span>
                    <span className="muted small">{pr!.lastClean ? 'Back' : 'Slipped · back'} {fmtDate(pr!.due ?? now)}</span>
                  </>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}, sameCards);

/** The same cards: drawn again only when one of them changed (each write stamps `modifiedAt`). */
function sameCards(a: { items: Playable[]; now: number; onPlay: unknown }, b: { items: Playable[]; now: number; onPlay: unknown }): boolean {
  return (
    a.now === b.now &&
    a.onPlay === b.onPlay &&
    a.items.length === b.items.length &&
    a.items.every((p, i) => {
      const q = b.items[i];
      return p.id === q.id && p.fen === q.fen && p.title === q.title && p.progress?.modifiedAt === q.progress?.modifiedAt && p.progress?.due === q.progress?.due && p.progress?.tries === q.progress?.tries;
    })
  );
}

/* ------------------------------------------------------------------ player */

interface Ply {
  pos: Chess;
  /** The move that led here (UCI) and its SAN. */
  uci?: string;
  san?: string;
}

type Feedback = { kind: 'info' | 'good' | 'bad' | 'done'; text: string };

const startOf = (fen: string): Chess | undefined => {
  const setup = parseFen(fen);
  if (!setup.isOk) return undefined;
  const pos = Chess.fromSetup(setup.value);
  return pos.isOk && pieceCount(pos.value) <= TB_PIECES && !pos.value.isEnd() ? pos.value : undefined;
};

const repeated = (pos: Chess, hist: Ply[]) => {
  const k = keyOf(pos);
  return hist.filter((p) => keyOf(p.pos) === k).length >= 3;
};
/** The position has been on the board. */
const onBoard = (pos: Chess, hist: Ply[]) => hist.some((p) => keyOf(p.pos) === keyOf(pos));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** "Show me how": the tablebase plays both sides from where you are, a move at a time, like a video. */
interface Demo {
  /** The moves from where you started watching (fetched ahead, one question at a time). */
  plies: Ply[];
  /** How many of them are on the board. */
  at: number;
  playing: boolean;
  /** Where it stops (the drill would be done), once it's known. */
  end?: string;
}
const DEMO_MAX = 60;
const DEMO_STEP_MS = 1200;

const keepersText = (ms: TbMove[]) => `${ms.slice(0, 4).map((m) => m.san).join(', ')}${ms.length > 4 ? '…' : ''}`;

/** Choosing between the textbook position and others like it (a classic drill with `vary`). */
interface Setups {
  textbook: boolean;
  another: () => void;
  toTextbook: () => void;
}

function Player({ drill, onBack, onNext, hasNext, inSession, backLabel = 'Endgames' }: { drill: Playable; onBack: () => void; onNext: () => void; hasNext: boolean; inSession?: boolean; backLabel?: string }) {
  // Where you were in this drill, if you'd left it this session: the same position, your moves on it.
  const [saved] = useState(() => getDrill(drill.id));
  // A classic drill is the textbook position the first time; after that, set up another way (checked
  // with the tablebase), so it's the idea you learn and not one position.
  const classic = drill.game ? undefined : ENDGAME_DRILLS.find((d) => d.id === drill.id && d.vary);
  const keptVariant = saved && saved.fen !== drill.fen ? saved : undefined;
  const [wantVariant, setWantVariant] = useState(() => (saved ? !!keptVariant : !!classic && (drill.progress?.tries ?? 0) > 0));
  const [variant, setVariant] = useState<Variant | null | undefined>(() =>
    keptVariant ? { fen: keptVariant.fen, title: keptVariant.variant?.title ?? drill.title, hint: keptVariant.variant?.hint ?? drill.hint ?? '' } : undefined,
  );
  const [asked, setAsked] = useState(0);
  // A position you added with the moves shown: guess through them first (not when picking up where you were).
  const [quizDone, setQuizDone] = useState(!drill.custom?.line?.length || !!saved);
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (!classic || !wantVariant) return;
    // (The one you were playing: not another until you ask.)
    if (keptVariant && !asked) return;
    const c = new AbortController();
    setVariant(undefined);
    variantOf(classic, c.signal, last.current)
      .then((v) => setVariant(v ?? null))
      .catch((e: Error) => e.name !== 'AbortError' && setVariant(null));
    return () => c.abort();
  }, [classic, wantVariant, asked]);
  const shown = wantVariant && variant ? { ...drill, fen: variant.fen, title: variant.title, hint: variant.hint } : drill;
  last.current = shown.fen;
  const start = useMemo(() => startOf(shown.fen), [shown.fen]);
  const setups: Setups | undefined = classic && {
    textbook: shown.fen === drill.fen,
    another: () => {
      setWantVariant(true);
      setAsked((n) => n + 1);
    },
    toTextbook: () => setWantVariant(false),
  };
  const bar = <FrameBar part={drill.game ? 'games' : 'study'} back={{ label: backLabel, onClick: onBack }} title={`Endgame · ${drill.title}`} tools={hasNext && <button className="small" onClick={onNext}>Next ▸</button>} />;
  if (wantVariant && variant === undefined)
    return (
      <div className="col" style={{ gap: 10 }}>
        {bar}
        <div className="panel muted">Setting up a position like it (checking it with Lichess’s tablebase)…</div>
      </div>
    );
  if (!start)
    return (
      <div className="col" style={{ gap: 10 }}>
        {bar}
        <div className="panel">This position can’t be played here: it isn’t one the tablebase knows (7 pieces or fewer, a legal position not yet over).</div>
      </div>
    );
  if (!quizDone)
    return <LineQuiz start={start} line={drill.custom!.line!} title={drill.title} onDone={() => setQuizDone(true)} onSkip={() => setQuizDone(true)} />;
  return (
    <Drill
      key={shown.fen}
      start={start}
      drill={shown}
      variant={shown.fen !== drill.fen ? { title: shown.title, hint: shown.hint } : undefined}
      baseTitle={drill.title}
      saved={saved?.fen === shown.fen ? saved : undefined}
      setups={setups}
      onBack={onBack}
      onNext={onNext}
      hasNext={hasNext}
      inSession={inSession}
      backLabel={backLabel}
    />
  );
}

/** Your moves from the start, played again (as far as they go). */
function replay(start: Chess, moves: readonly string[]): Ply[] {
  const out: Ply[] = [{ pos: start }];
  for (const uci of moves) {
    const r = playUci(out[out.length - 1].pos, uci);
    if (!r) break;
    out.push({ pos: r.pos, uci: r.uci, san: r.san });
  }
  return out;
}

function Drill({
  start,
  drill,
  variant,
  baseTitle,
  saved,
  setups,
  onBack,
  onNext,
  hasNext,
  inSession,
  backLabel = 'Endgames',
}: {
  start: Chess;
  drill: Playable;
  /** Another setup of a classic: its title and hint (kept with your moves, so it comes back the same). */
  variant?: { title: string; hint?: string };
  baseTitle: string;
  /** Where you were, if you'd left it: your moves, and what had been said and shown. */
  saved?: DrillSnapshot;
  setups?: Setups;
  onBack: () => void;
  onNext: () => void;
  hasNext: boolean;
  /** One of today's Win back: Next goes on with that session. */
  inSession?: boolean;
  /** The way back's name: Endgames, or Win back for one of its endgames. */
  backLabel?: string;
}) {
  // You play the side to move in the drill's position.
  const you = start.turn;
  const settings = useSettings();
  // Played before (and not picked up where you were): say the result, and for a classic the method,
  // before your first move.
  // (Left before you said it: asked again, not told.)
  const [asked, setAsked] = useState(() => (saved ? !saved.unasked : !(drill.progress?.tries ?? 0)));
  const [choices] = useState(() => {
    const d = ENDGAME_DRILLS.find((x) => x.id === drill.id);
    return d ? { right: d.method, choices: methodChoices(d) } : undefined;
  });
  const [line, setLine] = useState<Ply[]>(() => (saved ? replay(start, saved.moves) : [{ pos: start }]));
  // The tablebase's answer for a position you're to move in.
  const [answer, setAnswer] = useState<{ fen: string; tb: TbAnswer }>();
  const [feedback, setFeedback] = useState<Feedback>(() => saved?.feedback ?? { kind: 'info', text: goalText(drill) + '.' });
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null);
  const [slipped, setSlipped] = useState<{ keepers: TbMove[] } | undefined>(() => (saved?.slipped ? { keepers: saved.slipped } : undefined));
  const [helped, setHelped] = useState(!!saved?.helped);
  const [hint, setHint] = useState(!!saved?.hint);
  const [arrow, setArrow] = useState<string | undefined>(saved?.arrow);
  const [over, setOver] = useState(!!saved?.over);
  const [gaveUp, setGaveUp] = useState(!!saved?.gaveUp);
  const [demo, setDemo] = useState<Demo>();
  // The analysis board, over the drill (which waits where it was).
  const [analysis, setAnalysis] = useState(false);
  const [error, setError] = useState<{ message: string; retryAt?: number }>();
  // Bumped to ask the tablebase again.
  const [attempt, setAttempt] = useState(0);
  // Slips on the way, and whether you had help (a move shown, or watched it played): either way the try
  // isn't clean. Help counts until you leave the drill, Start again included.
  const slips = useRef(saved?.slips ?? 0);
  const help = useRef(!!saved?.help);
  // Tried again from the analysis board once the drill was done: practice, not recorded.
  const practice = useRef(false);
  // The moves you took back in this try, judged as you played them (kept with the try: its Review tab).
  const slipLog = useRef<TrySlip[]>([]);
  // The try just kept (opened first in the analysis board's Review tab).
  const [lastTry, setLastTry] = useState<string>();
  // The lines played so far, so the other side plays another one this time; those of this visit started again before their end too.
  const dropped = useRef<Pick<EndgameTry, 'fen' | 'you' | 'moves'>[]>([]);
  const lines = useRef<Promise<ReadonlyMap<string, number>>>(undefined);
  const readLines = () => {
    lines.current = linesPlayed(drill.id, dropped.current).catch(() => new Map());
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(readLines, [drill.id]);
  const ctrl = useRef<AbortController>(undefined);
  const phone = useMediaQuery(PHONE_QUERY);
  const layout = useBoardLayout();
  const boardSize = useBoardScale('endgames');
  // A computer: the board as big as the window allows, the side column right beside it.
  const exerciseBoard = useExerciseBoard();
  // Today's study, for the hand-off once a drill is over (lib/endNext).
  // (An endgame from your own games belongs to your games' part of the day; the rest to study.)
  const part = drill.game ? 'games' : 'study';
  const today = useTodayOn(part);
  const [fromToday] = useState(() => openedFromToday(window.location.hash));
  // Kept as you go, so leaving (another tab, the app in the background) and coming back opens it where you were.
  useEffect(() => {
    keepDrill({
      id: drill.id,
      title: baseTitle,
      fen: drill.fen,
      variant,
      moves: line.slice(1).map((p) => p.uci!),
      slipped: slipped?.keepers,
      over,
      gaveUp,
      feedback,
      slips: slips.current,
      help: help.current,
      helped,
      hint,
      arrow,
      unasked: !asked,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line, slipped, over, gaveUp, feedback, helped, hint, arrow, asked]);
  useEffect(() => {
    const c = new AbortController();
    ctrl.current = c;
    // The check of your games waits while you play.
    const release = holdBackground();
    return () => {
      c.abort();
      release();
    };
  }, []);

  // On the board: your game so far, and while watching, the moves played for you since.
  const shown = demo ? [...line, ...demo.plies.slice(0, demo.at)] : line;
  const cur = shown[shown.length - 1];
  const fen = useMemo(() => makeFen(cur.pos.toSetup()), [cur]);
  const tb = answer?.fen === fen ? answer.tb : undefined;
  const yourTurn = cur.pos.turn === you;
  const playing = asked && !over && !slipped && !demo && !analysis;
  // Waiting for the tablebase: your position's answer, or their reply.
  const waiting = playing && !error && (!yourTurn || !tb);
  // Against the clock once you know it (2 clean in a row); a drill picked up again isn't timed.
  const late = useRef(false);
  const clock = useDrillClock(settings.endgameClock && timedNow(drill.progress) && !saved, playing && !waiting && yourTurn, clockFor({ hard: drill.hard }));
  useEffect(() => {
    if (!clock.out || over) return;
    late.current = true;
    setFeedback({ kind: 'bad', text: 'Out of time. Play on, but it comes back tomorrow.' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock.out]);
  // Waiting this long for the tablebase: say it's slow, so the drill doesn't look frozen.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waiting, fen]);
  const yourMoves = line.filter((_, i) => i > 0 && line[i - 1].pos.turn === you).length;
  const ends = (pos: Chess, hist: Ply[], promoted?: string) =>
    finished({ pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: hist.filter((_, i) => i > 0 && hist[i - 1].pos.turn === you).length, promoted, repeated: repeated(pos, hist) });

  const failed = (e: unknown) => {
    if ((e as Error).name === 'AbortError') return;
    setError({ message: friendlyError(e, 'Lichess’s tablebase'), retryAt: e instanceof TablebaseError ? e.retryAt : undefined });
  };
  const retry = () => {
    setError(undefined);
    setAttempt((a) => a + 1);
  };
  // Lichess asked to wait: ask again once it's time (counting down meanwhile).
  const [, tick] = useState(0);
  useEffect(() => {
    if (!error?.retryAt) return;
    const t = setTimeout(retry, Math.max(0, error.retryAt - Date.now()));
    const every = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      clearTimeout(t);
      clearInterval(every);
    };
  }, [error]);

  // Your turn: the tablebase's answer for the position.
  useEffect(() => {
    if (!playing || !yourTurn || tb) return;
    let off = false;
    probe(fen, ctrl.current?.signal).then(
      (a) => {
        if (off) return;
        setAnswer({ fen, tb: a });
        // A position from your game may have changed in meaning (never, but just in case): say what it is.
        const o = outcomeOf(a.category);
        if (line.length === 1 && o && o !== drill.goal) setFeedback({ kind: 'info', text: `${goalText(drill)} (the tablebase says it's a ${o} now).` });
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, playing, yourTurn, attempt]);

  // Stockfish loaded while you think about your first move, for the replies it has a say in (services/endgames strongestDefense).
  useEffect(() => {
    if (playing && pieceCount(line[0].pos) > 5) void defenseLines(makeFen(line[0].pos.toSetup()), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, attempt]);

  // Their turn: the best defense (of equally good moves, the hardest for you), after a moment.
  useEffect(() => {
    if (!playing || yourTurn) return;
    let off = false;
    const signal = ctrl.current?.signal;
    // (A mate has its pieces somewhere else each time, and nearly every move wins: no lines to it.)
    const choose = async () => chooseReply(cur.pos, drill.goal, { ends: (p) => !!ends(p, [...line, { pos: p }]), again: (p) => onBoard(p, line), played: drill.mate ? undefined : await lines.current, signal });
    Promise.all([choose(), sleep(350)]).then(
      ([reply]) => {
        if (off) return;
        const r = reply && playUci(cur.pos, reply.move.uci);
        if (!r) return setError({ message: 'The tablebase has no reply here.' });
        const after = [...line, { pos: r.pos, uci: r.uci, san: r.san }];
        setLine(after);
        if (reply.after) setAnswer({ fen: makeFen(r.pos.toSetup()), tb: reply.after });
        const d = ends(r.pos, after);
        if (d) finish(d, undefined, after);
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, playing, yourTurn, attempt]);

  // Watching: the next move, asked ahead of the one on the board — yours the tablebase's best that keeps
  // the goal, theirs its best defense — until the drill would be done.
  useEffect(() => {
    if (!demo || demo.end !== undefined || analysis) return;
    let off = false;
    const hist = [...line, ...demo.plies];
    const pos = hist[hist.length - 1].pos;
    const mine = pos.turn === you;
    const next = async () => {
      // Theirs: the same defense as in the drill.
      if (!mine) return (await chooseReply(pos, drill.goal, { ends: (p) => !!ends(p, [...hist, { pos: p }]), again: (p) => onBoard(p, hist), signal: ctrl.current?.signal }))?.move;
      const a = await probe(makeFen(pos.toSetup()), ctrl.current?.signal);
      return keepersOf(a, drill.goal)[0] ?? a.moves[0];
    };
    next().then(
      (m) => {
        if (off) return;
        const r = m && playUci(pos, m.uci);
        if (!r) return setDemo((d) => d && { ...d, end: '' });
        const ply: Ply = { pos: r.pos, uci: r.uci, san: r.san };
        const all = [...hist, ply];
        const end = ends(r.pos, all, mine && r.uci.length === 5 ? r.uci : undefined) ?? (demo.plies.length + 1 >= DEMO_MAX ? '' : undefined);
        setDemo((d) => d && { ...d, plies: [...d.plies, ply], end });
      },
      (e) => !off && failed(e),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo?.plies.length, demo?.end, !!demo, attempt, analysis]);
  // …and played on the board, a move every so often while it's playing. (Not on every move fetched
  // ahead: that would start the wait again each time, and nothing would play until the whole line was in.)
  const nextReady = !!demo && demo.at < demo.plies.length;
  useEffect(() => {
    if (!demo?.playing || !nextReady) return;
    const t = setTimeout(() => setDemo((d) => d && { ...d, at: d.at + 1 }), demo.at === 0 ? 400 : DEMO_STEP_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo?.playing, demo?.at, nextReady]);

  const watch = () => {
    help.current = true;
    if (!over) setHelped(true);
    // From before a slip, if you'd just slipped.
    if (slipped) setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    setArrow(undefined);
    setError(undefined);
    // The idea in words, beside the moves.
    setHint(true);
    setDemo({ plies: [], at: 0, playing: true });
  };
  const stopWatching = () => {
    setDemo(undefined);
    setError(undefined);
    // Given up: a fresh try from the start. Otherwise on from where you started watching.
    if (over) restart();
    else setFeedback({ kind: 'info', text: `${goalText(drill)}. Your move, from where you started watching.` });
  };
  const analyse = () => {
    // Before it's done, it's help like Show me how.
    if (!over) {
      help.current = true;
      setHelped(true);
    }
    setDemo((d) => d && { ...d, playing: false });
    setAnalysis(true);
  };
  const step = (by: number) => setDemo((d) => d && { ...d, playing: false, at: Math.max(0, Math.min(d.plies.length, d.at + by)) });

  const finish = (text: string, tail?: string, final: Ply[] = line) => {
    setOver(true);
    if (practice.current) return setFeedback({ kind: 'done', text: `${text} (Practice from the analysis board: the drill’s result stands.)` });
    const ok = slips.current === 0 && !help.current && !tail && !late.current;
    void recordTry(drill.id, ok, drill.progress);
    // Kept for its review: your moves, and the ones you took back.
    void saveTry({
      drillId: drill.id,
      title: drill.title,
      fen: makeFen(start.toSetup()),
      you,
      goal: drill.goal,
      moves: final.slice(1).map((p) => p.uci!),
      at: Date.now(),
      result: tail ? 'given up' : 'done',
      slips: slipLog.current.slice(),
      marks: {},
    }).then(setLastTry);
    setFeedback({
      kind: 'done',
      text: `${text} ${
        tail ??
        (ok
          ? 'Clean. It comes back in a while to make sure it sticks.'
          : slips.current
            ? 'You slipped on the way (or got the result wrong first), so it comes back tomorrow.'
            : late.current
              ? 'You ran out of time, so it comes back tomorrow.'
              : 'You had help, so it comes back tomorrow.')
      }`,
    });
  };

  /**
   * Winning: how far your move left mate (DTM, half-moves), against the fastest of the moves that
   * win; with 6 or 7 pieces there's no DTM, so DTZ (half-moves to the next capture or pawn move).
   */
  const distanceNote = (move: TbMove | undefined, keepers: TbMove[]): string => {
    if (drill.goal !== 'win' || !move) return '';
    const r = rankByDistance(keepers, 'win');
    const d = r.by && move[r.by];
    if (!r.by || d === null || d === undefined) return '';
    const mine = Math.abs(d);
    const best = Math.abs(r.best[0][r.by] ?? 0);
    const name = r.by === 'dtm' ? 'DTM' : 'DTZ';
    if (keepers.length === 1) return ` ${name} ${mine}.`;
    const word = r.by === 'dtm' ? 'fastest' : 'lowest';
    return mine <= best ? ` ${name} ${mine}, the ${word}.` : ` ${name} ${mine} (the ${word} was ${best}).`;
  };

  const onMove = (uci: string) => {
    if (!tb || waiting || !playing || !yourTurn) return;
    const played = playUci(cur.pos, uci);
    if (!played) return;
    const j = judgeMove(tb, played.uci, drill.goal);
    const next = [...line, { pos: played.pos, uci: played.uci, san: played.san }];
    setLine(next);
    setArrow(undefined);
    clock.add();
    if (!j.ok) {
      slips.current++;
      const had = outcomeOf(tb.category) ?? drill.goal;
      const judged = j.now ? judgeOutcomes(had, j.now) : undefined;
      slipLog.current.push({ at: line.length - 1, uci: played.uci, mark: { ...(judged?.judgement ? judged : { judgement: 'mistake', loss: 50 }), best: j.keepers[0]?.uci, had, left: j.now } });
      setFlash('bad');
      setSlipped({ keepers: j.keepers });
      // (The tablebase knows the halfmove clock: a win that's no longer in time is a draw.)
      const fifty = j.move?.category === 'blessed-loss';
      const now = j.move?.stalemate
        ? 'it’s stalemate, a draw'
        : j.now
        ? j.now === 'loss'
          ? 'it loses'
          : j.now === 'draw'
            ? fifty
              ? 'it’s only a draw (the 50-move rule: no capture or pawn move for 50 moves runs out before you get there)'
              : 'it’s only a draw'
            : 'still a win'
        : 'the tablebase can’t say';
      setFeedback({
        kind: 'bad',
        text: `${played.san} lets it slip: ${now} now. ${j.keepers.length ? `What kept the ${drill.goal}: ${keepersText(j.keepers)}.` : ''} Take it back and try again.`,
      });
      return;
    }
    // Winning, every move has to get somewhere: a position a third time is a draw.
    const before = line.map((p) => p.pos);
    const rep = drill.goal === 'win' ? repetitionAfter(played.pos, before) : undefined;
    if (rep && rep.kind !== 'second') {
      slips.current++;
      setFlash('bad');
      // What keeps the win without repeating, the tablebase's quickest first.
      const onward = j.keepers.filter((m) => {
        const r = playUci(cur.pos, m.uci);
        const again = r && repetitionAfter(r.pos, before);
        return r && (!again || again.kind === 'second');
      });
      setSlipped({ keepers: onward });
      slipLog.current.push({ at: line.length - 1, uci: played.uci, mark: { judgement: 'mistake', loss: 50, best: onward[0]?.uci } });
      const why = rep.kind === 'third' ? 'the same position a third time is a draw' : `they’d answer ${rep.reply}, the same position a third time, and that’s a draw`;
      setFeedback({
        kind: 'bad',
        text: `${played.san} lets it slip: ${why}. ${onward.length ? `What keeps the win without repeating: ${keepersText(onward)}.` : ''} Take it back and try again.`,
      });
      return;
    }
    setFlash('good');
    setTimeout(() => setFlash(null), 350);
    const doneText = finished({ pos: played.pos, you, goal: drill.goal, mateOnly: drill.mate, yourMoves: yourMoves + 1, promoted: uci.length === 5 ? uci : undefined, repeated: repeated(played.pos, next) });
    if (doneText) return finish(doneText, undefined, next);
    const kept = j.keepers.length === 1 ? `${played.san}: the only move that keeps it.` : `${played.san} keeps it`;
    setFeedback({
      kind: 'good',
      text: rep
        ? `${kept.replace(/\.$/, '')}, but this position has been on the board before. A third time is a draw, so find a way forward.`
        : `${j.keepers.length === 1 ? kept : `${kept}.`}${distanceNote(j.move, j.keepers)}`,
    });
  };

  const takeBack = () => {
    // Back to your move before the slip.
    setLine(line.slice(0, -1));
    setSlipped(undefined);
    setFlash(null);
    setError(undefined);
    setFeedback({ kind: 'info', text: `${goalText(drill)}. Try another move.` });
  };
  const restart = () => {
    // (Over: it's kept already, see finish.)
    if (!over && line.length > 2) dropped.current.push({ fen: makeFen(start.toSetup()), you, moves: line.slice(1).map((p) => p.uci!) });
    readLines();
    setLine([{ pos: start }]);
    setSlipped(undefined);
    setOver(false);
    setGaveUp(false);
    setDemo(undefined);
    setArrow(undefined);
    setFlash(null);
    setError(undefined);
    slips.current = 0;
    slipLog.current = [];
    late.current = false;
    clock.reset();
    practice.current = false;
    setHelped(help.current);
    setFeedback({ kind: 'info', text: goalText(drill) + '.' });
  };
  // From the analysis board: on from the position on its board (your moves there, from the start).
  const tryFrom = (moves: string[]) => {
    if (over) practice.current = true;
    else {
      help.current = true;
      setHelped(true);
    }
    setLine(replay(start, moves));
    setSlipped(undefined);
    setOver(false);
    setGaveUp(false);
    setDemo(undefined);
    setArrow(undefined);
    setFlash(null);
    setError(undefined);
    setFeedback({ kind: 'info', text: `${goalText(drill)}. Your move, from the analysis board’s position.` });
    setAnalysis(false);
  };
  const showMove = () => {
    const best = tb && keepersOf(tb, drill.goal)[0];
    if (!best) return;
    help.current = true;
    setHelped(true);
    setArrow(best.uci);
  };
  const giveUp = () => {
    setGaveUp(true);
    // What kept it where you stopped (before the slip, if you'd just slipped).
    const here = slipped ? slipped.keepers : yourTurn && tb ? keepersOf(tb, drill.goal) : [];
    const kept = slipped ? line.slice(0, -1) : line;
    if (slipped) setLine(kept);
    setSlipped(undefined);
    setFlash(null);
    if (here[0]) setArrow(here[0].uci);
    finish(here.length ? `What kept the ${drill.goal} here: ${keepersText(here)}.` : 'Given up.', 'It comes back tomorrow.', kept);
  };

  // From your game, what kept it is the answer: shown once you're done (or had a move shown).
  const revealed = over || helped;
  const sans = shown.slice(1).map((p) => p.san!);
  // Watch from where you are: your move (or your move before a slip), the drill not yet done (or given up).
  const canWatch = !demo && (!over || gaveUp) && (slipped ? true : yourTurn) && !cur.pos.isEnd();
  const demoDone = !!demo && demo.end !== undefined && demo.at >= demo.plies.length;
  const startPly = (start.fullmoves - 1) * 2 + (start.turn === 'black' ? 1 : 0);
  const waitSecs = error?.retryAt ? Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000)) : 0;
  const slippedHere = !!slipped && !over && !demo;
  if (analysis)
    return (
      <EndgameAnalysis
        title={drill.title}
        start={start}
        // Your try (and the tablebase's moves, if you were watching), as far as the board had got.
        moves={shown.slice(1).map((p, i) => ({ uci: p.uci!, tag: i < line.length - 1 ? 'mine' : 'solution' }))}
        slip={!!slipped && !demo}
        orientation={you}
        startPly={startPly}
        gameMove={drill.game?.played}
        backLabel={slippedHere ? 'Try again' : over ? 'Back' : 'Back to the drill'}
        onClose={() => {
          // After a slip you've seen why: your move again.
          if (slippedHere) takeBack();
          setAnalysis(false);
        }}
        tryFrom={{ goal: drill.goal, onTry: tryFrom }}
        review={{ drillId: drill.id, tryId: lastTry, open: over && !practice.current && !slippedHere }}
      />
    );
  const boardEl = (
    <Board
      pos={cur.pos}
      orientation={you}
      interactive={playing && !waiting && !!tb && yourTurn}
      lastMove={cur.uci}
      onMove={onMove}
      flash={flash}
      arrows={arrow ? [{ uci: arrow, brush: 'green' }] : undefined}
    />
  );
  const gameNote = drill.game && (
    <>
      {drill.game.kind === 'resigned' ? (
        <>In the game you resigned here</>
      ) : drill.game.kind === 'agreed' ? (
        <>In the game a draw was agreed here</>
      ) : (
        <>
          In the game you played <span className="nowrap"><b>{drill.game.played}</b> <EndgameMark e={drill} /></span> here
        </>
      )}
      {drill.game.clock !== undefined ? <>, with {fmtSeconds(drill.game.clock)} on your clock</> : null}
      {revealed && drill.game.best.length ? <>; what kept it: {drill.game.best.slice(0, 4).join(', ')}{drill.game.best.length > 4 ? '…' : ''}</> : null}
      . <a href={href(`games/${encodeURIComponent(drill.game.id)}`, { ply: String(drill.game.ply) })}>Open the game</a>
    </>
  );
  const askEl = !asked && (
    <AskFirst
      side={you}
      goal={drill.goal}
      method={choices}
      onDone={(a) => {
        if (!a.ok) slips.current++;
        setAsked(true);
        setFeedback({ kind: a.ok ? 'good' : 'bad', text: `${a.text} ${goalText(drill)}.` });
      }}
    />
  );
  const noteEl = asked && drill.progress?.note && !over && <div className="note small">Your note from last time: <PositionText text={drill.progress.note} pos={start} orientation={you} /></div>;
  const onceEl = over && !demo && !gaveUp && drill.game && <EndgameOnce e={drill} />;
  const writeNoteEl = over && !demo && drill.game && (
    <DrillNote initial={drill.progress?.note} prompt="What went wrong in the game, and what’s the plan here?" onSave={(t) => saveEndgameNote(drill.id, t)} />
  );
  const sourceEl = drill.custom?.url && (
    <a href={drill.custom.url} target="_blank" rel="noreferrer">
      Where it’s from{videoTime(drill.custom.url) ? ` (${videoTime(drill.custom.url)})` : ''}
    </a>
  );
  // Until you've said the result: the kind of endgame, not its name (names give the method away).
  const titleShown = asked ? drill.title : drill.group ? `${drill.group}: what’s the result?` : 'What’s the result?';
  // What to do and how it went, as the frame's feedback sheet says it (below): first the result to say, then the
  // tablebase showing how, or how your moves went.
  const sayKind: SheetKind = !asked || demo ? 'info' : feedback.kind === 'bad' ? 'bad' : feedback.kind === 'done' || feedback.kind === 'good' ? 'good' : 'info';
  const feedbackEl = !asked
    ? askEl
    : demo
      ? demoDone
        ? `${demo.end || 'That’s the idea.'} Now try it yourself.`
        : `The tablebase plays both sides from where you were${demo.at ? ` (move ${demo.at} of ${demo.end !== undefined ? demo.plies.length : `${demo.plies.length}…`})` : ''}. Watch how it’s done.`
      : feedback.text;
  const errorEl = error && (
    <div className="error small row" style={{ gap: 8 }}>
      <span>{error.retryAt ? `Lichess’s tablebase asked to slow down. Trying again in ${waitSecs} s.` : error.message}</span>
      {!error.retryAt && (
        <button className="small" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
  const waitingEl = (waiting || (demo && !error && demo.end === undefined && demo.at >= demo.plies.length)) && (
    <div className="muted small">
      {yourTurn || demo ? 'Asking Lichess’s tablebase…' : `${sideName(you === 'white' ? 'black' : 'white')} is replying (asking Lichess’s tablebase)…`}
      {slow && ' It’s slow to answer right now.'}
    </div>
  );
  const lineEl = sans.length > 0 && <div className="mono small">{formatLine(sans, startPly)}</div>;
  const hintEl = hint && drill.hint && <div className="note small">{drill.hint}</div>;
  const helpedEl = helped && !over && !demo && <div className="muted small">With help, this try won't count as clean.</div>;
  // Watching: play or pause, and back to your own moves (back and on are the arrows under the board).
  const demoButtons = demo && (
    <>
      <button
        className="small"
        onClick={() => setDemo((d) => d && { ...d, playing: !d.playing, at: !d.playing && demoDone ? 0 : d.at })}
        title={demo.playing ? 'Pause' : 'Play'}
      >
        {demo.playing ? '❚❚ Pause' : demoDone ? '▶ Again' : '▶ Play'}
      </button>
      <button className={`small ${demoDone ? 'primary' : ''}`} onClick={stopWatching}>
        Try it yourself
      </button>
    </>
  );
  // The analysis board: why a move let it slip (it's not clean already), going over it once it's done,
  // or help on the way. After a slip or at the end it's beside the main button, not in Help.
  const analysisUpFront = (slippedHere || over) && !demo;
  const analysisButton = (
    <button
      key="analysis"
      // (On a phone up front it's the size of the buttons beside it.)
      className={phone && analysisUpFront ? '' : 'small'}
      onClick={analyse}
      title={`Move for both sides, with the tablebase's verdict on every move and Stockfish's lines${over || slippedHere ? '' : " (then it isn't clean)"}`}
    >
      {slippedHere ? 'See why' : over ? 'Go over it' : 'Analysis board'}
    </button>
  );
  // Help (it isn't clean then): an arrow, the idea in words, the tablebase playing it, the analysis board.
  const helpButtons = [
    playing && (
      <button key="move" className="small" onClick={showMove} disabled={!tb || waiting} title="An arrow for a move that keeps it (then it isn't clean)">
        Show a move
      </button>
    ),
    drill.hint && !hint && (
      <button key="hint" className="small" onClick={() => setHint(true)}>
        Hint
      </button>
    ),
    canWatch && (
      <button key="watch" className="small" onClick={watch} disabled={!!error} title="The tablebase plays both sides from here, a move at a time (then it isn't clean)">
        Show me how
      </button>
    ),
    !analysisUpFront && analysisButton,
  ];
  // The rest: on to the next drill (once it's over, Next is the main button), stop, from the top, another setup.
  const moreButtons = [
    !over && !demo && hasNext && (
      <button key="skip" className="small ghost" onClick={onNext} title="Leave this one for now and play the next drill">
        Next drill
      </button>
    ),
    !over && !demo && (
      <button key="give-up" className="small ghost" onClick={giveUp} title="Stop here and see what keeps it (it comes back tomorrow)">
        Give up
      </button>
    ),
    <button key="restart" className="small ghost" onClick={restart}>
      Start again
    </button>,
    setups && (
      <button key="another" className="small ghost" onClick={setups.another} title="The same idea with the pieces elsewhere (checked with the tablebase)">
        Another position
      </button>
    ),
    setups && !setups.textbook && (
      <button key="textbook" className="small ghost" onClick={setups.toTextbook}>
        Textbook position
      </button>
    ),
    drill.custom && (
      <a key="edit" className="btn small ghost" href={href('endgames', { edit: drill.id })}>
        Edit the position
      </a>
    ),
  ];

  // Over: one button on. Opened from Today, today's next step, as at every exercise's end; from the list, the next drill.
  const handOn = over && !demo && endNext({ fromToday, hasOwn: hasNext, inSession, partDone: today?.partDone }) === 'today';
  const todayEnd = handOn && <TodayNext after={part} className="pz-part-done" />;
  // The same buttons for a phone's layout (Settings → Board): the one that matters now (Take back after a slip, Next or
  // today's next step at the end), See why / Go over it, Help (a menu) at the far end, and ⋯ for the rest; watching it played,
  // back and on with Play / Pause and Try it yourself.
  const togglePlay = () => setDemo((d) => d && { ...d, playing: !d.playing, at: !d.playing && demoDone ? 0 : d.at });
  const demoSteps: BoardSteps | undefined = demo && { back: () => step(-1), forward: () => step(1), canBack: !!demo.at, canForward: demo.at < demo.plies.length };
  const phoneActions: (BoardAction | false | undefined)[] = demo
    ? [
        { id: 'try', label: 'Try it yourself', short: 'Try it', icon: BAR_ICONS.next, primary: demoDone, onClick: stopWatching },
        { id: 'play', label: demo.playing ? 'Pause' : demoDone ? 'Play it again' : 'Play', short: demo.playing ? 'Pause' : demoDone ? 'Again' : 'Play', icon: demo.playing ? ACTION_ICONS.pause : ACTION_ICONS.play, onClick: togglePlay },
      ]
    : [
        slipped && !over
          ? { id: 'takeback', label: 'Take back', icon: ACTION_ICONS.takeBack, primary: true, onClick: takeBack }
          : handOn
          ? today && { id: 'continue', label: `${today.label}${today.next ? ' →' : ''}`, short: today.next ? 'Continue' : 'Home', icon: BAR_ICONS.next, primary: true, onClick: () => goOn(today) }
          : over
          ? { id: 'next', label: 'Next', icon: BAR_ICONS.next, primary: true, onClick: onNext }
          : undefined,
        analysisUpFront && { id: 'analysis', label: slippedHere ? 'See why' : 'Go over it', icon: ACTION_ICONS.analysis, onClick: analyse },
      ];
  const helpAction: BoardAction | false = helpButtons.some(Boolean) && {
    id: 'help',
    label: 'Help',
    icon: BAR_ICONS.hint,
    side: true,
    render: (style) => (
      <BoardMenu style={style} label="Help" icon={BAR_ICONS.hint}>
        {helpButtons}
      </BoardMenu>
    ),
  };
  const moreMenu = !demo && moreButtons;

  // The frame's bar, the same on every exercise screen: the way back, the drill, its clock, the day's parts with
  // Study lit, ⚙.
  const frameBar = (
    <FrameBar
      part={part}
      back={{ label: backLabel, onClick: onBack, title: backLabel === 'Endgames' ? 'Back to the endgames' : `Back to ${backLabel}` }}
      title={`Endgame · ${titleShown}`}
      extras={<ClockFace clock={clock} running={playing && !waiting && yourTurn} />}
      settings={<EndgameFrameSettings />}
    />
  );
  // Phones: one screen, like a puzzle: the frame's bar on top, the board as big as the screen allows, the moves so far under it (with the buttons at their end in the compact layout),
  // what's happening in a box under that which scrolls on its own, and in the bottom-bar layouts the buttons
  // at the foot.
  if (phone)
    return (
      <div className="col puzzles phone endgame-drill">
        <div className="pz-live">
          {frameBar}
          <div className={`puzzle-phone endgame-phone bb-${layout}`}>
            <div className="pp-board" ref={boardSize.boardRef} style={{ '--board-scale': boardSize.scale } as CSSProperties}>
              {boardEl}
            </div>
            {boardSize.grip}
            <BoardRow
              layout={layout}
              line={sans.length ? formatLine(sans, startPly) : <span className="muted">No moves yet</span>}
              steps={demoSteps}
              actions={[...phoneActions, helpAction]}
              menu={moreMenu}
            />
            {/* The frame's feedback sheet: what's happening, and in Compact the main button of the moment at its foot. */}
            <FeedbackSheet kind={sayKind} say={feedbackEl} bodyClass="pp-info" main={layout === 'compact' && <SheetMain actions={phoneActions} />}>
              {errorEl}
              {waitingEl}
              {hintEl}
              {noteEl}
              {asked && gameNote && <div className="muted small">{gameNote}</div>}
              {sourceEl && <div className="small">{sourceEl}</div>}
              {helpedEl}
              {onceEl}
              {writeNoteEl}
              {todayEnd}
            </FeedbackSheet>
            {layout !== 'compact' && <BoardBar layout={layout} steps={demoSteps} actions={[...phoneActions, helpAction]} menu={moreMenu} />}
          </div>
        </div>
      </div>
    );

  return (
    <div className="col endgame-frame" style={{ gap: 8 }}>
      {frameBar}
    <div className="board-layout endgame-layout ex-layout" ref={exerciseBoard}>
      <div className="board-col col">{boardEl}</div>
      <div className="col endgame-side frame-side" style={{ gap: 10 }}>
        <div className="panel col" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{titleShown}</h2>
          {asked && (
            <div className="muted small">
              {goalText(drill)}. The other side defends perfectly.{gameNote && <> {gameNote}</>}
              {sourceEl && <> {sourceEl}</>}
            </div>
          )}
          {lineEl}
          {hintEl}
          {noteEl}
        </div>
        {/* Watching it played: the studio's move buttons, under the moves. */}
        {demo && (
          <BoardControls
            moves={
              <StepButtons
                first={() => setDemo((d) => d && { ...d, playing: false, at: 0 })}
                back={() => step(-1)}
                forward={() => step(1)}
                last={() => setDemo((d) => d && { ...d, playing: false, at: d.plies.length })}
                atStart={!demo.at}
                atEnd={demo.at >= demo.plies.length}
                firstTitle="Where you were"
                lastTitle="As far as it's played"
              />
            }
          />
        )}
        {/* The frame's feedback sheet, right under them: what's happening, and the buttons of the moment, the main
            one first. */}
        <FeedbackSheet
          kind={sayKind}
          say={feedbackEl}
          main={
            <>
              {demoButtons}
              {slipped && !over && !demo && (
                <button className="primary small" onClick={takeBack}>
                  Take back
                </button>
              )}
              {handOn && <TodayContinue after={part} className="btn primary small" />}
              {over && !demo && !handOn && (
                <button className="small primary" onClick={onNext}>
                  Next ▸
                </button>
              )}
              {analysisUpFront && analysisButton}
              {helpButtons}
              {moreButtons}
            </>
          }
        >
          {errorEl}
          {waitingEl}
          {helpedEl}
          {onceEl}
          {writeNoteEl}
          {todayEnd}
        </FeedbackSheet>
      </div>
    </div>
    </div>
  );
}
