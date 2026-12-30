/**
 * The Plan tab, planning first: today's slots from your week plan (Studer: write down the day, the
 * time, the third and the exact task beforehand), your games (the next session by your stop rule, then
 * the 2–3 games from each session worth reviewing) and the stop rule. Then how it went: your training
 * time against Noël Studer's 1/3 rule (tactics, your games, study; openings at most a third) for
 * today, this week, last week or the last 30 days, your days, the weekly look back, and time logged by
 * hand for what happens away from the app. Time in the app is recorded as you use it (services/activity).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid } from '../db/db';
import { updateSettings, useSettings, type PlanSlot } from '../db/settings';
import { useNow } from '../hooks';
import { behind, behindTargets, dayTargets, fmtDuration, gameDurationMs, minutesADay, periodBounds, planTotals, SPEEDS, THIRD_LABEL, THIRDS, tooMuchOpenings, TOPIC_LABEL, weekCatchUp, weekStart, weekday, type PlanTotals } from '../lib/plan';
import type { Activity, StoredGame, StudyTopic, Third } from '../lib/types';
import { workOn } from '../lib/takeaways';
import { monthName, monthOf, monthOffered } from '../lib/month';
import { useWorkOn, WORK_ON_DAYS } from '../services/mistakes';
import { monthHasData } from '../services/month';
import { UPKEEP_CAP } from '../lib/dayParts';
import { startTurns, TURN_WEEKS, turnAt } from '../lib/studyTurns';
import { logActivity } from '../services/activity';
import { href } from '../router';
import { PageHeader } from '../components/ui';
import { StopRuleCard } from '../components/StopRuleCard';
import { LookBack } from '../components/LookBack';
import { useToday } from '../components/TodayCard';
import { nextEndgameHref, startPuzzlesHref } from '../services/exercises';
import { YourDays } from './PlanDays';
import { ReviewPicks } from '../components/ReviewPicks';
import { toReviewTab } from '../components/NextGameToReview';
import { PICKS_PER_SESSION } from '../lib/gamePicks';
import { AGAIN_FIRST } from '../lib/tacticCards';
import { missedWaiting } from '../services/tactics';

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
/** "Jan 11": the last day of a turn that ends at `t`'s midnight. */
const lastDay = (t: number) => new Date(t - DAY_MS / 2).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const weeks = (n: number) => (n === 1 ? '1 week' : `${n} weeks`);

export function PlanPage() {
  const settings = useSettings();
  const [period, setPeriod] = useState<Period>('today');
  const now = useNow(60_000);
  const { from, to, days } = periodBounds(period, now);
  const activities = useLiveQuery(() => db.activity.where('start').between(from, to, true, false).toArray(), [from, to]);
  const games = useLiveQuery(() => db.games.where('playedAt').between(from, to, true, false).toArray(), [from, to]);
  // This week, for the plan at the top (whatever period the look back below shows).
  const week = weekStart(now);
  const weekActivities = useLiveQuery(() => db.activity.where('start').between(week, week + 7 * DAY_MS, true, false).toArray(), [week]);
  const weekGames = useLiveQuery(() => db.games.where('playedAt').between(week, week + 7 * DAY_MS, true, false).toArray(), [week]);
  if (!settings.loaded || !activities || !games || !weekActivities || !weekGames) return <div className="muted">Loading…</div>;

  const totals = planTotals(activities, games, from, to, settings.trainingSpeeds);
  // Today: what your week plan has for today, by third, else today's share of your weekly hours (over your
  // training days, as Home's Today has it: none on a day off). Longer periods: their share of the week.
  const today = period === 'today' ? dayTargets(settings.planSlots, settings.weeklyMinutes, weekday(now), settings.trainDays) : undefined;
  const planned = !!today?.planned;
  const target = today ? today.total : (settings.weeklyMinutes * 60_000 * days) / 7;
  const thirdTargets = Object.fromEntries(THIRDS.map((t) => [t, today ? today.by[t] : target / 3])) as Record<Third, number>;

  // With nothing planned for today: the third furthest behind this week, to do next.
  const weekTotals = planTotals(weekActivities, weekGames, week, week + 7 * DAY_MS, settings.trainingSpeeds);
  const weekNext = behind(weekTotals, settings.weeklyMinutes * 60_000);

  return (
    <div className="col plan-page" style={{ gap: 16 }}>
      <PageHeader title="Plan" sub="Your training week: a third each for tactics, your games and study." />
      <MonthOffer now={now} seen={settings.monthSeen} />
      <YourPlan
        activities={weekActivities}
        games={weekGames}
        now={now}
        next={
          <>
            <span className="small">
              <b>{THIRD_LABEL[weekNext]}</b> is furthest behind this week.
            </span>{' '}
            <NextAction third={weekNext} focus={settings.studyFocus} toReview={weekTotals.toReview} />
          </>
        }
      />
      <StopRuleCard />
      <ReviewPicks />
      {/* (Exact slots, for the weeks you want them: open while there are some.) */}
      <details className="plan-fold" open={settings.planSlots.length > 0}>
        <summary>
          <b>Set exact times</b> <span className="muted small">· a day, a time, a task</span>
        </summary>
        <WeekPlan
          slots={settings.planSlots}
          activities={weekActivities}
          now={now}
          unplanned={<NextAction third={weekNext} focus={settings.studyFocus} toReview={weekTotals.toReview} />}
          unplannedThird={weekNext}
        />
      </details>
      <details className="plan-fold">
        <summary>
          <b>History</b> <span className="muted small">· how it went, your days, looking back, log time away from the app</span>
        </summary>
      <div className="col" style={{ gap: 16 }}>
      <div className="row plan-back">
        <h2 style={{ margin: 0 }}>How it went</h2>
        <span className="spacer" />
        <div className="segmented" role="group" aria-label="Period">
          {PERIODS.map(([p, label]) => (
            <button key={p} className={`small ${p === period ? 'active' : ''}`} onClick={() => setPeriod(p)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Balance totals={totals} target={target} thirdTargets={thirdTargets} planned={planned} focus={settings.studyFocus} period={period} />
      <YourDays now={now} donut={(p) => <PlanDonut {...p} focus={settings.studyFocus} />} />
      <MonthLink now={now} />
      <LookBack />
      <LogTime focus={settings.studyFocus} />
      </div>
      </details>
    </div>
  );
}

/** Last month, once it's over: offered at the top until you've looked (two weeks at most), then a line in History. */
function MonthOffer({ now, seen }: { now: number; seen?: string }) {
  const month = monthOffered(now, seen);
  const has = useLiveQuery(async () => !!month && (await monthHasData(month)), [month?.id]);
  if (!month || !has) return null;
  return (
    <div className="panel row month-offer">
      <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b>Your {monthName(month)}</b>
        <span className="muted small">What it came to, what changed, and one thing for {monthName(monthOf(now))}.</span>
      </div>
      <a className="btn small" href={href('month')}>
        See it
      </a>
    </div>
  );
}

function MonthLink({ now }: { now: number }) {
  const month = monthOf(now, -1);
  const has = useLiveQuery(() => monthHasData(month), [month.id]);
  if (!has) return null;
  return (
    <a className="small" href={href('month')}>
      Your {monthName(month)}: what it came to ›
    </a>
  );
}

/** A training day's time choices (minutes), as Your plan offers them. */
const DAY_MINUTES = [30, 45, 60, 75, 90, 120];
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * Your plan, from four answers (Adjust): the days you train, the time on a training day, your study focus and the
 * games that count. Tabiya fills in the week, a third each; the week shows as seven days with each one's time, and
 * one line says where it stands: done against planned, and what a day it takes from here (missed days move onto
 * the rest). Exact slots, for weeks you want them, are under Set exact times.
 */
function YourPlan({ activities, games, now, next }: { activities: Activity[]; games: StoredGame[]; now: number; next: ReactNode }) {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const days = s.trainDays?.length ? s.trainDays : [0, 1, 2, 3, 4, 5, 6];
  const perDay = minutesADay(s.weeklyMinutes, s.trainDays);
  const today = weekday(now);
  // Each day's time: what the activity and the games played (at the speeds that count) add up to.
  const doneOn = Array.from({ length: 7 }, () => 0);
  for (const a of activities) doneOn[weekday(a.start)] += a.ms;
  for (const g of games) if (g.source !== 'otb' && s.trainingSpeeds.includes(g.timeClass)) doneOn[weekday(g.playedAt)] += gameDurationMs(g);
  const doneMs = doneOn.reduce((t, x) => t + x, 0);
  const week = weekCatchUp(doneMs, s.weeklyMinutes, today, s.trainDays);
  const setDays = (d: number[]) => {
    const sorted = [...new Set(d)].sort((a, b) => a - b);
    if (!sorted.length) return;
    void updateSettings({ trainDays: sorted.length === 7 ? undefined : sorted, weeklyMinutes: perDay * sorted.length });
  };
  const behindBy = week.plannedMs - doneMs;
  const turn = s.studyTurns && turnAt(s.studyTurns, now);
  return (
    <div className="panel col your-plan" style={{ gap: 10 }}>
      <div className="row" style={{ alignItems: 'center' }}>
        <div className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <span className="kicker">Your plan</span>
          <b className="your-plan-line">
            {days.length === 7 ? 'Every day' : `${days.length} days a week`} · {fmtDuration(perDay * 60_000)} a day
          </b>
          <span className="muted small">
            Study focus: {TOPIC_LABEL[s.studyFocus].toLowerCase()}{turn && ` until ${lastDay(turn.until)}, then ${TOPIC_LABEL[turn.next].toLowerCase()}`} · {s.trainingSpeeds.length ? `${s.trainingSpeeds.join(', ')} games count` : 'no games count'}
          </span>
        </div>
        <button className="small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Done' : 'Adjust'}
        </button>
      </div>
      <div className="plan-week" aria-label="This week">
        {DAY_LETTERS.map((letter, d) => {
          const target = dayTargets(s.planSlots, s.weeklyMinutes, d, s.trainDays).total;
          const met = target > 0 && doneOn[d] >= target * 0.9;
          const rest = target === 0;
          return (
            <div key={d} className="plan-day">
              <i className={`${met ? 'met' : ''} ${rest ? 'rest' : ''} ${d === today ? 'today' : ''} ${d < today && !met && !rest ? 'missed' : ''}`} title={`${DAYS[d]}: ${rest ? 'a rest day' : `${fmtDuration(doneOn[d])} of ${fmtDuration(target)}`}`}>
                {met ? '✓' : rest ? '' : Math.round(target / 60_000)}
              </i>
              <span>{letter}</span>
            </div>
          );
        })}
      </div>
      <div className="small">
        <b>
          This week: {fmtDuration(doneMs)} of {fmtDuration(week.plannedMs)}.
        </b>{' '}
        {behindBy > 60_000 && week.daysLeft > 0 ? (
          <span className="muted">
            About {fmtDuration(week.perDayMs)} a training day from today keeps you on plan: a missed day moves onto the rest of the week, nothing is lost.
          </span>
        ) : behindBy <= 60_000 ? (
          <span className="muted">On plan.</span>
        ) : (
          <span className="muted">The week's training days are done; a new week starts Monday.</span>
        )}
      </div>
      <div className="row your-plan-next" style={{ gap: 8, flexWrap: 'wrap' }}>
        {next}
      </div>
      {open && (
        <div className="col your-plan-form" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 6 }}>
            <span className="kicker">Days you can train</span>
            <div className="row plan-day-pick">
              {DAY_LETTERS.map((letter, d) => (
                <button key={d} className={days.includes(d) ? 'active' : ''} aria-pressed={days.includes(d)} title={DAYS[d]} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>
                  {letter}
                </button>
              ))}
            </div>
          </div>
          <div className="col" style={{ gap: 6 }}>
            <span className="kicker">Time on a training day</span>
            <div className="segmented" role="group" aria-label="Time on a training day">
              {(DAY_MINUTES.includes(perDay) ? DAY_MINUTES : [...DAY_MINUTES, perDay].sort((a, b) => a - b)).map((m) => (
                <button key={m} className={m === perDay ? 'active' : ''} onClick={() => void updateSettings({ weeklyMinutes: m * days.length })}>
                  {m < 60 ? `${m} min` : fmtDuration(m * 60_000)}
                </button>
              ))}
            </div>
          </div>
          <div className="col" style={{ gap: 6 }}>
            <span className="kicker">Study focus</span>
            <div className="row chips-row">
              {TOPICS.map((t) => (
                <button key={t} className={`chip-btn ${s.studyFocus === t ? 'active' : ''}`} title={t === 'openings' ? undefined : 'Study one thing at a time: your weakest area (Studer)'} onClick={() => void updateSettings({ studyFocus: t })}>
                  {TOPIC_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="row turns-row">
              <span className="small">Take turns</span>
              <div className="segmented" role="group" aria-label="Openings, endgames and positional take turns">
                {[0, ...TURN_WEEKS].map((w) => (
                  <button
                    key={w}
                    className={w === (s.studyTurns?.weeks ?? 0) ? 'active' : ''}
                    aria-pressed={w === (s.studyTurns?.weeks ?? 0)}
                    title={w ? `Openings, endgames and positional, ${weeks(w)} each` : 'Your focus stays what you picked'}
                    onClick={() => void updateSettings({ studyFocus: s.studyFocus, studyTurns: w ? startTurns(w, s.studyFocus, now) : undefined })}
                  >
                    {w ? weeks(w) : 'Off'}
                  </button>
                ))}
              </div>
            </div>
            {turn && (
              <span className="muted small">
                {TOPIC_LABEL[turn.topic]} until {lastDay(turn.until)}, then {TOPIC_LABEL[turn.next].toLowerCase()}, then {TOPIC_LABEL[turnAt(s.studyTurns!, turn.until).next].toLowerCase()}. Pick one above to start its turn now.
              </span>
            )}
            {s.studyFocus !== 'openings' && <span className="muted small">Openings still get {UPKEEP_CAP} moves a day after it, the most useful first.</span>}
          </div>
          <div className="col" style={{ gap: 6 }}>
            <span className="kicker">Games that count as training</span>
            <div className="row chips-row">
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  className={`chip-btn ${s.trainingSpeeds.includes(sp) ? 'active' : ''}`}
                  onClick={() => void updateSettings({ trainingSpeeds: s.trainingSpeeds.includes(sp) ? s.trainingSpeeds.filter((x) => x !== sp) : [...s.trainingSpeeds, sp] })}
                >
                  {sp}
                </button>
              ))}
            </div>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Each training day is a third each: tactics, your games and study. Exact times for a day (a slot, a task) are under <b>Set exact times</b>{' '}
            below, and take the place of the day's share.
          </p>
        </div>
      )}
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
      <div className="muted small">{planned ? 'Your time against what you planned for today in your week.' : 'A third each: tactics, your games and study.'}</div>
      <PlanDonut totals={totals} target={target} thirdTargets={thirdTargets} planned={planned} focus={focus} when={when} />
      {totals.toReview.length > UNREVIEWED_WARN && (
        <div className="note warn-note">
          ⚠ <b>{totals.toReview.length} picked games</b> {when} aren't reviewed yet. Review them before you play more: the quick review
          takes about 5 minutes each.
        </div>
      )}
      {tooMuchOpenings(totals) && (
        <div className="note warn-note">
          ⚠ Openings took <b>{Math.round(openingsShare * 100)}%</b> of your training {when}. Studer keeps them to a third at most — most opening
          work comes out of analyzing your own games, and tactics and your games move the needle more.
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
      <MistakesFocus focus={focus} />
    </div>
  );
}

/** Mistakes in a topic of study before it's suggested. */
const WORK_ON_MIN = 5;

/**
 * What your games say to study: the last 30 days' mistakes by the part of your training they belong to (told by the
 * app, services/mistakes), and the topic of study with the most of them, with a button to make it your focus.
 */
function MistakesFocus({ focus }: { focus: StudyTopic }) {
  const counts = useWorkOn();
  const w = workOn(counts ?? {}, focus);
  if (!w.parts.length) return null;
  const suggest = w.topic && w.topicMistakes >= WORK_ON_MIN ? w.topic : undefined;
  return (
    <div className="row plan-tags small">
      <span>
        Your mistakes ({WORK_ON_DAYS} days):{' '}
        {w.parts.map(({ part, label, n }, i) => (
          <span key={part}>
            {i > 0 && ' · '}
            <b>{label}</b> <span className="muted">×{n}</span>
          </span>
        ))}
        .
        {suggest && suggest === focus && <span className="muted"> Your study focus, {TOPIC_LABEL[focus].toLowerCase()}, is where most outside tactics are.</span>}
        {suggest && suggest !== focus && (
          <>
            {' '}
            Outside tactics most are in <b>{TOPIC_LABEL[suggest].toLowerCase()}</b>; your study focus is {TOPIC_LABEL[focus].toLowerCase()}.
          </>
        )}
      </span>
      {suggest && suggest !== focus && (
        <>
          <span className="spacer" />
          <button className="small" onClick={() => void updateSettings({ studyFocus: suggest })}>
            Make {TOPIC_LABEL[suggest].toLowerCase()} my focus
          </button>
        </>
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
  /** Striped (in the ring and its swatch): building your openings, beside training them. */
  striped?: boolean;
}

/** The ring's stripes, and a swatch's. */
const STRIPES_ID = 'pd-stripes';
const stripes = (color: string) => `repeating-linear-gradient(45deg, ${color} 0 3px, var(--panel) 3px 5px)`;
/**
 * A hue per third, a shade per part: tactics orange, your games blue, study violet (checked for the
 * dark panel: lightness, contrast and neighboring slices told apart). Each third's own color is its
 * --third-* token; playing is a darker shade of your games' blue, kept next to tactics and reviewing
 * (beside study's violet it would look the same to a colorblind reader).
 */
const PART_COLOR: Record<string, string> = {
  tactics: 'var(--third-tactics)',
  playing: '#2d74ca',
  reviewing: 'var(--third-games)',
  openings: 'var(--third-study)',
  endgames: '#bb88cb',
  positional: '#9b4e8d',
  other: '#db7c91',
};

/** Where on the ring (0 = the top, clockwise; a share of the whole). */
function arcPath(a0: number, a1: number, R: number, r: number): string {
  const pt = (rad: number, f: number) => `${(rad * Math.sin(f * 2 * Math.PI)).toFixed(2)},${(-rad * Math.cos(f * 2 * Math.PI)).toFixed(2)}`;
  const large = a1 - a0 > 0.5 ? 1 : 0;
  return `M${pt(R, a0)} A${R},${R} 0 ${large} 1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${large} 0 ${pt(r, a0)} Z`;
}

/** The ring's size, and the room between it and the labels beside it (for the lines to them). */
const RING = { R: 84, r: 56, gap: 46 };
/** Narrower than this, the labels go under the ring. */
const SIDE_LABELS_MIN = 560;

/**
 * The period's training as a ring: tactics, your games (playing, reviewing) and study (openings,
 * endgames, positional play, other), each slice its share of the time. Each third is labeled on the
 * chart, beside its slices (under the ring on a narrow screen): its time against its target, its
 * parts, and what to do about it. The ticks on the ring are where each third would end if they were
 * even (or as planned today). Pointing at a slice or a label picks it out.
 */
export function PlanDonut({ totals, target, thirdTargets, planned, focus, when }: { totals: PlanTotals; target: number; thirdTargets: Record<Third, number>; planned: boolean; focus: StudyTopic; when: string }) {
  const [hot, setHot] = useState<string | undefined>();
  const box = useRef<HTMLDivElement>(null);
  const calls = useRef<Partial<Record<Third, HTMLDivElement | null>>>({});
  const [width, setWidth] = useState(0);
  const [heights, setHeights] = useState<Record<Third, number> | undefined>();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // The labels' heights (they wrap), to lay them out beside the ring without overlapping.
  useLayoutEffect(() => {
    const h = Object.fromEntries(THIRDS.map((t) => [t, calls.current[t]?.offsetHeight ?? 0])) as Record<Third, number>;
    if (!heights || THIRDS.some((t) => heights[t] !== h[t])) setHeights(h);
  });

  const raw: Omit<Part, 'color'>[] = [
    { id: 'tactics', third: 'tactics', label: 'Tactics', ms: totals.by.tactics },
    { id: 'playing', third: 'games', label: 'Playing', ms: totals.playing },
    { id: 'reviewing', third: 'games', label: 'Reviewing', ms: totals.reviewing },
    // Openings: training them (Learn, Review, Drill, model games), and building them in the builder.
    ...TOPICS.flatMap((x): Omit<Part, 'color'>[] =>
      x === 'openings'
        ? [
            { id: 'openings', third: 'study', label: 'Openings: train', ms: totals.topics.openings - totals.build },
            { id: 'build', third: 'study', label: 'Openings: build', ms: totals.build, striped: true },
          ]
        : [{ id: x, third: 'study', label: TOPIC_LABEL[x], ms: totals.topics[x] }],
    ),
  ];
  const parts: Part[] = raw.map((x) => ({ ...x, color: PART_COLOR[x.id] ?? PART_COLOR.openings }));
  const fill = (x: Part) => (x.striped ? `url(#${STRIPES_ID})` : x.color);
  const sum = parts.reduce((t, x) => t + x.ms, 0);
  const isOn = (x: Part) => hot === x.id || hot === x.third;
  const { R, r } = RING;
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
  const ends = targetSum ? [thirdTargets.tactics / targetSum, (thirdTargets.tactics + thirdTargets.games) / targetSum] : [1 / 3, 2 / 3];
  const marks = targetSum ? ends.filter((f) => f > 0 && f < 1) : [];
  // Each third's place on the ring: the middle of its slices (or of where it would be, with no time yet).
  const spans = THIRDS.map((t, i) => {
    const own = slices.filter((x) => x.third === t);
    if (sum && own.length) return { third: t, a0: own[0].a0, a1: own[own.length - 1].a1, empty: false };
    const before = sum ? slices.filter((x) => THIRDS.indexOf(x.third) < i).reduce((a, x) => Math.max(a, x.a1), 0) : [0, ...ends][i];
    const after = sum ? before : [...ends, 1][i];
    return { third: t, a0: before, a1: after, empty: true };
  });

  const hotPart = parts.find((x) => x.id === hot);
  const hotThird = THIRDS.find((t) => t === hot);
  const centre = hotPart ? { name: hotPart.label, ms: hotPart.ms } : hotThird ? { name: THIRD_LABEL[hotThird], ms: totals.by[hotThird] } : undefined;
  const share = (ms: number) => (sum ? `${Math.round((100 * ms) / sum)}%` : '');
  const hover = (id: string) => ({ onPointerEnter: () => setHot(id), onPointerLeave: () => setHot(undefined) });
  const tick = (f: number) => {
    const a = f * 2 * Math.PI;
    const p = (rad: number) => ({ x: rad * Math.sin(a), y: -rad * Math.cos(a) });
    const [i, o] = [p(r - 6), p(R + 6)];
    return { x1: i.x, y1: i.y, x2: o.x, y2: o.y };
  };

  // Beside the ring when there's room: each third's label on its side, lined up with its slices.
  const callW = Math.min(270, Math.floor((width - 2 * R) / 2 - RING.gap));
  const beside = width >= SIDE_LABELS_MIN && callW >= 150 && !!heights;
  const cx = width / 2;
  let H = 2 * R + 28;
  let cy = H / 2;
  const placed: Partial<Record<Third, { left: number; top: number; right: boolean; a0: number; a1: number; empty: boolean }>> = {};
  if (beside) {
    const items = spans.map((s) => {
      const mid = (s.a0 + s.a1) / 2;
      const a = mid * 2 * Math.PI;
      return { ...s, mid, right: Math.sin(a) > 0, flex: Math.abs(Math.sin(a)) < 0.25, want: -Math.cos(a) * (R + 10), h: heights![s.third] };
    });
    // A label near the top or the bottom of the ring goes to the side with fewer.
    for (const x of items.filter((i) => i.flex)) {
      const n = (side: boolean) => items.filter((i) => i !== x && (!i.flex || items.indexOf(i) < items.indexOf(x)) && i.right === side).length;
      x.right = n(true) <= n(false);
    }
    // A big third lines up with the middle of its part on the label's side (2/3 of the ring for your
    // games: the right-hand half of it, not the bottom).
    for (const x of items) {
      const [lo, hi] = x.right ? [Math.max(x.a0, 0), Math.min(x.a1, 0.5)] : [Math.max(x.a0, 0.5), Math.min(x.a1, 1)];
      if (hi > lo) x.want = -Math.cos(((lo + hi) / 2) * 2 * Math.PI) * (R + 10);
    }
    const GAP = 14;
    for (const side of [true, false]) {
      const list = items.filter((x) => x.right === side);
      H = Math.max(H, list.reduce((t, x) => t + x.h, 0) + GAP * (list.length - 1) + 8);
    }
    cy = H / 2;
    for (const side of [true, false]) {
      // Top to bottom by where their slices are, then pushed apart (down, and back up at the bottom).
      const list = items.filter((x) => x.right === side).sort((a, b) => a.want - b.want);
      const top = list.map((x) => cy + x.want - 11);
      for (let i = 0; i < list.length; i++) top[i] = Math.max(top[i], i ? top[i - 1] + list[i - 1].h + GAP : 0);
      for (let i = list.length - 1; i >= 0; i--) top[i] = Math.max(0, Math.min(top[i], (i < list.length - 1 ? top[i + 1] - GAP : H) - list[i].h));
      list.forEach((x, i) => {
        placed[x.third] = { left: side ? cx + R + RING.gap : cx - R - RING.gap - callW, top: top[i], right: side, a0: x.a0, a1: x.a1, empty: x.empty };
      });
    }
  }
  const leader = (t: Third) => {
    const p = placed[t]!;
    const y = p.top + 11;
    const edge = p.right ? p.left - 6 : p.left + callW + 6;
    const knee = cx + (p.right ? 1 : -1) * (R + 18);
    // From the point of the third's slices nearest its label (kept off the ends), so the line never
    // runs behind the ring.
    const m = Math.min(0.02, (p.a1 - p.a0) / 4);
    let ax = 0;
    let ay = -1;
    let d = Infinity;
    for (let k = 0; k <= 90; k++) {
      const a = (p.a0 + m + ((p.a1 - p.a0 - 2 * m) * k) / 90) * 2 * Math.PI;
      const dist = Math.hypot(cx + Math.sin(a) * (R + 12) - knee, cy - Math.cos(a) * (R + 12) - y);
      if (dist < d) [d, ax, ay] = [dist, Math.sin(a), -Math.cos(a)];
    }
    const x0 = cx + ax * (R + 3);
    const y0 = cy + ay * (R + 3);
    const x1 = cx + ax * (R + 12);
    const y1 = cy + ay * (R + 12);
    return `M${x0.toFixed(1)},${y0.toFixed(1)} L${x1.toFixed(1)},${y1.toFixed(1)} L${knee.toFixed(1)},${y.toFixed(1)} L${edge.toFixed(1)},${y.toFixed(1)}`;
  };

  const ring = (
    <g transform={beside ? `translate(${cx} ${cy})` : undefined}>
      <defs>
        <pattern id={STRIPES_ID} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)">
          <rect width={5} height={5} fill={PART_COLOR.openings} />
          <line x1={0} y1={0} x2={0} y2={5} stroke="var(--panel)" strokeWidth={2} />
        </pattern>
      </defs>
      {!slices.length && <circle r={(R + r) / 2} fill="none" stroke="var(--panel3)" strokeWidth={R - r} />}
      {slices.length === 1 && (
        <circle className={`pd-slice ${isOn(slices[0]) ? 'on' : ''}`} r={(R + r) / 2} fill="none" stroke={fill(slices[0])} strokeWidth={R - r} {...hover(slices[0].id)}>
          <title>{`${slices[0].label}: ${fmtDuration(slices[0].ms)}`}</title>
        </circle>
      )}
      {slices.length > 1 &&
        slices.map((x) => (
          <path key={x.id} className={`pd-slice ${isOn(x) ? 'on' : ''}`} d={arcPath(x.a0, x.a1, R, r)} fill={fill(x)} stroke="var(--panel)" strokeWidth={2} strokeLinejoin="round" {...hover(x.id)}>
            <title>{`${x.label}: ${fmtDuration(x.ms)} (${share(x.ms)})`}</title>
          </path>
        ))}
      {marks.map((f) => (
        <g key={f} className="pd-mark">
          <line {...tick(f)} stroke="var(--panel)" strokeWidth={5} strokeLinecap="round" />
          <line {...tick(f)} stroke="var(--text)" strokeWidth={2} strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
  const centreEl = (
    <div className="pd-centre" style={beside ? { left: cx - r, top: cy - r, width: 2 * r, height: 2 * r } : undefined}>
      {centre ? (
        <>
          <span className="small">{centre.name}</span>
          <b>{fmtDuration(centre.ms)}</b>
          <span className="muted small">{share(centre.ms)}</span>
        </>
      ) : (
        <>
          <b>{fmtDuration(sum)}</b>
          <span className="muted small">
            of {fmtDuration(target)} {when}
          </span>
        </>
      )}
    </div>
  );
  const label = (t: Third) => {
    const own = parts.filter((x) => x.third === t);
    const shown = t === 'study' ? own.filter((x) => x.ms > 0 || x.id === focus) : t === 'games' ? own : [];
    const p = placed[t];
    return (
      <div
        key={t}
        ref={(el) => {
          calls.current[t] = el;
        }}
        className={`pd-call ${p ? (p.right ? 'right' : 'left') : ''} ${hot === t ? 'on' : ''}`}
        style={beside && p ? { left: p.left, top: p.top, width: callW } : beside ? { visibility: 'hidden', width: callW } : undefined}
      >
        <div className="pd-call-head" {...hover(t)}>
          {/* A swatch is a slice: a third of several parts is named here, its parts below carry the colors. */}
          {shown.length === 0 && <span className="pd-swatch" style={{ background: own[0].color }} />}
          <b>{THIRD_LABEL[t]}</b>
          <span className="nowrap">
            <b>{fmtDuration(totals.by[t])}</b> <span className="muted">/ {thirdTargets[t] ? fmtDuration(thirdTargets[t]) : 'not planned'}</span>
          </span>
        </div>
        {shown.length > 0 && (
          <ul className="pd-parts">
            {shown.map((x) => (
              <li key={x.id} className={hot === x.id ? 'on' : ''} {...hover(x.id)}>
                <span className="pd-swatch" style={{ background: x.striped ? stripes(x.color) : x.color }} />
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
  };
  const aria = `${fmtDuration(sum)} ${when}: ${parts
    .filter((x) => x.ms > 0)
    .map((x) => `${x.label} ${fmtDuration(x.ms)}`)
    .join(', ')}`;
  return (
    <div className="col" style={{ gap: 6 }}>
      <div ref={box} className={`plan-donut ${beside ? 'beside' : 'under'} ${hot ? 'hot' : ''}`} style={beside ? { height: H } : undefined}>
        {beside ? (
          <svg className="pd-figure" width={width} height={H} role="img" aria-label={aria}>
            {/* A line from each third's slices to its label (none for a third with no time yet). */}
            {THIRDS.map((t) => placed[t] && !placed[t]!.empty && <path key={t} className={`pd-leader ${hot === t ? 'on' : ''}`} d={leader(t)} fill="none" />)}
            {ring}
          </svg>
        ) : (
          <div className="pd-chart">
            <svg viewBox={`${-R - 8} ${-R - 8} ${2 * R + 16} ${2 * R + 16}`} role="img" aria-label={aria}>
              {ring}
            </svg>
            {centreEl}
          </div>
        )}
        {beside && centreEl}
        <div className="pd-calls">{THIRDS.map(label)}</div>
      </div>
      {marks.length > 0 && <div className="muted small pd-note">The white ticks: where each third would end {planned ? 'as planned' : 'if they were even'}.</div>}
    </div>
  );
}

/** More picked games than one session's waiting to be reviewed (this period) bring up a warning. */
const UNREVIEWED_WARN = PICKS_PER_SESSION;

const reviewHref = (id: string) => href(`games/${encodeURIComponent(id)}`);

/**
 * How many of the period's picked games you've reviewed (2–3 a session worth it, lib/gamePicks; the
 * goal is all of those, not every game) and the next one to do.
 */
function ReviewedGames({ totals, when }: { totals: PlanTotals; when: string }) {
  const { gamesPlayed, picked, toReview } = totals;
  if (!gamesPlayed) return <div>No training games {when}.</div>;
  const played = `${gamesPlayed} game${gamesPlayed === 1 ? '' : 's'} played`;
  if (!picked) return <div className="plan-reviewed">{played}, none picked to review</div>;
  return (
    <div className="plan-reviewed">
      {toReview.length ? (
        <>
          <b>
            {picked - toReview.length} of {picked}
          </b>{' '}
          picked reviewed ({played}) ·{' '}
          <a href={reviewHref(toReview[0])} onClick={toReviewTab} title="Your latest picked game that isn't reviewed yet">
            review the latest →
          </a>
        </>
      ) : (
        <b className="good-text">
          ✓ All {picked} picked reviewed ({played})
        </b>
      )}
    </div>
  );
}

function NextAction({ third, focus, toReview }: { third: Third; focus: StudyTopic; toReview: string[] }) {
  const missed = useLiveQuery(missedWaiting, []) ?? 0;
  if (third === 'tactics')
    return (
      <a className="btn small" href={startPuzzlesHref(missed > AGAIN_FIRST)}>
        Do puzzles
      </a>
    );
  if (third === 'games')
    return toReview.length ? (
      <a className="btn small" href={reviewHref(toReview[0])} onClick={toReviewTab}>
        Review your latest pick
      </a>
    ) : (
      <span className="muted small">Nothing picked left to review: play a session, then review its picks</span>
    );
  return focus === 'openings' ? (
    <a className="btn small" href={href('repertoire')}>
      Train your openings
    </a>
  ) : focus === 'endgames' ? (
    <a className="btn small" href={nextEndgameHref()}>
      Practice endgames
    </a>
  ) : (
    <span className="muted small">Study {TOPIC_LABEL[focus].toLowerCase()} — then log the time below</span>
  );
}

/* --------------------------------------------------------------- week plan */

/**
 * Today's slots from your week plan, each started in a tap (Whole week shows and edits all of them).
 * `unplanned`: what to do when nothing is planned for today (the third furthest behind this week).
 */
function WeekPlan({
  slots,
  activities,
  now,
  unplanned,
  unplannedThird,
}: {
  slots: PlanSlot[];
  /** This week's. */
  activities: Activity[];
  now: number;
  unplanned?: ReactNode;
  unplannedThird?: Third;
}) {
  const [adding, setAdding] = useState(false);
  const [whole, setWhole] = useState(false);
  const onlyToday = !whole;
  const w = weekStart(now);
  const today = Math.floor((now - w) / DAY_MS);
  // A slot is done when that day has about as much time in its third (games played count too).
  const dayTotal = (day: number, third: Third) =>
    activities.filter((a) => a.third === third && a.start >= w + day * DAY_MS && a.start < w + (day + 1) * DAY_MS).reduce((s, a) => s + a.ms, 0);
  const sorted = [...slots].filter((s) => !onlyToday || s.day === today).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  const remove = (s: PlanSlot) => {
    if (!window.confirm(`Remove ${DAYS[s.day]} ${s.time} (${THIRD_LABEL[s.third]}, ${s.minutes} min) from your week?`)) return;
    void updateSettings({ planSlots: slots.filter((x) => x.id !== s.id) });
  };
  // Today's slots start their third in a tap (the same places as the Today list on Home).
  const todaySteps = useToday();
  const focus = useSettings().studyFocus;
  const startHref = (third: Third): string | undefined => {
    const step = todaySteps?.find((x) => x.id === third)?.href;
    if (step) return step;
    if (third === 'tactics') return startPuzzlesHref();
    if (third === 'games') return href('games');
    if (focus === 'openings') return href('repertoire');
    if (focus === 'endgames') return nextEndgameHref();
    return undefined;
  };
  const slotDone = (s: (typeof slots)[number]) => s.day <= today && dayTotal(s.day, s.third) >= s.minutes * 60_000 * 0.8;
  // Today's first slot still to do: its Start is the green one.
  const nextUp = sorted.find((s) => s.day === today && !slotDone(s) && startHref(s.third));
  const planned = (onlyToday ? sorted : slots).reduce((s, x) => s + x.minutes, 0);
  return (
    <div className="panel col plan-today" style={{ gap: 8 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>{onlyToday ? `Today, ${DAYS[today]}` : 'Your week'}</h2>
        <span className="muted small">
          {planned ? `${planned} min planned` : onlyToday ? 'Nothing planned for today' : 'Plan the days, times, thirds and exact tasks beforehand'}
        </span>
        <span className="spacer" />
        {/* (At the right end of its row, also when it wraps under the heading on a phone.) */}
        <button className="small ghost" style={{ marginLeft: 'auto' }} onClick={() => setWhole(!whole)}>
          {whole ? 'Just today' : 'Whole week'}
        </button>
      </div>
      {adding && <SlotForm onDone={() => setAdding(false)} slots={slots} defaultDay={onlyToday ? today : 0} />}
      {!sorted.length && !adding && onlyToday && (
        <>
          {unplanned && unplannedThird && (
            <div className="row plan-unplanned">
              <span className="small">
                Furthest behind this week: <b>{THIRD_LABEL[unplannedThird]}</b>
              </span>
              <span className="spacer" />
              {unplanned}
            </div>
          )}
          <p className="muted small" style={{ margin: 0 }}>
            Add a slot for today, or plan your whole week: the day, the time, the third and the exact task.
          </p>
        </>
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
            const done = slotDone(s);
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
                {!done && s.day === today && startHref(s.third) && (
                  <a className={`btn small ${s === nextUp ? 'primary' : ''}`} href={startHref(s.third)}>
                    Start
                  </a>
                )}
                <button className="small ghost plan-slot-x" aria-label="Remove" title="Remove this slot" onClick={() => remove(s)}>
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!adding && (
        <div>
          <button className="small" onClick={() => setAdding(true)}>
            + Add a slot
          </button>
        </div>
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
      <button className="small" onClick={save}>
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
        <button className="small" onClick={save}>
          {saved ? '✓ Logged' : 'Log'}
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- settings */

