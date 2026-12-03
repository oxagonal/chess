/**
 * Opening names by position (from the Lichess opening names, public domain): each named line is
 * replayed once, so a position gets its name however it's reached.
 */
import type { Position } from 'chessops/chess';
import { playSan, START_KEY, startPos } from './chess';

/** Position key → opening name, e.g. "Sicilian Defense: Four Knights Variation"; `eco` → its ECO code (B45). */
export class OpeningIndex extends Map<string, string> {
  readonly eco = new Map<string, string>();
}

export function buildOpeningIndex(entries: readonly (readonly [string, string, string?])[]): OpeningIndex {
  const index = new OpeningIndex();
  addLines(index, entries, 0, entries.length, new Map());
  return index;
}

type Reached = { pos: Position; key: string } | null;

/**
 * Lines from..to into the index. The lines share most of their moves (37,700 moves, 8,800 positions):
 * each position is worked out once, by the moves leading to it, and reused.
 */
function addLines(index: OpeningIndex, entries: readonly (readonly [string, string, string?])[], from: number, to: number, memo: Map<string, Reached>) {
  for (let n = from; n < to; n++) {
    const [name, sans, eco] = entries[n];
    let at: Reached = { pos: startPos(), key: START_KEY };
    let path = '';
    for (const san of sans.split(' ')) {
      path = path ? `${path} ${san}` : san;
      let next = memo.get(path);
      if (next === undefined) {
        const r = playSan(at.pos, san);
        next = r ? { pos: r.pos, key: r.key } : null;
        memo.set(path, next);
      }
      at = next;
      if (!at) break;
    }
    if (at && !index.has(at.key)) {
      index.set(at.key, name);
      if (eco) index.eco.set(at.key, eco);
    }
  }
}

/** The same, a few hundred lines at a time, so the page keeps responding while it's built. */
async function buildInSlices(entries: readonly (readonly [string, string, string?])[]): Promise<OpeningIndex> {
  const index = new OpeningIndex();
  const memo = new Map<string, Reached>();
  for (let i = 0; i < entries.length; i += 300) {
    addLines(index, entries, i, Math.min(entries.length, i + 300), memo);
    await new Promise((r) => setTimeout(r, 0));
  }
  return index;
}

let cached: Promise<OpeningIndex> | undefined;

/** The index, loaded (as its own chunk) the first time it's needed. */
export function loadOpeningIndex(): Promise<OpeningIndex> {
  cached ??= import('../data/openings.json').then((m) => buildInSlices((m.default ?? m) as unknown as [string, string, string][]));
  return cached;
}

/**
 * "Sicilian Defense: Four Knights Variation, Exchange Variation" → its family and first variation.
 */
export function nameParts(name: string): { family: string; variation?: string } {
  const [family, rest] = name.split(/:\s*/, 2);
  const variation = rest?.split(/,\s*/)[0];
  return { family: family.trim(), variation: variation?.trim() || undefined };
}
