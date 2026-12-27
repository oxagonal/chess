/**
 * Your games' points and their two paths (once Win back your points, a beta with pages of its own; now the
 * app carries the rules and you see what's next):
 *
 * - GamesWork: the top of the Games tab. Its two paths, Win back (everything from your games that's due to
 *   redo: your game mistakes, then the endgames from your games) and Review a game (the next picked game), the
 *   same two as Today's games part; then the score, "3.5 of 9.2 points won back this month", with where the
 *   points went folded under it.
 * - useSlipMarks: each game's mistakes in the games list, ?? and ? until they're won back, then !.
 * - useWonBack: the moves of a game that are won back, for its review.
 * - PointsLine: a game's numbers, one line at the top of its review.
 * - SolveAgainPage (#/solve): Win back's session (services/winbackSession). It starts it, sends you on, in
 *   place, to its next step (the mistakes solver, then each endgame's drill), and shows its end.
 * - WinBackPage (#/winback…): the old addresses, sent on (lib/solveAgain oldWinBackPath).
 *
 * The points themselves (points dropped, expected, to win back) are lib/winback's.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { PHONE_QUERY, useActivityClock, useMediaQuery, useNow } from '../hooks';
import { href, navigate, replaceHash } from '../router';
import { TodayContinue } from '../components/TodayCard';
import { FrameBar } from '../components/ExerciseFrame';
import { EndgameCard } from '../components/EndgameCard';
import { MissCard } from '../components/MissCard';
import { SlipMark } from '../components/SlipMark';
import { EndgameMark } from '../components/WonMarks';
import { SessionEnd, saidFacts, useFact } from '../components/SessionEnd';
import { gameMoveNames, moveName, useGameMoveFix } from '../components/gameMoveFix';
import { puzzleFacts, repeatToFix, sessionFact, type Sitting } from '../lib/sessionEnd';
import { moveNumberPrefix } from '../lib/chess';
import { judge } from '../lib/review';
import { analyzed } from '../lib/gamePicks';
import { estimate } from '../lib/dayParts';
import { cardJudgement, cardPly, gameCard, gameMistakes, isDueCard, isOpen, type TacticCard } from '../lib/tacticCards';
import { isDrillRow, type EndgameProgress } from '../lib/endgame';
import type { PuzzleAttempt, StoredGame } from '../lib/types';
import { allAnswered } from '../lib/threeWhys';
import { endgameAhead, endgameHasMove, fmtPoints, gamePoints, momentState, parLine, PAR_MIN_GAMES, replayOf, tally, whereWent, type Bucket, type GamePoints, type MomentState, type Slip } from '../lib/winback';
import { AGREE_MIN, clearWinPawns, kindsOver, tellGameSlips, UNCLEAR_WHY, type KindPart, type Mechanism, type SlipKind } from '../lib/slipKinds';
import { tagCard } from '../lib/slipReveal';
import { backOn, oldWinBackPath, planSolveAgain, planText, reviewLine, type LineSlip } from '../lib/solveAgain';
import { reviewHref, toReviewTab, useNextGameToReview } from '../components/NextGameToReview';
import { endgameHref, gameBlockSize, gameEndgameDue, gameScope, useBlock, type Block, type BlockAttempt } from '../services/exercises';
import {
  endgamesLeft,
  recordSessionBlock,
  sessionHref,
  sessionMistakesHref,
  sessionBlockSize,
  sessionSolved,
  sessionStep,
  startSession,
  updateSession,
  useWinbackSession,
  type WinbackSession,
} from '../services/winbackSession';
import { addGameCards, prepareDueGameCards, pruneGameCards, putGameCards } from '../services/tactics';
import { toComeBack } from '../lib/comeBack';
import { puzzleStart } from '../lib/puzzle';
import { todayGameEndgames, todayMistakes } from '../services/todayTime';

const DAY = 86_400_000;
/** Games looked at: the last few weeks (the score is this month's; where the points went, the last 200 analyzed). */
const LOOK_DAYS = 45;
const RECENT = 200;

const BUCKET: Record<Bucket, { label: string; color: string }> = {
  middlegame: { label: 'Middlegame', color: 'var(--warn)' },
  // (Quiet cool tones beside the middlegame's warm family, so it reads as one thing.)
  endgame: { label: 'Endgames', color: '#346eac' },
  clock: { label: 'Under 10 s', color: '#a583cc' },
  opening: { label: 'Opening', color: '#8a8580' },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pointsText = (x: number) => `${fmtPoints(x)} point${fmtPoints(x) === '1' ? '' : 's'}`;
const opponent = (g: StoredGame) => (g.userColor === 'white' ? g.black : g.white);
const resultWord = (g: StoredGame) => (g.userScore === 1 ? 'won' : g.userScore === 0.5 ? 'drew' : g.userScore === 0 ? 'lost' : '');
const shortDay = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/* ------------------------------------------------------------------ what a slip came to */

/** Your game mistakes' cards, and the endgames from your games by game (a game has one, from its endgame). */
interface Moments {
  cards: Map<string, TacticCard>;
  endgames: Map<string, EndgameProgress>;
}

function momentsOf(cards: readonly TacticCard[], endgames: readonly EndgameProgress[]): Moments {
  return { cards: new Map(cards.map((c) => [c.id, c])), endgames: new Map(endgames.filter((e) => e.game && isDrillRow(e)).map((e) => [e.game!.id, e])) };
}

/** The endgames from your games (drills, not the notes that a game was checked). */
const gameEndgameRows = () => db.endgames.where('id').startsWithAnyOf(['g:', 'p:']).filter((e) => e.source === 'game' && isDrillRow(e)).toArray();

/** All four questions answered at a moment (a reason tapped answers why it isn't ideal; skipping doesn't count). */
const answered = allAnswered;

/**
 * A slip and what came of it: its card (solved again), else in the endgame the game's endgame (played out), else
 * (no clear move to find there, so nothing to solve) its four questions answered in the review. The endgame drilled
 * from this very move counts as well as its card: whichever is further along.
 */
function slipState(game: StoredGame, slip: Slip, m: Moments): Omit<LineSlip, 'ply' | 'label' | 'value'> {
  const card = m.cards.get(`g:${game.id}:${slip.ply}`);
  // (One a clean start let go doesn't come back: as if it had none.)
  const c = card?.letGo ? undefined : card;
  const played = m.endgames.get(game.id);
  const e = played && (played.game!.ply === slip.ply || slip.phase === 'endgame') ? played : undefined;
  if (c && !(e && e.game!.ply === slip.ply && endgameAhead(c, e))) return { state: momentState(c), via: 'card', due: c.retired ? undefined : c.due, streak: c.streak };
  if (e) return { state: momentState(e), via: 'endgame', due: e.tries ? e.due : (e.due ?? 0), drill: e.id };
  return { state: game.reviewedAt && answered(game.thinking?.[String(slip.ply)]) ? 'won' : 'none', via: 'answers' };
}

const slipLabel = (game: StoredGame, ply: number) => `${moveNumberPrefix(ply, true)}${game.sans[ply] ?? ''}`;

/** A game's counted slips with what came of each. */
function lineSlips(game: StoredGame, points: GamePoints, m: Moments): LineSlip[] {
  return points.slips.filter((s) => s.counts).map((s) => ({ ply: s.ply, label: slipLabel(game, s.ply), value: s.value, ...slipState(game, s, m) }));
}

/** A reviewed game's points by state: won back, solved once, left. */
interface ReviewedGame {
  game: StoredGame;
  points: GamePoints;
  t: { won: number; once: number; left: number };
}

function reviewedGames(games: readonly StoredGame[], pointsOf: (g: StoredGame) => GamePoints | undefined, m: Moments): ReviewedGame[] {
  const out: ReviewedGame[] = [];
  for (const game of games) {
    if (!game.reviewedAt || !analyzed(game)) continue;
    const points = pointsOf(game);
    if (!points) continue;
    const states = points.slips.map((sl) => ({ ...sl, state: slipState(game, sl, m).state as MomentState }));
    out.push({ game, points, t: tally(points.toWinBack, states) });
  }
  return out;
}

/** Points won back (and solved once, coming back) across these games: a session keeps both from its start. */
const wonBack = (rows: readonly ReviewedGame[]) => rows.reduce((a, r) => ({ won: a.won + r.t.won, once: a.once + r.t.once }), { won: 0, once: 0 });

/**
 * A game's points and how its middlegame slips went, worked out once per version of its review (its moves, the
 * computer review, what the Stockfish box added): the list, the score and the review all ask for them.
 */
const pointsCache = new Map<string, { points?: GamePoints; told?: Map<number, Mechanism | 'untold'> }>();
function cached(g: StoredGame) {
  if (!g.review) return undefined;
  const key = `${g.id}|${g.sans.length}|${g.review.analyzedAt}|${g.review.evals.length}|${g.review.complete}|${Object.keys(g.liveEvals ?? {}).length}|${Object.keys(g.bestLines ?? {}).length}`;
  let c = pointsCache.get(key);
  if (!c) {
    if (pointsCache.size > 2000) pointsCache.clear();
    // How its middlegame slips went (lib/slipKinds) too, from the same replay of its moves: a small part of the work.
    const replay = replayOf(g);
    const points = gamePoints(g, replay);
    c = { points, ...(points ? { told: tellGameSlips(replay, points.slips) } : {}) };
    pointsCache.set(key, c);
  }
  return c;
}
const cachedPoints = (g: StoredGame): GamePoints | undefined => cached(g)?.points;
/** How a game's middlegame slips went, by its move's index. */
const cachedTold = (g: StoredGame): ReadonlyMap<number, Mechanism | 'untold'> | undefined => cached(g)?.told;

/* ------------------------------------------------------------------ what Win back holds */

/** Your game mistakes that are due, as the solver counts them (only those it can put on the board). */
const dueMistakes = async (now: number) => (await db.tacticCards.where('due').belowOrEqual(now).toArray()).filter((c) => c.source === 'game' && isDueCard(c, now) && !!puzzleStart(c.puzzle));

/**
 * Everything from your games, for the Games tab and Win back's end: the last few weeks' games and what they've
 * won back, your game mistakes' cards and the endgames from your games, what's due to solve again, and when the
 * next one comes back.
 */
function useGamesData() {
  const tick = useNow(60_000);
  return useLiveQuery(async () => {
    const now = Date.now();
    const [games, cards, endgames, due] = await Promise.all([
      db.games.where('playedAt').aboveOrEqual(now - LOOK_DAYS * DAY).toArray(),
      db.tacticCards.where('id').startsWith('g:').toArray(),
      gameEndgameRows(),
      dueMistakes(now),
    ]);
    const m = momentsOf(cards, endgames);
    const reviewed = reviewedGames(games, cachedPoints, m);
    const endgamesDue = endgames.filter((e) => gameEndgameDue(e, now));
    const nextBack = [...cards.filter((c) => isOpen(c) && c.due > now).map((c) => c.due), ...endgames.filter((e) => e.tries && e.due && e.due > now).map((e) => e.due!)].sort((a, b) => a - b)[0];
    return { now, games, cards, endgames, m, reviewed, ...wonBack(reviewed), mistakesDue: due.length, endgamesDue, nextBack };
  }, [tick]);
}
type GamesData = NonNullable<ReturnType<typeof useGamesData>>;

/** What a session would hold if it started now: its block (Time today's fit, else your block size) and endgames. */
function planNow(d: Pick<GamesData, 'mistakesDue' | 'endgamesDue'>, puzzleBlock: number) {
  const fit = { mistakes: todayMistakes(), endgames: todayGameEndgames() };
  // (Time today with nothing fitted while something's due: started by hand, so the usual sizes.)
  const fitted = fit.mistakes !== undefined || fit.endgames !== undefined ? planSolveAgain({ mistakesDue: d.mistakesDue, endgames: d.endgamesDue, blockSize: gameBlockSize(puzzleBlock), fit }) : undefined;
  const plain = planSolveAgain({ mistakesDue: d.mistakesDue, endgames: d.endgamesDue, blockSize: gameBlockSize(puzzleBlock) });
  return fitted && (fitted.mistakes || fitted.endgames.length) ? fitted : plain;
}

/* ------------------------------------------------------------------ the Games tab */

/** The top of the Games tab: the two paths, then the score with where the points went folded under it. */
export function GamesWork() {
  const settings = useSettings();
  const data = useGamesData();
  const session = useWinbackSession();
  const block = useBlock();
  const next = useNextGameToReview();
  // Cards an older rule made that aren't real mistakes: gone. Then those due made ready ahead (the engine's line
  // for each), so Win back goes straight from one position to the next.
  useEffect(() => {
    void pruneGameCards().then(() => prepareDueGameCards());
  }, []);
  if (!data || !settings.loaded || next === undefined) return null;
  return (
    <div className="games-work">
      <Paths data={data} session={session} block={block} next={next} puzzleBlock={settings.puzzleBlock} />
      <PointsCard data={data} puzzleWrite={settings.puzzleWrite} />
    </div>
  );
}

/** Games you've reviewed whose mistakes aren't cards yet (reviewed before cards, or the computer review came later). */
function useUnadded() {
  const without = useLiveQuery(async () => {
    const [ids, have] = await Promise.all([
      db.games.where('reviewedAt').aboveOrEqual(Date.now() - 90 * DAY).primaryKeys(),
      db.tacticCards.where('id').startsWith('g:').primaryKeys(),
    ]);
    const withCards = new Set(have.map((id) => String(id).slice(2, String(id).lastIndexOf(':'))));
    return (await db.games.bulkGet(ids.filter((id) => !withCards.has(id)))).filter((g) => !!g);
  }, []);
  // Going through a review for its mistakes takes a moment, times every game: a few at a time, so the page keeps
  // answering, and each game once (its answer changes only with the game).
  const [unadded, setUnadded] = useState<StoredGame[]>();
  useEffect(() => {
    if (!without) return;
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const until = performance.now() + 8;
      while (i < without.length && performance.now() < until) hasMistakes(without[i++]);
      if (i < without.length) timer = setTimeout(step, 0);
      else setUnadded(without.filter(hasMistakes));
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [without]);
  return unadded;
}
const mistakesKnown = new Map<string, boolean>();
function hasMistakes(g: StoredGame): boolean {
  const key = `${g.id}|${g.modifiedAt ?? ''}|${g.reviewedAt ?? ''}`;
  let known = mistakesKnown.get(key);
  if (known === undefined) mistakesKnown.set(key, (known = gameMistakes(g).length > 0));
  return known;
}

function Paths({ data, session, block, next, puzzleBlock }: { data: GamesData; session: WinbackSession | null; block: Block | null; next: StoredGame | null; puzzleBlock: number }) {
  const unadded = useUnadded();
  const [adding, setAdding] = useState<{ done: number; total: number }>();
  const due = data.mistakesDue + data.endgamesDue.length;
  const played = (id: string) => (data.endgames.find((e) => e.id === id)?.lastAt ?? 0) >= (session?.startedAt ?? Infinity);
  const step = session && sessionStep(session, { due: data.mistakesDue, block, played });
  const plan = planNow(data, puzzleBlock);
  // Win back: under way (Continue), done today (what it won back, and another block while more are due), due (Start), or nothing due.
  let solve: { title: string; line: string; go?: { label: string; href: string; onClick?: () => void; primary: boolean } };
  if (session && step && step.kind !== 'end') {
    const b = block && block.then === 'winback' && block.startedAt >= session.startedAt && block.stage !== 'summary' ? block : undefined;
    const left = endgamesLeft(session, played).length;
    const then = left ? `, then ${plural(left, 'endgame')}` : '';
    solve = {
      title: 'Win back · under way',
      line: b
        ? `${b.attempts.length} of ${b.size} mistakes done${then}`
        : step.kind === 'solve'
          ? `${session.blocks.length ? 'Another block' : plural(session.mistakes || gameBlockSize(puzzleBlock), 'mistake')}${then} to go`
          : `${plural(left, 'endgame')} to play out`,
      go: { label: 'Continue', href: sessionHref(), primary: true },
    };
  } else if (session && step?.kind === 'end') {
    const won = Math.max(0, data.won - session.wonAtStart);
    // Solved once today: their points count when they're solved again, cold, on another day. (A mistake gone from once
    // to won back moved its points out of `once`: added back here.)
    const halfway = Math.max(0, data.once - session.onceAtStart + won);
    solve = {
      title: 'Win back · done today',
      line: [won > 0.005 ? `+${pointsText(won)} won back` : '', halfway > 0.005 ? `+${pointsText(halfway)} halfway` : '', data.mistakesDue ? `${data.mistakesDue} more due` : data.nextBack ? `next back ${backOn(data.nextBack, data.now)}` : ''].filter(Boolean).join(' · ') || 'Nothing more due',
      go: data.mistakesDue
        ? {
            label: 'Another block',
            href: sessionHref(),
            onClick: () => updateSession({ more: true, moreSize: undefined }),
            primary: false,
          }
        : { label: 'See it', href: sessionHref(), primary: false },
    };
  } else if (due) {
    const minutes = estimate({ mistake: plan.mistakes, endgame: plan.endgames.length });
    const more = data.mistakesDue > plan.mistakes ? ` (of ${data.mistakesDue})` : '';
    solve = {
      title: `Win back · ${due} due`,
      line: `${planText({ mistakes: plan.mistakes, endgames: plan.endgames.length })}${more}${plan.endgames.length ? ' to play out' : ''} · about ${Math.max(1, minutes)} min`,
      go: { label: 'Start', href: sessionHref(), primary: true },
    };
  } else {
    solve = { title: 'Win back · nothing due', line: data.nextBack ? `The next one is back ${backOn(data.nextBack, data.now)}.` : 'Review a game, and its mistakes come back here.' };
  }
  const nextPoints = next ? cachedPoints(next) : undefined;
  const add = async () => {
    const list = unadded ?? [];
    setAdding({ done: 0, total: list.length });
    for (const [i, g] of list.entries()) {
      await addGameCards(g).catch(() => 0);
      setAdding({ done: i + 1, total: list.length });
    }
    setAdding(undefined);
  };
  const reviewPrimary = !solve.go?.primary;
  return (
    <div className="panel col games-paths">
      <div className="gp-row">
        <div className="col gp-text">
          <b>{solve.title}</b>
          <span className="muted small">{solve.line}</span>
        </div>
        {solve.go && (
          <a className={`btn ${solve.go.primary ? 'primary' : ''}`} href={solve.go.href} onClick={solve.go.onClick}>
            {solve.go.label}
          </a>
        )}
      </div>
      <div className="gp-row">
        <div className="col gp-text">
          <b>
            Review a game{next ? ' · ' : ''}
            {next && <span className="keep-case">vs {opponent(next)}</span>}
          </b>
          <span className="muted small">
            {next ? (
              <>
                {[shortDay(next.playedAt), resultWord(next)].filter(Boolean).join(' · ')}
                {nextPoints && nextPoints.toWinBack >= 0.005 && (
                  <>
                    {' · '}
                    <span className="wb-chip">{fmtPoints(nextPoints.toWinBack)}</span> to win back
                  </>
                )}
              </>
            ) : (
              'None waiting: the games worth reviewing from your next session come here.'
            )}
          </span>
        </div>
        {next && (
          <a className={`btn ${reviewPrimary ? 'primary' : ''}`} href={reviewHref(next.id)} onClick={toReviewTab}>
            Review
          </a>
        )}
      </div>
      {!!unadded?.length && (
        <span className="small gp-note">
          {adding ? (
            <span className="muted">
              Adding the mistakes… {adding.done} of {adding.total} games
            </span>
          ) : (
            <>
              <span className="muted">
                {plural(unadded.length, 'game')} you reviewed {unadded.length === 1 ? 'has' : 'have'} mistakes that aren't in Win back yet.
              </span>{' '}
              <button className="linklike small" onClick={() => void add()}>
                Add them
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** The score: this month's points won back of those to win back, where they went in a line, and the details folded. */
function PointsCard({ data, puzzleWrite }: { data: GamesData; puzzleWrite: boolean }) {
  const more = useMemo(() => {
    const month = new Date(data.now);
    month.setDate(1);
    month.setHours(0, 0, 0, 0);
    let won = 0;
    let once = 0;
    let total = 0;
    let reviewedCount = 0;
    for (const { game, points, t } of data.reviewed) {
      if ((game.reviewedAt ?? 0) < month.getTime()) continue;
      won += t.won;
      once += t.once;
      total += points.toWinBack;
      reviewedCount++;
    }
    const games = data.games
      .filter(analyzed)
      .sort((a, b) => b.playedAt - a.playedAt)
      .slice(0, RECENT);
    const rows = games.flatMap((game) => {
      const points = cachedPoints(game);
      const told = cachedTold(game);
      return points && told ? [{ game, points, told }] : [];
    });
    const recent = rows.map((r) => r.points);
    // The middlegame by kind of slip (lib/slipKinds), and how often that matches your own tags.
    // (A reason tapped where many moves held meant their reply not seen, as on the old punishment cards: lib/slipReveal tagCard.)
    const kinds = kindsOver(rows, (id) => tagCard(data.m.cards.get(id)));
    return { won, once, total, reviewedCount, where: whereWent(recent), par: parLine([...recent].reverse()), analyzedCount: recent.length, kinds, games };
  }, [data]);
  const pct = (x: number) => (more.total ? `${Math.min(100, (x / more.total) * 100)}%` : '0%');
  const slipsTotal = more.where.reduce((t, b) => t + b.value, 0);
  const top = more.where.find((b) => b.value > 0);
  const parts = more.kinds.parts;
  const middle = more.where.find((b) => b.bucket === 'middlegame' && b.value > 0);
  const topKind = [...parts].filter((p) => KIND[p.kind].phrase).sort((a, b) => b.value - a.value)[0];
  const share = (v: number) => `${Math.round((v / (slipsTotal || 1)) * 100)}%`;
  const thrownGame = more.kinds.thrown && more.games.find((g) => g.id === more.kinds.thrown!.gameId);
  return (
    <div className="panel col points-card">
      {more.total > 0 ? (
        <>
          <div className="row points-head">
            <span className="wb-big">{more.won.toFixed(1)}</span>
            <span className="muted">of {more.total.toFixed(1)} points won back this month</span>
          </div>
          <div className="wb-bar" title={`${more.won.toFixed(1)} won back${more.once > 0.05 ? `, ${more.once.toFixed(1)} solved once and coming back` : ''}`}>
            <span style={{ width: pct(more.won), background: 'var(--accent)' }} />
            <span style={{ width: pct(more.once), background: '#3f5e33' }} />
          </div>
        </>
      ) : (
        <div className="col" style={{ gap: 2 }}>
          <b>Points won back this month</b>
          <span className="muted small">None to win back yet: review a game, and what its big slips cost shows here as you win it back.</span>
        </div>
      )}
      {top && slipsTotal > 0 && <span className="small muted">{whereLine(top.bucket, top.share, top.bucket === 'middlegame' && topKind ? { kind: topKind.kind, share: share(topKind.value) } : undefined)}</span>}
      {(slipsTotal > 0 || more.analyzedCount > 0) && (
        <details className="points-fold">
          <summary>Where they went</summary>
          <div className="col" style={{ gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <b className="small">Where your points went</b>
              <span className="small faint">last {more.analyzedCount} analyzed games</span>
            </div>
            {slipsTotal > 0 ? (
              <>
                {middle && parts.length > 0 && (
                  <div
                    className="wb-bracket small"
                    style={{
                      marginLeft: `${(more.where.filter((b) => b.value > 0).slice(0, more.where.filter((b) => b.value > 0).indexOf(middle)).reduce((t, b) => t + b.share, 0)) * 100}%`,
                      width: `${middle.share * 100}%`,
                    }}
                  >
                    <span>
                      Middlegame {Math.round(middle.share * 100)}% <span className="faint">({middle.value.toFixed(1)} pts)</span>
                    </span>
                  </div>
                )}
                <div className="wb-bar wb-where" style={{ height: 12 }} role="img" aria-label={more.where.filter((b) => b.value > 0).map((b) => `${BUCKET[b.bucket].label} ${Math.round(b.share * 100)}%`).join(', ')}>
                  {more.where
                    .filter((b) => b.value > 0)
                    .flatMap((b) =>
                      b.bucket === 'middlegame' && parts.length
                        ? parts.map((p) => <span key={p.kind} style={{ width: `${(p.value / slipsTotal) * 100}%`, background: KIND[p.kind].color }} title={`Middlegame, ${KIND[p.kind].label.toLowerCase()}: ${share(p.value)} (${p.value.toFixed(1)} pts)`} />)
                        : [<span key={b.bucket} style={{ width: `${b.share * 100}%`, background: BUCKET[b.bucket].color }} title={`${BUCKET[b.bucket].label}: ${Math.round(b.share * 100)}% (${b.value.toFixed(1)} pts)`} />],
                    )}
                </div>
                <div className="wb-legend">
                  {more.where
                    .filter((b) => b.value > 0)
                    .map((b) =>
                      b.bucket === 'middlegame' && parts.length ? (
                        <span key={b.bucket} className="wb-legend-group">
                          <span>
                            {BUCKET[b.bucket].label} {Math.round(b.share * 100)}% <span className="faint">({b.value.toFixed(1)} pts):</span>
                          </span>
                          {parts.map((p) => (
                            <span key={p.kind}>
                              <i style={{ background: KIND[p.kind].color }} />
                              {KIND[p.kind].label} {share(p.value)}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span key={b.bucket}>
                          <i style={{ background: BUCKET[b.bucket].color }} />
                          {BUCKET[b.bucket].label} {Math.round(b.share * 100)}% <span className="faint">({b.value.toFixed(1)} pts)</span>
                        </span>
                      ),
                    )}
                </div>
                {middle && parts.length > 0 && (
                  <KindFixes
                    parts={parts}
                    share={share}
                    due={data.mistakesDue + data.endgamesDue.length}
                    puzzleWrite={puzzleWrite}
                    rating={more.kinds.rating}
                    thrown={thrownGame && more.kinds.thrown ? { game: thrownGame, ply: more.kinds.thrown.ply } : undefined}
                    agree={more.kinds.agreement}
                  />
                )}
                {top && (top.bucket !== 'middlegame' || !parts.length) && <StudyFocus bucket={top.bucket} share={top.share} />}
              </>
            ) : (
              <span className="muted small">Nothing yet: it fills in as the computer reviews your games.</span>
            )}
          </div>
          <div className="col points-par" style={{ gap: 6 }}>
            <b className="small">Points slipped a game, against your opponents</b>
            {more.par ? (
              <ParChart par={more.par} />
            ) : (
              <span className="muted small">
                Shows once {PAR_MIN_GAMES} of your games have a computer review ({more.analyzedCount} so far): the points your big slips cost you a game, against what your
                opponents' cost them in the same games.
              </span>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

/**
 * The middlegame's kinds of slip (lib/slipKinds): their label, color (validated with the dataviz skill's palette check
 * against the panel, in this order: "Ember", one warm family, terracotta, amber, rust, rose, olive, neighbors alternating
 * lighter and darker so they stay apart for colorblind eyes too, then grays) and, for the headline, what
 * the biggest one is and its fix.
 */
const KIND: Record<SlipKind, { label: string; color: string; phrase?: string; fix?: string }> = {
  allowed: { label: 'Allowed their tactic', color: '#bd5833', phrase: 'by allowing their tactics', fix: 'a blunder check before each move is the fix' },
  missed: { label: 'Missed your tactic', color: '#cd9219', phrase: 'by missing your own tactics', fix: 'Tactics is the fix' },
  miscalc: { label: 'Miscalculated', color: '#a45803', phrase: 'in forcing lines that failed', fix: 'Tactics, writing the line out first, is the fix' },
  thrown: { label: 'Thrown win', color: '#da6b71', phrase: 'in won positions let go', fix: 'playing them out is the fix' },
  positional: { label: 'Positional', color: '#9e840e', phrase: 'in positional slips', fix: 'Positional is the fix' },
  // (Grays, as context: striped, and dotted for not told at all.)
  unclear: { label: 'Unclear', color: 'repeating-linear-gradient(135deg, #5d5852 0 3px, #4a4642 3px 6px)' },
  untold: { label: 'No engine line', color: 'radial-gradient(circle, #6b6660 1.1px, #3a3632 1.4px) 0 0 / 4px 4px' },
};

/** Where most of the points went, in a line: in the middlegame, its biggest kind of slip and that one's fix. */
function whereLine(bucket: Bucket, share: number, kind?: { kind: SlipKind; share: string }): string {
  const most = `(${Math.round(share * 100)}%)`;
  if (bucket === 'middlegame') {
    const k = kind && KIND[kind.kind];
    return kind && k?.phrase ? `Most went in the middlegame ${most}, the biggest part ${k.phrase} (${kind.share}): ${k.fix}.` : `Most went in the middlegame ${most}.`;
  }
  return {
    endgame: `Most went in endgames ${most}: play the ones from your games out.`,
    clock: `Most went with under 10 seconds on your clock ${most}: time trouble.`,
    opening: `Most went in the opening ${most}: the gaps your games run into.`,
  }[bucket];
}

/**
 * The middlegame's kinds of slip, biggest first, each with what it means and its fix (a button where there's a place
 * to work on it), and, once you've tagged enough of them yourself, how often the kinds match your tags.
 */
function KindFixes({
  parts,
  share,
  due,
  puzzleWrite,
  rating,
  thrown,
  agree,
}: {
  parts: readonly KindPart[];
  share: (v: number) => string;
  due: number;
  puzzleWrite: boolean;
  rating?: number;
  thrown?: { game: StoredGame; ply: number };
  agree: { agree: number; tagged: number };
}) {
  const clear = clearWinPawns(rating);
  const fix = (p: KindPart): { text: string; title?: string; go?: { href: string; label: string } } => {
    switch (p.kind) {
      case 'allowed':
        return {
          text: `Your move let in a reply that won material or was their one strong move. Before each move, look at their checks, captures and threats${due ? '' : ' (Win back has none due now)'}.`,
          ...(due ? { go: { href: href('solve'), label: 'Win back' } } : {}),
        };
      case 'missed':
        return { text: 'The better move was a check, a capture or a threat that won material or stood out from the rest, and you played another.', go: { href: href('puzzles'), label: 'Tactics' } };
      case 'miscalc':
        return {
          text: `You went into a forcing line and it failed within it. Write the line out to the end before you check it${puzzleWrite ? ' (Tactics does, as you have it set)' : ': turn on Write the line first in Tactics'}.`,
          go: { href: href('puzzles'), label: 'Tactics' },
        };
      case 'thrown': {
        const at = thrown ? `${moveNumberPrefix(thrown.ply, true)}${thrown.game.sans[thrown.ply] ?? ''} vs ${opponent(thrown.game)}` : '';
        return {
          text: `You were clearly winning (${rating !== undefined ? `+${clear.toFixed(1)} or more at about ${Math.round(rating / 50) * 50}` : `+${clear.toFixed(1)} or more`}) and let at least half of it go.${at ? ` Play the newest one, from ${at}, out against Stockfish.` : ''}`,
          ...(thrown ? { go: { href: href('positional/play', { game: thrown.game.id, ply: String(thrown.ply) }), label: 'Play it out' } } : {}),
        };
      }
      case 'positional':
        return { text: 'Nothing lost along the engine’s lines, the better move was quiet and others were about as good: the evaluation sank.', go: { href: href('positional'), label: 'Positional' } };
      case 'untold':
        return { text: `${plural(p.count, 'slip')} from reviews made before the engine’s lines were kept: Re-analyze in a game’s computer review tells them.` };
      default:
        // Why they're unclear (lib/slipKinds), biggest first: what the rules could tell next.
        return p.why?.length
          ? { text: `Not labeled: ${p.why.map((w) => `${UNCLEAR_WHY[w.reason].label} ${share(w.value)}`).join(', ')}.`, title: p.why.map((w) => `${UNCLEAR_WHY[w.reason].label} (${plural(w.count, 'slip')}): ${UNCLEAR_WHY[w.reason].means}.`).join('\n') }
          : { text: 'Mixed signals, a pawn’s worth, or a cost that only shows later: not labeled.' };
    }
  };
  return (
    <div className="col wb-kinds">
      {[...parts]
        .sort((a, b) => b.value - a.value)
        .map((p) => {
          const f = fix(p);
          return (
            <div key={p.kind} className="row wb-focus">
              <span className="small muted" style={{ flex: 1, minWidth: 0 }} title={f.title}>
                <i className="wb-kind-dot" style={{ background: KIND[p.kind].color }} />
                <b className="wb-kind-name">
                  {KIND[p.kind].label} {share(p.value)}
                </b>
                {' · '}
                {f.text}
              </span>
              {f.go && (
                <a className="btn small" href={f.go.href}>
                  {f.go.label}
                </a>
              )}
            </div>
          );
        })}
      {agree.tagged >= AGREE_MIN && (
        <span
          className="small muted"
          title="Of the middlegame moments you tagged with a reason that says how it went (Missed their reply, Miscalculated, Stopped too soon in the review; Didn't see the move, Missed their defense, Miscalculated when solving one again), how many are told the same way here."
        >
          Matches your own tags on {agree.agree} of {agree.tagged} moments
        </span>
      )}
    </div>
  );
}

/** What to work on, from where most of the points went: one line and the place to do it. */
function StudyFocus({ bucket, share }: { bucket: Bucket; share: number }) {
  const most = `${Math.round(share * 100)}% of it`;
  const focus: Record<Bucket, { text: string; go: string; label: string }> = {
    middlegame: { text: `${most} goes in the middlegame: tactics and calculation. Your Tactics third, and Win back.`, go: href('puzzles'), label: 'Tactics' },
    endgame: { text: `${most} goes in endgames: the endgames from your games (in Win back), and the core positions.`, go: href('endgames'), label: 'Endgames' },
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
      <path d={path('par')} fill="none" stroke="var(--faint)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      <path d={path('you')} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ------------------------------------------------------------------ the games list's marks */

/** A row's marks at most; the rest are counted beside them. */
const MARKS = 4;

/**
 * What a game still has to give back, for the games list. Reviewed, each of its counted slips is a mark: ?? or ?
 * until it's won back, then a green ! (the points in its title). Before the review, what there is to win back, a
 * pill. Nothing for a game the computer hasn't reviewed, or with nothing to win back.
 */
export function useSlipMarks(): (g: StoredGame) => ReactNode {
  const moments = useLiveQuery(async () => momentsOf(await db.tacticCards.where('id').startsWith('g:').toArray(), await gameEndgameRows()), []);
  return (g: StoredGame) => {
    if (!analyzed(g)) return null;
    const p = cachedPoints(g);
    if (!p || p.toWinBack < 0.005) return null;
    if (!g.reviewedAt || !moments) return <PointsPill value={p.toWinBack} title={`${pointsText(p.toWinBack)} to win back in this game`} />;
    const slips = lineSlips(g, p, moments);
    const t = tally(p.toWinBack, p.slips.map((sl) => ({ ...sl, state: slipState(g, sl, moments).state })));
    const left = t.left + t.once;
    const won = slips.filter((s) => s.state === 'won').length;
    return (
      <span className="slip-marks" title={left < 0.005 ? `All won back: ${pointsText(p.toWinBack)}` : `${won} of ${slips.length} won back, ${pointsText(left)} left`}>
        {slips.slice(0, MARKS).map((s) => (
          <SlipMark key={s.ply} judgement={judge(s.value * 100)} won={s.state === 'won'} title={`${s.label}: ${s.state === 'won' ? 'won back' : s.state === 'once' ? 'solved once, coming back' : 'to win back'}`} />
        ))}
        {slips.length > MARKS && <span className="muted">+{slips.length - MARKS}</span>}
      </span>
    );
  };
}

function PointsPill({ value, title }: { value: number; title: string }) {
  return (
    <span className="wb-chip wb-pill" title={title}>
      {fmtPoints(value)}
    </span>
  );
}

/* ------------------------------------------------------------------ a game's line, in its review */

/** What came of one game's slips: its cards, and the endgame from it. */
const useGameMoments = (id: string | undefined) =>
  useLiveQuery(
    async () => id && momentsOf(await db.tacticCards.where('id').startsWith(`g:${id}:`).toArray(), await db.endgames.where('id').anyOf([`g:${id}`, `p:${id}`]).toArray()),
    [id],
  );

/** The moves of a game (their index) that are won back: its counted slips, and any other whose card or endgame is. */
export function useWonBack(game: StoredGame | undefined): ReadonlySet<number> {
  const moments = useGameMoments(game?.id);
  return useMemo(() => {
    const won = new Set<number>();
    if (!moments || !game?.reviewedAt) return won;
    for (const [id, c] of moments.cards) if (momentState(c) === 'won') won.add(Number(id.slice(id.lastIndexOf(':') + 1)));
    for (const e of moments.endgames.values()) if (endgameHasMove(e) && momentState(e) === 'won') won.add(e.game!.ply);
    const points = analyzed(game) ? cachedPoints(game) : undefined;
    for (const s of points ? lineSlips(game, points, moments) : []) if (s.state === 'won') won.add(s.ply);
    return won;
  }, [game, moments]);
}

/**
 * At the top of a game's review: what's left to win back in it and the one thing that's next for it (lib/solveAgain
 * reviewLine), with a way to do it. Once the game is reviewed, the mistakes of it that come back (lib/comeBack) are
 * cards: Done reviewing makes them, and one it couldn't yet joins them here.
 */
export function PointsLine({ game, onGo }: { game: StoredGame; onGo: (ply: number) => void }) {
  const tick = useNow(60_000);
  const moments = useGameMoments(game.id);
  const points = analyzed(game) ? cachedPoints(game) : undefined;
  const coming = useMemo(() => (points && moments ? toComeBack(game, points, new Set([...moments.cards.values()].map(cardPly))) : undefined), [game, points, moments]);
  useEffect(() => {
    if (game.reviewedAt && coming?.length) void putGameCards(game, coming.map((m) => gameCard(game, m, Date.now())));
  }, [game, coming]);
  if (!points || !moments || !coming) return null;
  // (A game picked for you has its cards before you review it.)
  const back = [...[...moments.cards.values()].filter(isOpen).map(cardPly), ...coming.map((m) => m.ply)].sort((a, b) => a - b);
  const line = reviewLine({ toWinBack: points.toWinBack, reviewed: !!game.reviewedAt, slips: lineSlips(game, points, moments), coming: back.map((ply) => ({ ply, label: slipLabel(game, ply) })), now: tick });
  const go = line.go;
  return (
    <div className={`points-line small ${line.lead.endsWith('won back') ? 'won' : ''}`}>
      <span>
        <b>{line.lead}</b>
        {line.text && <> · {line.text}</>}
      </span>
      {go?.kind === 'solve' && (
        <a className="btn small" href={href('mistakes', { start: '1', only: `${gameScope(game.id)}:${go.ply}` })}>
          Solve it
        </a>
      )}
      {go?.kind === 'endgame' && (
        <a className="btn small" href={endgameHref(go.drill)}>
          Play it out
        </a>
      )}
      {go?.kind === 'answer' && (
        <button className="small" onClick={() => onGo(go.ply)}>
          Go there
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Win back's session */

/**
 * #/solve: starts today's Win back when there's something to do (there's nothing: the Games tab), then sends you
 * on, in place, to its next step (the mistakes solver, then each endgame's drill), so Back from there never lands here
 * to be sent on again. At its end, what it won back.
 */
export function SolveAgainPage() {
  useActivityClock({ third: 'games', what: 'mistakes' });
  const settings = useSettings();
  const session = useWinbackSession();
  const block = useBlock();
  const data = useGamesData();
  const idle = !!data && !session && !data.mistakesDue && !data.endgamesDue.length;
  useEffect(() => {
    void prepareDueGameCards();
  }, []);
  // No session today: one starts once the data is in (nothing to do: back to the Games tab).
  useEffect(() => {
    if (!data || !settings.loaded || session) return;
    if (idle) return replaceHash(href('games'));
    const plan = planNow(data, settings.puzzleBlock);
    startSession({ mistakes: plan.mistakes, endgames: plan.endgames, wonAtStart: data.won, onceAtStart: data.once });
  }, [data, session, idle, settings.loaded, settings.puzzleBlock]);
  // A session block whose last puzzle was done without reaching its summary counts as done here.
  useEffect(() => recordSessionBlock(block), [block, session]);
  const played = (id: string) => (data?.endgames.find((e) => e.id === id)?.lastAt ?? 0) >= (session?.startedAt ?? Infinity);
  const step = session && data ? sessionStep(session, { due: data.mistakesDue, block, played }) : undefined;
  const size = session ? sessionBlockSize(session, gameBlockSize(settings.puzzleBlock)) : undefined;
  const to = step?.kind === 'solve' ? sessionMistakesHref(size) : step?.kind === 'endgame' ? endgameHref(step.id) : undefined;
  useEffect(() => {
    if (to) replaceHash(to);
  }, [to]);
  if (!data || !session || !step) return null;
  // On the way to the next step (should the address not change, the link does it).
  if (to)
    return (
      <div className="col wb" style={{ gap: 12 }}>
        <div className="panel col wb-today">
          <span className="wb-today-kicker">Win back</span>
          <a className="btn primary wb-today-go" href={to}>
            {step.kind === 'solve' ? 'Solve your mistakes' : 'Play the endgame out'}
          </a>
        </div>
      </div>
    );
  return <WinBackEnd session={session} data={data} />;
}

/**
 * Win back's end, in the frame and the part every session ends with (SessionEnd): what beat your usual, a mistake
 * that keeps getting past you, and what it won back under Details; at its foot Continue, and another block while
 * more are due.
 */
function WinBackEnd({ session, data }: { session: WinbackSession; data: GamesData }) {
  const phone = useMediaQuery(PHONE_QUERY);
  const settings = useSettings();
  const now = data.now;
  const won = Math.max(0, data.won - session.wonAtStart);
  // Solved once since the session started (see the Games tab's row): they count when solved again, on another day.
  const halfway = Math.max(0, data.once - session.onceAtStart + won);
  const { solved, tried } = sessionSolved(session);
  const mine = data.cards.filter((c) => c.source === 'game' && isOpen(c) && (c.lastAt ?? 0) >= session.startedAt && c.due > now);
  const soonest = (xs: number[]) => xs.sort((a, b) => a - b)[0];
  const missedBack = soonest(mine.filter((c) => c.streak === 0).map((c) => c.due));
  const endgames = session.endgames.map((id) => data.endgames.find((e) => e.id === id)).filter((e): e is EndgameProgress => !!e && (e.lastAt ?? 0) >= session.startedAt);
  const clean = endgames.filter((e) => e.lastClean).length;
  const endgameBack = soonest(endgames.filter((e) => !e.lastClean && e.due).map((e) => e.due!));
  const onceBack = soonest([...mine.filter((c) => c.streak > 0).map((c) => c.due), ...endgames.filter((e) => e.lastClean && e.due).map((e) => e.due!)]);
  const skipped = session.skipped?.length ?? 0;
  // The moves this session won back, by name, their ?? turned into !.
  const wonMoves = [
    ...data.cards.filter((c) => c.source === 'game' && c.game && c.streak === 2 && (c.lastAt ?? 0) >= session.startedAt).map((c) => ({ id: c.id, label: moveName(c), mark: <SlipMark judgement={cardJudgement(c)} won /> })),
    ...endgames.filter((e) => e.streak === 2 && endgameHasMove(e)).map((e) => ({ id: e.id, label: `${moveNumberPrefix(e.game!.ply, true)}${e.game!.played} vs ${e.game!.opponent}`, mark: <EndgameMark e={e} /> })),
  ];
  const [log, setLog] = useState<PuzzleAttempt[]>();
  const sitting: Sitting | undefined = log && { kind: 'games', at: session.startedAt, tries: log.filter((a) => a.startedAt >= session.startedAt && a.themes.includes('your game')) };
  const { ready, fact } = useFact(session.startedAt, async () => {
    const all = await db.puzzleLog.toArray();
    setLog(all);
    const tries = all.filter((a) => a.startedAt >= session.startedAt && a.themes.includes('your game'));
    const name = await gameMoveNames(tries.map((t) => t.puzzleId));
    return sessionFact(puzzleFacts({ kind: 'games', at: session.startedAt, tries }, all, (id) => (name(id) ? `the better move for ${name(id)}, missed` : undefined)), saidFacts());
  });
  const repeat = sitting && log ? repeatToFix(sitting, log) : undefined;
  const fix = useGameMoveFix(repeat);
  // What you missed, each once, as at the end of any block (its own page is skipped).
  const missedTries = [...new Map((sitting?.tries ?? []).filter((t) => !t.win).map((t) => [t.puzzleId, t as PuzzleAttempt])).values()];
  const missedIds = missedTries.map((t) => t.puzzleId).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const missedCards = useLiveQuery(async () => (missedIds ? { ids: missedIds, cards: await db.tacticCards.bulkGet(missedIds.split('|')) } : undefined), [missedIds]);
  const misses: BlockAttempt[] = (missedCards?.ids === missedIds ? missedCards.cards : []).flatMap((c, i) => {
    const t = missedTries[i];
    return c ? [{ puzzle: c.puzzle, card: c, startedAt: t.startedAt, win: false, soft: false, overTime: !!t.overTime, ms: t.ms, rated: false }] : [];
  });
  const anotherBlock = () => {
    updateSession({ more: true, moreSize: undefined });
    navigate('solve');
  };
  const count = [tried ? `${solved} of ${tried} solved` : '', endgames.length ? `${clean} of ${plural(endgames.length, 'endgame')} clean` : '', won > 0.005 ? `+${fmtPoints(won)} won back` : ''].filter(Boolean).join(' · ');
  return (
    <div className={`col ${phone ? 'frame-page' : ''}`} style={{ gap: 8 }}>
      <FrameBar part="games" back={{ href: href('games'), label: 'Games' }} title="Win back · done" />
      <SessionEnd
        ready={ready && fix !== undefined && (!missedIds || missedCards?.ids === missedIds)}
        fact={fact}
        fix={fix ?? undefined}
        count={count || 'Nothing was due'}
        main={
          <>
            <TodayContinue after="games" />
            {data.mistakesDue > 0 && (
              <button className="ghost" onClick={anotherBlock}>
                Another block
              </button>
            )}
          </>
        }
      >
        {(tried > 0 || endgames.length > 0 || skipped > 0 || won > 0.005 || wonMoves.length > 0 || halfway > 0.005) && (
        <ul className="se-list">
          {tried > 0 && (
            <li>
              <b>{`${solved} of ${tried}`}</b> mistakes solved{tried > solved ? `; ${tried - solved} back ${missedBack ? backOn(missedBack, now) : 'soon'}` : ''}
            </li>
          )}
          {endgames.length > 0 && (
            <li>
              <b>{`${clean} of ${endgames.length}`}</b> endgames played clean{endgames.length > clean ? `; ${endgames.length - clean} back ${endgameBack ? backOn(endgameBack, now) : 'soon'}` : ''}
            </li>
          )}
          {skipped > 0 && <li>{plural(skipped, 'endgame')} left for another day</li>}
          {(won > 0.005 || wonMoves.length > 0) && (
            <li>
              <b>{won > 0.005 ? `+${pointsText(won)}` : plural(wonMoves.length, 'move')}</b> won back: right twice in a row, on different days
              {wonMoves.length > 0 && (
                <span className="won-moves">
                  {wonMoves.map((m) => (
                    <span key={m.id}>
                      {m.mark} {m.label}
                    </span>
                  ))}
                </span>
              )}
            </li>
          )}
          {halfway > 0.005 && (
            <li>
              <b>+{pointsText(halfway)}</b> halfway: right once{onceBack ? `, back ${backOn(onceBack, now)}` : ''}
            </li>
          )}
        </ul>
        )}
        {(misses.length > 0 || endgames.length > 0) && (
          <div className="miss-cards">
            {misses.map((a) => (
              <MissCard key={a.puzzle.puzzle.id} a={a} budgetMs={settings.puzzleBudgetMin * 60_000} />
            ))}
            {endgames.map((e) => (
              <EndgameCard key={e.id} e={e} now={now} />
            ))}
          </div>
        )}
      </SessionEnd>
    </div>
  );
}

/* ------------------------------------------------------------------ old addresses */

/** #/winback, #/winback/<game>, #/winback/session: Win back's old pages, sent on to where their work is now. */
export function WinBackPage({ route }: PageProps) {
  const to = oldWinBackPath(route.path);
  useEffect(() => replaceHash(href(to)), [to]);
  return null;
}
