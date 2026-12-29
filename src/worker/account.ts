/**
 * Accounts for device sync: "Sign in with Lichess". One Durable Object per account, named by the
 * lowercased Lichess username, keeps the synced copy of your data: a manifest plus
 * groups of rows (compressed by the app), here as SQLite rows, with a version that every save moves on.
 * A save names the version it was based on and is refused if another device saved in between
 * (compare-and-swap): the app then reads again and merges (services/cloudSync).
 *
 * Signing in: the app sends a Lichess token once; the Worker asks lichess.org whose it is and never
 * keeps it. The account makes a session for that device (32 random bytes) and keeps only its SHA-256.
 * The session, `<username>.<secret>`, names its account, so each request goes straight to that object.
 *
 * Free plan: a sync is one to three requests. A save writes a few rows (the version with the manifest,
 * and a row in and a row out per changed group), never one per row of your data, and reads only the rows
 * it needs (no scans of the whole table, except now and then to tidy up).
 *
 * Beside the synced data an account can keep a second file, your video list (`?file=videos` on head, get, put and
 * write; services/videoList): the same pieces, manifest and compare-and-swap, in a table, a version and a size limit of
 * their own, so a big list never slows, blocks or fills up the sync of your training data.
 */

/** A day's chess (minutes): playing, and everything else. */
export interface ChessDay {
  play: number;
  train: number;
}

/** The week's plan (Plan → Your plan) a planner shows and keeps to. `at`: when its hours were last changed, here or there. */
export interface ChessPlan {
  minutes: number;
  at: number;
  /** The week's set times (Monday 0). */
  slots: { id: string; day: number; time: string; minutes: number; task: string }[];
}

/** The parts of a SQLite-backed Durable Object's storage used here (tests use an in-memory SQLite). */
export interface AccountSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}
export interface AccountStorage {
  sql: AccountSql;
  transactionSync<T>(fn: () => T): T;
  deleteAll(): Promise<void>;
}
export interface AccountState {
  storage: AccountStorage;
}

export type Encoding = 'gzip-base64' | 'json';

/**
 * What a save holds, besides the groups' data: each group's encoding, a hash of its rows (`h`) and how
 * many pieces it is stored in (`n`). Piece i of a group is stored under `chunkKey(group, h, i)`, so the
 * same rows are always the same keys: a device that has a group's rows already doesn't download them.
 */
export interface AccountManifest {
  format: number;
  savedAt: number;
  /** (`read`: when a lesson in the video list's file was read, so an older reading doesn't take a newer one's place.) */
  groups: Record<string, { enc: Encoding; h: string; n: number; read?: number }>;
}

export const chunkKey = (group: string, h: string, i: number) => `${group}@${h}.${i}`;

/** A Lichess token's owner: `id` is the lowercased username. Null: Lichess didn't accept the token. */
export type Verifier = (token: string) => Promise<{ id: string; username: string } | null>;

/** Lichess ids: 2 to 30 letters, digits, _ and -, lowercased. */
const USER = /^[a-z0-9][a-z0-9_-]{1,29}$/;
const SESSION = /^Bearer ([a-z0-9][a-z0-9_-]{1,29})\.([A-Za-z0-9_-]{43})$/;
const KEY = /^[A-Za-z0-9_.-]{1,160}@[A-Za-z0-9_-]{8,64}\.\d{1,4}$/;
const STOP_KEY = /^[A-Za-z0-9_-]{16,64}$/;
/** Days of chess time kept for the planner that reads them (services/timeShare sends five weeks). */
const MAX_TIME_DAYS = 62;
/** Groups in a manifest at most (yours are a few hundred), and pieces asked for in one request. */
const MAX_GROUPS = 3000;

/** At most this much of your data (all pieces together); yours is a few megabytes. */
export const MAX_ACCOUNT_BYTES = 64_000_000;
/** The video list's limit, apart from that (5,000 videos are about 40 MB, most of it thumbnails). */
export const MAX_VIDEO_BYTES = 128_000_000;
/** One piece at most (a SQLite row can hold 8 MB). */
const MAX_CHUNK_CHARS = 6_000_000;
/** One answer to a download holds about this much (the app asks again for the rest). */
const ANSWER_CHARS = 6_000_000;
/** Sessions per account (devices signed in); the least recently used goes first. */
const MAX_SESSIONS = 20;
/** A session unused this long has ended. */
const SESSION_TTL_MS = 400 * 86_400_000;
/** Pieces uploaded for a save that never came (another device saved first, the app was closed) go after this. */
const UPLOAD_TTL_MS = 3600_000;
/** The whole table is looked at (the size limit, leftover uploads) after big uploads and every this many saves. */
const TIDY_EVERY = 100;

/** One of the account's two files: its table of pieces, what its bookkeeping is called, and how big it may get. */
interface StoredFile {
  table: string;
  tag: string;
  max: number;
}
const DATA: StoredFile = { table: 'chunks', tag: '', max: MAX_ACCOUNT_BYTES };
const VIDEOS: StoredFile = { table: 'video_chunks', tag: ':videos', max: MAX_VIDEO_BYTES };

/** The current version (0: nothing saved yet) and what it holds: one row, read by every sync. */
interface Head {
  version: number;
  manifest?: AccountManifest;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const randomSecret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Every piece key a manifest refers to. */
export function manifestKeys(m: AccountManifest | undefined): Set<string> {
  const out = new Set<string>();
  for (const [group, { h, n }] of Object.entries(m?.groups ?? {})) for (let i = 0; i < n; i++) out.add(chunkKey(group, h, i));
  return out;
}

function validManifest(m: unknown): m is AccountManifest {
  if (!m || typeof m !== 'object') return false;
  const x = m as AccountManifest;
  if (typeof x.format !== 'number' || typeof x.savedAt !== 'number' || !x.groups || typeof x.groups !== 'object') return false;
  const groups = Object.entries(x.groups);
  return groups.length <= MAX_GROUPS && groups.every(
    ([g, v]) => !!v && (v.enc === 'gzip-base64' || v.enc === 'json') && Number.isInteger(v.n) && v.n >= 0 && v.n <= 64 && KEY.test(chunkKey(g, v.h, 0)),
  );
}

function validDays(x: unknown): Record<string, ChessDay> | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const days = Object.entries(x as Record<string, Partial<ChessDay> | null>);
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1440;
  if (days.length > MAX_TIME_DAYS || !days.every(([d, v]) => /^\d{4}-\d\d-\d\d$/.test(d) && !!v && ok(v.play) && ok(v.train))) return undefined;
  return Object.fromEntries(days.map(([d, v]) => [d, { play: v!.play!, train: v!.train! }]));
}

const MAX_WEEK_MINUTES = 6000;
const weekMinutes = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_WEEK_MINUTES;

function validPlan(x: unknown): ChessPlan | undefined {
  const p = x as Partial<ChessPlan> | null | undefined;
  if (!p || !weekMinutes(p.minutes) || !Number.isFinite(p.at) || !Array.isArray(p.slots) || p.slots.length > 100) return undefined;
  const ok = p.slots.every(
    (s) =>
      !!s && typeof s.id === 'string' && s.id.length <= 64 && Number.isInteger(s.day) && s.day >= 0 && s.day <= 6 &&
      /^\d\d:\d\d$/.test(s.time) && Number.isInteger(s.minutes) && s.minutes > 0 && s.minutes <= 1440 && typeof s.task === 'string',
  );
  if (!ok) return undefined;
  return { minutes: p.minutes, at: p.at!, slots: p.slots.map((s) => ({ id: s.id, day: s.day, time: s.time, minutes: s.minutes, task: s.task.slice(0, 200) })) };
}

/** What a planner reads with its code. */
interface SharedTime {
  key: string;
  days: Record<string, ChessDay>;
  at: number;
  plan?: ChessPlan;
}

export class Account {
  private readonly storage: AccountStorage;
  private readonly now: () => number;
  private ready = false;

  constructor(state: AccountState, _env?: unknown, now: () => number = Date.now) {
    this.storage = state.storage;
    this.now = now;
  }

  private q(query: string, ...bindings: unknown[]): Record<string, unknown>[] {
    return this.storage.sql.exec(query, ...bindings).toArray();
  }

  /** The tables (made on first use, and again after Delete account). */
  private schema() {
    if (this.ready) return;
    this.q('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
    for (const { table } of [DATA, VIDEOS])
      this.q(`CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, data TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, live INTEGER NOT NULL) WITHOUT ROWID`);
    this.q('CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, created INTEGER NOT NULL, seen INTEGER NOT NULL) WITHOUT ROWID');
    this.ready = true;
  }

  /** The tables are there: someone signed in here (and hasn't deleted the account). */
  private exists(): boolean {
    return this.q("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").length > 0;
  }

  private meta<T>(k: string): T | undefined {
    const [row] = this.q('SELECT v FROM meta WHERE k = ?', k);
    return row ? (JSON.parse(row.v as string) as T) : undefined;
  }
  private setMeta(k: string, v: unknown) {
    this.q('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  }
  private head(f: StoredFile): Head {
    return this.meta<Head>(`head${f.tag}`) ?? { version: 0 };
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const action = url.pathname.slice(1);
    // (Nothing is made for a request that isn't a sign-in until it's known to be someone's: a made-up session or
    // stop key for a name that never signed in leaves no account behind.)
    if (action !== 'signin' && !this.ready && !this.exists()) return action === 'stop-rule' || action === 'time-read' ? fail(404, 'not found') : fail(401, 'signed out');
    this.schema();
    try {
      // From the Worker, once it has checked the Lichess token: a new session for this device.
      if (action === 'signin') return this.signIn(await req.json());
      // The phone stop check (public, with the rule's own key: it gives nothing else away).
      if (action === 'stop-rule') return this.stopRule(url.searchParams.get('key') ?? '');
      // Your chess time, for a planner of yours (public, with a key of its own).
      if (action === 'time-read') return this.readTime(await req.json());
      if (!(await this.signedIn(req))) return fail(401, 'signed out');
      const name = url.searchParams.get('file');
      if (name !== null && name !== 'videos') return fail(400, 'bad request');
      const f = name ? VIDEOS : DATA;
      switch (action) {
        case 'head':
          return this.readHead(f, url.searchParams.get('manifest') !== '0' ? url.searchParams.get('known') : undefined);
        case 'get':
          return this.get(f, await req.json());
        case 'put':
          return this.put(f, await req.json());
        case 'write':
          return this.write(f, await req.json());
        case 'stop':
          return this.saveStopRule(await req.json());
        case 'time':
          return this.saveTime(await req.json());
        case 'time-off':
          this.q('DELETE FROM meta WHERE k = ?', 'time');
          return json({ ok: true });
        case 'signout':
          return this.signOut(req);
        case 'delete':
          await this.storage.deleteAll();
          this.ready = false;
          return json({ ok: true });
        default:
          return fail(404, 'not found');
      }
    } catch (e) {
      if (e instanceof SyntaxError) return fail(400, 'bad request');
      throw e;
    }
  }

  // ───────────── sessions ─────────────

  private async signIn(body: { id?: string; username?: string }): Promise<Response> {
    if (!body?.id || !USER.test(body.id)) return fail(400, 'bad request');
    const secret = randomSecret();
    const now = this.now();
    const hash = await sha256Hex(secret);
    this.storage.transactionSync(() => {
      this.q('INSERT INTO sessions (hash, created, seen) VALUES (?, ?, ?)', hash, now, now);
      if (!this.meta('created')) this.setMeta('created', now);
      if (body.username && body.username.toLowerCase() === body.id) this.setMeta('user', body.username);
      // Only the most recent devices stay signed in.
      this.q('DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions ORDER BY seen DESC LIMIT -1 OFFSET ?)', MAX_SESSIONS);
    });
    return json({ session: `${body.id}.${secret}`, username: this.meta<string>('user') ?? body.id });
  }

  private async sessionHash(req: Request): Promise<string | undefined> {
    const m = SESSION.exec(req.headers.get('authorization') ?? '');
    return m ? sha256Hex(m[2]) : undefined;
  }

  private async signedIn(req: Request): Promise<boolean> {
    const hash = await this.sessionHash(req);
    if (!hash) return false;
    const [row] = this.q('SELECT seen FROM sessions WHERE hash = ?', hash);
    if (!row) return false;
    const now = this.now();
    const seen = row.seen as number;
    if (now - seen > SESSION_TTL_MS) {
      this.q('DELETE FROM sessions WHERE hash = ?', hash);
      return false;
    }
    // Noted at most once a day (a row written each time otherwise).
    if (now - seen > 86_400_000) this.q('UPDATE sessions SET seen = ? WHERE hash = ?', now, hash);
    return true;
  }

  private async signOut(req: Request): Promise<Response> {
    const hash = await this.sessionHash(req);
    if (hash) this.q('DELETE FROM sessions WHERE hash = ?', hash);
    return json({ ok: true });
  }

  // ───────────── the synced copy, and the video list ─────────────

  /** The version, and the manifest unless the app already has this version (`known`) or only asked for the version. */
  private readHead(f: StoredFile, known: string | null | undefined): Response {
    const head = this.head(f);
    const version = head.version ? String(head.version) : null;
    const manifest = known === undefined || known === version ? undefined : head.manifest;
    return json({ version, ...(manifest ? { manifest } : {}) });
  }

  /** Pieces by key, up to about ANSWER_CHARS an answer; `more`: the ones to ask for again. */
  private get(f: StoredFile, body: { keys?: unknown }): Response {
    const keys = Array.isArray(body?.keys) ? body.keys.slice(0, MAX_GROUPS).filter((k): k is string => typeof k === 'string' && KEY.test(k)) : [];
    const chunks: Record<string, string> = {};
    const missing: string[] = [];
    let size = 0;
    let i = 0;
    for (; i < keys.length; i++) {
      if (size > 0 && size >= ANSWER_CHARS) break;
      const [row] = this.q(`SELECT data FROM ${f.table} WHERE key = ?`, keys[i]);
      if (!row) missing.push(keys[i]);
      else {
        chunks[keys[i]] = row.data as string;
        size += (row.data as string).length;
      }
    }
    return json({ chunks, missing, more: keys.slice(i) });
  }

  private storedBytes(f: StoredFile): number {
    const [row] = this.q(`SELECT COALESCE(SUM(size), 0) AS total FROM ${f.table}`);
    return Number(row?.total ?? 0);
  }

  /**
   * Every piece's size together: kept as pieces come and go (counted from the table once, when it isn't kept
   * yet), so the account's size limit is checked on every save without reading the whole table.
   */
  private total(f: StoredFile): number {
    const kept = this.meta<number>(`bytes${f.tag}`);
    if (kept !== undefined) return kept;
    const n = this.storedBytes(f);
    this.setMeta(`bytes${f.tag}`, n);
    return n;
  }
  private addBytes(f: StoredFile, d: number) {
    if (d) this.setMeta(`bytes${f.tag}`, this.total(f) + d);
  }
  private has(f: StoredFile, key: string): boolean {
    return this.q(`SELECT 1 FROM ${f.table} WHERE key = ?`, key).length > 0;
  }
  /** A piece stored (counted), or only its time moved on when it's there already (the same key: the same contents). */
  private storePiece(f: StoredFile, k: string, data: string, now: number, live: 0 | 1) {
    if (this.has(f, k)) this.q(`UPDATE ${f.table} SET at = ?, live = MAX(live, ?) WHERE key = ?`, now, live, k);
    else {
      this.q(`INSERT INTO ${f.table} (key, data, size, at, live) VALUES (?, ?, ?, ?, ?)`, k, data, data.length, now, live);
      this.addBytes(f, data.length);
    }
  }
  private dropPiece(f: StoredFile, k: string) {
    const [row] = this.q(`SELECT size FROM ${f.table} WHERE key = ?`, k);
    if (!row) return;
    this.q(`DELETE FROM ${f.table} WHERE key = ?`, k);
    this.addBytes(f, -Number(row.size));
  }

  /** Validate pieces to store: keys, sizes, and the file's size limit (what's new counts: pieces it has cost nothing). */
  private pieces(f: StoredFile, chunks: unknown): [string, string][] | Response {
    if (chunks === undefined) return [];
    if (!chunks || typeof chunks !== 'object') return fail(400, 'bad request');
    const out = Object.entries(chunks as Record<string, unknown>);
    if (out.length > MAX_GROUPS) return fail(400, 'bad request');
    let fresh = 0;
    for (const [k, v] of out) {
      if (!KEY.test(k) || typeof v !== 'string' || v.length > MAX_CHUNK_CHARS) return fail(400, 'bad piece');
      if (!this.has(f, k)) fresh += v.length;
    }
    if (fresh && this.total(f) + fresh > f.max) return fail(413, 'too big');
    return out as [string, string][];
  }

  private stage(f: StoredFile, pieces: [string, string][], now: number) {
    for (const [k, data] of pieces) this.storePiece(f, k, data, now, 0);
    // Leftovers, if the save never comes: tidied up at a later save.
    if (pieces.length) this.setMeta(`uploads${f.tag}`, now);
  }

  /**
   * Store pieces ahead of a big save (sent in several requests). They count once the save refers to
   * them. A key stored already has the same contents: only its time is updated.
   */
  private put(f: StoredFile, body: { chunks?: unknown }): Response {
    const pieces = this.pieces(f, body?.chunks);
    if (pieces instanceof Response) return pieces;
    const now = this.now();
    this.storage.transactionSync(() => this.stage(f, pieces, now));
    return json({ ok: true });
  }

  /**
   * Save: refused (409 changed) unless the account is still at `expected`. Pieces the new manifest
   * needs come with it or were put before; any that are neither are listed (409 missing) and nothing
   * changes. Pieces no longer referred to are deleted.
   */
  private write(f: StoredFile, body: { expected?: unknown; manifest?: unknown; chunks?: unknown }): Response {
    const expected = body?.expected === null ? 0 : Number(body?.expected);
    if (!Number.isInteger(expected) || expected < 0 || !validManifest(body?.manifest)) return fail(400, 'bad request');
    const manifest = body.manifest as AccountManifest;
    const head = this.head(f);
    const tidy = (head.version + 1) % TIDY_EVERY === 0;
    const pieces = this.pieces(f, body.chunks);
    if (pieces instanceof Response) return pieces;
    const now = this.now();
    return this.storage.transactionSync(() => {
      if (head.version !== expected) return fail(409, 'changed', { version: head.version ? String(head.version) : null });
      const before = manifestKeys(head.manifest);
      const after = manifestKeys(manifest);
      const sent = new Map(pieces);
      const added = [...after].filter((k) => !before.has(k));
      const missing = added.filter((k) => !sent.has(k) && !this.has(f, k));
      if (missing.length) {
        this.stage(f, pieces, now); // kept for the retry, so they needn't come again
        return fail(409, 'missing', { missing });
      }
      for (const [k, data] of pieces) this.storePiece(f, k, data, now, after.has(k) ? 1 : 0);
      for (const k of added) if (!sent.has(k)) this.q(`UPDATE ${f.table} SET live = 1 WHERE key = ?`, k);
      for (const k of before) if (!after.has(k)) this.dropPiece(f, k);
      // Uploads for a save that never came (the only scan of the table: after uploads, and now and then).
      const uploads = this.meta<number>(`uploads${f.tag}`);
      if (tidy || (uploads !== undefined && now - uploads > UPLOAD_TTL_MS)) {
        this.q(`DELETE FROM ${f.table} WHERE live = 0 AND at < ?`, now - UPLOAD_TTL_MS);
        this.setMeta(`bytes${f.tag}`, this.storedBytes(f));
        if (uploads !== undefined && now - uploads > UPLOAD_TTL_MS) this.q('DELETE FROM meta WHERE k = ?', `uploads${f.tag}`);
      }
      const version = head.version + 1;
      this.setMeta(`head${f.tag}`, { version, manifest } satisfies Head);
      return json({ version: String(version) });
    });
  }

  // ───────────── the phone stop check's copy of your stop rule ─────────────

  /** Save your stop rule (small: the rule and your Chess.com / Lichess names); its key is made once. */
  private saveStopRule(body: { doc?: unknown }): Response {
    const doc = body?.doc;
    if (!doc || typeof doc !== 'object' || JSON.stringify(doc).length > 2000) return fail(400, 'bad request');
    const key = this.meta<{ key: string }>('stop')?.key ?? randomSecret().slice(0, 24);
    this.setMeta('stop', { key, doc });
    return json({ key });
  }

  private stopRule(key: string): Response {
    const stop = this.meta<{ key: string; doc: unknown }>('stop');
    if (!stop || !STOP_KEY.test(key) || stop.key !== key) return fail(404, 'not found');
    return json(stop.doc);
  }

  // ───────────── your chess time a day, for a planner to read ─────────────

  /** Save the days (minutes only). `create` turns sharing on; without it nothing is kept once it's off. */
  /** A device's days and plan. Weekly hours the planner changed since are kept, and answered for the device to take. */
  private saveTime(body: { days?: unknown; plan?: unknown; create?: unknown }): Response {
    const days = validDays(body?.days);
    const sent = body?.plan === undefined ? undefined : validPlan(body.plan);
    if (!days || (body.plan !== undefined && !sent)) return fail(400, 'bad request');
    const had = this.meta<SharedTime>('time');
    if (!had && body.create !== true) return fail(404, 'not shared');
    const key = had?.key ?? randomSecret();
    const now = this.now();
    // (A device whose clock runs ahead can't hold on to the hours for good.)
    let plan = sent ? { ...sent, at: Math.min(sent.at, now) } : had?.plan;
    if (sent && had?.plan && had.plan.at > sent.at) plan = { ...sent, minutes: had.plan.minutes, at: had.plan.at };
    this.setMeta('time', { key, days, at: now, plan });
    return json({ key, plan });
  }

  /** With `minutes`: the planner set the week's hours. */
  private readTime(body: { key?: unknown; minutes?: unknown }): Response {
    const t = this.meta<SharedTime>('time');
    if (!t || t.key !== body?.key) return fail(404, 'not found');
    if (body.minutes !== undefined) {
      if (!weekMinutes(body.minutes)) return fail(400, 'bad request');
      t.plan = { slots: [], ...t.plan, minutes: body.minutes, at: this.now() };
      this.setMeta('time', t);
    }
    return json({ days: t.days, at: t.at, plan: t.plan });
  }
}

/** Asks lichess.org whose a token is (GET /api/account). The token isn't kept. */
export function lichessVerifier(fetcher: typeof fetch = (u, i) => fetch(u, i)): Verifier {
  return async (token) => {
    const res = await fetcher('https://lichess.org/api/account', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new Error(`Lichess said ${res.status}`);
    const a = (await res.json()) as { id?: string; username?: string };
    return a.id ? { id: a.id.toLowerCase(), username: a.username ?? a.id } : null;
  };
}

interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export const ACCOUNT_PATH = /^\/api\/account\/(signin|head|get|put|write|stop|time|time-off|signout|delete)$/;

/**
 * /api/account/… in the Worker: sign-in checks the Lichess token and hands over to the account; every
 * other request goes, as it is (bodies are passed through, not read: the Worker has 10 ms of CPU), to
 * the account its session names. The account checks the session itself.
 */
export async function handleAccount(req: Request, action: string, ns: Namespace, verify: Verifier): Promise<Response> {
  const url = new URL(req.url);
  if (action === 'signin') {
    if (req.method !== 'POST') return fail(405, 'POST only');
    const body = (await req.json().catch(() => undefined)) as { token?: unknown } | undefined;
    const token = body?.token;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{8,200}$/.test(token)) return fail(400, 'no token');
    let who: Awaited<ReturnType<Verifier>>;
    try {
      who = await verify(token);
    } catch {
      return fail(502, 'lichess unreachable');
    }
    if (!who || !USER.test(who.id)) return fail(401, 'lichess refused');
    const stub = ns.get(ns.idFromName(who.id));
    return stub.fetch(new Request('https://account/signin', { method: 'POST', body: JSON.stringify({ id: who.id, username: who.username }) }));
  }
  const m = SESSION.exec(req.headers.get('authorization') ?? '');
  if (!m) return fail(401, 'signed out');
  const stub = ns.get(ns.idFromName(m[1]));
  return stub.fetch(new Request(`https://account/${action}${url.search}`, req));
}

/** The stop check's rule from an account (`?acct=<username>/<key>`): undefined if there is none. */
export async function accountStopRule(ns: Namespace, ref: string): Promise<unknown> {
  const m = /^([a-z0-9][a-z0-9_-]{1,29})\/([A-Za-z0-9_-]{16,64})$/.exec(ref);
  if (!m) return undefined;
  const res = await ns.get(ns.idFromName(m[1])).fetch(new Request(`https://account/stop-rule?key=${encodeURIComponent(m[2])}`));
  return res.ok ? res.json() : undefined;
}

/**
 * GET /api/time: your chess minutes a day and your week's plan, for a planner of yours; POST `{minutes}` sets the week's
 * hours, and nothing else can be changed with it. The code you gave it (`<username>.<key>`) comes in
 * the Authorization header, so it's in no address or log.
 */
export async function handleTime(req: Request, ns: Namespace): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return fail(405, 'GET or POST only');
  const m = SESSION.exec(req.headers.get('authorization') ?? '');
  if (!m) return fail(404, 'not found');
  let minutes: unknown;
  if (req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { minutes?: unknown } | null;
    if (!weekMinutes(body?.minutes)) return fail(400, 'bad request');
    minutes = body.minutes;
  }
  return ns.get(ns.idFromName(m[1])).fetch(new Request('https://account/time-read', { method: 'POST', body: JSON.stringify({ key: m[2], minutes }) }));
}
