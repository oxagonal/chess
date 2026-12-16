/**
 * Reading the Naroditsky Speedrun Opening Index (lib/speedrunIndex) from its site: once a week at most
 * (kept on this device in between; about 50 KB), or again when it couldn't be read.
 */
import { parseSpeedrunIndex, SPEEDRUN_INDEX_CSV, type IndexGame } from '../lib/speedrunIndex';

const KEY = 'chess-prep:speedrunIndex';
const WEEK = 7 * 86_400_000;
let loading: Promise<IndexGame[]> | undefined;

export function speedrunIndexGames(): Promise<IndexGame[]> {
  if (!loading) {
    loading = (async () => {
      let kept: { at: number; csv: string } | undefined;
      try {
        kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? undefined;
      } catch {
        kept = undefined;
      }
      if (kept && Date.now() - kept.at < WEEK) return parseSpeedrunIndex(kept.csv);
      try {
        const res = await fetch(SPEEDRUN_INDEX_CSV);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const csv = await res.text();
        try {
          localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), csv }));
        } catch {
          /* read again next time */
        }
        return parseSpeedrunIndex(csv);
      } catch (e) {
        // Offline: last week's copy is better than none.
        if (kept) return parseSpeedrunIndex(kept.csv);
        loading = undefined;
        throw e;
      }
    })();
  }
  return loading;
}
