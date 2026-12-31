import { oldIcon, screenNote } from '../lib/screenFit';
import { useEffect, useState } from 'react';
import type { PageProps } from '../App';
import { href, navigate, replaceHash } from '../router';
import { ThumbChoice } from '../components/ThumbChoice';
import { BOARD_LAYOUTS, BoardLayoutChoice } from '../components/BoardButtons';
import { MoveIconsChoice } from '../components/PieceIcon';
import { SoundChoice } from '../components/SoundChoice';
import { useLiveQuery } from 'dexie-react-hooks';
import { updateSettings, useSettings, type AppSettings } from '../db/settings';
import { LichessAccount } from '../components/LichessConnect';
import { StopLock } from '../components/StopLock';
import { GameRangeSelect } from '../components/GameRangeSelect';
import { db } from '../db/db';
import { LICHESS_BANDS, POOL_LABEL, bandLabel, toLichessRating, type RatingPool } from '../lib/ratings';
import { TIME_CLASSES } from '../lib/importers/common';
import { fetchLichessRatings } from '../lib/importers/lichess';
import { fetchChessComRatings } from '../lib/importers/chesscom';
import { effectiveBands } from '../services/coverage';
import { clearExplorerCache } from '../services/explorer';
import { deleteAllGames } from '../services/sync';
import { download, exportBackup, importBackup, wipeEverything } from '../services/backup';
import type { ProbabilitySource } from '../lib/types';
import { SyncPanel } from '../components/SyncPanel';
import { AboutPanel } from '../components/AboutPanel';
import { useSyncStatus } from '../services/cloudSync';
import { AnswerTimerInput } from '../components/AnswerTimerInput';
import { AppBadgeSetting } from '../components/AppBadgeSetting';
import { MemoryFitSetting } from '../components/MemoryFitSetting';
import { EngineHereSetting } from '../components/EngineHereSetting';
import { VideoListSettings } from '../components/VideoListSettings';
import { UsagePanel } from '../components/UsagePanel';
import { PageHeader } from '../components/ui';
import { SETTINGS_SECTIONS, settingsSection, type SettingsSection } from '../lib/settingsSections';
import type { ReactNode } from 'react';

const SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

/** Back to the top of the page. */
function toTop() {
  window.scrollTo(0, 0);
}

/** The rarer settings of a section, a tap away (collapsed). */
function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="settings-more">
      <summary>{label}</summary>
      <div className="col settings-more-body">{children}</div>
    </details>
  );
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export function SettingsPage({ route }: Partial<PageProps> = {}) {
  const s = useSettings();
  // Opened to a part (#/settings?go=set-connections, from Home's Getting started): its section, scrolled to it.
  const go = route?.query.get('go');
  // One section at a time (#/settings?s=board), picked in the bar at the top: the page was six screens on a phone.
  const section = settingsSection(route?.query.get('s'), go);
  const shown = (id: SettingsSection) => section === id;
  useEffect(() => {
    if (!go) return;
    const t = setTimeout(() => document.getElementById(go)?.scrollIntoView({ block: 'start' }), 300);
    return () => clearTimeout(t);
  }, [go]);
  const cacheCount = useLiveQuery(() => db.explorerCache.count(), []);
  const gameCount = useLiveQuery(() => db.games.where('source').anyOf('lichess', 'chesscom').count(), []);
  const [msg, setMsg] = useState<string | null>(null);
  const [detected, setDetected] = useState<string | null>(null);
  const sync = useSyncStatus();
  const synced = sync.connected;
  if (!s.loaded) return null;
  const set = (patch: Partial<AppSettings>) => updateSettings(patch);

  const detect = async () => {
    setDetected('Looking up ratings…');
    const parts: string[] = [];
    try {
      if (s.lichessUsername) {
        const r = await fetchLichessRatings(s.lichessUsername);
        parts.push(`Lichess: ${Object.entries(r).filter(([k]) => ['bullet', 'blitz', 'rapid', 'classical'].includes(k)).map(([k, v]) => `${k} ${v}`).join(', ')}`);
        const best = r.rapid ?? r.blitz ?? r.classical;
        if (best) await set({ rating: best, ratingPool: 'lichess' });
      } else if (s.chesscomUsername) {
        const r = await fetchChessComRatings(s.chesscomUsername);
        parts.push(`Chess.com: ${Object.entries(r).map(([k, v]) => `${k} ${v}`).join(', ')}`);
        if (r.rapid) await set({ rating: r.rapid, ratingPool: 'chesscom-rapid' });
        else if (r.blitz) await set({ rating: r.blitz, ratingPool: 'chesscom-blitz' });
      } else parts.push('Enter a username first.');
    } catch (e) {
      parts.push((e as Error).message);
    }
    setDetected(parts.join(' · '));
  };

  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 3000);
  };

  return (
    <div className="col settings-page" style={{ gap: 16, maxWidth: 900 }}>
      <PageHeader title="Settings" />
      {/* The sections, one shown at a time: the same settings as ever, a screen or two each. (Kept at the top while
          you scroll on a computer.) */}
      <nav className="settings-jump" aria-label="Sections">
        {SETTINGS_SECTIONS.map((x) => (
          <a
            key={x.id}
            className={`settings-tab ${x.id === section ? 'active' : ''}`}
            href={href('settings', { s: x.id })}
            aria-current={x.id === section ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              replaceHash(href('settings', { s: x.id }));
              toTop();
            }}
          >
            {x.label}
          </a>
        ))}
      </nav>
      {msg && <div className="note">{msg}</div>}

      {shown('accounts') && (
        <>
          <div className="panel col" id="set-connections">
            <h2>Connections</h2>
            <h3>Lichess</h3>
            <LichessAccount />
            <h3>Chess.com</h3>
            <label className="field">
              <span>Chess.com username (game import)</span>
              <input defaultValue={s.chesscomUsername} onBlur={(e) => set({ chesscomUsername: e.target.value.trim() })} />
            </label>
            <SyncPanel embedded />
            <p className="muted small">
              {synced
                ? `Everything is stored in this browser and synced through your Tabiya account.`
                : 'Everything is stored in this browser only.'}{' '}
              Usernames are only sent to lichess.org / chess.com to download your games. The Lichess connection stays on this device (never synced
              or in backups) and is only sent to lichess.org.
            </p>
          </div>

          <StopLock />

          <div className="panel col" id="set-import">
            <h2>Game import</h2>
            <div className="row">
              <label className="field">
                <span>Import games since</span>
                <input type="date" value={s.importSince} onChange={(e) => set({ importSince: e.target.value })} />
              </label>
            </div>
            <div className="row">
              <span className="muted small">Time controls:</span>
              {TIME_CLASSES.map((t) => (
                <label key={t} className="check">
                  <input type="checkbox" checked={s.importTimeClasses.includes(t)} onChange={() => set({ importTimeClasses: toggle(s.importTimeClasses, t) })} />
                  {t}
                </label>
              ))}
            </div>
          </div>
        </>
      )}

      {shown('training') && (
        <>
          <div className="panel col" id="set-training">
            <h2>Training</h2>
            <div className="row">
              <label className="field">
                <span>New moves per day</span>
                <input type="number" min={0} max={500} value={s.newPerDay} onChange={(e) => set({ newPerDay: Number(e.target.value) })} style={{ width: 100 }} />
              </label>
              <label className="field" title="The positions your games reach most that your openings have no answer for yet: first in Today's Study, while your study focus is openings.">
                <span>Openings to fix per day</span>
                <input type="number" min={0} max={20} value={s.fixesPerDay} onChange={(e) => set({ fixesPerDay: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })} style={{ width: 100 }} />
                <small className="muted field-hint">A change starts tomorrow. 0: none.</small>
              </label>
              <label className="field">
                <span>Game reviews per day</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={s.gameReviewsPerDay}
                  onChange={(e) => set({ gameReviewsPerDay: Math.max(1, Number(e.target.value) || 1) })}
                  style={{ width: 100 }}
                />
                <small className="muted field-hint">Then Today checks game review off.</small>
              </label>
              <label className="check" title="Stockfish goes through your last two days' games while the app is open, so the 2–3 games worth reviewing from each session are picked for you. It steps aside while you review a game.">
                <input type="checkbox" checked={s.autoAnalyze} onChange={(e) => set({ autoAnalyze: e.target.checked })} />
                Analyze my new games in the background (to pick the ones worth reviewing)
              </label>
              <label className="check" title="In a game's review, at each mistake you haven't looked at yet: one try on the board at a better move before its questions (Stockfish's lines wait meanwhile). A miss is fine: the move is shown.">
                <input type="checkbox" checked={s.findBetterFirst} onChange={(e) => set({ findBetterFirst: e.target.checked })} />
                Find a better move before the questions (game review)
              </label>
            </div>
            <More label="More: retention, intervals, the answer timer, opponent speed">
            <div className="row">
              <label className="field">
                <span>Target retention</span>
                <select value={s.requestRetention} onChange={(e) => set({ requestRetention: Number(e.target.value) })}>
                  {[0.8, 0.85, 0.9, 0.93, 0.95, 0.97].map((r) => (
                    <option key={r} value={r}>
                      {Math.round(r * 100)}%
                    </option>
                  ))}
                </select>
                <small className="muted field-hint">Higher: more reviews. 90% suits most.</small>
              </label>
              <label className="field" title="A move whose position comes up in fewer than 1 in 100 of your games comes back later, so your reviews go to what you meet. It takes effect at each move's next answer.">
                <span>Retention, rare moves</span>
                <select value={s.rareRetention} onChange={(e) => set({ rareRetention: Number(e.target.value) })}>
                  {[0.75, 0.8, 0.85].map((r) => (
                    <option key={r} value={r}>
                      {Math.round(r * 100)}%
                    </option>
                  ))}
                  <option value={1}>Same as the rest</option>
                </select>
                <small className="muted field-hint">Under 1 game in 100. Lower: they come back later.</small>
              </label>
              <label className="field">
                <span>Max interval (days)</span>
                <input type="number" min={7} max={3650} value={s.maxIntervalDays} onChange={(e) => set({ maxIntervalDays: Number(e.target.value) })} style={{ width: 100 }} />
              </label>
              <label
                className="field"
                title="Seconds per move in reviews and drills (0 = off): a right answer in time is Good, slower Hard, and Easy when you play it at once (in the first quarter of the time, 2 s at most) on a move that's already in regular reviews and that you didn't miss last time"
              >
                <span>Answer timer (s)</span>
                <AnswerTimerInput />
                <small className="muted field-hint">In time: Good. Slower: Hard. 0 = off.</small>
              </label>
              <label className="field">
                <span>Opponent move speed</span>
                <select value={s.autoPlayDelayMs} onChange={(e) => set({ autoPlayDelayMs: Number(e.target.value) })}>
                  <option value={150}>Fast</option>
                  <option value={350}>Normal</option>
                  <option value={700}>Slow</option>
                </select>
              </label>
            </div>
            </More>
            <label className="check" title="Needs a Coverage run for the color or repertoire; without one, every new move is learned">
              <input type="checkbox" checked={s.trainOnlyLikely} onChange={(e) => set({ trainOnlyLikely: e.target.checked })} />
              Only learn new moves in positions as common as my coverage goal (moves I've learned keep coming up; rarer ones stay in my file, untrained)
            </label>
            <label className="check" title="A move of your openings you've learned, played right in a game since you last reviewed it, counts as a right answer at the time of the game. Daily and correspondence games don't count.">
              <input type="checkbox" checked={s.gamesAsReviews} onChange={(e) => set({ gamesAsReviews: e.target.checked })} />
              Opening moves I play right in my games count as reviewed
            </label>
            <MemoryFitSetting />
            <label className="field">
              <span>What's left of today, in the tab bar</span>
              <select value={s.tabBadges} onChange={(e) => set({ tabBadges: e.target.value as AppSettings['tabBadges'] })}>
                <option value="home">One number on Home</option>
                <option value="tabs">On each tab (Study, Tactics, Games)</option>
                <option value="none">None</option>
              </select>
            </label>
            <AppBadgeSetting />
          </div>

          <div className="panel col" id="set-ratings-shown">
            <h2>Ratings</h2>
            <label className="check">
              <input type="checkbox" checked={s.hideRatings} onChange={(e) => set({ hideRatings: e.target.checked })} />
              Hide ratings
            </label>
            <p className="muted small" style={{ margin: 0 }}>
              Yours, your opponents' and puzzles', and what you gained or lost, everywhere in Tabiya.
            </p>
            <details className="how-it-works small muted">
              <summary>Why</summary>
              A rating swings with
              every game and says little about how you're improving; your play does. As Noël Studer puts it: focus on
              learning and the rating follows (
              <a href="https://nextlevelchess.com/chess-rating-mindset/" target="_blank" rel="noreferrer">
                the rating mindset
              </a>
              ). The explorer's rating bands and Stockfish's strength in practical endgames stay: they're settings, not a score.
            </details>
          </div>

          <div className="panel col" id="set-rating">
            <h2>Your rating & move probabilities</h2>
            <p className="muted small">
              So the explorer and the coverage (“1 in N games”) count the moves played by people at your level. Type your rating, or press{' '}
              <i>Detect from my account</i> once your username is in Connections. The explorer's games are Lichess's, so a Chess.com rating is
              converted to Lichess's (roughly). Or use your own downloaded games as the source, below.
            </p>
            <div className="row">
              <label className="field">
                <span>Rating</span>
                <input type="number" value={s.rating} min={400} max={3200} step={10} onChange={(e) => set({ rating: Number(e.target.value) })} style={{ width: 100 }} />
              </label>
              <label className="field">
                <span>Rating pool</span>
                <select value={s.ratingPool} onChange={(e) => set({ ratingPool: e.target.value as RatingPool })}>
                  {(Object.keys(POOL_LABEL) as RatingPool[]).map((p) => (
                    <option key={p} value={p}>
                      {POOL_LABEL[p]}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={detect} style={{ alignSelf: 'flex-end' }}>
                Detect from my account
              </button>
            </div>
            {detected && <div className="muted small">{detected}</div>}
            <div className="muted small">
              ≈ Lichess {toLichessRating(s.rating, s.ratingPool)} → explorer bands: <b>{effectiveBands(s).map(bandLabel).join(', ')}</b>
            </div>
            <More label="More: rating bands, speeds, where the probabilities come from">
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={s.bandsMode === 'manual'} onChange={(e) => set({ bandsMode: e.target.checked ? 'manual' : 'auto' })} />
                Choose bands manually
              </label>
              {s.bandsMode === 'manual' &&
                LICHESS_BANDS.map((b) => (
                  <label key={b} className="check small">
                    <input type="checkbox" checked={s.manualBands.includes(b)} onChange={() => set({ manualBands: toggle(s.manualBands, b) })} />
                    {bandLabel(b)}
                  </label>
                ))}
            </div>
            <div className="row">
              <span className="muted small">Explorer speeds:</span>
              {SPEEDS.map((sp) => (
                <label key={sp} className="check small">
                  <input type="checkbox" checked={s.speeds.includes(sp)} onChange={() => set({ speeds: toggle(s.speeds, sp) })} />
                  {sp}
                </label>
              ))}
            </div>
            <div className="row">
              <label className="field">
                <span>Probability source</span>
                <select value={s.probabilitySource} onChange={(e) => set({ probabilitySource: e.target.value as ProbabilitySource })}>
                  <option value="lichess">Lichess games at my rating</option>
                  <option value="mygames">My own opponents (imported games)</option>
                  <option value="masters">Masters</option>
                </select>
              </label>
              {s.probabilitySource === 'mygames' && (
                <div className="field">
                  <span>Opponent games from</span>
                  <GameRangeSelect setting="opponentRange" />
                </div>
              )}
            </div>
            </More>
          </div>
        </>
      )}

      {shown('board') && (
        <>
          <div className="panel col" id="set-board">
            <h2>Board</h2>
            {/* How the buttons around a phone's board are laid out, on every board (components/BoardButtons). */}
            <More label={`The buttons around the board on a phone or tablet: ${BOARD_LAYOUTS.find((l) => l.id === s.boardLayout)?.name ?? 'Compact'}`}>
              <BoardLayoutChoice />
              <small className="muted">
                The same on every board: the builder, game review, training, model games, puzzles and endgames. On a computer every board has the same
                row of arrows under it.
              </small>
            </More>
            {/* On a phone: the main buttons on that side, and the move strip beside a smaller board. */}
            <ThumbChoice />
            {/* Moves written Nf3, or with the piece as an icon, like Chess.com's. */}
            <MoveIconsChoice />
            {/* Pointed at (tapped, on a phone) in a note, a Stockfish line or an explorer game (lib/boardPeek.ts). */}
            <div className="row thumb-choice" title="A move you point at (tap, on a phone) in a note, in Stockfish's lines or in the explorer's games: its position on the page's board, darkened, or on a small board next to it">
              <span>Moves you point at</span>
              <span className="segmented" role="group" aria-label="Where a move you point at is shown">
                <button type="button" className={`small ${s.smallPreview ? '' : 'active'}`} aria-pressed={!s.smallPreview} onClick={() => set({ smallPreview: false })}>
                  Darken the board
                </button>
                <button type="button" className={`small ${s.smallPreview ? 'active' : ''}`} aria-pressed={s.smallPreview} onClick={() => set({ smallPreview: true })}>
                  Small board
                </button>
              </span>
            </div>
            <label className="check" title="As in the Lichess app: keep one finger on the board and drag another from a square to a square for an arrow, or tap with it for a circle. A tap on an empty square clears them.">
              <input type="checkbox" checked={s.twoFingerDraw} onChange={(e) => set({ twoFingerDraw: e.target.checked })} />
              Draw arrows and circles with two fingers on a touch screen
            </label>
            <label className="check" title="Off: pieces jump straight to their squares — moves, takebacks and stepping through a game">
              <input type="checkbox" checked={s.boardAnimation} onChange={(e) => set({ boardAnimation: e.target.checked })} />
              Animate moves on the board
            </label>
            <SoundChoice />
            {/* The same colors, further apart: lighter text, panels a step clearer from the page (lib/contrast.ts). */}
            <label className="check" title="Lighter text and panels set further apart from the page, everywhere in the app">
              <input type="checkbox" checked={s.highContrast} onChange={(e) => set({ highContrast: e.target.checked })} />
              Higher contrast
            </label>
          </div>

          <div className="panel col" id="set-engine">
            <h2>Engine</h2>
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={s.engineEnabled} onChange={(e) => set({ engineEnabled: e.target.checked })} />
                Show Stockfish evaluations in the builder
              </label>
              <label className="field">
                <span>Search depth</span>
                <select value={s.engineDepth} onChange={(e) => set({ engineDepth: Number(e.target.value) })}>
                  {[12, 15, 18, 21, 24, 0].map((d) => (
                    <option key={d} value={d}>
                      {d === 0 ? '∞ unlimited (until you move on)' : d}
                      {d === 12 ? ' (fast, phones)' : d === 18 ? ' (default)' : d === 24 ? ' (slow, accurate)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted small">
              Common positions show Lichess's cloud evaluations instantly; Stockfish 19 then runs in your browser (offline too) to evaluate every
              move you see. Higher depth is more accurate but slower, especially on a phone.
            </p>
            <EngineHereSetting />
          </div>
        </>
      )}

      {shown('videos') && <VideoListSettings />}

      {shown('data') && (
        <>
          <div className="panel col" id="set-data">
            <h2>Data</h2>
            <UsagePanel />
            {s.hideGettingStarted && (
              <div className="row">
                <button className="small" onClick={() => void updateSettings({ hideGettingStarted: false }).then(() => navigate(''))}>
                  Show the Getting started guide on Home
                </button>
              </div>
            )}
            <div className="row">
              <button
                onClick={async () => download(`tabiya-backup-${new Date().toISOString().slice(0, 10)}.json`, await exportBackup())}
              >
                Export backup
              </button>
            </div>
            <More label="Restore a backup, clear the cache, delete data">
            <div className="row">
              <label className="btn">
                Restore backup…
                <input
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f || !confirm(synced ? 'Replace ALL current data with this backup — on all your synced devices?' : 'Replace ALL current data with this backup?')) return;
                    try {
                      await importBackup(await f.text());
                      flash('Backup restored.');
                    } catch (err) {
                      flash(`Restore failed: ${(err as Error).message}`);
                    }
                  }}
                />
              </label>
              <button onClick={async () => (await clearExplorerCache(), flash('Explorer cache cleared.'))}>
                Clear explorer cache ({cacheCount ?? 0})
              </button>
              <button
                className="danger"
                onClick={async () => confirm(
                      `Delete all games downloaded from Lichess and Chess.com${synced ? ' on all your synced devices' : ''}? Over-the-board games you entered are kept.`,
                    ) && (await deleteAllGames(), flash('Games deleted.'))}
              >
                Delete downloaded games ({gameCount ?? 0})
              </button>
              <button
                className="danger"
                onClick={async () =>
                  confirm(
                    synced
                      ? 'Delete EVERYTHING (repertoires, progress, games, settings) on all your synced devices? To clear only this device, disconnect sync first.'
                      : 'Delete EVERYTHING (repertoires, progress, games, settings)?',
                  ) && (await wipeEverything(), flash('All data deleted.'))
                }
              >
                Delete all data
              </button>
            </div>
            </More>
            <p className="muted small">
              {synced
                ? 'Restoring a backup or deleting data here applies to all your synced devices.'
                : 'Your data lives only in this browser. Export a backup regularly, especially before clearing browser data — or turn on sync above.'}
            </p>
          </div>

          <AboutPanel />
        </>
      )}
      {oldIcon() && (
        <p className="muted small settings-version">
          <b>Is the top of the screen blurred?</b> Your phone does that to icons added before December 26. Turn on <a href={href('settings', { go: 'set-sync' })}>sync</a>, add Tabiya to your home screen again from
          Safari, turn on sync there too, and delete this icon once your lines are there.
        </p>
      )}
      {/* (About, with the version, is in Data: the version is at the foot of every section all the same.) */}
      {!shown('data') && <p className="muted small settings-version">Version {__BUILD_COMMIT__}{screenNote() && <> · app {screenNote()}</>}</p>}
    </div>
  );
}
