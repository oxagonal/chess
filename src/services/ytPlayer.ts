/**
 * YouTube's embedded player, through its IFrame Player API (https://developers.google.com/youtube/iframe_api_reference):
 * Lessons (pages/Watch) plays its videos in it, reads its time and pauses it at the positions to solve.
 * It needs no key. The player is YouTube's own, unchanged: never covered, never under 200x200 (YouTube API Services
 * Developer Policies III.I.6), and nothing is downloaded. The page's address goes with it as its referrer, which YouTube
 * asks for (public/_headers).
 */

/** The parts of the IFrame API's player this app uses. */
export interface YTPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  getVideoData?(): { title?: string; author?: string };
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  loadVideoById(video: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  getPlayerState(): number;
  destroy(): void;
}

export interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      host?: string;
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: { onReady?: () => void; onError?: (e: { data: number }) => void; onStateChange?: (e: { data: number }) => void };
    },
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTLoaded;
    onYouTubeIframeAPIReady?: () => void;
  }
}
type YTLoaded = YTNamespace & { loaded?: number };

const API_SRC = 'https://www.youtube.com/iframe_api';
/** Privacy-enhanced mode: YouTube's own embed that doesn't store cookies until the video plays. */
export const PLAYER_HOST = 'https://www.youtube-nocookie.com';
/** YouTube's player states. */
export const PLAYING = 1;
export const PAUSED = 2;
/** Never played yet: loaded, or its picture up. */
export const NOT_STARTED = [-1, 5];

let loading: Promise<YTNamespace> | undefined;

/** Loads YouTube's IFrame Player API once (its script, from youtube.com). */
export function loadPlayerApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise<YTNamespace>((resolve, reject) => {
    const before = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      before?.();
      if (window.YT?.Player) resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = API_SRC;
    s.async = true;
    s.onerror = () => {
      loading = undefined;
      s.remove();
      reject(new Error('YouTube’s player couldn’t be loaded (offline?).'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Why a video won't play here, from the player's error code. */
export function playerErrorText(code: number): string {
  if (code === 101 || code === 150) return 'Its owner doesn’t allow it to play outside YouTube.';
  if (code === 153) return 'YouTube didn’t accept this page as a place to play it.';
  if (code === 100) return 'It’s gone or private.';
  return 'YouTube’s player couldn’t play it.';
}
