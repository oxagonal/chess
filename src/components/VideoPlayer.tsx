import { useEffect, useRef, useState } from 'react';
import { loadPlayerApi, PLAYER_HOST, PLAYING, playerErrorText, type YTPlayer } from '../services/ytPlayer';
import { watchUrl } from '../lib/videoMatch';
// YouTube's logo, "Full Color" for dark backgrounds (red icon, white wordmark): the PNG from YouTube's
// own download (brand.youtube/youtube-logo, linked from developers.google.com/youtube/terms/branding-guidelines),
// with its transparent margin cut off and resized to 60px tall (three times the 20px it's shown at),
// otherwise unchanged. The guidelines allow resizing, not recoloring or any other change. No stable
// Google-hosted URL serves the logo on its own (only zips), so it ships with the app. It's YouTube's
// trademark, not covered by Tabiya's license.
import ytLogo from '../assets/youtube/yt-logo-fullcolor-white.png';
import { friendlyError } from '../lib/friendlyError';

/** What the finder and the tagger ask of the player. */
export interface PlayerHandle {
  /** The second the video is at. */
  time(): number;
  seek(sec: number): void;
  playing(): boolean;
}

/**
 * YouTube's embedded player (IFrame Player API), at least 200x200 and never covered or changed
 * (Developer Policies III.I.6). It starts at `start` when made; `onHandle` gets its controls once it's
 * ready (and undefined when it goes). Re-made only for another video: to move in one, seek.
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
                seek: (sec) => p.seekTo(Math.max(0, sec), true),
                playing: () => p.getPlayerState() === PLAYING,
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
          <a href={watchUrl(videoId, startRef.current)} target="_blank" rel="noreferrer">
            Open it on YouTube
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * YouTube's logo, linked to YouTube, wherever the finder shows what YouTube's Data API gave (Developer
 * Policies III.F.2; YouTube Branding Guidelines, developers.google.com/youtube/terms/branding-guidelines):
 * the YouTube logo (not "developed with YouTube": Tabiya is useful without it) next to the feature, at
 * least 20px tall (the guidelines' minimum for Data API clients), with clear space around it at least
 * the size of the triangle in its icon (0.42 of its height: 9px), on the app's solid dark background,
 * never the page's most prominent element, unaltered.
 */
export function YouTubeLogo({ href = 'https://www.youtube.com' }: { href?: string }) {
  return (
    <a className="yt-logo" href={href} target="_blank" rel="noreferrer" title="YouTube">
      <img src={ytLogo} alt="YouTube" width={90} height={20} />
    </a>
  );
}
