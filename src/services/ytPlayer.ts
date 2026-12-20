/**
 * YouTube's embedded player, through its IFrame Player API (https://developers.google.com/youtube/iframe_api_reference):
 * the video finder plays videos in it, and follow-along tagging reads its current time. The player is
 * YouTube's own, unchanged: Tabiya never covers, resizes below 200x200 or alters it (YouTube API
 * Services Developer Policies III.I.6), and nothing is downloaded.
 */

/** The parts of the IFrame API's player this app uses. */
export interface YTPlayer {
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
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
    YT?: YTNamespace & { loaded?: number };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_SRC = 'https://www.youtube.com/iframe_api';
/** Privacy-enhanced mode: YouTube's own embed that doesn't store cookies until the video plays. */
export const PLAYER_HOST = 'https://www.youtube-nocookie.com';
/** YouTube's player state "playing". */
export const PLAYING = 1;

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
  if (code === 101 || code === 150 || code === 153) return 'Its owner doesn’t allow it to play outside YouTube.';
  if (code === 100) return 'It’s gone or private.';
  return 'YouTube’s player couldn’t play it.';
}
