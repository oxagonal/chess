import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { placeOf, summarizeUsage, USAGE_DAYS, usageText, usageTime } from '../lib/usage';
import { buttonRows, buttonText, NEVER_MIN_SEEN, pageLabel, rowLayouts, type ButtonCounts, type ButtonRow } from '../lib/buttonUsage';
import { BUTTONS_PREFIX } from '../services/buttonUsage';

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
      db.games.where('reviewedAt').aboveOrEqual(from).count(),
    ]);
    // Only what the summary reads: page, time, counts (not a note, nor the game a visit was about).
    return summarizeUsage({
      activity: activity.map(({ third, topic, what, start, ms }) => ({ third, topic, what, start, ms })),
      reviews: reviews.filter((l) => l.source !== 'game').map(({ reviewedAt, rating }) => ({ reviewedAt, rating })),
      puzzles: puzzles.map(({ startedAt, win, review, level }) => ({ startedAt, win, review, level })),
      gamesReviewed,
      now,
    });
  }, []);
  // The buttons, from every device's own row (counted as you use the app: services/buttonUsage).
  const buttons = useLiveQuery(async () => {
    const rows = await db.kv.where('key').startsWith(BUTTONS_PREFIX).toArray();
    const devices = rows.map((r) => r.value as { since?: number; days?: ButtonCounts });
    const since = Math.min(...devices.map((d) => d.since ?? Date.now()));
    return { rows: buttonRows(devices.map((d) => d.days ?? {}), Date.now(), USAGE_DAYS), since: devices.length ? since : undefined };
  }, []);
  if (!summary) return null;
  const allText = () => `${usageText(summary)}${buttons ? `\n\n${buttonText(buttons.rows, buttons.since)}` : ''}`;
  const copy = async () => {
    const text = allText();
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
      {buttons && <ButtonLists rows={buttons.rows} />}
      <details className="how-it-works small muted">
        <summary>The text</summary>
        <pre className="usage-text">{allText()}</pre>
      </details>
      <p className="muted small" style={{ margin: 0 }}>
        Only page names, button words, minutes and counts: no usernames, games, opponents or notes. It stays here unless you copy it.
      </p>
    </div>
  );
}

/** The buttons you press most, and the ones shown often that you never press (each with its page). */
function ButtonLists({ rows }: { rows: readonly ButtonRow[] }) {
  const pressed = rows.filter((r) => r.pressed > 0).slice(0, 8);
  const never = rows.filter((r) => r.pressed === 0 && r.seen >= NEVER_MIN_SEEN).sort((a, b) => b.seen - a.seen).slice(0, 8);
  if (!rows.length) return <p className="muted small" style={{ margin: 0 }}>Buttons: counting starts now, as you use the app.</p>;
  const item = (r: ButtonRow) => (
    <li key={`${r.page}|${r.words}`} title={rowLayouts(r).trim() || undefined}>
      <span className="usage-name">
        {r.words} <span className="muted small">· {pageLabel(r.page)}</span>
      </span>
      <span className="small usage-time">
        {r.seen ? `${r.pressed} of ${r.seen}` : r.pressed}
      </span>
    </li>
  );
  return (
    <div className="col" style={{ gap: 4 }}>
      <b className="small">Buttons you press most</b>
      <span className="muted small">Presses, of the visits to the page on which the button was on screen.</span>
      {pressed.length ? <ol className="usage-list">{pressed.map(item)}</ol> : <span className="muted small">None pressed yet.</span>}
      <b className="small">Shown {NEVER_MIN_SEEN}+ times, never pressed</b>
      {never.length ? <ol className="usage-list">{never.map(item)}</ol> : <span className="muted small">None yet.</span>}
    </div>
  );
}
