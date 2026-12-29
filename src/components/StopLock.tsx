import { useState } from 'react';
import { updateSettings, useSettings } from '../db/settings';
import { friendlyError } from '../lib/friendlyError';
import { isPhone, lockKeyIn, testLock, type WatchStatus } from '../services/stopWatch';
import { Button } from './ui';

/**
 * Locking the app you play in when it's time to stop (iPhone, iOS 27). A web app can't do it, and Shortcuts only lists apps
 * from the App Store when it's asked to act on a notification, so two free apps stand in: Bark gets the message
 * (src/worker/lock.ts), and an automation on it starts Foqos, which does the locking. `on`: "Notify me when to stop" is on
 * here; the message goes out with it. `apps`: "Chess.com", "Lichess" or both, by your usernames.
 */
export function StopLock({ apps, on, status }: { apps: string; on: boolean; status?: WatchStatus }) {
  const s = useSettings();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'error' | 'ok'; text: string }>();
  const failed = status?.lockFailed;
  const paste = (t: string) => {
    setText(t);
    const key = lockKeyIn(t);
    setNote(t.trim() && !key ? { kind: 'error', text: 'That isn’t one of Bark’s links. They start with https://api.day.app/' } : undefined);
    if (key) {
      setText('');
      void updateSettings({ stopLock: key });
    }
  };
  const test = async () => {
    setBusy(true);
    setNote(undefined);
    try {
      await testLock();
      setNote({ kind: 'ok', text: `Sent. Bark shows “Time to stop” in a few seconds, and ${apps} should lock.` });
    } catch (e) {
      setNote({ kind: 'error', text: friendlyError(e, 'Tabiya’s server') });
    }
    setBusy(false);
  };
  return (
    <div className="col stop-setup stop-lock">
      <div className="muted small">
        For an iPhone or iPad with iOS 27. Tabiya can't lock another app by itself, so two free apps do it: Bark gets the message, Foqos locks{' '}
        {apps}. Set it up on the phone you play on.
      </div>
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
          and allow its notifications. Copy any of the example links it shows and paste it here:
          {s.stopLock ? (
            <div className="row">
              <span className="good-text">✓ Bark is connected</span>
              <Button small onClick={() => void updateSettings({ stopLock: '' })}>
                Take it out
              </Button>
            </div>
          ) : (
            <input type="text" value={text} placeholder="https://api.day.app/…" aria-label="Bark's link" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => paste(e.target.value)} />
          )}
        </li>
        <li>
          In Shortcuts, tap <b>+</b>, then <b>Edit</b>, <b>Automation</b>, <b>Notification</b>, and choose <b>Bark</b>. Add a filter: <b>Title</b> contains{' '}
          <code>Time to stop</code>. Then add <b>Start Foqos Profile</b> with your profile. Check that the automation is on and doesn't ask before it
          runs.
        </li>
        <li>Try it. This one locks for real; you can end it in Foqos.</li>
      </ol>
      {!on || !isPhone() ? (
        <div className="note small">
          {isPhone() ? 'Turn on Notify me when to stop first: the message goes out with it.' : 'The message is sent for the phone that has Notify me when to stop on. Open Tabiya there to try it.'}
        </div>
      ) : (
        <div className="row">
          <Button small disabled={busy || !s.stopLock} onClick={() => void test()}>
            {busy ? 'Sending…' : 'Send a test lock'}
          </Button>
        </div>
      )}
      {note && <div className={note.kind === 'error' ? 'error small' : 'muted small'}>{note.text}</div>}
      {failed && s.stopLock && (
        <div className="error small">The last lock message didn't go through ({failed.status ? `Bark answered ${failed.status}` : 'no answer from Bark'}).</div>
      )}
      <div className="muted small">
        As a backup, put <b>Start Foqos Profile</b> in the phone check too, in place of Go to Home Screen: opening {apps.replace(' and ', ' or ')} after
        your stop then locks it as well. Bark's server gets the title and “Your stop rule says so.”, nothing about your games.
      </div>
    </div>
  );
}
