/**
 * Win back your points (beta, Settings → Data; #/winback): one place for your own games. The points
 * that slipped in them (lib/winback: points dropped, expected points dropped, and the big slips to win
 * back), today's session, the moments to solve again (your game mistakes' cards and the endgames from
 * your games), and what you've won back: a slip's points count once its card is solved cold twice in a
 * row. #/winback/session is today's session (services/winbackSession): a block of your game mistakes
 * that are due, then one picked game to review, then what it won back; the page itself only starts it
 * and sends you on to its next step. #/winback/<gameId> is one game: what's next for it (review it, then
 * solve its slips as they come due), its slips and what came of them. The review itself is the game
 * review's (with its one try at a better move at each mistake).
 */
import { useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { useActivityClock, useNow } from '../hooks';
import { href, navigate, replaceHash } from '../router';
import { TodayNext } from '../components/TodayCard';
import { moveNumberPrefix } from '../lib/chess';
import { WinChanceGraph, type GraphMark } from '../components/WinChanceGraph';
import { analyzed, pickReason, reviewQueue } from '../lib/gamePicks';
import { rangeCutoff } from '../lib/gameRange';
import { formatEvalShort, judge, JUDGEMENT_GLYPH, ONLY_MOVE_GAP, onlyMoveGap, winFor } from '../lib/review';
import { cardReady, gameCard, isDueCard, mistakeAt, worthACard, type TacticCard } from '../lib/tacticCards';
import type { EndgameProgress } from '../lib/endgame';
import type { StoredGame } from '../lib/types';
import { momentLessons, type MomentThought } from '../lib/threeWhys';
import {
  fmtPoints,
  gamePoints,
  momentState,
  parLine,
  PAR_MIN_GAMES,
  replayOf,
  scoreOf,
  tally,
  whereWent,
  type Bucket,
  type GamePoints,
  type MomentState,
  type Replay,
  type Slip,
} from '../lib/winback';
import { saveThought } from '../components/ThreeWhys';
import { reviewHref, toReviewTab } from '../components/NextGameToReview';
import { gameBlockSize, gameScope, useBlock, type Block } from '../services/exercises';
import {
  inSessionBlock,
  recordSessionBlock,
  sessionGame,
  sessionHref,
  sessionMistakesHref,
  sessionSolved,
  sessionStep,
  startSession,
  updateSession,
  useWinbackSession,
  type SessionStep,
  type WinbackSession,
} from '../services/winbackSession';
import { prepareDueGameCards } from '../services/tactics';
import { puzzleStart } from '../lib/puzzle';
import { todayGameWaits, todayMistakes } from '../services/todayTime';

const DAY = 86_400_000;
/** Games looked at: the last few weeks (the month bar is this month's; where the points went, the last 200 analyzed). */
const LOOK_DAYS = 45;
const RECENT = 200;
/** A session's length, roughly: a minute a mistake, eight for the game's review. */
const MIN_A_MISTAKE = 1;
const MIN_A_GAME = 8;

const BUCKET: Record<Bucket, { label: string; color: string }> = {
  middlegame: { label: 'Middlegame', color: 'var(--warn)' },
  endgame: { label: 'Endgames', color: '#a98be8' },
  clock: { label: 'Under 10 s', color: 'var(--accent2)' },
  opening: { label: 'Opening', color: '#8a8580' },
};

/* ------------------------------------------------------------------ what it works from */

/**
 * What Win back works from: the last few weeks' games, your game mistakes' cards, the endgames from your
 * games, how many game mistakes are due now (counted as the mistakes solver counts them), and today's
 * session's games by id (`ids`; undefined in `picked`: not here any more).
 */
interface WinBackData {
  games: StoredGame[];
  cards: TacticCard[];
  endgames: EndgameProgress[];
  due: number;
  picked: Map<string, StoredGame | undefined>;
  now: number;
}

function useWinBackData(ids: readonly string[] | undefined, on: boolean): WinBackData | undefined {
  const tick = useNow(60_000);
  const key = (ids ?? []).join('\n');
  return useLiveQuery(async () => {
    if (!on) return undefined;
    const now = Date.now();
    const games = await db.games.where('playedAt').aboveOrEqual(now - LOOK_DAYS * DAY).toArray();
    const cards = await db.tacticCards.where('id').startsWith('g:').toArray();
    const endgames = await db.endgames.filter((e) => e.source === 'game').toArray();
    // (Only those the solver can put on the board: one it can't would send the session back and forth.)
    const due = (await db.tacticCards.where('due').belowOrEqual(now).toArray()).filter((c) => isDueCard(c, now) && c.source === 'game' && !!puzzleStart(c.puzzle)).length;
    const asked = key ? key.split('\n') : [];
    const got = asked.length ? await db.games.bulkGet(asked) : [];
    return { games, cards, endgames, due, picked: new Map(asked.map((id, i) => [id, got[i]])), now };
  }, [on, key, tick]);
}

/**
 * A slip's card: the game mistake's at that move, else (in the endgame) the game's endgame drill. A slip with
 * neither (no clear move to find, so nothing to solve) is won back by answering its four questions in the review.
 */
function stateOf(game: StoredGame, slip: Slip, cards: Map<string, TacticCard>, endgames: Map<string, EndgameProgress>): { state: MomentState; due?: number; drill?: string; byAnswers?: boolean } {
  const c = cards.get(`g:${game.id}:${slip.ply}`);
  if (c) return { state: momentState(c), due: c.retired ? undefined : c.due };
  const e = slip.phase === 'endgame' ? endgames.get(game.id) : undefined;
  if (e) return { state: momentState(e), due: e.due, drill: e.id };
  if (game.reviewedAt && answered(game.thinking?.[String(slip.ply)])) return { state: 'won', byAnswers: true };
  return { state: 'none' };
}

/** All four questions answered at a moment (skipping doesn't count). */
const answered = (t: MomentThought | undefined) => !!t && !!t.note?.trim() && !!t.wrong?.trim() && !!t.works?.trim() && !!t.next?.trim();

/** A reviewed game: its slips with what came of each, and its points by state (won back, solved once, left). */
interface ReviewedGame {
  game: StoredGame;
  points: GamePoints;
  states: (Slip & { state: MomentState })[];
  t: { won: number; once: number; left: number };
}

/** Win back's reviewed games (of those analyzed), each tallied: what the home, a session's start and its end count from. */
function reviewedGames(games: readonly StoredGame[], pointsOf: (g: StoredGame) => GamePoints | undefined, cards: Map<string, TacticCard>, endgames: Map<string, EndgameProgress>): ReviewedGame[] {
  const out: ReviewedGame[] = [];
  for (const game of games) {
    if (!game.reviewedAt || !analyzed(game)) continue;
    const points = pointsOf(game);
    if (!points) continue;
    const states = points.slips.map((sl) => ({ ...sl, state: stateOf(game, sl, cards, endgames).state }));
    out.push({ game, points, states, t: tally(points.toWinBack, states) });
  }
  return out;
}

/**
 * The points won back across Win back's reviewed games (all of the last few weeks', not just this month's), and
 * the points solved once (coming back). A session keeps both from its start: what it won back is the difference.
 */
function wonBack(rows: readonly ReviewedGame[]): { won: number; once: number } {
  return rows.reduce((a, r) => ({ won: a.won + r.t.won, once: a.once + r.t.once }), { won: 0, once: 0 });
}

/** Win back's data worked out: the reviewed games and what they've won back, the games to review, when the next mistake comes back. */
function viewOf(data: WinBackData, speeds: readonly string[], range: Parameters<typeof rangeCutoff>[0]) {
  // A game's points, worked out once for everything on the page.
  const points = new Map<string, GamePoints | undefined>();
  const pointsOf = (g: StoredGame) => {
    if (!points.has(g.id)) points.set(g.id, gamePoints(g));
    return points.get(g.id);
  };
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const endgames = new Map(data.endgames.filter((e) => e.game).map((e) => [e.game!.id, e]));
  const reviewed = reviewedGames(data.games, pointsOf, cards, endgames);
  const queue = reviewQueue(data.games, speeds, rangeCutoff(range), data.now);
  const next: number | undefined = data.cards
    .filter((c) => c.source === 'game' && !c.retired && !isDueCard(c, data.now))
    .map((c) => c.due)
    .sort((a, b) => a - b)[0];
  return { ...data, ...wonBack(reviewed), pointsOf, reviewed, queue, next };
}
type WinBackView = ReturnType<typeof viewOf>;

/** Win back's data and today's session, kept up to date. */
function useWinBack() {
  const s = useSettings();
  const session = useWinbackSession();
  const block = useBlock();
  const data = useWinBackData(session?.games, s.loaded && s.winBackBeta);
  const view = useMemo(() => data && viewOf(data, s.trainingSpeeds, s.gameRange), [data, s.trainingSpeeds, s.gameRange]);
  const today = view && todayOf(session, block, view, s.puzzleBlock);
  return { s, session, block, view, today };
}

/** The session's next step, once its games are loaded (a game not here any more counts as reviewed: nothing to open). */
function stepOf(s: WinbackSession, block: Block | null, v: Pick<WinBackView, 'due' | 'picked'>): SessionStep | undefined {
  if (!s.games.every((id) => v.picked.has(id))) return undefined;
  return sessionStep(s, { due: v.due, block, reviewed: (id) => !v.picked.get(id) || !!v.picked.get(id)!.reviewedAt });
}

/**
 * Today's session as the home's card and the Games tab's entry show it: not started (what it holds), under way
 * (what's next), done (what it won back), or nothing to do (when the next mistake comes back).
 */
type Today =
  | { kind: 'start'; solve: number; due: number; game?: StoredGame; minutes: number }
  | { kind: 'on'; step: 'solve' | 'review'; solve: number; solving?: { done: number; size: number }; game?: StoredGame }
  | { kind: 'done'; won: number; due: number }
  | { kind: 'none'; next?: number };

function todayOf(s: WinbackSession | null, block: Block | null, v: WinBackView, puzzleBlock: number): Today | undefined {
  const solve = Math.min(v.due, gameBlockSize(puzzleBlock));
  if (!s) {
    const game = v.queue[0];
    if (!solve && !game) return { kind: 'none', next: v.next };
    return { kind: 'start', solve, due: v.due, game, minutes: Math.max(1, solve * MIN_A_MISTAKE + (game ? MIN_A_GAME : 0)) };
  }
  const step = stepOf(s, block, v);
  if (!step) return undefined;
  if (step === 'end') return { kind: 'done', won: Math.max(0, v.won - s.wonAtStart), due: v.due };
  const b = inSessionBlock(block, s) && block.stage !== 'summary' ? block : undefined;
  const id = sessionGame(s);
  return { kind: 'on', step, solve, solving: b && { done: b.attempts.length, size: b.size }, game: id ? v.picked.get(id) : undefined };
}

/** "10 of your 134 to solve again, then 1 game to review". */
function sessionLine(solve: number, due: number, game: boolean): string {
  const mistakes = solve ? `${due > solve ? `${solve} of your ${due}` : solve} to solve again` : '';
  return mistakes && game ? `${mistakes}, then 1 game to review` : mistakes || '1 game to review';
}

const opponent = (g: StoredGame) => (g.userColor === 'white' ? g.black : g.white);
const resultWord = (g: StoredGame) => (scoreOf(g) === 1 ? 'Won' : scoreOf(g) === 0.5 ? 'Drew' : scoreOf(g) === 0 ? 'Lost' : 'Unfinished');
/** "Lost · blitz · vs someone". */
const gameShort = (g: StoredGame) => `${resultWord(g)} · ${g.timeClass} · vs ${opponent(g)}`;
const pointsText = (x: number) => `${fmtPoints(x)} point${fmtPoints(x) === '1' ? '' : 's'}`;

/** When a card comes back, in words: "tomorrow", "on Friday", "on 28 Dec". */
function backOn(t: number, now: number): string {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((day(t) - day(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return `on ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

/** "Another block": the session solves again (the page sends you on). */
function anotherBlock() {
  updateSession({ more: true });
  navigate('winback/session');
}

/* ------------------------------------------------------------------ the Games tab's entry */

/** The way in, on the Games tab (only with the beta on): today's session, and its button. */
export function WinBackCard() {
  const { s, today } = useWinBack();
  if (!s.winBackBeta) return null;
  let line = 'Review your games, then solve their mistakes as they come back.';
  let go = href('winback');
  let label = 'Open';
  if (today?.kind === 'start') {
    line = `Today's session: ${sessionLine(today.solve, today.due, !!today.game)}.`;
    go = sessionHref();
    label = 'Start';
  } else if (today?.kind === 'on') {
    line = today.solving
      ? `Today's session: solving, ${today.solving.done} of ${today.solving.size} done.`
      : today.step === 'solve'
        ? `Today's session: next, ${today.solve} to solve again.`
        : `Today's session: next, review${today.game ? ` vs ${opponent(today.game)}` : ' a game'}.`;
    go = sessionHref();
    label = 'Continue';
  } else if (today?.kind === 'done') {
    line = today.won > 0.005 ? `Done for today: +${pointsText(today.won)} won back.` : 'Done for today: nothing won back yet.';
    go = sessionHref();
  } else if (today?.kind === 'none' && today.next) {
    line = `Nothing to do today: the next mistake comes back ${backOn(today.next, Date.now())}.`;
  }
  return (
    <div className="panel row wb-entry">
      <a className="col wb-entry-text" href={href('winback')}>
        <b>
          Win back your points <span className="wb-beta">beta</span>
        </b>
        <span className="muted small">{line}</span>
      </a>
      <a className={`btn ${today?.kind === 'start' || today?.kind === 'on' ? 'primary' : ''}`} href={go}>
        {label}
      </a>
    </div>
  );
}

export function WinBackPage({ route }: PageProps) {
  const s = useSettings();
  const id = route.path[1];
  // The moments due made ready ahead (this game's first), so Solve goes straight from one to the next.
  useEffect(() => {
    if (s.winBackBeta) void prepareDueGameCards(id === 'session' ? undefined : id);
  }, [s.winBackBeta, id]);
  if (!s.loaded) return null;
  if (!s.winBackBeta)
    return (
      <div className="panel">
        Win back your points is a beta: turn it on in <a href={href('settings')}>Settings → Data</a>.
      </div>
    );
  if (id === 'session') return <WinBackSession />;
  return id ? <WinBackGame id={id} /> : <WinBackHome />;
}

/* ------------------------------------------------------------------ today's session */

/**
 * #/winback/session: starts today's session when there's something to do, then sends you on, in place, to its
 * next step (the mistakes solver, then the game's review), so Back from there never lands here to be sent on
 * again. At its end, what it won back.
 */
function WinBackSession() {
  const { session, block, view } = useWinBack();
  const idle = !!view && !session && !view.due && !view.queue.length;
  // No session today: one starts once the data is in.
  useEffect(() => {
    if (!view || session || idle) return;
    startSession({ games: view.queue[0] ? [view.queue[0].id] : [], wonAtStart: view.won, onceAtStart: view.once });
  }, [view, session, idle]);
  // A session block whose last puzzle was done without reaching its summary counts as done here.
  useEffect(() => recordSessionBlock(block), [block, session]);
  // (Home's Time today: with no room for the game's review today, the session ends after its mistakes.)
  const stepNow = session && view ? stepOf(session, block, view) : undefined;
  const step = stepNow === 'review' && todayGameWaits() ? 'end' : stepNow;
  const gameId = session ? sessionGame(session) : undefined;
  useEffect(() => {
    if (step === 'solve') replaceHash(sessionMistakesHref(todayMistakes()));
    else if (step === 'review' && gameId) {
      toReviewTab();
      replaceHash(reviewHref(gameId));
    }
  }, [step, gameId]);

  if (!view) return null;
  const back = (
    <div className="row">
      <a className="small ghost" href={href('winback')}>
        ‹ Win back your points
      </a>
    </div>
  );
  if (idle)
    return (
      <div className="col wb" style={{ gap: 12 }}>
        {back}
        <div className="panel col wb-today off">
          <span className="wb-today-big">Nothing to do today</span>
          <span className="small muted">
            No game mistakes are due and no picked game is waiting to be reviewed.
            {view.next ? ` The next mistake comes back ${backOn(view.next, view.now)}.` : ' Review a game, and its mistakes come back here to solve.'}
          </span>
          <a className="btn wb-today-go" href={href('winback')}>
            Back to Win back
          </a>
        </div>
      </div>
    );
  if (!session || !step) return null;
  // On the way to the next step (should the address not change, the link does it).
  if (step !== 'end')
    return (
      <div className="col wb" style={{ gap: 12 }}>
        {back}
        <div className="panel col wb-today">
          <span className="wb-today-kicker">Today's session</span>
          {step === 'solve' ? (
            <a className="btn primary wb-today-go" href={sessionMistakesHref(todayMistakes())}>
              Solve your mistakes
            </a>
          ) : (
            <a className="btn primary wb-today-go" href={gameId ? reviewHref(gameId) : href('winback')} onClick={toReviewTab}>
              Review the game
            </a>
          )}
        </div>
      </div>
    );
  return (
    <div className="col wb" style={{ gap: 12 }}>
      {back}
      <SessionEnd session={session} view={view} />
    </div>
  );
}

/** The session's end: what it won back, the mistakes solved, the game reviewed, one thing you'll do next time, and the ways to carry on. */
function SessionEnd({ session, view }: { session: WinbackSession; view: WinBackView }) {
  const now = view.now;
  const won = Math.max(0, view.won - session.wonAtStart);
  const once = view.once - session.onceAtStart;
  const { solved, tried } = sessionSolved(session);
  // The ones missed in it: back to the start, and back tomorrow.
  const missedBack = view.cards
    .filter((c) => c.source === 'game' && !c.retired && c.streak === 0 && (c.lastAt ?? 0) >= session.startedAt && c.due > now)
    .map((c) => c.due)
    .sort((a, b) => a - b)[0];
  const games = session.games.map((id) => view.picked.get(id)).filter((g): g is StoredGame => !!g);
  const reviewed = games.filter((g) => g.reviewedAt);
  const ids = new Set(reviewed.map((g) => g.id));
  const theirCards = view.cards.filter((c) => ids.has(c.id.replace(/^g:(.*):\d+$/, '$1')));
  const slips = reviewed.reduce((n, g) => n + (view.pointsOf(g)?.slips.filter((x) => x.counts).length ?? theirCards.filter((c) => c.id.startsWith(`g:${g.id}:`)).length), 0);
  const slipsBack = theirCards
    .filter((c) => !c.retired && c.due > now)
    .map((c) => c.due)
    .sort((a, b) => a - b)[0];
  const lesson = [...reviewed].reverse().flatMap((g) => momentLessons(g.thinking))[0];
  const moreGames = view.queue.filter((g) => !session.games.includes(g.id));
  const anotherGame = () => {
    updateSession({ games: [...session.games, moreGames[0].id], skipped: false });
    navigate('winback/session');
  };
  return (
    <>
      <div className="panel col wb-today">
        <span className="wb-today-kicker">Done for today</span>
        {won > 0.005 ? (
          <span className="wb-today-big">+{pointsText(won)} won back</span>
        ) : (
          <>
            <span className="wb-today-big">Nothing won back yet</span>
            <span className="small muted">
              A mistake's points count once you've solved it cold twice in a row, a few days apart.
              {once > 0.005 ? ` Solved once today: ${pointsText(once)}, which count when you solve them cold again.` : ''}
            </span>
          </>
        )}
        <div className="wb-stats">
          <div className="wb-stat">
            {tried ? (
              <>
                <b>
                  {solved} of {tried}
                </b>
                <span className="small muted">
                  solved cold
                  {tried > solved ? ` (${tried - solved} back ${missedBack ? backOn(missedBack, now) : 'soon'})` : ''}
                </span>
              </>
            ) : (
              <>
                <b>No mistakes</b>
                <span className="small muted">were due to solve</span>
              </>
            )}
          </div>
          <div className="wb-stat">
            {reviewed.length ? (
              <>
                <b>
                  {reviewed.length} game{reviewed.length === 1 ? '' : 's'}
                </b>
                <span className="small muted">
                  reviewed: {slips ? `${slips} slip${slips === 1 ? '' : 's'}` : 'no big slips'}
                  {slips && slipsBack ? `, back ${backOn(slipsBack, now)}` : ''}
                  {session.skipped ? '; the last one skipped' : ''}
                </span>
              </>
            ) : session.skipped ? (
              <>
                <b>Game skipped</b>
                <span className="small muted">left for another day</span>
              </>
            ) : (
              <>
                <b>No game</b>
                <span className="small muted">none picked to review</span>
              </>
            )}
          </div>
        </div>
        {lesson && <div className="wb-lesson">Next time I will: {lesson.next}</div>}
        <a className="btn wb-today-go" href={href('games')}>
          Done
        </a>
      </div>
      {/* Today's session on Home: your games done, on to the next part (or the day's end). */}
      <TodayNext after="games" panel />
      {(view.due > 0 || moreGames.length > 0) && (
        <div className="panel col" style={{ gap: 0 }}>
          <span className="small muted wb-q-label">Optional</span>
          {view.due > 0 && (
            <div className="wb-q">
              <span style={{ flex: 1, minWidth: 0 }}>Another block ({view.due} more due)</span>
              <button className="small" onClick={anotherBlock}>
                Solve
              </button>
            </div>
          )}
          {moreGames.length > 0 && (
            <div className="wb-q">
              <span style={{ flex: 1, minWidth: 0 }}>Another game ({moreGames.length} more picked)</span>
              <button className="small" onClick={anotherGame}>
                Review
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** The home's card: today's session, as todayOf has it. */
function TodayPanel({ today, now }: { today: Today; now: number }) {
  if (today.kind === 'none')
    return (
      <div className="panel col wb-today off">
        <span className="wb-today-kicker">Today's session</span>
        <span className="wb-today-big">Nothing to do today</span>
        <span className="small muted">{today.next ? `The next mistake comes back ${backOn(today.next, now)}.` : 'Review a game, and its mistakes come back here to solve.'}</span>
      </div>
    );
  if (today.kind === 'start')
    return (
      <div className="panel col wb-today">
        <span className="wb-today-kicker">Today's session · about {today.minutes} min</span>
        <span className="wb-today-big">{sessionLine(today.solve, today.due, !!today.game)}</span>
        {today.game && <span className="small muted">{gameShort(today.game)}</span>}
        <a className="btn primary wb-today-go" href={sessionHref()}>
          Start
        </a>
      </div>
    );
  if (today.kind === 'on')
    return (
      <div className="panel col wb-today">
        <span className="wb-today-kicker">Today's session</span>
        <span className="wb-today-big">
          {today.solving
            ? `Solving: ${today.solving.done} of ${today.solving.size} done`
            : today.step === 'solve'
              ? `Next: ${today.solve} to solve again`
              : `Next: review${today.game ? ` vs ${opponent(today.game)}` : ' the game'}`}
        </span>
        {today.step === 'review' && today.game && <span className="small muted">{gameShort(today.game)}</span>}
        <a className="btn primary wb-today-go" href={sessionHref()}>
          Continue
        </a>
        {today.step === 'review' && (
          <button className="small ghost wb-today-skip" onClick={() => updateSession({ skipped: true })} title="Leave the game for another day: the session ends here">
            Skip the game today
          </button>
        )}
      </div>
    );
  return (
    <div className="panel col wb-today">
      <span className="wb-today-kicker">Today's session</span>
      <span className="wb-today-big">{today.won > 0.005 ? `Done for today: +${pointsText(today.won)} won back` : 'Done for today'}</span>
      {today.won <= 0.005 && <span className="small muted">Nothing won back yet: a mistake's points count once it's solved cold twice in a row.</span>}
      <div className="row" style={{ gap: 8 }}>
        <a className="btn" href={sessionHref()}>
          See it
        </a>
        {today.due > 0 && (
          <button onClick={anotherBlock} title={`${today.due} more due`}>
            Another block
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the page */

function WinBackHome() {
  useActivityClock({ third: 'games', what: 'review' });
  const { session, view, today } = useWinBack();
  const more = useMemo(() => {
    if (!view) return undefined;
    const now = view.now;
    const done = view.games.filter(analyzed).sort((a, b) => b.playedAt - a.playedAt);
    const recent = done.slice(0, RECENT).map(view.pointsOf).filter((p): p is GamePoints => !!p);
    // This month's reviewed games: their points, won back or not.
    const month = new Date(now);
    month.setDate(1);
    month.setHours(0, 0, 0, 0);
    let won = 0;
    let once = 0;
    let total = 0;
    // Reviewed and not all won back yet (the last few weeks): where the points still are.
    const winning: { game: StoredGame; left: number; solved: number; slips: number }[] = [];
    for (const { game: g, points: p, states, t } of view.reviewed) {
      if ((g.reviewedAt ?? 0) >= month.getTime()) {
        won += t.won;
        once += t.once;
        total += p.toWinBack;
      }
      const counted = states.filter((x) => x.counts);
      if (t.left + t.once > 0.005) winning.push({ game: g, left: t.left + t.once, solved: counted.filter((x) => x.state === 'won').length, slips: counted.length });
    }
    return {
      won,
      once,
      total,
      reviewedCount: done.filter((g) => (g.reviewedAt ?? 0) >= month.getTime()).length,
      dueEndgames: view.endgames.filter((e) => e.game && e.due !== undefined && e.due <= now).length,
      winning: winning.sort((a, b) => b.left - a.left).slice(0, 5),
      where: whereWent(recent),
      par: parLine([...recent].reverse()),
      analyzedCount: recent.length,
      monthName: month.toLocaleDateString(undefined, { month: 'long' }),
    };
  }, [view]);

  if (!view || !more || !today) return null;
  const pct = (x: number) => (more.total ? `${(x / more.total) * 100}%` : '0%');
  const slipsTotal = more.where.reduce((t, b) => t + b.value, 0);
  const top = more.where.find((b) => b.value > 0);
  const gameLine = (game: StoredGame) => `${resultWord(game)} · ${game.timeClass} · you had ${game.userColor === 'white' ? 'White' : 'Black'} · vs ${opponent(game)} · ${new Date(game.playedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  // The other picked games: not the session's (or the one it would start with).
  const inSession = today.kind === 'start' && today.game ? [today.game.id] : (session?.games ?? []);
  const others = view.queue.filter((g) => !inSession.includes(g.id)).slice(0, 3);
  return (
    <div className="col wb" style={{ gap: 12 }}>
      <div className="row">
        <a className="small ghost" href={href('games')}>
          ‹ Games
        </a>
      </div>
      <h1 style={{ margin: 0 }}>
        Win back your points <span className="wb-beta">beta</span>
      </h1>
      <p className="muted small" style={{ margin: 0 }}>
        The loop: review a game (find a better move at each mistake), then solve its mistakes as they come back. A mistake's points are won back once you've
        solved it cold twice in a row. Today's session does both, a short block at a time.
      </p>

      <TodayPanel today={today} now={view.now} />

      {/* Besides the session: the endgames from your games that are due, and the other picked games. */}
      {(more.dueEndgames > 0 || others.length > 0) && (
        <div className="panel col" style={{ gap: 0 }}>
          {more.dueEndgames > 0 && (
            <div className="wb-q">
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{more.dueEndgames}</b> endgame{more.dueEndgames === 1 ? '' : 's'} from your games due
              </span>
              <a className="btn small" href={href('endgames', { drill: 'next' })}>
                Endgames
              </a>
            </div>
          )}
          {others.length > 0 && <span className="small muted wb-q-label">Also picked to review</span>}
          {others.map((game) => {
            const p = view.pointsOf(game);
            const slips = p ? p.slips.filter((x) => x.counts).length : 0;
            return (
              <div key={game.id} className="wb-q">
                <a className="col wb-q-text" style={{ gap: 2, flex: 1, minWidth: 0 }} href={href(`winback/${encodeURIComponent(game.id)}`)} title="What slipped in it">
                  <span className="small muted">{gameLine(game)}</span>
                  <span>{pickReason(game)?.why ?? 'Worth a look'}</span>
                  {p && p.toWinBack > 0 && (
                    <span>
                      <span className="wb-chip">
                        {fmtPoints(p.toWinBack)} to win back · {slips} slip{slips === 1 ? '' : 's'}
                      </span>
                    </span>
                  )}
                </a>
                <a className="btn small" href={reviewHref(game.id)} onClick={toReviewTab} title="Open its review: a better move at each mistake, then the questions">
                  Review
                </a>
              </div>
            );
          })}
        </div>
      )}

      {/* Where the points still are: games reviewed, mistakes not all won back. */}
      {more.winning.length > 0 && (
        <div className="panel col" style={{ gap: 0 }}>
          <h3 style={{ margin: '0 0 4px' }}>Winning back</h3>
          {more.winning.map(({ game, left, solved, slips }) => (
            <a key={game.id} className="wb-q wb-q-text" href={href(`winback/${encodeURIComponent(game.id)}`)}>
              <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <span className="small muted">{gameLine(game)}</span>
                <span className="small">
                  {solved} of {slips} won back
                </span>
              </div>
              <span className="wb-chip">{fmtPoints(left)} left</span>
            </a>
          ))}
        </div>
      )}

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row" style={{ alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
          <span className="wb-big">{more.won.toFixed(1)}</span>
          <span className="muted">
            of {more.total.toFixed(1)} points won back in {more.monthName}
          </span>
        </div>
        <div className="wb-bar" title={`${more.won.toFixed(1)} won back, ${more.once.toFixed(1)} solved once and coming back`}>
          <span style={{ width: pct(more.won), background: 'var(--accent)' }} />
          <span style={{ width: pct(more.once), background: '#3f5e33' }} />
        </div>
        <span className="small faint">
          From the {more.reviewedCount} game{more.reviewedCount === 1 ? '' : 's'} you've reviewed this month: what their big slips cost, and how much of it you've won back
          {more.once > 0 ? ` (the darker green, ${more.once.toFixed(1)}: solved once, coming back).` : '.'}
        </span>
      </div>

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Where your points went</h3>
          <span className="small faint">last {more.analyzedCount} analyzed games</span>
        </div>
        {slipsTotal > 0 ? (
          <>
            <div className="wb-bar" style={{ height: 12 }}>
              {more.where.map((b) => (
                <span key={b.bucket} style={{ width: `${b.share * 100}%`, background: BUCKET[b.bucket].color }} />
              ))}
            </div>
            <div className="wb-legend">
              {more.where
                .filter((b) => b.value > 0)
                .map((b) => (
                  <span key={b.bucket}>
                    <i style={{ background: BUCKET[b.bucket].color }} />
                    {BUCKET[b.bucket].label} {Math.round(b.share * 100)}% <span className="faint">({b.value.toFixed(1)} pts)</span>
                  </span>
                ))}
            </div>
            {top && <StudyFocus bucket={top.bucket} share={top.share} />}
          </>
        ) : (
          <span className="muted small">Nothing yet: it fills in as the computer reviews your games.</span>
        )}
      </div>

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Points slipped a game, against your opponents</h3>
        </div>
        {more.par ? (
          <ParChart par={more.par} />
        ) : (
          <span className="muted small">
            Shows once {PAR_MIN_GAMES} of your games have a computer review ({more.analyzedCount} so far): the points your big slips cost you a game, against what your
            opponents' cost them in the same games.
          </span>
        )}
      </div>
    </div>
  );
}

/** What to work on, from where most of the points went: one line and the place to do it. */
function StudyFocus({ bucket, share }: { bucket: Bucket; share: number }) {
  const most = `${Math.round(share * 100)}% of it`;
  const focus: Record<Bucket, { text: string; go: string; label: string }> = {
    middlegame: { text: `${most} goes in the middlegame: tactics and calculation. Your Tactics third, and your own game mistakes when they're due.`, go: href('puzzles'), label: 'Tactics' },
    endgame: { text: `${most} goes in endgames: the endgames from your games, and the core positions.`, go: href('endgames'), label: 'Endgames' },
    clock: { text: `${most} goes with under 10 seconds on your clock: time trouble. Spend less early (your opening moves from memory), or play a slower time control.`, go: href('plan'), label: 'Plan' },
    opening: { text: `${most} goes in the opening: the gaps in your repertoire your games run into.`, go: href('repertoire'), label: 'Openings' },
  };
  const f = focus[bucket];
  return (
    <div className="row wb-focus">
      <span className="small muted" style={{ flex: 1, minWidth: 0 }}>
        {f.text}
      </span>
      <a className="btn small" href={f.go}>
        {f.label}
      </a>
    </div>
  );
}

/**
 * The points your big slips cost a game (each 0.10 of a point or more, at most a point a game), averaged over
 * PAR_MIN_GAMES games at a time, oldest left: you, and your opponents in the same games (par). Lower is better;
 * the aim is at par or under, not zero.
 */
function ParChart({ par }: { par: NonNullable<ReturnType<typeof parLine>> }) {
  const line = par.line;
  const last = line[line.length - 1];
  const first = line[0];
  const lo = Math.max(0, Math.min(...line.flatMap((p) => [p.you, p.par])) - 0.03);
  const hi = Math.max(...line.flatMap((p) => [p.you, p.par])) + 0.03;
  const diff = last.you - last.par;
  const verdict =
    Math.abs(diff) < 0.02
      ? 'About level with your opponents'
      : diff < 0
        ? `Under par: you slip ${Math.abs(diff).toFixed(2)} a game less than your opponents`
        : `Over par: you slip ${diff.toFixed(2)} a game more than your opponents`;
  const trend = line.length > 5 && Math.abs(last.you - first.you) >= 0.03 ? (last.you < first.you ? ', and less than before' : ', and more than before') : '';
  return (
    <>
      <div className="row small" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
        <span>
          <b>You {last.you.toFixed(2)}</b> <span className="muted">a game</span>
        </span>
        <span className="muted">Your opponents {last.par.toFixed(2)}</span>
      </div>
      <div className="small">
        {verdict}
        {trend} <span className="faint">(the last {PAR_MIN_GAMES} games)</span>.
      </div>
      <div className="wb-chart">
        <span className="wb-axis wb-axis-hi">{hi.toFixed(2)}</span>
        <span className="wb-axis wb-axis-lo">{lo.toFixed(2)}</span>
        <Spark line={line} lo={lo} hi={hi} />
      </div>
      <div className="row small faint" style={{ justifyContent: 'space-between' }}>
        <span>← older games</span>
        <span>the newest →</span>
      </div>
      <div className="wb-legend">
        <span>
          <i style={{ background: 'var(--accent)' }} />
          you
        </span>
        <span>
          <i className="dashed" />
          your opponents (par)
        </span>
      </div>
      <details className="small muted wb-how">
        <summary>How to read it</summary>
        Each game, the points your big slips cost you: a slip is a move that gave away 0.10 of a point or more of your expected result (from the computer review's win
        chances), not in a position already lost and not with under 10 seconds left, and a game counts at most a point. Each point on the line is that, averaged over{' '}
        {PAR_MIN_GAMES} games (the newest on the right). The dashed line is the same rule for your opponents in the same games: par. Under it, you slip less than the people
        you play; nobody gets to zero, so par or better is the aim.
      </details>
    </>
  );
}

function Spark({ line, lo, hi }: { line: { you: number; par: number }[]; lo: number; hi: number }) {
  const W = 300;
  const H = 72;
  const x = (i: number) => 4 + (line.length > 1 ? (i / (line.length - 1)) * (W - 8) : 0);
  const y = (v: number) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
  const path = (k: 'you' | 'par') => line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="wb-spark" preserveAspectRatio="none" aria-label="Points slipped a game: you and your opponents, oldest left">
      <path d={path('par')} fill="none" stroke="var(--faint, #6f6a64)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      <path d={path('you')} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ---------------------------------------------------------------- one game */

function useGameData(id: string) {
  return useLiveQuery(async () => {
    const game = await db.games.get(id);
    const cards = await db.tacticCards.where('id').startsWith(`g:${id}:`).toArray();
    const endgames = await db.endgames.where('id').anyOf([`g:${id}`, `p:${id}`]).toArray();
    return { game, cards, endgames };
  }, [id]);
}

function WinBackGame({ id }: { id: string }) {
  useActivityClock({ third: 'games', what: 'review', refId: id });
  const data = useGameData(id);
  const game = data?.game;
  const replay = useMemo(() => (game ? replayOf(game) : undefined), [game]);
  const points = useMemo(() => (game && replay ? gamePoints(game, replay) : undefined), [game, replay]);

  // Once the game is reviewed, every counted slip gets its spaced card (Done reviewing makes the
  // review's own; a slip it left out joins them here).
  useEffect(() => {
    if (!game?.reviewedAt || !points || !data) return;
    const have = new Set(data.cards.map((c) => c.id));
    const add = points.slips
      .filter((sl) => sl.counts && !have.has(`g:${game.id}:${sl.ply}`))
      .map((sl) => mistakeAt(game, sl.ply))
      .filter((m) => cardReady(m) && worthACard(game, m))
      .map((m) => gameCard(game, m, Date.now()));
    if (add.length) void db.tacticCards.bulkPut(add);
  }, [game, points, data]);

  if (!data) return null;
  if (!game || !replay) return <div className="panel">That game isn't here any more.</div>;
  const back = (
    <div className="row">
      <a className="small ghost" href={href('winback')}>
        ‹ Win back your points
      </a>
      <span className="spacer" />
      {game.reviewedAt && (
        <a className="small" href={reviewHref(game.id)}>
          Open the review
        </a>
      )}
    </div>
  );
  const title = `${resultWord(game)} · ${game.timeClass} · you had ${game.userColor === 'white' ? 'White' : 'Black'}`;
  if (!points)
    return (
      <div className="col wb" style={{ gap: 12 }}>
        {back}
        <h2 style={{ margin: 0 }}>{title}</h2>
        <div className="panel">
          The computer hasn't reviewed this game yet. <a href={reviewHref(game.id)}>Open its review</a>: it runs there by itself.
        </div>
      </div>
    );

  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const endgames = new Map(data.endgames.map((e) => [game.id, e]));
  const counted = points.slips.filter((sl) => sl.counts);
  const turning = counted.reduce<Slip | undefined>((a, b) => (!a || b.value > a.value ? b : a), undefined);
  const states = new Map(points.slips.map((sl) => [sl.ply, stateOf(game, sl, cards, endgames)]));
  const wonCount = counted.filter((sl) => states.get(sl.ply)?.state === 'won').length;
  const now = Date.now();
  // How each counted slip is won back: its card (solved cold twice), the game's endgame drill (played out), or
  // (nothing clear to find) its four questions answered in the review.
  const left = counted.filter((sl) => states.get(sl.ply)?.state !== 'won');
  const withCard = left.filter((sl) => cards.has(`g:${game.id}:${sl.ply}`));
  const dueCards = withCard.filter((sl) => (states.get(sl.ply)?.due ?? Infinity) <= now);
  const drills = left.filter((sl) => !cards.has(`g:${game.id}:${sl.ply}`) && states.get(sl.ply)?.drill);
  const toAnswer = left.filter((sl) => states.get(sl.ply)?.state === 'none');
  const resultsLeft = counted.filter((sl) => sl.phase === 'endgame' && !game.thinking?.[String(sl.ply)]?.result);
  const nextBack = Math.min(...[...withCard, ...drills].map((sl) => states.get(sl.ply)?.due ?? Infinity).filter((d) => d > now));
  const doneWell = bestFind(game, replay, points);
  const moves = (slips: Slip[]) =>
    slips.map((sl, i) => (
      <span key={sl.ply}>
        {i > 0 && (i === slips.length - 1 ? ' and ' : ', ')}
        <button className="linklike mono" onClick={() => document.getElementById(`wb-slip-${sl.ply}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          {moveNumberPrefix(sl.ply, true)}
          {game.sans[sl.ply]}
        </button>
      </span>
    ));
  // What's next for this game, as a checklist: review it, then win each slip back its own way.
  const next = !game.reviewedAt ? (
    <div className="panel col wb-next">
      <b>Next: review this game</b>
      <span className="small muted">
        At each mistake, try to find a better move first: one try. Missing it is fine: the better move is shown, and that mistake comes first when it's due to solve again.
      </span>
      <a className="btn primary" href={reviewHref(game.id)}>
        Review
      </a>
    </div>
  ) : !counted.length ? null : wonCount === counted.length ? (
    <div className="panel wb-next">
      <b>All {counted.length === 1 ? 'of it' : counted.length} won back ✓</b>
    </div>
  ) : (
    <div className="panel col wb-next" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 10 }}>
        <b>
          Winning this game back: {wonCount} of {counted.length}
        </b>
        <span className="wb-dots" aria-hidden="true">
          {counted.map((sl) => (
            <span key={sl.ply} className={`wb-dot ${states.get(sl.ply)?.state ?? 'none'}`} />
          ))}
        </span>
      </div>
      <ol className="wb-steps">
        <li className="done">Reviewed: a better move at each slip, and what you'll do next time.</li>
        {(withCard.length > 0 || drills.length > 0) && (
          <li>
            <div>
              Solve each slip again, cold, twice in a row, a few days apart: then its points are won back.{' '}
              {dueCards.length ? (
                <b>{dueCards.length === withCard.length ? (withCard.length === 1 ? 'Due now.' : 'All due now.') : `${dueCards.length} due now:`}</b>
              ) : Number.isFinite(nextBack) ? (
                <span className="muted">Nothing due now: the next comes back {backOn(nextBack, now)}.</span>
              ) : null}
              {dueCards.length > 0 && dueCards.length < withCard.length && <> {moves(dueCards)}.</>}
            </div>
            {dueCards.length > 0 && (
              <a className="btn primary small" href={href('mistakes', { start: '1', only: gameScope(game.id) })}>
                Solve {dueCards.length === 1 ? 'it' : `these ${dueCards.length}`} now
              </a>
            )}
            {drills.length > 0 && <div className="small">{moves(drills)}: play the endgame out against Stockfish (on its card below).</div>}
          </li>
        )}
        {resultsLeft.length > 0 && <li>Say the result with best play at {moves(resultsLeft)} (on its card below).</li>}
        {toAnswer.length > 0 && (
          <li>
            Nothing clear to find at {moves(toAnswer)}: answer its four questions in the review to win it back.{' '}
            <a className="small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(toAnswer[0].ply) })}>
              Answer them
            </a>
          </li>
        )}
      </ol>
    </div>
  );
  return (
    <div className="col wb" style={{ gap: 10 }}>
      {back}
      <h2 style={{ margin: 0 }}>{title}</h2>
      {next}
      <div className="panel col" style={{ padding: 10, gap: 6 }}>
        <WinGraph game={game} replay={replay} points={points} good={doneWell?.ply} />
        <span className="small faint">
          White's chance to win through the game (up: White better). <span style={{ color: 'var(--warn)' }}>●</span> your big slips
          {points.slips.some((sl) => !sl.counts) ? (
            <>
              {' '}
              (<span style={{ color: '#8a8580' }}>●</span> not counted: in the opening, or under 10 seconds)
            </>
          ) : null}
          {doneWell ? (
            <>
              , <span style={{ color: 'var(--accent)' }}>●</span> your best find
            </>
          ) : null}
          ; the opening, dimmed, doesn't count. Tap a dot for its card.
        </span>
      </div>
      <div className="col" style={{ gap: 2 }}>
        <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
          <span className="wb-big" style={{ color: counted.length ? 'var(--warn)' : undefined }}>
            {points.toWinBack.toFixed(2)}
          </span>
          <span className="muted">
            to win back, from {counted.length} big slip{counted.length === 1 ? '' : 's'}
          </span>
        </div>
        <span className="small faint">
          {points.raw > 0
            ? `${fmtPoints(points.raw)} point${points.raw === 1 ? '' : 's'} dropped: ${points.inReach === 1 ? 'a win' : 'a draw'} was in reach and you ${resultWord(game).toLowerCase() === 'drew' ? 'drew' : resultWord(game).toLowerCase() === 'lost' ? 'lost' : 'didn\'t finish'}. `
            : ''}
          Over every move you dropped {points.expected.toFixed(2)} expected points, your opponent {points.oppExpected.toFixed(2)}.
        </span>
      </div>
      {doneWell && (
        <div className="panel wb-good" id="wb-done-well">
          <div className="small" style={{ color: 'var(--accent)' }}>
            Done well
          </div>
          <div>
            <span className="mono">
              {moveNumberPrefix(doneWell.ply, true)}
              {game.sans[doneWell.ply]}!
            </span>{' '}
            the only move, and you found it{doneWell.took !== undefined ? ` in ${doneWell.took} s` : ''} ({doneWell.eval})
          </div>
        </div>
      )}
      {points.slips.map((sl) => (
        <SlipCard key={sl.ply} game={game} replay={replay} slip={sl} turning={sl.ply === turning?.ply} st={states.get(sl.ply)!} />
      ))}
      {!points.slips.length && <div className="panel muted">No big slips in this game after the opening.</div>}
      {game.takeaways?.trim() && (
        <div className="panel col" style={{ gap: 4 }}>
          <span className="small muted">Your takeaways</span>
          <span style={{ whiteSpace: 'pre-wrap' }}>{game.takeaways.trim()}</span>
        </div>
      )}
    </div>
  );
}

/** Your best find: an only move (well above the second best) that you played, after the opening. */
function bestFind(game: StoredGame, replay: Replay, points: GamePoints): { ply: number; eval: string; took?: number } | undefined {
  const r = replay.review;
  if (!r) return undefined;
  let best: { ply: number; gap: number } | undefined;
  for (let ply = points.from; ply < replay.ucis.length; ply++) {
    if ((ply % 2 === 0 ? 'white' : 'black') !== game.userColor || r.best[ply] !== replay.ucis[ply]) continue;
    const gap = onlyMoveGap(r, ply);
    if (gap !== undefined && gap >= ONLY_MOVE_GAP && (!best || gap > best.gap)) best = { ply, gap };
  }
  if (!best) return undefined;
  const after = r.evals[best.ply + 1];
  const c = game.clocks;
  const took = c && best.ply >= 2 && c[best.ply - 2] !== undefined && c[best.ply] !== undefined ? Math.max(0, Math.round(c[best.ply - 2] - c[best.ply])) : undefined;
  return { ply: best.ply, eval: after ? formatEvalShort(after) : '', took };
}

const PHASE_LABEL = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' } as const;

function SlipCard({ game, replay, slip, turning, st }: { game: StoredGame; replay: Replay; slip: Slip; turning: boolean; st: ReturnType<typeof stateOf> }) {
  const t = game.thinking?.[String(slip.ply)];
  const san = game.sans[slip.ply];
  const j = judge(slip.value * 100);
  const best = replay.review?.best[slip.ply] ?? undefined;
  const result = winFor(slip.before, game.userColor) >= 70 ? 'win' : 'draw';
  const now = Date.now();
  const due = st.due !== undefined && st.due <= now;
  const when = st.due === undefined ? '' : due ? 'due now' : `back ${backOn(st.due, now)}`;
  const status =
    st.state === 'won'
      ? st.byAnswers
        ? '✓ Won back: its questions answered'
        : '✓ Won back'
      : st.drill
        ? `Play the endgame out against Stockfish${when ? ` · ${when}` : ''}`
        : st.state === 'once'
          ? `Solved cold 1 of 2 · ${when}`
          : st.state === 'open'
            ? `Solve it cold: 0 of 2 · ${when}`
            : slip.counts
              ? game.reviewedAt
                ? 'Nothing clear to find here, so no card: answer its four questions in the review to win it back'
                : 'Becomes a card when you finish reviewing'
              : '';
  return (
    <div className="panel col wb-slip" id={`wb-slip-${slip.ply}`} style={{ gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span>
          <span className="mono">
            {moveNumberPrefix(slip.ply, true)}
            {san}
            {j ? JUDGEMENT_GLYPH[j] : ''}
          </span>{' '}
          <span className="muted small">
            {formatEvalShort(slip.before)} to {formatEvalShort(slip.after)}
          </span>
        </span>
        <span className={`wb-chip ${slip.counts ? '' : 'off'}`}>{slip.value.toFixed(2)}</span>
      </div>
      <span className="small faint">
        {PHASE_LABEL[slip.phase]}
        {slip.clock !== undefined ? ` · ${Math.round(slip.clock)} s on your clock` : ''}
        {turning ? ' · the turning point' : ''}
        {slip.scramble ? ' · under 10 seconds: counted apart' : ''}
        {!slip.counts && slip.phase === 'opening' ? ': not counted (the opening is Openings’ job)' : ''}
      </span>
      {slip.phase === 'endgame' && slip.counts && <ResultQuestion gameId={game.id} ply={slip.ply} answer={result} said={t?.result} />}
      {best && slip.counts && t?.found !== undefined && (
        <div className="small">
          {t.found ? (
            <>
              <span className="good-text">✓</span> You found a better move in the review
            </>
          ) : (
            <>
              <span className="bad-text">✗</span> Missed in the review: it comes first when it's due
            </>
          )}
        </div>
      )}
      {t?.next && <div className="wb-note">Next time I will: {t.next}</div>}
      <div className="row small" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span className={st.state === 'won' ? 'good-text' : due ? '' : 'muted'}>{status}</span>
        <span className="spacer" />
        <a className="small" href={href(`games/${encodeURIComponent(game.id)}`, { ply: String(slip.ply) })}>
          See it in the review
        </a>
        {st.state !== 'won' && due && !st.drill && (
          <a className="btn small primary" href={href('mistakes', { start: '1', only: `${gameScope(game.id)}:${slip.ply}` })}>
            Solve it
          </a>
        )}
        {st.drill && (
          <a className={`btn small ${due && st.state !== 'won' ? 'primary' : ''}`} href={href('endgames', { drill: st.drill })}>
            Play it out
          </a>
        )}
      </div>
    </div>
  );
}

/** An endgame slip asks: what's the result with best play? (Saved with the game, as your answers in its review are.) */
function ResultQuestion({ gameId, ply, answer, said }: { gameId: string; ply: number; answer: 'win' | 'draw'; said?: 'win' | 'draw' }) {
  if (said)
    return (
      <div className="small">
        <span className={said === answer ? 'good-text' : 'bad-text'}>{said === answer ? '✓' : '✗'}</span> The result with best play: {answer === 'win' ? 'a win' : 'a draw'}
      </div>
    );
  return (
    <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
      <span>What's the result with best play?</span>
      <button className="small" onClick={() => void saveThought(gameId, ply, { result: 'win' })}>
        A win
      </button>
      <button className="small" onClick={() => void saveThought(gameId, ply, { result: 'draw' })}>
        A draw
      </button>
    </div>
  );
}

/**
 * The game's win chance (White's side up), drawn as the game review draws it (WinChanceGraph): your slips in amber
 * (gray where they don't count), each with its move beside it, and your best find in green; the opening dimmed. A
 * tap on a dot goes to its card.
 */
function WinGraph({ game, replay, points, good }: { game: StoredGame; replay: Replay; points: GamePoints; good?: number }) {
  const to = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const name = (ply: number) => `${moveNumberPrefix(ply, true)}${game.sans[ply] ?? ''}`;
  const marks: GraphMark[] = points.slips.map((sl) => ({
    ply: sl.ply,
    color: sl.counts ? 'var(--warn)' : '#8a8580',
    text: name(sl.ply),
    title: `${name(sl.ply)}: ${sl.value.toFixed(2)} of a point${sl.counts ? '' : sl.scramble ? ' (under 10 seconds: not counted)' : ' (in the opening: not counted)'}`,
    onClick: to(`wb-slip-${sl.ply}`),
    big: sl.counts,
  }));
  if (good !== undefined) marks.push({ ply: good, color: 'var(--accent)', text: `${name(good)}!`, title: `${name(good)}: your best find`, onClick: to('wb-done-well') });
  return <WinChanceGraph evals={replay.review?.evals ?? []} height={110} marks={marks} dimBefore={points.from} className="wb-graph" label="Win chance through the game, White's side up, your big slips marked" />;
}
