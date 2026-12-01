/**
 * "Tell me while I play": this phone's stop watcher (src/worker/watch.ts). The phone check only runs
 * when you open the Chess.com app; the watcher looks at your games every minute while you play and
 * sends a notification when your stop rule says stop — and after each game past it. Needs
 * notifications, which on an iPhone means Tabiya added to the Home Screen.
 */
const ID_KEY = 'chess-prep:stopWatchId';
const QUERY_KEY = 'chess-prep:stopWatchQuery';
const PUSH_CACHE = 'tabiya-push';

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

async function post(path: string, id: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/push/${path}?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Tabiya's server said ${res.status}.`);
  return (await res.json()) as Record<string, unknown>;
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Turn it on: ask for notifications, subscribe, and hand the watcher your stop check (the link's query). */
export async function startWatch(query: string): Promise<void> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are off for Tabiya. Turn them on in your phone’s Settings → Notifications → Tabiya, then try again.');
  const id = watchId() ?? crypto.randomUUID();
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = (await post('key', id)) as { publicKey: string };
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await post('watch', id, { subscription: sub.toJSON(), query, origin: location.origin });
  await (await caches.open(PUSH_CACHE)).put('/push-id', new Response(id));
  write(ID_KEY, id);
  write(QUERY_KEY, query);
}

/** Your rule or accounts changed (a link with the rule in it): tell the watcher. */
export async function updateWatch(query: string): Promise<void> {
  const id = watchId();
  if (!id || read(QUERY_KEY) === query) return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await post('watch', id, { subscription: sub.toJSON(), query, origin: location.origin });
  write(QUERY_KEY, query);
}

export async function stopWatch(): Promise<void> {
  const id = watchId();
  if (id) await post('stop', id).catch(() => undefined);
  await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
  await caches.delete(PUSH_CACHE).catch(() => undefined);
  write(ID_KEY, null);
  write(QUERY_KEY, null);
}

/** A test notification now. */
export async function testWatch(): Promise<void> {
  const id = watchId();
  if (!id) return;
  const { status } = (await post('test', id)) as { status: number };
  if (!(status >= 200 && status < 300)) throw new Error(`The notification didn't go through (${status || 'no subscription'}). Turn it off and on again.`);
}

export interface WatchStatus {
  watching: boolean;
  last: { at: number; games: number; reasons: string[]; failed?: string[] } | null;
}

export async function watchStatus(): Promise<WatchStatus | undefined> {
  const id = watchId();
  if (!id) return undefined;
  const res = await fetch(`/api/push/status?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).catch(() => undefined);
  return res?.ok ? ((await res.json()) as WatchStatus) : undefined;
}
