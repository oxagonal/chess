/**
 * Your month (#/month): what the last whole month came to, once it's over. Three numbers, what changed since the month
 * before, a move you finally got and one that still slips (each on its board), and one thing for the month that's
 * starting. All of it counted from your own data, nothing said about how good it is. `?m=2026-11` shows an earlier one.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { PageProps } from '../App';
import { MiniBoard } from '../components/MiniBoard';
import { Empty, PageHeader } from '../components/ui';
import { updateSettings, useSettings } from '../db/settings';
import { useNow } from '../hooks';
import { PART_LABEL } from '../lib/lessonPart';
import { monthFromId, monthName, monthOf, type NextUp } from '../lib/month';
import { TOPIC_LABEL } from '../lib/plan';
import { href } from '../router';
import { monthData, type MonthData, type MonthMove } from '../services/month';

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

export function MonthPage({ route }: PageProps) {
  const now = useNow(60_000);
  const last = monthOf(now, -1);
  const asked = monthFromId(route.query.get('m'));
  // (One that isn't over has nothing to say yet.)
  const month = asked && asked.to <= now ? asked : last;
  const before = monthOf(month.from, -1);
  const after = monthOf(month.from, 1);
  const settings = useSettings();
  const [read, setRead] = useState<{ id: string; data?: MonthData; failed?: boolean }>();
  useEffect(() => {
    let on = true;
    monthData(month, before).then(
      (data) => on && setRead({ id: month.id, data }),
      () => on && setRead({ id: month.id, failed: true }),
    );
    return () => {
      on = false;
    };
    // (A month is its id.)
  }, [month.id]);
  // Looked at: the Plan tab doesn't offer it any more.
  const seen = settings.loaded && month.id === last.id && settings.monthSeen !== month.id;
  useEffect(() => {
    if (seen) void updateSettings({ monthSeen: month.id });
  }, [seen, month.id]);

  const d = read?.id === month.id ? read.data : undefined;
  const failed = read?.id === month.id && read.failed;
  const compared = d?.changes.some((c) => c.before !== undefined);
  const next = month.id === last.id;
  return (
    <div className="col month-page" style={{ gap: 16 }}>
      <PageHeader title={monthName(month)} back={{ href: href('plan'), label: 'Plan' }} sub={`What the month came to.${next ? ` ${monthName(after)}’s comes on ${day(after.to).replace(' ', '\u00a0')}.` : ''}`} />
      {failed ? (
        <Empty>
          <p>That couldn’t be read. Open the page again to try once more.</p>
        </Empty>
      ) : !d ? (
        <div className="muted">Adding up {monthName(month)}…</div>
      ) : !d.days && !d.reviewed ? (
        <Empty>
          <p>Nothing was recorded in {monthName(month)}.</p>
          <a className="btn" href={href('plan')}>
            Back to your plan
          </a>
        </Empty>
      ) : (
        <div className="col month-parts" style={{ gap: 16 }}>
          <div className="panel month-stats">
            <Stat n={d.days} label={`${d.days === 1 ? 'day' : 'days'}, of ${month.days}`} />
            <Stat n={d.ms < 9.5 * 3_600_000 ? Math.round(d.ms / 360_000) / 10 : Math.round(d.ms / 3_600_000)} label="hours" />
            <Stat n={d.reviewed} label={`${d.reviewed === 1 ? 'game' : 'games'} reviewed`} />
          </div>
          {d.changes.length > 0 && (
            <div className="panel col" style={{ gap: 8 }}>
              <h2 style={{ margin: 0 }}>{compared ? `What changed since ${monthName(before)}` : `At the end of ${monthName(month)}`}</h2>
              <table className="month-changes">
                <tbody>
                  {d.changes.map((c) => (
                    <tr key={c.label}>
                      <th scope="row">{c.label}</th>
                      {compared && (
                        <td className="muted" title={monthName(before)}>
                          {c.before ?? ''}
                        </td>
                      )}
                      <td title={monthName(month)}>
                        <b>{c.after}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(d.got || d.slips) && (
            <div className="panel month-moves">
              {d.got && (
                <Move kicker="The move you finally got" move={d.got}>
                  Missed {times(d.got.missed)}, the last on {day(d.got.lastMiss)}. Right every time since.
                </Move>
              )}
              {d.slips && (
                <Move kicker="The one that still slips" move={d.slips}>
                  Missed {d.slips.missed} of the last {d.slips.of} times.
                </Move>
              )}
            </div>
          )}
          {next && d.next && <Next name={monthName(after)} was={monthName(month)} up={d.next} />}
        </div>
      )}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="month-stat">
      <b>{n.toLocaleString()}</b>
      <span className="muted small">{label}</span>
    </div>
  );
}

function Move({ kicker, move, children }: { kicker: string; move: MonthMove; children: ReactNode }) {
  return (
    <div className="month-move">
      <MiniBoard pos={move.pos} orientation={move.color} lastMove={move.last} size={112} />
      <div className="col" style={{ gap: 4 }}>
        <span className="kicker">{kicker}</span>
        <b className="month-san">{move.name}</b>
        <span className="muted small">{children}</span>
      </div>
    </div>
  );
}

/** One thing for the month that's starting: the study topic your mistakes cost the most in, as your focus. */
function Next({ name, was, up }: { name: string; was: string; up: NextUp }) {
  const focus = useSettings().studyFocus;
  const pts = (x: number | undefined) => (x ?? 0).toFixed(1);
  const { top, topic, points, total } = up;
  const what = topic && TOPIC_LABEL[topic].toLowerCase();
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <h2 style={{ margin: 0 }}>{name}</h2>
      <p style={{ margin: 0 }}>
        {PART_LABEL[top]} cost you the most points in {was}’s games: {pts(points[top])} of {pts(total)}.
        {top === 'tactics' && (topic ? ` In what you study, it was ${what}: ${pts(points[topic as keyof typeof points])}.` : ' They’re a third of your training as it is.')}
      </p>
      {topic &&
        (topic === focus ? (
          <p className="muted small" style={{ margin: 0 }}>
            Your study focus is {what}.
          </p>
        ) : (
          <div>
            <button onClick={() => void updateSettings({ studyFocus: topic })}>Make {what} your study focus</button>
          </div>
        ))}
    </div>
  );
}
