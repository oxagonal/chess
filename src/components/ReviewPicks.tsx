/**
 * Your games, planned (the Plan tab): play a session by your stop rule, then review the 2–3 games
 * from it worth reviewing (lib/gamePicks), not all of them. The latest sessions with their picks,
 * each with why it's worth it; the computer's background review fills them in as it goes.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings, useHideRatings } from '../db/settings';
import { useNow } from '../hooks';
import { PICK_DAYS, PICKS_PER_SESSION, recentPicks, type SessionPicks } from '../lib/gamePicks';
import { normalRule, ruleText } from '../lib/stopRule';
import type { StoredGame } from '../lib/types';
import { RECENT_MS, useBackgroundReview } from '../services/backgroundReview';
import { openGameToReview } from './NextGameToReview';

/** Sessions shown, newest first. */
const SHOWN = 3;
const SPEED: Record<string, string> = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical' };

function whenLabel(t: number, now: number): string {
  const d = new Date(t);
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (t >= day.getTime()) return `Today ${time}`;
  if (t >= day.getTime() - 86_400_000) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

const opponent = (g: StoredGame, hideRatings: boolean) => {
  const name = g.userColor === 'white' ? g.black : g.white;
  const elo = hideRatings ? undefined : g.userColor === 'white' ? g.blackElo : g.whiteElo;
  return `${name}${elo ? ` (${elo})` : ''}`;
};

function Session({ s, now, auto }: { s: SessionPicks; now: number; auto: boolean }) {
  const hideRatings = useHideRatings();
  const w = s.games.filter((g) => g.userScore === 1).length;
  const l = s.games.filter((g) => g.userScore === 0).length;
  const d = s.games.length - w - l;
  const speeds = [...new Set(s.games.map((g) => SPEED[g.timeClass] ?? g.timeClass))].join(' + ');
  const unlooked = s.games.length - s.analyzedCount;
  // The background review only looks at the last two days' games.
  const waiting = unlooked > 0 && auto && now - s.games[s.games.length - 1].playedAt < RECENT_MS;
  return (
    <div className="rp-session">
      <div className="rp-head">
        <b>{speeds}</b>
        <span className="muted small">
          {whenLabel(s.games[0].playedAt, now)} · {s.games.length} game{s.games.length === 1 ? '' : 's'} · {w}–{d}–{l}
        </span>
      </div>
      {s.picks.map((p) => (
        <div key={p.game.id} className={`rp-pick ${p.game.reviewedAt ? 'done' : ''}`}>
          <span className="rp-mark" aria-hidden>
            {p.game.reviewedAt ? '✓' : '•'}
          </span>
          <span className="rp-text small">
            <b>{p.why}</b> <span className="muted">vs {opponent(p.game, hideRatings)}</span>
          </span>
          {!p.game.reviewedAt && (
            <button className="small primary" onClick={() => openGameToReview(p.game.id)}>
              Review
            </button>
          )}
        </div>
      ))}
      {!s.picks.length && !waiting && (
        <div className="muted small">
          {unlooked ? `Nothing picked from the ${s.analyzedCount} the computer looked at.` : 'Nothing stood out: no game to review from this one.'}
        </div>
      )}
      {waiting && (
        <div className="muted small">
          The computer has looked at {s.analyzedCount} of {s.games.length}; more picks may come.
        </div>
      )}
    </div>
  );
}

export function ReviewPicks() {
  const s = useSettings();
  const now = useNow(60_000);
  const games = useLiveQuery(() => db.games.where('playedAt').aboveOrEqual(Date.now() - PICK_DAYS * 86_400_000).toArray(), [now]);
  const bg = useBackgroundReview();
  if (!s.loaded || !games) return null;
  const sessions = recentPicks(games, s.trainingSpeeds, now).slice(0, SHOWN);
  const rule = normalRule(s.stopRule);
  return (
    <div className="panel col review-picks" style={{ gap: 10 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>Your games</h2>
        <span className="muted small">Play a session, then review the {PICKS_PER_SESSION} games worth it, not all of them.</span>
      </div>
      <div className="small">
        <b>Next session:</b> {ruleText(rule)}.{' '}
        <a href="#stop-rule" onClick={(e) => (e.preventDefault(), document.getElementById('stop-rule')?.scrollIntoView({ behavior: 'smooth' }))}>
          Change
        </a>
      </div>
      {!s.autoAnalyze && <div className="muted small">Background analysis is off (Settings): picks come as you open games.</div>}
      {s.autoAnalyze && bg.gameId && <div className="muted small">Analyzing your games… {bg.left} to go.</div>}
      {sessions.length ? sessions.map((x) => <Session key={x.games[0].id} s={x} now={now} auto={s.autoAnalyze} />) : <div className="muted small">No games in the last week.</div>}
    </div>
  );
}
