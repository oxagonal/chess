/**
 * The Plan tab's look back: the last few weeks side by side — training time by third against your
 * weekly hours, your games, score and rating, and your sessions against your stop rule (where it said
 * stop, and whether you did) — with how the games after "stop" went.
 */
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { useNow } from '../hooks';
import { keptRule, lookBack, type RatingMove, type WeekLook } from '../lib/lookback';
import { fmtDuration, THIRD_LABEL, THIRDS, weekStart } from '../lib/plan';
import { normalRule } from '../lib/stopRule';

const DAY = 86_400_000;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

function weekLabel(w: WeekLook, now: number): string {
  const thisWeek = weekStart(now);
  if (w.from === thisWeek) return 'This week';
  if (w.from === thisWeek - 7 * DAY) return 'Last week';
  const f = new Date(w.from);
  const t = new Date(w.to - DAY);
  const md = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return f.getMonth() === t.getMonth() ? `${md(f)}–${t.getDate()}` : `${md(f)} – ${md(t)}`;
}

export function LookBack() {
  const settings = useSettings();
  const now = useNow(60_000);
  const [weeks, setWeeks] = useState(8);
  const from = weekStart(now) - (weeks - 1) * 7 * DAY;
  const activities = useLiveQuery(() => db.activity.where('start').aboveOrEqual(from).toArray(), [from]);
  const games = useLiveQuery(() => db.games.where('playedAt').aboveOrEqual(from).toArray(), [from]);
  if (!settings.loaded || !activities || !games) return null;

  const rule = normalRule(settings.stopRule);
  const looks = lookBack(activities, games, { weeks, now, speeds: settings.trainingSpeeds, rule });
  const kept = keptRule(looks);
  const target = settings.weeklyMinutes * 60_000;
  const widest = Math.max(target, ...looks.map((w) => w.totals.total), 1);
  // Your rating over the whole stretch, at the speed (and on the site) you played most. The site is named when you play on both.
  const bothSites = new Set(looks.flatMap((w) => w.ratings.map((r) => r.site))).size > 1;
  const poolName = (r: RatingMove) => `${bothSites ? `${r.site === 'lichess' ? 'Lichess' : 'Chess.com'} ` : ''}${r.speed}`;
  const byPool = new Map<string, { games: number; first?: { at: number; r: number }; last?: { at: number; r: number } }>();
  for (const w of looks)
    for (const r of w.ratings) {
      const s = byPool.get(poolName(r)) ?? { games: 0 };
      s.games += r.games;
      if (!s.first || w.from < s.first.at) s.first = { at: w.from, r: r.from };
      if (!s.last || w.from > s.last.at) s.last = { at: w.from, r: r.to };
      byPool.set(poolName(r), s);
    }
  const main = [...byPool].sort((a, b) => b[1].games - a[1].games)[0];
  // A week on average: the full weeks (this one isn't over), from the first with anything recorded
  // (weeks before you used the app aren't weeks you didn't train).
  const empty = (w: WeekLook) => !w.totals.total && !w.games;
  let oldest = looks.length - 1;
  while (oldest > 0 && empty(looks[oldest])) oldest--;
  const past = looks.slice(1, oldest + 1);
  const avg = past.reduce((a, w) => a + w.totals.total, 0) / Math.max(1, past.length);
  const all = looks.reduce((a, w) => a + w.totals.total, 0);
  // Weeks with nothing at all, side by side, fold into one line.
  const rows: ({ week: WeekLook } | { from: WeekLook; to: WeekLook; n: number })[] = [];
  for (const w of looks) {
    const last = rows[rows.length - 1];
    if (empty(w) && last && !('week' in last)) rows[rows.length - 1] = { ...last, to: w, n: last.n + 1 };
    else if (empty(w) && last && 'week' in last && empty(last.week)) rows[rows.length - 1] = { from: last.week, to: w, n: 2 };
    else rows.push({ week: w });
  }

  return (
    <div className="panel col lookback" style={{ gap: 10 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>Looking back</h2>
        <span className="spacer" />
        <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="How many weeks">
          {[4, 8, 12].map((n) => (
            <option key={n} value={n}>
              {n} weeks
            </option>
          ))}
        </select>
      </div>

      <div className="col lookback-summary" style={{ gap: 4 }}>
        <div>
          {past.length ? (
            <>
              You trained <b>{fmtDuration(avg)}</b> a week{past.length > 1 ? ' on average' : ''}
            </>
          ) : (
            <>
              This is your first week with time recorded: <b>{fmtDuration(looks[0]?.totals.total ?? 0)}</b> so far
            </>
          )}{' '}
          <span className="muted">(you planned {fmtDuration(target)})</span>
          {all > 0 && (
            <span className="muted">
              {' '}
              · {THIRDS.map((t) => `${THIRD_LABEL[t].toLowerCase()} ${pct(looks.reduce((a, w) => a + w.totals.by[t], 0) / all)}`).join(' · ')}
            </span>
          )}
          .
        </div>
        {!settings.hideRatings && main && main[1].first && main[1].last && (
          <div>
            Your {main[0]} rating went from <b>{main[1].first.r}</b> to <b>{main[1].last.r}</b>{' '}
            <span className={main[1].last.r - main[1].first.r < 0 ? 'warn-text' : 'good-text'}>({signed(main[1].last.r - main[1].first.r)})</span> in{' '}
            {main[1].games} games.
          </div>
        )}
        {kept.sessions > 0 && (
          <div>
            {kept.stopped ? (
              <>
                Your stop rule said stop in <b>{kept.stopped}</b> of {kept.sessions} sessions
                {kept.playedOn ? (
                  <>
                    , and you played on in <b className="warn-text">{kept.playedOn}</b>. In the {kept.gamesAfter} game{kept.gamesAfter === 1 ? '' : 's'} after
                    it said stop you scored <b className={kept.pointsAfter / kept.gamesAfter < 0.45 ? 'warn-text' : ''}>{pct(kept.pointsAfter / kept.gamesAfter)}</b>
                    {kept.gamesBefore > 0 && <>, against {pct(kept.pointsBefore / kept.gamesBefore)} before</>}.
                  </>
                ) : (
                  <>
                    , and you stopped every time. <b className="good-text">✓</b>
                  </>
                )}
              </>
            ) : (
              <>Your stop rule didn't have to step in: none of your {kept.sessions} sessions reached it.</>
            )}
          </div>
        )}
      </div>

      <ul className="lookback-weeks">
        {rows.map((row) => {
          if (!('week' in row))
            return (
              <li key={row.from.from} className="lookback-empty muted small">
                {weekLabel(row.to, now)} to {weekLabel(row.from, now)}: {row.n} weeks with no training and no games
              </li>
            );
          const w = row.week;
          const s = w.sessions;
          const stopped = s.filter((x) => x.stopAfter !== undefined).length;
          const on = s.filter((x) => x.playedOn > 0);
          const more = on.reduce((a, x) => a + x.playedOn, 0);
          const morePts = on.reduce((a, x) => a + x.pointsAfter, 0);
          return (
            <li key={w.from}>
              <div className="row lookback-head">
                <b>{weekLabel(w, now)}</b>
                <span className="spacer" />
                <span className="small nowrap">
                  {w.totals.total ? <b>{fmtDuration(w.totals.total)}</b> : <span className="muted">no training</span>}
                  {w.totals.total > 0 && <span className="muted"> of {fmtDuration(target)}</span>}
                </span>
              </div>
              <div className="lookback-bar" title={THIRDS.map((t) => `${THIRD_LABEL[t]} ${fmtDuration(w.totals.by[t])}`).join(' · ')}>
                {THIRDS.map((t) => (
                  <span key={t} className={`plan-fill ${t}`} style={{ width: `${(100 * w.totals.by[t]) / widest}%` }} />
                ))}
                <span className="lookback-target" style={{ left: `${(100 * target) / widest}%` }} />
              </div>
              <div className="muted small">
                {w.games ? (
                  <>
                    {w.games} game{w.games === 1 ? '' : 's'} · {pct(w.points / w.games)}
                    {(settings.hideRatings ? [] : w.ratings.slice(0, 2)).map((r) => (
                      <span key={poolName(r)}>
                        {' '}
                        · {poolName(r)} {r.from}→{r.to}{' '}
                        <span className={r.to < r.from ? 'warn-text' : r.to > r.from ? 'good-text' : ''}>({signed(r.to - r.from)})</span>
                      </span>
                    ))}
                  </>
                ) : (
                  'No games'
                )}
                {s.length > 0 && (
                  <>
                    {' '}
                    · {s.length} session{s.length === 1 ? '' : 's'}
                    {stopped > 0 && (
                      <>
                        {', '}
                        {on.length ? (
                          <span className="warn-text">
                            played on past your rule in {on.length} ({more} more game{more === 1 ? '' : 's'}, {pct(morePts / more)})
                          </span>
                        ) : (
                          <span className="good-text">stopped when your rule said so{stopped > 1 ? ` (${stopped}×)` : ''}</span>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="muted small lead">
        The bars are tactics, your games and study; the line is your weekly hours. A session is games less than 45 minutes apart, checked
        against your stop rule as it is now. Ratings are as the sites report them, from your first game of the week to your last.
      </div>
    </div>
  );
}
