/**
 * The Puzzles tab: Lichess puzzles — the tactics third of the 1/3 rule (issue #1: openings, games and
 * their review, tactics). Picked by Lichess as a healthy mix, from your own openings or by theme, at
 * the difficulty you choose; solved here on the board. With Lichess connected (puzzle permissions)
 * they're picked around your Lichess puzzle rating, and your results can count toward it. Every
 * puzzle is kept in your history (synced), with the time it took — for the 1/3 balance.
 */
import { ThumbChoice } from '../components/ThumbChoice';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { updateSettings, useSettings } from '../db/settings';
import { useChaptersAndSets } from '../db/scopes';
import { useOpeningIndex } from '../components/ChapterTree';
import { PageHeader, Stat, TableWrap, fmtDate } from '../components/ui';
import { PHONE_QUERY, startOfToday, useActivityClock, useChapterGraphs, useMediaQuery, useNow } from '../hooks';
import { fmtDuration, weekStart } from '../lib/plan';
import { chapterPosition } from '../lib/chapters';
import type { Color } from '../lib/chess';
import { PuzzleSolver, type SolverSnapshot } from '../components/PuzzleSolver';
import { nameParts } from '../lib/openingNames';
import { leanCount, leanSays, leansNext, wishWaits, type Lean } from '../lib/slipPattern';
import { difficultyAdvice, openingAngle, PUZZLE_DIFFICULTIES, PUZZLE_THEMES, puzzleStart, ratingBand, withoutPuzzles, COMBO_LIFE, RUN_CAP, RUN_RATED_FROM, RUN_STRIKES, runCombo, stepDifficulty, type LichessPuzzle, type PuzzleDifficulty } from '../lib/puzzle';
import { clock as fmtClock } from '../lib/quickReview';
import type { PuzzleAttempt } from '../lib/types';
import { puzzleTilt } from '../lib/tilt';
import { AGAIN_FIRST, againInBlock, BETTER_MOVE_OK_LOSS, cardId, cardJudgement, cardPly, inSessionOrder, isDone, isDueCard, isOpen, missedCard, MISS_REASONS, needsLine, needsReform, putBefore, reformed, reviewed, solutionLines, startOfDay, type MissReason, type TacticCard } from '../lib/tacticCards';
import { cleanStart, lastLetGo, worthACleanStart } from '../lib/cleanStart';
import { fillSlipLines, judgeAgainstBest, letGoCards, prepareGameCard, prepareGameCards, pruneGameCards, punishingLine, readyGameCard, readyTheirTactic, theirTactic } from '../services/tactics';
import { revealSlip } from '../lib/slipReveal';
import { formatEvalShort } from '../lib/review';
import { momentState } from '../lib/winback';
import { SlipMark } from '../components/SlipMark';
import { CardMark } from '../components/WonMarks';
import { WHY_REASONS } from '../lib/threeWhys';
import { moveNumberPrefix, opposite, playSan, positionsOf } from '../lib/chess';
import { insteadContext, type NoteContext } from '../lib/noteMoves';
import { NoteText } from '../components/NoteText';
import { MissCard } from '../components/MissCard';
import { TodayContinue } from '../components/TodayCard';
import { FeedbackSheet, FrameBar, FrameSettings, type FrameBack } from '../components/ExerciseFrame';
import { SessionEnd, saidFacts, useFact, type EndFix } from '../components/SessionEnd';
import { gameMoveNames, useGameMoveFix } from '../components/gameMoveFix';
import { puzzleFacts, repeatToFix, sessionFact, themePlural, themeToFix, USUAL_DAYS, type Sitting } from '../lib/sessionEnd';
import { href, replaceHash } from '../router';
import type { PageProps } from '../App';
import { startLichessLogin, useLichessLoginStatus } from '../services/lichessAuth';
import { fetchPuzzle, fetchPuzzles, fetchStreak, hasScope, reportPuzzles, type Glicko } from '../services/puzzles';
import { usePuzzleExtra } from '../services/puzzleExtra';
import { useLean } from '../services/mistakes';
import {
  blockHref,
  blockActive,
  blockInProgress,
  blockOver,
  gameBlockSize,
  getBlock,
  inScope,
  keepBlockState,
  MODE_LABEL,
  PUZZLE_MODES,
  setBlock,
  useBlock,
  type Block,
  type BlockAttempt,
  type CurrentPuzzle,
  type PuzzleMode,
} from '../services/exercises';
import { getSession, inSessionBlock, recordSessionBlock, sessionHref, updateSession, useWinbackSession } from '../services/winbackSession';
import { friendlyError, errorKind, errorReason } from '../lib/friendlyError';

const LICHESS = 'https://lichess.org';

export type { PuzzleMode };

/** Your Lichess puzzle rating, as last heard from Lichess (for the home page between blocks). */
let lastGlicko: Glicko | undefined;

export function PuzzlesPage({ route }: PageProps) {
  // Tactics: a third of your training (the Plan tab).
  useActivityClock({ third: 'tactics', what: 'puzzles' });
  const settings = useSettings();
  const go = route.query.get('go') as PuzzleMode | null;
  if (!settings.loaded) return null;
  const as = route.query.get('as');
  if (go && PUZZLE_MODES.includes(go))
    return (
      <SessionPage
        key={route.query.get('angle') ?? ''}
        mode={go}
        start={route.query.get('start') === '1'}
        as={as === 'run' || as === 'block' ? as : undefined}
        size={Number(route.query.get('size')) || undefined}
        angle={route.query.get('angle') ?? undefined}
      />
    );
  return <PuzzleHome />;
}

/**
 * Solving: one screen on a phone, with the way back to the puzzles home. The block under way of this
 * kind carries on where you were; `start` (#/puzzles?go=all&start=1, e.g. from Home) begins a new one
 * unless one is under way. A finished block's summary isn't shown again.
 */
function SessionPage({ mode, start, as, size, angle }: { mode: PuzzleMode; start: boolean; as?: RunOrBlock; size?: number; angle?: string }) {
  return <PuzzleSessionPage mode={mode} start={start} as={as} size={size} angle={angle} page="puzzles" back={{ href: href('puzzles'), label: 'Tactics' }} />;
}

/**
 * New puzzles as a run or a block, as picked on the Tactics page (#/puzzles?go=new&as=run): in the address, so the
 * puzzle screen knows it as it opens (the setting it's also saved to, for next time, lands a moment later).
 */
type RunOrBlock = 'run' | 'block';

/**
 * A block of puzzles on its own screen. Tactics (#/puzzles?go=…) and your games' mistakes on the
 * Games tab (#/mistakes) both use it, each with its own address and way back.
 */
export function PuzzleSessionPage({
  mode,
  start,
  as,
  scope,
  then,
  size,
  angle,
  page,
  back: to,
}: {
  mode: PuzzleMode;
  start: boolean;
  as?: RunOrBlock;
  /** A block of this many (Home's Today fitted to the time you have), instead of your block size. */
  size?: number;
  /** One idea's puzzles only ("Solve 10 forks", from a session's end). */
  angle?: string;
  /** Your game mistakes kept to one game's, or one of them (from its Win back page): see inScope. */
  scope?: string;
  /** Your game mistakes as the first step of Win back: a block started here is the session's. */
  then?: 'winback';
  page: string;
  back: { href: string; label: string };
}) {
  /** `start`: a block that's over, or of another kind, is let go. Whether one was. */
  const letOld = () => {
    const b = getBlock();
    if (!start || !b) return false;
    // (A session block left from an earlier session today isn't this one's: a new one starts.)
    const s = getSession();
    const stale = then === 'winback' && !!s && !inSessionBlock(b, s);
    if (blockOver(b) || b.mode !== mode || (b.scope ?? '') !== (scope ?? '') || (b.then ?? '') !== (then ?? '') || (b.angle ?? '') !== (angle ?? '') || stale) {
      // (Today's session's block, over without its summary or left half done: what was done counts in the session.)
      recordSessionBlock(b, Date.now(), true);
      dropBlock(b);
      return true;
    }
    return false;
  };
  // The session on the screen: a new one when `start` comes in on a page already open (Finish tactics at the end of a
  // run that ended before the day's puzzles were done: the same address, so nothing opens anew).
  const [round, setRound] = useState(() => (letOld(), 0));
  const opened = useRef(false);
  // What it was asked for (a run or a block, of how many), kept once `start` leaves the address.
  const asked = useRef({ of: '', as, size });
  const of = `${mode}|${angle ?? ''}`;
  if (start || as || size || asked.current.of !== of) asked.current = { of, as, size };
  // (Then the address is the block's own, the one to come back to: a session block's keeps `then`, so a reload keeps it.)
  useEffect(() => {
    if (opened.current && letOld()) setRound((n) => n + 1);
    opened.current = true;
    if (start) replaceHash(page === 'puzzles' ? href('puzzles', { go: mode, ...(angle ? { angle } : {}) }) : href(page, scope ? { only: scope } : then ? { then } : undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, mode, page, scope, then, angle]);
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  // The way back at the top-left of the frame's bar, as on every exercise screen (full screen on a phone: no tab bar).
  const back: FrameBack = { href: to.href, label: to.label, title: `Back to ${to.label} (your block is kept)` };
  return (
    <div className={`col puzzles ${phone ? 'phone' : ''}`} style={phone ? undefined : { gap: 14 }}>
      <div className="pz-live">
        {/* (Once your settings are in: the session settles run or block as it opens, from them.) */}
        {settings.loaded && <PuzzleSession key={`${mode}|${settings.puzzleAngle}|${scope ?? ''}|${round}`} mode={mode} as={asked.current.as} scope={scope} then={then} size={asked.current.size} theme={angle} onGlicko={(g) => (lastGlicko = g)} back={back} />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the home */

const DAY = 86_400_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** When, in words: "later today", "tomorrow", "on Friday", "on 12 Dec". */
function whenLabel(t: number, now: number): string {
  const days = Math.round((startOfDay(t) - startOfDay(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return `on ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

/**
 * The puzzles home: today's puzzles in one Start (a block, with ones you missed mixed in, or a run, as
 * the switch under it says; on a block while many you missed wait), the puzzles you missed on their own, a clean
 * start when more wait than you'll get to, how your tactics time is going this week, your settings (connecting Lichess among them) and history.
 */
function PuzzleHome() {
  const settings = useSettings();
  const now = useNow(60_000);
  // A finished block (or one with all its puzzles done) is over once you're back here.
  useState(() => {
    const b = getBlock();
    if (b && blockOver(b)) setBlock(null, true);
  });
  const b = useBlock();
  // (Your rating stays hidden during a block; one you've started counts as waiting for you.)
  const active = blockActive(b);
  const waiting = !!blockInProgress(b);
  const cards = useLiveQuery(() => db.tacticCards.toArray(), []);
  // Cards an older rule made that aren't real mistakes (a swing at +9, the engine's own move): gone.
  useEffect(() => {
    void pruneGameCards();
  }, []);
  const from = weekStart(now);
  const week = useLiveQuery(() => db.activity.where('start').aboveOrEqual(from).toArray(), [from]);
  const openings = useOpeningAngles();
  // (Run or block, picked on this visit.)
  const [picked, setPicked] = useState<boolean>();
  const lean = useLean(settings.puzzleLean && settings.puzzleAngle === 'mix');
  if (!cards) return null;

  const count = (source: TacticCard['source']) => {
    const live = cards.filter((c) => c.source === source && isOpen(c));
    const coming = live.filter((c) => c.due > now).map((c) => c.due);
    return {
      due: live.filter((c) => c.due <= now).length,
      nextAt: coming.length ? Math.min(...coming) : undefined,
    };
  };
  // (Your games' mistakes are on the Games tab now: Tactics is puzzles.)
  const missed = count('puzzle');
  const due = missed.due;
  const upcoming = cards.filter((c) => c.source === 'puzzle' && isOpen(c) && c.due > now);
  const nextAt = upcoming.length ? Math.min(...upcoming.map((c) => c.due)) : undefined;
  const nextCount = nextAt === undefined ? 0 : upcoming.filter((c) => startOfDay(c.due) === startOfDay(nextAt)).length;
  // Is the pile going down? The puzzles that came in this week, and those solved clean.
  const cameIn = cards.filter((c) => c.source === 'puzzle' && c.createdAt >= from).length;
  const left = cards.filter((c) => c.source === 'puzzle' && isDone(c) && (c.lastAt ?? 0) >= from).length;
  const angle =
    settings.puzzleAngle === 'mix'
      ? 'A healthy mix'
      : (PUZZLE_THEMES.find(([k]) => k === settings.puzzleAngle)?.[1] ?? openings.find((o) => o.angle === settings.puzzleAngle)?.name ?? settings.puzzleAngle.replace(/_/g, ' '));
  // Tactics this week, against its share of your week: your plan's tactics slots, else a third of your hours.
  const slots = settings.planSlots.filter((x) => x.third === 'tactics');
  const target = (slots.length ? slots.reduce((t, x) => t + x.minutes, 0) : settings.weeklyMinutes / 3) * 60_000;
  const spent = (week ?? []).filter((a) => a.third === 'tactics').reduce((t, a) => t + a.ms, 0);

  const nextPuzzles = nextAt !== undefined ? `the next ${nextCount === 1 ? 'one comes' : `${nextCount} come`} back ${whenLabel(nextAt, now)}` : '';
  // A run or a block: one switch, remembered (the puzzle screen reads it from the address as it opens). While many you
  // missed wait, it's on a block each time the page opens: a run mixes none of them in.
  const many = due > AGAIN_FIRST;
  const run = picked ?? (!many && settings.puzzleRun !== false);
  const pick = (toRun: boolean) => {
    setPicked(toRun);
    void updateSettings({ puzzleRun: toRun });
  };
  const size = settings.puzzleBlock;
  const strikes = settings.runStrikes === 1 ? 'one miss ends it' : `${settings.runStrikes} misses end it`;
  const title = waiting && b
    ? b.run
      ? `Your run: ${b.attempts.length} puzzle${b.attempts.length === 1 ? '' : 's'} in`
      : `${MODE_LABEL[b.mode]}: ${b.attempts.length} of ${b.size} done`
    : run
      ? 'A puzzle run'
      : size === 1
        ? 'One puzzle'
        : `A block of ${size}`;
  // (A run mixes nothing in: what's due, and what a review asked for, come in a block.)
  const asked = run ? wishWaits(lean) : undefined;
  const waits = due ? `Your ${due} to solve again${asked ? ` and ${asked}` : ''} wait` : asked && `${asked} ${lean?.left === 1 ? 'waits' : 'wait'}`;
  const line = waiting
    ? `Your ${b?.run ? 'run' : 'block'} is waiting where you left it.`
    : run
      ? `From easy up, harder with every puzzle; ${strikes}.${waits ? ` ${waits} for a block.` : ''}`
      : many
        ? `${lean?.left ? 'Puzzles' : 'All puzzles'} you missed while more than ${AGAIN_FIRST} wait. New ones come back after.`
      : due
        ? `${againInBlock(due, size)} you missed, mixed in with new ones at your level.`
        : nextPuzzles
          ? `New ones at your level · ${nextPuzzles}.`
          : 'New ones at your level, then a short break and your misses.';
  // Which way a few of the new ones lean, and why (never which ones: that would give them away).
  const leans = !waiting && !run && lean && (lean.left || !many) ? leanSays(lean, lean.left ? size : size - againInBlock(due, size)) : undefined;
  return (
    <div className="col puzzles-home" style={{ gap: 16 }}>
      <PageHeader title="Tactics" />
      <div className="hero pz-hero">
        <div className="row">
          <div className="col" style={{ gap: 4 }}>
            <h2 className="pz-hero-title">{title}</h2>
            <p className="muted lead" style={{ margin: 0 }}>
              {line}
              {leans && ` ${leans}`}
            </p>
            {/* (One Start: the kind of session is a choice under it, not another way in.) */}
            {!waiting && (
              <div className="segmented pz-kind" role="group" aria-label="A block or a run">
                <button className={run ? '' : 'active'} aria-pressed={!run} onClick={() => pick(false)}>
                  {size === 1 ? 'Just one' : `Block of ${size}`}
                </button>
                <button className={run ? 'active' : ''} aria-pressed={run} onClick={() => pick(true)}>
                  Run
                </button>
              </div>
            )}
          </div>
          <span className="spacer" />
          <div className="pz-hero-go">
            <a className="btn primary" href={waiting && b ? blockHref(b) : href('puzzles', { go: 'all', as: run ? 'run' : 'block' })}>
              {waiting ? 'Continue' : 'Start'}
            </a>
          </div>
        </div>
        <div className="pz-week" title="While Tabiya's puzzles are on screen. Your target is a third of your weekly hours, or your plan's tactics slots (Plan tab).">
          <div className="row small" style={{ gap: 8 }}>
            <span>
              Tactics this week: <b>{fmtDuration(spent)}</b> <span className="muted">of {fmtDuration(target)}</span>
            </span>
            <span className="spacer" />
            <TodayTally hideRating={active || settings.hideRatings} />
            {lastGlicko && !active && !settings.hideRatings && (
              <span className="badge" title={`Your Lichess puzzle rating (±${Math.round(lastGlicko.deviation)})`}>
                {Math.round(lastGlicko.rating)}
                {lastGlicko.provisional ? '?' : ''} on Lichess
              </span>
            )}
          </div>
          <div className="pz-week-bar">
            <span style={{ width: `${target ? Math.min(100, (100 * spent) / target) : 0}%` }} />
          </div>
        </div>
      </div>

      <div className="panel pz-modes">
        <ModeRow href={href('puzzles', { go: 'missed' })} due={missed.due} nextAt={missed.nextAt} now={now}>
          <b>Puzzles you missed</b>
          <span className="muted small">
            Solve one clean and it's done.{cameIn || left ? ` This week ${cameIn} came in and ${left} left.` : ''}
          </span>
        </ModeRow>
        <CleanStartRow cards={cards} now={now} />
      </div>

      <details className="panel pz-settings-box">
        <summary>
          <b>Settings</b>{' '}
          <span className="muted small">
            · {angle} · runs end at {settings.runStrikes} {settings.runStrikes === 1 ? 'miss' : 'misses'} · blocks of {settings.puzzleBlock} · {settings.puzzleBudgetMin} min each
            {settings.puzzleWrite ? ' · write the line first' : ''}
            {!hasScope(settings, 'puzzle:read') ? ' · not at your Lichess rating yet' : ''}
          </span>
        </summary>
        <ConnectionNote connected={!!settings.lichessToken} canRead={hasScope(settings, 'puzzle:read')} />
        <PuzzlePicker canWrite={hasScope(settings, 'puzzle:write')} />
      </details>

      <History hideRating={active || settings.hideRatings} noRatings={settings.hideRatings} />
    </div>
  );
}

/**
 * A clean start (lib/cleanStart), offered while more is due than you'll get to: what it keeps is said before the tap,
 * and for a week after it the rest can be brought back. It's for your games' mistakes too: one pile to you.
 */
function CleanStartRow({ cards, now }: { cards: TacticCard[]; now: number }) {
  const gone = useMemo(() => lastLetGo(cards, now), [cards, now]);
  const plan = useMemo(() => (gone.length || !worthACleanStart(cards, now) ? undefined : cleanStart(cards)), [cards, now, gone]);
  if (gone.length) {
    // What it left you with, and where: your games' mistakes are solved on the Games tab, so this page alone looks empty after it.
    const open = cards.filter(isOpen);
    const mistakes = open.filter((c) => c.source === 'game').length;
    const missed = open.length - mistakes;
    return (
      <div className="pz-mode still">
        <span className="pz-mode-text">
          <b>You made a clean start</b>
          <span className="muted small">
            {mistakes > 0 && (
              <>
                {plural(mistakes, 'mistake')} from your games {mistakes === 1 ? 'is' : 'are'} still to solve, in <a href={href('games')}>Win back</a>
                {missed ? `, and ${plural(missed, 'puzzle')} here` : ''}.{' '}
              </>
            )}
            {!mistakes && missed > 0 && `${plural(missed, 'puzzle')} ${missed === 1 ? 'is' : 'are'} still to solve. `}
            The other {gone.length} stopped coming back.
          </span>
        </span>
        <button onClick={() => void letGoCards(gone.map((c) => c.id), undefined)}>Bring {gone.length === 1 ? 'it' : 'them'} back</button>
      </div>
    );
  }
  if (!plan?.letGo.length) return null;
  const games = plan.keep.filter((c) => c.source === 'game').length;
  const puzzles = plan.keep.length - games;
  const kept = !puzzles ? 'all from your games' : !games ? 'the puzzles you missed last' : `${games} from your games and ${plural(puzzles, 'puzzle')}`;
  return (
    <div className="pz-mode still">
      <span className="pz-mode-text">
        <b>Too many to get to?</b>
        <span className="muted small">
          {plan.keep.length + plan.letGo.length} puzzles and mistakes are still to solve again. Keep the {plan.keep.length} that cost you most ({kept}), and the rest stop coming back. You can undo it for a week.
        </span>
      </span>
      <button onClick={() => void letGoCards(plan.letGo.map((c) => c.id), Date.now())}>Clean start</button>
    </div>
  );
}

/**
 * A kind of card to solve again: a link to a block of them while some are due; otherwise not a link
 * (it would only open an empty screen), with when the next one comes back. How many wait is said once, small.
 */
function ModeRow({ href: to, due, nextAt, now, children }: { href: string; due: number; nextAt?: number; now: number; children: ReactNode }) {
  const text = <span className="pz-mode-text">{children}</span>;
  if (due)
    return (
      <a className="pz-mode" href={to}>
        {text}
        <span className="pz-mode-count muted small">{due} waiting</span>
      </a>
    );
  return (
    <div className="pz-mode idle">
      {text}
      <span className="pz-mode-count">
        <span className="muted small">none today</span>
        {nextAt !== undefined && <span className="muted small">next {whenLabel(nextAt, now)}</span>}
      </span>
    </div>
  );
}

/* --------------------------------------------------------------- the block */

/* (The block itself, kept for the session: services/exercises.) */

/** Your misses in the block, each once. */
function blockMisses(b: Block): BlockAttempt[] {
  const out = new Map<string, BlockAttempt>();
  for (const a of b.attempts) if (!a.win) out.set(a.puzzle.puzzle.id, a);
  return [...out.values()];
}

const HIDE_CONNECT_KEY = 'chess-prep:hideConnectNote';

/** What connecting Lichess (with puzzle permissions) adds, when it isn't: a line, which ✕ puts away on this device. */
function ConnectionNote({ connected, canRead }: { connected: boolean; canRead: boolean }) {
  const status = useLichessLoginStatus();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDE_CONNECT_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (canRead || hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(HIDE_CONNECT_KEY, '1');
    } catch {
      /* storage unavailable: hidden until the page reloads */
    }
  };
  return (
    <div
      className="note row pz-connect"
      title={
        connected
          ? 'Your Lichess connection is from before puzzles: reconnect once to get puzzles at your Lichess puzzle rating (ones you haven’t played) and to count your results there.'
          : 'Without it, puzzles are picked around 1500 (often the same ones) and kept only here. With it, they’re picked at your Lichess puzzle rating, ones you haven’t played, and can count there.'
      }
    >
      <span className="pz-connect-text">Puzzles at your Lichess rating</span>
      <button className="small" disabled={status.busy} onClick={() => startLichessLogin()}>
        {status.busy ? 'Connecting…' : connected ? 'Reconnect' : 'Connect'}
      </button>
      <button className="small ghost pz-connect-x" onClick={hide} aria-label="Hide this note" title="Hide this note (on this device)">
        ✕
      </button>
    </div>
  );
}

/** Your openings (from your chapters), as Lichess puzzle keys: each opening and its variation. */
function useOpeningAngles(): { color: Color; name: string; angle: string }[] {
  const { chapters } = useChaptersAndSets();
  const graphs = useChapterGraphs();
  const names = useOpeningIndex();
  return useMemo(() => {
    if (!chapters || !graphs || !names) return [];
    const out = new Map<string, { color: Color; name: string; angle: string }>();
    for (const ch of chapters) {
      const g = graphs.get(ch.id);
      if (!g) continue;
      // The deepest named position of the chapter's opening.
      const { moves } = chapterPosition(g, names, ch.name);
      let name: string | undefined;
      for (const m of moves) name = names.get(m.toKey) ?? name;
      if (!name) continue;
      const { family, variation } = nameParts(name);
      for (const n of variation ? [family, `${family}: ${variation}`] : [family]) {
        const angle = openingAngle(n);
        if (!out.has(angle)) out.set(angle, { color: ch.color, name: n, angle });
      }
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [chapters, graphs, names]);
}

function PuzzlePicker({ canWrite }: { canWrite: boolean }) {
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  const openings = useOpeningAngles();
  const known = settings.puzzleAngle === 'mix' || PUZZLE_THEMES.some(([k]) => k === settings.puzzleAngle) || openings.some((o) => o.angle === settings.puzzleAngle);
  return (
    <div className="panel row puzzle-picker">
      <label className="field">
        <span>Puzzles from</span>
        <select value={settings.puzzleAngle} onChange={(e) => updateSettings({ puzzleAngle: e.target.value })}>
          <option value="mix">A healthy mix</option>
          {(['white', 'black'] as Color[]).map((c) => {
            const mine = openings.filter((o) => o.color === c);
            return (
              mine.length > 0 && (
                <optgroup key={c} label={`Your ${c === 'white' ? 'White' : 'Black'} openings`}>
                  {mine.map((o) => (
                    <option key={o.angle} value={o.angle}>
                      {o.name}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
          <optgroup label="Themes">
            {PUZZLE_THEMES.filter(([k]) => k !== 'mix').map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </optgroup>
          {!known && <option value={settings.puzzleAngle}>{settings.puzzleAngle.replace(/_/g, ' ')}</option>}
        </select>
      </label>
      <label className="field" title="A run starts at beginner level and gets harder with every puzzle (Lichess's Puzzle Streak); it ends after this many misses: 1 as in Lichess's Puzzle Streak, 3 as in Chess.com's Puzzle Rush.">
        <span>A run ends after</span>
        <select value={settings.runStrikes} onChange={(e) => void updateSettings({ runStrikes: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? '1 miss' : `${n} misses`}
            </option>
          ))}
        </select>
      </label>
      <label className="field" title="Decide before you start: a block of puzzles at your level, then a short break and your misses. A change applies to the next block.">
        <span>A block is</span>
        <select
          value={settings.puzzleBlock}
          onChange={(e) => {
            const size = Number(e.target.value);
            void updateSettings({ puzzleBlock: size });
            const b = getBlock();
            if (b && !b.run && !b.attempts.length) setBlock({ ...b, size });
          }}
        >
          {[1, 3, 5, 10, 15, 20, 30].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? 'Just one' : `${n} puzzles`}
            </option>
          ))}
        </select>
      </label>
      <label className="field" title="The time you aim to spend per puzzle — pick puzzles hard enough that you solve about 70% within it (Solon: 5–10 min; Studer: go easier past 15)">
        <span>Time per puzzle</span>
        <select value={settings.puzzleBudgetMin} onChange={(e) => void updateSettings({ puzzleBudgetMin: Number(e.target.value) })}>
          {[1, 2, 3, 5, 10, 15].map((m) => (
            <option key={m} value={m}>
              {m} min
            </option>
          ))}
        </select>
      </label>
      <label className="check" title="Write your line to the end — your moves and their best replies — before anything is checked (other replies optional); off: move by move, as on Lichess">
        <input type="checkbox" checked={settings.puzzleWrite} onChange={(e) => updateSettings({ puzzleWrite: e.target.checked })} />
        <span className="small">Write the line first</span>
      </label>
      <PuzzleExtraCheck short />
      <label className="check" title="About a third of a block's new puzzles: defensive ones when you allow more tactics than you miss, long ones when your lines go wrong. Counted from your last 60 days of games with a computer review; only with a healthy mix picked.">
        <input type="checkbox" checked={settings.puzzleLean} onChange={(e) => void updateSettings({ puzzleLean: e.target.checked })} />
        <span className="small">Lean toward the mistakes in my games</span>
      </label>
      <label className="check" title={canWrite ? undefined : 'Connect Lichess (with puzzle permissions) first'}>
        <input type="checkbox" disabled={!canWrite} checked={canWrite && settings.puzzleRated} onChange={(e) => updateSettings({ puzzleRated: e.target.checked })} />
        <span className="small">Count toward my Lichess puzzle rating</span>
      </label>
      {/* (Also for training and the builder: Check, Next and Replay on that side of the bottom row.) */}
      {phone && <ThumbChoice className="small" />}
    </div>
  );
}

/** Time on a puzzle while the app is on screen (switching away doesn't count); `from`: picked up again with that much on it. */
function useVisibleClock(from?: number) {
  const c = useRef<{ spent: number; since: number | null }>({ spent: from ?? 0, since: from !== undefined && !document.hidden ? performance.now() : null });
  useEffect(() => {
    const on = () => {
      const now = performance.now();
      if (document.hidden) {
        if (c.current.since !== null) {
          c.current.spent += now - c.current.since;
          c.current.since = null;
        }
      } else if (c.current.since === null) c.current.since = now;
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const reset = useCallback(() => {
    c.current = { spent: 0, since: document.hidden ? null : performance.now() };
  }, []);
  const elapsed = useCallback(() => c.current.spent + (c.current.since === null ? 0 : performance.now() - c.current.since), []);
  return { reset, elapsed };
}

/** The puzzle being worked on, and when it started — a card when it's one you missed before. */
type Current = Pick<CurrentPuzzle, 'puzzle' | 'startedAt' | 'card' | 'level' | 'lean' | 'why'>;
/** (A level with nothing asked for yet: the same empty list every time.) */
const NONE: LichessPuzzle[] = [];

type Queues = Partial<Record<PuzzleDifficulty, LichessPuzzle[]>>;
const queuesWithout = (qs: Queues, ids: readonly string[]): Queues => Object.fromEntries(Object.entries(qs).map(([lv, q]) => [lv, withoutPuzzles(q, ids)]));
/** The ids of the puzzles done in a block, new ones and ones to solve again alike: a block has each puzzle once. */
const doneIn = (b: Block | null | undefined) => b?.attempts.map((a) => a.puzzle.puzzle.id) ?? [];

/** How many puzzles to ask Lichess for at most (its limit). */
const MAX_BATCH = 50;
/**
 * How far into Lichess's list to ask, by angle and difficulty: it sends puzzles in the same order
 * (without Lichess connected, the very same ones each time), so once the first ones are all done
 * here, more are asked for.
 */
const reachFor = new Map<string, number>();

function PuzzleSession({ mode, as, scope, then, size: sizeAsked, theme, onGlicko, back }: { mode: PuzzleMode; as?: RunOrBlock; scope?: string; then?: 'winback'; size?: number; theme?: string; onGlicko: (g: Glicko) => void; back: FrameBack }) {
  const settings = useSettings();
  // (As asked when the screen opened: the address loses it once the block is under way.)
  const [asked] = useState(sizeAsked);
  /** Only what's due to solve again (no new puzzles from Lichess). */
  const cardsOnly = mode === 'games' || mode === 'missed';
  // A block of another kind isn't carried on here: this one starts fresh (another mode, or a run when a block was
  // asked for, or a block for a run). One of this kind carries on where you were: the puzzle on the board (with
  // your line and its time), and Lichess's next ones.
  // The puzzle on the board and the way it's being solved (see boardMode).
  const pinned = useRef<{ at: number; mode: 'write' | 'play' }>(undefined);
  const [kept] = useState(() => {
    const b = getBlock();
    const other = !!b && (b.mode !== mode || (b.scope ?? '') !== (scope ?? '') || (!cardsOnly && !!as && !!b.run !== (as === 'run')) || (!!theme && b.angle !== theme));
    if (other) {
      // (Win back's block, left for another kind: what was done counts in its session.)
      recordSessionBlock(b, Date.now(), true);
      dropBlock(b);
    }
    // (As it was now: the block's puzzle on the board is kept in place as it changes. An older punishment card left on
    // the board is put the new way, from its position before your move: what you'd done on it is let go.)
    // (One with no better move stored can't be put the new way without the engine: the session picks it up again.)
    const now = b?.current;
    const old = !!now?.card && needsReform(now.card);
    const current = old ? (putBefore(reformed(now!.card!)) ? asPutNow(now!) : undefined) : now && { ...now };
    return b && !other ? { ...b, current, ...(old ? { reformedNow: true } : {}) } : undefined;
  });
  // (And kept so: a reload doesn't start it from scratch again.)
  useEffect(() => {
    if (kept?.reformedNow) keepBlockState({ current: kept.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // (One idea's block carries on with it: a reload, or back from Home, whose address doesn't say so.)
  const only = theme ?? kept?.angle;
  const angle = only ?? settings.puzzleAngle;
  /**
   * A run (survival style, lib/puzzle runState) or a block (a set number): the one under way's, else as asked
   * for, else as last chosen on the Tactics page. Settled as the screen opens, so a run never turns into a block
   * on the way (or the other way round) as the setting catches up.
   */
  const [isRun] = useState(() => !cardsOnly && (kept ? !!kept.run : as ? as === 'run' : settings.puzzleRun !== false));
  // Lichess's next puzzles, by level (a run climbs and falls back).
  // (Picked up again: without the ones done in this block, which an older version could leave in there.)
  const [queues, setQueues] = useState<Queues>(() => (kept?.queues?.angle === angle ? queuesWithout(kept.queues.byLevel, doneIn(kept)) : {}));
  // A few of a mixed block's new ones are the kind you slip on in your games (lib/slipPattern): Lichess's next ones of
  // that theme, beside the mix's.
  const lean = useLean(settings.puzzleLean && !isRun && !cardsOnly && angle === 'mix');
  const [leaning, setLeaning] = useState(() => kept?.leaning && { ...kept.leaning, queue: withoutPuzzles(kept.leaning.queue, doneIn(kept)) });
  const leanQueue = lean && leaning?.theme === lean.theme ? leaning.queue : NONE;
  const [cur, setCur] = useState<Current | undefined>(() => (kept?.stage === 'solve' ? kept.current : undefined));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  /** The error was no connection: the puzzles you missed (kept on the device) work offline. */
  const [offline, setOffline] = useState(false);
  // Every puzzle Lichess would send for that level is one you've done before (see reachFor).
  const [allDone, setAllDone] = useState<PuzzleDifficulty | false>(false);
  const repeats = useRef(false);
  const [result, setResult] = useState<{ ratingDiff?: number; rated: boolean } | undefined>(() => {
    const a = cur && kept?.attempts.find((x) => x.startedAt === cur.startedAt);
    return a && { rated: a.rated, ratingDiff: a.ratingDiff };
  });
  const clock = useVisibleClock(cur ? (kept?.current?.elapsed ?? 0) : undefined);
  const b = useBlock();
  // A block's level: around your Lichess puzzle rating (a step easier or harder as its end suggests).
  const level: PuzzleDifficulty = settings.puzzleDifficulty ?? 'normal';
  // A run: Lichess's Puzzle Streak, in its order (the ids still to come kept with the run), the next ones
  // fetched ahead so each puzzle is ready when you get to it.
  const [streakIds, setStreakIds] = useState<string[] | undefined>(() => (isRun ? kept?.streak : undefined));
  const [streakReady, setStreakReady] = useState<LichessPuzzle[]>([]);
  const streakAsked = useRef(false);
  const streakFetching = useRef(false);
  // (Bumped by Try again after Lichess didn't send the streak: it's asked for again.)
  const [streakTry, setStreakTry] = useState(0);
  useEffect(() => {
    if (!isRun || streakIds || streakAsked.current) return;
    streakAsked.current = true;
    void fetchStreak()
      .then(({ first, ids }) => {
        setStreakReady([first]);
        setStreakIds(ids);
      })
      .catch((e) => {
        streakAsked.current = false;
        setOffline(errorKind(e) === 'offline');
        setError(friendlyError(e, 'Lichess for new puzzles'));
      });
  }, [isRun, streakIds, streakTry]);
  /** Try again after an error: a run asks for its streak again (not a block's puzzles, which a run never shows). */
  const retry = () => {
    if (isRun && !streakIds) {
      setError(undefined);
      setStreakTry((n) => n + 1);
    } else void load(level);
  };
  useEffect(() => {
    if (!isRun || !streakIds || streakFetching.current || streakReady.length >= 2 || !streakIds.length) return;
    streakFetching.current = true;
    const [id, ...rest] = streakIds;
    void fetchPuzzle(id)
      .then((p) => {
        setStreakReady((q) => [...q, p]);
        setStreakIds(rest);
      })
      .catch(() => setStreakIds(rest))
      .finally(() => {
        streakFetching.current = false;
      });
  }, [isRun, streakIds, streakReady.length]);
  useEffect(() => {
    if (isRun && streakIds) keepBlockState({ streak: [...streakReady.filter((p) => p.puzzle.id !== cur?.puzzle.puzzle.id).map((p) => p.puzzle.id), ...streakIds] });
  }, [isRun, streakIds, streakReady, cur, b]);
  const queue = queues[level] ?? NONE;
  const queueKey = `${angle}|${level}`;
  const seen = useRef(new Set<string>([...Object.values(queues).flat(), ...(leaning?.queue ?? []), ...(kept?.attempts.map((a) => a.puzzle) ?? []), ...(cur ? [cur.puzzle] : [])].map((p) => p.puzzle.id)));
  const report = settings.puzzleRated && hasScope(settings, 'puzzle:write');

  // Kept as it changes: the puzzle on the board (a new one starts with nothing on it), Lichess's next ones.
  const curRef = useRef(cur);
  curRef.current = cur;
  useEffect(() => {
    const was = getBlock()?.current;
    if (!cur) keepBlockState({ current: undefined });
    else if (was?.startedAt !== cur.startedAt) keepBlockState({ current: { ...cur, elapsed: 0 } });
  }, [cur, b]);
  useEffect(() => {
    keepBlockState({ queues: { angle, byLevel: queues } });
  }, [queues, angle, b]);
  useEffect(() => {
    if (leaning) keepBlockState({ leaning });
  }, [leaning, b]);
  /** The time on the puzzle, and what you'd done on it (the solver's snapshot). */
  const keepCurrent = useCallback(
    (solver?: SolverSnapshot) => {
      const was = getBlock()?.current;
      const c = curRef.current;
      if (!was || !c || was.startedAt !== c.startedAt) return;
      keepBlockState({ current: { ...was, elapsed: clock.elapsed(), ...(solver ? { solver } : {}) } });
    },
    [clock],
  );
  // (And its time when you leave: the page, or the app.)
  useEffect(() => {
    const hidden = () => document.hidden && keepCurrent();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      keepCurrent();
    };
  }, [keepCurrent]);

  /** Lichess's puzzles, less those already here or in your history (it can send the same ones again). */
  const novelOf = useCallback(async (ps: LichessPuzzle[]) => {
    const fresh = withoutPuzzles(ps, seen.current);
    fresh.forEach((p) => seen.current.add(p.puzzle.id));
    const done = repeats.current ? new Set<string>() : new Set((await db.puzzleLog.where('puzzleId').anyOf(fresh.map((p) => p.puzzle.id)).toArray()).map((a) => a.puzzleId));
    return fresh.filter((p) => !done.has(p.puzzle.id));
  }, []);
  /** Into that level's queue; how many are new. */
  const add = useCallback(
    async (ps: LichessPuzzle[], lv: PuzzleDifficulty) => {
      const novel = await novelOf(ps);
      setQueues((qs) => ({ ...qs, [lv]: [...(qs[lv] ?? []), ...novel] }));
      return novel.length;
    },
    [novelOf],
  );
  /** Off every list of puzzles still to come: done (as a new one or one to solve again), or it can't be put on the board. */
  const forget = useCallback((p: LichessPuzzle) => {
    const ids = [p.puzzle.id];
    setQueues((qs) => queuesWithout(qs, ids));
    setLeaning((l) => l && { ...l, queue: withoutPuzzles(l.queue, ids) });
    setStreakReady((q) => withoutPuzzles(q, ids));
  }, []);

  // Levels being asked for right now (the next one is asked for ahead, quietly).
  const asking = useRef(new Set<PuzzleDifficulty>());
  const load = useCallback(
    async (lv: PuzzleDifficulty, quiet = false) => {
      if (asking.current.has(lv)) return;
      asking.current.add(lv);
      const key = `${angle}|${lv}`;
      if (!quiet) {
        setLoading(true);
        setError(undefined);
      }
      try {
        for (let nb = reachFor.get(key) ?? 10; ; nb = Math.min(MAX_BATCH, nb + 20)) {
          reachFor.set(key, nb);
          const r = await fetchPuzzles(angle, { nb, difficulty: lv });
          if (r.glicko) onGlicko(r.glicko);
          if (!r.puzzles.length) {
            if (!quiet) setError('Lichess sent no puzzles for that — try another opening or theme.');
            break;
          }
          if (await add(r.puzzles, lv)) break;
          // All done before: further along Lichess's list, up to its limit.
          if (nb >= MAX_BATCH || r.puzzles.length < nb) {
            if (!quiet) setAllDone(lv);
            break;
          }
        }
      } catch (e) {
        if (!quiet) {
          setOffline(errorKind(e) === 'offline');
          setError(friendlyError(e, 'Lichess for new puzzles'));
        }
      } finally {
        asking.current.delete(lv);
        if (!quiet) setLoading(false);
      }
    },
    [angle, add, onGlicko],
  );
  // The theme's puzzles, asked for once a block that has room for one, quietly: without them it's the mix alone.
  const leanAsked = useRef<string>(undefined);
  const loadLean = useCallback(
    async (theme: string, lv: PuzzleDifficulty) => {
      if (leanAsked.current === theme) return;
      leanAsked.current = theme;
      const key = `${theme}|${lv}`;
      try {
        for (let nb = reachFor.get(key) ?? 5; ; nb = Math.min(MAX_BATCH, nb + 15)) {
          reachFor.set(key, nb);
          const { puzzles } = await fetchPuzzles(theme, { nb, difficulty: lv });
          const novel = await novelOf(puzzles);
          if (novel.length) {
            setLeaning((l) => ({ theme, queue: [...(l?.theme === theme ? l.queue : []), ...novel] }));
            leanAsked.current = undefined;
            return;
          }
          if (nb >= MAX_BATCH || puzzles.length < nb) return;
        }
      } catch {
        /* no connection, or none of that theme: the mix's own */
      }
    },
    [novelOf],
  );
  /** Every puzzle Lichess sends for this has been done here: play them again after all. */
  const allowRepeats = () => {
    repeats.current = true;
    seen.current = new Set([...(getBlock()?.attempts.map((a) => a.puzzle.puzzle.id) ?? [])]);
    reachFor.delete(queueKey);
    setAllDone(false);
  };

  // Cards passed over (one that can't be put on the board): counted, so the next one is picked.
  const [passedOver, setPassedOver] = useState(0);
  const begin = useCallback(
    (p: LichessPuzzle, card?: TacticCard, size = settings.puzzleBlock, lv?: PuzzleDifficulty, leans?: Lean) => {
      // (An older punishment card that couldn't be put the new way yet, with no engine to find its better move: another day.)
      if (!puzzleStart(p) || (card && !putBefore(card))) {
        if (card) {
          doneCards.current.add(card.id);
          setPassedOver((n) => n + 1);
        } else forget(p);
        return;
      }
      setResult(undefined);
      // (A session block is all that's due, never one game's: a scope wins over `then`.)
      if (!getBlock())
        setBlock({
          mode,
          size: isRun ? RUN_CAP : size,
          startedAt: Date.now(),
          attempts: [],
          resumeAt: 0,
          stage: 'solve',
          ...(isRun ? { run: true, strikes: settings.runStrikes } : {}),
          ...(scope ? { scope } : then ? { then } : {}),
          ...(only ? { angle: only } : {}),
        });
      setCur({ puzzle: p, startedAt: Date.now(), card, ...(lv ? { level: lv } : {}), ...(leans ? { lean: leans.theme, why: leans.why } : {}) });
      clock.reset();
    },
    [clock, settings.puzzleBlock, settings.runStrikes, mode, isRun, forget, scope, then, only],
  );
  // Puzzles you missed before and your games' mistakes, due to solve again: mixed in, every other
  // puzzle (or only them, or none).
  const due = useLiveQuery(
    async () =>
      mode === 'new'
        ? []
        : (await db.tacticCards.where('due').belowOrEqual(Date.now()).toArray()).filter((c) => isDueCard(c, Date.now()) && (c.source === 'game') === (mode === 'games') && inScope(c.id, scope)),
    [mode, scope],
  );
  // (Picked up again: the cards already done in this block, and whether the last one was a card.)
  const doneCards = useRef(new Set<string>(kept?.attempts.flatMap((a) => (a.card ? [a.card.id] : [])) ?? []));
  const lastWasCard = useRef(!!kept?.attempts[kept.attempts.length - 1]?.card);
  // Not-really-mistake cards go before the first one is picked (see pruneGameCards).
  const [pruned, setPruned] = useState(false);
  useEffect(() => {
    void pruneGameCards().then((gone) => {
      // (What's due may not have caught up with the deletion yet.)
      for (const id of gone) doneCards.current.add(id);
      setPruned(true);
    });
  }, []);
  // Your game mistakes: the next ones made ready while you solve this one (the engine's line for each takes a
  // few searches), so each comes straight onto the board.
  const onBoard = cur?.card?.id;
  useEffect(() => {
    if (mode === 'games' && due) prepareGameCards(inSessionOrder(due.filter((c) => !doneCards.current.has(c.id) && c.id !== onBoard)));
  }, [mode, due, onBoard]);

  useEffect(() => {
    if (cardsOnly || isRun) return;
    if (!queue.length && !loading && !error && allDone !== level) void load(level);
    // The level above, ahead of time (a run climbs every couple of puzzles).
    const up = PUZZLE_DIFFICULTIES[PUZZLE_DIFFICULTIES.indexOf(level) + 1];
    if (isRun && up && !queues[up]?.length && allDone !== up) void load(up, true);
  }, [cardsOnly, isRun, level, queue.length, queues, loading, error, allDone, load]);
  const leanTheme = lean?.theme;
  const blockOf = b?.size ?? asked ?? settings.puzzleBlock;
  const wished = !!lean?.left;
  const roomToLean = !!due && leanCount(wished ? blockOf : blockOf - againInBlock(due.length, blockOf)) > 0;
  useEffect(() => {
    if (leanTheme && roomToLean && !leanQueue.length) void loadLean(leanTheme, level);
  }, [leanTheme, roomToLean, leanQueue.length, loadLean, level]);
  // The next puzzle — unless the block is at a breather or its end: a card that's due (every other
  // puzzle, while there are some), else the next from Lichess.
  const solving = !b || b.stage === 'solve';
  const upgrading = useRef(false);
  useEffect(() => {
    if (cur || !solving || !due || !pruned || upgrading.current) return;
    // A run: the streak's next puzzle, nothing mixed in (as on Lichess and Chess.com).
    if (isRun) {
      if (streakReady.length) begin(streakReady[0], undefined, settings.puzzleBlock);
      // Lichess's streak used up and still going: on with its hardest puzzles (a new streak would
      // start easy again).
      else if (streakIds && !streakIds.length && !streakFetching.current) {
        const hard = queues.hardest ?? [];
        if (hard.length) begin(hard[0], undefined, settings.puzzleBlock, 'hardest');
        else if (allDone !== 'hardest' && !loading && !error) void load('hardest');
      }
      return;
    }
    // (Your games' mistakes: the costliest first.)
    // (One missed as a new puzzle earlier in this block, due by now as the block went past midnight: another block's.)
    const done = new Set(doneIn(getBlock()));
    const left = inSessionOrder(due.filter((c) => !doneCards.current.has(c.id) && !done.has(c.puzzle.puzzle.id)));
    const card = left[0];
    // Your game mistakes: a block as long as what's due, up to your block size (at least 5: see gameBlockSize),
    // so 134 due is a short block, not a slog. One game's (a scope, from its Win back page): all of its slips.
    // Missed puzzles: a block as long as what's due (up to your block size).
    // A size asked for (Home's Today, fitted to the time you have) takes the place of your block size.
    const blockSize = asked ?? settings.puzzleBlock;
    const size =
      mode === 'games'
        ? Math.max(1, scope ? left.length : Math.min(asked ?? gameBlockSize(settings.puzzleBlock), left.length))
        : cardsOnly
          ? Math.max(1, Math.min(blockSize, left.length))
          : blockSize;
    // Asked for by a review (a mate missed again): about every third, also among the ones you missed.
    const all = getBlock()?.attempts ?? [];
    if (wished && leanQueue.length && leansNext(all.length, all.filter((a) => a.lean).length)) return begin(leanQueue[0], undefined, size, level, lean);
    // (While many you missed wait, one after another: new ones would add to them faster than you solve them.)
    if (card && (cardsOnly || !lastWasCard.current || !queue.length || left.length > AGAIN_FIRST)) {
      // Ready (made ready ahead, while you solved the one before): straight onto the board.
      const ready = readyGameCard(card);
      if (ready) return begin(ready.puzzle, ready, size);
      // Not yet (the first, or one solved quicker than the next got ready): sorted by today's rules and given
      // the engine's whole line first.
      upgrading.current = true;
      void prepareGameCard(card)
        .catch(() => card)
        .then((c) => {
          upgrading.current = false;
          begin(c.puzzle, c, size);
        });
    } else if (!cardsOnly && queue.length) {
      const fresh = getBlock()?.attempts.filter((a) => !a.card) ?? [];
      if (leanTheme && leanQueue.length && leansNext(fresh.length, fresh.filter((a) => a.lean).length)) begin(leanQueue[0], undefined, size, level, lean);
      else begin(queue[0], undefined, size, level);
    }
    // Nothing more due: the block ends here.
    else {
      const bl = getBlock();
      if (cardsOnly && bl?.attempts.length && bl.stage === 'solve') setBlock({ ...bl, stage: 'summary' });
    }
  }, [cur, queue, level, begin, solving, due, pruned, cardsOnly, settings.puzzleBlock, asked, mode, isRun, streakReady, streakIds, queues, allDone, loading, error, load, passedOver, leanTheme, leanQueue, wished]);

  // A position from your game, its better move found: then their tactic after the move you played (CurrentPuzzle.their). It's
  // worked out while you solve; not in by then, or nothing to find, and the next puzzle comes as ever.
  const [their, setTheir] = useState(() => cur && kept?.current?.their);
  const theirCard = cur?.card?.game ? cur.card : undefined;
  useEffect(() => {
    if (theirCard) void theirTactic(theirCard);
  }, [theirCard]);
  const goTheir = (t: CurrentPuzzle['their']) => {
    setTheir(t);
    const was = getBlock()?.current;
    if (was) keepBlockState({ current: { ...was, their: t } });
  };

  // What Lichess leaves out of its puzzles, worked out while you solve (Settings: off unless you turn it on): this one's,
  // then the next one's.
  const lichess = cur && !cur.card?.game ? cur.puzzle : undefined;
  const upNext = (isRun ? streakReady : queue).find((p) => p.puzzle.id !== cur?.puzzle.puzzle.id);
  const extra = usePuzzleExtra(settings.puzzleExtra ? lichess : undefined, settings.puzzleExtra && lichess ? upNext : undefined);

  const budgetMs = settings.puzzleBudgetMin * 60_000;
  const finish = async (c: Current, win: boolean, soft = false) => {
    // (Scored already: one puzzle, one result.)
    if (getBlock()?.attempts.some((a) => a.startedAt === c.startedAt)) return;
    const puzzle = win && c.card?.game && !getBlock()?.endAfter ? readyTheirTactic(c.card) : undefined;
    if (puzzle) goTheir({ at: c.startedAt, puzzle, on: false });
    const ms = clock.elapsed();
    const overTime = ms > budgetMs;
    const attempt: PuzzleAttempt = {
      id: `${c.puzzle.puzzle.id}|${c.startedAt}`,
      puzzleId: c.puzzle.puzzle.id,
      rating: c.puzzle.puzzle.rating,
      themes: c.puzzle.puzzle.themes,
      angle: c.lean ?? angle,
      win,
      ...(soft ? { soft: true } : {}),
      ...(overTime ? { overTime: true } : {}),
      ...(c.card ? { review: true } : {}),
      ...(c.level ? { level: c.level } : {}),
      ms: Math.round(ms),
      startedAt: c.startedAt,
    };
    const bl = getBlock();
    if (bl) Object.assign(attempt, { sitting: bl.startedAt, ...(bl.run ? { run: true } : {}) });
    if (bl) setBlock({ ...bl, attempts: [...bl.attempts, { puzzle: c.puzzle, startedAt: c.startedAt, card: c.card, ...(c.level ? { level: c.level } : {}), ...(c.lean ? { lean: c.lean } : {}), win, soft, overTime, ms, rated: false }] });
    await db.puzzleLog.put(attempt);
    // A card: when it comes back next (or it's done). A miss: it becomes one, back tomorrow.
    const now = Date.now();
    if (c.card) await db.tacticCards.put(reviewed((await db.tacticCards.get(c.card.id)) ?? c.card, win && !overTime, now));
    else if (!win) await db.tacticCards.put(missedCard(c.puzzle, now, await db.tacticCards.get(cardId(c.puzzle.puzzle.id))));
    if (!report || c.card) {
      setResult({ rated: false });
      return;
    }
    try {
      // Lichess sends more puzzles along when the queue is getting short.
      // (A run's puzzles go to Lichess unrated, as its Puzzle Streak's are: done there, nothing more.)
      const lv = c.level ?? level;
      const rated = !isRun && PUZZLE_DIFFICULTIES.indexOf(lv) >= RUN_RATED_FROM;
      // (One that leans goes back under its own theme, whose puzzles aren't the mix's: none asked for with it.)
      const r = await reportPuzzles(c.lean ?? angle, [{ id: attempt.puzzleId, win, rated }], { nb: !isRun && !c.lean && (queues[lv]?.length ?? 0) < 4 ? 10 : 0, difficulty: lv });
      const diff = r.rounds.find((x) => x.id === attempt.puzzleId)?.ratingDiff;
      await db.puzzleLog.update(attempt.id, { reported: true, rated, ratingDiff: diff });
      if (r.glicko) onGlicko(r.glicko);
      if (!isRun) await add(r.puzzles, lv);
      setResult({ rated: true, ratingDiff: diff });
      const latest = getBlock();
      if (latest) setBlock({ ...latest, attempts: latest.attempts.map((a) => (a.startedAt === c.startedAt ? { ...a, rated: true, ratingDiff: diff } : a)) });
    } catch (e) {
      setResult({ rated: false });
      setError(errorKind(e) === 'other' ? `Not counted on Lichess: ${(e as Error).message}` : `Not counted on Lichess: ${errorReason(e)}. The puzzle is kept here.`);
    }
  };

  /** Why you missed it: kept with the attempt and the card (the pattern shows on this page). */
  const saveReason = async (c: Current, r: MissReason) => {
    await db.puzzleLog.update(`${c.puzzle.puzzle.id}|${c.startedAt}`, { reason: r });
    // (A game mistake's card has its own id: its puzzle's id is the card's, not a Lichess puzzle's.)
    await db.tacticCards.update(c.card?.id ?? cardId(c.puzzle.puzzle.id), { reason: r });
  };

  // After each puzzle: the block's end, a breather if you're tilting, or the next one.
  const next = () => {
    goTheir(undefined);
    if (cur?.card) doneCards.current.add(cur.card.id);
    if (cur) forget(cur.puzzle);
    lastWasCard.current = !!cur?.card;
    setCur(undefined);
    const bl = getBlock();
    if (!bl) return;
    if (bl.endAfter || (bl.run ? runCombo(bl.attempts, bl.strikes).over : bl.attempts.length >= bl.size)) return setBlock({ ...bl, current: undefined, stage: 'summary', endAfter: undefined });
    // (No breathers in your game mistakes, quick to solve and nothing rated to tilt over, nor in a run,
    // which three misses end anyway and which starts easy again after each one.)
    const reason = bl.mode === 'games' || bl.run ? undefined : puzzleTilt(bl.attempts.slice(bl.resumeAt));
    if (reason) setBlock({ ...bl, current: undefined, stage: 'breather', reason });
  };
  const solveMode = settings.puzzleWrite ? 'write' : 'play';
  const session = useWinbackSession();

  // The frame's bar, always at hand: the way back, what this is, the day's parts and ⚙ (while solving, the block's
  // bar has the puzzle's number and the track too).
  const part = mode === 'games' ? 'games' : 'tactics';
  const name = kindName(mode, b, inSessionBlock(b, session));
  // (Between two puzzles of a block, its bar as while solving: the next one's number, so nothing changes under you.)
  const bar =
    b && b.stage === 'solve' ? (
      <BlockProgress b={b} current name={name} part={part} back={back} />
    ) : (
      <FrameBar part={part} back={back} title={b?.stage === 'summary' ? `${name} · done` : b?.stage === 'breather' ? `${name} · a breather` : name} settings={<PuzzleFrameSettings />} />
    );
  // (Win back's block is only a step of it: straight on to its endgames, or its end, which has these misses too.)
  if (b?.stage === 'summary' && inSessionBlock(b, session)) return <SessionBlockDone b={b} />;
  if (b?.stage === 'summary')
    return (
      <>
        {bar}
        <BlockSummary b={b} budgetMs={budgetMs} onAnother={() => setBlock(null)} />
      </>
    );
  if (b?.stage === 'breather')
    return (
      <>
        {bar}
        {/* (In the frame's feedback sheet, as everything that stops a block: what to do, and its buttons at the foot.) */}
        <FeedbackSheet
          className="breather"
          kind="hint"
          say={<b className="pz-summary-head">Take a breather</b>}
          main={
            <>
              <button className="primary" onClick={() => setBlock({ ...b, stage: 'summary' })}>
                End the block here
              </button>
              <span className="spacer" />
              <button className="ghost" onClick={() => setBlock({ ...b, stage: 'solve', reason: undefined, resumeAt: b.attempts.length })}>
                Keep going anyway
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            <b>{b.reason ? b.reason[0].toUpperCase() + b.reason.slice(1) : 'Time for a pause'}.</b> This is where puzzles turn into guessing, and the urge to win one back makes it worse. Stand up, get some
            water, come back calm — or stop here. Your misses come back tomorrow, to solve again cold.
          </p>
        </FeedbackSheet>
      </>
    );

  if (!cur && cardsOnly && due && !due.some((c) => !doneCards.current.has(c.id)))
    return (
      <>
        {bar}
        <div className="panel col" style={{ gap: 10 }}>
          <b>{scope ? 'Nothing from this game is due now.' : 'Nothing to solve again here today.'}</b>
          <span className="muted small">
            {scope
              ? 'Its slips come back spaced out: the line at the top of its review says when.'
              : mode === 'games'
                ? 'Mistakes from the games you review come back here the next day, then spaced out.'
                : 'Puzzles you miss come back here the next day.'}
          </span>
          <div className="row">
            {/* (Win back: nothing to solve, so on to its next step.) */}
            {then === 'winback' && session ? (
              <a className="btn primary small" href={sessionHref()} onClick={() => updateSession({ more: false })}>
                On with today's session →
              </a>
            ) : (
              <a className="btn primary small" href={href('puzzles', { go: 'new' })}>
                New puzzles instead
              </a>
            )}
          </div>
        </div>
      </>
    );
  if (!cur && allDone)
    return (
      <>
        {bar}
        <div className="panel col" style={{ gap: 10 }}>
          <b>You’ve done every puzzle Lichess sends for this.</b>
          <span className="muted small">
            {hasScope(settings, 'puzzle:read')
              ? 'Pick another theme or difficulty on the Tactics page for new ones.'
              : 'Without Lichess connected it sends the same puzzles each time, picked around 1500. Connect Lichess on the Tactics page, or pick another theme or difficulty there, for new ones.'}
          </span>
          <div className="row">
            <a className="btn primary small" href={href('puzzles')}>
              Back to Tactics
            </a>
            <button className="small ghost" onClick={allowRepeats}>
              Play them again
            </button>
          </div>
        </div>
      </>
    );
  if (!cur)
    return (
      <>
      {bar}
      <div className="panel">
        {error ? (
          <div className="col" style={{ gap: 8 }}>
            <div className="error">{error}</div>
            <button className="small" style={{ alignSelf: 'flex-start' }} onClick={retry}>
              Try again
            </button>
            {offline && !cardsOnly && (
              <a className="btn small" style={{ alignSelf: 'flex-start' }} href={href('puzzles', { go: 'missed' })}>
                Puzzles you missed (work offline)
              </a>
            )}
          </div>
        ) : (
          <div className={`muted ${cardsOnly ? 'pz-wait' : ''}`}>
            {mode === 'games'
              ? b?.attempts.length
                ? 'Getting the next position ready…'
                : 'Getting your first position ready…'
              : cardsOnly
                ? 'Getting your puzzles ready…'
                : 'Getting puzzles from Lichess…'}
          </div>
        )}
      </div>
      </>
    );

  // Has this puzzle's result gone into the block yet?
  const recorded = !!b?.attempts.some((a) => a.startedAt === cur.startedAt);
  const lastOne = !!b && !b.run && b.attempts.length + (recorded ? 0 : 1) >= b.size;
  // The way this puzzle is being solved: the switch's, until its result is in (then the switch is for the next one).
  if (!recorded || pinned.current?.at !== cur.startedAt) pinned.current = { at: cur.startedAt, mode: solveMode };
  const boardMode = pinned.current.mode;
  // End early: never in the middle of a puzzle. Asked for during one, the block ends once it's done (solved, or its
  // solution shown: a miss that comes back to solve again); with this one's result in, it ends now.
  const endEarly =
    b && b.stage === 'solve'
      ? {
          armed: !!b.endAfter,
          arm: () => {
            const bl = getBlock();
            if (!bl) return;
            setBlock({ ...bl, endAfter: true });
            if (recorded) next();
          },
          undo: () => {
            const bl = getBlock();
            if (bl) setBlock({ ...bl, endAfter: undefined });
          },
        }
      : undefined;
  const nextLabel = b?.endAfter ? (b.run ? 'End the run →' : 'End the block →') : lastOne ? (b?.size === 1 ? 'Done →' : 'End of the block →') : 'Next puzzle →';
  // Their tactic, if there's one to find: said nowhere until it's been looked for (what the slip was, your notes).
  const second = recorded && their?.at === cur.startedAt && cur.card?.game ? their : undefined;
  const props = gameCardProps(cur.card);
  if (second?.on)
    return (
      <div className="col pz-session" style={{ gap: 8 }}>
        {b ? <BlockProgress b={b} current={false} name={name} part={part} back={back} endEarly={endEarly} /> : bar}
        <PuzzleSolver
          key={`${second.puzzle.puzzle.id}|${cur.startedAt}|${boardMode}`}
          puzzle={second.puzzle}
          mode={boardMode}
          report={false}
          review
          theirs
          {...theirProps(cur.card!, second.puzzle)}
          gameNote={props.gameNote}
          reviewNotes={props.reviewNotes}
          hideRating
          onResult={() => undefined}
          onNext={next}
          nextLabel={nextLabel}
          kicker={
            <span className="badge" title="What they had after your move in the game. It isn't scored: the move you found is what counts.">
              their tactic
            </span>
          }
        />
      </div>
    );
  return (
    <div className="col pz-session" style={{ gap: 8 }}>
      {b ? <BlockProgress b={b} current={!recorded} name={name} part={part} back={back} endEarly={endEarly} /> : bar}
      <PuzzleSolver
        key={`${cur.puzzle.puzzle.id}|${cur.startedAt}|${boardMode}`}
        puzzle={cur.puzzle}
        mode={boardMode}
        report={report && !cur.card}
        review={!!cur.card}
        onReason={(r) => void saveReason(cur, r)}
        {...props}
        {...(second && { gameNote: <PlayedNote card={cur.card!} />, reviewNotes: undefined })}
        result={result}
        error={error}
        hideRating={blockActive(b)}
        timer={{ elapsed: clock.elapsed, budgetMs }}
        onResult={(win, soft) => void finish(cur, win, soft)}
        onNext={second ? () => goTheir({ ...second, on: true }) : next}
        nextLabel={second ? 'Now find their tactic →' : nextLabel}
        saved={kept?.current?.startedAt === cur.startedAt ? kept.current.solver : undefined}
        onKeep={keepCurrent}
        extra={extra}
        whyThis={cur.lean && cur.why ? `picked because in your games ${cur.why}` : undefined}
        kicker={<PuzzleKicker review={cur.card} level={b?.run && !cur.card ? levelBadge(cur.puzzle.puzzle.rating, settings.hideRatings) : undefined} />}
      />
    </div>
  );
}

/**
 * Where you are in the block: a bar split into a piece per puzzle (solved, missed, this one, to come)
 * that fits the width whatever the block's size, and the count so far. A run has no set length: its bar
 * grows as you go, and it shows the level and the misses left.
 */
/** A run's puzzle's level, named (and its rating, with ratings shown). */
const levelBadge = (rating: number, hide: boolean) => `${ratingBand(rating)}${hide ? '' : ` · ${rating}`}`;

function BlockProgress({
  b,
  current,
  name,
  part,
  back,
  endEarly,
}: {
  b: Block;
  current: boolean;
  name: string;
  part: 'tactics' | 'games';
  back: FrameBack;
  endEarly?: { armed: boolean; arm: () => void; undo: () => void };
}) {
  const n = b.attempts.length + (current ? 1 : 0);
  const total = b.run ? n : Math.max(b.size, b.attempts.length);
  const wins = b.attempts.filter((a) => a.win).length;
  const misses = b.attempts.length - wins;
  const lives = b.strikes ?? RUN_STRIKES;
  const combo = b.run ? runCombo(b.attempts, lives) : undefined;
  const gone = combo ? lives - combo.left : misses;
  return (
    <>
      <FrameBar
        part={part}
        back={back}
        title={`${name} · ${b.size === 1 ? 'one puzzle' : b.run ? `Puzzle ${n}` : `${Math.min(n, b.size)} of ${b.size}`}`}
        extras={
          <>
            {b.run && (
              <span className="run-lives" title={`${lives} misses end the run: ${lives - gone} left (every ${COMBO_LIFE} clean solves in a row give one back)`} aria-label={`${lives - gone} misses left`}>
                {Array.from({ length: lives }, (_, i) => (
                  <span key={i} className={i < gone ? 'gone' : ''} />
                ))}
              </span>
            )}
            {/* (From the first puzzle on, so End early beside it doesn't move at the first verdict.) */}
            {b.size !== 1 && (
              <span className="block-tally" title={`${wins} solved, ${misses} missed`}>
                <span className={wins ? 'good-text' : 'muted'}>{wins} ✓</span>
                <span className={misses ? 'bad-text' : 'muted'}>{misses} ✗</span>
              </span>
            )}
          </>
        }
        // (One puzzle on its own has nothing to end early. On a phone it's in ⋯, with what it does.)
        quit={
          endEarly && !endEarly.armed && b.size !== 1
            ? {
                label: 'End early',
                note: `End the ${b.run ? 'run' : 'block'} ${current ? 'after this puzzle' : 'here'}. What you solved is kept.`,
                title: current ? 'End after this puzzle: finish it first (solve it, or show the solution: a miss that comes back to solve again)' : `End the ${b.run ? 'run' : 'block'} here`,
                onClick: endEarly.arm,
              }
            : undefined
        }
        track={total > 1 && !combo ? <BlockTrack b={b} total={total} current={current} wins={wins} misses={misses} /> : undefined}
        settings={<PuzzleFrameSettings />}
      />
      {combo && <ComboRow combo={combo} done={!current} lost={gone} />}
      {endEarly?.armed && current && (
        <div className="row small pz-ending">
          <span>
            <b>Ending after this one.</b> <span className="muted">Finish it first: solve it, or show the solution (a miss, back to solve again).</span>
          </span>
          <button className="linklike small" onClick={endEarly.undo}>
            Keep going
          </button>
        </div>
      )}
    </>
  );
}

/** Where a puzzle in your history opens: on Lichess, or (a mistake from your game: `g:<game>:<ply>`) the game's review at that move. */
function attemptLink(puzzleId: string) {
  const mine = /^g:(.+):(\d+)$/.exec(puzzleId);
  return mine ? { href: href(`games/${encodeURIComponent(mine[1])}`, { ply: mine[2] }) } : { href: `${LICHESS}/training/${puzzleId}`, target: '_blank', rel: 'noreferrer' };
}

/**
 * Let a block go for another (another kind started over it). The puzzle on its board, if it was shown and not
 * answered yet, goes as a miss, back to solve again: a puzzle shown is a puzzle answered, not one to get rid of by
 * starting something else (a reload brings the same one back).
 */
function dropBlock(b: Block) {
  if (b.current && b.stage === 'solve' && !b.attempts.some((a) => a.startedAt === b.current!.startedAt)) void countAsMissed(b.current, b);
  setBlock(null, true);
}

/**
 * A puzzle that was on the board and is being let go unanswered (another kind of block started over it): a miss,
 * back to solve again from tomorrow, like a solution shown. A card of yours (a missed puzzle, a game mistake) as a
 * miss on it; a new puzzle becomes one. Logged as a miss with the time it had.
 */
async function countAsMissed(c: CurrentPuzzle, b: Block) {
  const now = Date.now();
  try {
    const p = c.puzzle.puzzle;
    await db.puzzleLog.put({
      id: `${p.id}|${c.startedAt}`,
      puzzleId: p.id,
      rating: p.rating,
      themes: p.themes,
      angle: c.lean ?? b.angle ?? b.queues?.angle ?? 'mix',
      win: false,
      ...(c.card ? { review: true } : {}),
      ...(c.level ? { level: c.level } : {}),
      ms: Math.round(c.elapsed ?? 0),
      startedAt: c.startedAt,
      sitting: b.startedAt,
      ...(b.run ? { run: true } : {}),
    });
    if (c.card) await db.tacticCards.put(reviewed((await db.tacticCards.get(c.card.id)) ?? c.card, false, now));
    else await db.tacticCards.put(missedCard(c.puzzle, now, await db.tacticCards.get(cardId(c.puzzle.puzzle.id))));
  } catch {
    /* the database is unavailable: nothing to be done about it here */
  }
}

/** What the frame's bar calls a block: the kind of puzzles in it ("Tactics · 3 of 10"). */
function kindName(mode: PuzzleMode, b: Block | null | undefined, session: boolean): string {
  if (session) return 'Win back';
  if (b?.scope) return "A game's mistakes";
  if (b?.run) return 'Run';
  if (b?.angle) return themePlural(b.angle);
  return mode === 'games' ? 'Mistakes' : mode === 'missed' ? 'Missed puzzles' : mode === 'new' ? 'New puzzles' : 'Tactics';
}

/** Over the puzzle's instructions: where it's from (one you missed, your game), or a run's level. */
function PuzzleKicker({ review, level }: { review?: TacticCard; level?: string }) {
  if (review)
    return (
      <span
        className="badge"
        title={`${review.game ? `A position from your game vs ${review.game.opponent}, made a card` : 'You missed it'} ${fmtDate(review.createdAt)}${review.streak ? ` — solved again ${review.streak}× since` : ''}: solve it from scratch`}
      >
        {/* (Your game's opponent is named in what to do: "Your move, as in your game vs …".) */}
        {review.game ? '↻ from your game' : '↻ one you missed'}
      </span>
    );
  if (level)
    return (
      <span className="badge" title="A run is Lichess's Puzzle Streak: from beginner level up, harder with every puzzle. It doesn't count toward your Lichess puzzle rating.">
        {level}
      </span>
    );
  return null;
}

/** Whether a solved puzzle goes on to what Lichess leaves out (services/puzzleExtra). `short`: the name alone, on the Tactics page. */
function PuzzleExtraCheck({ short = false }: { short?: boolean }) {
  const settings = useSettings();
  return (
    <label className="check" title="Lichess asks for one line, against the one reply it picked. Stockfish looks for others while you solve, and Maia (5 MB, downloaded once) leaves out the ones most players at your level find.">
      <input type="checkbox" checked={settings.puzzleExtra} onChange={(e) => void updateSettings({ puzzleExtra: e.target.checked })} />
      {short ? (
        <span className="small">Ask what Lichess leaves out</span>
      ) : (
        <span>
          <b>Ask what Lichess leaves out.</b> Once it's solved: a reply or a follow-up that players at your level miss. Never scored.
        </span>
      )}
    </label>
  );
}

/**
 * ⚙ on a puzzle's bar: how you solve (write the line first, its arrows), your time per puzzle, which thumb; the
 * rest (where puzzles come from, a block's size, a run's misses) on the Tactics page.
 */
function PuzzleFrameSettings() {
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  return (
    <FrameSettings label="Puzzle settings">
      <b className="fb-pop-head">Puzzle settings</b>
      <label className="check" title="Write your line to the end — your moves and their best replies — before anything is checked (other replies optional); off: move by move, as on Lichess">
        <input type="checkbox" checked={settings.puzzleWrite} onChange={(e) => void updateSettings({ puzzleWrite: e.target.checked })} />
        <span>
          <b>Write the line first.</b> Your moves and their best replies, then check (off: move by move). From the next puzzle.
        </span>
      </label>
      <label className="check" title="Show your line as numbered arrows on the board (off: all in your head)">
        <input type="checkbox" checked={settings.puzzleArrows} disabled={!settings.puzzleWrite} onChange={(e) => void updateSettings({ puzzleArrows: e.target.checked })} />
        <span>
          <b>Arrows.</b> Your line as numbered arrows on the board (off: all in your head).
        </span>
      </label>
      <PuzzleExtraCheck />
      <label className="field small" title="The time you aim to spend per puzzle — pick puzzles hard enough that you solve about 70% within it (Solon: 5–10 min; Studer: go easier past 15)">
        <span>Time per puzzle</span>
        <select value={settings.puzzleBudgetMin} onChange={(e) => void updateSettings({ puzzleBudgetMin: Number(e.target.value) })}>
          {[1, 2, 3, 5, 10, 15].map((m) => (
            <option key={m} value={m}>
              {m} min
            </option>
          ))}
        </select>
      </label>
      {phone && <ThumbChoice className="small" />}
      <a className="small" href={href('puzzles')}>
        More on the Tactics page (where puzzles come from, a block's size, a run's misses)
      </a>
    </FrameSettings>
  );
}

/** Above this many puzzles the track is one bar (runs of the same result together), not a tick each. */
const TICKS_MAX = 30;

/** A block's puzzles: a tick each (solved, missed, the one you're on, to come), or one bar for long ones. */
function BlockTrack({ b, total, current, wins, misses }: { b: Block; total: number; current: boolean; wins: number; misses: number }) {
  const kind = (i: number) => (i < b.attempts.length ? (b.attempts[i].win ? (b.attempts[i].soft ? 'win soft' : 'win') : 'miss') : i === b.attempts.length && current ? 'now' : '');
  const label = `${wins} solved, ${misses} missed, ${total - b.attempts.length} to go`;
  if (total <= TICKS_MAX)
    return (
      <div className="block-track" role="img" aria-label={label}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={kind(i)} />
        ))}
      </div>
    );
  const runs: { kind: string; n: number }[] = [];
  for (let i = 0; i < total; i++) {
    const k = kind(i);
    const last = runs[runs.length - 1];
    if (last && last.kind === k) last.n++;
    else runs.push({ kind: k, n: 1 });
  }
  return (
    <div className="block-track merged" role="img" aria-label={label}>
      {runs.map((r, i) => (
        <span key={i} className={r.kind} style={{ flexGrow: r.n }} />
      ))}
    </div>
  );
}

/**
 * A run's combo: clean solves in a row (the whole line right the first time, within your time), filling toward
 * the next miss given back. The number shows between puzzles, not while you solve: the board is the thing to
 * look at then. A combo that breaks gets a calm line, not a fanfare; a miss given back, a small one. Until the
 * run's first clean solve there's nothing to show: its room is kept but empty, so the board doesn't move when it
 * comes.
 */
function ComboRow({ combo, done, lost }: { combo: ReturnType<typeof runCombo>; done: boolean; /** Misses lost now (none: nothing to give back). */ lost: number }) {
  const toNext = combo.combo % COMBO_LIFE;
  const fill = combo.combo > 0 && toNext === 0 ? 1 : toNext / COMBO_LIFE;
  const note = !done
    ? ''
    : combo.gaveLife
      ? '♥ A miss back'
      : combo.broke >= COMBO_LIFE
        ? `A combo of ${combo.broke} ends here. Take a breath before the next one.`
        : combo.combo && lost > 0
          ? `${COMBO_LIFE - toNext} more clean for a miss back`
          : '';
  const waiting = combo.best === 0;
  return (
    <div className={`combo ${waiting ? 'waiting' : ''}`} aria-hidden={waiting || undefined} title={`Clean solves in a row: the whole line right the first time, within your time per puzzle. Every ${COMBO_LIFE} give back a miss you've lost.`}>
      <div className="combo-row small">
        {done ? <b className="combo-n">Combo {combo.combo}</b> : <span className="muted">Combo</span>}
        <span className="muted combo-note">{note}</span>
        <span className="spacer" />
        {combo.best > 0 && <span className="muted">best {combo.best}</span>}
      </div>
      <div className="combo-bar" aria-hidden>
        <span style={{ width: `${Math.round(fill * 100)}%` }} />
      </div>
    </div>
  );
}

/** A block's attempts as the session's end reads them (lib/sessionEnd). */
const sittingOf = (b: Block): Sitting => ({
  kind: b.mode === 'games' ? 'games' : b.run ? 'run' : 'block',
  at: b.startedAt,
  tries: b.attempts.map((a, i) => ({ puzzleId: a.puzzle.puzzle.id, rating: a.puzzle.puzzle.rating, themes: a.puzzle.puzzle.themes, win: a.win, soft: a.soft, overTime: a.overTime, startedAt: a.startedAt ?? b.startedAt + i })),
});

/** Win back's block of mistakes, done: counted into the session, and on to its next step in the same place. */
function SessionBlockDone({ b }: { b: Block }) {
  useEffect(() => {
    recordSessionBlock(b);
    replaceHash(sessionHref());
  }, [b]);
  return null;
}

/**
 * The end of a block, a run or one puzzle, in the part every session ends with (SessionEnd): what beat your usual,
 * the one thing to fix, and the numbers and your misses under Details.
 */
function BlockSummary({ b, budgetMs, onAnother }: { b: Block; budgetMs: number; onAnother: () => void }) {
  const settings = useSettings();
  const games = b.mode === 'games';
  // Another block of your game mistakes: how many are still due, as the solver counts them (this block's are done, and
  // due again later).
  const moreDue = useLiveQuery(
    async () => (games ? (await db.tacticCards.where('due').belowOrEqual(Date.now()).toArray()).filter((c) => c.source === 'game' && isDueCard(c, Date.now()) && inScope(c.id, b.scope)).length : 0),
    [games, b.scope],
  );
  const [now] = useState(() => sittingOf(b));
  const [log, setLog] = useState<PuzzleAttempt[]>();
  const { ready, fact } = useFact(b.startedAt, async () => {
    const all = await db.puzzleLog.toArray();
    setLog(all);
    const name = await gameMoveNames(now.tries.map((t) => t.puzzleId));
    return sessionFact(puzzleFacts(now, all, (id) => (name(id) ? `the better move for ${name(id)}, missed` : undefined)), saidFacts());
  });
  const n = b.attempts.length;
  const judged = b.attempts.filter((a) => !a.warmUp);
  const advice = difficultyAdvice(judged, budgetMs);
  const run = b.run ? runCombo(b.attempts, b.strikes ?? RUN_STRIKES) : undefined;
  const topSolved = Math.max(0, ...b.attempts.filter((a) => a.win && !a.card).map((a) => a.puzzle.puzzle.rating));
  const budgetMin = budgetMs / 60_000;
  const wins = b.attempts.filter((a) => a.win).length;
  const misses = blockMisses(b);
  const minutes = Math.max(1, Math.round(b.attempts.reduce((t, a) => t + a.ms, 0) / 60_000));
  const rated = settings.hideRatings ? [] : b.attempts.filter((a) => a.rated && a.ratingDiff !== undefined);
  const diff = rated.reduce((t, a) => t + (a.ratingDiff ?? 0), 0);
  // The difficulty only picks new puzzles from Lichess: nothing to say about cards, nor about a run (its
  // level climbs and falls with you). (Kept as it was when the block ended: pressing it isn't asked again.)
  const [step] = useState(() => (!games && !b.run && b.attempts.some((a) => !a.card) && advice.step ? { by: advice.step, to: stepDifficulty(settings.puzzleDifficulty, advice.step) } : undefined));
  const [stepped, setStepped] = useState(false);
  const theme = log && !games ? themeToFix(now, log) : undefined;
  const repeat = log && games ? repeatToFix(now, log) : undefined;
  const themeAt = theme && b.attempts.find((a) => a.puzzle.puzzle.id === theme.puzzleId);
  const themeStart = themeAt && puzzleStart(themeAt.puzzle);
  const size = b.run || b.size === 1 ? 10 : b.size;
  const again = useGameMoveFix(repeat);
  const fix: EndFix | undefined = theme
    ? {
        what: themePlural(theme.theme),
        why: `${theme.solved} of ${theme.tries} solved in ${USUAL_DAYS} days`,
        board: themeStart ? { pos: themeStart.pos, orientation: themeStart.color, lastMove: themeStart.lastMove } : undefined,
        button: { label: `Solve ${size} ${themePlural(theme.theme).toLowerCase()}`, href: href('puzzles', { go: 'new', as: 'block', size: String(size), angle: theme.theme, start: '1' }) },
      }
    : (again ||
      (step?.to
        ? {
            what: 'Puzzle level',
            why: `${advice.inTime} of ${judged.length} solved within ${budgetMin} min`,
            button: {
              label: stepped ? `✓ ${step.by === -1 ? 'Easier' : 'Harder'} from the next block` : step.by === -1 ? 'Make it easier' : 'Make it harder',
              done: stepped,
              onClick: () => {
                setStepped(true);
                void updateSettings({ puzzleDifficulty: step.to });
              },
            },
          }
        : undefined));
  // Continue: today's next part, the same button at the end of every exercise (Home once the day is done). Your game
  // mistakes come in blocks: another one while more are due.
  const main = (
    <>
      <TodayContinue after={games ? 'games' : 'tactics'} />
      {(!games || !!moreDue) && (
        <button className="ghost" onClick={onAnother}>
          {games ? 'Another block' : b.size === 1 ? 'Another puzzle' : b.run ? 'Another run' : 'Another block'}
        </button>
      )}
    </>
  );
  const numbers = [
    // (One puzzle: its time is on the Details line.)
    ...(n > 1
      ? [`${solvedInTime(b, budgetMs)} of ${n} solved within ${budgetMin} min`, run ? `best combo ${run.best}` : `${fmtClock(b.attempts.reduce((t, a) => t + a.ms, 0) / n)} each`]
      : b.attempts[0]?.overTime
        ? [`over your ${budgetMin} min`]
        : []),
    ...(run && topSolved && n > 1 ? [`hardest ${settings.hideRatings ? ratingBand(topSolved) : topSolved}`] : []),
    ...(rated.length ? [`Lichess puzzle rating ${diff >= 0 ? '+' : ''}${diff}`] : []),
  ];
  return (
    <SessionEnd
      className="pz-summary-sheet"
      ready={ready && (!repeat || again !== undefined)}
      fact={fact}
      fix={fix}
      count={n === 1 ? `${wins ? 'Solved' : 'Missed'} · ${fmtClock(b.attempts[0].ms)}` : `${wins} solved · ${misses.length} missed · ${minutes} min`}
      main={main}
    >
      {numbers.length > 0 && <p className="small muted se-line">{numbers.join(' · ')}</p>}
      {misses.length > 0 && (
        <>
          <p className="small muted se-line">Missed: back from tomorrow, to solve from scratch</p>
          <div className="miss-cards">
            {misses.map((a) => (
              <MissCard key={a.puzzle.puzzle.id} a={a} budgetMs={budgetMs} />
            ))}
          </div>
        </>
      )}
    </SessionEnd>
  );
}
/** Solved (a soft pass too) within your time per puzzle. */
const solvedInTime = (b: Block, budgetMs: number) => difficultyAdvice(b.attempts, budgetMs).inTime;

/** Today's puzzles: how many, solved, time, and the change to your Lichess rating. */
function TodayTally({ hideRating }: { hideRating: boolean }) {
  const today = useLiveQuery(() => db.puzzleLog.where('startedAt').aboveOrEqual(startOfToday()).toArray(), []);
  if (!today?.length) return null;
  const wins = today.filter((a) => a.win).length;
  const ms = today.reduce((a, x) => a + x.ms, 0);
  const diff = today.reduce((a, x) => a + (x.ratingDiff ?? 0), 0);
  return (
    <span className="muted small">
      Today: <b>{today.length}</b> puzzle{today.length === 1 ? '' : 's'} · {wins} solved · {Math.max(1, Math.round(ms / 60000))} min
      {!hideRating && today.some((a) => a.rated) && (
        <>
          {' '}
          · <b className={diff >= 0 ? 'good-text' : 'warn-text'}>{diff >= 0 ? `+${diff}` : diff}</b> on Lichess
        </>
      )}
    </span>
  );
}

/** Your recent puzzles, and totals over the last 30 days. */
function History({ hideRating, noRatings = false }: { hideRating: boolean; noRatings?: boolean }) {
  const recent = useLiveQuery(() => db.puzzleLog.orderBy('startedAt').reverse().limit(15).toArray(), []);
  const month = useLiveQuery(() => db.puzzleLog.where('startedAt').aboveOrEqual(Date.now() - 30 * 86_400_000).toArray(), []);
  const cards = useLiveQuery(() => db.tacticCards.toArray(), []);
  if (!recent || !month) return null;
  if (!recent.length) return null;
  const wins = month.filter((a) => a.win).length;
  // Why you missed (your taps), most common first — and what to do about the top one.
  const why = MISS_REASONS.map((r) => ({ ...r, n: month.filter((a) => a.reason === r.key).length }))
    .filter((r) => r.n > 0)
    .sort((x, y) => y.n - x.n);
  const waiting = (cards ?? []).filter(isOpen);
  const dueNow = waiting.filter((c) => isDueCard(c, Date.now())).length;
  const doneCount = (cards ?? []).filter(isDone).length;
  const minutes = Math.round(month.reduce((a, x) => a + x.ms, 0) / 60000);
  return (
    <div className="panel col puzzle-history" style={{ gap: 10 }}>
      <h2 style={{ margin: 0 }}>Your puzzles</h2>
      <div className="grid3">
        <Stat value={month.length} label="Puzzles (30 days)" />
        <Stat value={month.length ? `${Math.round((wins / month.length) * 100)}%` : '—'} label="Solved first time" />
        <Stat value={`${minutes} min`} label="Time on tactics (30 days)" hint="While the app was on screen — for the 1/3 balance of openings, games and tactics" />
      </div>
      {(why.length > 0 || waiting.length > 0 || doneCount > 0) && (
        <div className="col small puzzle-why" style={{ gap: 4 }}>
          {why.length > 0 && (
            <div>
              <span className="muted">Why you missed (30 days):</span>{' '}
              {why.map((r, i) => (
                <span key={r.key}>
                  {i > 0 && ' · '}
                  <b>{r.label}</b> {r.n}
                </span>
              ))}
              <div className="muted">Most often “{why[0].label.toLowerCase()}”: {why[0].tip}</div>
            </div>
          )}
          {(waiting.length > 0 || doneCount > 0) && (
            <div className="muted">
              Missed puzzles and your games' mistakes coming back: {dueNow} due now, {waiting.length - dueNow} later
              {doneCount > 0 && ` · ${doneCount} done`}
            </div>
          )}
        </div>
      )}
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>When</th>
              <th />
              {!noRatings && <th className="num">Rating</th>}
              <th className="hide-sm">Themes</th>
              <th className="num">Time</th>
              {!noRatings && (
                <th className="num" title="Change to your Lichess puzzle rating">
                  Lichess
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {recent.map((a) => (
              <tr key={a.id}>
                <td className="small">{fmtDate(a.startedAt)}</td>
                <td>
                  <a
                    {...attemptLink(a.puzzleId)}
                    className={a.win ? (a.soft ? 'soft-text' : 'good-text') : 'warn-text'}
                    title={`${a.soft ? 'Solved — a soft pass: you answered a reply you hadn\u2019t written when it came up. ' : ''}${a.puzzleId.startsWith('g:') ? 'Open the game at this move' : 'Open on Lichess'}`}
                  >
                    {a.win ? (a.soft ? '✓~' : '✓') : '✗'}
                  </a>
                </td>
                {!noRatings && <td className="num">{a.rating}</td>}
                <td className="small muted hide-sm">{a.themes.slice(0, 3).join(', ')}</td>
                <td className={`num small ${a.overTime ? 'warn-text' : ''}`} title={a.overTime ? 'Over your time per puzzle' : undefined}>
                  {fmtClock(a.ms)}
                </td>
                {!noRatings && <td className="num small">{hideRating || a.ratingDiff === undefined ? '—' : a.ratingDiff >= 0 ? `+${a.ratingDiff}` : a.ratingDiff}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

/**
 * What a position from your game needs, every card the same way: your move as it was in the game ("Your move, as in
 * your game vs …"), nothing said about what kind of mistake it was. Any move that holds counts (Stockfish judges it,
 * within the review's good-guess margin of its own move); your game's move again is a miss, and a miss plays their
 * best line after your move on the board. What kind of slip it was comes once it's over (GameNote).
 */
function gameCardProps(card: TacticCard | undefined) {
  const g = card?.game;
  // A card from Finish it (since removed: the move where a won position slipped): any move that keeps the
  // edge counts, not just Stockfish's.
  if (card?.puzzle.puzzle.id.startsWith('finish-')) {
    const you = puzzleStart(card.puzzle)?.color;
    return you
      ? {
          judgeAlt: (key: string, uci: string, expected?: string) => judgeAgainstBest(key, uci, undefined, you, expected ?? card.puzzle.puzzle.solution[0]),
          gameNote: <span className="muted small">The move where a won position slipped: find one that keeps the edge.</span>,
        }
      : {};
  }
  if (!card || !g) return {};
  const ply = cardPly(card);
  const start = puzzleStart(card.puzzle);
  const played = start && g.played ? playSan(start.pos, g.played)?.uci : undefined;
  const reviewNotes = <ReviewNotes gameId={g.id} ply={ply} played={`${moveNumberPrefix(ply, true)}${g.played}`} />;
  return {
    prompt: (
      <>
        <b>Your move</b>, as in your game vs <span className="keep-case">{g.opponent}</span> (move {Math.floor(ply / 2) + 1})
      </>
    ),
    played,
    // (Not looked for yet, Stockfish not answering: then the verdict doesn't say there are none.)
    variations: needsLine(card) ? undefined : solutionLines(card).slice(1),
    // (Your first move against the engine's; one further on in your line against the solution's there: wrong only when
    // it gives back a mistake's worth, as every other move did when the solution was worked out.)
    judgeAlt: (key: string, uci: string, expected?: string) =>
      expected ? judgeAgainstBest(key, uci, undefined, g.you, expected) : judgeAgainstBest(key, uci, g.best, g.you, card.puzzle.puzzle.solution[0], BETTER_MOVE_OK_LOSS),
    // Their line after your move: for your game's move the one kept with the card (once found, kept for next time).
    punish: async (key: string, uci: string) => {
      const mine = uci === played;
      const line = await punishingLine(key, uci, mine ? g.punishLine : undefined);
      if (mine && line.length > (g.punishLine?.length ?? 0)) void db.tacticCards.update(card.id, { 'game.punishLine': line });
      return line;
    },
    gameNote: <GameNote card={card} />,
    reviewNotes,
  };
}

/** Their side's turn to be found: the board stays yours, and another move that punishes about as well counts too. */
function theirProps(card: TacticCard, puzzle: LichessPuzzle) {
  const g = card.game!;
  return {
    orientation: g.you,
    prompt: (
      <>
        <b>Now their move</b>: find how they could punish <b>{playedMove(card)}</b>, your move in the game
      </>
    ),
    judgeAlt: (key: string, uci: string, expected?: string) =>
      expected ? judgeAgainstBest(key, uci, undefined, opposite(g.you), expected) : judgeAgainstBest(key, uci, g.after, opposite(g.you), puzzle.puzzle.solution[0], BETTER_MOVE_OK_LOSS),
  };
}

/** Your move in the game, numbered ("32...Kh6"). */
const playedMove = (card: TacticCard) => `${moveNumberPrefix(cardPly(card), true)}${card.game!.played}`;

/** The better move found, their tactic still to find: only what you played, not what was wrong with it. */
function PlayedNote({ card }: { card: TacticCard }) {
  return (
    <span>
      In the game you played <span className="nowrap"><b>{playedMove(card)}</b> <CardMark card={card} /></span>. What did they have after that?
    </span>
  );
}

/** A card as it's put now: an older punishment card put the new way (lib/tacticCards reformed), from scratch. */
function asPutNow(c: CurrentPuzzle): CurrentPuzzle {
  const card = reformed(c.card!);
  return { ...c, puzzle: card.puzzle, card, solver: undefined };
}

/**
 * What you wrote about the move when you reviewed the game (the three whys), if you did. Its moves are links, as in
 * the review: point at one and the board shows it, read from after your move, before it, or by its number in the game.
 */
function ReviewNotes({ gameId, ply, played }: { gameId: string; ply: number; played: string }) {
  const game = useLiveQuery(() => db.games.get(gameId).then((g) => g ?? null), [gameId]);
  const sans = game?.sans.join(' ');
  const ctx = useMemo((): NoteContext | undefined => {
    if (!sans) return undefined;
    const at = positionsOf(sans.split(' '));
    if (!at[ply]) return undefined;
    return { bases: at[ply + 1] ? [at[ply + 1], at[ply]] : [at[ply]], basePlies: at[ply + 1] ? [ply + 1, ply] : [ply], game: at };
  }, [sans, ply]);
  const t = game?.thinking?.[String(ply)];
  // (Why the better move is better: read from after that move, the one you were asked about.)
  const better = t?.better ?? game?.review?.best[ply] ?? undefined;
  const betterCtx = useMemo(() => ctx?.game?.[ply] && insteadContext(ctx.game[ply], better, ply, ctx.game), [ctx, ply, better]);
  if (!game || !t || t.skipped || !(t.reason || t.note || t.wrong || t.works || t.next)) return null;
  const reason = t.reason && WHY_REASONS.find((r) => r.key === t.reason);
  const text = (s: string, from = ctx) => (from ? <NoteText text={s} ctx={from} orientation={game.userColor} /> : s);
  return (
    <div className="review-notes small">
      <div className="muted">What you wrote when you reviewed the game</div>
      {reason && (
        <div>
          <span className="muted">What went wrong:</span> {reason.label}
        </div>
      )}
      {t.note && (
        <div>
          <span className="muted">Why you played {played}:</span> {text(t.note)}
        </div>
      )}
      {t.wrong && (
        <div>
          <span className="muted">Why it isn't ideal:</span> {text(t.wrong)}
        </div>
      )}
      {t.works && (
        <div>
          <span className="muted">Why the better move is better:</span> {text(t.works, betterCtx ?? ctx)}
        </div>
      )}
      {t.next && (
        <div>
          <b>Next time I will</b> {text(t.next)}
        </div>
      )}
    </div>
  );
}

/**
 * Once a position from your game is over: what you played there and what they replied, and what kind of slip it
 * was in the game (lib/slipReveal: the Games tab's kinds, "Allowed their tactic (17...Nxe4 won a piece)"). A review
 * from before lines were kept gets the lines it needs from the engine first.
 */
function GameNote({ card }: { card: TacticCard }) {
  const g = card.game!;
  const once = momentState(useLiveQuery(() => db.tacticCards.get(card.id), [card.id])) === 'once' && cardJudgement(card);
  const ply = cardPly(card);
  const game = useLiveQuery(() => db.games.get(g.id).then((x) => x ?? null), [g.id]);
  const reveal = useMemo(() => (game ? revealSlip(game, ply, { before: g.best, after: g.after }) : undefined), [game, ply, g.best, g.after]);
  const wants = !!reveal?.wantsLines;
  useEffect(() => {
    if (wants) void fillSlipLines(g.id, ply);
  }, [wants, g.id, ply]);
  const reply = g.theyPlayed ? `${moveNumberPrefix(ply + 1, true)}${g.theyPlayed}` : undefined;
  // (Where many moves held, their reply is what punished it, or didn't.)
  const found = g.held && g.theyPlayed && g.punishLine?.[0] && theirUci(card, g.theyPlayed) === g.punishLine[0];
  return (
    <span className="col" style={{ gap: 4 }}>
      <span>
        Against <span className="keep-case">{g.opponent}</span> on {fmtDate(g.playedAt)} you played{' '}
        <span className="nowrap">
          <b>
            {moveNumberPrefix(ply, true)}
            {g.played}
          </b>{' '}
          <CardMark card={card} />
        </span>
        {g.best && g.after && (
          <span className="muted" title="The evaluation before your move (with best play) and after it (White's view)">
            {' '}
            ({formatEvalShort(g.best)} → {formatEvalShort(g.after)})
          </span>
        )}
        {g.held && reply && <>, and they {found ? 'found the punishment' : <>let you off with {reply}</>}</>} ·{' '}
        <a href={href(`games/${encodeURIComponent(g.id)}`, { ply: String(ply) })} title="Open the game's review at this move">
          open the game
        </a>
      </span>
      {reveal && (
        <span className="slip-reveal">
          In your game this was: <b>{reveal.name}</b>
          {reveal.detail && <span className="muted"> ({reveal.detail})</span>}
        </span>
      )}
      {once && (
        <span className="muted">
          Solve it once more on another day, and <SlipMark judgement={once} title="" /> turns into <SlipMark won title="" />
        </span>
      )}
    </span>
  );
}

/** Their reply in the game (SAN) as a move from the position after yours (UCI): a card's position is before your move. */
function theirUci(card: TacticCard, san: string): string | undefined {
  const start = puzzleStart(card.puzzle);
  const g = card.game;
  const after = start && g?.played ? playSan(start.pos, g.played)?.pos : undefined;
  return after ? playSan(after, san)?.uci : undefined;
}
