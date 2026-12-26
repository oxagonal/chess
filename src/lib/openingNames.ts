/**
 * Opening names by position (from the Lichess opening names, public domain): each named line is
 * replayed once, so a position gets its name however it's reached.
 */
import type { Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { keyOf, START_KEY, startPos } from './chess';

/** Position key → opening name, e.g. "Sicilian Defense: Four Knights Variation"; `eco` → its ECO code (B45). */
export class OpeningIndex extends Map<string, string> {
  readonly eco = new Map<string, string>();
  /** Every position the book's lines go through, named or not. */
  readonly through = new Set<string>();
  /** Family → first move → how many of the book's lines of that family start with it. */
  readonly firstMoves = new Map<string, Map<string, number>>();
  /**
   * The first move most of a family's book lines start with: "Slav Defense" → d4, "Réti Opening" →
   * Nf3. Where the opening belongs, however a game reached it (1.c4 c6 2.d4 d5 is still a Slav).
   */
  homeMove(family: string): string | undefined {
    let best: string | undefined;
    let n = 0;
    for (const [san, c] of this.firstMoves.get(family) ?? []) if (c > n) [best, n] = [san, c];
    return best;
  }
}

export function buildOpeningIndex(entries: readonly (readonly [string, string, string?])[]): OpeningIndex {
  const index = new OpeningIndex();
  addLines(index, entries, 0, entries.length, new Map());
  return index;
}

type Reached = { pos: Position; key: string } | null;

/**
 * A book move, for the position it reaches (as playSan plays it, without writing the move out as SAN and UCI,
 * which the index doesn't need: a third of the time it took on every Home).
 */
function reach(pos: Position, san: string): Reached {
  const move = parseSan(pos, san.replace(/[!?]+$/g, '').replace(/^\d+\.+/, '').trim());
  if (!move) return null;
  const next = pos.clone();
  next.play(move);
  return { pos: next, key: keyOf(next) };
}

/**
 * Lines from..to into the index. The lines share most of their moves (37,700 moves, 8,800 positions):
 * each position is worked out once, by the moves leading to it, and reused.
 */
function addLines(index: OpeningIndex, entries: readonly (readonly [string, string, string?])[], from: number, to: number, memo: Map<string, Reached>) {
  for (let n = from; n < to; n++) {
    const [name, sans, eco] = entries[n];
    const family = nameParts(name).family;
    const firsts = index.firstMoves.get(family) ?? new Map<string, number>();
    index.firstMoves.set(family, firsts);
    const first = sans.split(' ')[0];
    firsts.set(first, (firsts.get(first) ?? 0) + 1);
    let at: Reached = { pos: startPos(), key: START_KEY };
    let path = '';
    for (const san of sans.split(' ')) {
      path = path ? `${path} ${san}` : san;
      let next = memo.get(path);
      if (next === undefined) {
        next = reach(at.pos, san);
        memo.set(path, next);
      }
      at = next;
      if (!at) break;
      index.through.add(at.key);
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

/** Words that don't say which opening a name is ("Defense", "Opening", "Variation" …). */
const GENERIC = new Set(['defense', 'defence', 'opening', 'game', 'gambit', 'attack', 'system', 'variation', 'line', 'lines', 'other', 'main', 'accepted', 'declined', 'with', 'the', 'and', 'for', 'white', 'black', 'deferred', 'reversed']);
const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 4 && !GENERIC.has(w));

/**
 * The opening family a chapter's own name points to, among those its positions are named for:
 * "Jobava London" → "Rapport-Jobava System", "My Sicilian" → "Sicilian Defense". The family most of
 * whose telling words are in the name (a Slav Defense chapter isn't a Semi-Slav), then the one with
 * more of them, then the one more of the chapter's positions are named for.
 */
export function familyByName(chapterName: string, families: ReadonlyMap<string, number>): string | undefined {
  // Named for it outright ("Semi-Slav Defense Accepted", "Catalan Opening: Closed"): the longest such.
  const exact = [...families.keys()].filter((f) => chapterName === f || [': ', ', ', ' — '].some((sep) => chapterName.startsWith(f + sep)));
  if (exact.length) return exact.sort((a, b) => b.length - a.length)[0];
  const mine = new Set(wordsOf(chapterName));
  let best: string | undefined;
  let rank = [0, 0, 0];
  for (const [family, n] of families) {
    const w = wordsOf(family);
    const hit = w.filter((x) => mine.has(x)).length;
    if (!hit) continue;
    const r = [hit / w.length, hit, n];
    if (r[0] > rank[0] || (r[0] === rank[0] && (r[1] > rank[1] || (r[1] === rank[1] && r[2] > rank[2])))) [best, rank] = [family, r];
  }
  return best;
}

export interface OpeningAlong {
  /** The book's name of the furthest named position on the way (`ply`: how many moves in). */
  book?: { name: string; eco?: string; ply: number };
  /** Your own name of the furthest position you named on the way. */
  mine?: { name: string; ply: number };
}

/**
 * The opening a line is in, like Lichess shows it: the furthest position along it that has a name in
 * the book, and the furthest you named yourself. `keys` are the line's positions, the start first.
 */
export function openingAlong(keys: readonly string[], index?: OpeningIndex, nicknames?: ReadonlyMap<string, string>): OpeningAlong {
  const out: OpeningAlong = {};
  for (let i = keys.length - 1; i >= 0 && (!out.book || !out.mine); i--) {
    const k = keys[i];
    const name = !out.book ? index?.get(k) : undefined;
    if (name) out.book = { name, ply: i, ...(index!.eco.get(k) ? { eco: index!.eco.get(k) } : {}) };
    const nick = !out.mine ? nicknames?.get(k) : undefined;
    if (nick) out.mine = { name: nick, ply: i };
  }
  return out;
}

/** The same in one line: your name, then the book's ("Naroditsky Variation (Sicilian Defense: …)"). */
export function openingLabel(o: OpeningAlong): string | undefined {
  if (o.mine && o.book) return `${o.mine.name} (${o.book.name})`;
  return o.mine?.name ?? o.book?.name;
}
