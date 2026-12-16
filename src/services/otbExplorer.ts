/**
 * Fetching the over-the-board explorer and structure index (a static site of its own, built by
 * gamesdb/positions.ts: see gamesdb/POSITIONS.md). Files are gzip-compressed JSON; the release in the
 * manifest goes on every URL, so a new deploy is picked up while unchanged files stay cached by the
 * browser. A few recent files are also kept in memory: stepping through a line reads the same few.
 */
import { OTB_EXPLORER_FORMAT, positionHash, shardOf, structureFileOf, type OtbExplorerManifest, type PositionShard, type StoredMove, type StructureFile, type StructureGame } from '../lib/otbExplorer';

export const OTB_EXPLORER_URL = 'https://otbpositions.oxagon.workers.dev';

export class OtbUnavailable extends Error {
  constructor(detail: string) {
    super(`The over-the-board explorer isn't available (${detail}).`);
    this.name = 'OtbUnavailable';
  }
}

let manifest: Promise<OtbExplorerManifest> | undefined;

export function getOtbManifest(): Promise<OtbExplorerManifest> {
  if (!manifest) {
    const p = (async () => {
      let res: Response;
      try {
        res = await fetch(`${OTB_EXPLORER_URL}/manifest.json`, { cache: 'no-cache' });
      } catch {
        throw new OtbUnavailable('offline, or not set up yet: it needs the export in gamesdb/POSITIONS.md run and deployed');
      }
      if (!res.ok) throw new OtbUnavailable(res.status === 404 ? 'not set up yet: it needs the export in gamesdb/POSITIONS.md run and deployed' : `HTTP ${res.status}`);
      const m = (await res.json()) as OtbExplorerManifest;
      if (m.format > OTB_EXPLORER_FORMAT) throw new OtbUnavailable('it was built for a newer version of the app: reload to update');
      return m;
    })();
    manifest = p;
    p.catch(() => (manifest = undefined)); // try again next time
  }
  return manifest;
}

async function getFile<T>(path: string, release: string): Promise<T | undefined> {
  const res = await fetch(`${OTB_EXPLORER_URL}/${path}?r=${encodeURIComponent(release)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new OtbUnavailable(`HTTP ${res.status}`);
  const stream = res.body!.pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as T;
}

/**
 * The last files read, newest last (each a promise, so two panes asking at once fetch it once; a page
 * that moves on doesn't cancel it, the next one may want it).
 */
const KEEP = 24;
const files = new Map<string, Promise<unknown>>();
function cached<T>(path: string, release: string): Promise<T | undefined> {
  const k = `${release}|${path}`;
  let p = files.get(k) as Promise<T | undefined> | undefined;
  if (p) {
    files.delete(k);
    files.set(k, p);
    return p;
  }
  p = getFile<T>(path, release);
  files.set(k, p);
  p.catch(() => files.delete(k));
  while (files.size > KEEP) files.delete(files.keys().next().value!);
  return p;
}

/** A position's moves in the over-the-board games (undefined: fewer than the minimum of games, or none). */
export async function otbMoves(fenKey: string): Promise<StoredMove[] | undefined> {
  const m = await getOtbManifest();
  const hash = positionHash(fenKey);
  const shard = await cached<PositionShard>(`p/${shardOf(hash)}.bin`, m.release);
  return shard?.p[hash];
}

/** The strong games filed with a structure's family (lib/structureKey): the structure and those near it. */
export async function structureGames(key: string): Promise<StructureGame[]> {
  const m = await getOtbManifest();
  const file = await cached<StructureFile>(`s/${structureFileOf(key)}.bin`, m.release);
  return file?.g ?? [];
}
