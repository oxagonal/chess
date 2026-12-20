/**
 * Counts parts of a scouted player's games into the position index, off the page (see
 * services/playerIndex countInWorkers): each job is a range of the games' ids, read straight from
 * the database here (no Dexie: nothing to set up, and the page doesn't pay for reading them), counted
 * (lib/positionIndex), and sent back to be written.
 */
import { PART_GAMES, PartBuilder, type Part } from '../lib/positionIndex';
import type { PlayerGame } from '../lib/types';

export interface CountJob {
  db: string;
  part: number;
  /** The first and last game ids of the part (inclusive). */
  lo: string;
  hi: string;
}

export type CountReply = { part: number; games: number; result: Part } | { part: number; error: string };

let opened: Promise<IDBDatabase> | undefined;
function open(name: string): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => {
      const d = req.result;
      // (A newer version of the app wants the database: let it.)
      d.onversionchange = () => d.close();
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
  return opened;
}

function read(d: IDBDatabase, lo: string, hi: string): Promise<PlayerGame[]> {
  return new Promise((resolve, reject) => {
    const req = d.transaction('playerGames', 'readonly').objectStore('playerGames').getAll(IDBKeyRange.bound(lo, hi));
    req.onsuccess = () => resolve(req.result as PlayerGame[]);
    req.onerror = () => reject(req.error);
  });
}

self.onmessage = async (e: MessageEvent<CountJob>) => {
  const job = e.data;
  try {
    const games = await read(await open(job.db), job.lo, job.hi);
    // (Games saved since the part was planned: the page counts them the usual way.)
    if (games.length > PART_GAMES) throw new Error('more games than a part holds');
    const b = new PartBuilder();
    for (const g of games) b.add(g);
    const result = b.finish();
    const m = result.meta;
    const transfer: Transferable[] = [m.playedAt.buffer, m.color.buffer, m.result.buffer, m.tc.buffer, m.seg.buffer, m.dead.buffer];
    for (const r of result.rows.values()) transfer.push(r.keys.buffer, r.ends.buffer, r.games.buffer, r.moves.buffer);
    (self as unknown as Worker).postMessage({ part: job.part, games: games.length, result } satisfies CountReply, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ part: job.part, error: String(err) } satisfies CountReply);
  }
};
