import { useEffect, useState } from 'react';
import {
  checkToken,
  connect,
  currentToken,
  deleteAccount,
  disconnect,
  oldGist,
  runSync,
  signIn,
  signOut,
  startFreshGist,
  useSyncStatus,
  type ConnectCheck,
  type SyncStatus,
} from '../services/cloudSync';
import { AccountError } from '../services/account';
import { getSettings } from '../db/settings';
import { startLichessLogin, useLichessLoginStatus } from '../services/lichessAuth';
import { href } from '../router';
import { timeAgo } from './ui';

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Tabiya%20sync';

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
 * Sync between devices. It leads with Sign in with Lichess (your account on Tabiya's server); the GitHub
 * gist, the way before accounts, is under "Other ways to sync" for one more release.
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
      {st.kind !== 'account' && (
        <details className="col" open={st.kind === 'gist' || undefined}>
          <summary className="small">Other ways to sync (GitHub gist)</summary>
          <p className="muted small">Sync through a GitHub gist goes away in a coming version: sign in with Lichess instead.</p>
          <GistSync st={st} />
        </details>
      )}
    </div>
  );
}

/** Signed in: who, when it last synced, Sign out and Delete account. Else the Sign in with Lichess button. */
function AccountSync({ st }: { st: SyncStatus }) {
  const login = useLichessLoginStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [old, setOld] = useState<{ gistId: string; login: string } | undefined>();
  useEffect(() => {
    if (st.kind === 'account') void oldGist().then(setOld);
  }, [st.kind]);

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
      if (!(e instanceof AccountError)) setError((e as Error).message); // (the server's errors are in the status)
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
      setError((e as Error).message);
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
          <button className="primary" disabled={st.state === 'syncing' || busy} onClick={() => void runSync()}>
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
          change something, and when you switch away from it. To add a device, open Tabiya there → Settings → Sync and tap <i>Sign in with
          Lichess</i>.
        </p>
        {old && (
          <p className="muted small">
            This device used to sync through a GitHub gist. Once all your devices are signed in, nothing uses it: you can{' '}
            <a href={`https://gist.github.com/${old.login}/${old.gistId}`} target="_blank" rel="noreferrer">
              delete it on GitHub
            </a>{' '}
            whenever you like.
          </p>
        )}
        <PrivacyNote />
      </>
    );
  }

  return (
    <>
      {st.kind === 'gist' ? (
        <div className="note small">
          This device syncs through a GitHub gist, which goes away in a coming version. Sign in with Lichess here and on each of your other
          devices, in any order: this device’s data, and what’s in the gist, moves over and nothing is lost.
        </div>
      ) : (
        <p className="muted small">
          Use Tabiya on your phone, tablet and computer with the same repertoires, notes, training progress, games and settings: sign in with
          your Lichess account (free) on each of them. That’s all.
        </p>
      )}
      <div className="row">
        <button className="primary" disabled={busy || !!st.signingIn || !!login.busy} onClick={() => void start()}>
          {st.signingIn || login.busy ? 'Signing in…' : 'Sign in with Lichess'}
        </button>
      </div>
      {st.notice && <div className="note">{st.notice}</div>}
      {login.error && <div className="note bad">{login.error}</div>}
      {error && <div className="note bad">{error}</div>}
      <PrivacyNote />
    </>
  );
}

/** Sync through a secret gist in your GitHub account (a token with only the gist permission). */
function GistSync({ st }: { st: SyncStatus }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ConnectCheck | null>(null);
  const [copied, setCopied] = useState(false);

  const finish = async (check: ConnectCheck, mode: 'merge' | 'replace-local') => {
    setBusy(true);
    try {
      await connect(check, mode);
      setPending(null);
      setToken('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const check = await checkToken(token);
      setBusy(false);
      // Both sides have data: let the user decide instead of silently mixing two different setups.
      if (check.remoteHasData && check.localHasData) setPending(check);
      else await finish(check, 'merge');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const copyToken = async () => {
    const t = currentToken();
    if (!t) return;
    try {
      await navigator.clipboard.writeText(t);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this token and paste it on your other device:', t);
    }
  };

  if (st.connected) {
    return (
      <div className="col">
        <div className="row">
          <span className={`sync-dot ${st.state}`} />
          <span>{statusText(st)}</span>
        </div>
        <SyncMessage st={st} />
        <div className="row">
          <button className="primary" disabled={st.state === 'syncing'} onClick={() => void runSync()}>
            Sync now
          </button>
          <button onClick={copyToken}>{copied ? 'Copied ✓' : 'Copy token for another device'}</button>
          {st.gistId && (
            <a className="btn" href={`https://gist.github.com/${st.gistId}`} target="_blank" rel="noreferrer">
              View on GitHub
            </a>
          )}
          <button
            className="danger"
            onClick={() => confirm('Stop syncing this device? Its data stays here, and your other devices keep syncing.') && void disconnect()}
          >
            Disconnect this device
          </button>
        </div>
        {/* A way out when the gist itself keeps failing (too big, GitHub refusing it). */}
        {(st.state === 'error' || st.state === 'offline') && (
          <div className="row small">
            <span className="muted">Keeps failing?</span>
            <button
              className="small"
              onClick={() =>
                confirm(
                  'Start a fresh sync gist? This device’s data goes up to it, and your other devices follow it (reconnect them with your token if they don’t). The old gist stays on GitHub until you delete it.',
                ) &&
                void startFreshGist().catch((e: Error) => alert(e.message))
              }
            >
              Start a fresh sync gist
            </button>
          </div>
        )}
        <p className="muted small">
          Connected to GitHub as <b>{st.login}</b>. Repertoires, notes, training progress, games and settings sync automatically when you open
          the app, about 20 seconds after you change something, and when you switch away from it. To add another device, open Tabiya there →
          Settings → Connections, and paste the same token. Your Lichess connection stays on each device — connect Lichess there too.
        </p>
      </div>
    );
  }

  return (
    <div className="col">
      <p className="muted small">
        The data is kept in a secret gist in your own GitHub account, with a token you make there, the same on each device.
      </p>
      <ol className="steps small">
        <li>
          No GitHub account? Make one at{' '}
          <a href="https://github.com/signup" target="_blank" rel="noreferrer">
            github.com
          </a>{' '}
          (free).
        </li>
        <li>
          <a href={TOKEN_URL} target="_blank" rel="noreferrer">
            Create a GitHub token
          </a>
          : the page opens with the one box it needs, <b>gist</b>, ticked (leave the others empty). Set <i>Expiration</i> to{' '}
          <i>No expiration</i> so sync keeps working, then press <i>Generate token</i> at the bottom and copy the token (it starts with{' '}
          <code>ghp_</code>; GitHub shows it only once).
        </li>
        <li>Paste it here and press Connect.</li>
        <li>
          On your other device, open Tabiya → Settings → Connections and paste the same token (<i>Copy token for another device</i>, here once
          connected, copies it).
        </li>
      </ol>
      <div className="row">
        <input
          type="password"
          autoComplete="off"
          placeholder="ghp_…"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && token.trim() && !busy && void start()}
          style={{ flex: 1, minWidth: 200 }}
        />
        <button className="primary" disabled={busy || !token.trim()} onClick={start}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
      {error && <div className="note bad">{error}</div>}
      {pending && (
        <div className="note col" style={{ gap: 8 }}>
          <div>
            Your GitHub account already has synced data ({pending.remoteRepertoires} repertoire{pending.remoteRepertoires === 1 ? '' : 's'}), and
            this device has data of its own. What should happen to this device’s data?
          </div>
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => finish(pending, 'merge')}>
              Merge both
            </button>
            <button
              disabled={busy}
              onClick={() => confirm('Delete this device’s data and replace it with the synced data?') && void finish(pending, 'replace-local')}
            >
              Replace it with the synced data
            </button>
            <button className="ghost" disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
