/**
 * Sync through a secret gist in the user's own GitHub account (the way sync worked before accounts;
 * kept for one more release, see services/account.ts for Sign in with Lichess): the browser talks to
 * api.github.com directly with a personal token that may only touch gists.
 *
 * Layout: a manifest (`chess-prep-sync.json`) plus one gzip+base64 text file per table — split by
 * month/year for the review log and games — so a sync only uploads the parts that changed.
 */
import { SYNC_FORMAT, SYNC_TABLES, emptyDoc, rowKey, type Row, type SyncDoc, type SyncTable } from '../lib/syncMerge';

/** What the sync engine needs from wherever the synced copy is kept (your account, or a gist). */
export interface Transport {
  /** Where it is, in words ("your account", "GitHub"): for the steps shown while syncing. */
  readonly label?: string;
  /** The synced copy (null if there is none yet) and its version. */
  read(): Promise<{ version: string | null; doc: SyncDoc | null }>;
  /** Current version, cheaply (to see whether another device synced). */
  latestVersion(): Promise<string | null>;
  /** Replace the synced copy; throws RemoteChangedError if it is no longer at `expectedVersion`. Returns the new version. */
  write(doc: SyncDoc, expectedVersion: string | null, changed?: readonly SyncTable[]): Promise<string | null>;
}

/** Another device synced in between; read again and merge. */
export class RemoteChangedError extends Error {
  constructor() {
    super('Synced data changed during sync');
  }
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const API = 'https://api.github.com';
export const MANIFEST = 'chess-prep-sync.json';
const DESCRIPTION = 'Tabiya (formerly Chess Prep) sync data — written by the app, please don’t edit';
/** Gists return files up to 1 MB inline; stay well below. */
const CHUNK_CHARS = 700_000;

type Encoding = 'gzip-base64' | 'json';

interface Manifest {
  app: 'chess-prep';
  format: number;
  savedAt?: number;
  /** Each group's files, and a fingerprint of its rows (`h`): a reader that has it already skips the download. */
  groups?: Record<string, { enc: Encoding; files: string[]; h?: string }>;
  /** The data has moved to this gist (a fresh one): read that instead. */
  movedTo?: string;
}

/** The sync data moved to another gist (see Manifest.movedTo). */
export class GistMovedError extends Error {
  constructor(readonly to: string) {
    super('Your synced data moved to a fresh gist');
  }
}

interface GistFile {
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}

interface Gist {
  id: string;
  files: Record<string, GistFile>;
  history?: { version: string }[];
}

/**
 * How long to wait for GitHub before giving up (and trying again later): a request that never
 * answers — a dropped connection, the app put in the background — must not hold up syncing forever.
 */
const TIMEOUT_MS = { read: 60_000, write: 180_000 };

/** fetch, given up on after `ms`. */
async function fetchWithin(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch {
    throw ctrl.signal.aborted
      ? new GitHubError('GitHub didn’t answer in time. Trying again in a moment.', 0)
      : new GitHubError('Offline — will sync when you’re back online', 0);
  } finally {
    clearTimeout(t);
  }
}

export async function gh<T>(token: string, path: string, init: { method?: string; json?: unknown; ignoreBody?: boolean } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const res = await fetchWithin(
    API + path,
    {
      method,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
    },
    method === 'GET' ? TIMEOUT_MS.read : TIMEOUT_MS.write,
  );
  if (!res.ok) {
    let detail = '';
    try {
      detail = ((await res.json()) as { message?: string }).message ?? '';
    } catch {
      /* not JSON */
    }
    throw new GitHubError(describeError(res.status, detail), res.status);
  }
  // An answer not needed (a save's: the whole gist again, megabytes): not downloaded.
  if (init.ignoreBody) {
    void res.body?.cancel().catch(() => {});
    return undefined as T;
  }
  try {
    return (res.status === 204 ? undefined : await res.json()) as T;
  } catch {
    // The answer broke off on the way (a slow or dropped connection: Safari's "Load failed").
    throw new GitHubError('The download from GitHub broke off (a slow connection?). Trying again in a moment.', 0);
  }
}

function describeError(status: number, detail: string): string {
  if (status === 401) return 'GitHub rejected the token (expired or revoked?). Disconnect and connect again with a new token.';
  if (status === 403 && /rate limit|abuse/i.test(detail)) return 'GitHub rate limit reached — will try again in a few minutes.';
  if (/not accessible|scope|permission/i.test(detail)) return 'This token isn’t allowed to use gists. Create one with the “gist” permission.';
  // Anything else: what GitHub said (a 403 can be the gist refusing more changes, not the token).
  return `GitHub refused (HTTP ${status}${detail ? `: ${detail}` : ''})`;
}

/** GitHub refused to save to the sync gist though it could read it (it grew too big, say): see cloudSync's move to a fresh gist. */
export const refusedWrite = (e: unknown) => e instanceof GitHubError && (e.status === 403 || e.status === 422) && !/rate limit|not allowed/i.test(e.message);

/** The GitHub username a token belongs to (also checks that the token works). */
export async function gitHubLogin(token: string): Promise<string> {
  return (await gh<{ login: string }>(token, '/user')).login;
}

/**
 * Find the sync gist in the token owner's account — the newest, when there are several (after a move
 * to a fresh one, the old one stays behind).
 */
export async function findSyncGist(token: string): Promise<string | null> {
  let best: { id: string; created: string } | undefined;
  for (let page = 1; page <= 10; page++) {
    const list = await gh<(Gist & { created_at?: string })[]>(token, `/gists?per_page=100&page=${page}`);
    for (const g of list) if (g.files[MANIFEST] && (!best || (g.created_at ?? '') > best.created)) best = { id: g.id, created: g.created_at ?? '' };
    if (list.length < 100) break;
  }
  return best?.id ?? null;
}

export async function createSyncGist(token: string): Promise<string> {
  const manifest: Manifest = { app: 'chess-prep', format: SYNC_FORMAT, groups: {} };
  const g = await gh<Gist>(token, '/gists', {
    method: 'POST',
    json: { description: DESCRIPTION, public: false, files: { [MANIFEST]: { content: JSON.stringify(manifest, null, 1) } } },
  });
  return g.id;
}

export class GistTransport implements Transport {
  readonly label = 'GitHub';
  /** Files in the gist, and the decoded JSON of each group as last read or written. */
  private files = new Set<string>();
  private groups = new Map<string, { json: string; enc: Encoding; files: string[]; h?: string }>();
  /** The version last read or written, and what it held: unchanged since, nothing is downloaded. */
  private known: { version: string; doc: SyncDoc | null } | undefined;

  constructor(
    private readonly token: string,
    readonly gistId: string,
    private readonly chunkChars = CHUNK_CHARS,
  ) {}

  /**
   * The synced copy. First a small question (the latest version): if it's the one this device last
   * read or wrote, nothing more is downloaded. Else its files one by one, at that version (each a
   * separate, retried download, never a 9 MB answer that breaks off), skipping groups whose
   * fingerprint this device already has. The API's whole-gist answer is the fallback.
   */
  async read() {
    const [head] = await gh<{ version: string; user?: { login?: string } }[]>(this.token, `/gists/${this.gistId}/commits?per_page=1`);
    const version = head?.version ?? null;
    if (version && this.known?.version === version) return { version, doc: this.known.doc }; // (merging never changes the synced copy it reads)
    const owner = head?.user?.login;
    if (version && owner) {
      const r = await this.readFiles(owner, version).catch((e) => {
        if (e instanceof GistMovedError) throw e;
        return undefined;
      });
      if (r) return r;
    }
    return this.readWhole();
  }

  private async readFiles(owner: string, version: string): Promise<{ version: string; doc: SyncDoc | null }> {
    const base = `https://gist.githubusercontent.com/${owner}/${this.gistId}/raw/${version}/`;
    const text = async (name: string) => {
      for (let attempt = 0; ; attempt++) {
        try {
          // A version's file never changes: the browser may keep it.
          const res = await fetchWithin(base + encodeURIComponent(name), {}, TIMEOUT_MS.read);
          if (!res.ok) throw new GitHubError(`GitHub returned HTTP ${res.status}`, res.status);
          return await res.text();
        } catch (e) {
          if (attempt >= 2 || (e instanceof GitHubError && e.status === 404)) throw e;
        }
      }
    };
    const manifest = JSON.parse(await text(MANIFEST)) as Manifest;
    if (manifest.app !== 'chess-prep') throw new Error('The sync gist doesn’t contain Tabiya data');
    if (manifest.movedTo) throw new GistMovedError(manifest.movedTo);
    const doc = emptyDoc(manifest.savedAt ?? 0);
    doc.format = manifest.format;
    const entries = Object.entries(manifest.groups ?? {});
    const groups = new Map<string, { json: string; enc: Encoding; files: string[]; h?: string }>();
    if (manifest.format <= SYNC_FORMAT) {
      // A few at a time; not the groups of a table that no longer syncs (scouted players' games: tens
      // of megabytes). Their files are left out of the next save.
      const queue = entries.filter(([group]) => parseGroup(group).table);
      const worker = async () => {
        for (let e = queue.shift(); e; e = queue.shift()) {
          const [group, { enc, files, h }] = e;
          const had = this.groups.get(group);
          const json = h && had?.h === h ? had.json : await decode((await Promise.all(files.map(text))).join(''), enc);
          groups.set(group, { json, enc, files, ...(h ? { h } : {}) });
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      for (const [group, { json }] of groups) {
        const { table, tombs } = parseGroup(group);
        if (!table) continue;
        const value = JSON.parse(json);
        if (tombs) Object.assign(doc.tables[table].tombs, value);
        else doc.tables[table].rows.push(...(value as Row[]));
      }
    }
    this.files = new Set([MANIFEST, ...entries.flatMap(([, g]) => g.files)]);
    this.groups = groups;
    const result = manifest.format > SYNC_FORMAT ? doc : entries.length ? doc : null;
    this.known = { version, doc: result };
    return { version, doc: result };
  }

  /** The whole gist in one answer from the API (the way it was read before). */
  private async readWhole() {
    const g = await gh<Gist>(this.token, `/gists/${this.gistId}`);
    this.files = new Set(Object.keys(g.files));
    this.groups.clear();
    const version = g.history?.[0]?.version ?? null;
    const mf = g.files[MANIFEST];
    if (!mf) return { version, doc: null };
    const manifest = JSON.parse(await fileText(mf)) as Manifest;
    if (manifest.app !== 'chess-prep') throw new Error('The sync gist doesn’t contain Tabiya data');
    if (manifest.movedTo) throw new GistMovedError(manifest.movedTo);
    const doc = emptyDoc(manifest.savedAt ?? 0);
    doc.format = manifest.format;
    if (manifest.format > SYNC_FORMAT) return { version, doc };
    const entries = Object.entries(manifest.groups ?? {});
    if (!entries.length) return { version, doc: null };
    for (const [group, { enc, files }] of entries) {
      if (!parseGroup(group).table) continue;
      const parts = await Promise.all(
        files.map((name) => {
          const f = g.files[name];
          if (!f) throw new Error(`Synced data is incomplete (missing ${name})`);
          return fileText(f);
        }),
      );
      const json = await decode(parts.join(''), enc);
      this.groups.set(group, { json, enc, files, ...(manifest.groups?.[group]?.h ? { h: manifest.groups[group].h } : {}) });
      const { table, tombs } = parseGroup(group);
      if (!table) continue;
      const value = JSON.parse(json);
      if (tombs) Object.assign(doc.tables[table].tombs, value);
      else doc.tables[table].rows.push(...(value as Row[]));
    }
    return { version, doc };
  }

  async latestVersion(): Promise<string | null> {
    const commits = await gh<{ version: string }[]>(this.token, `/gists/${this.gistId}/commits?per_page=1`);
    return commits[0]?.version ?? null;
  }

  async write(doc: SyncDoc, expectedVersion: string | null, changed?: readonly SyncTable[]): Promise<string | null> {
    if ((await this.latestVersion()) !== expectedVersion) throw new RemoteChangedError();
    const files: Record<string, { content: string } | null> = {};
    const groups = new Map<string, { json: string; enc: Encoding; files: string[]; h?: string }>();
    // Only the tables that changed are made into files again (megabytes of JSON otherwise, every sync);
    // the others' groups stay as they were read or last written.
    const tableOf = (group: string) => parseGroup(group).table;
    const had = new Set([...this.groups.keys()].map(tableOf));
    const rebuild = changed ? new Set(changed.filter(Boolean)) : undefined;
    if (rebuild) for (const t of SYNC_TABLES) if (!had.has(t) && doc.tables[t].rows.length + Object.keys(doc.tables[t].tombs).length > 0) rebuild.add(t);
    if (rebuild)
      for (const [group, g] of this.groups) {
        const t = tableOf(group);
        if (t && !rebuild.has(t)) groups.set(group, { ...g, h: g.h ?? fingerprint(g.json) });
      }
    for (const [group, json] of docGroups(doc, rebuild)) {
      const prev = this.groups.get(group);
      if (prev?.json === json) {
        groups.set(group, { ...prev, h: prev.h ?? fingerprint(json) }); // unchanged: don't upload again
        continue;
      }
      const { enc, data } = await encode(json);
      const names: string[] = [];
      const size = this.chunkChars;
      for (let i = 0; i * size < data.length; i++) {
        const name = `${group}.${i}.txt`;
        names.push(name);
        files[name] = { content: data.slice(i * size, (i + 1) * size) };
      }
      groups.set(group, { json, enc, files: names, h: fingerprint(json) });
    }
    const keep = new Set([MANIFEST, ...[...groups.values()].flatMap((g) => g.files)]);
    for (const name of this.files) if (!keep.has(name)) files[name] = null;
    const manifest: Manifest = {
      app: 'chess-prep',
      format: doc.format,
      savedAt: doc.savedAt,
      groups: Object.fromEntries([...groups].map(([k, { enc, files, h }]) => [k, { enc, files, ...(h ? { h } : {}) }])),
    };
    files[MANIFEST] = { content: JSON.stringify(manifest, null, 1) };
    await gh(this.token, `/gists/${this.gistId}`, { method: 'PATCH', json: { files }, ignoreBody: true });
    this.files = keep;
    this.groups = groups;
    // The new version: the one right after the version this was based on (another device may already
    // have saved after it).
    const recent = await gh<{ version: string }[]>(this.token, `/gists/${this.gistId}/commits?per_page=5`).catch(() => []);
    const i = recent.findIndex((c) => c.version === expectedVersion);
    const version = i > 0 ? recent[i - 1].version : expectedVersion === null && recent.length === 1 ? recent[0].version : null;
    this.known = version ? { version, doc } : undefined;
    return version;
  }

  /** The synced copy as last read or written (its tombstones go along when a device moves to an account). */
  get lastDoc(): SyncDoc | null | undefined {
    return this.known?.doc;
  }

  /** Tell devices still reading this gist that the data moved (best effort: it may refuse changes). */
  async pointTo(gistId: string): Promise<void> {
    const manifest: Manifest = { app: 'chess-prep', format: SYNC_FORMAT, movedTo: gistId, groups: {} };
    await gh(this.token, `/gists/${this.gistId}`, { method: 'PATCH', json: { files: { [MANIFEST]: { content: JSON.stringify(manifest, null, 1) } } }, ignoreBody: true });
  }
}

async function fileText(f: GistFile): Promise<string> {
  if (!f.truncated && f.content !== undefined) return f.content;
  if (!f.raw_url) throw new Error('Synced data could not be read');
  const res = await fetchWithin(f.raw_url, { cache: 'no-store' }, TIMEOUT_MS.read);
  if (!res.ok) throw new GitHubError(`GitHub returned HTTP ${res.status}`, res.status);
  return res.text();
}

/**
 * Split into groups of rows (one file each) so that a change re-uploads little: GitHub keeps every
 * version of the gist, and a compressed file can't be stored as a small difference, so each sync adds
 * the whole of every group it changed to the gist's history. Review log and games by month, coverage by
 * scope; and a big group (a busy month, your cards, your moves) further split by a hash of each row's
 * key. Plus tombstones.
 */
export function docGroups(doc: SyncDoc, only?: ReadonlySet<SyncTable>): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of SYNC_TABLES) {
    if (only && !only.has(t)) continue;
    const { rows, tombs } = doc.tables[t];
    const shards = new Map<string, Row[]>();
    for (const row of rows) {
      const name = shardOf(t, row);
      const arr = shards.get(name);
      if (arr) arr.push(row);
      else shards.set(name, [row]);
    }
    for (const [name, list] of shards) {
      const n = bucketsFor(t, list.length);
      const parts = new Map<string, Row[]>();
      for (const row of list) {
        const part = n > 1 ? `${name}.${hash(rowKey(t, row)) % n}` : name;
        const arr = parts.get(part);
        if (arr) arr.push(row);
        else parts.set(part, [row]);
      }
      for (const [part, rs] of parts) {
        rs.sort((a, b) => (rowKey(t, a) < rowKey(t, b) ? -1 : 1));
        out.set(part, JSON.stringify(rs));
      }
    }
    const tombList = Object.entries(tombs).sort(([a], [b]) => (a < b ? -1 : 1));
    if (tombList.length) out.set(`${t}.tombs`, JSON.stringify(Object.fromEntries(tombList)));
  }
  return out;
}

/** How many rows go in one file, by table (rows that change often or are big: fewer). */
const ROWS_PER_FILE: Partial<Record<SyncTable, number>> = { games: 40, cards: 400, moves: 600, reviewLog: 1500, activity: 1500, puzzleLog: 1500, tacticCards: 200 };
/** At most this many pieces per group (the gist's files stay well under GitHub's 300). */
const MAX_PIECES = 8;

function bucketsFor(t: SyncTable, rows: number): number {
  const per = ROWS_PER_FILE[t];
  return per ? Math.max(1, Math.min(MAX_PIECES, Math.ceil(rows / per))) : 1;
}

/** A group's fingerprint: same rows, same fingerprint (FNV-1a over its JSON, with its length). */
export function fingerprint(json: string): string {
  return `${hash(json).toString(36)}-${json.length.toString(36)}`;
}

/** A small stable hash (FNV-1a) of a row's key: which piece of its group it goes in. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function shardOf(t: SyncTable, row: Row): string {
  const month = (at: unknown) => new Date(typeof at === 'number' ? at : 0).toISOString().slice(0, 7);
  if (t === 'reviewLog') return `${t}.${month(row.reviewedAt)}`;
  if (t === 'games') return `${t}.${month(row.playedAt)}`;
  // Each coverage run is its scope's row: re-running one re-uploads only that one.
  if (t === 'coverage') return `${t}.${safe(row.repId ?? 'none')}`;
  return t;
}

const safe = (x: unknown) => String(x).replace(/[^A-Za-z0-9_-]/g, '_');

export function parseGroup(group: string): { table?: SyncTable; tombs: boolean } {
  const [name] = group.split('.');
  const table = (SYNC_TABLES as readonly string[]).includes(name) ? (name as SyncTable) : undefined;
  return { table, tombs: group.endsWith('.tombs') };
}

export async function encode(json: string): Promise<{ enc: Encoding; data: string }> {
  if (typeof CompressionStream === 'undefined') return { enc: 'json', data: json };
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  return { enc: 'gzip-base64', data: toBase64(new Uint8Array(await new Response(stream).arrayBuffer())) };
}

export async function decode(data: string, enc: Encoding): Promise<string> {
  if (enc === 'json') return data;
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to read the synced data — update it.');
  const stream = new Blob([fromBase64(data)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
