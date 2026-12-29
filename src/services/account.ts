/**
 * Your Tabiya account (Sign in with Lichess): the synced copy of your data kept on Tabiya's server
 * (src/worker/account.ts, one Durable Object per account), in groups of rows (services/syncFiles: a busy
 * month of games, your cards…), each compressed. A sync reads the version first and downloads only the
 * groups that changed; a save uploads only the groups that changed and is refused if another device
 * saved in between (then the app reads again and merges).
 *
 * The session that signs this device in is made from a Lichess token, once: the server asks lichess.org
 * whose it is and keeps only your username, never the token.
 */
import { SYNC_FORMAT, SYNC_TABLES, emptyDoc, type Row, type SyncDoc, type SyncTable } from '../lib/syncMerge';
import { RemoteChangedError, decode, docGroups, encode, parseGroup, type Transport } from './syncFiles';
import { chunkKey, type AccountManifest, type ChessDay, type ChessPlan, type Encoding } from '../worker/account';

const API = '/api/account';
/** JSON characters per stored piece (each piece is compressed on its own: a few hundred KB). */
const PART_CHARS = 2_000_000;
/** About this many characters of compressed pieces per request. */
const BATCH_CHARS = 4_000_000;
/** How long to wait for the server before giving up (and trying again later). */
const TIMEOUT_MS = { read: 60_000, write: 180_000 };

export class AccountError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function describe(status: number, error: unknown): string {
  if (status === 401 && error === 'lichess refused') return 'Lichess didn’t accept the sign-in. Try again.';
  if (status === 401) return 'This device was signed out (signed out on another device, or the account was deleted). Sign in again to sync.';
  if (status === 502) return 'Couldn’t reach Lichess to check the sign-in. Try again in a moment.';
  if (status === 413) return 'Your synced data is bigger than an account can hold.';
  if (status === 429 || status >= 500) return `Tabiya’s server is busy or had a problem (HTTP ${status}). Trying again in a moment.`;
  return `Tabiya’s server refused (HTTP ${status}${typeof error === 'string' ? `: ${error}` : ''})`;
}

/** A request to the account API; `session` signs it in. */
export async function call<T>(session: string | undefined, action: string, init: { body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const query = init.query && Object.keys(init.query).length ? `?${new URLSearchParams(init.query)}` : '';
  const write = init.body !== undefined;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), write ? TIMEOUT_MS.write : TIMEOUT_MS.read);
  let res: Response;
  try {
    res = await fetch(`${API}/${action}${query}`, {
      method: write ? 'POST' : 'GET',
      cache: 'no-store',
      headers: { ...(session ? { Authorization: `Bearer ${session}` } : {}), ...(write ? { 'Content-Type': 'application/json' } : {}) },
      body: write ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    clearTimeout(t);
    throw ctrl.signal.aborted
      ? new AccountError('Tabiya’s server didn’t answer in time. Trying again in a moment.', 0)
      : new AccountError('Offline — will sync when you’re back online', 0);
  }
  try {
    if (!/json/.test(res.headers.get('content-type') ?? '')) {
      void res.body?.cancel().catch(() => {});
      // (The dev server, say: no Worker behind it.)
      throw new AccountError(res.ok ? 'Tabiya’s sync server isn’t reachable from this address.' : describe(res.status, undefined), res.ok ? 503 : res.status);
    }
    let data: Record<string, unknown>;
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new AccountError('The answer broke off on the way (a slow connection?). Trying again in a moment.', 0);
    }
    if (!res.ok) throw new AccountError(describe(res.status, data.error), res.status, data);
    return data as T;
  } finally {
    clearTimeout(t);
  }
}

/** Sign this device in with a Lichess token (checked by the server with lichess.org, then forgotten). */
export function accountSignIn(lichessToken: string): Promise<{ session: string; username: string }> {
  return call(undefined, 'signin', { body: { token: lichessToken } });
}

/** End this device's session (the data stays, here and in the account). */
export function accountSignOut(session: string): Promise<unknown> {
  return call(session, 'signout', { body: {} });
}

/** Delete the account: its synced data and every device's session. */
export function accountDelete(session: string): Promise<unknown> {
  return call(session, 'delete', { body: {} });
}

/** Save your stop rule for the phone stop check; answers the key its link carries. */
export function saveAccountStopRule(session: string, doc: unknown): Promise<{ key: string }> {
  return call(session, 'stop', { body: { doc } });
}

/**
 * Save your chess minutes a day and week's plan for a planner to read (`create`: start sharing). Answers the key its code
 * carries, and the plan as kept: with the planner's hours when those were changed later than yours.
 */
export function saveChessTime(session: string, days: Record<string, ChessDay>, plan?: ChessPlan, create = false): Promise<{ key: string; plan?: ChessPlan }> {
  return call(session, 'time', { body: { days, plan, ...(create ? { create } : {}) } });
}

/** Stop sharing it: the copy and its key are gone, so a code given out stops working. */
export function endChessTime(session: string): Promise<unknown> {
  return call(session, 'time-off', { body: {} });
}

// ───────────────────────── the transport ─────────────────────────

/** A group as last read or written: its rows (JSON) and how it's stored. */
interface Held {
  json: string;
  enc: Encoding;
  h: string;
  n: number;
}

interface Head {
  version: string | null;
  username?: string;
  manifest?: AccountManifest;
}

/** The pieces a group is stored in: by length, never between the two halves of a character. */
export function splitJson(s: string, size: number): string[] {
  const out: string[] = [];
  const step = Math.max(2, size);
  for (let i = 0; i < s.length; ) {
    let j = Math.min(s.length, i + step);
    const c = s.charCodeAt(j - 1);
    if (j < s.length && c >= 0xd800 && c <= 0xdbff) j--;
    out.push(s.slice(i, j));
    i = j;
  }
  return out.length ? out : [''];
}

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A group's hash: same rows (and the same split), same hash. */
async function groupHash(json: string, partChars: number): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${partChars}\n${json}`));
  return base64url(new Uint8Array(d).subarray(0, 16));
}

/** Pieces into requests of about `max` characters (a bigger piece alone). */
export function batches(pieces: Map<string, string>, max: number): [string, string][][] {
  const out: [string, string][][] = [];
  let cur: [string, string][] = [];
  let size = 0;
  for (const [k, v] of pieces) {
    if (cur.length && size + v.length > max) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push([k, v]);
    size += v.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Some pieces were gone by the time they were asked for (another device saved meanwhile): read again. */
class PiecesGone extends Error {}

export class AccountTransport implements Transport {
  readonly label = 'your account';
  private groups = new Map<string, Held>();
  /** The version last read or written, and what it held: unchanged since, nothing is downloaded. */
  private known: { version: string; doc: SyncDoc | null } | undefined;

  constructor(
    readonly session: string,
    private readonly partChars = PART_CHARS,
    private readonly batchChars = BATCH_CHARS,
  ) {}

  async read(): Promise<{ version: string | null; doc: SyncDoc | null }> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.readOnce();
      } catch (e) {
        if (!(e instanceof PiecesGone) || attempt >= 2) throw e instanceof PiecesGone ? new AccountError('Your synced data kept changing while downloading. Trying again in a moment.', 0) : e;
      }
    }
  }

  private async readOnce(): Promise<{ version: string | null; doc: SyncDoc | null }> {
    const head = await call<Head>(this.session, 'head', { query: this.known ? { known: this.known.version } : {} });
    const version = head.version;
    if (!version) {
      this.groups.clear();
      this.known = undefined;
      return { version: null, doc: null };
    }
    if (this.known?.version === version) return { version, doc: this.known.doc };
    const m = head.manifest;
    if (!m) throw new AccountError('Your synced data couldn’t be read. Trying again in a moment.', 0);
    const doc = emptyDoc(m.savedAt);
    doc.format = m.format;
    if (m.format > SYNC_FORMAT) return { version, doc };
    const entries = Object.entries(m.groups).filter(([group]) => parseGroup(group).table);
    const range = (n: number) => Array.from({ length: n }, (_, i) => i);
    const need = entries.filter(([group, g]) => this.groups.get(group)?.h !== g.h);
    const pieces = await this.download(need.flatMap(([group, g]) => range(g.n).map((i) => chunkKey(group, g.h, i))));
    const groups = new Map<string, Held>();
    for (const [group, g] of entries) {
      const had = this.groups.get(group);
      const json = had?.h === g.h ? had.json : (await Promise.all(range(g.n).map((i) => decode(pieces.get(chunkKey(group, g.h, i))!, g.enc)))).join('');
      groups.set(group, { json, enc: g.enc, h: g.h, n: g.n });
      const { table, tombs } = parseGroup(group);
      const value = JSON.parse(json);
      if (tombs) Object.assign(doc.tables[table!].tombs, value);
      else doc.tables[table!].rows.push(...(value as Row[]));
    }
    this.groups = groups;
    const result = entries.length ? doc : null;
    this.known = { version, doc: result };
    return { version, doc: result };
  }

  private async download(keys: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    let rest = keys;
    while (rest.length) {
      const r = await call<{ chunks: Record<string, string>; missing: string[]; more: string[] }>(this.session, 'get', { body: { keys: rest } });
      if (r.missing.length) throw new PiecesGone();
      for (const [k, v] of Object.entries(r.chunks)) out.set(k, v);
      if (r.more.length >= rest.length) throw new AccountError('Your synced data couldn’t be downloaded. Trying again in a moment.', 0);
      rest = r.more;
    }
    return out;
  }

  async latestVersion(): Promise<string | null> {
    return (await call<Head>(this.session, 'head', { query: { manifest: '0' } })).version;
  }

  private async encodeGroup(json: string): Promise<Held & { parts: string[] }> {
    const parts = await Promise.all(splitJson(json, this.partChars).map((p) => encode(p)));
    return { json, enc: parts[0].enc, h: await groupHash(json, this.partChars), n: parts.length, parts: parts.map((p) => p.data) };
  }

  async write(doc: SyncDoc, expectedVersion: string | null, changed?: readonly SyncTable[]): Promise<string | null> {
    // Only the tables that changed are made into groups again; the others stay as read or last written.
    const tableOf = (group: string) => parseGroup(group).table;
    const had = new Set([...this.groups.keys()].map(tableOf));
    const rebuild = changed ? new Set(changed.filter(Boolean)) : undefined;
    if (rebuild) for (const t of SYNC_TABLES) if (!had.has(t) && doc.tables[t].rows.length + Object.keys(doc.tables[t].tombs).length > 0) rebuild.add(t);
    const groups = new Map<string, Held>();
    if (rebuild)
      for (const [group, g] of this.groups) {
        const t = tableOf(group);
        if (t && !rebuild.has(t)) groups.set(group, g);
      }
    const upload = new Map<string, string>();
    for (const [group, json] of docGroups(doc, rebuild)) {
      const prev = this.groups.get(group);
      if (prev?.json === json) {
        groups.set(group, prev); // unchanged: not uploaded again
        continue;
      }
      const { parts, ...held } = await this.encodeGroup(json);
      parts.forEach((data, i) => upload.set(chunkKey(group, held.h, i), data));
      groups.set(group, held);
    }
    const manifest: AccountManifest = {
      format: doc.format,
      savedAt: doc.savedAt,
      groups: Object.fromEntries([...groups].map(([group, { enc, h, n }]) => [group, { enc, h, n }])),
    };
    const version = await this.commit(expectedVersion, manifest, upload, groups);
    this.groups = groups;
    this.known = { version, doc };
    return version;
  }

  /**
   * Save. A big one sends its pieces first, a few requests' worth at a time, and the last of them with
   * the save itself. Pieces the server no longer has (another device's save dropped them) go again.
   */
  private async commit(expected: string | null, manifest: AccountManifest, upload: Map<string, string>, groups: Map<string, Held>): Promise<string> {
    const all = batches(upload, this.batchChars);
    const inline = all.pop() ?? [];
    for (const b of all) await call(this.session, 'put', { body: { chunks: Object.fromEntries(b) } });
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await call<{ version: string }>(this.session, 'write', { body: { expected, manifest, ...(attempt === 0 ? { chunks: Object.fromEntries(inline) } : {}) } });
        return r.version;
      } catch (e) {
        if (!(e instanceof AccountError) || e.status !== 409) throw e;
        const missing = e.detail.error === 'missing' && Array.isArray(e.detail.missing) ? (e.detail.missing as string[]) : undefined;
        if (!missing || attempt >= 2) throw new RemoteChangedError();
        const again = new Map<string, string>();
        for (const k of missing) {
          const data = upload.get(k) ?? (await this.pieceOf(k, groups));
          if (data === undefined) throw new RemoteChangedError();
          again.set(k, data);
        }
        for (const b of batches(again, this.batchChars)) await call(this.session, 'put', { body: { chunks: Object.fromEntries(b) } });
      }
    }
  }

  /** A piece of a group this device holds, compressed again (each piece on its own, so any copy will do). */
  private async pieceOf(key: string, groups: Map<string, Held>): Promise<string | undefined> {
    const at = key.lastIndexOf('@');
    const g = groups.get(key.slice(0, at));
    const i = Number(key.slice(key.lastIndexOf('.') + 1));
    if (!g || chunkKey(key.slice(0, at), g.h, i) !== key) return undefined;
    const part = splitJson(g.json, this.partChars)[i];
    return part === undefined ? undefined : (await encode(part)).data;
  }
}
