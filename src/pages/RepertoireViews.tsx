/**
 * The Repertoire tab's views of a scope, and the overview's scorecard. The tab answers three questions,
 * each with a view of its own and one row on the overview that leads to it:
 *   memory    how well you know your lines (strength bands, the last four weeks, reviews coming up);
 *   coverage  how much of your games stay in your lines to your goal (the gaps);
 *   results   ("In games") how your lines do in your games, and how they'd do at your level.
 * Each row: what it measures, one number with what it's out of, a bar, and a line on what stands out.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useSettings } from '../db/settings';
import { STRENGTH_LABEL, strengthCounts, strengthHistory, type MapLine, type Strength } from '../lib/map';
import { prepStats, verdictOf, type PrepGame } from '../lib/prepPayoff';
import { rangeLabel } from '../lib/gameRange';
import type { Color } from '../lib/chess';
import type { ReviewCard } from '../lib/types';
import { evalOf, ResultsBar } from './PrepPayoff';
import { ORDER, WELL, useWeekGain, Delta, type MapData } from './RepertoireMap';

export type ViewKind = 'overview' | 'memory' | 'coverage' | 'results' | 'tree';
export const VIEWS: { id: ViewKind; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'memory', label: 'Memory' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'results', label: 'In games' },
  { id: 'tree', label: 'Tree' },
];
export const isView = (v: string | null | undefined): v is ViewKind => VIEWS.some((x) => x.id === v);

/** Each view's icon (the scorecard's rows, the tabs): a review cycle, a target, a bar chart. */
const ICON: Record<Exclude<ViewKind, 'overview'>, ReactNode> = {
  memory: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </svg>
  ),
  coverage: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.8" />
      <circle cx="12" cy="12" r="0.9" fill="currentColor" />
    </svg>
  ),
  results: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
      <path d="M5.5 19.5v-6M12 19.5V5M18.5 19.5v-9.5" />
    </svg>
  ),
  // Rings out from the middle: the sunburst.
  tree: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <circle cx="12" cy="12" r="2.6" />
      <path d="M12 6.2a5.8 5.8 0 0 1 5.8 5.8M6.2 12A5.8 5.8 0 0 1 12 6.2" />
      <path d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5M2.5 12A9.5 9.5 0 0 1 9 3M15 21a9.5 9.5 0 0 1-12.4-7.5" />
    </svg>
  ),
};

/** Overview · Memory · Coverage · In games, under the scope picker. */
export function ViewTabs({ view, onChange }: { view: ViewKind; onChange: (v: ViewKind) => void }) {
  return (
    <div className="view-tabs" role="tablist" aria-label="View">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          role="tab"
          aria-selected={view === v.id}
          className={`view-tab ${v.id} ${view === v.id ? 'active' : ''}`}
          onClick={() => onChange(v.id)}
        >
          {v.id !== 'overview' && (
            <span className="view-tab-icon" aria-hidden>
              {ICON[v.id]}
            </span>
          )}
          {v.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The overview's way into the other views: one line, each a link with its icon — what's behind them
 * (how well you know your lines, how much of your games they cover, how they do in your games).
 */
export function DetailLinks({ onView }: { onView: (v: ViewKind) => void }) {
  const what: Record<Exclude<ViewKind, 'overview'>, string> = {
    memory: 'how well you know each line',
    coverage: 'how much of your games they cover',
    results: 'results and how your prep ends',
    tree: 'your lines as rings, with the transpositions',
  };
  return (
    <div className="panel col detail-links" role="navigation" aria-label="Details">
      <h2 style={{ margin: 0 }}>Details</h2>
      {VIEWS.filter((v) => v.id !== 'overview').map((v) => (
        <button key={v.id} className={`detail-link ${v.id}`} onClick={() => onView(v.id)}>
          <span className="view-tab-icon" aria-hidden>
            {ICON[v.id as Exclude<ViewKind, 'overview'>]}
          </span>
          <span className="detail-link-text">
            <b>{v.label}</b> <span className="muted small">{what[v.id as Exclude<ViewKind, 'overview'>]}</span>
          </span>
          <span className="detail-link-go" aria-hidden>
            ›
          </span>
        </button>
      ))}
    </div>
  );
}

/** A thin bar of segments (spans, so it can sit inside a button). */
function MiniBar({ segs }: { segs: { cls: string; grow: number; title: string }[] }) {
  return (
    <span className="str-bar mini-bar" aria-hidden>
      {segs
        .filter((s) => s.grow > 0)
        .map((s) => (
          <span key={s.cls} className={`str-seg ${s.cls}`} style={{ flexGrow: s.grow }} title={s.title} />
        ))}
    </span>
  );
}

function ScoreRow({
  kind,
  value,
  text,
  extra,
  bar,
  note,
  onClick,
}: {
  kind: Exclude<ViewKind, 'overview'>;
  value: ReactNode;
  text: ReactNode;
  extra?: ReactNode;
  bar?: ReactNode;
  note?: ReactNode;
  onClick: () => void;
}) {
  const label = VIEWS.find((v) => v.id === kind)!.label;
  return (
    <button className={`score-row ${kind}`} onClick={onClick} title={`Open ${label}`}>
      <span className="score-icon" aria-hidden>
        {ICON[kind]}
      </span>
      <span className="score-body">
        <span className="score-label">{label}</span>
        <span className="score-line">
          <b className="score-value">{value}</b> <span className="score-text">{text}</span>
          {extra}
        </span>
        {bar}
        {note && <span className="score-note">{note}</span>}
      </span>
      <span className="score-chev" aria-hidden>
        ›
      </span>
    </button>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const DAY = 86_400_000;

/**
 * The overview's three rows — Memory, Coverage, In games — each leading to its view. `games`: the
 * scope's games in your lines (the Games tab's period); `gaps`: how many gaps the coverage run found.
 */
export function Scorecard({ data, games, gaps, onView }: { data: MapData; games?: PrepGame[]; gaps?: number; onView: (v: ViewKind) => void }) {
  const { gameRange } = useSettings();
  const lines = data.allLines;
  const counts = strengthCounts(lines);
  const well = WELL.reduce((a, k) => a + counts[k], 0);
  const week = useWeekGain(data);
  const u = data.uncovered;
  const covered = u ? Math.max(0, 1 - u.share - (u.rare ?? 0)) : undefined;
  const stats = useMemo(() => (games ? prepStats(games, evalOf) : undefined), [games]);
  const verdict = stats && verdictOf(stats);
  const weak = [counts.lapsed > 0 && `${counts.lapsed} missed last time`, counts.new > 0 && `${counts.new} not learned yet`].filter(Boolean).join(' · ');

  return (
    <div className="panel scorecard" role="list">
      <ScoreRow
        kind="memory"
        value={`${well} of ${lines.length}`}
        text="lines known well"
        bar={<MiniBar segs={ORDER.map((k) => ({ cls: `str-${k}`, grow: counts[k], title: `${STRENGTH_LABEL[k]}: ${counts[k]}` }))} />}
        note={
          <>
            {week ? <Delta n={week} what="this week" title="Lines known well now, against a week ago" /> : null}
            {week && (weak || lines.length) ? ' · ' : ''}
            {weak || (lines.length ? 'every line known well' : '')}
          </>
        }
        onClick={() => onView('memory')}
      />
      <ScoreRow
        kind="coverage"
        value={covered !== undefined ? pct(covered) : '—'}
        text={covered !== undefined ? 'of your games stay in your lines' : 'not measured yet'}
        bar={
          u && (
            <MiniBar
              segs={[
                ...ORDER.map((k) => ({ cls: `str-${k}`, grow: data.overall[k], title: `${STRENGTH_LABEL[k]}: ${pct(data.overall[k])}` })),
                { cls: 'str-uncovered', grow: u.share, title: `Gaps: ${pct(u.share)}` },
                { cls: 'str-rare', grow: u.rare ?? 0, title: `Rare sidelines: ${pct(u.rare ?? 0)}` },
              ]}
            />
          )
        }
        note={
          u ? (
            <>
              Goal 1 in {u.oneInN} games ·{' '}
              {gaps ? (
                <>
                  <b className="warn-text">{gaps}</b> gap{gaps === 1 ? '' : 's'} to fill
                </>
              ) : (
                <b className="good-text">✓ no gaps</b>
              )}
            </>
          ) : (
            'Run Coverage to see how often your games leave your lines.'
          )
        }
        onClick={() => onView('coverage')}
      />
      <ScoreRow
        kind="results"
        value={stats?.games ? String(stats.games) : '—'}
        text={
          stats?.games ? (
            <>
              game{stats.games === 1 ? '' : 's'}: <b>{stats.wdl.won}</b> won, <b>{stats.wdl.drawn}</b> drawn, <b>{stats.wdl.lost}</b> lost
            </>
          ) : (
            `no games in these lines (${rangeLabel(gameRange).toLowerCase()})`
          )
        }
        bar={!!stats?.games && <ResultsBar wdl={stats.wdl} color={data.scope?.color ?? 'white'} />}
        note={
          stats?.games ? (
            <>
              Prep lasts to move {Math.ceil(stats.avgBookPlies / 2) || 1} on average
              {stats.byKind['you-deviated'] > 0 && (
                <>
                  {' '}
                  · you forgot it in <b className="warn-text">{stats.byKind['you-deviated']}</b>
                </>
              )}
              {verdict && verdict.act !== 'drill' && <span className={`verdict-inline ${verdict.tone}`}> · {verdict.text}</span>}
            </>
          ) : undefined
        }
        onClick={() => onView('results')}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ charts */

const shortDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * Your lines by strength at the end of each of the last four weeks' days, as stacked columns (known
 * well at the bottom). Tap or hover a day for its numbers; today's show until you do.
 */
export function StrengthHistory({ lines, color, today, days = 28 }: { lines: readonly MapLine[]; color: Color; today: number; days?: number }) {
  const settings = useSettings();
  const logs = useLiveQuery(() => db.reviewLog.where('color').equals(color).toArray(), [color]);
  const history = useMemo(
    () =>
      logs && lines.length
        ? strengthHistory(lines, logs, { requestRetention: settings.requestRetention, maximumIntervalDays: settings.maxIntervalDays }, days, Date.now(), today)
        : undefined,
    [lines, logs, settings.requestRetention, settings.maxIntervalDays, days, today],
  );
  const [picked, setPicked] = useState<number>();
  if (!history) return null;
  const totals = history.map((d) => ORDER.reduce((a, k) => a + d.counts[k], 0));
  const max = Math.max(1, ...totals);
  const shown = picked ?? history.length - 1;
  const day = history[shown];
  const wellThen = WELL.reduce((a, k) => a + day.counts[k], 0);
  // Bottom to top: the strongest first, so "known well" grows from the baseline.
  const stack: Strength[] = ORDER;
  return (
    <div className="chart" onMouseLeave={() => setPicked(undefined)}>
      <div className="chart-title">
        Your lines, last {Math.round(days / 7)} weeks
        <span className="chart-max">{max} lines</span>
      </div>
      <div className="history-plot" role="img" aria-label={`Lines known well: ${WELL.reduce((a, k) => a + history[0].counts[k], 0)} ${days} days ago, ${WELL.reduce((a, k) => a + history[history.length - 1].counts[k], 0)} today`}>
        {history.map((d, i) => (
          <button
            key={d.day}
            className={`history-col ${i === shown ? 'picked' : ''}`}
            onMouseEnter={() => setPicked(i)}
            onFocus={() => setPicked(i)}
            onClick={() => setPicked(i)}
            aria-label={shortDate(d.day)}
          >
            <span className="history-stack" style={{ height: `${(100 * totals[i]) / max}%` }}>
              {stack
                .filter((k) => d.counts[k] > 0)
                .map((k) => (
                  <span key={k} className={`str-seg str-${k}`} style={{ flexGrow: d.counts[k] }} />
                ))}
            </span>
          </button>
        ))}
      </div>
      <div className="chart-axis">
        <span>{shortDate(history[0].day)}</span>
        <span>Today</span>
      </div>
      <div className="chart-readout small">
        <b>{shown === history.length - 1 ? 'Today' : shortDate(day.day)}</b>: <b>{wellThen}</b> known well
        {ORDER.filter((k) => !WELL.includes(k) && day.counts[k] > 0).map((k) => (
          <span key={k}>
            {' '}
            · {day.counts[k]} {STRENGTH_LABEL[k].toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Reviews coming up: how many of the scope's learned moves fall due on each of the next two weeks'
 * days (today: everything due by the end of the day, overdue too). Tap a day for its count.
 */
export function DueForecast({ cards, today, days = 14 }: { cards: readonly ReviewCard[]; today: number; days?: number }) {
  const [picked, setPicked] = useState<number>();
  const perDay = useMemo(() => {
    const out = Array.from({ length: days }, () => 0);
    for (const c of cards) {
      if (c.state === 0) continue;
      const d = Math.max(0, Math.floor((c.due - today) / DAY));
      if (d < days) out[d]++;
    }
    return out;
  }, [cards, today, days]);
  const max = Math.max(1, ...perDay);
  const shown = picked ?? 0;
  const total = perDay.reduce((a, n) => a + n, 0);
  const label = (i: number) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(today + i * DAY).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
  return (
    <div className="chart" onMouseLeave={() => setPicked(undefined)}>
      <div className="chart-title">
        Reviews due, next {Math.round(days / 7)} weeks
        <span className="chart-max">{total} moves</span>
      </div>
      <div className="due-plot" role="img" aria-label={`${perDay[0]} moves due today, ${total} in the next ${days} days`}>
        {perDay.map((n, i) => (
          <button
            key={i}
            className={`due-col ${i === shown ? 'picked' : ''}`}
            onMouseEnter={() => setPicked(i)}
            onFocus={() => setPicked(i)}
            onClick={() => setPicked(i)}
            aria-label={`${label(i)}: ${n}`}
          >
            <span className="due-bar" style={{ height: n ? `max(3px, ${(100 * n) / max}%)` : 0 }} />
          </button>
        ))}
      </div>
      <div className="chart-axis">
        <span>Today</span>
        <span>{label(days - 1)}</span>
      </div>
      <div className="chart-readout small">
        <b>{label(shown)}</b>: <b>{perDay[shown]}</b> move{perDay[shown] === 1 ? '' : 's'} due
      </div>
    </div>
  );
}
