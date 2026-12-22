import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { placeOf, summarizeUsage, USAGE_DAYS, usageText, usageTime } from '../lib/usage';

/**
 * Settings → Data: what you use, the last 30 days (lib/usage): time per page, the days you used Tabiya, and how
 * many reviews and puzzles. Copy puts it on the clipboard as plain text (page names, minutes and counts, nothing
 * personal) for you to share; nothing is sent anywhere.
 */
export function UsagePanel() {
  const [copied, setCopied] = useState<string | null>(null);
  const summary = useLiveQuery(async () => {
    const now = Date.now();
    const from = now - USAGE_DAYS * 86_400_000;
    const [activity, reviews, puzzles, gamesReviewed] = await Promise.all([
      db.activity.where('start').aboveOrEqual(from).toArray(),
      db.reviewLog.where('reviewedAt').aboveOrEqual(from).toArray(),
      db.puzzleLog.where('startedAt').aboveOrEqual(from).toArray(),
      db.games.filter((g) => (g.reviewedAt ?? 0) >= from).count(),
    ]);
    // Only what the summary reads: page, time, counts (not a note, nor the game a visit was about).
    return summarizeUsage({
      activity: activity.map(({ third, topic, what, start, ms }) => ({ third, topic, what, start, ms })),
      reviews: reviews.map(({ reviewedAt, rating }) => ({ reviewedAt, rating })),
      puzzles: puzzles.map(({ startedAt, win, review, level }) => ({ startedAt, win, review, level })),
      gamesReviewed,
      now,
    });
  }, []);
  if (!summary) return null;
  const copy = async () => {
    const text = usageText(summary);
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied. Only page names, minutes and counts.');
    } catch {
      setCopied('Couldn’t reach the clipboard: select the text under “The text” and copy it.');
    }
    setTimeout(() => setCopied(null), 4000);
  };
  const top = summary.places.slice(0, 8);
  return (
    <div className="col usage" id="set-usage">
      <div className="row">
        <h3 style={{ margin: 0 }}>What you use</h3>
        <span className="muted small">the last {summary.days} days</span>
        <span className="spacer" />
        <button className="small" onClick={() => void copy()}>
          Copy
        </button>
      </div>
      {copied && <div className="muted small">{copied}</div>}
      <div className="muted small">
        {summary.daysUsed} of {summary.days} days used · {usageTime(summary.totalMs)} in all · {summary.reviews.n} opening moves trained ·{' '}
        {summary.puzzles.n} puzzles · {summary.gamesReviewed} games reviewed
      </div>
      {top.length ? (
        <ol className="usage-list">
          {top.map((p) => (
            <li key={`${p.third}|${p.topic ?? ''}|${p.what}`}>
              <span className="usage-name">
                {p.name} <span className="muted small">· {placeOf(p)}</span>
              </span>
              <span className="usage-bar" aria-hidden>
                <span className={`plan-fill ${p.third}`} style={{ width: `${Math.max(2, (100 * p.ms) / top[0].ms)}%` }} />
              </span>
              <span className="small usage-time">{usageTime(p.ms)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          No time recorded yet.
        </p>
      )}
      <details className="how-it-works small muted">
        <summary>The text</summary>
        <pre className="usage-text">{usageText(summary)}</pre>
      </details>
      <p className="muted small" style={{ margin: 0 }}>
        Only page names, minutes and counts: no usernames, games, opponents or notes. It stays here unless you copy it.
      </p>
    </div>
  );
}
