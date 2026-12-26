/**
 * Chapters and the knowledge they share. A chapter is one color's move tree from the starting
 * position ("Italian", "Caro-Kann, Exchange"); a repertoire is a named set of chapters of one color.
 * Training state lives on cards, one per position and move of yours (`cardIdOf`), so the same move in
 * two chapters is one card, and progress carries across chapters and repertoires.
 *
 * Anything that trains or measures (the trainer, insights, coverage, game prep) works on a union graph
 * of the chapters in play: the same positions and moves, deduplicated, each move's id being its card id.
 * The builder edits one chapter's own graph. Pure: no DOM, no database.
 */
import { playSan, START_KEY, startPos, turnOfKey, type Color } from './chess';
import { RepGraph } from './graph';
import type { RepMove } from './types';
import { familyByName, nameParts, type OpeningIndex } from './openingNames';

/**
 * The moves that are trained: without the ones marked not to train, and without whatever can only be
 * reached through them (a blunder's refutation, say). Everything else is untouched.
 */
export function trainable<M extends RepMove>(color: Color, moves: readonly M[]): M[] {
  if (!moves.some((m) => m.noTrain)) return [...moves];
  const kept = moves.filter((m) => !m.noTrain);
  const reach = new RepGraph(color, kept).reachableKeys();
  return kept.filter((m) => reach.has(m.fromKey));
}

/** Alphabetical by name, for lists of chapters and repertoires to pick from ("#2" before "#10"). */
export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** A move's card: `${fromKey}|${san}` (your color is the side to move in fromKey). */
export function cardIdOf(m: { fromKey: string; san: string }): string {
  return `${m.fromKey}|${m.san}`;
}

/** A move of a union graph: `id` is its card id; `sources` are the chapter moves it stands for. */
export interface UnionMove extends RepMove {
  sources: string[];
}

/**
 * The chapters' moves as one graph (all of one color). Positions and moves are merged; a move's note
 * is its chapters' notes (each once), its symbols the first chapter's that has any.
 */
export function unionGraph(color: Color, moves: readonly RepMove[], scopeId: string = color): RepGraph {
  const by = new Map<string, UnionMove>();
  for (const m of moves) {
    const id = cardIdOf(m);
    const u = by.get(id);
    if (!u) {
      by.set(id, { ...m, id, repId: scopeId, sources: [m.id] });
      continue;
    }
    u.sources.push(m.id);
    if (m.comment && !u.comment?.split('\n').includes(m.comment)) u.comment = u.comment ? `${u.comment}\n${m.comment}` : m.comment;
    if (!u.glyphs?.length && m.glyphs?.length) u.glyphs = m.glyphs;
    if (!u.plan?.trim() && m.plan?.trim()) u.plan = m.plan;
    if (u.share === undefined && m.share !== undefined) u.share = m.share;
    if (m.planStill) u.planStill = true;
    if (m.onPurpose) u.onPurpose = true;
    u.createdAt = Math.min(u.createdAt, m.createdAt);
  }
  return new RepGraph(color, [...by.values()]);
}

/** The cards of a graph's moves (your moves in it) — for a chapter's graph or a union graph. */
export function cardsOf<C extends { id: string }>(graph: RepGraph, cards: readonly C[]): C[] {
  const ids = new Set<string>();
  for (const m of graph.byId.values()) if (m.mine) ids.add(cardIdOf(m));
  return cards.filter((c) => ids.has(c.id));
}

/** The chapter a chapter move belongs to (move ids are `${chapterId}|${fromKey}|${san}`). */
export function chapterOfMoveId(moveId: string): string {
  return moveId.slice(0, moveId.indexOf('|'));
}

/**
 * A chapter's own part of the tree: its opening's position (chapterPosition — 1.e4 c5 2.Nf3 d6 3.d4
 * cxd4 4.Nxd4 Nf6 5.Nc3 a6 for a Najdorf) and every position after it in the chapter, as opposed to
 * the moves it shares with other chapters on the way there. Undefined for a chapter whose opening is
 * the start position (it has no part of its own).
 */
export function chapterTerritory(graph: RepGraph, names: OpeningIndex | undefined, chapterName?: string): { key: string; moves: RepMove[]; keys: Set<string> } | undefined {
  const { key, moves } = chapterPosition(graph, names, chapterName);
  if (key === graph.root || !graph.has(key)) return undefined;
  return { key, moves, keys: keysFrom(graph, key) };
}

/** A position and every position a graph goes on to from it. */
export function keysFrom(graph: RepGraph, key: string): Set<string> {
  const keys = new Set<string>([key]);
  const stack = [key];
  while (stack.length) {
    for (const m of graph.childrenOf(stack.pop()!)) {
      if (keys.has(m.toKey)) continue;
      keys.add(m.toKey);
      stack.push(m.toKey);
    }
  }
  return keys;
}

/**
 * A chapter as transpositions see it: its graph, its opening (the position and the moves to it, see
 * chapterPosition) and its own part of the tree from there (chapterTerritory).
 */
export interface ChapterPart {
  id: string;
  name: string;
  graph: RepGraph;
  key: string;
  moves: readonly unknown[];
  keys: ReadonlySet<string>;
}

/** Each chapter's own part (those whose opening is the start position have none). */
export function chapterParts(chapters: readonly { id: string; name: string; graph: RepGraph }[], names: OpeningIndex | undefined): ChapterPart[] {
  return chapters.flatMap((c) => {
    const t = c.graph.size ? chapterTerritory(c.graph, names, c.name) : undefined;
    return t ? [{ id: c.id, name: c.name, graph: c.graph, ...t }] : [];
  });
}

/** How specific a chapter's opening is: the moves to it (none for a catch-all, which takes what's left). */
const depthOf = (c: { name: string; moves: readonly unknown[] }) => (catchAllOf(c.name) !== undefined ? 0 : c.moves.length);

/**
 * Whether the lines from a position are this chapter's: it's in the chapter's own part, and the chapter
 * goes on from it — or no other chapter does. (A chapter that only has the move into a position, while
 * another has the lines from there, has a transposition into that chapter, not lines of its own.)
 */
export function holds(c: ChapterPart, key: string, all: readonly { id: string; graph: RepGraph }[]): boolean {
  if (!c.keys.has(key)) return false;
  return c.graph.childrenOf(key).length > 0 || !all.some((o) => o.id !== c.id && o.graph.childrenOf(key).length > 0);
}

/**
 * Whether chapter `a` is more specific than `b` at a position `b` has (misfiledLines' rule): a's opening
 * is deeper, and b's way to the position isn't still in b's own opening by name (unless the name is a's
 * opening too). A Slav Indian beats a Zukertort Opening on a Slav position that the Zukertort gets to by
 * 1.Nf3; a King's Indian doesn't take a Slav Indian's position that's still named a Slav Indian.
 */
export function outranks(
  a: { name: string; key: string; moves: readonly unknown[] },
  b: { name: string; key: string; moves: readonly unknown[]; graph: RepGraph },
  key: string,
  names: OpeningIndex | undefined,
): boolean {
  if (catchAllOf(a.name) !== undefined || a.moves.length <= depthOf(b)) return false;
  const theirs = scopeAt(names, b.key, b.name);
  if (!theirs) return true;
  const path = b.graph.pathTo(key) ?? [];
  let n: string | undefined;
  for (let i = path.length - 1; i >= 0 && !n; i--) n = names?.get(path[i].toKey);
  if (!n || !inScope(theirs, n)) return true;
  const mine = scopeAt(names, a.key, a.name);
  return !!mine && inScope(mine, n);
}

/**
 * The chapters whose lines from a position are (see holds), less those another one of them is more
 * specific than there (outranks). Usually one; none when it's in no chapter's own part.
 */
export function ownersOf(key: string, parts: readonly ChapterPart[], names: OpeningIndex | undefined): ChapterPart[] {
  const holders = parts.filter((p) => holds(p, key, parts));
  return holders.filter((p) => !holders.some((q) => q !== p && outranks(q, p, key, names)));
}

/** How this chapter weighs another chapter's claim to a position (see entersOtherChapter). */
export interface ClaimRules<T> {
  /** This chapter goes on from the position already. */
  goesOn(key: string): boolean;
  /** The other chapter goes on from the position. */
  goesOnThere(other: T, key: string): boolean;
  /** The other chapter's lines from the position are there (holds). */
  holds(other: T, key: string): boolean;
  /** This chapter is more specific than the other there (outranks). */
  outranks(other: T, key: string): boolean;
}

/**
 * Where saving a line (`path`, from the start) into a chapter would go into another chapter's own part
 * of the tree (see chapterTerritory): the first move the chapter doesn't have yet (`has`) that leads
 * from outside that part into it — a transposition, or a line carried on in the wrong chapter — or that
 * goes on from a position whose lines are in the other chapter and not in this one (after this chapter's
 * move into it, say).
 * A line that goes on to this chapter's own opening (`ownKey`) belongs here: what it passes through on
 * the way (1.d4, which a "Queen's Pawn Game: Other lines" chapter starts at) is shared, not that
 * chapter's — the more specific opening wins. With `rules`, a chapter only claims a position whose
 * lines are its own (a chapter with just the move into it doesn't), and not where this chapter is more
 * specific (a Zukertort Opening doesn't take a Slav Indian's positions).
 */
export function entersOtherChapter<T extends { keys: ReadonlySet<string>; key?: string; moves?: readonly unknown[] }>(
  path: readonly { fromKey: string; key: string; san: string }[],
  has: (fromKey: string, san: string) => boolean,
  others: readonly T[],
  ownKey?: string,
  rules?: ClaimRules<T>,
): { index: number; other: T } | undefined {
  const reachesOwn = ownKey === undefined ? -1 : path.findIndex((m) => m.key === ownKey);
  for (let i = 0; i < path.length; i++) {
    const m = path[i];
    if (has(m.fromKey, m.san)) continue;
    const here = !rules || rules.goesOn(m.fromKey);
    const claims = others.flatMap((o) => {
      if (reachesOwn >= i && o.key !== ownKey) return [];
      // Going on from a position whose lines are there; or into one, from outside its part (or from
      // a position this chapter doesn't go on from).
      const at =
        rules && !here && o.keys.has(m.fromKey) && rules.goesOnThere(o, m.fromKey)
          ? m.fromKey
          : o.keys.has(m.key) && (!o.keys.has(m.fromKey) || !here) && (!rules || rules.holds(o, m.key))
            ? m.key
            : undefined;
      return at !== undefined && !rules?.outranks(o, at) ? [o] : [];
    });
    // The most specific of them.
    const other = claims.reduce<T | undefined>((best, o) => (!best || (o.moves?.length ?? 0) > (best.moves?.length ?? 0) ? o : best), undefined);
    if (other) return { index: i, other };
  }
  return undefined;
}

/**
 * Which chapter a line belongs in: the chapter of the deepest move of `sans` that a union graph has
 * (e.g. where a coverage gap or a game's deviation should be answered). Undefined if none.
 */
export function chapterForLine(graph: RepGraph, sans: readonly string[]): string | undefined {
  let key = graph.root;
  let last: RepMove | undefined;
  for (const san of sans) {
    const m = graph.edge(key, san);
    if (!m) break;
    last = m;
    key = m.toKey;
  }
  if (!last) last = graph.childrenOf(graph.root)[0];
  return last ? chapterOfMoveId(sourcesOf(last)[0]) : undefined;
}

/** The chapter moves behind a move of a union graph (or the move itself, for a chapter's own graph). */
export function sourcesOf(m: RepMove): string[] {
  return (m as Partial<UnionMove>).sources ?? [m.id];
}

/**
 * Where a chapter branches: the moves from the start while there's only one way on (its trunk), and
 * the position at the end of them. A chapter that starts with several first moves branches at once.
 */
export function chapterTrunk(graph: RepGraph): { trunk: RepMove[]; key: string } {
  const trunk: RepMove[] = [];
  let key = graph.root;
  const seen = new Set([key]);
  for (let kids = graph.childrenOf(key); kids.length === 1 && !seen.has(kids[0].toKey); kids = graph.childrenOf(key)) {
    trunk.push(kids[0]);
    key = kids[0].toKey;
    seen.add(key);
  }
  return { trunk, key };
}

/**
 * Which existing chapter an incoming one (e.g. a study chapter) belongs in, by position: it does
 * when the incoming one passes through the chapter's branch position — and, for a chapter that
 * branches right at the start (a catch-all), when they also share real positions (a 1.c4 study
 * doesn't belong in a 1.e4 / 1.d4 catch-all). The chapter branching deepest (the most specific)
 * wins, then the one sharing the most positions. Undefined when none matches.
 */
export function matchChapter(incoming: RepGraph, candidates: readonly { id: string; graph: RepGraph }[]): { id: string; share: number } | undefined {
  const mine = incoming.reachableKeys();
  mine.delete(incoming.root);
  let best: { id: string; share: number; depth: number } | undefined;
  for (const c of candidates) {
    if (!c.graph.size) continue;
    const { trunk, key } = chapterTrunk(c.graph);
    if (!incoming.has(key)) continue;
    const theirs = c.graph.reachableKeys();
    let shared = 0;
    for (const k of mine) if (theirs.has(k)) shared++;
    if (!trunk.length && shared < 2) continue;
    const share = mine.size ? shared / mine.size : 0;
    if (!best || trunk.length > best.depth || (trunk.length === best.depth && share > best.share)) best = { id: c.id, share, depth: trunk.length };
  }
  return best && { id: best.id, share: best.share };
}

/**
 * The opening a catch-all chapter is for, from its name: "Italian Game: Other lines" → "Italian Game",
 * "Sicilian Defense: Najdorf Variation, Other lines" → "Sicilian Defense: Najdorf Variation" (older
 * names with a dash too: "Sicilian Defense — other lines"), plain
 * "Other lines" → "" (the whole color). Undefined for any other chapter. A catch-all takes the new
 * lines of its opening that no other chapter has (see routeLine).
 */
export function catchAllOf(name: string): string | undefined {
  const m = /^(.*?)[\s:,—–-]*\bother lines$/i.exec(name.trim());
  return m ? m[1].trim() : undefined;
}

/** A catch-all chapter's name for an opening ("Italian Game" → "Italian Game: Other lines"). */
export function catchAllName(opening: string): string {
  if (!opening) return 'Other lines';
  return `${opening}${nameParts(opening).variation ? ', ' : ': '}Other lines`;
}

/**
 * The position that defines a chapter's opening — "1.e4 d6" for a Pirc chapter, "1.e4 c5 2.c3" for an
 * Alapin — even if the chapter only goes on one way for a while after it (a Black chapter's single
 * prepared reply isn't part of the opening's name). Along the chapter's trunk: the earliest position
 * with the same opening and variation as the deepest named one. Without names, the whole trunk.
 */
export function chapterPosition(graph: RepGraph, names: OpeningIndex | undefined, chapterName?: string): { moves: RepMove[]; key: string } {
  const { trunk, key } = chapterTrunk(graph);
  if (!names) return { moves: trunk, key };
  const group = (n: string) => {
    const p = nameParts(n);
    return p.variation ? `${p.family}: ${p.variation}` : p.family;
  };
  const named = [...graph.reachableKeys()].flatMap((k) => (names.has(k) ? [{ k, n: names.get(k)! }] : []));
  // A catch-all ("Italian Game: Other lines") is anchored at its opening, whatever its lines are.
  if (chapterName && catchAllOf(chapterName)) chapterName = catchAllOf(chapterName);
  // The chapter's opening: its own name when that's an opening it has (chapters made by splitting
  // are named that way); else the variation most of its lines end up in, if most do; else the opening
  // its name points to, or the one most of them end in.
  let match: (n: string) => boolean = () => false;
  const families = new Map<string, number>();
  for (const x of named) families.set(nameParts(x.n).family, (families.get(nameParts(x.n).family) ?? 0) + 1);
  const byName = chapterName ? familyByName(chapterName, families) : undefined;
  if (chapterName && named.some((x) => group(x.n) === chapterName)) match = (n) => group(n) === chapterName;
  else if (chapterName && named.some((x) => nameParts(x.n).family === chapterName)) match = (n) => nameParts(n).family === chapterName;
  else {
    const ends: string[] = [];
    for (const leaf of graph.leaves()) {
      const path = graph.pathTo(leaf) ?? [];
      for (let i = path.length - 1; i >= 0; i--) {
        const n = names.get(path[i].toKey);
        if (n) {
          ends.push(n);
          break;
        }
      }
    }
    if (!ends.length) return { moves: trunk, key };
    const top = (xs: string[]) => {
      const c = new Map<string, number>();
      for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
      let best = xs[0];
      for (const [x, v] of c) if (v > (c.get(best) ?? 0)) best = x;
      return { value: best, share: (c.get(best) ?? 0) / xs.length };
    };
    const variation = top(ends.map(group));
    if (variation.share >= 0.6) match = (n) => group(n) === variation.value;
    else {
      // The opening the chapter's name points to ("Jobava London": the Rapport-Jobava System, whatever
      // else it meets), else the one most of its lines end in.
      const family = byName ?? top(ends.map((n) => nameParts(n).family)).value;
      match = (n) => nameParts(n).family === family;
    }
  }
  // …and the earliest position in the chapter with that name (a Dutch chapter that also plays
  // 1...e6 first is still 1.d4 f5; a King's Indian, Fianchetto is the fianchetto position).
  let best: RepMove[] | undefined;
  for (const { k, n } of named) {
    if (!match(n)) continue;
    const path = graph.pathTo(k);
    if (path && (!best || path.length < best.length)) best = path;
  }
  if (!best?.length) return { moves: trunk, key };
  return { moves: best, key: best[best.length - 1].toKey };
}

/**
 * What a chapter is for, by the name of its opening: a whole opening ("Slav Defense":
 * any Slav position, however it's reached) or, for a chapter named for a variation, that variation
 * ("Semi-Slav Defense: Botvinnik Variation"). Names like "Queen's Pawn Game" cover too much to go by,
 * so they count only with their variation. Undefined for a catch-all (it takes what no other chapter
 * claims) or an opening without a name.
 */
export interface ChapterScope {
  name: string;
  variation: boolean;
}
const UMBRELLA = new Set(["Queen's Pawn Game", "King's Pawn Game", 'Indian Defense', 'Zukertort Opening']);
const groupOf = (n: string) => {
  const p = nameParts(n);
  return p.variation ? `${p.family}: ${p.variation}` : p.family;
};

/** The scope of a chapter whose opening (chapterPosition) is at `key`. */
export function scopeAt(names: OpeningIndex | undefined, key: string, chapterName?: string): ChapterScope | undefined {
  if (!names || (chapterName !== undefined && catchAllOf(chapterName) !== undefined)) return undefined;
  const n = names.get(key);
  if (!n) return undefined;
  const { family, variation } = nameParts(n);
  if (variation && (chapterName === groupOf(n) || UMBRELLA.has(family))) return { name: groupOf(n), variation: true };
  return UMBRELLA.has(family) ? undefined : { name: family, variation: false };
}

/** A position's opening name is within a chapter's scope. */
export const inScope = (scope: ChapterScope, name: string) => (scope.variation ? groupOf(name) === scope.name : nameParts(name).family === scope.name);

/** Another chapter of the same color, by its own part of the tree (chapterTerritory). */
export interface OtherChapter {
  id: string;
  name: string;
  /** Its opening position, and the moves to it. */
  key: string;
  moves: readonly unknown[];
  /** Its positions from its opening on. */
  keys: ReadonlySet<string>;
}

/**
 * A chapter's lines that belong in another chapter: where each set of them starts (`key`, a position
 * in this chapter it carries on from) and which chapter (`id`). Only in this chapter's own part of
 * the tree (what it passes on the way to its own opening is shared). Lines belong in another chapter
 * when they go through
 * - its opening (Semi-Slav lines in "Queen's Pawn Game: Other lines"),
 * - or, by another move order, a position it has after its opening, when its opening is the more
 *   specific (1.Nf3 d5 2.d4 Nf6 3.c4 c6 in a Zukertort chapter is the Slav's 3.Nf3 Nf6),
 * - or a position named for its opening (ChapterScope), if it doesn't have that position itself.
 * The first position on the way counts; what comes after it goes along.
 */
export function misfiledLines(
  graph: RepGraph,
  names: OpeningIndex | undefined,
  chapterName: string | undefined,
  others: readonly OtherChapter[],
): { id: string; key: string }[] {
  const own = chapterTerritory(graph, names, chapterName);
  if (!own || !others.length) return [];
  const ownDepth = catchAllOf(chapterName ?? '') !== undefined ? 0 : own.moves.length;
  const ownScope = scopeAt(names, own.key, chapterName);
  const scopes = others.map((o) => scopeAt(names, o.key, o.name));
  const depths = graph.depths();
  // Chapters more specific than this one (a deeper opening; never a catch-all) can claim its positions.
  const claimants = others.flatMap((o, i) => (catchAllOf(o.name) === undefined && o.moves.length > ownDepth ? [{ o, scope: scopes[i] }] : []));
  const hit = new Map<string, string>();
  for (const k of own.keys) {
    if (k === own.key || !graph.childrenOf(k).length) continue;
    // Its opening; else a position it has (the most specific chapter's); else a position named for it
    // (a variation's chapter before the whole opening's).
    const opening = others.find((o) => o.key === k);
    let best: OtherChapter | undefined = opening;
    if (!best) {
      // The opening this chapter's way here is in (the nearest name on it): a position still in this
      // chapter's own opening stays, unless it's in the other's too (an Alapin line that gets to a
      // Smith-Morra position is still an Alapin; a Panov in a Caro-Kann chapter isn't).
      const path = graph.pathTo(k) ?? [];
      let n: string | undefined;
      for (let i = path.length - 1; i >= 0 && !n; i--) n = names?.get(path[i].toKey);
      const ours = !!n && !!ownScope && inScope(ownScope, n);
      for (const { o, scope } of claimants)
        if (o.keys.has(k) && !(ours && !(scope && inScope(scope, n!))) && (!best || o.moves.length > best.moves.length)) best = o;
    }
    const n = !best ? names?.get(k) : undefined;
    if (n && !(ownScope && inScope(ownScope, n))) {
      const fits = claimants.filter((c) => c.scope && inScope(c.scope, n));
      best = (fits.find((c) => c.scope!.variation) ?? fits[0])?.o;
    }
    if (best) hit.set(k, best.id);
  }
  // The first on the way: what's after one goes along with it.
  const out: { id: string; key: string }[] = [];
  const covered = new Set<string>();
  for (const k of [...hit.keys()].sort((a, b) => (depths.get(a) ?? 0) - (depths.get(b) ?? 0))) {
    if (covered.has(k)) continue;
    out.push({ id: hit.get(k)!, key: k });
    for (const after of keysFrom(graph, k)) covered.add(after);
  }
  return out;
}

/**
 * Where saving a line (`path`, from the start) into a chapter goes into another chapter's opening by
 * name (see misfiledLines): the first move the chapter doesn't have yet (`has`) that comes into a
 * position named for it, when the line hasn't been in that opening before. A line that goes on to
 * this chapter's own opening (`ownKey`) belongs here.
 */
export function entersOtherOpening(
  path: readonly { fromKey: string; key: string; san: string }[],
  has: (fromKey: string, san: string) => boolean,
  names: OpeningIndex | undefined,
  own: ChapterScope | undefined,
  others: readonly { id: string; scope: ChapterScope }[],
  ownKey?: string,
): { index: number; id: string } | undefined {
  if (!names || !others.length) return undefined;
  const reachesOwn = ownKey === undefined ? -1 : path.findIndex((m) => m.key === ownKey);
  for (let i = reachesOwn + 1; i < path.length; i++) {
    const m = path[i];
    if (has(m.fromKey, m.san)) continue;
    const n = names.get(m.key);
    if (!n || (own && inScope(own, n))) continue;
    const fits = others.filter((o) => inScope(o.scope, n));
    const best = fits.find((o) => o.scope.variation) ?? fits[0];
    if (!best) continue;
    let before: string | undefined;
    for (let j = i - 1; j >= 0 && !before; j--) before = names.get(path[j].key);
    if (before && inScope(best.scope, before)) continue;
    return { index: i, id: best.id };
  }
  return undefined;
}

export type LineRoute = { kind: 'one'; id: string } | { kind: 'tie'; ids: string[] } | { kind: 'new'; name: string };

/**
 * Which chapter a line (SANs from the start) belongs in. A chapter claims a line that passes
 * through its own opening position (see chapterPosition) — so 1.Nf3 d5 2.b3 isn't the business of a
 * Semi-Slav chapter just because it reaches the Semi-Slav by 1.Nf3 d5 — and the most specific claim
 * (the deepest opening position) wins. Failing that, a chapter named for the line's own opening;
 * then a chapter that branches at the start (a catch-all); else a new chapter named after the
 * opening. Between chapters that fit equally well, the one that already has more of the line wins,
 * then a catch-all chapter named "…: Other lines" (see catchAllOf); else it's a tie, for you to choose.
 */
export function routeLine(sans: readonly string[], chapters: readonly { id: string; name: string; graph: RepGraph }[], names: OpeningIndex | undefined): LineRoute {
  // The line's positions, the nearest name at each (by position: a transposition has the same
  // name), and its own opening's name.
  const keys = new Set<string>([START_KEY]);
  const lineKeys: string[] = [];
  const nameAt: (string | undefined)[] = [];
  let pos = startPos();
  let lineName: string | undefined;
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    keys.add(r.key);
    lineKeys.push(r.key);
    lineName = names?.get(r.key) ?? lineName;
    nameAt.push(lineName);
  }
  const group = (n: string) => {
    const p = nameParts(n);
    return p.variation ? `${p.family}: ${p.variation}` : p.family;
  };
  const defs = chapters.flatMap((c) => {
    if (!c.graph.size) return [];
    const def = chapterPosition(c.graph, names, c.name);
    return [{ c, def, passes: keys.has(def.key), scope: scopeAt(names, def.key, c.name) }];
  });
  const claims: { id: string; depth: number }[] = [];
  for (const { c, def, passes, scope } of defs) {
    // Through its opening; or, another way, to a position it has after it (unless the line is still
    // in the opening of a chapter it goes through: see misfiledLines) or one named for it (1.Nf3 d5
    // 2.d4 Nf6 3.c4 c6 is a Slav) — not for a catch-all, which takes only what goes through it.
    let claim = passes;
    if (!claim && def.key !== c.graph.root && catchAllOf(c.name) === undefined) {
      const after = keysFrom(c.graph, def.key);
      const at = lineKeys.findIndex((k) => after.has(k));
      const n = at >= 0 ? nameAt[at] : undefined;
      const theirs = !n || (!!scope && inScope(scope, n)) || !defs.some((d) => d.passes && d.scope && inScope(d.scope, n));
      claim = (at >= 0 && theirs) || (!!scope && lineKeys.some((k) => names?.has(k) && inScope(scope, names.get(k)!)));
    }
    if (claim) claims.push({ id: c.id, depth: def.moves.length });
  }
  // How far along the line a chapter already goes.
  const along = (c: { graph: RepGraph }) => {
    let key = c.graph.root;
    let n = 0;
    for (const san of sans) {
      const m = c.graph.edge(key, san);
      if (!m) break;
      key = m.toKey;
      n++;
    }
    return n;
  };
  const byId = new Map(chapters.map((c) => [c.id, c]));
  // Between chapters that fit equally well: the one that already has more of the line, then a
  // catch-all ("…: Other lines"); still more than one is a tie.
  const pick = (list: { id: string }[]): LineRoute | undefined => {
    if (list.length <= 1) return list.length ? { kind: 'one', id: list[0].id } : undefined;
    const far = list.map((x) => ({ id: x.id, n: along(byId.get(x.id)!) }));
    const most = Math.max(...far.map((x) => x.n));
    let tied = far.filter((x) => x.n === most);
    const catchAlls = tied.filter((x) => catchAllOf(byId.get(x.id)!.name) !== undefined);
    if (tied.length > 1 && catchAlls.length === 1) tied = catchAlls;
    return tied.length === 1 ? { kind: 'one', id: tied[0].id } : { kind: 'tie', ids: tied.map((x) => x.id) };
  };
  const specific = claims.filter((c) => c.depth > 0);
  if (specific.length) {
    const top = Math.max(...specific.map((c) => c.depth));
    return pick(specific.filter((c) => c.depth === top))!;
  }
  if (lineName) {
    const g = group(lineName);
    const family = nameParts(lineName).family;
    const byName = chapters.filter((c) => c.name === g);
    const byFamily = byName.length ? byName : chapters.filter((c) => c.name === family || nameParts(c.name).family === family);
    const r = pick(byFamily);
    if (r) return r;
  }
  const catchAll = pick(claims);
  if (catchAll) return catchAll;
  return { kind: 'new', name: lineName ? group(lineName) : '' };
}

/**
 * The chapter to answer a line in (a gap, a game's position), by position: the furthest position of the
 * line that's in a chapter's own part, and the chapter whose lines from there are there (ownersOf; the
 * most specific if there are several) — however the line gets there. `line`: that chapter's own way to
 * the position (the line's, when it has the moves in that order), then the rest of the line. Undefined when no chapter has any of it as its own (then
 * routeLine decides).
 */
export function lineOwner(
  sans: readonly string[],
  chapters: readonly { id: string; name: string; graph: RepGraph }[],
  names: OpeningIndex | undefined,
): { id: string; line: string[] } | undefined {
  const parts = chapterParts(chapters, names);
  if (!parts.length) return undefined;
  const keys: string[] = [];
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    keys.push(r.key);
  }
  for (let i = keys.length - 1; i >= 0; i--) {
    const owners = ownersOf(keys[i], parts, names);
    if (!owners.length) continue;
    const owner = owners.reduce((a, b) => (b.moves.length > a.moves.length ? b : a));
    const asIs = sans.slice(0, i + 1);
    const way = lineInGraph(owner.graph, asIs) ? asIs : (owner.graph.pathTo(keys[i])?.map((m) => m.san) ?? asIs);
    return { id: owner.id, line: [...way, ...sans.slice(i + 1)] };
  }
  return undefined;
}

/**
 * A line the way your files get there: up to the furthest position any of them has, that file's own moves to it (the
 * line's, when it has them in that order), then the rest of the line. So a game that left your prep and came back by
 * another move order opens by your prep's, and adding a move there doesn't add the moves you strayed with.
 */
export function ownWay(sans: readonly string[], graphs: readonly RepGraph[]): string[] {
  const keys: string[] = [];
  let pos = startPos();
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) break;
    pos = r.pos;
    keys.push(r.key);
  }
  for (let i = keys.length - 1; i >= 0; i--) {
    const having = graphs.filter((g) => g.has(keys[i]));
    if (!having.length) continue;
    if (having.some((g) => lineInGraph(g, sans.slice(0, i + 1)))) break;
    const way = having[0].pathTo(keys[i]);
    if (way) return [...way.map((m) => m.san), ...sans.slice(i + 1)];
  }
  return [...sans];
}

/** Whether a line (SANs from the start) stays inside a graph's moves. */
export function lineInGraph(graph: RepGraph, sans: readonly string[]): boolean {
  let key = graph.root;
  for (const san of sans) {
    const m = graph.edge(key, san);
    if (!m) return false;
    key = m.toKey;
  }
  return true;
}

export interface ChapterGap {
  /** The line to the hole: an opponent reply you don't answer, or your move with nothing prepared. */
  sans: string[];
  /** How often it comes up, from the starting position. */
  prob: number;
  /** …and if the chapter's opening came up every game (among games reaching its position; undefined if unknown). */
  inChapter?: number;
  /** Rarer than the coverage target: you're prepared as deep as you asked to be. */
  beyondTarget: boolean;
}

/** What a coverage run says about holes: its gaps and unprepared positions, those rarer than the target too. */
type HoleRun = {
  gaps: { path: string[]; san: string; prob: number; fromKey?: string }[];
  unfinished: { path: string[]; prob: number; key?: string }[];
  minorGaps?: { path: string[]; san: string; prob: number; fromKey?: string }[];
  minorUnfinished?: { path: string[]; prob: number; key?: string }[];
  probs: Record<string, number>;
  threshold?: number;
};

/** The position after a line (SANs from the start); undefined if a move isn't legal. */
export function keyAfterLine(sans: readonly string[]): string | undefined {
  let pos = startPos();
  let key = START_KEY;
  for (const san of sans) {
    const r = playSan(pos, san);
    if (!r) return undefined;
    pos = r.pos;
    key = r.key;
  }
  return key;
}

/**
 * Where a hole is (the position before the unanswered reply, or the one with nothing prepared) and
 * which chapters it's for — see chapterHoles — with each chapter's own way to it.
 */
export function holeChapter(
  self: ChapterPart,
  key: string,
  others: readonly ChapterPart[],
  names: OpeningIndex | undefined,
): string[] | undefined {
  const all = [self, ...others.filter((o) => o.id !== self.id)];
  if (!holds(self, key, all)) return undefined;
  if (all.some((o) => o !== self && holds(o, key, all) && outranks(o, self, key, names))) return undefined;
  return self.graph.pathTo(key)?.map((m) => m.san);
}

/**
 * A chapter's holes, from a coverage run of its color (all chapters together, so a reply another
 * chapter answers isn't a hole): the gaps and unprepared positions inside the chapter — those that
 * need an answer (down to your goal) first, then the rarer ones, each lot likeliest first.
 * By position, however the run got there: a hole is the chapter's when the position is in its own part
 * (after its opening) and its lines from there are the chapter's — not when a more specific chapter
 * (`others`) has the position too (see outranks), or the chapter only has the move into it. Each hole
 * is reached the chapter's own way.
 */
export function chapterHoles(
  graph: RepGraph,
  cov: HoleRun,
  names?: OpeningIndex,
  chapterName?: string,
  /** The graph is all of a color's chapters (not one chapter): every hole in it counts. */
  whole = false,
  /** The color's other chapters. */
  others: readonly ChapterPart[] = [],
): ChapterGap[] {
  const gaps = [...cov.gaps, ...(cov.minorGaps ?? [])];
  const unfinished = [...cov.unfinished, ...(cov.minorUnfinished ?? [])];
  const opening = chapterPosition(graph, names, chapterName);
  const key = whole ? graph.root : opening.key;
  const self: ChapterPart = { id: '', name: chapterName ?? '', graph, key, moves: whole ? [] : opening.moves, keys: key === graph.root ? graph.reachableKeys() : keysFrom(graph, key) };
  // The chapter's own way to a hole's position (undefined: not its hole). All of a color: every hole,
  // the run's way.
  const wayTo = (at: string | undefined, path: string[]) => (whole ? (lineInGraph(graph, path) ? path : undefined) : at === undefined ? undefined : holeChapter(self, at, others, names));
  // Holes that need an answer (the run's gaps, some only because the line is prepared deeper) come
  // before the rarer ones, then by how often they come up.
  const needed = new Set<object>([...cov.gaps, ...cov.unfinished]);
  const holes = [
    ...gaps.flatMap((g) => {
      const way = wayTo(g.fromKey ?? keyAfterLine(g.path), g.path);
      return way ? [{ sans: [...way, g.san], prob: g.prob, needed: needed.has(g) }] : [];
    }),
    ...unfinished.flatMap((u) => {
      const way = wayTo(u.key ?? keyAfterLine(u.path), u.path);
      return way ? [{ sans: way, prob: u.prob, needed: needed.has(u) }] : [];
    }),
  ].sort((a, b) => Number(b.needed) - Number(a.needed) || b.prob - a.prob);
  // "In this opening": as if the opening came up every game.
  const base = key === graph.root ? 1 : cov.probs[key];
  return holes.map(({ needed: isNeeded, ...hole }) => ({
    ...hole,
    inChapter: key !== graph.root && base && hole.prob < base ? hole.prob / base : undefined,
    beyondTarget: cov.threshold !== undefined && !isNeeded,
  }));
}

/**
 * A chapter's biggest hole (the first of chapterHoles), one rarer than the target too: you see the
 * real figure (1 in 800) rather than nothing.
 */
export function chapterGap(graph: RepGraph, cov: HoleRun, names?: OpeningIndex, chapterName?: string, whole = false): ChapterGap | undefined {
  return chapterHoles(graph, cov, names, chapterName, whole)[0];
}

/**
 * Where "Next gap" goes: the likeliest hole that still needs an answer, isn't where you are, and that
 * you haven't gone past already (`passed`: lines as their moves joined by spaces) — round again once
 * you've been past them all. None: nothing left to answer down to your goal (going deeper is asked for).
 */
export function nextHole(holes: readonly ChapterGap[], here: readonly string[], passed: ReadonlySet<string>): ChapterGap | undefined {
  const at = here.join(' ');
  const open = holes.filter((h) => !h.beyondTarget && h.sans.join(' ') !== at);
  return open.find((h) => !passed.has(h.sans.join(' '))) ?? open[0];
}

/** A position where chapters played together give you different moves. */
export interface ChapterConflict {
  key: string;
  /** Moves to the position (one move order). */
  path: string[];
  /** Each of your moves there, and the chapters that play it. */
  options: { san: string; chapters: string[] }[];
}

/**
 * Where the chapters disagree: positions (your turn) where one chapter plays a move another chapter
 * that reaches the position doesn't — e.g. 3.exd5 in an Exchange Caro-Kann chapter and 3.f3 in a
 * Fantasy one. Alternatives within one chapter are your own choice and don't count.
 */
export function chapterConflicts(color: Color, moves: readonly RepMove[]): ChapterConflict[] {
  const graph = unionGraph(color, moves);
  const out: ChapterConflict[] = [];
  for (const [key, kids] of graph.children) {
    const mine = kids.filter((m) => m.mine);
    if (mine.length < 2) continue;
    const options = mine.map((m) => ({ san: m.san, chapters: [...new Set(sourcesOf(m).map(chapterOfMoveId))] }));
    const all = new Set(options.flatMap((o) => o.chapters));
    // A conflict: some chapter here lacks one of the moves another chapter plays.
    if (![...all].some((c) => options.some((o) => !o.chapters.includes(c)))) continue;
    const path = graph.pathTo(key);
    if (!path) continue;
    out.push({ key, path: path.map((m) => m.san), options });
  }
  return out.sort((a, b) => a.path.length - b.path.length);
}

/* ------------------------------------------------ migration from per-repertoire cards */

type Row = Record<string, any>;

/** Old card / move ids were `${repId}|${fromKey}|${san}`; position keys never contain '|'. */
function splitOldId(id: string): { repId: string; fromKey: string; san: string } | undefined {
  const parts = id.split('|');
  return parts.length === 3 ? { repId: parts[0], fromKey: parts[1], san: parts[2] } : undefined;
}

/** True for a card row from before chapters (it belongs to a repertoire). */
export function isOldCard(c: Row): boolean {
  return 'repId' in c || !!splitOldId(String(c.id));
}

/** Which of two cards for the same move keeps its progress: learned beats new, then the latest review, then more reviews. */
function better(a: Row, b: Row): Row {
  const learned = (c: Row) => (c.state ?? 0) !== 0;
  if (learned(a) !== learned(b)) return learned(a) ? a : b;
  if ((a.lastReview ?? 0) !== (b.lastReview ?? 0)) return (a.lastReview ?? 0) > (b.lastReview ?? 0) ? a : b;
  return (a.reps ?? 0) >= (b.reps ?? 0) ? a : b;
}

/**
 * Cards and review log from per-repertoire ids to per-position ids. Where two repertoires had the
 * same move, the card with the most progress is kept. Rows already in the new form pass through.
 */
export function migrateCardRows(cards: Row[], logs: Row[]): { cards: Row[]; logs: Row[] } {
  const out = new Map<string, Row>();
  for (const c of cards) {
    const { repId: _r, ...rest } = c;
    const fromKey = String(c.fromKey ?? splitOldId(String(c.id))?.fromKey);
    const san = String(c.san ?? splitOldId(String(c.id))?.san);
    const id = cardIdOf({ fromKey, san });
    const next = { ...rest, id, fromKey, san, color: c.color ?? turnOfKey(fromKey) };
    const had = out.get(id);
    out.set(id, had ? better(had, next) : next);
  }
  const newLogs = logs.map((l) => {
    const old = splitOldId(String(l.cardId));
    const { repId: _r, ...rest } = l;
    if (!old) return { ...rest, color: l.color ?? turnOfKey(String(l.cardId).split('|')[0]) };
    return { ...rest, cardId: cardIdOf(old), color: turnOfKey(old.fromKey) };
  });
  return { cards: [...out.values()], logs: newLogs };
}
