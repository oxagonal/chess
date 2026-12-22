/**
 * Win back your points (beta, Settings → Data; #/winback): one place for your own games. The points
 * that slipped in them (lib/winback: points dropped, expected points dropped, and the big slips to win
 * back), the games to review next, the moments to solve again (your game mistakes' cards and the
 * endgames from your games), and what you've won back: a slip's points count once its card is solved
 * cold twice in a row. #/winback/<gameId> is one game: what's next for it (review it, then solve its
 * slips as they come due), its slips and what came of them. The review itself is the game review's
 * (with its one try at a better move at each mistake).
 */
import { useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { useActivityClock, useNow } from '../hooks';
import { href } from '../router';
import { moveNumberPrefix } from '../lib/chess';
import { WinChanceGraph, type GraphMark } from '../components/WinChanceGraph';
import { analyzed, pickReason, reviewQueue } from '../lib/gamePicks';
import { rangeCutoff } from '../lib/gameRange';
import { formatEvalShort, judge, JUDGEMENT_GLYPH, ONLY_MOVE_GAP, onlyMoveGap, winFor } from '../lib/review';
import { cardReady, gameCard, isDueCard, mistakeAt, worthACard, type TacticCard } from '../lib/tacticCards';
import type { EndgameProgress } from '../lib/endgame';
import type { StoredGame } from '../lib/types';
import type { MomentThought } from '../lib/threeWhys';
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
import { reviewHref } from '../components/NextGameToReview';
import { gameScope } from '../services/exercises';
import { prepareDueGameCards } from '../services/tactics';

const DAY = 86_400_000;
/** Games looked at: the last few weeks (the tally is this month's; where the points went, the last 200 analyzed). */
const LOOK_DAYS = 45;
const RECENT = 200;

const BUCKET: Record<Bucket, { label: string; color: string }> = {
  middlegame: { label: 'Middlegame', color: 'var(--warn)' },
  endgame: { label: 'Endgames', color: '#a98be8' },
  clock: { label: 'Under 10 s', color: 'var(--accent2)' },
  opening: { label: 'Opening', color: '#8a8580' },
};

/** The way in, on the Games tab (only with the beta on): what's waiting there. */
export function WinBackCard() {
  const s = useSettings();
  const now = useNow(60_000);
  const waiting = useLiveQuery(async () => {
    if (!s.winBackBeta) return undefined;
    const due = (await db.tacticCards.where('due').belowOrEqual(Date.now()).toArray()).filter((c) => c.source === 'game' && isDueCard(c, Date.now())).length;
    const games = await db.games.where('playedAt').aboveOrEqual(Date.now() - LOOK_DAYS * DAY).toArray();
    return { due, toReview: reviewQueue(games, s.trainingSpeeds, rangeCutoff(s.gameRange), Date.now()).length };
  }, [s.winBackBeta, s.trainingSpeeds, s.gameRange, now]);
  if (!s.winBackBeta) return null;
  const parts = waiting ? [waiting.due ? `${waiting.due} moment${waiting.due === 1 ? '' : 's'} to solve` : '', waiting.toReview ? `${waiting.toReview} game${waiting.toReview === 1 ? '' : 's'} to review` : ''].filter(Boolean) : [];
  return (
    <a className="panel row wb-entry" href={href('winback')}>
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>
          Win back your points <span className="wb-beta">beta</span>
        </b>
        <span className="muted small">{parts.length ? `${parts.join(' · ')}.` : 'Review your games, then solve their mistakes as they come back.'}</span>
      </div>
      <span className={`btn ${parts.length ? 'primary' : ''}`}>Open</span>
    </a>
  );
}

export function WinBackPage({ route }: PageProps) {
  const s = useSettings();
  const id = route.path[1];
  // The moments due made ready ahead (this game's first), so Solve goes straight from one to the next.
  useEffect(() => {
    if (s.winBackBeta) void prepareDueGameCards(id);
  }, [s.winBackBeta, id]);
  if (!s.loaded) return null;
  if (!s.winBackBeta)
    return (
      <div className="panel">
        Win back your points is a beta: turn it on in <a href={href('settings')}>Settings → Data</a>.
      </div>
    );
  return id ? <WinBackGame id={id} /> : <WinBackHome />;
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

/** When a card comes back, in words: "tomorrow", "on Friday", "on 28 Dec". */
function backOn(t: number, now: number): string {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((day(t) - day(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return `on ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

const resultWord = (g: StoredGame) => (scoreOf(g) === 1 ? 'Won' : scoreOf(g) === 0.5 ? 'Drew' : scoreOf(g) === 0 ? 'Lost' : 'Unfinished');

/* ------------------------------------------------------------------ the page */

function WinBackHome() {
  useActivityClock({ third: 'games', what: 'review' });
  const s = useSettings();
  const now = useNow(60_000);
  const data = useLiveQuery(async () => {
    const games = await db.games.where('playedAt').aboveOrEqual(Date.now() - LOOK_DAYS * DAY).toArray();
    const cards = await db.tacticCards.where('id').startsWith('g:').toArray();
    const endgames = await db.endgames.filter((e) => e.source === 'game').toArray();
    return { games, cards, endgames };
  }, []);
  const view = useMemo(() => {
    if (!data) return undefined;
    const cards = new Map(data.cards.map((c) => [c.id, c]));
    const endgames = new Map(data.endgames.filter((e) => e.game).map((e) => [e.game!.id, e]));
    const done = data.games.filter(analyzed).sort((a, b) => b.playedAt - a.playedAt);
    const points = new Map<string, GamePoints>();
    const pointsOf = (g: StoredGame) => {
      if (!points.has(g.id)) {
        const p = gamePoints(g);
        if (p) points.set(g.id, p);
      }
      return points.get(g.id);
    };
    const recent = done.slice(0, RECENT).map(pointsOf).filter((p): p is GamePoints => !!p);
    // This month's reviewed games: their points, won back or not.
    const month = new Date(now);
    month.setDate(1);
    month.setHours(0, 0, 0, 0);
    let won = 0;
    let once = 0;
    let total = 0;
    const reviewed = done.filter((g) => (g.reviewedAt ?? 0) >= month.getTime());
    // Reviewed and not all won back yet (the last few weeks): where the points still are.
    const winning: { game: StoredGame; left: number; solved: number; slips: number }[] = [];
    for (const g of done.filter((x) => x.reviewedAt)) {
      const p = pointsOf(g);
      if (!p) continue;
      const states = p.slips.map((sl) => ({ ...sl, state: stateOf(g, sl, cards, endgames).state }));
      const t = tally(p.toWinBack, states);
      if ((g.reviewedAt ?? 0) >= month.getTime()) {
        won += t.won;
        once += t.once;
        total += p.toWinBack;
      }
      const counted = states.filter((x) => x.counts);
      if (t.left + t.once > 0.005) winning.push({ game: g, left: t.left + t.once, solved: counted.filter((x) => x.state === 'won').length, slips: counted.length });
    }
    const gameCards = data.cards.filter((c) => c.source === 'game');
    const queue = reviewQueue(data.games, s.trainingSpeeds, rangeCutoff(s.gameRange), now).slice(0, 3);
    const upcoming = gameCards.filter((c) => !c.retired && !isDueCard(c, now)).map((c) => c.due).sort((a, b) => a - b)[0];
    return {
      won,
      once,
      total,
      reviewedCount: reviewed.length,
      dueCards: gameCards.filter((c) => isDueCard(c, now)).length,
      dueEndgames: data.endgames.filter((e) => e.game && e.due !== undefined && e.due <= now).length,
      upcoming,
      queue: queue.map((g) => ({ game: g, why: pickReason(g)?.why, points: pointsOf(g) })),
      winning: winning.sort((a, b) => b.left - a.left).slice(0, 5),
      where: whereWent(recent),
      par: parLine([...recent].reverse()),
      analyzedCount: recent.length,
      monthName: month.toLocaleDateString(undefined, { month: 'long' }),
    };
  }, [data, now, s.trainingSpeeds, s.gameRange]);

  if (!view) return null;
  const pct = (x: number) => (view.total ? `${(x / view.total) * 100}%` : '0%');
  const due = view.dueCards + view.dueEndgames;
  const slipsTotal = view.where.reduce((t, b) => t + b.value, 0);
  const top = view.where.find((b) => b.value > 0);
  const gameLine = (game: StoredGame) => `${resultWord(game)} · ${game.timeClass} · you had ${game.userColor === 'white' ? 'White' : 'Black'} · vs ${game.userColor === 'white' ? game.black : game.white} · ${new Date(game.playedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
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
        solved it cold twice in a row.
      </p>

      {/* What to do now first: the moments due, then the games to review. */}
      <div className="panel col" style={{ gap: 0 }}>
        <h3 style={{ margin: '0 0 4px' }}>Next</h3>
        {due > 0 ? (
          <div className="wb-q">
            <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <span>
                <b>{due}</b> moment{due === 1 ? '' : 's'} due to solve
              </span>
              <span className="small muted">
                {view.dueCards} from your game mistakes{view.dueEndgames ? ` · ${view.dueEndgames} endgame${view.dueEndgames === 1 ? '' : 's'} from your games` : ''}. The ones you missed in a review come
                first.
              </span>
            </div>
            <div className="col" style={{ gap: 6 }}>
              {view.dueCards > 0 && (
                <a className="btn primary small" href={href('mistakes', { start: '1' })}>
                  Solve
                </a>
              )}
              {view.dueEndgames > 0 && (
                <a className="btn small" href={href('endgames', { drill: 'next' })}>
                  Endgames
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="wb-q small muted">
            Nothing due to solve today{view.upcoming ? `: the next comes back ${new Date(view.upcoming).toLocaleDateString(undefined, { weekday: 'long' })}` : ''}.
          </div>
        )}
        {view.queue.map(({ game, why, points }) => (
          <div key={game.id} className="wb-q">
            <a className="col wb-q-text" style={{ gap: 2, flex: 1, minWidth: 0 }} href={href(`winback/${encodeURIComponent(game.id)}`)} title="What slipped in it">
              <span className="small muted">{gameLine(game)}</span>
              <span>{why ?? 'Worth a look'}</span>
              {points && points.toWinBack > 0 && (
                <span>
                  <span className="wb-chip">
                    {fmtPoints(points.toWinBack)} to win back · {points.slips.filter((x) => x.counts).length} slip{points.slips.filter((x) => x.counts).length === 1 ? '' : 's'}
                  </span>
                </span>
              )}
            </a>
            <a className={`btn small ${due ? '' : 'primary'}`} href={reviewHref(game.id)} title="Open its review: a better move at each mistake, then the questions">
              Review
            </a>
          </div>
        ))}
        {!view.queue.length && <div className="muted small wb-q">No picked games waiting to be reviewed.</div>}
      </div>

      {/* Where the points still are: games reviewed, mistakes not all won back. */}
      {view.winning.length > 0 && (
        <div className="panel col" style={{ gap: 0 }}>
          <h3 style={{ margin: '0 0 4px' }}>Winning back</h3>
          {view.winning.map(({ game, left, solved, slips }) => (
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
          <span className="wb-big">{view.won.toFixed(1)}</span>
          <span className="muted">
            of {view.total.toFixed(1)} points won back in {view.monthName}
          </span>
        </div>
        <div className="wb-bar" title={`${view.won.toFixed(1)} won back, ${view.once.toFixed(1)} solved once and coming back`}>
          <span style={{ width: pct(view.won), background: 'var(--accent)' }} />
          <span style={{ width: pct(view.once), background: '#3f5e33' }} />
        </div>
        <span className="small faint">
          From the {view.reviewedCount} game{view.reviewedCount === 1 ? '' : 's'} you've reviewed this month: what their big slips cost, and how much of it you've won back
          {view.once > 0 ? ` (the darker green, ${view.once.toFixed(1)}: solved once, coming back).` : '.'}
        </span>
      </div>

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Where your points went</h3>
          <span className="small faint">last {view.analyzedCount} analyzed games</span>
        </div>
        {slipsTotal > 0 ? (
          <>
            <div className="wb-bar" style={{ height: 12 }}>
              {view.where.map((b) => (
                <span key={b.bucket} style={{ width: `${b.share * 100}%`, background: BUCKET[b.bucket].color }} />
              ))}
            </div>
            <div className="wb-legend">
              {view.where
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
        {view.par ? (
          <ParChart par={view.par} />
        ) : (
          <span className="muted small">
            Shows once {PAR_MIN_GAMES} of your games have a computer review ({view.analyzedCount} so far): the points your big slips cost you a game, against what your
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
