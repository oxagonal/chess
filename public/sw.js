// Offline support: the app shell is cached so training works without a connection.
// Your data already lives in IndexedDB on the device; Lichess/Chess.com requests are never cached here.
const CACHE = 'chess-prep-v2';
// The stop watcher's id on this phone (written by the app): what to ask when a push comes in.
const PUSH_CACHE = 'tabiya-push';
// Maia's net (5 MB), kept by the app itself once it's been downloaded (src/workers/maia.ts).
const MAIA_CACHE = 'tabiya-maia';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PUSH_CACHE && k !== MAIA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  // Maia's net: the app keeps its one copy, so not another here (and its download says how far it is).
  if (url.pathname.includes('/maia/')) return;

  if (req.mode === 'navigate') {
    // Network first so a new deploy is picked up; fall back to the cached page offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./').then((r) => r || caches.match(req))),
    );
    return;
  }

  // Hashed build assets and icons never change: cache first.
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// The stop watcher (Plan tab → Notify me when to stop): a push only wakes this up; what to say comes
// from the watcher itself. iOS wants every push to show a notification.
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let title = 'Time to stop';
      let body = "Your stop rule says so. Close the app: you said you'd stop.";
      try {
        const hit = await (await caches.open(PUSH_CACHE)).match('/push-id');
        const id = hit && (await hit.text());
        if (id) {
          const m = await (await fetch(`/api/push/message?id=${encodeURIComponent(id)}`, { cache: 'no-store' })).json();
          if (m && m.title) {
            title = m.title;
            body = m.body || '';
          }
        }
      } catch (e) {
        /* the generic message, then */
      }
      await self.registration.showNotification(title, { body, tag: 'tabiya-stop', renotify: true, icon: './tabiya-black-192.png', badge: './tabiya-black-192.png' });
    })(),
  );
});

// The browser renewed (or dropped) the push subscription: hand the stop watcher the new one, so the
// notifications keep coming without opening the app.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PUSH_CACHE);
      const id = await (await cache.match('/push-id'))?.text();
      const query = await (await cache.match('/push-query'))?.text();
      if (!id || !query) return;
      let sub = event.newSubscription;
      if (!sub) {
        const { publicKey } = await (await fetch(`/api/push/key?id=${encodeURIComponent(id)}`, { method: 'POST' })).json();
        const s = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'));
        const key = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) key[i] = s.charCodeAt(i);
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }
      await fetch(`/api/push/watch?id=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), query, origin: self.location.origin }),
      });
    })().catch(() => undefined),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('./#/plan'));
});
