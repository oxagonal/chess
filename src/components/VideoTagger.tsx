/**
 * Follow-along tagging (the video finder's "Tag positions"): the video plays in YouTube's embedded player
 * and a board sits under it (on a phone) or beside it, never over it. Choose where the moves start, then
 * play them as the video does: each position is stamped with the player's current time. Take back fixes a
 * wrong move, ◀ ▶ step along the moves (to play another line from an earlier position), −10s / +10s skip
 * through the video, Mark here sets the board's position to the time now. Save keeps the video's timeline
 * (src/lib/videoTags.ts, the synced videoTags table).
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Board } from './Board';
import { YouTubeLogo, YouTubePlayer, type PlayerHandle } from './VideoPlayer';
import { ACTION_ICONS, BAR_ICONS, STEP_ICONS } from './icons';
import { deleteVideoTags, saveVideoTags, useVideoTags } from '../db/videoTags';
import { compactLine, posFromFen, START_KEY, type Color } from '../lib/chess';
import { formatTimestamp } from '../lib/videoText';
import { markHere, playTagMove, stepTag, startTagging, tagChanged, tagKey, tagPosition, takeBackTag, unmark, type TagSession } from '../lib/videoTags';

export interface VideoTaggerProps {
  videoId: string;
  /** From the index, when the video is in it (the player shows it too). */
  title?: string;
  /** Where the player starts (the second the finder's player was at). */
  start: number;
  /** The finder's position: its key and the moves to it. */
  from: { key: string; sans: readonly string[] };
  /** Closed: where the video got to, for the finder's player to carry on from. */
  onClose: (at: number) => void;
}

type StartChoice = 'here' | 'start' | 'fen';

export function VideoTagger({ videoId, title, start, from, onClose }: VideoTaggerProps) {
  const saved = useVideoTags(videoId);
  const [player, setPlayer] = useState<PlayerHandle>();
  const [choice, setChoice] = useState<StartChoice>(from.sans.length ? 'here' : 'start');
  const [fen, setFen] = useState('');
  const [session, setSession] = useState<TagSession>();
  const [orientation, setOrientation] = useState<Color>('white');
  const [note, setNote] = useState<string>();
  const [last, setLast] = useState(start);
  const now = () => player?.time() ?? last;

  // Remember where the video is, for handing back on close (the player goes with this view).
  useEffect(() => {
    if (!player) return;
    const t = setInterval(() => setLast(player.time()), 1000);
    return () => clearInterval(t);
  }, [player]);

  // Escape closes (asking first if there's something unsaved).
  const dirty = !!session && tagChanged(session, saved?.marks);
  const close = () => {
    if (dirty && !confirm('Close without saving your tags?')) return;
    onClose(now());
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The start chosen, before tagging: shown on the board.
  const preview = useMemo(() => {
    if (choice === 'fen') return fen.trim() ? startTagging({ fen }) : undefined;
    return startTagging(choice === 'here' ? { sans: from.sans } : {});
  }, [choice, fen, from.sans]);
  const fenBad = choice === 'fen' && !!fen.trim() && !posFromFen(fen);

  const begin = () => {
    const s = startTagging({ ...(choice === 'here' ? { sans: from.sans } : choice === 'fen' ? { fen } : {}), existing: saved?.marks ?? [], sec: now() });
    if (!s) return;
    setSession(s);
    setNote(undefined);
  };
  const save = async () => {
    if (!session) return;
    const row = await saveVideoTags(videoId, session);
    setNote(row ? `Saved: ${row.marks.length} position${row.marks.length === 1 ? '' : 's'} in this video.` : 'Saved: this video has no tags now.');
  };

  const s = session ?? preview;
  const pos = s ? tagPosition(s) : undefined;
  const key = s ? tagKey(s) : START_KEY;
  const mark = session?.marks.get(key);
  const lastStep = session && session.cursor ? session.steps[session.cursor - 1] : undefined;
  const madeHere = session ? [...session.marks.keys()].filter((k) => !saved?.marks.some((m) => m[0] === k)).length : 0;
  const total = session?.marks.size ?? saved?.marks.length ?? 0;
  const skip = (by: number) => player?.seek(player.time() + by);

  return createPortal(
    <div className="vt" role="dialog" aria-label="Tag positions in this video">
      <div className="vt-head">
        <YouTubeLogo href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} />
        <div className="vt-title">
          <b>Tag positions</b>
          {title && <span className="muted small">{title}</span>}
        </div>
        <button className="small ghost" onClick={close} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="vt-main">
        <div className="vt-video">
          <YouTubePlayer videoId={videoId} start={start} onHandle={setPlayer} title={title} />
          <div className="vt-skip">
            <button className="small" disabled={!player} onClick={() => skip(-10)} title="Back 10 seconds in the video">
              −10s
            </button>
            <span className="muted small vt-time">{formatTimestamp(last)}</span>
            <button className="small" disabled={!player} onClick={() => skip(10)} title="Ahead 10 seconds in the video">
              +10s
            </button>
            <button className="small" disabled={!player} onClick={() => skip(30)} title="Ahead 30 seconds in the video">
              +30s
            </button>
          </div>
        </div>
        <div className="vt-side">
          <div className="vt-board">
            {pos ? (
              <Board
                pos={pos}
                orientation={orientation}
                interactive={!!session && !!player}
                lastMove={lastStep?.uci}
                onMove={(uci) => session && setSession(playTagMove(session, uci, now()))}
              />
            ) : (
              <div className="vt-noboard muted small">{fenBad ? 'That FEN isn’t a position.' : 'Paste a FEN to start from.'}</div>
            )}
          </div>
          {!session ? (
            <div className="col vt-setup">
              <div className="small">Where do the video’s moves start?</div>
              <div className="segmented">
                {from.sans.length > 0 && (
                  <button className={`small ${choice === 'here' ? 'active' : ''}`} onClick={() => setChoice('here')}>
                    This position
                  </button>
                )}
                <button className={`small ${choice === 'start' ? 'active' : ''}`} onClick={() => setChoice('start')}>
                  Start position
                </button>
                <button className={`small ${choice === 'fen' ? 'active' : ''}`} onClick={() => setChoice('fen')}>
                  FEN
                </button>
              </div>
              {choice === 'here' && <div className="muted small">After {compactLine([...from.sans.slice(-6)], from.sans.length - Math.min(6, from.sans.length))}</div>}
              {choice === 'fen' && <input className="vt-fen" value={fen} onChange={(e) => setFen(e.target.value)} placeholder="A FEN" spellCheck={false} aria-label="FEN to start from" />}
              <div className="row vt-actions">
                {/* (Not before the tags saved before are read: saving would drop them.) */}
                <button className="primary" disabled={!player || !preview || saved === undefined} onClick={begin}>
                  Start tagging at {formatTimestamp(last)}
                </button>
                <button className="ghost small" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')} title="Flip the board">
                  {BAR_ICONS.flip} Flip
                </button>
              </div>
              <div className="muted small">
                Start when the video shows this position (it’s marked at that time), then play the moves on the board as the video plays them:
                each position gets the video’s time.
                {saved?.marks.length ? ` You tagged ${saved.marks.length} position${saved.marks.length === 1 ? '' : 's'} in this video before; they stay.` : ''}
              </div>
              {!player && <div className="muted small">Waiting for YouTube’s player…</div>}
              {!!saved?.marks.length && (
                <button className="small danger vt-delete" onClick={() => confirm('Delete your tags for this video?') && void deleteVideoTags(videoId)}>
                  Delete this video’s tags
                </button>
              )}
            </div>
          ) : (
            <div className="col vt-tagging">
              <div className="row vt-controls">
                <button className="small" disabled={!session.cursor} onClick={() => setSession(takeBackTag(session))} title="Take back the last move and its time">
                  {ACTION_ICONS.takeBack} Take back
                </button>
                <button className="small" disabled={!session.cursor} onClick={() => setSession(stepTag(session, -1))} aria-label="Back a move" title="Back a move (keeps its time)">
                  {STEP_ICONS.back}
                </button>
                <button className="small" disabled={session.cursor >= session.steps.length} onClick={() => setSession(stepTag(session, 1))} aria-label="Forward a move" title="Forward a move">
                  {STEP_ICONS.forward}
                </button>
                <button className="small" disabled={!player} onClick={() => setSession(markHere(session, now()))} title="Mark this position at the video's time now">
                  Mark here
                </button>
                <button className="small ghost" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')} aria-label="Flip the board" title="Flip the board">
                  {BAR_ICONS.flip}
                </button>
              </div>
              <div className="small vt-here">
                {mark ? (
                  <>
                    This position: <b>at {formatTimestamp(mark.sec)}</b>{' '}
                    <button className="linklike" onClick={() => player?.seek(mark.sec)}>
                      watch
                    </button>{' '}
                    ·{' '}
                    <button className="linklike" onClick={() => setSession(unmark(session, key))}>
                      remove
                    </button>
                  </>
                ) : (
                  <span className="muted">This position isn’t marked.</span>
                )}
              </div>
              <div className="vt-moves" aria-label="Moves played">
                {session.steps.length ? (
                  session.steps.map((st, i) => {
                    const m = session.marks.get(st.key);
                    return (
                      <button key={i} className={`vt-move ${i === session.cursor - 1 ? 'current' : ''} ${i >= session.cursor ? 'after' : ''}`} onClick={() => setSession(stepTag(session, i + 1 - session.cursor))}>
                        {st.label}
                        {m && <span className="vt-sec">{formatTimestamp(m.sec)}</span>}
                      </button>
                    );
                  })
                ) : (
                  <span className="muted small">Play the video’s moves on the board.</span>
                )}
              </div>
              <div className="row vt-actions">
                <button className="primary" disabled={!dirty} onClick={() => void save()}>
                  Save
                </button>
                <span className="muted small">
                  {total} position{total === 1 ? '' : 's'} tagged{madeHere ? `, ${madeHere} new` : ''}
                  {dirty ? ' · not saved yet' : ''}
                </span>
              </div>
              {note && <div className="muted small">{note}</div>}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
