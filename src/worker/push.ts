/**
 * Web Push from the Worker, without a payload: the push only wakes the app's service worker, which
 * then asks /api/push/message what to say (so no message encryption is needed). Signed with VAPID
 * (RFC 8292): an ES256 key pair each watcher makes for itself and keeps in its own storage.
 */

export interface PushSub {
  endpoint: string;
  keys?: { p256dh?: string; auth?: string };
}

export interface Vapid {
  /** The public key, raw (65 bytes), base64url: the app subscribes with it. */
  publicKey: string;
  privateJwk: JsonWebKey;
}

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const utf8 = (s: string) => new TextEncoder().encode(s);

export async function makeVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  return { publicKey: b64url(raw), privateJwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey };
}

/** The VAPID token for a push service (its origin), good for 12 hours. */
export async function vapidJwt(vapid: Vapid, endpoint: string, now: number, subject: string): Promise<string> {
  const header = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', vapid.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  // WebCrypto's ECDSA signature is r‖s, as JWS wants it.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(`${header}.${claims}`));
  return `${header}.${claims}.${b64url(sig)}`;
}

/** Wake the subscription's service worker. Resolves with the push service's status (404/410: gone). */
export async function sendPush(sub: PushSub, vapid: Vapid, opts: { now: number; subject: string; fetcher?: typeof fetch }): Promise<number> {
  const jwt = await vapidJwt(vapid, sub.endpoint, opts.now, opts.subject);
  const res = await (opts.fetcher ?? fetch)(sub.endpoint, {
    method: 'POST',
    headers: { TTL: '600', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`, 'Content-Length': '0' },
  });
  return res.status;
}
