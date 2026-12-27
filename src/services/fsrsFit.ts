/**
 * Keeps the spacing of your opening reviews fitted to how fast you forget (lib/fsrsFit): once there are enough answers,
 * then about once a month, in a worker a while after the app opens. What it finds goes in your settings (synced, so your
 * other devices use it without working it out again). Your moves' next reviews stay on their days: the new spacing sets
 * the wait after each one's next answer, so nothing piles up the day it changes.
 */
import { db } from '../db/db';
import { getSettings, updateSettings } from '../db/settings';
import { fitDue, type MemoryFit } from '../lib/fsrsFit';
import type { FitReply } from '../workers/fsrsFit';
import { upToDate } from './cloudSync';

/** After the app opens: the page, the sync and the games come first. */
const WAIT_MS = 45_000;

let running: Promise<MemoryFit> | undefined;

/** Fit now (one at a time), and keep what it found. */
export function fitNow(): Promise<MemoryFit> {
  running ??= new Promise<MemoryFit>((resolve, reject) => {
    const w = new Worker(new URL('../workers/fsrsFit.ts', import.meta.url), { type: 'module' });
    const done = () => w.terminate();
    w.onmessage = (e: MessageEvent<FitReply>) => {
      done();
      if ('fit' in e.data) resolve(e.data.fit);
      else reject(new Error(e.data.error));
    };
    w.onerror = (e) => {
      done();
      reject(new Error(e.message || 'The fit stopped'));
    };
    w.postMessage({ db: db.name });
  })
    .then(async (fit) => {
      // (In use before already: the days since then were spaced by your numbers.)
      const was = (await getSettings()).srsFit;
      const kept = fit.w && was?.w && was.since ? { ...fit, since: was.since } : fit;
      await updateSettings({ srsFit: kept });
      return kept;
    })
    .finally(() => (running = undefined));
  return running;
}

let started = false;
/** Start once: a while after the app opened, if it's time for a fit and this device has your latest answers. */
export function startMemoryFit() {
  if (started) return;
  started = true;
  setTimeout(() => {
    void (async () => {
      const s = await getSettings();
      if (!s.fitMemory || document.hidden || !fitDue(s.srsFit, await db.reviewLog.count()) || !(await upToDate())) return;
      await fitNow();
    })().catch(() => {});
  }, WAIT_MS);
}
