import { useEffect, useRef, useState } from 'react';
import { loadPlayerApi, NOT_STARTED, PLAYER_HOST, PLAYING, playerErrorText, type YTPlayer } from '../services/ytPlayer';
import { friendlyError } from '../lib/friendlyError';

/** What a page asks of the player. */
export interface PlayerHandle {
  /** The second the video is at. */
  time(): number;
  /** Its length (0 until YouTube says). */
  seconds(): number;
  /** Its title and channel, once YouTube says. */
  about(): { title?: string; author?: string };
  playing(): boolean;
  play(): void;
  pause(): void;
  /** Goes to a second and plays from there. */
  playFrom(sec: number): void;
}

/**
 * YouTube's embedded player (services/ytPlayer), at least 200x200 and never covered or changed. It starts at `start`
 * when made; `onHandle` gets its controls once it's ready, and undefined when it goes. Made again only for another
 * video: to move in one, seek.
 */
export function YouTubePlayer({ videoId, start, onHandle, title }: { videoId: string; start?: number; onHandle?: (h: PlayerHandle | undefined) => void; title?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const startRef = useRef(start);
  const handleRef = useRef(onHandle);
  handleRef.current = onHandle;
  const [error, setError] = useState<string>();
  useEffect(() => {
    const box = host.current;
    if (!box) return;
    let off = false;
    let player: YTPlayer | undefined;
    setError(undefined);
    // YouTube replaces this element with its iframe: one React doesn't manage.
    const el = document.createElement('div');
    box.appendChild(el);
    loadPlayerApi()
      .then((YT) => {
        if (off) return;
        player = new YT.Player(el, {
          host: PLAYER_HOST,
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { start: Math.max(0, Math.floor(startRef.current ?? 0)), playsinline: 1, rel: 0, origin: location.origin },
          events: {
            onReady: () => {
              if (off || !player) return;
              const p = player;
              handleRef.current?.({
                time: () => Number(p.getCurrentTime()) || 0,
                seconds: () => Number(p.getDuration()) || 0,
                about: () => p.getVideoData?.() ?? {},
                playing: () => p.getPlayerState() === PLAYING,
                play: () => p.playVideo(),
                pause: () => p.pauseVideo(),
                playFrom: (sec) => {
                  const at = Math.max(0, sec);
                  // (Not started yet, it's told where to start: a phone may not let the page start a video, and then your tap on it does, from there.)
                  if (NOT_STARTED.includes(p.getPlayerState())) return p.loadVideoById({ videoId, startSeconds: at });
                  p.seekTo(at, true);
                  p.playVideo();
                },
              });
            },
            onError: (e) => !off && setError(playerErrorText(e.data)),
          },
        });
      })
      .catch((e: Error) => !off && setError(friendlyError(e, 'YouTube')));
    return () => {
      off = true;
      handleRef.current?.(undefined);
      try {
        player?.destroy();
      } catch {
        /* already gone */
      }
      box.replaceChildren();
    };
  }, [videoId]);
  return (
    <div className="ytp-wrap">
      <div className="ytp" ref={host} title={title} />
      {error && (
        <div className="note bad small">
          {error}{' '}
          <a href={`https://www.youtube.com/watch?v=${videoId}${startRef.current ? `&t=${Math.floor(startRef.current)}s` : ''}`} target="_blank" rel="noreferrer">
            Open it on YouTube
          </a>
        </div>
      )}
    </div>
  );
}
