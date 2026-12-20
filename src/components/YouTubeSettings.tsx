import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { updateSettings, useSettings, type SpeedrunSeries } from '../db/settings';
import { uid } from '../db/db';
import { parseChannelRef } from '../lib/videoText';
import { siteName } from '../lib/players';
import {
  clearIndex,
  DAILY_QUOTA,
  getUpdateState,
  indexSummary,
  onUpdateState,
  SHARED_USER_DAILY,
  SHARED_USER_SEARCHES,
  sharedKeyStatus,
  startIndexUpdate,
  stopIndexUpdate,
  SUGGESTED_CHANNELS,
  youtubeAccess,
  type SharedKeyStatus,
} from '../services/youtube';
import { ConnectLichessButton } from './LichessConnect';
import { addSeriesPlayer, seriesPlayer, seriesStatus, type SeriesStatus } from '../services/speedruns';
import { VideoFinderDemo } from './VideoFinder';
import { YouTubeLogo } from './VideoPlayer';
import { timeAgo } from './ui';
import './VideoFinder.css';

const REPO = 'https://github.com/oxagonal/chess';

/** Settings → YouTube videos: which key (Tabiya's shared one, or your own), the channels, speedrun series and the index. */
export function YouTubeSettings() {
  const s = useSettings();
  const summary = useLiveQuery(() => indexSummary(), []);
  const upd = useSyncExternalStore(onUpdateState, getUpdateState);
  const [adding, setAdding] = useState('');
  const [addError, setAddError] = useState<string>();
  const [demo, setDemo] = useState(false);
  // Whether the site has a shared key, and your use of it today (null: the site can't say). Asked again after an update.
  const [shared, setShared] = useState<SharedKeyStatus | null>();
  useEffect(() => {
    if (!s.loaded) return;
    let off = false;
    void sharedKeyStatus(s.lichessToken || undefined).then((x) => !off && setShared(x ?? null));
    return () => {
      off = true;
    };
  }, [s.loaded, s.lichessToken, upd.running]);
  if (!s.loaded) return null;
  const access = youtubeAccess(s);
  const origin = typeof location !== 'undefined' ? location.origin : 'https://chess.oxagon.workers.dev';
  const channels = s.youtubeChannels;
  const setChannels = (next: string[]) => updateSettings({ youtubeChannels: next });
  const add = (ref: string) => {
    const r = ref.trim();
    if (!r) return;
    if (!parseChannelRef(r)) {
      setAddError(`“${r}” isn’t a channel handle (@name), id (UC…) or channel address.`);
      return;
    }
    setAddError(undefined);
    if (!channels.some((c) => c.toLowerCase() === r.toLowerCase())) void setChannels([...channels, r]);
    setAdding('');
  };
  const found = (ref: string) => summary?.channels.find((c) => c.ref === ref);
  const suggestions = SUGGESTED_CHANNELS.filter((c) => !channels.some((x) => x.toLowerCase() === c.toLowerCase()));
  const series = s.youtubeSeries;
  const setSeries = (next: SpeedrunSeries[]) => updateSettings({ youtubeSeries: next });

  return (
    <div className="panel col" id="set-videos">
      {/* YouTube's logo where its API's data shows (the channels below): developer policies III.F.2. */}
      <div className="yt-set-head">
        <h2>YouTube videos</h2>
        <YouTubeLogo />
      </div>
      <p className="muted small">
        Finds YouTube videos about the position on the board in the channels you choose: videos and chapters that name its opening (the
        exact variation first), and the speedrun games that reach it, at the time in their video. It uses YouTube’s own Data API (the
        YouTube API Services). Videos aren’t downloaded: they play in YouTube’s embedded player. What’s kept of each video (title, a
        shortened description, tags, chapters, length) stays on this device, never synced or in backups, and is refreshed or dropped after
        30 days, as YouTube’s rules ask. Positions you tag in a video as it plays (<i>Tag positions</i>) are yours: the video’s id, your
        positions and their times, synced and in backups.
      </p>
      <SharedKeyNote signedIn={!!s.lichessToken} account={s.lichessAccount} ownKey={!!s.youtubeApiKey} status={shared} />

      {/* Open when it matters: a key is saved, or there's no shared key here. */}
      <details className="yt-own" open={!!s.youtubeApiKey || shared === null || shared?.shared === false || undefined}>
        <summary>
          <h3>Your own key (optional)</h3>
        </summary>
        <div className="col">
          <p className="muted small">
            With an API key of your own, Tabiya uses it instead of the shared one: Google gives each key 10,000 units a day, and it works without
            signing in. It stays on this device (not synced or in backups: paste it on each device you want it on).
          </p>
          <details>
            <summary>How to make your API key (free, about five minutes)</summary>
            <ol className="yt-steps small">
              <li>
                Go to{' '}
                <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">
                  console.cloud.google.com
                </a>{' '}
                and sign in with a Google account. Make a project: the project menu at the top → <i>New project</i>, any name → <i>Create</i> (no
                billing needed).
              </li>
              <li>
                In <i>APIs &amp; Services → Library</i>, search for <b>YouTube Data API v3</b>, open it and press <i>Enable</i>.
              </li>
              <li>
                In <i>APIs &amp; Services → Credentials</i>, choose <i>Create credentials → API key</i>.
              </li>
              <li>
                Restrict it, so it’s no use to anyone else: under <i>Application restrictions</i> choose <i>Websites</i>, press <i>Add</i> and enter{' '}
                <code>{origin}/*</code>; under <i>API restrictions</i> choose <i>Restrict key</i> and tick only <i>YouTube Data API v3</i>. Then{' '}
                <i>Create</i> (or <i>Save</i>, if Google made the key first: open it from the list to restrict it).
              </li>
              <li>
                Copy the key (it starts with <code>AIza</code>) and paste it below.
              </li>
            </ol>
            <p className="muted small">
              Google gives each project 10,000 units a day, free. Indexing a channel takes about 2 units per 50 videos (a channel with 2,000
              videos: about 80), each update after that a few units per channel, and a YouTube search 100. Restricted this way the key only works
              from this site.
            </p>
          </details>

          <label className="field">
            <span>Your YouTube API key</span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              defaultValue={s.youtubeApiKey}
              key={s.youtubeApiKey}
              placeholder="AIza…"
              onBlur={(e) => e.target.value.trim() !== s.youtubeApiKey && updateSettings({ youtubeApiKey: e.target.value.trim() })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              style={{ maxWidth: 360 }}
            />
          </label>
          <div className="muted small">
            {s.youtubeApiKey ? 'Key saved on this device; it’s used instead of the shared key. Empty the box to go back to the shared key.' : 'Paste the key, then press Enter or tap outside the box to save it.'}
          </div>
        </div>
      </details>

      <h3>Channels</h3>
      {channels.length ? (
        <div className="yt-channels">
          {channels.map((ref) => {
            const c = found(ref);
            return (
              <div key={ref} className="yt-channel small">
                {c?.thumb && <img src={c.thumb} alt="" loading="lazy" />}
                <b>{c?.title ?? ref}</b>
                <span className="muted">
                  {c ? `${c.handle ?? ref} · ${c.videos} videos${c.complete ? '' : ' so far'}` : 'not looked up yet'}
                </span>
                <button className="small ghost" title="Take it off the list" onClick={() => void setChannels(channels.filter((x) => x !== ref))}>
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="muted small">No channels yet.</div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          add(adding);
        }}
      >
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="@handle, channel id or address" aria-label="Add a channel" style={{ maxWidth: 280 }} />
        <button className="small" type="submit">
          Add
        </button>
      </form>
      {addError && <div className="note bad">{addError}</div>}
      {!!suggestions.length && (
        <div className="row small">
          <span className="muted">Suggestions:</span>
          {suggestions.map((c) => (
            <button key={c} className="small chip-btn" onClick={() => add(c)}>
              + {c}
            </button>
          ))}
        </div>
      )}

      <h3>Speedrun series</h3>
      <p className="muted small">
        A series of a channel’s videos (the words their titles share, or a playlist’s address) and the Lichess or Chess.com account its
        games are played on. The account’s games download like a scouted player’s (Builder → Players). Games linked in a video’s
        description, or whose opponent a chapter names, are sure. For an account used only for the series, the other games are lined up
        with the videos by their times: each video shows a run of games played one after another before it came out, and their lengths
        have to add up to the video’s. Each link says how sure it is.
      </p>
      {series.map((x) => (
        <SeriesRow
          key={x.id}
          series={x}
          channels={channels}
          onChange={(next) => void setSeries(series.map((y) => (y.id === x.id ? next : y)))}
          onRemove={() => void setSeries(series.filter((y) => y.id !== x.id))}
        />
      ))}
      <div>
        <button
          className="small"
          disabled={!channels.length}
          onClick={() =>
            void setSeries([...series, { id: uid(), name: 'Speedrun', channel: channels[0] ?? '', match: 'speedrun', site: 'lichess', account: '', dedicated: true }])
          }
        >
          + Add a series
        </button>
      </div>

      <h3>The index</h3>
      <p className="muted small" style={{ margin: 0 }}>
        Add a few channels above (tap a suggestion), then update the index. The builder’s <i>Videos</i> pane then shows videos about the
        position (on a phone it’s a tab; on a computer, add it with a pane’s <b>+</b>). It updates by itself once a day while the finder is
        shown.
      </p>
      {!s.youtubeAgreedAt && (
        <p className="muted small">
          By updating the index you agree to be bound by the{' '}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
            YouTube Terms of Service
          </a>{' '}
          and accept the privacy note below (and{' '}
          <a href="https://www.google.com/policies/privacy" target="_blank" rel="noreferrer">
            Google’s Privacy Policy
          </a>
          ).
        </p>
      )}
      <div className="row">
        {upd.running ? (
          <button onClick={stopIndexUpdate}>Stop</button>
        ) : (
          <button
            className="primary"
            disabled={!access || !channels.length}
            onClick={async () => {
              if (!s.youtubeAgreedAt) await updateSettings({ youtubeAgreedAt: Date.now() });
              void startIndexUpdate();
            }}
          >
            {s.youtubeAgreedAt ? 'Update the index now' : 'Agree and update the index'}
          </button>
        )}
        <span className="muted small">
          {summary?.videos ?? 0} videos · {summary?.lastUpdate ? `last updated ${timeAgo(summary.lastUpdate)}` : 'never updated'}
          {access && 'sharedToken' in access
            ? shared?.shared &&
              ` · shared key used today: ${(shared.used?.units ?? summary?.shared?.used ?? 0).toLocaleString()} of ${SHARED_USER_DAILY.toLocaleString()} units, all your devices together (resets at midnight Pacific time)`
            : ` · quota used today: ${(summary?.quota ?? 0).toLocaleString()} of ${DAILY_QUOTA.toLocaleString()} units (resets at midnight Pacific time)`}
        </span>
      </div>
      {upd.running && upd.progress && (
        <div className="muted small">
          {upd.progress.phase}… {upd.progress.added} videos added
          {upd.progress.refreshed ? `, ${upd.progress.refreshed} refreshed` : ''}
        </div>
      )}
      {!upd.running && upd.result && (
        <div className="muted small">
          {upd.result.stopped ?? 'Up to date.'} {upd.result.added} videos added
          {upd.result.refreshed ? `, ${upd.result.refreshed} refreshed` : ''}
          {upd.result.removed ? `, ${upd.result.removed} dropped` : ''}.
          {upd.result.problems.map((p) => ` ${p.ref}: ${p.message}`).join('')}
        </div>
      )}
      {!upd.running && (upd.error ?? summary?.lastError) && <div className="note bad">{upd.error ?? summary?.lastError}</div>}
      <div className="row">
        <button className="small" onClick={() => setDemo(!demo)}>
          {demo ? 'Hide the video finder' : 'Try the video finder'}
        </button>
        <button
          className="small danger"
          disabled={upd.running || !summary?.videos}
          onClick={() =>
            confirm('Delete the video index on this device? It doesn’t change anything on YouTube, and updating it again uses quota.') && void clearIndex()
          }
        >
          Delete the video index
        </button>
      </div>
      {demo && <VideoFinderDemo />}
      <PrivacyNote />
    </div>
  );
}

/** Which key the finder uses: your own, Tabiya's shared one (signed in with Lichess), or none yet. */
function SharedKeyNote({ signedIn, account, ownKey, status }: { signedIn: boolean; account: string; ownKey: boolean; status: SharedKeyStatus | null | undefined }) {
  const limits = `Each user gets ${SHARED_USER_DAILY.toLocaleString()} units a day, all their devices together (indexing a channel of 1,000 videos takes about 40), and up to ${SHARED_USER_SEARCHES} YouTube searches.`;
  if (ownKey) return <div className="note small">Using your own API key (below). Without it, Tabiya’s shared key is used once you’re signed in with Lichess.</div>;
  if (status === null || status?.shared === false)
    return <div className="note small">Tabiya’s shared YouTube key isn’t available on this site right now. You can add your own key below.</div>;
  if (!signedIn)
    return (
      <div className="note small col" style={{ gap: 6 }}>
        <span>No key to make: sign in with Lichess (free) and the finder uses Tabiya’s shared YouTube key. {limits}</span>
        <span>
          <ConnectLichessButton />
        </span>
      </div>
    );
  if (status?.signedIn === false)
    return (
      <div className="note bad small">
        Lichess didn’t accept your sign-in, so the shared key can’t be used. Connect Lichess again (Settings → Accounts), or add your own key below.
      </div>
    );
  return (
    <div className="note small">
      Uses Tabiya’s shared YouTube key, as you’re signed in with Lichess{account ? ` (${account})` : ''}. {limits}
    </div>
  );
}

/**
 * The video finder's privacy note and YouTube's terms (YouTube's developer policies ask for both). Open
 * when the finder's Privacy link brought you here.
 */
function PrivacyNote() {
  return (
    <details id="yt-privacy" open={(typeof location !== 'undefined' && location.hash.includes('go=yt-privacy')) || undefined}>
      <summary className="small">Privacy and YouTube’s terms</summary>
      <div className="col small muted" style={{ gap: 6, marginTop: 6 }}>
        <p style={{ margin: 0 }}>
          The video finder uses the YouTube API Services. By using it you agree to be bound by the{' '}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
            YouTube Terms of Service
          </a>
          . What YouTube and Google receive (your requests to the API with your own key, the thumbnails, the videos you play in YouTube’s
          embedded player, which runs in its privacy-enhanced mode) is covered by{' '}
          <a href="https://www.google.com/policies/privacy" target="_blank" rel="noreferrer">
            Google’s Privacy Policy
          </a>
          .
        </p>
        <p style={{ margin: 0 }}>
          <b>On this device</b>: the video index (each video’s title, a shortened description, tags, chapters, length, channel and thumbnail
          address) is kept in this browser’s storage, not synced or in backups, and refreshed or deleted after 30 days. Your channels and
          speedrun series are settings (synced to your other devices if you turned sync on). The positions you tag in videos (each video’s id,
          your positions and their times: nothing from YouTube’s API) sync the same way and are in backups. Your own API key, if you add one, stays on this
          device. Tabiya has no ads and no analytics.
        </p>
        <p style={{ margin: 0 }}>
          <b>With Tabiya’s shared key</b>, the requests go through Tabiya’s server (a Cloudflare Worker), which adds the key and passes
          YouTube’s answer straight back without keeping it. To know it’s you, it asks Lichess whose sign-in it is (sending your Lichess
          token to lichess.org) and remembers your Lichess username for a day by a fingerprint (hash) of the token, never the token itself; it
          counts the units you use each day under that username. The counts start again every day. With your own key, your browser asks
          YouTube directly and Tabiya’s server isn’t involved.
        </p>
        <p style={{ margin: 0 }}>
          <b>Deleting</b>: <i>Delete the video index</i> above deletes what’s kept on this device; it doesn’t change anything on YouTube
          (that’s done on YouTube itself). What the server keeps lasts a day at most. Questions:{' '}
          <a href={`${REPO}/issues`} target="_blank" rel="noreferrer">
            Tabiya’s issue tracker
          </a>
          .
        </p>
      </div>
    </details>
  );
}

function SeriesRow({
  series,
  channels,
  onChange,
  onRemove,
}: {
  series: SpeedrunSeries;
  channels: string[];
  onChange: (s: SpeedrunSeries) => void;
  onRemove: () => void;
}) {
  const player = useLiveQuery(async () => (await seriesPlayer(series)) ?? null, [series.site, series.account]);
  const [status, setStatus] = useState<SeriesStatus | 'checking'>();
  const set = (patch: Partial<SpeedrunSeries>) => {
    setStatus(undefined);
    onChange({ ...series, ...patch });
  };
  return (
    <div className="yt-series small">
      <div className="row">
        <label className="field">
          <span>Name</span>
          <input defaultValue={series.name} onBlur={(e) => e.target.value !== series.name && set({ name: e.target.value })} style={{ width: 160 }} />
        </label>
        <label className="field">
          <span>Channel</span>
          <select value={series.channel} onChange={(e) => set({ channel: e.target.value })}>
            {!channels.includes(series.channel) && <option value={series.channel}>{series.channel || '—'}</option>}
            {channels.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Title words or playlist address</span>
          <input defaultValue={series.match} onBlur={(e) => e.target.value !== series.match && set({ match: e.target.value.trim() })} style={{ width: 200 }} />
        </label>
      </div>
      <div className="row">
        <label className="field">
          <span>Played on</span>
          <select value={series.site} onChange={(e) => set({ site: e.target.value as SpeedrunSeries['site'] })}>
            <option value="lichess">Lichess</option>
            <option value="chesscom">Chess.com</option>
          </select>
        </label>
        <label className="field">
          <span>Account</span>
          <input
            defaultValue={series.account}
            placeholder="username"
            onBlur={(e) => e.target.value.trim() !== series.account && set({ account: e.target.value.trim() })}
            style={{ width: 160 }}
          />
        </label>
        <label className="check" title="Only the series is played on this account: its games are lined up with the videos by their times">
          <input type="checkbox" checked={series.dedicated} onChange={(e) => set({ dedicated: e.target.checked })} />
          Used only for this series
        </label>
        <button className="small ghost" onClick={() => confirm(`Remove the series “${series.name}”?`) && onRemove()}>
          Remove
        </button>
      </div>
      <div className="row muted">
        {!series.account ? (
          'Enter the account its games are played on.'
        ) : player === undefined ? null : player ? (
          <>
            <span>
              Its games: {siteName(series.site)} account of <b>{player.name}</b> (Builder → Players).
            </span>
            <button
              className="small"
              disabled={status === 'checking'}
              onClick={() => {
                setStatus('checking');
                void seriesStatus(series).then(setStatus, () => setStatus(undefined));
              }}
            >
              Check the links
            </button>
            {status === 'checking' && <span>Lining up…</span>}
            {status && status !== 'checking' && (
              <span>
                {status.videos} videos of the series in the index, {status.games} games downloaded, {status.linked} of them linked to a video.
              </span>
            )}
          </>
        ) : (
          <>
            <span>The account’s games aren’t downloaded yet.</span>
            <button className="small" onClick={() => void addSeriesPlayer(series)}>
              Download its games
            </button>
          </>
        )}
      </div>
    </div>
  );
}
