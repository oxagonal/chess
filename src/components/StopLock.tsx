import { useEffect, useState } from 'react';
import { updateSettings, useSettings } from '../db/settings';
import { useWatchHealth } from '../hooks';
import { friendlyError } from '../lib/friendlyError';
import { useSyncStatus } from '../services/cloudSync';
import { stopCheckQuery } from '../services/stopCheck';
import { isPhone, lockKeyIn, startWatch, testLock, updateWatch, watchId, watchSupport } from '../services/stopWatch';
import { Button } from './ui';

/** The apps your games are played in, by your usernames (the stop rule counts both sites' games together). */
export const appsOf = (s: { chesscomUsername: string; lichessUsername: string }): string =>
  [s.chesscomUsername.trim() && 'Chess.com', s.lichessUsername.trim() && 'Lichess'].filter(Boolean).join(' and ') || 'Chess.com';
/** "Lock the Chess.com app", or both apps. */
export const lockLabel = (apps: string) => `Lock the ${apps} app${apps.includes(' and ') ? 's' : ''}`;

/**
 * Settings → Accounts: locking the app you play in when it's time to stop (iPhone, iOS 27). A web app can't do it, and
 * Shortcuts only lists apps from the App Store when it's asked to act on a notification, so two free apps stand in: Bark
 * gets the message (src/worker/lock.ts), and an automation on it starts Foqos, which does the locking. The message goes out
 * with "Notify me when to stop" (Plan → Stop rule), so that can be turned on from here too.
 */
export function StopLock() {
  const s = useSettings();
  const sync = useSyncStatus();
  const [on, setOn] = useState(() => !!watchId());
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'error' | 'ok'; text: string }>();
  const failed = useWatchHealth()?.status?.lockFailed;
  const apps = appsOf(s);
  const query = stopCheckQuery(s, sync);
  const lock = s.stopLock;
  // The watcher sends the message: hand it the key as soon as it's here (or gone).
  useEffect(() => {
    if (on && query) void updateWatch(query, lock).catch(() => undefined);
  }, [on, query, lock]);

  const paste = (t: string) => {
    setText(t);
    const key = lockKeyIn(t);
    setNote(t.trim() && !key ? { kind: 'error', text: 'That isn’t one of Bark’s links. They start with https://api.day.app/' } : undefined);
    if (key) {
      setText('');
      void updateSettings({ stopLock: key });
    }
  };
  const run = async (f: () => Promise<void>, ok: string) => {
    setBusy(true);
    setNote(undefined);
    try {
      await f();
      setNote({ kind: 'ok', text: ok });
    } catch (e) {
      setNote({ kind: 'error', text: friendlyError(e, 'Tabiya’s server') });
    }
    setBusy(false);
  };
  const turnOn = () =>
    run(async () => {
      await startWatch(query!);
      setOn(true);
    }, 'On. Tabiya notifies this phone when your stop rule says stop.');
  // What's still missing on this device for the message to go out.
  const support = watchSupport();
  const missing = !isPhone()
    ? 'The message is sent for your phone, so open Tabiya there to try it.'
    : !query
      ? 'Add your Chess.com or Lichess username above first, so Tabiya knows whose games to look at.'
      : on
        ? undefined
        : support === 'install'
          ? 'This needs Tabiya on your Home Screen: in Safari, Share → Add to Home Screen, then open it from there.'
          : support === 'no'
            ? 'This browser can’t get notifications from Tabiya, and the message goes out with them.'
            : 'off';
  return (
    <div className="panel col stop-lock" id="set-lock">
      <h2>{lockLabel(apps)}</h2>
      <p className="muted small">When your stop rule says stop, Tabiya messages Bark, and Foqos locks {apps}. Two free apps, for an iPhone or iPad with iOS 27.</p>
      <p className="muted small">
        You can finish the game you're in.
        {apps.includes('Lichess') && ' On Lichess it locks as that game ends.'}
        {apps.includes('Chess.com') && ' Chess.com doesn’t say when you’re in a game, so there it locks once a game could be over (6 minutes at 3+0), and a game you start in between gets cut off.'}
      </p>
      {lock ? (
        <div className="row">
          <span className="good-text">✓ Bark is connected</span>
          <Button small disabled={busy || !!missing} onClick={() => void run(testLock, `Sent. Bark shows “Time to stop” in a few seconds, and ${apps} should lock.`)}>
            {busy ? 'Sending…' : 'Send a test lock'}
          </Button>
          <Button small onClick={() => void updateSettings({ stopLock: '' })}>
            Take it out
          </Button>
        </div>
      ) : (
        <label className="field">
          <span>Paste Bark's link here</span>
          <input type="text" value={text} placeholder="https://api.day.app/…" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => paste(e.target.value)} />
          <small className="muted">In Bark, copy any of the examples it shows.</small>
        </label>
      )}
      {note && <div className={note.kind === 'error' ? 'error small' : 'muted small'}>{note.text}</div>}
      {missing === 'off' ? (
        <div className="note small row">
          <span>The message goes out with <b>Notify me when to stop</b>, which is off on this phone.</span>
          <Button small disabled={busy} onClick={() => void turnOn()}>
            Turn it on
          </Button>
        </div>
      ) : (
        missing && <div className="note small">{missing}</div>
      )}
      {failed && lock && <div className="error small">The last lock message didn't go through ({failed.status ? `Bark answered ${failed.status}` : 'no answer from Bark'}).</div>}
      <h3>How to set it up, on the phone you play on</h3>
      <ol className="small stop-steps">
        <li>
          Get{' '}
          <a href="https://www.foqos.app/" target="_blank" rel="noreferrer">
            Foqos
          </a>
          . Make a profile that blocks {apps}, on a timer of 2 hours. Start it once to see it lock, then end it.
        </li>
        <li>
          Get{' '}
          <a href="https://apps.apple.com/app/id1403753865" target="_blank" rel="noreferrer">
            Bark
          </a>{' '}
          and allow its notifications. Copy any of the examples it shows and paste it in the box above.
        </li>
        <li>
          In Shortcuts, tap <b>+</b>, then <b>Edit</b>, <b>Automation</b>, <b>Notification</b>, and choose <b>Bark</b>. Add a filter: <b>Title</b> contains{' '}
          <b>Time to stop</b>. Then add <b>Start Foqos Profile</b> with your profile. Check that the automation is on and doesn't ask before it
          runs.
        </li>
        <li>
          Try it with <b>Send a test lock</b>. This one locks for real; you can end it in Foqos.
        </li>
      </ol>
      <details className="how-it-works small muted">
        <summary>A backup, and what Bark gets</summary>
        Put <b>Start Foqos Profile</b> in the phone check too (Plan → Stop rule), in place of Go to Home Screen: opening {apps.replace(' and ', ' or ')} after
        your stop then locks it as well. Bark's server gets the title and “Your stop rule says so.”, nothing about your games.
      </details>
    </div>
  );
}
