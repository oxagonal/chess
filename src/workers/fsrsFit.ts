/**
 * Fits the review spacing to your answers off the page (services/fsrsFit): reads the review log straight from the
 * database here, as the player count does (no Dexie, and the page doesn't pay for reading it), and says what it found.
 */
import { fitMemory, type MemoryFit } from '../lib/fsrsFit';
import type { ReviewLogEntry } from '../lib/types';

export type FitReply = { fit: MemoryFit } | { error: string };

const rowsOf = (name: string) =>
  new Promise<ReviewLogEntry[]>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => d.close();
      const all = d.transaction('reviewLog').objectStore('reviewLog').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        d.close();
        resolve(all.result as ReviewLogEntry[]);
      };
    };
  });

self.onmessage = (e: MessageEvent<{ db: string }>) => {
  rowsOf(e.data.db)
    .then((rows) => self.postMessage({ fit: fitMemory(rows) } satisfies FitReply))
    .catch((err: unknown) => self.postMessage({ error: String((err as Error)?.message ?? err) } satisfies FitReply));
};
