/**
 * Board sounds (Settings → Board): one wooden hit for a move, a harder one for a capture, a short slide for castling.
 * Played with Web Audio from memory, so a sound starts within a few ms. On this device only: a phone can be quiet while
 * the computer isn't. An iPhone on silent stays silent, and music goes on playing.
 */
import { useSyncExternalStore } from 'react';
import { pickOther, type SoundKind } from '../lib/moveSound';

const KEY = 'tabiya:sound';

export interface SoundSettings {
  on: boolean;
  /** 0 to 100; 70 is the level the sounds were made at. */
  volume: number;
}
const DEFAULTS: SoundSettings = { on: true, volume: 70 };

function read(): SoundSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SoundSettings>;
    return { on: s.on ?? DEFAULTS.on, volume: Math.min(100, Math.max(0, Number(s.volume ?? DEFAULTS.volume) || 0)) };
  } catch {
    return DEFAULTS;
  }
}
let settings = read();
const listeners = new Set<() => void>();

export function setSound(patch: Partial<SoundSettings>) {
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* not remembered on this device */
  }
  if (settings.on) loadSounds();
  listeners.forEach((f) => f());
}
export const soundSettings = () => settings;
export const useSound = () =>
  useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), soundSettings);

/* ---- how loud, by who moved ---- */
export type Loudness = 'yours' | 'theirs' | 'step';
/** In dB: your own move at full, a reply a little softer, stepping through moves softer still. */
const DB: Record<Loudness, number> = { yours: 0, theirs: -3.5, step: -6 };

/* ---- the sounds, decoded once ---- */
type Buffers = Record<SoundKind, AudioBuffer[]>;
let buffers: Buffers | undefined;
let loading = false;
const Offline = typeof window === 'undefined' ? undefined : (window.OfflineAudioContext ?? (window as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext);

/** Fetch and decode them, when the page has a moment (a board calls this when it opens). */
export function loadSounds() {
  if (!settings.on || buffers || loading || !Offline) return;
  loading = true;
  const go = async () => {
    try {
      const files = (await import('../sounds/walnut')).default;
      const decoder = new Offline(1, 1, 48000);
      const one = async (url: string) => {
        const text = atob(url.slice(url.indexOf(',') + 1));
        const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
        // (With callbacks: older Safaris have no promise here.)
        return new Promise<AudioBuffer>((ok, no) => void decoder.decodeAudioData(bytes.buffer, ok, no)?.catch?.(no));
      };
      const kinds = Object.keys(files) as SoundKind[];
      const all = await Promise.all(kinds.map((k) => Promise.all(files[k].map(one))));
      buffers = Object.fromEntries(kinds.map((k, i) => [k, all[i]])) as Buffers;
    } catch {
      /* offline before it was ever fetched, or no such decoder: quiet, and tried again with the next board */
    }
    loading = false;
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => void go(), { timeout: 1500 });
  else setTimeout(() => void go(), 300);
}

/* ---- the player: browsers start one only inside a tap or a key ---- */
let ctx: AudioContext | undefined;
let lastInput = -Infinity;

function wake(e: Event) {
  // (Moving on by a button or a key, not by a piece let go: what the next change on the board sounds like.)
  if (e.type === 'keydown' || (e.type === 'pointerdown' && !(e.target as Element | null)?.closest?.('cg-board'))) lastInput = performance.now();
  if (!settings.on || (e.type === 'pointerdown' && (e as PointerEvent).pointerType !== 'mouse')) return;
  const Ctx = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx || (!ctx && !buffers && !loading)) return;
  if (!ctx) {
    // Safari only: a phone's silent switch counts, and other apps' music goes on.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new Ctx({ latencyHint: 'interactive' });
  }
  if (ctx.state !== 'running') void ctx.resume().catch(() => {});
}
if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) window.addEventListener(type, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => document.hidden && ctx?.state === 'running' && void ctx.suspend().catch(() => {}));
}
/** A button or key was pressed just now: a change on the board is you stepping through moves. */
export const steppedNow = () => performance.now() - lastInput < 250;

const lastOf: Partial<Record<SoundKind, number>> = {};
/** The sound that's booked but hasn't started. */
let booked: { node: AudioBufferSourceNode; at: number } | undefined;
let lastPlayed = { key: '', at: -Infinity };

/**
 * Play one. `inMs`: when the piece lands (a glide takes a moment); a move made before that takes its place, so holding
 * an arrow key doesn't rattle. `key`: the position it leads to, so a move you've made isn't heard again when the page
 * has taken it, nor twice from two boards.
 */
export function playSound(kind: SoundKind, loudness: Loudness, { inMs = 0, key = '' }: { inMs?: number; key?: string } = {}) {
  if (!settings.on || !settings.volume || !buffers || !ctx || document.hidden) return;
  const now = performance.now();
  if (loudness !== 'yours' && key && key === lastPlayed.key && now - lastPlayed.at < 1500) return;
  lastPlayed = { key, at: now };
  if (booked && booked.at > ctx.currentTime) booked.node.stop();
  const list = buffers[kind];
  const i = pickOther(list.length, lastOf[kind]);
  lastOf[kind] = i;
  const node = ctx.createBufferSource();
  const gain = ctx.createGain();
  node.buffer = list[i];
  gain.gain.value = (settings.volume / 70) * 10 ** (DB[loudness] / 20);
  node.connect(gain).connect(ctx.destination);
  // (Heard later than it's started by the device's own delay: start it that much sooner.)
  const at = ctx.currentTime + Math.max(0, inMs / 1000 - (ctx.outputLatency || ctx.baseLatency || 0));
  node.start(at);
  booked = { node, at };
}

/** The board's sounds as they are set now: Settings plays one when the volume moves. */
export function previewSound() {
  playSound('move', 'yours');
}
