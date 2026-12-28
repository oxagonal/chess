import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useMediaQuery } from '../hooks';
import { friendlyError } from '../lib/friendlyError';
import { href } from '../router';
import { checkRemote, useSyncStatus } from '../services/cloudSync';
import { deletePlayer } from '../services/players';
import { setSpeedrun } from '../services/speedrunPlayers';
import { accountsOf, siteName } from '../lib/players';
import { deleteVideoList, disconnectProgram, updateVideoList, useVideoList } from '../services/videoList';
import { Button, timeAgo } from './ui';
import './PositionVideos.css';

/** Settings → Videos: your video list on this device, where it comes from (a program on your computer, or your account). */
export function VideoListSettings() {
  const list = useVideoList();
  const sync = useSyncStatus();
  const computer = useMediaQuery('(pointer: fine)');
  const speedruns = useLiveQuery(() => db.players.orderBy('name').filter((p) => !!p.speedrun).toArray(), []);
  const [error, setError] = useState<string>();
  const total = useMemo(() => (list.packs ?? []).reduce((n, p) => n + p.videos.length, 0), [list.packs]);
  if (!list.packs) return null;
  const remove = async () => {
    const where = sync.connected ? 'this device, your account and your other devices' : 'this device';
    if (!confirm(`Delete your video list from ${where}? The program on your computer keeps its own copy: Connect gets it back.`)) return;
    setError(undefined);
    await deleteVideoList().catch((e) => setError(friendlyError(e, 'Tabiya’s server')));
  };
  return (
    <div className="panel col" id="set-videos">
      <h2>Videos</h2>
      <p className="muted small">
        The Videos pane finds the videos that show the position on the board and opens them on YouTube at that moment. It looks in your video
        list: which position is in which video, and when. A program on your computer makes the list, and Tabiya reads it from there.
      </p>
      <div className="row">
        <b>{total ? `${total.toLocaleString()} video${total === 1 ? '' : 's'} on your list` : 'No video list on this device yet'}</b>
        {total > 0 && list.updatedAt && <span className="muted small">last changed {timeAgo(list.updatedAt)}</span>}
      </div>
      {!list.program && !computer && !total && (
        <p className="small">
          On your computer, open Settings, then Videos, and press <b>Connect</b>.{' '}
          {sync.connected ? 'The list then comes here through your account.' : 'Signed in on both, the list then comes here through your account.'}
        </p>
      )}
      {(list.program || computer || sync.connected || total > 0) && (
        <div className="row">
          {!list.program && computer && (
            <Button kind={total ? 'secondary' : 'primary'} disabled={!!list.busy} onClick={() => void updateVideoList({ connect: true })}>
              Connect to the list on this computer
            </Button>
          )}
          {(list.program || sync.connected) && (
            <Button disabled={!!list.busy} onClick={() => (void updateVideoList({ now: true }), void checkRemote())}>
              Check now
            </Button>
          )}
          {list.program && (
            <Button kind="ghost" onClick={() => void disconnectProgram()}>
              Disconnect
            </Button>
          )}
          {total > 0 && (
            <Button kind="ghost" disabled={!!list.busy} onClick={() => void remove()}>
              Delete the list
            </Button>
          )}
        </div>
      )}
      {list.busy && <div className="note">{list.busy}…</div>}
      {(error ?? list.problem) && <div className="note bad">{error ?? list.problem}</div>}
      <p className="muted small">
        {list.program
          ? 'Connected: with the program open, new videos come in by themselves when you open the Videos pane.'
          : computer
            ? 'Open the program first. Your browser may ask whether Tabiya can reach this computer: allow it, once.'
            : ''}{' '}
        {sync.connected ? (
          'Your account keeps the list as a file of its own, apart from your training data, so it’s on your other devices too.'
        ) : (
          <>
            <a href={href('settings', { go: 'set-sync' })}>Turn on sync</a> to have it on your other devices too.
          </>
        )}{' '}
        It isn’t part of backups.
      </p>
      {!!speedruns?.length && (
        <>
          <h3>Speedruns</h3>
          <p className="muted small">Their games that reach the position on the board show in the Videos pane. Each opens on Lichess or Chess.com.</p>
          {speedruns.map((p) => (
            <div key={p.id} className="row">
              <span className="vl-run">
                {p.name}
                <span className="muted small">{accountsOf(p).map((a) => `${siteName(a.site)} ${a.username}`).join(', ')}</span>
              </span>
              <Button small onClick={() => void setSpeedrun(p.id, false)}>
                Move to Players
              </Button>
              <Button small kind="ghost" onClick={() => confirm(`Remove ${p.name} and its downloaded games?`) && void deletePlayer(p.id)}>
                Remove
              </Button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
