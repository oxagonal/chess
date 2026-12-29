import { useState } from 'react';
import { deleteAccount, runSync, signIn, signOut, useSyncStatus, type SyncStatus } from '../services/cloudSync';
import { AccountError } from '../services/account';
import { chessTimeCode, shareChessTime, stopChessTime } from '../services/timeShare';
import { getSettings, useSettings } from '../db/settings';
import { startLichessLogin, useLichessLoginStatus } from '../services/lichessAuth';
import { href } from '../router';
import { timeAgo } from './ui';
import { friendlyError } from '../lib/friendlyError';

function statusText(st: SyncStatus): string {
  if (st.state === 'syncing') return 'Syncing…';
  if (st.state === 'offline') return 'Offline — changes will sync when you’re back online';
  if (st.state === 'error') return 'Sync failed';
  return st.lastSyncAt ? `Synced ${timeAgo(st.lastSyncAt)}` : 'Connected';
}

/**
 * Small dot in the top bar: syncing, failed, offline (hidden when sync is off). `inNav`: on the
 * Settings tab of a phone's tab bar instead (no top bar there) — only when something's happening.
 */
export function SyncIndicator({ inNav = false }: { inNav?: boolean }) {
  const st = useSyncStatus();
  if (!st.connected) return null;
  if (inNav) return st.state === 'idle' ? null : <span className={`sync-dot ${st.state}`} aria-label={statusText(st)} />;
  return (
    <a className={`sync-dot ${st.state}`} href={href('settings')} title={st.message ? `${statusText(st)}: ${st.message}` : statusText(st)} aria-label={statusText(st)} />
  );
}

/** What's syncing, while it syncs or failed (the message under the status line). */
function SyncMessage({ st }: { st: SyncStatus }) {
  if (!st.message || st.state === 'idle') return null;
  return (
    <div className={`note ${st.state === 'error' ? 'bad' : ''}`}>
      {st.message}
      {st.state === 'syncing' ? '…' : ''}
      {st.state === 'syncing' && st.since && Date.now() - st.since > 60_000 ? ` (syncing for ${Math.round((Date.now() - st.since) / 60_000)} min)` : ''}
    </div>
  );
}

/** What Tabiya's server keeps. */
function PrivacyNote() {
  return (
    <p className="muted small">
      Tabiya’s server keeps your synced data and your Lichess username, never your Lichess token or password. <i>Delete account</i> removes
      them. Your Lichess connection stays on each device.
    </p>
  );
}

/**
 * Sync between devices: your account on Tabiya's server, signed in with your Lichess account (Turn on sync here,
 * or Connect Lichess with "Also sync my devices").
 * `embedded`: drawn inside another panel (Settings → Connections) with a smaller heading.
 */
export function SyncPanel({ embedded = false }: { embedded?: boolean }) {
  const st = useSyncStatus();
  const box = embedded ? 'col' : 'panel col';
  const heading = embedded ? <h3>Sync between devices</h3> : <h2>Sync between devices</h2>;
  return (
    <div className={box} id="set-sync">
      {heading}
      <AccountSync st={st} />
    </div>
  );
}

/** Signed in: who, when it last synced, Sign out and Delete account. Else Turn on sync (not a second green Lichess button). */
function AccountSync({ st }: { st: SyncStatus }) {
  const login = useLichessLoginStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      // Connected to Lichess already (for puzzles, the explorer): that token will do, no approving again.
      const { lichessToken } = await getSettings();
      if (!lichessToken) return void (await startLichessLogin({ then: 'signin' }));
      try {
        await signIn(lichessToken);
      } catch (e) {
        // That token has expired: a fresh one from lichess.org.
        if (e instanceof AccountError && e.status === 401) return void (await startLichessLogin({ then: 'signin' }));
        throw e;
      }
    } catch (e) {
      if (!(e instanceof AccountError)) setError(friendlyError(e, 'Tabiya’s server')); // (the server's errors are in the status)
    } finally {
      setBusy(false);
    }
  };

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(friendlyError(e, 'Tabiya’s server'));
    } finally {
      setBusy(false);
    }
  };

  if (st.kind === 'account') {
    return (
      <>
        <div>
          <span className={`sync-dot ${st.state}`} style={{ marginRight: 8 }} />
          Signed in with Lichess as <b>{st.login}</b> · {statusText(st)}
        </div>
        <SyncMessage st={st} />
        <div className="row">
          <button disabled={st.state === 'syncing' || busy} onClick={() => void runSync()}>
            Sync now
          </button>
          <button disabled={busy} onClick={() => confirm('Sign out on this device? Its data stays here, and your other devices keep syncing.') && void act(signOut)}>
            Sign out
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() =>
              confirm(
                'Delete your account? Your synced data and every device’s sign-in are removed from Tabiya’s server. Each device keeps its own copy of your data, and signing in again starts a new account from it.',
              ) && void act(deleteAccount)
            }
          >
            Delete account
          </button>
        </div>
        {error && <div className="note bad">{error}</div>}
        <p className="muted small">
          Repertoires, notes, training progress, games and settings sync by themselves when you open the app, about 20 seconds after you
          change something, and when you switch away from it. To add a device, open Tabiya there → Settings → Accounts and tap{' '}
          <i>Turn on sync</i>.
        </p>
        <PrivacyNote />
        <ChessTime />
      </>
    );
  }

  return (
    <>
      <p className="muted small">
        Use Tabiya on your phone, tablet and computer with the same repertoires, notes, training progress, games and settings: turn on sync
        on each of them. It signs in with your Lichess account (free); that’s all.
      </p>
      <div className="row">
        <button disabled={busy || !!st.signingIn || !!login.busy} onClick={() => void start()}>
          {st.signingIn || login.busy ? 'Signing in…' : 'Turn on sync'}
        </button>
      </div>
      {st.notice && <div className="note">{st.notice}</div>}
      {login.error && <div className="note bad">{login.error}</div>}
      {error && <div className="note bad">{error}</div>}
      <PrivacyNote />
    </>
  );
}

/** Your chess hours for a planner of yours: off until you share them; then the code to paste there. */
function ChessTime() {
  const code = chessTimeCode(useSettings().timeKey);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(friendlyError(e, 'Tabiya’s server'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="col" id="set-chess-time">
      <h3>Share your chess time</h3>
      {code ? (
        <>
          <input readOnly value={code} aria-label="Your chess time code" onFocus={(e) => e.currentTarget.select()} />
          <div className="row">
            <button onClick={() => void act(async () => { await navigator.clipboard.writeText(code); setCopied(true); })}>{copied ? 'Copied' : 'Copy code'}</button>
            <button disabled={busy} onClick={() => confirm('Stop sharing? The code stops working.') && void act(stopChessTime)}>
              Stop sharing
            </button>
          </div>
        </>
      ) : (
        <div className="row">
          <button disabled={busy} onClick={() => void act(shareChessTime)}>
            Get a code
          </button>
        </div>
      )}
      {error && <div className="note bad">{error}</div>}
      <p className="muted small">
        For a time planner like Bumbai: whoever has the code can read how many minutes a day you played and trained in the last five
        weeks and your week’s plan, and can change its weekly hours. Nothing else.
      </p>
    </div>
  );
}
