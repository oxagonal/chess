/**
 * A stand-in for YouTube's player (dev server only, with the stand-ins on): no video, a clock that runs, play and pause,
 * ten seconds back and on, so Lessons can be tried without YouTube. It answers what services/ytPlayer uses.
 * `window.fakePlayer.rate` makes it run faster (the checks do).
 */
import type { YTPlayer } from '../services/ytPlayer';
import { lessonSeconds, lessonTitle } from './lessons';

declare global {
  interface Window {
    fakePlayer?: { rate: number; now?: YTPlayer };
  }
}
const say = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function fakePlayerApi() {
  window.fakePlayer = { rate: 1 };
  class Player implements YTPlayer {
    private at: number;
    private since?: number;
    /** Played or moved yet. Until then YouTube's says 0:00, wherever it's going to start. */
    private begun = false;
    private readonly length: number;
    private readonly box = document.createElement('div');
    private readonly text = document.createElement('div');
    private readonly button = document.createElement('button');
    private readonly timer: ReturnType<typeof setInterval>;
    constructor(el: HTMLElement, private readonly opts: { videoId: string; playerVars?: Record<string, string | number>; events?: { onReady?: () => void; onError?: (e: { data: number }) => void } }) {
      this.at = Number(opts.playerVars?.start ?? 0);
      this.length = lessonSeconds(opts.videoId);
      this.box.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:#0f0f10;color:#c9c9cf;font:14px Inter,sans-serif';
      const back = document.createElement('button');
      const on = document.createElement('button');
      back.textContent = '−10 s';
      on.textContent = '+10 s';
      back.onclick = () => this.seekTo(this.getCurrentTime() - 10);
      on.onclick = () => this.seekTo(this.getCurrentTime() + 10);
      this.button.onclick = () => (this.since === undefined ? this.playVideo() : this.pauseVideo());
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px';
      row.append(back, this.button, on);
      this.box.append('A stand-in for the video', this.text, row);
      el.replaceWith(this.box);
      this.timer = setInterval(() => this.draw(), 200);
      this.draw();
      setTimeout(() => opts.events?.onReady?.(), 50);
      window.fakePlayer!.now = this;
    }
    private draw() {
      if (this.getCurrentTime() >= this.length) this.pauseVideo();
      this.button.textContent = this.since === undefined ? 'Play' : 'Pause';
      this.text.textContent = `${say(this.getCurrentTime())} / ${say(this.length)}`;
    }
    getCurrentTime = () => (this.begun ? this.spot() : 0);
    private spot = () => Math.min(this.length, this.at + (this.since === undefined ? 0 : ((performance.now() - this.since) / 1000) * window.fakePlayer!.rate));
    getDuration = () => this.length;
    getVideoData = () => ({ title: lessonTitle(this.opts.videoId), author: 'Example Chess Coach' });
    seekTo(sec: number) {
      this.begun = true;
      this.at = Math.max(0, Math.min(this.length, sec));
      if (this.since !== undefined) this.since = performance.now();
      this.draw();
    }
    loadVideoById(v: { startSeconds?: number }) {
      this.seekTo(v.startSeconds ?? 0);
      this.playVideo();
    }
    playVideo() {
      this.begun = true;
      if (this.since === undefined) this.since = performance.now();
      this.draw();
    }
    pauseVideo() {
      this.at = this.spot();
      this.since = undefined;
      this.button.textContent = 'Play';
    }
    getPlayerState = () => (!this.begun ? 5 : this.since === undefined ? 2 : 1);
    destroy() {
      clearInterval(this.timer);
      this.box.remove();
    }
  }
  window.YT = { Player };
}
