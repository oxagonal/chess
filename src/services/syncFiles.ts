/**
 * The synced copy's files, as your account keeps them (services/account.ts, worker/account.ts): one
 * gzip+base64 text file per group of rows, so a sync only uploads the groups that changed; and what the
 * sync engine (cloudSync.ts) needs from wherever the synced copy is kept.
 */
import { SYNC_TABLES, rowKey, type Row, type SyncDoc, type SyncTable } from '../lib/syncMerge';

/** What the sync engine needs from wherever the synced copy is kept (your account; in tests, memory). */
export interface Transport {
  /** Where it is, in words ("your account"): for the steps shown while syncing. */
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

type Encoding = 'gzip-base64' | 'json';

/**
 * Split into groups of rows (one file each) so that a change re-uploads little: review log and games by
 * month, coverage by scope; and a big group (a busy month, your cards, your moves) further split by a hash
 * of each row's key. Plus tombstones.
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
/** At most this many pieces per group. */
const MAX_PIECES = 8;

function bucketsFor(t: SyncTable, rows: number): number {
  const per = ROWS_PER_FILE[t];
  return per ? Math.max(1, Math.min(MAX_PIECES, Math.ceil(rows / per))) : 1;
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

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
