import { useEffect, useState } from 'react';
import { updateSettings, useSettings } from '../db/settings';
import { normalRule, type StopRule } from '../lib/stopRule';
import { useSyncStatus } from '../services/cloudSync';
import { publishStopRule, stopCheckLink, stopCheckQuery, stopRuleDoc } from '../services/stopCheck';
import { href } from '../router';
import { checkWatch, STALE_MS, startWatch, stopWatch, testWatch, updateWatch, watchId, watchStatus, watchSupport, type WatchStatus } from '../services/stopWatch';
import { useWatchHealth } from '../hooks';
import { friendlyError } from '../lib/friendlyError';
import { StopLock } from './StopLock';

/** "Lock the Chess.com app", or both apps, by your usernames. */
const lockLabel = (apps: string) => `Lock the ${apps} app${apps.includes(' and ') ? 's' : ''}`;

/**
 * Your stop rule (Noël Studer: decide before you start how many games you'll play, and when a
 * session is over), and the phone check that holds you to it: an iPhone Shortcuts automation that
 * runs when you open the Chess.com app, asks /api/stop, and sends you back to the Home Screen when
 * it's time to stop. With sync on, the check reads the rule from a copy Tabiya keeps up to date in
 * your account, so changing it here is enough.
 */
export function StopRuleCard() {
  const s = useSettings();
  const sync = useSyncStatus();
  const rule = normalRule(s.stopRule);
  const [showSetup, setShowSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const doc = JSON.stringify(stopRuleDoc(s));
  // The copy the check reads, in your account (its key). (A link from when sync went through a GitHub gist:
  // the account's copy is made by itself.)
  const published = s.stopKey || s.stopGist;
  // Keep the check's copy up to date (from any device with sync), a moment after a change.
  useEffect(() => {
    if (!s.loaded || !sync.connected || !published) return;
    const t = setTimeout(() => {
      publishStopRule(s).then(
        () => setError(undefined),
        (e: Error) => setError(friendlyError(e, 'Tabiya’s server')),
      );
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, sync.connected, published, s.loaded]);
  if (!s.loaded) return null;

  const set = (patch: Partial<StopRule>) => void updateSettings({ stopRule: { ...rule, ...patch } });
  const num = (key: 'games' | 'losses' | 'drop', label: string, after: string, title: string) => (
    <label className="inline-field small" title={title}>
      {label}
      <input
        type="number"
        min={0}
        step={key === 'drop' ? 10 : 1}
        value={rule[key]}
        onChange={(e) => set({ [key]: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
        style={{ width: 62 }}
      />
      {after}
    </label>
  );
  const names = !!(s.chesscomUsername.trim() || s.lichessUsername.trim());
  // The apps your games are played in (the rule counts both sites' games together).
  const apps = [s.chesscomUsername.trim() && 'Chess.com', s.lichessUsername.trim() && 'Lichess'].filter(Boolean).join(' and ') || 'Chess.com';
  const link = stopCheckLink(s, sync);
  const setUp = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await publishStopRule(s, { create: true });
    } catch (e) {
      setError(friendlyError(e, 'Tabiya’s server'));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy the link:', link);
    }
  };

  return (
    <div className="panel col stop-rule" id="stop-rule" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Stop rule</h3>
      <div className="row" style={{ gap: '8px 18px', flexWrap: 'wrap' }}>
        {num('games', 'Stop after', 'games', 'Games in one session (0 = no limit)')}
        {num('losses', 'or', 'losses in a row', 'Losses in a row (0 = off)')}
        {/* (A rating drop as a reason to stop: not offered while ratings are hidden.) */}
        {(!s.hideRatings || rule.drop > 0) && num('drop', 'or', 'points down', 'Rating points below where the session started, at the speed you are playing (0 = off)')}
        <label className="check small">
          <input type="checkbox" checked={rule.onTime} onChange={(e) => set({ onTime: e.target.checked })} />
          or a loss on time
        </label>
      </div>
      <WhilePlaying query={stopCheckQuery(s, sync)} chesscom={!!s.chesscomUsername.trim()} apps={apps} />
      <p className="muted small lead" style={{ margin: 0 }}>
        Games less than 45 minutes apart count as one session. Set a number to 0 to turn it off. Home will tell you when you hit
        your rule, and your phone can check every time you open {apps.replace(' and ', ' or ')}.{' '}
        <button className="linklike small" onClick={() => setShowSetup(!showSetup)} aria-expanded={showSetup}>
          {showSetup ? 'Hide the phone check' : 'Set up the phone check'}
        </button>
      </p>
      {showSetup && (
        <div className="col stop-setup" style={{ gap: 8 }}>
          {!names && (
            <div className="note small">
              Add your Chess.com or Lichess username in <a href={href('settings')}>Settings</a> first, so it knows whose games to look at.
            </div>
          )}
          {s.stopGist && s.stopKey && (
            <div className="note small row" style={{ gap: 8 }}>
              <span>Your link is new since sync moved to your Lichess sign-in: paste it into the Shortcut again (the old one stops following your rule).</span>
              <button className="small" onClick={() => void updateSettings({ stopGist: '' })}>
                Done
              </button>
            </div>
          )}
          {sync.connected && !link ? (
            <div className="row" style={{ gap: 8 }}>
              <button className="small" onClick={setUp} disabled={busy || !names}>
                {busy ? 'Setting up…' : 'Make my link'}
              </button>
              <span className="muted small">This saves your rule with your synced data, so your phone always has your latest numbers.</span>
            </div>
          ) : (
            link && (
              <>
                <div className="row" style={{ gap: 8 }}>
                  <code className="stop-link small">{link}</code>
                  <button className="small" onClick={copy}>
                    {copied ? 'Copied ✓' : 'Copy link'}
                  </button>
                  <a className="btn small" href={`${link}${link.includes('?') ? '&' : '?'}view=page`} target="_blank" rel="noreferrer" title="What the check says right now">
                    Test ↗
                  </a>
                </div>
                {!sync.connected && (
                  <div className="muted small">
                    Your numbers are part of this link, so if you change them you'll need to paste the new link into the Shortcut. With
                    device sync on (Settings), the link keeps up by itself.
                  </div>
                )}
              </>
            )
          )}
          {error && <div className="error small">{error}</div>}
          <ol className="small stop-steps">
            <li>
              In the Shortcuts app, go to <b>Automation</b>, tap <b>+</b> and pick <b>App</b>. Choose <b>{apps}</b>, check <b>Is Opened</b>{' '}
              and <b>Run Immediately</b>, then tap Next and <b>New Blank Automation</b>.
            </li>
            <li>
              Add <b>Get Contents of URL</b> and paste the link.
            </li>
            <li>
              Add <b>If</b>. Tap <i>Contents of URL</i>, set its type to <b>Text</b>, then pick <b>begins with</b> and type <code>STOP</code>.
            </li>
            <li>
              Inside the If, add <b>Show Alert</b> with <i>Contents of URL</i> as the message (turn off Show Cancel Button), then add{' '}
              <b>Go to Home Screen</b>.
            </li>
          </ol>
          <div className="muted small">
            On its own it can't lock an app (<i>{lockLabel(apps)}</i> does). If you close the alert and open the app again, it just checks again. Chess.com can take up to
            30 minutes to list a game, so the last one or two may be missing.
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * "Notify me when to stop": the phone check runs when you open Chess.com, not between games; the stop
 * watcher keeps looking while you play and notifies you over the app when your rule says stop.
 * `query`: what it's handed (undefined: no username yet).
 */
function WhilePlaying({ query, chesscom, apps }: { query?: string; chesscom: boolean; apps: string }) {
  const support = watchSupport();
  const [on, setOn] = useState(() => !!watchId());
  const [showLock, setShowLock] = useState(false);
  const lock = useSettings().stopLock;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'error' | 'ok'; text: string }>();
  const [status, setStatus] = useState<WatchStatus>();
  // A link with the rule in it changes with the rule: hand the watcher the new one.
  useEffect(() => {
    if (on && query) void updateWatch(query, lock).catch(() => undefined);
  }, [on, query, lock]);
  const health = useWatchHealth();
  useEffect(() => {
    if (!on) return;
    let off = false;
    // Here, the full check (it mends a watcher that stopped), then its status every minute.
    void checkWatch();
    const load = () => void watchStatus().then((st) => !off && setStatus(st));
    load();
    const t = setInterval(load, 60_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [on]);

  const run = async (f: () => Promise<void>, ok?: string) => {
    setBusy(true);
    setNote(undefined);
    try {
      await f();
      if (ok) setNote({ kind: 'ok', text: ok });
    } catch (e) {
      setNote({ kind: 'error', text: friendlyError(e, 'Tabiya’s server') });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (want: boolean) =>
    run(async () => {
      if (want) {
        if (!query) throw new Error('Add your Chess.com or Lichess username in Settings first.');
        await startWatch(query);
      } else await stopWatch();
      setOn(want);
    });

  const st = status ?? health?.status;
  const last = st?.last;
  const stale = !!st && (!st.watching || !last || Date.now() - last.at > STALE_MS);
  const ago = (t: number) => `${Math.max(0, Math.round((Date.now() - t) / 60_000))} min ago`;
  return (
    <div className="col while-playing" style={{ gap: 6 }}>
      <label className="check">
        <input type="checkbox" checked={on} disabled={busy || support !== 'ok' || !query} onChange={(e) => void toggle(e.target.checked)} />
        <b>Notify me when to stop</b>
      </label>
      <details className="how-it-works small muted">
        <summary>How it works</summary>
        A notification shows up over the app you're playing in when your rule says stop, with a heads-up when you're one loss away, and the
        running total if you play on.{' '}
        {chesscom
          ? 'Chess.com only renews what it shows other apps every 30 minutes. Tabiya reads three of its pages in turn, one every 10 minutes, so it usually tells you within 10 minutes of the game. Lichess games count within a minute.'
          : 'Lichess games count within a minute.'}
      </details>
      {support === 'install' && (
        <div className="muted small">On an iPhone this needs Tabiya on your Home Screen: in Safari, Share → Add to Home Screen, then turn it on there.</div>
      )}
      {support === 'no' && <div className="muted small">This browser can't show notifications from Tabiya.</div>}
      {on && health?.state === 'needs-you' && (
        <div className="note warn-note row small" style={{ gap: 8 }}>
          <span>
            ⚠ <b>It isn't working on this device.</b> {health.why}
          </span>
          <span className="spacer" />
          <button className="small" disabled={busy || !query} onClick={() => void run(() => startWatch(query!), 'On again. Send a test to be sure.')}>
            Turn it on again
          </button>
        </div>
      )}
      {on && health?.state === 'fixed' && <div className="note small">{health.why}</div>}
      {on && health?.state !== 'needs-you' && (
        <div className="row small" style={{ gap: 8 }}>
          <span className={stale ? 'warn-text' : 'muted'}>
            {!st
              ? 'On for this device.'
              : !st.watching
                ? 'On for this device, but the watcher has stopped. Turn it off and on again.'
                : last
                  ? `${stale ? '⚠ ' : ''}On for this device. ${last.seen && !stale ? `Chess.com's games as of ${ago(last.seen)}` : `Last looked ${ago(last.at)}`}${last.games ? `: ${last.games} game${last.games === 1 ? '' : 's'} this session` : ''}${last.failed?.length ? ` (couldn't reach ${last.failed.join(' or ')})` : ''}.`
                  : 'On for this device. It hasn’t looked yet.'}
          </span>
          <button className="small" disabled={busy} onClick={() => void run(testWatch, 'Sent. It should show up in a few seconds.')}>
            Send a test
          </button>
        </div>
      )}
      {note && <div className={note.kind === 'error' ? 'error small' : 'muted small'}>{note.text}</div>}
      {query && (
        <div className="small">
          <button className="linklike small" onClick={() => setShowLock(!showLock)} aria-expanded={showLock}>
            {showLock ? 'Hide locking the app' : lockLabel(apps)}
          </button>
          {lock && !showLock && <span className="muted"> · on, through Bark</span>}
        </div>
      )}
      {showLock && <StopLock apps={apps} on={on} status={st} />}
    </div>
  );
}
