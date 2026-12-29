/**
 * "Notify me when to stop": this phone's stop watcher (src/worker/watch.ts). The phone check only runs
 * when you open the Chess.com app; the watcher keeps looking at your games while you play and sends a
 * notification when your stop rule says stop, then the running total if you play on. Needs
 * notifications, which on an iPhone means Tabiya added to the Home Screen. Each time the app opens
 * it checks the watcher is still going (checkWatch), mends it if it can, and says so if it can't.
 */
import { getSettings, updateSettings } from '../db/settings';
import type { WatchInfo } from '../worker/watch';

const ID_KEY = 'chess-prep:stopWatchId';
const QUERY_KEY = 'chess-prep:stopWatchQuery';
const RENEWED_KEY = 'chess-prep:stopWatchRenewed';
/** The lock message's key as last handed over. */
const LOCK_KEY = 'chess-prep:stopWatchLock';
/** The note on Home that it isn't on here was closed: not shown on this device again. */
const NOT_HERE_KEY = 'chess-prep:stopWatchNotHere';
const PUSH_CACHE = 'tabiya-push';
/** The watcher looks every few minutes at most: this long without a look, it had stopped. */
export const STALE_MS = 10 * 60_000;
/**
 * This device hands the watcher its subscription again this often (browsers renew them now and then).
 * It's also what keeps the watcher going: one not handed it for 30 days ends (src/worker/watch.ts).
 */
const RENEW_MS = 6 * 3600_000;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
};

/** On (on this phone): its watcher's id. */
export const watchId = () => read(ID_KEY);

/** Can this device get notifications from Tabiya? 'install': an iPhone/iPad that needs Tabiya on its Home Screen first. */
export function watchSupport(): 'ok' | 'install' | 'no' {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return ios && !standalone ? 'install' : 'ok';
  return ios && !standalone ? 'install' : 'no';
}

export const isPhone = () => matchMedia('(pointer: coarse)').matches;

/** It's on on a phone of yours (the setting `stopNotify`), but not on this one, which could have it. */
export const missingHere = (stopNotify: boolean | undefined) => !!stopNotify && !watchId() && !read(NOT_HERE_KEY) && isPhone() && watchSupport() === 'ok';
export const notHere = () => write(NOT_HERE_KEY, '1');
/** Remember in your settings that a phone of yours has it (or, turned off there, that none should). */
async function noteOnPhone(on: boolean): Promise<void> {
  if (isPhone() && !!(await getSettings()).stopNotify !== on) await updateSettings({ stopNotify: on });
}

async function post(path: string, id: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/push/${path}?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429) throw new Error('A test went out less than a minute ago. Try again in a minute.');
  if (!res.ok) throw new Error(`Tabiya's server said ${res.status}.`);
  return (await res.json()) as Record<string, unknown>;
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A fresh subscription with the watcher's key (any old one dropped). */
async function subscribe(reg: ServiceWorkerRegistration, id: string): Promise<PushSubscription> {
  const { publicKey } = (await post('key', id)) as { publicKey: string };
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
}

/** Hand the watcher this device's subscription and your check; the service worker keeps both, to renew it. */
async function register(id: string, sub: PushSubscription, query: string): Promise<void> {
  // (Only a phone's watcher sends the lock message: a computer's would send it a second time.)
  const lock = isPhone() ? ((await getSettings()).stopLock ?? '') : '';
  await post('watch', id, { subscription: sub.toJSON(), query, origin: location.origin, lock });
  const cache = await caches.open(PUSH_CACHE);
  await cache.put('/push-id', new Response(id));
  await cache.put('/push-query', new Response(query));
  write(ID_KEY, id);
  write(QUERY_KEY, query);
  write(LOCK_KEY, lock);
  write(RENEWED_KEY, String(Date.now()));
}

/** Turn it on: ask for notifications, subscribe, and hand the watcher your stop check (the link's query). */
export async function startWatch(query: string): Promise<void> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are off for Tabiya. Turn them on in your phone’s Settings → Notifications → Tabiya, then try again.');
  const id = watchId() ?? crypto.randomUUID();
  const reg = await navigator.serviceWorker.ready;
  await register(id, await subscribe(reg, id), query);
  write(NOT_HERE_KEY, null);
  await noteOnPhone(true);
  setHealth({ state: 'ok', status: await watchStatus() });
}

/** Your rule or accounts (a link with the rule in it) or the lock message's key changed: tell the watcher. */
export async function updateWatch(query: string, lock = ''): Promise<void> {
  const id = watchId();
  if (!id || (read(QUERY_KEY) === query && (!isPhone() || (read(LOCK_KEY) ?? '') === lock))) return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await register(id, sub, query);
}

export async function stopWatch(): Promise<void> {
  const id = watchId();
  if (id) await post('stop', id).catch(() => undefined);
  await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
  await caches.delete(PUSH_CACHE).catch(() => undefined);
  write(ID_KEY, null);
  write(QUERY_KEY, null);
  write(RENEWED_KEY, null);
  write(LOCK_KEY, null);
  await noteOnPhone(false);
  setHealth(undefined);
}

/** A test notification now. */
export async function testWatch(): Promise<void> {
  const id = watchId();
  if (!id) return;
  const { status } = (await post('test', id)) as { status: number };
  if (!(status >= 200 && status < 300)) throw new Error(`The notification didn't go through (${status || 'no subscription'}). Turn it off and on again.`);
}

/** The key in what was pasted from Bark: one of its links (https://api.day.app/<key>/…), or the key itself. */
export const lockKeyIn = (text: string): string | undefined => (text.match(/api\.day\.app\/([A-Za-z0-9]{16,40})(?![A-Za-z0-9])/) ?? text.trim().match(/^([A-Za-z0-9]{16,40})$/))?.[1];

/** The lock message now, as a stop would send it. */
export async function testLock(): Promise<void> {
  const id = watchId();
  if (!id) return;
  const { status } = (await post('lock', id)) as { status: number };
  if (status !== 200) throw new Error(status ? `Bark didn't take the message (${status}). Copy its link again.` : "Bark's server didn't answer. Try again in a minute.");
}

export type WatchStatus = WatchInfo;

export async function watchStatus(): Promise<WatchStatus | undefined> {
  const id = watchId();
  if (!id) return undefined;
  const res = await fetch(`/api/push/status?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).catch(() => undefined);
  return res?.ok ? ((await res.json()) as WatchStatus) : undefined;
}

/**
 * How the watcher on this device is doing. 'fixed': it had stopped and the app set it going again;
 * 'needs-you': it stopped and only you can turn it back on (notifications off, or the phone wants a tap).
 */
export type WatchHealth =
  | { state: 'ok'; status?: WatchStatus }
  | { state: 'fixed'; why: string; status?: WatchStatus }
  | { state: 'needs-you'; why: string; status?: WatchStatus };

let health: WatchHealth | undefined;
const listeners = new Set<(h: WatchHealth | undefined) => void>();
function setHealth(h: WatchHealth | undefined) {
  health = h;
  for (const f of listeners) f(h);
}
export const currentWatchHealth = () => health;
export function onWatchHealth(f: (h: WatchHealth | undefined) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Is the watcher on this device still going? Asked when the app opens (and comes back to the front).
 * It mends what it can by itself: a watcher that stopped looking, or a subscription the browser
 * renewed or the phone dropped. Undefined: not on here, or it can't tell (offline).
 */
let checking: Promise<WatchHealth | undefined> | undefined;
export function checkWatch(): Promise<WatchHealth | undefined> {
  checking ??= doCheck()
    .catch(() => health)
    .finally(() => (checking = undefined));
  return checking;
}

async function doCheck(): Promise<WatchHealth | undefined> {
  const id = watchId();
  const query = read(QUERY_KEY);
  if (!id || !query || !('serviceWorker' in navigator)) return undefined;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return undefined;
  const status = await watchStatus();
  if (!status) return health;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    const h: WatchHealth = { state: 'needs-you', why: 'Notifications are turned off for Tabiya on this device, so it can’t tell you to stop.', status };
    setHealth(h);
    return h;
  }
  const now = Date.now();
  const stale = status.watching && (!status.last || now - status.last.at > STALE_MS);
  const renew = now - Number(read(RENEWED_KEY) ?? 0) > RENEW_MS;
  let sub = await reg.pushManager.getSubscription();
  await noteOnPhone(true);
  if (status.watching && !stale && !renew && sub) {
    setHealth({ state: 'ok', status });
    return health;
  }
  // The phone's push service refused the old subscription (or there's none): a new one. A watcher that
  // ended for want of renewal kept its key, so this device's subscription still works with it.
  if (!sub || (!status.watching && !status.expired)) {
    try {
      sub = await subscribe(reg, id);
    } catch {
      const h: WatchHealth = {
        state: 'needs-you',
        why: `It stopped${status.gone ? ` on ${when(status.gone)}` : ''}: this device dropped Tabiya’s notifications.`,
        status,
      };
      setHealth(h);
      return h;
    }
  }
  await register(id, sub, query);
  const why = !status.watching
    ? status.expired
      ? `It had stopped on ${when(status.expired)}, after a month without Tabiya opened on this device; it’s on again.`
      : `It had stopped${status.gone ? ` on ${when(status.gone)}` : ''} (this device dropped Tabiya’s notifications); it’s on again.`
    : stale
      ? `It had stopped looking${status.last ? ` after ${when(status.last.at)}` : ''}; it’s looking again.`
      : undefined;
  const fresh = await watchStatus();
  setHealth(why ? { state: 'fixed', why, status: fresh } : { state: 'ok', status: fresh });
  return health;
}
