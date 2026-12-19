/**
 * Reading our own copy of the Lichess explorer (src/lib/lichessIndex.ts; built monthly by
 * gamesdb/lichess.ts, see gamesdb/LICHESS.md). The explorer service asks Lichess first and this only when
 * Lichess can't answer (its rate limit's minute, not reachable, no login), so the Lichess tab, coverage
 * runs and reach figures keep going; what it doesn't have waits for Lichess.
 *
 * Files are gzip-compressed JSON on a few static sites (the manifest says which); the release goes on every
 * URL, so a new month is picked up while the browser keeps files it has for good. Positions read are kept
 * for the session (a file holds hundreds of other positions, so only the ones asked for stay).
 */
import { hostOf, indexStats, LICHESS_INDEX_FORMAT, positionFile, type LichessIndexFile, type LichessIndexManifest } from '../lib/lichessIndex';
import type { StoredMove } from '../lib/otbExplorer';
import type { PositionStats } from '../lib/types';
import sites from '../../gamesdb/lichess-sites.json';

/** The first site holds the manifest (every site has a copy). */
export const LICHESS_INDEX_URL = sites.hosts[0];

let manifest: Promise<LichessIndexManifest | undefined> | undefined;
let failedAt = 0;
/** Not there (not deployed yet, or offline): asked again after a while, not on every position. */
const RETRY_MS = 10 * 60_000;

export function getLichessIndexManifest(): Promise<LichessIndexManifest | undefined> {
  if (!manifest && Date.now() - failedAt > RETRY_MS) {
    manifest = (async () => {
      try {
        const res = await fetch(`${LICHESS_INDEX_URL}/manifest.json`, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const m = (await res.json()) as LichessIndexManifest;
        if (m.format > LICHESS_INDEX_FORMAT || !m.hosts?.length) throw new Error('built for a newer app');
        return m;
      } catch {
        failedAt = Date.now();
        manifest = undefined;
        return undefined;
      }
    })();
  }
  return manifest ?? Promise.resolve(undefined);
}

/** Positions read this session: fingerprint → its moves, or null (not in the index). */
const positions = new Map<string, StoredMove[] | null>();
const KEEP_POSITIONS = 60_000;
const remember = (hash: string, moves: StoredMove[] | null) => {
  positions.set(hash, moves);
  if (positions.size > KEEP_POSITIONS) positions.delete(positions.keys().next().value!);
};
/** Files on their way (two lookups in one file fetch it once): file → the positions it was asked for. */
const fetching = new Map<string, { want: Set<string>; done: Promise<void> }>();

async function readFile(m: LichessIndexManifest, shard: number): Promise<LichessIndexFile | undefined> {
  const res = await fetch(`${hostOf(m, shard)}/p/${shard}.bin?r=${encodeURIComponent(m.release)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const stream = res.body!.pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as LichessIndexFile;
}

/** Look up some positions (they may share files), keeping what's found (and what isn't) for the session. */
async function load(m: LichessIndexManifest, keys: readonly string[], parallel = 6): Promise<void> {
  const byFile = new Map<number, string[]>();
  for (const key of keys) {
    const { hash, shard } = positionFile(key, m.shards);
    if (positions.has(hash)) continue;
    const list = byFile.get(shard);
    if (list) list.push(hash);
    else byFile.set(shard, [hash]);
  }
  const queue = [...byFile];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [shard, hashes] = job;
      const k = `${m.release}|${shard}`;
      const going = fetching.get(k);
      if (going) {
        hashes.forEach((h) => going.want.add(h));
        await going.done;
        continue;
      }
      const want = new Set(hashes);
      const done = readFile(m, shard).then(
        (file) => {
          for (const h of want) remember(h, file?.p[h] ?? null);
        },
        () => undefined, // (not kept: asked again next time)
      );
      fetching.set(k, { want, done });
      await done;
      fetching.delete(k);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, worker));
}

/**
 * A Lichess position from our index, counted for the bands and speeds asked for; undefined when the index
 * can't say (not set up, offline, or the position isn't in it: rarer than its minimum, or deeper).
 */
export async function lichessIndexStats(key: string, filter: { ratings: readonly number[]; speeds: readonly string[] }): Promise<PositionStats | undefined> {
  const m = await getLichessIndexManifest();
  if (!m) return undefined;
  const { hash } = positionFile(key, m.shards);
  if (!positions.has(hash)) await load(m, [key]);
  const moves = positions.get(hash);
  if (!moves) return undefined;
  return { ...indexStats(key, moves, filter), sample: { month: m.month, every: m.sample } };
}

/** Fetch ahead the files for positions a coverage run is about to read (several at once). */
export async function prefetchLichessIndex(keys: Iterable<string>): Promise<void> {
  const m = await getLichessIndexManifest();
  if (m) await load(m, [...keys], 8);
}
