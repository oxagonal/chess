/**
 * The Puzzles tab: Lichess puzzles — the tactics third of the 1/3 rule (issue #1: openings, games and
 * their review, tactics). Picked by Lichess as a healthy mix, from your own openings or by theme, at
 * the difficulty you choose; solved here on the board. With Lichess connected (puzzle permissions)
 * they're picked around your Lichess puzzle rating, and your results can count toward it. Every
 * puzzle is kept in your history (synced), with the time it took — for the 1/3 balance.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { ENDGAME_DRILLS } from '../data/endgames';
import { isDue } from '../lib/endgame';
import { updateSettings, useSettings } from '../db/settings';
import { useChaptersAndSets } from '../db/scopes';
import { useOpeningIndex } from '../components/ChapterTree';
import { ConnectLichessButton } from '../components/LichessConnect';
import { Stat, TableWrap, fmtDate } from '../components/ui';
import { PHONE_QUERY, startOfToday, useActivityClock, useChapterGraphs, useMediaQuery, useNow } from '../hooks';
import { fmtDuration, weekStart } from '../lib/plan';
import { chapterPosition } from '../lib/chapters';
import type { Color } from '../lib/chess';
import { PuzzleSolver } from '../components/PuzzleSolver';
import { nameParts } from '../lib/openingNames';
import { difficultyAdvice, openingAngle, PUZZLE_DIFFICULTIES, PUZZLE_THEMES, puzzleStart, stepDifficulty, type LichessPuzzle, type PuzzleDifficulty } from '../lib/puzzle';
import { clock as fmtClock } from '../lib/quickReview';
import type { PuzzleAttempt } from '../lib/types';
import { puzzleTilt } from '../lib/tilt';
import { BETTER_MOVE_OK_LOSS, cardId, gameMistakes, isDueCard, missedCard, MISS_REASONS, needsLine, needsUpgrade, reviewed, startOfDay, type MissReason, type TacticCard } from '../lib/tacticCards';
import { addGameCards, holdsUp, judgeAgainstBest, prepareGameCard, pruneGameCards } from '../services/tactics';
import { formatEvalShort } from '../lib/review';
import { WHY_REASONS } from '../lib/threeWhys';
import { compactLine, moveNumberPrefix, playSan, playUci } from '../lib/chess';
import { MiniBoard } from '../components/MiniBoard';
import { href } from '../router';
import type { PageProps } from '../App';
import { startLichessLogin } from '../services/lichessAuth';
import { fetchPuzzles, hasScope, reportPuzzles, type Glicko } from '../services/puzzles';

const LICHESS = 'https://lichess.org';
const DIFFICULTY_LABEL: Record<PuzzleDifficulty, string> = {
  easiest: 'Easiest (−600)',
  easier: 'Easier (−300)',
  normal: 'Normal',
  harder: 'Harder (+300)',
  hardest: 'Hardest (+600)',
};

/**
 * What a block is made of: today's mix (what's due to solve again, every other puzzle, and new ones),
 * only your games' mistakes, only puzzles you missed, or only new puzzles.
 */
export type PuzzleMode = 'all' | 'games' | 'missed' | 'new';
const MODES: PuzzleMode[] = ['all', 'games', 'missed', 'new'];
const MODE_LABEL: Record<PuzzleMode, string> = { all: "Today's puzzles", games: 'Your game mistakes', missed: 'Puzzles you missed', new: 'New puzzles' };

/** Your Lichess puzzle rating, as last heard from Lichess (for the home page between blocks). */
let lastGlicko: Glicko | undefined;

export function PuzzlesPage({ route }: PageProps) {
  // Tactics: a third of your training (the Plan tab).
  useActivityClock({ third: 'tactics', what: 'puzzles' });
  const settings = useSettings();
  const go = route.query.get('go') as PuzzleMode | null;
  if (!settings.loaded) return null;
  if (go && MODES.includes(go)) return <SessionPage mode={go} />;
  return <PuzzleHome />;
}

/** Solving: one screen on a phone, with the way back to the puzzles home. */
function SessionPage({ mode }: { mode: PuzzleMode }) {
  const settings = useSettings();
  const phone = useMediaQuery(PHONE_QUERY);
  const back = (
    <a className="btn small ghost" href={href('puzzles')} title="Back to Exercises (your block is kept)">
      ‹ Exercises
    </a>
  );
  return (
    <div className={`col puzzles ${phone ? 'phone' : ''}`} style={phone ? undefined : { gap: 14 }}>
      <div className="pz-live">
        <PuzzleSession key={`${mode}|${settings.puzzleAngle}|${settings.puzzleDifficulty}`} mode={mode} onGlicko={(g) => (lastGlicko = g)} back={back} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the home */

const DAY = 86_400_000;

/** When, in words: "later today", "tomorrow", "on Friday", "on 12 Dec". */
function whenLabel(t: number, now: number): string {
  const days = Math.round((startOfDay(t) - startOfDay(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return `on ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

/**
 * The puzzles home: how many positions you have to solve again today — your games' mistakes and the
 * puzzles you missed — and a block of any of them, or of new puzzles, in a tap; how your tactics time
 * is going this week; your settings and history.
 */
function PuzzleHome() {
  const settings = useSettings();
  const now = useNow(60_000);
  // A finished block (or one with all its puzzles done) is over once you're back here.
  useState(() => {
    if (currentBlock && (currentBlock.stage === 'summary' || currentBlock.attempts.length >= currentBlock.size)) currentBlock = null;
  });
  const b = useBlock();
  // (Your rating stays hidden during a block; one you've started counts as waiting for you.)
  const active = blockActive(b);
  const waiting = active && !!b?.attempts.length;
  const cards = useLiveQuery(() => db.tacticCards.toArray(), []);
  // Cards an older rule made that aren't real mistakes (a swing at +9, the engine's own move): gone.
  useEffect(() => {
    void pruneGameCards();
  }, []);
  const from = weekStart(now);
  const week = useLiveQuery(() => db.activity.where('start').aboveOrEqual(from).toArray(), [from]);
  // Games you've reviewed whose mistakes aren't here yet (reviewed before this, or the computer review came later).
  const unadded = useLiveQuery(async () => {
    const reviewed = await db.games.where('playedAt').aboveOrEqual(Date.now() - 90 * DAY).filter((g) => !!g.reviewedAt).toArray();
    const have = new Set((await db.tacticCards.where('id').startsWith('g:').primaryKeys()).map((id) => String(id).slice(2, String(id).lastIndexOf(':'))));
    return reviewed.filter((g) => !have.has(g.id) && gameMistakes(g).length > 0);
  }, []);
  const [adding, setAdding] = useState<{ done: number; total: number }>();
  const openings = useOpeningAngles();
  // Endgame drills due (and new ones from your games), and how many of the classics you've done.
  const endgames = useLiveQuery(async () => {
    const rows = await db.endgames.toArray();
    const t = Date.now();
    return {
      due: rows.filter((p) => isDue(p, t) || (p.source === 'game' && !!p.fen && !p.tries)).length,
      done: ENDGAME_DRILLS.filter((d) => rows.some((p) => p.id === d.id && p.clean > 0)).length,
    };
  }, [now]);
  if (!cards) return null;

  const count = (source: TacticCard['source']) => {
    const live = cards.filter((c) => c.source === source && !c.retired);
    return { due: live.filter((c) => c.due <= now).length, soon: live.filter((c) => c.due > now && c.due <= now + 7 * DAY).length };
  };
  const games = count('game');
  const missed = count('puzzle');
  const due = games.due + missed.due;
  const upcoming = cards.filter((c) => !c.retired && c.due > now);
  const nextAt = upcoming.length ? Math.min(...upcoming.map((c) => c.due)) : undefined;
  const nextCount = nextAt === undefined ? 0 : upcoming.filter((c) => startOfDay(c.due) === startOfDay(nextAt)).length;
  const later = (n: number) => (n ? `${n} more this week` : '');
  const angle =
    settings.puzzleAngle === 'mix'
      ? 'A healthy mix'
      : (PUZZLE_THEMES.find(([k]) => k === settings.puzzleAngle)?.[1] ?? openings.find((o) => o.angle === settings.puzzleAngle)?.name ?? settings.puzzleAngle.replace(/_/g, ' '));
  // Tactics this week, against its share of your week: your plan's tactics slots, else a third of your hours.
  const slots = settings.planSlots.filter((x) => x.third === 'tactics');
  const target = (slots.length ? slots.reduce((t, x) => t + x.minutes, 0) : settings.weeklyMinutes / 3) * 60_000;
  const spent = (week ?? []).filter((a) => a.third === 'tactics').reduce((t, a) => t + a.ms, 0);

  const addMistakes = async () => {
    const list = unadded ?? [];
    setAdding({ done: 0, total: list.length });
    for (const [i, g] of list.entries()) {
      await addGameCards(g).catch(() => 0);
      setAdding({ done: i + 1, total: list.length });
    }
    setAdding(undefined);
  };

  return (
    <div className="col puzzles-home" style={{ gap: 14 }}>
      <div className="hero pz-hero">
        <div className="row">
          <div className="col" style={{ gap: 4 }}>
            <h1 style={{ margin: 0 }}>{waiting && b ? `${MODE_LABEL[b.mode]}: ${b.attempts.length} of ${b.size} done` : due ? `${due} to solve again` : 'Nothing to solve again today'}</h1>
            <p className="muted" style={{ margin: 0 }}>
              {waiting
                ? 'Your block is waiting where you left it.'
                : due
                  ? `${[games.due && `${games.due} from your games`, missed.due && `${missed.due} you missed`].filter(Boolean).join(' · ')}, mixed in with new puzzles.`
                  : nextAt !== undefined
                    ? `The next ${nextCount === 1 ? 'one comes' : `${nextCount} come`} back ${whenLabel(nextAt, now)}. Time for new puzzles.`
                    : 'Puzzles you miss, and the mistakes from games you review, come back here to solve again.'}
            </p>
          </div>
          <span className="spacer" />
          <a className="btn primary" href={href('puzzles', { go: waiting && b ? b.mode : 'all' })}>
            {waiting ? 'Continue' : due ? 'Start' : 'New puzzles'}
          </a>
        </div>
        <div className="pz-week" title="While Tabiya's puzzles are on screen. Your target is a third of your weekly hours, or your plan's tactics slots (Plan tab).">
          <div className="row small" style={{ gap: 8 }}>
            <span>
              Tactics this week: <b>{fmtDuration(spent)}</b> <span className="muted">of {fmtDuration(target)}</span>
            </span>
            <span className="spacer" />
            <TodayTally hideRating={active} />
            {lastGlicko && !active && (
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

      <ConnectionNote connected={!!settings.lichessToken} canRead={hasScope(settings, 'puzzle:read')} />

      <div className="panel pz-modes">
        <a className="pz-mode" href={href('puzzles', { go: 'games' })}>
          <span className="pz-mode-text">
            <b>Your game mistakes</b>
            <span className="muted small">The move you missed, or how they could have punished your blunder, then a better move. All of them at once.</span>
          </span>
          <ModeCount due={games.due} later={later(games.soon)} />
        </a>
        {!!unadded?.length && (
          <div className="pz-mode-extra small">
            {adding ? (
              <span className="muted">
                Adding the mistakes… {adding.done} of {adding.total} games
              </span>
            ) : (
              <>
                <span className="muted">
                  {unadded.length} game{unadded.length === 1 ? '' : 's'} you reviewed {unadded.length === 1 ? 'has' : 'have'} mistakes that aren't here yet.
                </span>{' '}
                <button className="linklike small" onClick={() => void addMistakes()}>
                  Add them
                </button>
              </>
            )}
          </div>
        )}
        <a className="pz-mode" href={href('puzzles', { go: 'missed' })}>
          <span className="pz-mode-text">
            <b>Puzzles you missed</b>
            <span className="muted small">Solved again from scratch, after 1, 3, 7 and 30 days, until you get one twice in a row.</span>
          </span>
          <ModeCount due={missed.due} later={later(missed.soon)} />
        </a>
        <a className="pz-mode" href={href('puzzles', { go: 'new' })}>
          <span className="pz-mode-text">
            <b>New puzzles</b>
            <span className="muted small">
              {angle} · {DIFFICULTY_LABEL[settings.puzzleDifficulty].replace(/ \(.*\)$/, '').toLowerCase()} · from Lichess
            </span>
          </span>
          <span className="pz-mode-go">›</span>
        </a>
        <a className="pz-mode" href={href('endgames')}>
          <span className="pz-mode-text">
            <b>Endgames</b>
            <span className="muted small">Win or hold against perfect defence (counts as study).</span>
          </span>
          {endgames && <ModeCount due={endgames.due} later={endgames.due ? '' : `${endgames.done} of ${ENDGAME_DRILLS.length} done`} />}
        </a>
      </div>

      <details className="panel pz-settings-box">
        <summary>
          <b>Settings</b>{' '}
          <span className="muted small">
            · blocks of {settings.puzzleBlock} · {settings.puzzleBudgetMin} min each{settings.puzzleWrite ? ' · write the line first' : ''}
          </span>
        </summary>
        <PuzzlePicker canWrite={hasScope(settings, 'puzzle:write')} />
      </details>

      <History hideRating={active} />
    </div>
  );
}

/** How many of a kind are due now (and how many more this week). */
function ModeCount({ due, later }: { due: number; later: string }) {
  return (
    <span className="pz-mode-count">
      {due ? <span className="badge due">{due}</span> : <span className="muted small">none today</span>}
      {later && <span className="muted small">{later}</span>}
    </span>
  );
}

/* --------------------------------------------------------------- the block */

/** A puzzle done in this block. */
interface BlockAttempt {
  puzzle: LichessPuzzle;
  /** A card's attempt (a puzzle you missed before, or one of your games' mistakes). */
  card?: TacticCard;
  win: boolean;
  soft?: boolean;
  overTime?: boolean;
  ms: number;
  rated: boolean;
  ratingDiff?: number;
}

/**
 * A block of puzzles — how many is decided before you start (Studer's rule for games, kept for
 * puzzles): what you've done, and where you are: solving, a breather when the signs of tilt show, or
 * the summary at the end; and your misses when you go over them. Kept while the app is open, so
 * leaving the tab doesn't start a new block.
 */
interface Block {
  mode: PuzzleMode;
  size: number;
  startedAt: number;
  attempts: BlockAttempt[];
  /** Attempts before this index were already let go with "Keep going". */
  resumeAt: number;
  stage: 'solve' | 'breather' | 'summary';
  /** Why the breather. */
  reason?: string;
}

let currentBlock: Block | null = null;
const blockListeners = new Set<() => void>();
function setBlock(b: Block | null) {
  currentBlock = b;
  blockListeners.forEach((l) => l());
}
function subscribeBlock(l: () => void) {
  blockListeners.add(l);
  return () => {
    blockListeners.delete(l);
  };
}
function useBlock(): Block | null {
  return useSyncExternalStore(subscribeBlock, () => currentBlock);
}
/** A block is under way (not at its summary): your rating stays out of sight until it ends. */
function blockActive(b: Block | null): boolean {
  return !!b && b.stage !== 'summary';
}
/** Your misses in the block, each once. */
function blockMisses(b: Block): BlockAttempt[] {
  const out = new Map<string, BlockAttempt>();
  for (const a of b.attempts) if (!a.win) out.set(a.puzzle.puzzle.id, a);
  return [...out.values()];
}

/** What connecting Lichess (with puzzle permissions) adds, when it isn't. */
function ConnectionNote({ connected, canRead }: { connected: boolean; canRead: boolean }) {
  if (canRead) return null;
  return (
    <div className="note row" style={{ gap: 10 }}>
      <span style={{ flex: 1 }}>
        {connected
          ? 'Your Lichess connection is from before puzzles: reconnect once to get puzzles at your Lichess puzzle rating (ones you haven’t played) and to count your results there.'
          : 'Connect Lichess to get puzzles at your Lichess puzzle rating and to count your results there. Without it, puzzles are picked around 1500 and kept only here.'}
      </span>
      {connected ? (
        <button className="primary small" onClick={() => startLichessLogin()}>
          Reconnect Lichess
        </button>
      ) : (
        <ConnectLichessButton />
      )}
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
      <label className="field">
        <span>Difficulty</span>
        <select value={settings.puzzleDifficulty} onChange={(e) => updateSettings({ puzzleDifficulty: e.target.value as PuzzleDifficulty })}>
          {PUZZLE_DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {DIFFICULTY_LABEL[d]}
            </option>
          ))}
        </select>
      </label>
      <label className="field" title="Decide before you start: a block of puzzles, then a short break and your misses. A change applies to the next block.">
        <span>Block</span>
        <select
          value={settings.puzzleBlock}
          onChange={(e) => {
            const size = Number(e.target.value);
            void updateSettings({ puzzleBlock: size });
            if (currentBlock && !currentBlock.attempts.length) setBlock({ ...currentBlock, size });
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
      <label className="check" title={canWrite ? undefined : 'Connect Lichess (with puzzle permissions) first'}>
        <input type="checkbox" disabled={!canWrite} checked={canWrite && settings.puzzleRated} onChange={(e) => updateSettings({ puzzleRated: e.target.checked })} />
        <span className="small">Count toward my Lichess puzzle rating</span>
      </label>
      {phone && (
        <label className="check" title="Also in training and the builder (Settings)">
          <input type="checkbox" checked={settings.thumbRight} onChange={(e) => updateSettings({ thumbRight: e.target.checked })} />
          <span className="small">
            <b>Right thumb</b> — Check, Next and Replay on the right of the bottom row (the move arrows on the left)
          </span>
        </label>
      )}
    </div>
  );
}

/** Time on a puzzle while the app is on screen (switching away doesn't count). */
function useVisibleClock() {
  const c = useRef<{ spent: number; since: number | null }>({ spent: 0, since: null });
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
interface Current {
  puzzle: LichessPuzzle;
  startedAt: number;
  card?: TacticCard;
}

function PuzzleSession({ mode, onGlicko, back }: { mode: PuzzleMode; onGlicko: (g: Glicko) => void; back: ReactNode }) {
  // A block of another kind isn't carried on here: this one starts fresh.
  useState(() => {
    if (currentBlock && currentBlock.mode !== mode) currentBlock = null;
  });
  const settings = useSettings();
  /** Only what's due to solve again (no new puzzles from Lichess). */
  const cardsOnly = mode === 'games' || mode === 'missed';
  const angle = settings.puzzleAngle;
  const difficulty = settings.puzzleDifficulty;
  const [queue, setQueue] = useState<LichessPuzzle[]>([]);
  const [cur, setCur] = useState<Current>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ ratingDiff?: number; rated: boolean }>();
  const clock = useVisibleClock();
  const b = useBlock();
  const seen = useRef(new Set<string>());
  const report = settings.puzzleRated && hasScope(settings, 'puzzle:write');

  const add = useCallback((ps: LichessPuzzle[]) => {
    const fresh = ps.filter((p) => !seen.current.has(p.puzzle.id));
    fresh.forEach((p) => seen.current.add(p.puzzle.id));
    setQueue((q) => [...q, ...fresh]);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const r = await fetchPuzzles(angle, { nb: 10, difficulty });
      if (r.glicko) onGlicko(r.glicko);
      if (!r.puzzles.length) setError('Lichess sent no puzzles for that — try another opening or theme.');
      add(r.puzzles);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [angle, difficulty, add, onGlicko]);

  const begin = useCallback(
    (p: LichessPuzzle, card?: TacticCard, size = settings.puzzleBlock) => {
      if (!puzzleStart(p)) {
        if (card) doneCards.current.add(card.id);
        else setQueue((q) => q.filter((x) => x !== p));
        return;
      }
      setResult(undefined);
      if (!currentBlock) setBlock({ mode, size, startedAt: Date.now(), attempts: [], resumeAt: 0, stage: 'solve' });
      setCur({ puzzle: p, startedAt: Date.now(), card });
      clock.reset();
    },
    [clock, settings.puzzleBlock, mode],
  );
  // Puzzles you missed before and your games' mistakes, due to solve again: mixed in, every other
  // puzzle (or only them, or none).
  const due = useLiveQuery(
    async () =>
      mode === 'new' ? [] : (await db.tacticCards.where('due').belowOrEqual(Date.now()).toArray()).filter((c) => isDueCard(c, Date.now()) && (mode === 'all' || (c.source === 'game') === (mode === 'games'))),
    [mode],
  );
  const doneCards = useRef(new Set<string>());
  const lastWasCard = useRef(false);
  // Not-really-mistake cards go before the first one is picked (see pruneGameCards).
  const [pruned, setPruned] = useState(false);
  useEffect(() => {
    void pruneGameCards().then((gone) => {
      // (What's due may not have caught up with the deletion yet.)
      for (const id of gone) doneCards.current.add(id);
      setPruned(true);
    });
  }, []);

  useEffect(() => {
    if (!cardsOnly && !queue.length && !loading && !error) void load();
  }, [cardsOnly, queue.length, loading, error, load]);
  // The next puzzle — unless the block is at a breather or its end: a card that's due (every other
  // puzzle, while there are some), else the next from Lichess.
  const solving = !b || b.stage === 'solve';
  const upgrading = useRef(false);
  useEffect(() => {
    if (cur || !solving || !due || !pruned || upgrading.current) return;
    const left = due.filter((c) => !doneCards.current.has(c.id));
    const card = left[0];
    // Your game mistakes: all that are due, in one go (quick to solve, and nothing rated to tilt over).
    // Missed puzzles: a block as long as what's due (up to your block size).
    const size = mode === 'games' ? Math.max(1, left.length) : cardsOnly ? Math.max(1, Math.min(settings.puzzleBlock, left.length)) : settings.puzzleBlock;
    if (card && (cardsOnly || !lastWasCard.current || !queue.length)) {
      if (!needsUpgrade(card) && !needsLine(card)) return begin(card.puzzle, card, size);
      // Made before blunders became punishment cards (sorted again), or before cards asked for the
      // engine's whole line: brought up to date first.
      upgrading.current = true;
      void prepareGameCard(card)
        .catch(() => card)
        .then((c) => {
          upgrading.current = false;
          begin(c.puzzle, c, size);
        });
    } else if (!cardsOnly && queue.length) begin(queue[0]);
    // Nothing more due: the block ends here.
    else if (cardsOnly && currentBlock?.attempts.length && currentBlock.stage === 'solve') setBlock({ ...currentBlock, stage: 'summary' });
  }, [cur, queue, begin, solving, due, pruned, cardsOnly, settings.puzzleBlock, mode]);

  const budgetMs = settings.puzzleBudgetMin * 60_000;
  const finish = async (c: Current, win: boolean, soft = false) => {
    const ms = clock.elapsed();
    const overTime = ms > budgetMs;
    const attempt: PuzzleAttempt = {
      id: `${c.puzzle.puzzle.id}|${c.startedAt}`,
      puzzleId: c.puzzle.puzzle.id,
      rating: c.puzzle.puzzle.rating,
      themes: c.puzzle.puzzle.themes,
      angle,
      win,
      ...(soft ? { soft: true } : {}),
      ...(overTime ? { overTime: true } : {}),
      ...(c.card ? { review: true } : {}),
      ms: Math.round(ms),
      startedAt: c.startedAt,
    };
    if (currentBlock) setBlock({ ...currentBlock, attempts: [...currentBlock.attempts, { puzzle: c.puzzle, card: c.card, win, soft, overTime, ms, rated: false }] });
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
      const r = await reportPuzzles(angle, [{ id: attempt.puzzleId, win, rated: true }], { nb: queue.length < 4 ? 10 : 0, difficulty });
      const diff = r.rounds.find((x) => x.id === attempt.puzzleId)?.ratingDiff;
      await db.puzzleLog.update(attempt.id, { reported: true, rated: true, ratingDiff: diff });
      if (r.glicko) onGlicko(r.glicko);
      add(r.puzzles);
      setResult({ rated: true, ratingDiff: diff });
      if (currentBlock)
        setBlock({ ...currentBlock, attempts: currentBlock.attempts.map((a) => (a.puzzle === c.puzzle ? { ...a, rated: true, ratingDiff: diff } : a)) });
    } catch (e) {
      setResult({ rated: false });
      setError(`Not counted on Lichess: ${(e as Error).message}`);
    }
  };

  /** Why you missed it: kept with the attempt and the card (the pattern shows on this page). */
  const saveReason = async (c: Current, r: MissReason) => {
    await db.puzzleLog.update(`${c.puzzle.puzzle.id}|${c.startedAt}`, { reason: r });
    await db.tacticCards.update(cardId(c.puzzle.puzzle.id), { reason: r });
  };

  // After each puzzle: the block's end, a breather if you're tilting, or the next one.
  const next = () => {
    if (cur?.card) doneCards.current.add(cur.card.id);
    else setQueue((q) => q.slice(1));
    lastWasCard.current = !!cur?.card;
    setCur(undefined);
    const bl = currentBlock;
    if (!bl) return;
    if (bl.attempts.length >= bl.size) return setBlock({ ...bl, stage: 'summary' });
    // (No breathers in your game mistakes: you go through them all at once.)
    const reason = bl.mode === 'games' ? undefined : puzzleTilt(bl.attempts.slice(bl.resumeAt));
    if (reason) setBlock({ ...bl, stage: 'breather', reason });
  };
  const solveMode = settings.puzzleWrite ? 'write' : 'play';

  // The way back to the puzzles home, always at hand (the block's bar has it while solving).
  const bar = (
    <div className="row pz-toolbar">
      {back}
      <b>{MODE_LABEL[mode]}</b>
    </div>
  );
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
      <div className="panel col breather" style={{ gap: 10 }}>
        <h2 style={{ margin: 0 }}>Take a breather</h2>
        <p style={{ margin: 0 }}>
          <b>{b.reason ? b.reason[0].toUpperCase() + b.reason.slice(1) : 'Time for a pause'}.</b> This is where puzzles turn into guessing, and the urge to win one back makes it worse. Stand up, get some
          water, come back calm — or stop here. Your misses come back tomorrow, to solve again cold.
        </p>
        <div className="row">
          <button className="primary" onClick={() => setBlock({ ...b, stage: 'summary' })}>
            End the block here
          </button>
          <span className="spacer" />
          <button className="small ghost" onClick={() => setBlock({ ...b, stage: 'solve', reason: undefined, resumeAt: b.attempts.length })}>
            Keep going anyway
          </button>
        </div>
      </div>
      </>
    );

  if (!cur && cardsOnly && due && !due.some((c) => !doneCards.current.has(c.id)))
    return (
      <>
        {bar}
        <div className="panel col" style={{ gap: 10 }}>
          <b>Nothing to solve again here today.</b>
          <span className="muted small">{mode === 'games' ? 'Mistakes from the games you review come back here the next day, then spaced out.' : 'Puzzles you miss come back here the next day, then spaced out.'}</span>
          <div className="row">
            <a className="btn primary small" href={href('puzzles', { go: 'new' })}>
              New puzzles instead
            </a>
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
            <button className="small" style={{ alignSelf: 'flex-start' }} onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : (
          <div className="muted">Getting puzzles from Lichess…</div>
        )}
      </div>
      </>
    );

  // Has this puzzle's result gone into the block yet?
  const recorded = !!b?.attempts.some((a) => a.puzzle === cur.puzzle);
  const lastOne = !!b && b.attempts.length + (recorded ? 0 : 1) >= b.size;
  return (
    <div className="col pz-session" style={{ gap: 8 }}>
      {b ? <BlockProgress b={b} current={!recorded} review={cur.card} back={back} /> : bar}
      <PuzzleSolver
        key={`${cur.puzzle.puzzle.id}|${cur.startedAt}`}
        puzzle={cur.puzzle}
        mode={solveMode}
        report={report && !cur.card}
        review={!!cur.card}
        onReason={(r) => void saveReason(cur, r)}
        {...gameCardProps(cur.card)}
        result={result}
        error={error}
        hideRating={blockActive(b)}
        timer={{ elapsed: clock.elapsed, budgetMs }}
        onResult={(win, soft) => void finish(cur, win, soft)}
        onNext={next}
        nextLabel={lastOne ? (b?.size === 1 ? 'Done →' : 'End of the block →') : 'Next puzzle →'}
      />
    </div>
  );
}

/** Where you are in the block: a dot per puzzle — solved, missed, this one, to come. */
function BlockProgress({ b, current, review, back }: { b: Block; current: boolean; review?: TacticCard; back: ReactNode }) {
  const n = b.attempts.length + (current ? 1 : 0);
  return (
    <div className="row puzzle-block-bar">
      {back}
      <b>{b.size === 1 ? 'One puzzle' : `Puzzle ${Math.min(n, b.size)} of ${b.size}`}</b>
      {review && (
        <span className="badge" title={`${review.game ? (review.game.kind === 'punish' ? 'A blunder from your game: find their punishment, then a better move' : 'A mistake from your game') : 'You missed it'} ${fmtDate(review.createdAt)}${review.streak ? ` — solved again ${review.streak}× since` : ''}: solve it from scratch`}>
          {review.game ? `↻ ${review.game.kind === 'punish' ? 'your blunder' : 'from your game'} vs ${review.game.opponent}` : '↻ one you missed'}
        </span>
      )}
      <span className="block-dots" aria-hidden>
        {Array.from({ length: Math.max(b.size, b.attempts.length) }, (_, i) => (
          <span
            key={i}
            className={`block-dot ${i < b.attempts.length ? (b.attempts[i].win ? (b.attempts[i].soft ? 'win soft' : 'win') : 'miss') : i === b.attempts.length && current ? 'now' : ''}`}
          />
        ))}
      </span>
    </div>
  );
}

/** The end of a block: how it went, your misses, and a break before anything else. */
function BlockSummary({ b, budgetMs, onAnother }: { b: Block; budgetMs: number; onAnother: () => void }) {
  const settings = useSettings();
  const n = b.attempts.length;
  const advice = difficultyAdvice(b.attempts, budgetMs);
  const budgetMin = budgetMs / 60_000;
  const next = advice.step ? stepDifficulty(settings.puzzleDifficulty, advice.step) : undefined;
  const wins = b.attempts.filter((a) => a.win).length;
  const soft = b.attempts.filter((a) => a.soft).length;
  const misses = blockMisses(b);
  const minutes = Math.max(1, Math.round(b.attempts.reduce((s, a) => s + a.ms, 0) / 60_000));
  const rated = b.attempts.filter((a) => a.rated && a.ratingDiff !== undefined);
  const diff = rated.reduce((s, a) => s + (a.ratingDiff ?? 0), 0);
  // Just one puzzle: how it went, and another if you like — no block's worth of numbers or break.
  if (b.size === 1 && n === 1) {
    const a = b.attempts[0];
    return (
      <div className="panel col block-summary" style={{ gap: 10 }}>
        <h2 style={{ margin: 0 }}>{a.win ? (a.soft ? '✓ Solved (soft)' : '✓ Solved') : '✗ Missed'}</h2>
        <p className="small" style={{ margin: 0 }}>
          {fmtClock(a.ms)}
          {a.overTime ? ` — over your ${budgetMin} min` : ''}
          {rated.length > 0 && (
            <>
              {' '}
              · Lichess rating <b className={diff >= 0 ? 'good-text' : 'warn-text'}>{diff >= 0 ? `+${diff}` : diff}</b>
            </>
          )}
          {!a.win && ' · it comes back from tomorrow, to solve again from scratch'}
        </p>
        <div className="row">
          <button className="primary" onClick={onAnother}>
            Another puzzle
          </button>
          <a className="btn ghost" href={href('puzzles')}>
            Back to Exercises
          </a>
        </div>
      </div>
    );
  }
  const games = b.mode === 'games';
  // The difficulty only picks new puzzles from Lichess: nothing to say about a run of cards.
  const fresh = b.attempts.some((a) => !a.card);
  return (
    <div className="panel col block-summary" style={{ gap: 12 }}>
      <h2 style={{ margin: 0 }}>
        {games ? `Done: ${n} mistake${n === 1 ? '' : 's'} from your games` : n >= b.size ? 'Block done' : `Block ended after ${n} puzzle${n === 1 ? '' : 's'}`}
      </h2>
      <div className="grid3">
        <Stat
          value={`${advice.inTime} / ${n}`}
          label={`Solved within ${budgetMin} min`}
          hint={`Solved ${wins} of ${n}${soft ? ` (${soft} soft — you answered a reply you hadn't written when it came up)` : ''}; ${advice.inTime} within your time per puzzle`}
        />
        <Stat value={fmtClock(advice.avgMs)} label={`Average · ${minutes} min in all`} />
        {rated.length > 0 ? (
          <Stat value={diff >= 0 ? `+${diff}` : String(diff)} label="Lichess puzzle rating" />
        ) : (
          <Stat value={misses.length} label={misses.length === 1 ? 'Miss to go over' : 'Misses to go over'} />
        )}
      </div>
      {misses.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          <b className="small">Your misses</b>
          <div className="miss-cards">
            {misses.map((a) => (
              <MissCard key={a.puzzle.puzzle.id} a={a} budgetMs={budgetMs} />
            ))}
          </div>
        </div>
      )}
      {fresh && (
      <div className="row difficulty-advice">
        <span className="small">
          {advice.step === -1 ? (
            <>
              Under 60% solved in {budgetMin} min: the puzzles are harder than your time allows — <b>a step easier</b> next block.
            </>
          ) : advice.step === 1 ? (
            <>
              Over 85% solved, with time to spare: <b>a step harder</b> next block.
            </>
          ) : n < 3 ? (
            <>Too few puzzles to judge the difficulty.</>
          ) : (
            <>About right — around 70% solved within your time is the sweet spot.</>
          )}
        </span>
        {next && (
          <button className="small" onClick={() => void updateSettings({ puzzleDifficulty: next })}>
            {advice.step === -1 ? 'Make it easier' : 'Make it harder'} ({DIFFICULTY_LABEL[next]})
          </button>
        )}
      </div>
      )}
      <div className="note">
        {games ? (
          misses.length > 0 ? (
            'Your misses come back from tomorrow, to solve again from scratch: that, not looking at the answer again, is what makes them stick.'
          ) : (
            'Every one solved. They come back later, further apart each time.'
          )
        ) : (
          <>
            Take five minutes off before anything else. Then another block only if you feel fresh and you're enjoying it.
            {misses.length > 0 && ' Your misses come back from tomorrow, mixed into your blocks, to solve again from scratch: that, not looking at the solution again, is what makes them stick.'}
          </>
        )}
      </div>
      <div className="row">
        <a className="btn primary" href={href('puzzles')}>
          Back to Exercises
        </a>
        {!games && (
          <button className="ghost" onClick={onAnother}>
            Another block
          </button>
        )}
      </div>
    </div>
  );
}

/** How many of the answer's moves a miss card writes out. */
const MISS_LINE_PLIES = 5;

/**
 * A miss, as a card: the position, what you played there (your games) or the puzzle's rating and
 * themes, the answer, how long you took and why you missed it, and where it's from.
 */
function MissCard({ a, budgetMs }: { a: BlockAttempt; budgetMs: number }) {
  const p = a.puzzle;
  const card = a.card;
  const g = card?.game;
  const reasonKey = useLiveQuery(() => db.tacticCards.get(card?.id ?? cardId(p.puzzle.id)).then((c) => c?.reason ?? null), [card?.id, p.puzzle.id]);
  const reason = reasonKey ? MISS_REASONS.find((r) => r.key === reasonKey) : undefined;
  const start = puzzleStart(p);
  if (!start) return null;
  // The answer, in SAN, from the puzzle's position.
  const sans: string[] = [];
  let pos = start.pos;
  for (const u of p.puzzle.solution.slice(0, MISS_LINE_PLIES)) {
    const r = playUci(pos, u);
    if (!r) break;
    sans.push(r.san);
    pos = r.pos;
  }
  const answer = compactLine(sans, p.puzzle.initialPly + 1) + (p.puzzle.solution.length > sans.length ? ' …' : '');
  const punish = g?.kind === 'punish';
  // Your move in the game: the one that set the puzzle up (a blunder), or the one the puzzle asks for.
  const yourPly = punish ? p.puzzle.initialPly : p.puzzle.initialPly + 1;
  const better = punish && g?.betterMove ? playUci(start.before, g.betterMove)?.san : undefined;
  const themes = p.puzzle.themes
    .map((t) => PUZZLE_THEMES.find(([k]) => k === t)?.[1])
    .filter((x): x is string => !!x)
    .slice(0, 3);
  return (
    <div className="miss-card">
      <MiniBoard pos={start.pos} orientation={g?.you ?? start.color} lastMove={start.lastMove} size={116} />
      <div className="col miss-text">
        {g ? (
          <div>
            <b className="warn-text">
              {moveNumberPrefix(yourPly, true)}
              {g.played}
            </b>{' '}
            <span className="muted">
              vs <span className="keep-case">{g.opponent}</span> · {fmtDate(g.playedAt)}
            </span>
          </div>
        ) : (
          <div>
            <b>{p.puzzle.rating}</b> {themes.length > 0 && <span className="muted">· {themes.join(', ')}</span>}
          </div>
        )}
        <div>
          <span className="muted">{punish ? 'They punish with' : g ? 'Best was' : 'Answer'}</span> <b>{answer}</b>
        </div>
        {better && (
          <div>
            <span className="muted">Better than yours:</span>{' '}
            <b>
              {moveNumberPrefix(yourPly, true)}
              {better}
            </b>
          </div>
        )}
        <div className="muted">
          {fmtClock(a.ms)}
          {a.ms > budgetMs && ' (over your time)'}
          {reason && <> · {reason.label}</>}
        </div>
        <div className="miss-links">
          {g ? (
            <a href={href(`games/${encodeURIComponent(g.id)}`, { ply: String(yourPly) })}>Open the game</a>
          ) : (
            <a href={`${LICHESS}/training/${p.puzzle.id}`} target="_blank" rel="noreferrer">
              Lichess ↗
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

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
function History({ hideRating }: { hideRating: boolean }) {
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
  const waiting = (cards ?? []).filter((c) => !c.retired);
  const dueNow = waiting.filter((c) => isDueCard(c, Date.now())).length;
  const doneCount = (cards ?? []).filter((c) => c.retired).length;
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
              {doneCount > 0 && ` · ${doneCount} done (solved twice in a row)`}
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
              <th className="num">Rating</th>
              <th className="hide-sm">Themes</th>
              <th className="num">Time</th>
              <th className="num" title="Change to your Lichess puzzle rating">
                Lichess
              </th>
            </tr>
          </thead>
          <tbody>
            {recent.map((a) => (
              <tr key={a.id}>
                <td className="small">{fmtDate(a.startedAt)}</td>
                <td>
                  <a
                    href={`${LICHESS}/training/${a.puzzleId}`}
                    target="_blank"
                    rel="noreferrer"
                    className={a.win ? (a.soft ? 'soft-text' : 'good-text') : 'warn-text'}
                    title={a.soft ? 'Solved — a soft pass: you answered a reply you hadn\u2019t written when it came up. Open on Lichess' : 'Open on Lichess'}
                  >
                    {a.win ? (a.soft ? '✓~' : '✓') : '✗'}
                  </a>
                </td>
                <td className="num">{a.rating}</td>
                <td className="small muted hide-sm">{a.themes.slice(0, 3).join(', ')}</td>
                <td className={`num small ${a.overTime ? 'warn-text' : ''}`} title={a.overTime ? 'Over your time per puzzle' : undefined}>
                  {fmtClock(a.ms)}
                </td>
                <td className="num small">{hideRating || a.ratingDiff === undefined ? '—' : a.ratingDiff >= 0 ? `+${a.ratingDiff}` : a.ratingDiff}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

/**
 * What a position from your game needs: another good move counts (Stockfish judges it); a blunder's
 * card is solved from your side of the board, then asks for a better move than yours.
 */
function gameCardProps(card: TacticCard | undefined) {
  const g = card?.game;
  if (!card || !g) return {};
  const note = <GameNote card={card} />;
  // Your move's index in the game (what the game's review keys your notes by).
  const yourPly = g.kind === 'punish' ? card.puzzle.puzzle.initialPly : card.puzzle.puzzle.initialPly + 1;
  const reviewNotes = <ReviewNotes gameId={g.id} ply={yourPly} played={`${moveNumberPrefix(yourPly, true)}${g.played}`} />;
  if (g.kind !== 'punish') return { judgeAlt: (key: string, uci: string) => holdsUp(key, uci, g.best, g.you), gameNote: note, reviewNotes };
  const them = g.you === 'white' ? 'black' : 'white';
  const ply = card.puzzle.puzzle.initialPly;
  return {
    orientation: g.you,
    // Their other replies that keep the win count too.
    judgeAlt: (key: string, uci: string) => holdsUp(key, uci, g.after, them),
    betterMove: { played: `${moveNumberPrefix(ply, true)}${g.played}`, engine: g.betterMove, judge: (key: string, uci: string) => judgeAgainstBest(key, uci, g.best, g.you, g.betterMove, BETTER_MOVE_OK_LOSS) },
    gameNote: note,
    reviewNotes,
  };
}

/** What you wrote about the move when you reviewed the game (the three whys), if you did. */
function ReviewNotes({ gameId, ply, played }: { gameId: string; ply: number; played: string }) {
  const t = useLiveQuery(() => db.games.get(gameId).then((g) => g?.thinking?.[String(ply)] ?? null), [gameId, ply]);
  if (!t || t.skipped || !(t.reason || t.note || t.wrong || t.works || t.next)) return null;
  const reason = t.reason && WHY_REASONS.find((r) => r.key === t.reason);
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
          <span className="muted">Why you played {played}:</span> {t.note}
        </div>
      )}
      {t.wrong && (
        <div>
          <span className="muted">Why it isn't ideal:</span> {t.wrong}
        </div>
      )}
      {t.works && (
        <div>
          <span className="muted">Why the better move is better:</span> {t.works}
        </div>
      )}
      {t.next && (
        <div>
          <b>Next time I will</b> {t.next}
        </div>
      )}
    </div>
  );
}

/** After a position from your game: what you played there (and, for a blunder, whether they punished it), and the game. */
function GameNote({ card }: { card: TacticCard }) {
  const g = card.game!;
  const punish = g.kind === 'punish';
  const ply = punish ? card.puzzle.puzzle.initialPly : card.puzzle.puzzle.initialPly + 1;
  const reply = punish && g.theyPlayed ? `${moveNumberPrefix(ply + 1, true)}${g.theyPlayed}` : undefined;
  const found = punish && g.theyPlayed && playSanOf(card, g.theyPlayed) === card.puzzle.puzzle.solution[0];
  return (
    <span>
      Against <span className="keep-case">{g.opponent}</span> on {fmtDate(g.playedAt)} you played{' '}
      <b className="warn-text">
        {moveNumberPrefix(ply, true)}
        {g.played}
      </b>
      {g.best && g.after && (
        <span className="muted" title="The evaluation before your move (with best play) and after it (White's view)">
          {' '}
          ({formatEvalShort(g.best)} → {formatEvalShort(g.after)})
        </span>
      )}
      {reply && (
        <>
          , and they {found ? 'found it' : <>let you off with {reply}</>}
        </>
      )}{' '}
      ·{' '}
      <a href={href(`games/${encodeURIComponent(g.id)}`, { ply: String(ply) })} title="Open the game's review at this move">
        open the game
      </a>
    </span>
  );
}

/** A move of the card's position (after your move) in UCI, from its SAN. */
function playSanOf(card: TacticCard, san: string): string | undefined {
  const start = puzzleStart(card.puzzle);
  return start ? playSan(start.pos, san)?.uci : undefined;
}
