/**
 * The Plan tab: your training time against Noël Studer's 1/3 rule — tactics, your games (playing and
 * reviewing them) and study (one topic at a time, openings at most a third) — for this week, last week
 * or the last 30 days; what to do next; your weekly plan (Studer: write down the day, the time, the
 * third and the exact task beforehand); and time logged by hand for what happens away from the app.
 * Time in the app is recorded as you use it (services/activity).
 */
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid } from '../db/db';
import { updateSettings, useSettings, type PlanSlot } from '../db/settings';
import { useNow } from '../hooks';
import { behind, behindTargets, fmtDuration, minutes, periodBounds, planTotals, SPEEDS, THIRD_LABEL, THIRDS, tooMuchOpenings, TOPIC_LABEL, weekStart, type PlanTotals } from '../lib/plan';
import type { Activity, StudyTopic, Third } from '../lib/types';
import { deleteActivity, logActivity } from '../services/activity';
import { href } from '../router';
import { fmtDate } from '../components/ui';
import { StopRuleCard } from '../components/StopRuleCard';
import { LookBack } from '../components/LookBack';

type Period = 'today' | 'week' | 'last' | '30d';
const PERIODS: [Period, string][] = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['last', 'Last week'],
  ['30d', '30 days'],
];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TOPICS: StudyTopic[] = ['openings', 'endgames', 'positional', 'other'];
const DAY_MS = 86_400_000;

export function PlanPage() {
  const settings = useSettings();
  const [period, setPeriod] = useState<Period>('today');
  const now = useNow(60_000);
  const { from, to, days } = periodBounds(period, now);
  const activities = useLiveQuery(() => db.activity.where('start').between(from, to, true, false).toArray(), [from, to]);
  const games = useLiveQuery(() => db.games.where('playedAt').between(from, to, true, false).toArray(), [from, to]);
  if (!settings.loaded || !activities || !games) return <div className="muted">Loading…</div>;

  const totals = planTotals(activities, games, from, to, settings.trainingSpeeds);
  // Today: what your week plan has for today, by third — else a day's share of your weekly hours.
  const todayIndex = (new Date(now).getDay() + 6) % 7;
  const todaySlots = settings.planSlots.filter((x) => x.day === todayIndex);
  const planned = period === 'today' && todaySlots.length ? todaySlots : undefined;
  const target = planned ? planned.reduce((t, x) => t + x.minutes * 60_000, 0) : (settings.weeklyMinutes * 60_000 * days) / 7;
  const thirdTargets = Object.fromEntries(
    THIRDS.map((t) => [t, planned ? planned.filter((x) => x.third === t).reduce((m, x) => m + x.minutes * 60_000, 0) : target / 3]),
  ) as Record<Third, number>;

  return (
    <div className="col plan-page" style={{ gap: 14 }}>
      <div className="row">
        <h1 style={{ margin: 0 }}>Plan</h1>
        <span className="spacer" />
        <div className="segmented" role="group" aria-label="Period">
          {PERIODS.map(([p, label]) => (
            <button key={p} className={`small ${p === period ? 'active' : ''}`} onClick={() => setPeriod(p)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Balance totals={totals} target={target} thirdTargets={thirdTargets} planned={!!planned} focus={settings.studyFocus} period={period} />
      {(period === 'week' || period === 'today') && <WeekPlan slots={settings.planSlots} activities={activities} now={now} onlyToday={period === 'today'} />}
      <LookBack />
      <StopRuleCard />
      <LogTime focus={settings.studyFocus} />
      <Recent activities={activities} />
      <PlanSettings />
    </div>
  );
}

/* ------------------------------------------------------------------ balance */

function Balance({
  totals,
  target,
  thirdTargets,
  planned,
  focus,
  period,
}: {
  totals: PlanTotals;
  target: number;
  /** Each third's target (a third of the total, or today's planned slots). */
  thirdTargets: Record<Third, number>;
  /** Today's targets come from your week plan's slots. */
  planned: boolean;
  focus: StudyTopic;
  period: Period;
}) {
  const next = planned ? behindTargets(totals, thirdTargets) : behind(totals, target);
  const openingsShare = totals.total ? totals.topics.openings / totals.total : 0;
  const when = period === 'today' ? 'today' : period === 'week' ? 'this week' : period === 'last' ? 'last week' : 'in the last 30 days';
  return (
    <div className="panel col" style={{ gap: 12 }}>
      <div className="row">
        <span>
          <b className="plan-total">{fmtDuration(totals.total)}</b> <span className="muted">of {fmtDuration(target)} {when}</span>
        </span>
        <span className="spacer" />
        <span className="muted small">{planned ? 'as planned for today in your week' : 'a third each: tactics · your games · study'}</span>
      </div>
      <PlanDonut totals={totals} thirdTargets={thirdTargets} planned={planned} focus={focus} when={when} />
      {totals.toReview.length >= UNREVIEWED_WARN && (
        <div className="note warn-note">
          ⚠ <b>{totals.toReview.length} games</b> {when} aren't reviewed yet. Review them before you play more — every game is a lesson, and
          the quick review takes a few minutes.
        </div>
      )}
      {tooMuchOpenings(totals) && (
        <div className="note warn-note">
          ⚠ Openings took <b>{Math.round(openingsShare * 100)}%</b> of your training {when}. Studer keeps them to a third at most — most opening
          work comes out of analysing your own games, and tactics and your games move the needle more.
        </div>
      )}
      {period !== 'last' && (
        <div className="row plan-next">
          <span className="small">
            Furthest behind: <b>{THIRD_LABEL[next]}</b>
          </span>
          <span className="spacer" />
          <NextAction third={next} focus={focus} toReview={totals.toReview} />
        </div>
      )}
    </div>
  );
}

/** The slices of the ring: each third, split into its parts (fixed colors, the same everywhere). */
interface Part {
  id: string;
  third: Third;
  label: string;
  ms: number;
  color: string;
}
const PART_COLOR: Record<string, string> = {
  tactics: '#bc781a',
  playing: '#2d6fbe',
  reviewing: '#37a8d7',
  openings: '#187e36',
  endgames: '#1eb39e',
  positional: '#66740a',
  other: '#6ead70',
};

/** Where on the ring (0 = the top, clockwise; a share of the whole). */
function arcPath(a0: number, a1: number, R: number, r: number): string {
  const pt = (rad: number, f: number) => `${(rad * Math.sin(f * 2 * Math.PI)).toFixed(2)},${(-rad * Math.cos(f * 2 * Math.PI)).toFixed(2)}`;
  const large = a1 - a0 > 0.5 ? 1 : 0;
  return `M${pt(R, a0)} A${R},${R} 0 ${large} 1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${large} 0 ${pt(r, a0)} Z`;
}

/**
 * The period's training as a ring: tactics, your games (playing, reviewing) and study (openings,
 * endgames, positional play, other), each slice its share of the time. The marks on the ring are where
 * each third would end if they were even (or as planned today). Beside it, each third against its
 * target and its parts; pointing at a slice or a row picks it out.
 */
function PlanDonut({ totals, thirdTargets, planned, focus, when }: { totals: PlanTotals; thirdTargets: Record<Third, number>; planned: boolean; focus: StudyTopic; when: string }) {
  const [hot, setHot] = useState<string | undefined>();
  const raw: Omit<Part, 'color'>[] = [
    { id: 'tactics', third: 'tactics', label: 'Tactics', ms: totals.by.tactics },
    { id: 'playing', third: 'games', label: 'Playing', ms: totals.playing },
    { id: 'reviewing', third: 'games', label: 'Reviewing', ms: totals.reviewing },
    ...TOPICS.map((x): Omit<Part, 'color'> => ({ id: x, third: 'study', label: TOPIC_LABEL[x], ms: totals.topics[x] })),
  ];
  const parts: Part[] = raw.map((x) => ({ ...x, color: PART_COLOR[x.id] }));
  const sum = parts.reduce((t, x) => t + x.ms, 0);
  const isOn = (x: Part) => hot === x.id || hot === x.third;
  const R = 80;
  const r = 52;
  let at = 0;
  const slices = parts
    .filter((x) => x.ms > 0)
    .map((x) => {
      const a0 = at;
      at += x.ms / sum;
      return { ...x, a0, a1: at };
    });
  // Where each third would end if they were even (or as planned).
  const targetSum = THIRDS.reduce((t, x) => t + thirdTargets[x], 0);
  const marks = targetSum ? [thirdTargets.tactics / targetSum, (thirdTargets.tactics + thirdTargets.games) / targetSum].filter((f) => f > 0 && f < 1) : [];
  const hotPart = parts.find((x) => x.id === hot);
  const hotThird = THIRDS.find((t) => t === hot);
  const centre = hotPart ? { name: hotPart.label, ms: hotPart.ms } : hotThird ? { name: THIRD_LABEL[hotThird], ms: totals.by[hotThird] } : undefined;
  const share = (ms: number) => (sum ? `${Math.round((100 * ms) / sum)}%` : '');
  const hover = (id: string) => ({ onPointerEnter: () => setHot(id), onPointerLeave: () => setHot(undefined) });
  const mark = (f: number) => {
    const a = f * 2 * Math.PI;
    const p = (rad: number) => ({ x: rad * Math.sin(a), y: -rad * Math.cos(a) });
    const [i, o] = [p(r - 6), p(R + 6)];
    return { x1: i.x, y1: i.y, x2: o.x, y2: o.y };
  };
  return (
    <div className="plan-donut">
      <div className={`pd-chart ${hot ? 'hot' : ''}`}>
        <svg viewBox="-90 -90 180 180" role="img" aria-label={`${fmtDuration(sum)} ${when}: ${parts.filter((x) => x.ms > 0).map((x) => `${x.label} ${fmtDuration(x.ms)}`).join(', ')}`}>
          {!slices.length && <circle r={(R + r) / 2} fill="none" stroke="var(--panel3)" strokeWidth={R - r} />}
          {slices.length === 1 && (
            <circle className={`pd-slice ${isOn(slices[0]) ? 'on' : ''}`} r={(R + r) / 2} fill="none" stroke={slices[0].color} strokeWidth={R - r} {...hover(slices[0].id)}>
              <title>{`${slices[0].label}: ${fmtDuration(slices[0].ms)}`}</title>
            </circle>
          )}
          {slices.length > 1 &&
            slices.map((x) => (
              <path key={x.id} className={`pd-slice ${isOn(x) ? 'on' : ''}`} d={arcPath(x.a0, x.a1, R, r)} fill={x.color} stroke="var(--panel)" strokeWidth={2} strokeLinejoin="round" {...hover(x.id)}>
                <title>{`${x.label}: ${fmtDuration(x.ms)} (${share(x.ms)})`}</title>
              </path>
            ))}
          {marks.map((f) => (
            <g key={f} className="pd-mark">
              <line {...mark(f)} stroke="var(--panel)" strokeWidth={5} strokeLinecap="round" />
              <line {...mark(f)} stroke="var(--text)" strokeWidth={2} strokeLinecap="round" />
            </g>
          ))}
        </svg>
        <div className="pd-centre">
          {centre ? (
            <>
              <span className="small">{centre.name}</span>
              <b>{fmtDuration(centre.ms)}</b>
              <span className="muted small">{share(centre.ms)}</span>
            </>
          ) : (
            <>
              <b>{fmtDuration(sum)}</b>
              <span className="muted small">{when}</span>
            </>
          )}
        </div>
      </div>
      <div className="pd-legend">
        {THIRDS.map((t) => {
          const own = parts.filter((x) => x.third === t);
          const shown = t === 'study' ? own.filter((x) => x.ms > 0 || x.id === focus) : t === 'games' ? own : [];
          return (
            <div key={t} className="pd-third">
              <div className={`pd-third-head ${hot === t ? 'on' : ''}`} {...hover(t)}>
                <span className="pd-swatch" style={{ background: own[0].color }} />
                <b>{THIRD_LABEL[t]}</b>
                <span className="spacer" />
                <span className="nowrap">
                  <b>{fmtDuration(totals.by[t])}</b> <span className="muted">/ {thirdTargets[t] ? fmtDuration(thirdTargets[t]) : 'not planned'}</span>
                </span>
              </div>
              {shown.length > 0 && (
                <ul className="pd-parts">
                  {shown.map((x) => (
                    <li key={x.id} className={hot === x.id ? 'on' : ''} {...hover(x.id)}>
                      <span className="pd-swatch" style={{ background: x.color }} />
                      {x.label} {fmtDuration(x.ms)}
                      {x.id === 'reviewing' && totals.by.games > 0 && <span className="muted">({Math.round((100 * totals.reviewing) / totals.by.games)}%)</span>}
                      {x.id === focus && <span className="muted">(your focus)</span>}
                    </li>
                  ))}
                </ul>
              )}
              <div className="muted small pd-detail">
                {t === 'tactics' && 'Puzzles here, and tactics you logged'}
                {t === 'games' && <ReviewedGames totals={totals} when={when} />}
                {t === 'study' && <a href={href('endgames')}>Endgame practice</a>}
              </div>
            </div>
          );
        })}
        {marks.length > 0 && <div className="muted small">The marks on the ring: where each third would end {planned ? 'as planned' : 'if they were even'}.</div>}
      </div>
    </div>
  );
}

/** Games not reviewed yet (this period) that bring up a warning. */
const UNREVIEWED_WARN = 3;

const reviewHref = (id: string) => href(`games/${encodeURIComponent(id)}`);

/** How many of the period's games you've reviewed — the goal is all of them — and the next one to do. */
function ReviewedGames({ totals, when }: { totals: PlanTotals; when: string }) {
  const { gamesPlayed, gamesReviewed, toReview } = totals;
  if (!gamesPlayed) return <div>No training games {when}.</div>;
  return (
    <div className="plan-reviewed">
      {toReview.length ? (
        <>
          <b>
            {gamesReviewed} of {gamesPlayed}
          </b>{' '}
          game{gamesPlayed === 1 ? '' : 's'} reviewed ·{' '}
          <a href={reviewHref(toReview[0])} title="Your latest game that isn't reviewed yet">
            review the latest →
          </a>
        </>
      ) : (
        <b className="good-text">
          ✓ Every game reviewed ({gamesPlayed})
        </b>
      )}
    </div>
  );
}

function NextAction({ third, focus, toReview }: { third: Third; focus: StudyTopic; toReview: string[] }) {
  if (third === 'tactics')
    return (
      <a className="btn small primary" href={href('puzzles')}>
        Do puzzles
      </a>
    );
  if (third === 'games')
    return toReview.length ? (
      <a className="btn small primary" href={reviewHref(toReview[0])}>
        Review your latest game
      </a>
    ) : (
      <span className="muted small">Every game reviewed — play a training game, then review it</span>
    );
  return focus === 'openings' ? (
    <a className="btn small primary" href={href('repertoire')}>
      Train your openings
    </a>
  ) : focus === 'endgames' ? (
    <a className="btn small primary" href={href('endgames')}>
      Practise endgames
    </a>
  ) : (
    <span className="muted small">Study {TOPIC_LABEL[focus].toLowerCase()} — then log the time below</span>
  );
}

/* --------------------------------------------------------------- week plan */

function WeekPlan({ slots, activities, now, onlyToday = false }: { slots: PlanSlot[]; activities: Activity[]; now: number; onlyToday?: boolean }) {
  const [adding, setAdding] = useState(false);
  const w = weekStart(now);
  const today = Math.floor((now - w) / DAY_MS);
  // A slot is done when that day has about as much time in its third (games played count too).
  const dayTotal = (day: number, third: Third) =>
    activities.filter((a) => a.third === third && a.start >= w + day * DAY_MS && a.start < w + (day + 1) * DAY_MS).reduce((s, a) => s + a.ms, 0);
  const sorted = [...slots].filter((s) => !onlyToday || s.day === today).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  const remove = (id: string) => void updateSettings({ planSlots: slots.filter((s) => s.id !== id) });
  const planned = (onlyToday ? sorted : slots).reduce((s, x) => s + x.minutes, 0);
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{onlyToday ? `Today — ${DAYS[today]}` : 'Your week'}</h2>
        <span className="muted small">
          {planned ? `${planned} min planned` : onlyToday ? 'Nothing planned for today' : 'Plan the days, times, thirds and exact tasks beforehand'}
        </span>
        <span className="spacer" />
        {!adding && (
          <button className="small" onClick={() => setAdding(true)}>
            + Add a slot
          </button>
        )}
      </div>
      {adding && <SlotForm onDone={() => setAdding(false)} slots={slots} defaultDay={onlyToday ? today : 0} />}
      {!sorted.length && !adding && onlyToday && (
        <p className="muted small" style={{ margin: 0 }}>
          Add a slot for today here, or plan your whole week (This week). Without one, today's target is a seventh of your weekly hours.
        </p>
      )}
      {!sorted.length && !adding && !onlyToday && (
        <p className="muted small" style={{ margin: 0 }}>
          E.g. Tuesday 18:00 · Tactics · 45 min · “Lichess puzzles: 30 min solving, 15 min checking the solutions” — specific slots and
          tasks, not “an hour on Tuesday”.
        </p>
      )}
      {sorted.length > 0 && (
        <ul className="plan-slots">
          {sorted.map((s) => {
            const done = s.day <= today && dayTotal(s.day, s.third) >= s.minutes * 60_000 * 0.8;
            return (
              <li key={s.id} className={`${s.day === today ? 'today' : ''} ${done ? 'done' : ''}`}>
                <span className="plan-slot-when">
                  {DAYS[s.day]} {s.time}
                </span>
                <span className={`plan-chip ${s.third}`}>{THIRD_LABEL[s.third]}</span>
                <span className="small">{s.minutes} min</span>
                <span className="plan-slot-task">{s.task}</span>
                <span className="spacer" />
                {done && <span className="badge good" title="That day has about this much time in this third">✓ done</span>}
                <button className="small ghost" aria-label="Remove" title="Remove this slot" onClick={() => remove(s.id)}>
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SlotForm({ slots, onDone, defaultDay = 0 }: { slots: PlanSlot[]; onDone: () => void; defaultDay?: number }) {
  const [day, setDay] = useState(defaultDay);
  const [time, setTime] = useState('18:00');
  const [third, setThird] = useState<Third>('tactics');
  const [mins, setMins] = useState(45);
  const [task, setTask] = useState('');
  const save = () => {
    void updateSettings({ planSlots: [...slots, { id: uid(), day, time, third, minutes: Math.max(5, mins), task: task.trim() }] });
    onDone();
  };
  return (
    <div className="row plan-form">
      <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Day">
        {DAYS.map((d, i) => (
          <option key={d} value={i}>
            {d}
          </option>
        ))}
      </select>
      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" />
      <select value={third} onChange={(e) => setThird(e.target.value as Third)} aria-label="Third">
        {THIRDS.map((t) => (
          <option key={t} value={t}>
            {THIRD_LABEL[t]}
          </option>
        ))}
      </select>
      <label className="small inline-field">
        <input type="number" min={5} step={5} value={mins} onChange={(e) => setMins(Number(e.target.value) || 0)} style={{ width: 64 }} /> min
      </label>
      <input className="plan-task" placeholder="The exact task, e.g. “Lichess puzzles 30 min, 15 min checking”" value={task} onChange={(e) => setTask(e.target.value)} />
      <button className="small primary" onClick={save}>
        Add
      </button>
      <button className="small ghost" onClick={onDone}>
        Cancel
      </button>
    </div>
  );
}

/* ----------------------------------------------------------------- logging */

function LogTime({ focus }: { focus: StudyTopic }) {
  const [third, setThird] = useState<Third>('study');
  const [topic, setTopic] = useState<StudyTopic>(focus);
  const [mins, setMins] = useState(30);
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const save = async () => {
    const at = new Date(`${day}T12:00:00`).getTime();
    await logActivity({ third, topic, minutes: Math.max(1, mins), at: Number.isFinite(at) ? at : Date.now(), note });
    setNote('');
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <div className="row">
        <h2 style={{ margin: 0 }}>Log time</h2>
        <span className="muted small">for what you do away from the app — a book, a course, puzzles elsewhere, games over the board</span>
      </div>
      <div className="row plan-form">
        <select value={third} onChange={(e) => setThird(e.target.value as Third)} aria-label="Third">
          {THIRDS.map((t) => (
            <option key={t} value={t}>
              {THIRD_LABEL[t]}
            </option>
          ))}
        </select>
        {third === 'study' && (
          <select value={topic} onChange={(e) => setTopic(e.target.value as StudyTopic)} aria-label="Topic">
            {TOPICS.map((t) => (
              <option key={t} value={t}>
                {TOPIC_LABEL[t]}
              </option>
            ))}
          </select>
        )}
        <label className="small inline-field">
          <input type="number" min={1} step={5} value={mins} onChange={(e) => setMins(Number(e.target.value) || 0)} style={{ width: 64 }} /> min
        </label>
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Day" />
        <input className="plan-task" placeholder="What (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="small primary" onClick={save}>
          {saved ? '✓ Logged' : 'Log'}
        </button>
      </div>
    </div>
  );
}

const WHAT: Record<string, string> = {
  'train-review': 'Opening review',
  'train-learn': 'Learning openings',
  'train-drill': 'Opening drill',
  builder: 'Building your repertoire',
  review: 'Game review',
  puzzles: 'Puzzles',
  log: 'Logged',
};

function Recent({ activities }: { activities: Activity[] }) {
  const rows = [...activities].sort((a, b) => b.start - a.start).slice(0, 20);
  if (!rows.length) return null;
  return (
    <div className="panel col" style={{ gap: 6 }}>
      <h2 style={{ margin: 0 }}>Time recorded</h2>
      <ul className="plan-recent">
        {rows.map((a) => (
          <li key={a.id}>
            <span className="muted small nowrap">
              {fmtDate(a.start)} {a.manual ? '' : new Date(a.start).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
            </span>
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
    </div>
  );
}

/* ---------------------------------------------------------------- settings */

function PlanSettings() {
  const s = useSettings();
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <h2 style={{ margin: 0 }}>Settings</h2>
      <div className="row plan-form">
        <label className="small inline-field">
          Training a week
          <input
            type="number"
            min={1}
            step={0.5}
            value={Math.round((s.weeklyMinutes / 60) * 10) / 10}
            onChange={(e) => void updateSettings({ weeklyMinutes: Math.max(30, Math.round((Number(e.target.value) || 0) * 60)) })}
            style={{ width: 64 }}
          />
          hours
        </label>
        <label className="small inline-field" title="Study one thing at a time: your weakest area (Studer)">
          Study focus
          <select value={s.studyFocus} onChange={(e) => void updateSettings({ studyFocus: e.target.value as StudyTopic })}>
            {TOPICS.map((t) => (
              <option key={t} value={t}>
                {TOPIC_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="row plan-form">
        <span className="small">Games that count as training:</span>
        {SPEEDS.map((sp) => (
          <label key={sp} className="check small">
            <input
              type="checkbox"
              checked={s.trainingSpeeds.includes(sp)}
              onChange={(e) =>
                void updateSettings({ trainingSpeeds: e.target.checked ? [...s.trainingSpeeds, sp] : s.trainingSpeeds.filter((x) => x !== sp) })
              }
            />
            {sp}
          </label>
        ))}
      </div>
    </div>
  );
}
