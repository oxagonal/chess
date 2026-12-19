/**
 * The builder you were last in on this device, and where in it. The phone's Openings tab opens there, and a
 * builder opened from the overview (Open in builder, a chapter's row, the scope picker, the Overview pane)
 * keeps the position you were on when it has that position (keptLine).
 */
import { playSan, START_KEY, startPos, type Color } from './chess';
import type { RepGraph } from './graph';

/** A builder (a chapter's id, or 'white' / 'black') and where you were in it (the address's ?line= and ?at=). */
export interface BuilderPlace {
  id: string;
  line?: string;
  at?: string;
  /** Its color (missing in places saved before it was kept). */
  color?: Color;
}

const LAST_BUILDER = 'chess-prep:lastBuilder';

export function rememberBuilder(b: BuilderPlace) {
  try {
    localStorage.setItem(LAST_BUILDER, JSON.stringify(b));
  } catch {
    /* storage unavailable: it opens on the first color next time */
  }
}

export function lastBuilder(): BuilderPlace | undefined {
  try {
    const b = JSON.parse(localStorage.getItem(LAST_BUILDER) ?? 'null');
    return b && typeof b.id === 'string' ? b : undefined;
  } catch {
    return undefined;
  }
}

/** The ?at= of a builder address: how far along its line you are (all of it if missing or bad). */
export const atOf = (at: string | undefined, length: number) => {
  const n = at === undefined ? NaN : Number(at);
  return Number.isInteger(n) && n >= 0 && n < length ? n : length;
};

/**
 * Where a builder (its tree `graph`, of `color`) opens to keep your place in another builder (`from`): the
 * position you were on, when this tree has it. The line you were on, when every move of it up to there is in
 * this tree (and as much of the rest of it as is), else this tree's own way there. Undefined: nothing to keep
 * (the starting position, the other color, a position this tree doesn't have).
 */
export function keptLine(graph: RepGraph, color: Color, from: BuilderPlace | undefined): { sans: string[]; at: number } | undefined {
  if (!from?.line || (from.color && from.color !== color)) return undefined;
  let pos = startPos();
  const keys = [START_KEY];
  const sans: string[] = [];
  for (const s of from.line.split(/\s+/).filter(Boolean)) {
    const r = playSan(pos, s);
    if (!r) break;
    pos = r.pos;
    keys.push(r.key);
    sans.push(r.san);
  }
  const at = atOf(from.at, sans.length);
  if (at === 0 || !graph.has(keys[at])) return undefined;
  const inTree = (i: number) => !!graph.edge(keys[i], sans[i]);
  if (sans.slice(0, at).every((_, i) => inTree(i))) {
    let end = at;
    while (end < sans.length && inTree(end)) end++;
    return { sans: sans.slice(0, end), at };
  }
  const path = graph.pathTo(keys[at])?.map((m) => m.san);
  return path ? { sans: path, at: path.length } : undefined;
}
