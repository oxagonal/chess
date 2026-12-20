/**
 * Win back your points (beta, Settings → Data; #/winback): one place for your own games. The points
 * that slipped in them (lib/winback: points dropped, expected points dropped, and the big slips to win
 * back), the games to review next, the moments to solve again (your game mistakes' cards and the
 * endgames from your games), and what you've won back: a slip's points count once its card is solved
 * cold twice in a row. #/winback/<gameId> is one game: its slips, Find it first, the four questions at
 * the turning point, the takeaway.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { PHONE_QUERY, useActivityClock, useMediaQuery, useNow } from '../hooks';
import { href, navigate } from '../router';
import { moveNumberPrefix } from '../lib/chess';
import { analyzed, pickReason, reviewQueue } from '../lib/gamePicks';
import { rangeCutoff } from '../lib/gameRange';
import { formatEvalShort, judge, JUDGEMENT_GLYPH, ONLY_MOVE_GAP, onlyMoveGap, winChanceOf, winFor } from '../lib/review';
import { cardReady, gameCard, isDueCard, mistakeAt, worthACard, type TacticCard } from '../lib/tacticCards';
import type { EndgameProgress } from '../lib/endgame';
import type { StoredGame } from '../lib/types';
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
import { holdsUp } from '../services/tactics';
import { PuzzleSolver } from '../components/PuzzleSolver';
import { saveThought, ThreeWhys } from '../components/ThreeWhys';
import { TakeawaysPanel } from '../components/TakeawaysPanel';
import { reviewHref } from '../components/NextGameToReview';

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

/** The way in, on the Games tab (only with the beta on). */
export function WinBackCard() {
  const s = useSettings();
  if (!s.winBackBeta) return null;
  return (
    <a className="panel row wb-entry" href={href('winback')}>
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>
          Win back your points <span className="wb-beta">beta</span>
        </b>
        <span className="muted small">The points that slipped in your games, the moments to solve again, and what you've won back.</span>
      </div>
      <span className="btn">Open</span>
    </a>
  );
}

export function WinBackPage({ route }: PageProps) {
  const s = useSettings();
  const id = route.path[1];
  const find = route.query.get('find');
  if (!s.loaded) return null;
  if (!s.winBackBeta)
    return (
      <div className="panel">
        Win back your points is a beta: turn it on in <a href={href('settings')}>Settings → Data</a>.
      </div>
    );
  if (id && find) return <FindItFirst id={id} ply={Number(find)} />;
  return id ? <WinBackGame id={id} /> : <WinBackHome />;
}

/** A slip's card: the game mistake's at that move, else (in the endgame) the game's endgame drill. */
function stateOf(game: StoredGame, slip: Slip, cards: Map<string, TacticCard>, endgames: Map<string, EndgameProgress>): { state: MomentState; due?: number; drill?: string } {
  const c = cards.get(`g:${game.id}:${slip.ply}`);
  if (c) return { state: momentState(c), due: c.retired ? undefined : c.due };
  const e = slip.phase === 'endgame' ? endgames.get(game.id) : undefined;
  if (e) return { state: momentState(e), due: e.due, drill: e.id };
  return { state: 'none' };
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
    for (const g of reviewed) {
      const p = pointsOf(g);
      if (!p) continue;
      const t = tally(p.toWinBack, p.slips.map((sl) => ({ ...sl, state: stateOf(g, sl, cards, endgames).state })));
      won += t.won;
      once += t.once;
      total += p.toWinBack;
    }
    const weekAgo = now - 7 * DAY;
    const gameCards = data.cards.filter((c) => c.source === 'game');
    const queue = reviewQueue(data.games, s.trainingSpeeds, rangeCutoff(s.gameRange), now).slice(0, 3);
    return {
      won,
      once,
      total,
      reviewedCount: reviewed.length,
      reviewedWeek: done.filter((g) => (g.reviewedAt ?? 0) >= weekAgo).length,
      solvedWeek: gameCards.filter((c) => (c.lastAt ?? 0) >= weekAgo && c.streak > 0).length,
      dueCards: gameCards.filter((c) => isDueCard(c, now)).length,
      dueEndgames: data.endgames.filter((e) => e.game && e.due !== undefined && e.due <= now).length,
      queue: queue.map((g) => ({ game: g, why: pickReason(g)?.why, points: pointsOf(g) })),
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
  const nextBig = view.where.find((b) => b.value > 0 && b.bucket !== 'middlegame');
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

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row small muted" style={{ justifyContent: 'space-between' }}>
          <span>{view.monthName}</span>
          <span>
            from {view.reviewedCount} reviewed game{view.reviewedCount === 1 ? '' : 's'}
          </span>
        </div>
        <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
          <span className="wb-big">{view.won.toFixed(1)}</span>
          <span className="muted">of {view.total.toFixed(1)} points won back</span>
        </div>
        <div className="wb-bar">
          <span style={{ width: pct(view.won), background: 'var(--accent)' }} />
          <span style={{ width: pct(view.once), background: '#3f5e33' }} />
        </div>
        <div className="wb-legend">
          <span>
            <i style={{ background: 'var(--accent)' }} />
            won back
          </span>
          <span>
            <i style={{ background: '#3f5e33' }} />
            solved once, coming back
          </span>
          <span>
            <i style={{ background: 'var(--panel3, #33302c)' }} />
            to win back
          </span>
        </div>
        <div className="wb-stats">
          <div>
            <b>{view.reviewedWeek}</b>
            <span>games reviewed this week</span>
          </div>
          <div>
            <b>{view.solvedWeek}</b>
            <span>moments solved this week</span>
          </div>
          <div>
            <b>{due}</b>
            <span>moments due today</span>
          </div>
        </div>
        <span className="small faint">A slip's points count as won back once you've solved it cold twice in a row.</span>
      </div>

      <div className="panel col" style={{ gap: 0 }}>
        <h3 style={{ margin: '0 0 4px' }}>Next</h3>
        {view.queue.map(({ game, why, points }) => (
          <div key={game.id} className="wb-q">
            <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <span className="small muted">
                {resultWord(game)} · {game.timeClass} · you had {game.userColor === 'white' ? 'White' : 'Black'} · {new Date(game.playedAt).toLocaleDateString()}
              </span>
              <span>{why ?? 'Worth a look'}</span>
              {points && points.toWinBack > 0 && (
                <span>
                  <span className="wb-chip">
                    {fmtPoints(points.toWinBack)} to win back · {points.slips.filter((x) => x.counts).length} slip{points.slips.filter((x) => x.counts).length === 1 ? '' : 's'}
                  </span>
                </span>
              )}
            </div>
            <a className="btn primary small" href={href(`winback/${encodeURIComponent(game.id)}`)}>
              Review
            </a>
          </div>
        ))}
        {!view.queue.length && <div className="muted small wb-q">No picked games waiting to be reviewed.</div>}
        <div className="wb-q">
          <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
            <span>
              {due} moment{due === 1 ? '' : 's'} due
            </span>
            <span className="small muted">
              {view.dueCards} from your game mistakes · {view.dueEndgames} endgame{view.dueEndgames === 1 ? '' : 's'} from your games
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {view.dueCards > 0 && (
              <a className="btn small" href={href('mistakes', { start: '1' })}>
                Solve them
              </a>
            )}
            {view.dueEndgames > 0 && (
              <a className="btn small" href={href('endgames')}>
                Endgames
              </a>
            )}
          </div>
        </div>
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
                    {BUCKET[b.bucket].label} {Math.round(b.share * 100)}%
                  </span>
                ))}
            </div>
            <span className="small muted">
              {top?.bucket === 'middlegame'
                ? `Most of it goes in the middlegame: tactics and calculation, your Tactics third.${nextBig ? ` Next biggest: ${BUCKET[nextBig.bucket].label.toLowerCase()}.` : ''}`
                : top
                  ? `Most of it goes in: ${BUCKET[top.bucket].label.toLowerCase()}.`
                  : ''}
            </span>
          </>
        ) : (
          <span className="muted small">Nothing yet: it fills in as the computer reviews your games.</span>
        )}
      </div>

      <div className="panel col" style={{ gap: 6 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Big slips a game</h3>
          <span className="small faint">{view.par ? `last ${view.par.games} games` : ''}</span>
        </div>
        {view.par ? (
          <>
            <Spark line={view.par.line} />
            <div className="row small" style={{ justifyContent: 'space-between' }}>
              <span>
                <b>You {view.par.you.toFixed(2)}</b> <span className="muted">a game</span>
              </span>
              <span className="muted">Your opponents (par) {view.par.par.toFixed(2)}</span>
            </div>
            <span className="small faint">Same games, same rule for both sides. At par or better is the aim, not zero.</span>
          </>
        ) : (
          <span className="muted small">
            Shows once {PAR_MIN_GAMES} of your games have a computer review ({view.analyzedCount} so far): your big slips a game against your opponents'.
          </span>
        )}
      </div>
    </div>
  );
}

function Spark({ line }: { line: { you: number; par: number }[] }) {
  const W = 300;
  const H = 56;
  const all = line.flatMap((p) => [p.you, p.par]);
  const lo = Math.min(...all) - 0.02;
  const hi = Math.max(...all) + 0.02;
  const x = (i: number) => 4 + (line.length > 1 ? (i / (line.length - 1)) * (W - 8) : 0);
  const y = (v: number) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
  const path = (k: 'you' | 'par') => line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="wb-spark" preserveAspectRatio="none">
      <path d={path('par')} fill="none" stroke="var(--faint, #6f6a64)" strokeWidth="1.5" strokeDasharray="4 3" />
      <path d={path('you')} fill="none" stroke="var(--accent)" strokeWidth="2" />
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
      <a className="small" href={reviewHref(game.id)}>
        Full review
      </a>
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
  const steps: { label: string; state: 'done' | 'now' | '' }[] = [
    { label: 'Played', state: 'done' },
    { label: 'Picked', state: pickReason(game) || game.reviewedAt ? 'done' : '' },
    { label: 'Reviewed', state: game.reviewedAt ? 'done' : 'now' },
    { label: counted.length ? `Solving ${wonCount} of ${counted.length}` : 'Solving', state: !game.reviewedAt ? '' : counted.length && wonCount === counted.length ? 'done' : 'now' },
    { label: 'Won back', state: game.reviewedAt && counted.length && wonCount === counted.length ? 'done' : '' },
  ];
  const doneWell = bestFind(game, replay, points);
  return (
    <div className="col wb" style={{ gap: 10 }}>
      {back}
      <h2 style={{ margin: 0 }}>{title}</h2>
      <div className="wb-steps">
        {steps.map((st) => (
          <div key={st.label} className={st.state}>
            {st.label}
          </div>
        ))}
      </div>
      <div className="panel" style={{ padding: 10 }}>
        <WinGraph replay={replay} points={points} good={doneWell?.ply} />
      </div>
      <div className="wb-nums">
        <div>
          <b>{fmtPoints(points.raw)}</b>
          <span>
            point{points.raw === 1 ? '' : 's'} dropped{points.raw > 0 ? `: ${points.inReach === 1 ? 'a win' : 'a draw'} in reach, ${resultWord(game).toLowerCase()}` : ''}
          </span>
        </div>
        <div>
          <b>{points.expected.toFixed(2)}</b>
          <span>expected points dropped (every move)</span>
        </div>
        <div>
          <b style={{ color: 'var(--warn)' }}>{points.toWinBack.toFixed(2)}</b>
          <span>
            to win back: {counted.length} big slip{counted.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>
      <div className="small muted">Your opponent dropped {points.oppExpected.toFixed(2)} expected points in this game. Blitz is messy for both sides.</div>
      {doneWell && (
        <div className="panel wb-good">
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
      <TakeawaysPanel game={game} sans={game.sans} />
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

function SlipCard({ game, replay, slip, turning, st }: { game: StoredGame; replay: Replay; slip: Slip; turning: boolean; st: { state: MomentState; due?: number; drill?: string } }) {
  const t = game.thinking?.[String(slip.ply)];
  const san = game.sans[slip.ply];
  const j = judge(slip.value * 100);
  const best = replay.review?.best[slip.ply] ?? undefined;
  const result = winFor(slip.before, game.userColor) >= 70 ? 'win' : 'draw';
  const status =
    st.state === 'won'
      ? 'Won back'
      : st.state === 'once'
        ? `Solved cold 1 of 2${st.due ? ` · back ${new Date(st.due).toLocaleDateString()}` : ''}`
        : st.state === 'open'
          ? `A card${st.due ? ` · due ${new Date(st.due).toLocaleDateString()}` : ''}`
          : slip.counts
            ? game.reviewedAt
              ? 'No card for this one (no clear move to find)'
              : 'Becomes a card when you finish reviewing'
            : '';
  return (
    <div className="panel col wb-slip" style={{ gap: 4 }}>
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
        {!slip.counts && slip.phase === 'opening' ? ' · in the opening: not counted' : ''}
      </span>
      {slip.phase === 'endgame' && slip.counts && <ResultQuestion gameId={game.id} ply={slip.ply} answer={result} />}
      {best && slip.counts && (
        <div className="small">
          {t?.found === undefined ? (
            <a className="btn small" href={href(`winback/${encodeURIComponent(game.id)}`, { find: String(slip.ply) })}>
              Find it first
            </a>
          ) : (
            <>
              <span style={{ color: t.found ? 'var(--accent)' : 'var(--bad)' }}>{t.found ? '✓' : '✗'}</span> Find it first: {t.found ? 'found' : 'shown'}
            </>
          )}
        </div>
      )}
      {turning && <FourQuestions game={game} replay={replay} slip={slip} best={best} />}
      {!turning && t?.next && <div className="wb-note">Next time I will: {t.next}</div>}
      <div className="row small" style={{ justifyContent: 'space-between' }}>
        <span className="muted">{status}</span>
        {st.drill && (
          <a className="btn small" href={href('endgames', { drill: st.drill })}>
            Play it out (optional)
          </a>
        )}
      </div>
    </div>
  );
}

/** An endgame slip asks first: what's the result with best play? (Kept for the session only.) */
function ResultQuestion({ gameId, ply, answer }: { gameId: string; ply: number; answer: 'win' | 'draw' }) {
  const key = `wb-result:${gameId}:${ply}`;
  const [said, setSaid] = useState(() => sessionGet(key));
  const pick = (v: string) => {
    sessionSet(key, v);
    setSaid(v);
  };
  if (said)
    return (
      <div className="small">
        <span style={{ color: said === answer ? 'var(--accent)' : 'var(--bad)' }}>{said === answer ? '✓' : '✗'}</span> What's the result? {answer === 'win' ? 'A win' : 'A draw'}
      </div>
    );
  return (
    <div className="row small" style={{ gap: 6 }}>
      <span>What's the result with best play?</span>
      <button className="small" onClick={() => pick('win')}>
        A win
      </button>
      <button className="small" onClick={() => pick('draw')}>
        A draw
      </button>
    </div>
  );
}
function sessionGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function sessionSet(k: string, v: string) {
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* not kept */
  }
}

/** The four questions, at the turning point only (the 3×3's questions, ThreeWhys). */
function FourQuestions({ game, replay, slip, best }: { game: StoredGame; replay: Replay; slip: Slip; best?: string }) {
  const phone = useMediaQuery(PHONE_QUERY);
  const pos = replay.positions[slip.ply];
  if (!pos) return null;
  const m = { ply: slip.ply, judgement: judge(slip.value * 100), best, loss: slip.value * 100 };
  const c = game.clocks;
  const took = c && slip.ply >= 2 && c[slip.ply - 2] !== undefined && c[slip.ply] !== undefined ? Math.max(0, c[slip.ply - 2] - c[slip.ply]) : undefined;
  return (
    <details className="wb-four" open={!game.thinking?.[String(slip.ply)]?.next}>
      <summary className="small">The four questions</summary>
      <ThreeWhys
        game={game}
        m={m}
        best={best}
        pos={pos as Chess}
        played={game.sans[slip.ply]}
        took={took}
        bestEval={slip.before}
        playedEval={slip.after}
        onNext={() => undefined}
        stepped={phone}
        positions={replay.positions}
        orientation={game.userColor}
      />
    </details>
  );
}

/** Find it first: the position before your slip, the better move to find (the game mistake cards' solver). */
function FindItFirst({ id, ply }: { id: string; ply: number }) {
  useActivityClock({ third: 'games', what: 'review', refId: id });
  const phone = useMediaQuery(PHONE_QUERY);
  const data = useGameData(id);
  const game = data?.game;
  const card = useMemo(() => {
    if (!game) return undefined;
    const m = mistakeAt(game, ply, 'best');
    return m.best ? gameCard(game, m, Date.now()) : undefined;
    // Built once for the game: a save of what you found mustn't start the puzzle over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.id, ply]);
  if (!data) return null;
  const backTo = href(`winback/${encodeURIComponent(id)}`);
  if (!game || !card) return <div className="panel">Nothing to find here. <a href={backTo}>Back</a></div>;
  const before = card.game?.best;
  return (
    <div className={`col puzzles ${phone ? 'phone' : ''}`} style={phone ? undefined : { gap: 14 }}>
      <div className="row">
        <a className="small ghost" href={backTo}>
          ‹ Back to the game
        </a>
      </div>
      <div className="pz-live">
        <PuzzleSolver
          puzzle={card.puzzle}
          mode="play"
          report={false}
          review
          hideRating
          nextLabel="Back to the game →"
          judgeAlt={(key, uci) => holdsUp(key, uci, before, game.userColor)}
          gameNote={<span className="muted small">You played {moveNumberPrefix(ply, true)}{game.sans[ply]} here. Find better.</span>}
          onResult={(win) => void saveThought(game.id, ply, { found: win })}
          onNext={() => navigate(`winback/${encodeURIComponent(id)}`)}
        />
      </div>
    </div>
  );
}

/** The game's win chance (White's side up), the slips in amber and your best find in green. */
function WinGraph({ replay, points, good }: { replay: Replay; points: GamePoints; good?: number }) {
  const evals = replay.review?.evals ?? [];
  const W = 340;
  const H = 96;
  const n = Math.max(1, evals.length - 1);
  const x = (i: number) => 3 + (i / n) * (W - 6);
  const y = (w: number) => H - 3 - (w / 100) * (H - 6);
  let d = '';
  evals.forEach((s, i) => {
    if (!s) return;
    d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(winChanceOf(s)).toFixed(1)}`;
  });
  const dot = (ply: number, color: string) => {
    const s = evals[ply + 1];
    return s ? <circle key={`${ply}-${color}`} cx={x(ply + 1)} cy={y(winChanceOf(s))} r={4.5} fill={color} stroke="#121110" strokeWidth={1.5} /> : null;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="wb-graph" preserveAspectRatio="none" aria-label="Win chance through the game, White's side up">
      <rect x={x(points.from)} y={0} width={Math.max(0, W - x(points.from))} height={H} fill="#ffffff" opacity={0.025} />
      <line x1={3} x2={W - 3} y1={y(50)} y2={y(50)} stroke="#4a4642" strokeDasharray="3 3" />
      <path d={d} fill="none" stroke="#cfc9c1" strokeWidth={1.8} />
      {points.slips.map((sl) => dot(sl.ply, sl.counts ? 'var(--warn)' : '#8a8580'))}
      {good !== undefined && dot(good, 'var(--accent)')}
      <text x={6} y={12} fill="#6f6a64" fontSize={10}>
        White better
      </text>
    </svg>
  );
}
