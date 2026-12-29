import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useNow, useWatchHealth } from '../hooks';
import { href } from '../router';
import { tiltCheck } from '../lib/tilt';
import { checkRecentGames } from '../services/sync';
import { useSettings } from '../db/settings';
import { normalRule } from '../lib/stopRule';
import { friendlyError } from '../lib/friendlyError';
import { useSyncStatus } from '../services/cloudSync';
import { stopCheckQuery } from '../services/stopCheck';
import { missingHere, notHere, startWatch } from '../services/stopWatch';
import { Button } from './ui';

const DISMISSED_KEY = 'chess-prep:tiltDismissed';

/**
 * "Maybe stop for now": shown on Home while you're playing (your latest imported games) when there
 * are signs of tilt — losses in a row, a loss on time, a long session. Closing it hides it until
 * your next game.
 */
export function TiltNote() {
  useEffect(() => void checkRecentGames(), []);
  const now = useNow(60_000);
  const recent = useLiveQuery(() => db.games.where('playedAt').above(Date.now() - 12 * 3600_000).toArray(), [now]);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISSED_KEY);
    } catch {
      return null;
    }
  });
  const rule = normalRule(useSettings().stopRule);
  const tilt = recent && tiltCheck(recent, now, rule);
  if (!tilt || dismissed === tilt.latest.id) return null;
  const close = () => {
    setDismissed(tilt.latest.id);
    try {
      sessionStorage.setItem(DISMISSED_KEY, tilt.latest.id);
    } catch {
      /* not remembered: it just shows again */
    }
  };
  return (
    <div className="panel row tilt-note" role="status">
      <span className="tilt-icon" aria-hidden="true">
        ☕
      </span>
      <span className="small">
        <b>Time to stop.</b> {tilt.words} Maybe review a game instead.
      </span>
      <span className="spacer" />
      <Button kind="ghost" small aria-label="Close" onClick={close}>
        ✕
      </Button>
    </div>
  );
}

/**
 * On Home when "Notify me when to stop" has stopped on this device and needs you to turn it back on, or was never turned
 * on here though a phone of yours has it: notifications belong to one install, so Tabiya put on the Home Screen again
 * starts without them, and nothing else would say so.
 */
export function WatchNote() {
  const h = useWatchHealth();
  const settings = useSettings();
  const sync = useSyncStatus();
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const query = settings.loaded ? stopCheckQuery(settings, sync) : undefined;
  if (h?.state !== 'needs-you') {
    if (closed || !query || !missingHere(settings.stopNotify)) return null;
    const turnOn = async () => {
      setBusy(true);
      setError(undefined);
      try {
        await startWatch(query);
      } catch (e) {
        setError(friendlyError(e, 'Tabiya’s server'));
      }
      setBusy(false);
    };
    return (
      <div className="panel row tilt-note" role="status">
        <span className="tilt-icon" aria-hidden="true">
          🔕
        </span>
        <span className="small">
          <b>“Notify me when to stop” is off here.</b> {error ?? 'Notifications start off on a new phone, and when Tabiya is put on the Home Screen again.'}
        </span>
        <span className="spacer" />
        <Button small disabled={busy} onClick={() => void turnOn()}>
          {busy ? 'Turning it on…' : 'Turn it on'}
        </Button>
        <Button
          kind="ghost"
          small
          aria-label="Close"
          onClick={() => {
            notHere();
            setClosed(true);
          }}
        >
          ✕
        </Button>
      </div>
    );
  }
  return (
    <div className="panel row tilt-note" role="status">
      <span className="tilt-icon" aria-hidden="true">
        🔕
      </span>
      <span className="small">
        <b>“Notify me when to stop” is off.</b> {h.why}
      </span>
      <span className="spacer" />
      <a className="btn small" href={href('plan')}>
        Fix it
      </a>
    </div>
  );
}
