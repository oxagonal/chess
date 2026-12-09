/**
 * Organizing chapters: by first move (1.e4, 1.d4 … or, for Black, what you meet), then by opening
 * family (Sicilian, Semi-Slav, Catalan …) in ECO order — read off each chapter's lines.
 * For Black the first move is the opening's own (a Slav is "vs 1.d4" even when your lines get there
 * by 1.c4 c6 2.d4 d5 or 1.Nf3), so an opening's chapters sit together; for White it's the move you play.
 * Pure: no DOM, no database.
 */
import type { Color } from './chess';
import type { RepGraph } from './graph';
import type { Chapter } from './types';
import { linePaths } from './map';
import { familyByName, nameParts, type OpeningIndex } from './openingNames';
import { catchAllOf } from './chapters';

export const SEVERAL_OPENINGS = 'Several openings';
export const SEVERAL_FIRST = 'Several first moves';
const MAJORITY = 0.6;

export interface ChapterInfo {
  /** "1.e4" (White) / "vs 1.e4" (Black), or SEVERAL_FIRST / "Empty". */
  firstMove: string;
  family: string;
  /** For ordering: the family's ECO code in this chapter ("B45"), "~" when unknown. */
  eco: string;
  /** The name without its family prefix, for showing inside the family's group. */
  short: string;
}

function majority<T>(items: T[]): { value: T; share: number } | undefined {
  const counts = new Map<T, number>();
  for (const x of items) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: T | undefined;
  let n = 0;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  return best === undefined ? undefined : { value: best, share: n / items.length };
}

export function chapterInfo(chapter: Chapter, graph: RepGraph, names: OpeningIndex | undefined): ChapterInfo {
  const lines = linePaths(graph);
  // Inside its family's group: "Sicilian Defense: Four Knights Variation" → "Four Knights Variation",
  // "Sicilian Defense — other lines" → "Other lines".
  const short = (family: string) => {
    for (const sep of [': ', ', ', ' — ']) {
      if (chapter.name.startsWith(family + sep) && chapter.name.length > family.length + sep.length) {
        const rest = chapter.name.slice(family.length + sep.length);
        return rest[0].toUpperCase() + rest.slice(1);
      }
    }
    return chapter.name;
  };
  if (!lines.length) return { firstMove: 'Empty', family: 'Empty', eco: '~', short: chapter.name };
  const black = chapter.color === 'black';
  const label = (firsts: string[]) => {
    const first = majority(firsts)!;
    return first.share >= MAJORITY ? `${black ? 'vs ' : ''}1.${first.value}` : SEVERAL_FIRST;
  };
  if (!names) return { firstMove: label(lines.map((l) => l[0].san)), family: SEVERAL_OPENINGS, eco: '~', short: chapter.name };
  // Black: each line counts for its opening's own first move (the move you meet, for a line that
  // isn't named in the book).
  const home = (family: string | undefined, l: (typeof lines)[number]) => (black && family ? names.homeMove(family) : undefined) ?? l[0].san;
  const named = lines.map((l) => {
    for (let i = l.length - 1; i >= 0; i--) {
      const n = names.get(l[i].toKey);
      if (n) {
        const family = nameParts(n).family;
        return { family, eco: names.eco.get(l[i].toKey) ?? '~', first: home(family, l) };
      }
    }
    return { family: 'Other', eco: '~', first: l[0].san };
  });
  const firstMove = label(named.map((n) => n.first));
  // A catch-all ("Italian Game: Other lines") goes with the opening it's named for, however mixed its
  // lines are — that's what it's for (3...Be7, say, is the Hungarian Defense, not the Italian).
  const own = catchAllOf(chapter.name);
  if (own) {
    const family = nameParts(own).family;
    const eco = named.filter((n) => n.family === family).reduce((a, n) => (n.eco < a ? n.eco : a), '~');
    return { firstMove: label(lines.map((l) => home(family, l))), family, eco, short: short(family) };
  }
  // A chapter named for an opening it has goes with it, whatever else its lines get into (a Jobava
  // London that meets 1...e6 or 1...g6 is still the Rapport-Jobava System).
  const families = new Map<string, number>();
  const ecoOf = new Map<string, string>();
  for (const k of graph.reachableKeys()) {
    const n = names.get(k);
    if (!n) continue;
    const f = nameParts(n).family;
    families.set(f, (families.get(f) ?? 0) + 1);
    const e = names.eco.get(k);
    if (e && e < (ecoOf.get(f) ?? '~')) ecoOf.set(f, e);
  }
  const byName = familyByName(chapter.name, families);
  if (byName) return { firstMove: label(lines.map((l) => home(byName, l))), family: byName, eco: ecoOf.get(byName) ?? '~', short: short(byName) };
  const fam = majority(named.map((n) => n.family))!;
  if (fam.share < MAJORITY) return { firstMove, family: SEVERAL_OPENINGS, eco: '~', short: chapter.name };
  const eco = named.filter((n) => n.family === fam.value).reduce((a, n) => (n.eco < a ? n.eco : a), '~');
  return { firstMove, family: fam.value, eco, short: short(fam.value) };
}

export interface FamilyGroup {
  family: string;
  eco: string;
  chapters: { chapter: Chapter; info: ChapterInfo }[];
}

export interface FirstMoveGroup {
  firstMove: string;
  families: FamilyGroup[];
}

const FIRST_ORDER = ['e4', 'd4', 'c4', 'Nf3'];
function firstRank(label: string): number {
  if (label === SEVERAL_FIRST) return 90;
  if (label === 'Empty') return 99;
  const san = label.replace(/^(vs )?1\./, '');
  const i = FIRST_ORDER.indexOf(san);
  return i < 0 ? 50 : i;
}

/** One color's chapters as first-move groups of family groups, each in a sensible order. */
export function organize(chapters: readonly Chapter[], graphs: ReadonlyMap<string, RepGraph>, names: OpeningIndex | undefined, color: Color): FirstMoveGroup[] {
  const by = new Map<string, Map<string, FamilyGroup>>();
  for (const chapter of chapters) {
    if (chapter.color !== color) continue;
    const g = graphs.get(chapter.id);
    const info = g ? chapterInfo(chapter, g, names) : { firstMove: 'Empty', family: 'Empty', eco: '~', short: chapter.name };
    const fams = by.get(info.firstMove) ?? new Map<string, FamilyGroup>();
    by.set(info.firstMove, fams);
    const fam = fams.get(info.family) ?? { family: info.family, eco: info.eco, chapters: [] };
    fams.set(info.family, fam);
    if (info.eco < fam.eco) fam.eco = info.eco;
    fam.chapters.push({ chapter, info });
  }
  return [...by]
    .map(([firstMove, fams]) => ({
      firstMove,
      families: [...fams.values()]
        .map((f) => ({
          ...f,
          // ECO order, with an opening's catch-all ("…: Other lines") last.
          chapters: f.chapters.sort(
            (a, b) =>
              Number(catchAllOf(a.chapter.name) !== undefined) - Number(catchAllOf(b.chapter.name) !== undefined) ||
              (a.info.eco < b.info.eco ? -1 : a.info.eco > b.info.eco ? 1 : a.chapter.name.localeCompare(b.chapter.name)),
          ),
        }))
        .sort((a, b) => (a.eco < b.eco ? -1 : a.eco > b.eco ? 1 : a.family.localeCompare(b.family))),
    }))
    .sort((a, b) => firstRank(a.firstMove) - firstRank(b.firstMove) || a.firstMove.localeCompare(b.firstMove));
}
