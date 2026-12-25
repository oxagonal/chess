import { useState } from 'react';
import { updateSettings, useSettings } from '../db/settings';
import { useSyncStatus } from '../services/cloudSync';
import { disconnectLichess, startLichessLogin, useLichessLoginStatus } from '../services/lichessAuth';
import { Button } from './ui';

/** Just the "Connect Lichess" button, e.g. next to an explorer error. `sync`: it signs this device in to sync too. */
export function ConnectLichessButton({ sync = false }: { sync?: boolean }) {
  const status = useLichessLoginStatus();
  return (
    <Button kind="primary" disabled={status.busy} onClick={() => startLichessLogin(sync ? { then: 'signin' } : {})}>
      {status.busy ? 'Connecting…' : 'Connect Lichess'}
    </Button>
  );
}

/**
 * The Lichess account: "connected as <name> · Disconnect" once connected; otherwise the one Lichess button,
 * Connect Lichess, with "Also sync my devices" on it (sync signs in with the same Lichess approval), plus the
 * username field (game import works with just a username).
 */
export function LichessAccount() {
  const s = useSettings();
  const status = useLichessLoginStatus();
  const synced = useSyncStatus().kind === 'account';
  const [sync, setSync] = useState(false);
  if (!s.loaded) return null;
  const connected = !!s.lichessToken;
  return (
    <div className="col" style={{ gap: 6 }}>
      {connected ? (
        <div className="row" style={{ alignItems: 'center', gap: 10 }}>
          <span>
            Lichess: connected{s.lichessAccount ? <> as <b>{s.lichessAccount}</b></> : ' (API token)'}
          </span>
          <button onClick={() => confirm('Disconnect your Lichess account? The Lichess opening explorer stops working until you reconnect.') && disconnectLichess()}>
            Disconnect
          </button>
        </div>
      ) : (
        <div className="row" style={{ alignItems: 'flex-end', gap: 10 }}>
          <div className="col" style={{ gap: 6 }}>
            <ConnectLichessButton sync={sync && !synced} />
            {!synced && (
              <label className="check small" title="Use Tabiya on your phone, tablet and computer with the same data, through Tabiya's server (free). Your Lichess token stays on each device.">
                <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} />
                Also sync my devices
              </label>
            )}
          </div>
          <label className="field">
            <span>or just a Lichess username (game import only)</span>
            <input
              defaultValue={s.lichessUsername}
              key={s.lichessUsername}
              onBlur={(e) => updateSettings({ lichessUsername: e.target.value.trim() })}
            />
          </label>
        </div>
      )}
      {status.busy && <div className="muted small">Finishing the Lichess login…</div>}
      {status.error && <div className="error">{status.error}</div>}
      {!connected && (
        <details className="how-it-works muted small">
          <summary>What connecting does</summary>
          Connect Lichess takes you to lichess.org: sign in (a free account), approve Tabiya and you come straight back, with no key to copy;
          Tabiya never sees your password. It brings your Lichess games, the full opening explorer and master games. It asks to read your
          studies (so private and unlisted ones can be imported) and to read and record your puzzles: the Tactics tab picks them at your
          rating, and counts your results on Lichess only if you let it. With <i>Also sync my devices</i> ticked, the same approval signs this
          device in to sync (Settings → Accounts → Sync between devices).
        </details>
      )}
    </div>
  );
}
