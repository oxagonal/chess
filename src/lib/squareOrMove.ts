/**
 * "The knight can go to h6 or e7" names squares; "after h6 White castles" is a pawn move. A square and a pawn's move
 * are written the same, so the words around tell them apart. Each clue (the words before and after, one or two deep)
 * has a weight in squareWeights.json, learned from free books by scripts/notation/notation.py (its `train`); the
 * weights add up, and above zero it's a square. A list is judged as one ("h6 or e7", "c3, d4 and e5", "g3 and Bg2").
 *
 * The clues are worked out here for the script too (scripts/notation/parse.ts), so what's learned is what's used.
 */
import weights from './squareWeights.json';

const WEIGHTS = weights as Record<string, number>;

const SAN = /^(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?(?:[2-7]|[18](?:=?[QRBN])?))[+#]?(?:[!?]{1,2})?$/;
const BARE = /^[a-h][1-8]$/;
/** A word's pieces: move numbers and moves whole, then words, then each mark on its own. */
const PIECE = /\d{1,3}(?:\.{1,3}|…)|(?:\.{3}|…)|(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?(?:[!?]{1,2})?(?![\w-])|[A-Za-z][\w'’-]*|\d[\d.,]*%?|[^\s\w]/g;

export interface Clue {
  /** What it counts as: a word (lower case), a mark, or a kind of thing ("<sq>", "<mv>", "<n>"). */
  as: string;
  /** Where it starts in the text. */
  at: number;
}

/** A line of text as the clues see it. */
export function clues(text: string): Clue[] {
  const out: Clue[] = [];
  for (const m of text.matchAll(PIECE)) {
    const w = m[0];
    let as = w.toLowerCase().replace(/’/g, "'");
    if (/^\d{1,3}(?:\.|…)/.test(w) || /^(?:\.{3}|…)$/.test(w)) as = '<n>';
    else if (BARE.test(w)) as = '<sq>';
    else if (SAN.test(w)) as = '<mv>';
    else if (/^\d/.test(w)) as = '<num>';
    else if (/^(white|black)$/.test(as)) as = '<side>';
    else if (/^(white|black)'s?$/.test(as)) as = "<side's>";
    else if (/^[a-h][1-8]-/.test(w)) as = '<sq->';
    // One clue for a word's forms: "prepare", "prepares", "preparing", "prepared".
    else if (as.length > 4) as = as.replace(/(?:ing|ed|es|s|e)$/, '');
    out.push({ as, at: m.index });
  }
  return out;
}

const JOINS = new Set(['and', 'or', '&', ',', '/', 'nor']);
const listed = (c: Clue | undefined) => c?.as === '<sq>' || c?.as === '<mv>';
const ENDS = new Set(['.', ';', ':', '!', '?']);

/** The clues for the square or pawn move at `i` of a line's clues. */
export function squareClues(line: readonly Clue[], i: number): string[] {
  // The list it's in: from its first thing to its last ("h6 or e7": both).
  let a = i;
  let b = i;
  let moves = false;
  const joins = (from: number, step: 1 | -1) => {
    let k = from + step;
    let n = 0;
    while (line[k] && JOINS.has(line[k].as) && n < 2) {
      k += step;
      n++;
    }
    // (Black's "...d5" and "4.d5" in a list are moves.)
    if (step < 0 && n && listed(line[k])) return k;
    if (step > 0 && n && line[k]?.as === '<n>' && listed(line[k + 1])) return k + 1;
    return step > 0 && n && listed(line[k]) ? k : undefined;
  };
  for (let k = joins(a, -1); k !== undefined; k = joins(a, -1)) {
    a = k;
    if (line[k].as === '<mv>') moves = true;
    if (line[k - 1]?.as === '<n>') {
      moves = true;
      a = k - 1;
    }
  }
  for (let k = joins(b, 1); k !== undefined; k = joins(b, 1)) {
    b = k;
    if (line[k].as === '<mv>' || line[k - 1]?.as === '<n>') moves = true;
  }
  const word = (k: number) => {
    const c = line[k];
    if (!c) return k < 0 ? '<start>' : '<end>';
    return k < a && ENDS.has(c.as) ? '<start>' : c.as;
  };
  const p1 = word(a - 1);
  const p2 = p1 === '<start>' ? '' : word(a - 2);
  const p3 = !p2 || p2 === '<start>' ? '' : word(a - 3);
  const n1 = word(b + 1);
  const n2 = n1 === '<end>' || ENDS.has(n1) ? '' : word(b + 2);
  const out = ['*', `<${p1}`, `>${n1}`, `<${p1}|>${n1}`];
  if (p2) out.push(`<<${p2}`, `<${p2} ${p1}`);
  if (p3) out.push(`<<<${p3}`);
  if (n2) out.push(`>>${n2}`, `>${n1} ${n2}`);
  // The words a little further back in the sentence, wherever they are ("the knight is well placed to go to").
  for (let k = a - 4, n = 0; p3 && k >= 0 && n < 4 && !ENDS.has(line[k].as); k--, n++) if (/^[a-z<]/.test(line[k].as)) out.push(`~${line[k].as}`);
  if (moves) out.push('[moves]');
  else if (a !== b) out.push('[list]');
  return out;
}

/** How sure it is that the words make it a square: above 0 a square, below 0 a pawn's move. */
export const squareScore = (line: readonly Clue[], i: number): number => squareClues(line, i).reduce((s, c) => s + (WEIGHTS[c] ?? 0), 0);
