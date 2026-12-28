/**
 * Your days (the Plan tab): your training day by day, at three zooms.
 * - Month: each day's ring (its time split by third, like the big ring) with its time in the middle,
 *   bold once it reached that day's plan, and a dot under a day with picked games (lib/gamePicks) you
 *   haven't reviewed.
 * - Year: a square a day. Its size is the day's time against its plan (more doesn't make it bigger:
 *   showing up counts, not grinding); its color is what the time went to — near-white when it was
 *   split like your plan (the three colors mixed), else the third that took over.
 * - Day: the big ring for that day, your playing sessions as strips of games (✓ reviewed, a ring around
 *   the ones picked to review; a line where your stop rule would have said stop), and the time
 *   recorded, which you can delete.
 * Games are read one by one (a year of them isn't held in memory at once).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings, useHideRatings } from '../db/settings';
import {
  addActivity,
  addDays,
  addGame,
  addPick,
  dayFill,
  dayKind,
  dayStart,
  dayTargets,
  emptyTotals,
  finishTotals,
  fmtDuration,
  minutes,
  THIRD_LABEL,
  THIRDS,
  TOPIC_LABEL,
  weekday,
  weekStart,
  type PlanTotals,
} from '../lib/plan';
import { pickStream, sessionPicks } from '../lib/gamePicks';
import { pastSessions, type PastSession } from '../lib/tilt';
import type { Activity, StoredGame, Third } from '../lib/types';
import { deleteActivity } from '../services/activity';
import { href } from '../router';

/** What the big ring needs to draw one day (Plan's PlanDonut). */
export interface DonutProps {
  totals: PlanTotals;
  target: number;
  thirdTargets: Record<Third, number>;
  planned: boolean;
  when: string;
}

type View = 'year' | 'month' | 'day';
const VIEWS: [View, string][] = [
  ['year', 'Year'],
  ['month', 'Month'],
  ['day', 'Day'],
];
const VIEW_KEY = 'plan-days-view';

/**
 * A color per third (styles.css's --third-* tokens, checked for the dark panel, color-blind readers included):
 * your games in the lighter blue, as the darker playing blue is too close to study's violet.
 */
const THIRD_COLOR: Record<Third, string> = { tactics: 'var(--third-tactics)', games: 'var(--third-games)', study: 'var(--third-study)' };
/** A day split like your plan: the three colors mixed. */
const EVEN_COLOR = '#e6e1d8';
const SPEED_LABEL: Record<string, string> = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', daily: 'Daily' };

/** "35m", "1h05", "2h". */
function fmtShort(ms: number): string {
  const m = minutes(ms);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h${String(m % 60).padStart(2, '0')}` : `${h}h`;
}
const fmtDay = (t: number, o: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'long', day: 'numeric' }) => new Date(t).toLocaleDateString(undefined, o);

/** Each day's totals between `from` and `to`, by the day's midnight. */
function useDays(from: number, to: number, speeds: readonly string[]): Map<number, PlanTotals> | undefined {
  const key = speeds.join(',');
  return useLiveQuery(async () => {
    const days = new Map<number, PlanTotals>();
    const at = (t: number) => {
      const k = dayStart(t);
      let d = days.get(k);
      if (!d) days.set(k, (d = emptyTotals()));
      return d;
    };
    await db.activity.where('start').between(from, to, true, false).each((a) => addActivity(at(a.start), a));
    const picks = pickStream(speeds, (p) => addPick(at(p.game.playedAt), p.game));
    await db.games.where('playedAt').between(from, to, true, false).each((g) => {
      addGame(at(g.playedAt), g, speeds);
      picks.add(g);
    });
    picks.done();
    for (const d of days.values()) finishTotals(d);
    return days;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, key]);
}

/** The width of an element, as it changes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** A slice of a ring centred on 0,0 (a0, a1: shares of the circle from the top, clockwise). */
function arc(a0: number, a1: number, R: number, r: number): string {
  const p = (a: number, rad: number) => `${(rad * Math.sin(2 * Math.PI * a)).toFixed(2)} ${(-rad * Math.cos(2 * Math.PI * a)).toFixed(2)}`;
  const big = a1 - a0 > 0.5 ? 1 : 0;
  return `M${p(a0, R)} A${R} ${R} 0 ${big} 1 ${p(a1, R)} L${p(a1, r)} A${r} ${r} 0 ${big} 0 ${p(a0, r)} Z`;
}

/** A day's small ring: its time split by third, the time in the middle (bold: it reached its plan). */
function DayRing({ totals, target }: { totals: PlanTotals | undefined; target: number }) {
  const R = 19.5;
  const r = 13;
  const sum = totals?.total ?? 0;
  let at = 0;
  const slices = THIRDS.filter((t) => (totals?.by[t] ?? 0) > 0).map((t) => {
    const a0 = at;
    at += totals!.by[t] / sum;
    return { t, a0, a1: at };
  });
  const done = sum > 0 && target > 0 && sum >= target;
  return (
    <svg className="day-ring" viewBox="-20 -20 40 40" aria-hidden>
      {slices.length === 0 && <circle r={(R + r) / 2} fill="none" stroke="var(--panel3)" strokeWidth={R - r} />}
      {slices.length === 1 && <circle r={(R + r) / 2} fill="none" stroke={THIRD_COLOR[slices[0].t]} strokeWidth={R - r} />}
      {slices.length > 1 && slices.map((x) => <path key={x.t} d={arc(x.a0, x.a1, R, r)} fill={THIRD_COLOR[x.t]} stroke="var(--panel)" strokeWidth={1.2} />)}
      {sum > 0 && (
        <text y={3.5} textAnchor="middle" className={done ? 'done' : ''}>
          {fmtShort(sum)}
        </text>
      )}
    </svg>
  );
}

/** A day in words: its time against its plan, by third, and its games. */
function daySummary(t: number, totals: PlanTotals | undefined, target: number): string {
  const head = `${fmtDay(t)}: ${fmtDuration(totals?.total ?? 0)} of ${fmtDuration(target)}`;
  if (!totals) return head;
  const parts = THIRDS.map((x) => `${THIRD_LABEL[x].toLowerCase()} ${fmtDuration(totals.by[x])}`).join(', ');
  const games = totals.gamesPlayed ? `; ${totals.gamesPlayed} game${totals.gamesPlayed === 1 ? '' : 's'}, ${totals.gamesReviewed} reviewed` : '';
  return `${head} (${parts}${games})`;
}

export function YourDays({ donut, now }: { donut: (p: DonutProps) => ReactNode; now: number }) {
  const [view, setViewState] = useState<View>(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      return v === 'year' || v === 'day' ? v : 'month';
    } catch {
      return 'month';
    }
  });
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* per device only */
    }
  };
  const today = dayStart(now);
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(() => monthStart(now));
  const openDay = (t: number) => {
    setDay(t);
    setMonth(monthStart(t));
    setView('day');
  };
  return (
    <div className="panel col your-days" style={{ gap: 10 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>Your days</h2>
        <span className="spacer" />
        <div className="segmented" role="group" aria-label="Zoom">
          {VIEWS.map(([v, label]) => (
            <button key={v} className={`small ${v === view ? 'active' : ''}`} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {view === 'year' && <YearView now={now} onDay={openDay} />}
      {view === 'month' && <MonthView month={month} onMonth={setMonth} now={now} onDay={openDay} />}
      {view === 'day' && <DayView day={Math.min(day, today)} onDay={(t) => setDay(Math.min(t, today))} now={now} donut={donut} />}
    </div>
  );
}

function monthStart(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function useTargets() {
  const s = useSettings();
  return (t: number) => dayTargets(s.planSlots, s.weeklyMinutes, weekday(t), s.trainDays);
}

/* ------------------------------------------------------------------- month */

function MonthView({ month, onMonth, now, onDay }: { month: number; onMonth: (t: number) => void; now: number; onDay: (t: number) => void }) {
  const s = useSettings();
  const targets = useTargets();
  const d = new Date(month);
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const days = useDays(month, next, s.trainingSpeeds);
  const today = dayStart(now);
  const count = Math.round((next - month) / 86_400_000);
  const cells: ReactNode[] = [];
  for (let i = 0; i < weekday(month); i++) cells.push(<span key={`b${i}`} />);
  for (let i = 0; i < count; i++) {
    const t = addDays(month, i);
    const totals = days?.get(t);
    const target = targets(t).total;
    const future = t > today;
    cells.push(
      future ? (
        <span key={t} className="dd-day future">
          <span className="dd-n">{i + 1}</span>
        </span>
      ) : (
        <button key={t} className={`dd-day ${t === today ? 'today' : ''}`} onClick={() => onDay(t)} title={daySummary(t, totals, target)} aria-label={daySummary(t, totals, target)}>
          <span className="dd-ring">{days && <DayRing totals={totals} target={target} />}</span>
          <span className={`dd-dot ${totals?.toReview.length ? 'on' : ''}`} />
          <span className="dd-n">{i + 1}</span>
        </button>
      ),
    );
  }
  return (
    <>
      <div className="row">
        <button className="small ghost" aria-label="Previous month" onClick={() => onMonth(prev)}>
          ‹
        </button>
        <b>{d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        <button className="small ghost" aria-label="Next month" disabled={next > now} onClick={() => onMonth(next)}>
          ›
        </button>
      </div>
      <div className="dd-month">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => (
          <span key={i} className="dd-dow">
            {x}
          </span>
        ))}
        {cells}
      </div>
      <div className="dd-legend">
        {THIRDS.map((t) => (
          <span key={t}>
            <i style={{ background: THIRD_COLOR[t] }} />
            {THIRD_LABEL[t]}
          </span>
        ))}
        <span>• picked games not reviewed</span>
      </div>
      <div className="muted small">Each day's ring is how its time was split; the time in the middle turns bold once it reached that day's plan.</div>
    </>
  );
}

/* -------------------------------------------------------------------- year */

/** A week's column in the year view (square and gap), in pixels. */
const COL = 13;

function YearView({ now, onDay }: { now: number; onDay: (t: number) => void }) {
  const s = useSettings();
  const targets = useTargets();
  const [box, width] = useWidth();
  // Half a year on a phone, up to a full year where there's room.
  const weeks = Math.max(13, Math.min(53, Math.floor(width / COL) || 26));
  const today = dayStart(now);
  const start = addDays(weekStart(now), -7 * (weeks - 1));
  const days = useDays(start, addDays(today, 1), s.trainingSpeeds);
  const [picked, setPicked] = useState<number | undefined>();
  const cells: ReactNode[] = [];
  const labels: { col: number; text: string }[] = [];
  for (let w = 0; w < weeks; w++) {
    const first = addDays(start, 7 * w);
    const firstOfMonth = [...Array(7).keys()].map((i) => new Date(addDays(first, i))).find((x) => x.getDate() === 1);
    if (firstOfMonth && w < weeks - 1) labels.push({ col: w, text: firstOfMonth.toLocaleDateString(undefined, { month: 'short' }) });
    for (let i = 0; i < 7; i++) {
      const t = addDays(first, i);
      if (t > today) {
        cells.push(<span key={t} className="dy-cell" />);
        continue;
      }
      const totals = days?.get(t);
      const target = targets(t);
      const fill = dayFill(totals?.total ?? 0, target.total);
      const kind = totals ? dayKind(totals.by, target.by) : undefined;
      const side = Math.round(4 + 8 * fill);
      cells.push(
        <button key={t} className={`dy-cell ${picked === t ? 'picked' : ''}`} onClick={() => setPicked(t)} title={daySummary(t, totals, target.total)} aria-label={daySummary(t, totals, target.total)}>
          {kind ? <b style={{ width: side, height: side, background: kind === 'even' ? EVEN_COLOR : THIRD_COLOR[kind] }} /> : <i />}
        </button>,
      );
    }
  }
  const pickedTotals = picked !== undefined ? days?.get(picked) : undefined;
  const pickedTarget = picked !== undefined ? targets(picked) : undefined;
  return (
    <div ref={box} className="col" style={{ gap: 8 }}>
      <div className="dy-grid" style={{ gridTemplateColumns: `repeat(${weeks}, ${COL}px)` }}>
        {cells}
      </div>
      <div className="dy-months" style={{ width: weeks * COL }}>
        {labels.map((l) => (
          <span key={l.col} style={{ left: l.col * COL }}>
            {l.text}
          </span>
        ))}
      </div>
      {picked !== undefined && pickedTarget && (
        <div className="dy-picked">
          <div>
            <b>{fmtDay(picked)}</b>{' '}
            <span className="muted">
              · {fmtDuration(pickedTotals?.total ?? 0)} trained, plan {fmtDuration(pickedTarget.total)}
            </span>
          </div>
          {pickedTotals && pickedTotals.total > 0 && (
            <div className="small">
              {THIRDS.map((t) => `${THIRD_LABEL[t]} ${fmtDuration(pickedTotals.by[t])}`).join(' · ')}
              {pickedTotals.by.games > 0 && ` (playing ${fmtDuration(pickedTotals.playing)}, reviewing ${fmtDuration(pickedTotals.reviewing)})`}
            </div>
          )}
          <div className="row small">
            <span className="muted">{pickedTotals?.gamesPlayed ? `${pickedTotals.gamesPlayed} games, ${pickedTotals.gamesReviewed} reviewed` : 'No games'}</span>
            <span className="spacer" />
            <button className="small" onClick={() => onDay(picked)}>
              Open day →
            </button>
          </div>
        </div>
      )}
      <div className="dd-legend">
        <span className="dy-sizes">
          Size:
          {[4, 8, 12].map((x) => (
            <b key={x} style={{ width: x, height: x }} />
          ))}
        </span>
        <span>time trained, up to the day's plan</span>
      </div>
      <div className="dd-legend">
        <span>Color:</span>
        <span>
          <i className="sq" style={{ background: EVEN_COLOR }} />
          split like your plan
        </span>
        <span>mostly</span>
        {THIRDS.map((t) => (
          <span key={t}>
            <i className="sq" style={{ background: THIRD_COLOR[t] }} />
            {THIRD_LABEL[t].toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- day */

const WHAT: Record<string, string> = {
  'train-review': 'Opening review',
  'train-learn': 'Learning openings',
  'train-drill': 'Opening drill',
  builder: 'Building your repertoire',
  'model-game': 'Model game',
  review: 'Game review',
  puzzles: 'Puzzles',
  endgames: 'Endgames',
  lesson: 'Video lesson',
  log: 'Logged',
};

/** Sessions can run past midnight: a day's are the ones that started on it. */
const SESSION_REACH = 12 * 3_600_000;

function DayView({ day, onDay, now, donut }: { day: number; onDay: (t: number) => void; now: number; donut: (p: DonutProps) => ReactNode }) {
  const s = useSettings();
  const to = addDays(day, 1);
  const days = useDays(day, to, s.trainingSpeeds);
  const activities = useLiveQuery(() => db.activity.where('start').between(day, to, true, false).toArray(), [day, to]);
  const games = useLiveQuery(() => db.games.where('playedAt').between(day - SESSION_REACH, to + SESSION_REACH, true, false).toArray(), [day, to]);
  const target = dayTargets(s.planSlots, s.weeklyMinutes, weekday(day), s.trainDays);
  const isToday = day === dayStart(now);
  const sessions = games ? pastSessions(games, s.stopRule).filter((x) => x.games[0].playedAt >= day && x.games[0].playedAt < to) : undefined;
  const totals = days ? (days.get(day) ?? emptyTotals()) : undefined;
  return (
    <>
      <div className="row">
        <button className="small ghost" aria-label="Previous day" onClick={() => onDay(addDays(day, -1))}>
          ‹
        </button>
        <b>{isToday ? 'Today' : fmtDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}</b>
        <button className="small ghost" aria-label="Next day" disabled={isToday} onClick={() => onDay(addDays(day, 1))}>
          ›
        </button>
      </div>
      {totals && donut({ totals, target: target.total, thirdTargets: target.by, planned: target.planned, when: isToday ? 'today' : `on ${fmtDay(day, { weekday: 'long' })}` })}
      {sessions && sessions.length > 0 && (
        <div className="col" style={{ gap: 0 }}>
          {sessions.map((x) => (
            <SessionRow key={x.games[0].id} session={x} />
          ))}
          <div className="gs-key">
            <span>
              <i className="gsq w" />
              won
            </span>
            <span>
              <i className="gsq d" />
              drew
            </span>
            <span>
              <i className="gsq l" />
              lost
            </span>
            <span>✓ reviewed</span>
            <span>
              <i className="gsq picked" />
              picked to review
            </span>
            <span>
              <i className="gs-stop" /> your stop rule said stop
            </span>
          </div>
        </div>
      )}
      {sessions && !sessions.length && <div className="muted small">No games {isToday ? 'today' : 'that day'}.</div>}
      {activities && activities.length > 0 && <TimeRecorded activities={activities} />}
    </>
  );
}

function resultOf(g: StoredGame): 'w' | 'd' | 'l' {
  const x = g.userScore ?? 0.5;
  return x === 1 ? 'w' : x === 0 ? 'l' : 'd';
}

function SessionRow({ session }: { session: PastSession }) {
  const hideRatings = useHideRatings();
  const { games, stopAfter, reasons, speed, ratingFrom, ratingTo } = session;
  const n = { w: 0, d: 0, l: 0 };
  for (const g of games) n[resultOf(g)]++;
  const after = stopAfter !== undefined ? games.slice(stopAfter + 1) : [];
  const delta = ratingFrom !== undefined && ratingTo !== undefined ? ratingTo - ratingFrom : undefined;
  const speeds = [...new Set(games.map((g) => SPEED_LABEL[g.timeClass] ?? g.timeClass))];
  const picked = new Map(sessionPicks(games).map((p) => [p.game.id, p.why]));
  return (
    <div className="gs-session">
      <div className="gs-head">
        <b>{speeds.length > 1 ? speeds.join(' + ') : (SPEED_LABEL[speed] ?? speed)}</b>
        <span className="muted small">
          {new Date(games[0].playedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {games.length} game{games.length === 1 ? '' : 's'}
        </span>
        <span className="spacer" />
        <span className="small nowrap">
          {n.w} – {n.d} – {n.l}
        </span>
        {delta !== undefined && !hideRatings && (
          <span className="small nowrap" title={`Your ${speed} rating at the first and the last game of the session`}>
            {ratingFrom} → {ratingTo} <span className={delta > 0 ? 'good-text' : delta < 0 ? 'bad-text' : 'muted'}>{delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '±0'}</span>
          </span>
        )}
      </div>
      <div className="gs-strip">
        {games.map((g, i) => {
          const r = resultOf(g);
          const opp = g.userColor === 'white' ? g.black : g.white;
          const oppElo = hideRatings ? undefined : g.userColor === 'white' ? g.blackElo : g.whiteElo;
          const word = r === 'w' ? 'Won' : r === 'l' ? 'Lost' : 'Drew';
          return (
            <span key={g.id} className="gs-item">
              <a
                href={href(`games/${encodeURIComponent(g.id)}`)}
                className={`gsq ${r} ${picked.has(g.id) ? 'picked' : ''}`}
                title={`${word} against ${opp}${oppElo ? ` (${oppElo})` : ''} · ${picked.has(g.id) ? `picked to review: ${picked.get(g.id)} · ` : ''}${g.reviewedAt ? 'reviewed' : 'not reviewed yet'}`}
                aria-label={`${word} against ${opp}${picked.has(g.id) ? ', picked to review' : ''}, ${g.reviewedAt ? 'reviewed' : 'not reviewed'}`}
              >
                {g.reviewedAt ? '✓' : ''}
              </a>
              {i === stopAfter && <i className="gs-stop" />}
            </span>
          );
        })}
      </div>
      {stopAfter !== undefined && reasons && (
        <div className="gs-stopnote small">
          Your stop rule would have said stop here ({reasons.join(', ')}). You played {after.length} more and won {after.filter((g) => resultOf(g) === 'w').length}.
        </div>
      )}
    </div>
  );
}

function TimeRecorded({ activities }: { activities: Activity[] }) {
  const rows = [...activities].sort((a, b) => a.start - b.start);
  return (
    <details className="dd-recorded">
      <summary className="small">Time recorded ({rows.length})</summary>
      <ul className="plan-recent">
        {rows.map((a) => (
          <li key={a.id}>
            <span className="muted small nowrap">{a.manual ? 'logged' : new Date(a.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
            <span className={`plan-chip ${a.third}`}>{a.third === 'study' && a.topic ? TOPIC_LABEL[a.topic] : THIRD_LABEL[a.third]}</span>
            <span className="small">{a.note ?? WHAT[a.what] ?? a.what}</span>
            <span className="spacer" />
            <span className="small nowrap">{minutes(a.ms) || '<1'} min</span>
            <button className="small ghost" aria-label="Delete" title="Delete this time" onClick={() => void deleteActivity(a.id)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
