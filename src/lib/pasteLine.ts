/**
 * Read a line copied out of a course or a book, with its notes: "1.e4 c5 2.Nf3 The most flexible
 * move. 2...d6 3.d4!" gives the moves, the "!" and the note on 2.Nf3. Also takes figurines (♘f3),
 * 0-0 castling, "9. ... Be7", a PGN's {comments}, (side lines) and $n symbols.
 *
 * Once a note starts, the text is the note until a move number that carries the line on (the next
 * move's number) at the start of a line or a sentence: "the move 9.Nd5 is best" stays in the note.
 * Pure: no DOM, no database.
 */
import type { Chess } from 'chessops/chess';
import { glyphsFromNags, moveGlyph, POSITION_GLYPHS, sortGlyphs, toggleGlyph } from './annotations';
import { playSan, START_KEY, startPos } from './chess';

export interface PastedMove {
  san: string;
  uci: string;
  fromKey: string;
  key: string;
  glyphs?: string[];
  note?: string;
}

export interface PastedLine {
  /** Where the pasted moves start: after this many moves of the line you gave. */
  start: number;
  moves: PastedMove[];
  /** Text before the first move (an introduction to the line). */
  lead?: string;
}

const FIGURINES: Record<string, string> = { '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R', '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': '', '♟': '' };

/** Symbols written on their own after a move, as the app stores them. */
const LOOSE_GLYPHS: Record<string, string> = {
  '!!': '!!',
  '!': '!',
  '!?': '!?',
  '?!': '?!',
  '?': '?',
  '??': '??',
  '□': '□',
  '=': '=',
  '∞': '∞',
  '⩲': '⩲',
  '+=': '⩲',
  '+/=': '⩲',
  '⩱': '⩱',
  '=+': '⩱',
  '=/+': '⩱',
  '±': '±',
  '+/-': '±',
  '∓': '∓',
  '-/+': '∓',
  '+−': '+−',
  '+-': '+−',
  '−+': '−+',
  '-+': '−+',
  N: 'N',
  '→': '→',
  '↑': '↑',
  '⇆': '⇆',
  '∆': '∆',
  Δ: '∆',
};

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '½-½', '*']);

interface Token {
  text: string;
  /** A line break before it. */
  nl: boolean;
}

function tokenize(text: string): Token[] {
  const clean = text
    .replace(/^\s*\[[A-Za-z0-9_]+\s+"[^"]*"\]\s*$/gm, '') // PGN headers
    .replace(/\[%[^\]]*\]/g, '') // PGN commands in comments ([%clk …])
    .replace(/[♔♚♕♛♖♜♗♝♘♞♙♟]/g, (c) => FIGURINES[c])
    .replace(/ /g, ' ')
    .replace(/…/g, '...')
    .replace(/([(){}])/g, ' $1 ');
  const out: Token[] = [];
  for (const m of clean.matchAll(/(\s*)(\S+)/g)) out.push({ text: m[2], nl: m[1].includes('\n') });
  // "9. ... Be7": one move number.
  for (let i = 0; i + 1 < out.length; i++) {
    if (/^\d+\.$/.test(out[i].text) && /^\.{2,3}$/.test(out[i + 1].text)) {
      out[i] = { text: `${out[i].text}..`, nl: out[i].nl };
      out.splice(i + 1, 1);
    }
  }
  return out;
}

/** A move number ("9." White's, "9..." Black's), with any move written onto it ("9.Nd5"). */
function numberOf(word: string): { ply: number; rest: string } | undefined {
  const m = /^(\d+)(\.+)(.*)$/.exec(word);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (n < 1 || n > 500) return undefined;
  return { ply: 2 * (n - 1) + (m[2].length > 1 ? 1 : 0), rest: m[3] };
}

/** A word as a move in `pos`: its SAN and the symbol written onto it ("d4!"). */
function moveOf(pos: Chess, word: string): { played: NonNullable<ReturnType<typeof playSan>>; glyph?: string } | undefined {
  let w = word.replace(/[,;:]+$/, '').replace(/×/g, 'x');
  if (/\.$/.test(w) && !/^\d+\.+$/.test(w)) w = w.slice(0, -1);
  w = w.replace(/^[0O]-[0O]-[0O]/, 'O-O-O').replace(/^[0O]-[0O]/, 'O-O');
  const g = /(!!|!\?|\?!|\?\?|!|\?)$/.exec(w);
  const san = g ? w.slice(0, -g[1].length) : w;
  if (!/^([NBRQK]?[a-h]?[1-8]?x?[a-h][1-8](=?[NBRQ])?|O-O(-O)?)[+#]?$/.test(san)) return undefined;
  const played = playSan(pos, san);
  return played && { played, glyph: g?.[1] };
}

const isNag = (w: string) => /^\$\d+$/.test(w);

interface Read {
  moves: PastedMove[];
  lead?: string;
}

/** Notes as words: joined with spaces (no space inside brackets), a line break where there was one. */
function joinWords(parts: Token[]): string | undefined {
  let s = '';
  for (const p of parts) {
    if (!s) s = p.text;
    else if (p.nl) s += `\n${p.text}`;
    else if (s.endsWith('(') || p.text === ')' || /^[,.;:!?]/.test(p.text)) s += p.text;
    else s += ` ${p.text}`;
  }
  const t = s
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t || undefined;
}

/** Read the words as moves from `start` (at `ply` from the standard start). */
function readFrom(tokens: Token[], start: Chess, startKey: string, startPly: number, bareStart: boolean): Read {
  let pos = start;
  let key = startKey;
  let ply = startPly;
  const moves: (PastedMove & { words: Token[] })[] = [];
  const lead: Token[] = [];
  let mode: 'moves' | 'note' = 'note';
  /** Open brackets, and whether the moves carry on after the outermost closes (it opened between moves). */
  const brackets: string[] = [];
  let resume = false;
  const words = () => (moves.length ? moves[moves.length - 1].words : lead);
  const addGlyph = (g: string) => {
    const m = moves[moves.length - 1];
    if (m && !m.glyphs?.includes(g)) m.glyphs = toggleGlyph(m.glyphs, g);
  };
  const play = (r: NonNullable<ReturnType<typeof moveOf>>) => {
    moves.push({ san: r.played.san, uci: r.played.uci, fromKey: key, key: r.played.key, words: [] });
    if (r.glyph) addGlyph(r.glyph);
    pos = r.played.pos;
    key = r.played.key;
    ply++;
    mode = 'moves';
  };
  // A move number for the next move, and the move with it (on it, or the next word): played.
  const numbered = (i: number): number | undefined => {
    const num = numberOf(tokens[i].text);
    if (!num || num.ply !== ply) return undefined;
    if (num.rest) {
      const r = moveOf(pos, num.rest);
      if (!r) return undefined;
      play(r);
      return i;
    }
    const next = tokens[i + 1];
    const r = next && moveOf(pos, next.text);
    if (!r) return undefined;
    play(r);
    return i + 1;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const w = t.text;
    if (w === '{' || w === '(') {
      if (!brackets.length) resume = mode === 'moves';
      brackets.push(w);
      mode = 'note';
      if (w === '(') words().push(t);
      continue;
    }
    if (w === '}' || w === ')') {
      if (brackets.length) brackets.pop();
      if (w === ')') words().push(t);
      if (!brackets.length && resume) mode = 'moves';
      continue;
    }
    if (brackets.length) {
      words().push(t);
      continue;
    }
    if (mode === 'moves') {
      if (RESULTS.has(w)) continue;
      if (isNag(w)) {
        for (const g of glyphsFromNags([Number(w.slice(1))])) addGlyph(g);
        continue;
      }
      if (LOOSE_GLYPHS[w] && moves.length) {
        addGlyph(LOOSE_GLYPHS[w]);
        continue;
      }
      const at = numbered(i);
      if (at !== undefined) {
        i = at;
        continue;
      }
      if (!numberOf(w)) {
        const r = moveOf(pos, w);
        if (r) {
          play(r);
          continue;
        }
      }
      mode = 'note';
      words().push(t);
      continue;
    }
    // In a note (or before the first move): only the next move's number, where a line or a sentence
    // starts, carries the line on. Before the first move, any next move's number starts it — or, with
    // no move numbers to go by, the first move that can be played.
    const said = words();
    const boundary = !moves.length || t.nl || !said.length || /[.!?:;)\]]$/.test(said[said.length - 1].text);
    if (boundary) {
      const at = numbered(i);
      if (at !== undefined) {
        i = at;
        continue;
      }
      if (!moves.length && bareStart) {
        const r = moveOf(pos, w);
        if (r) {
          play(r);
          continue;
        }
      }
    }
    said.push(t);
  }
  return {
    moves: moves.map(({ words: ws, glyphs, ...m }) => {
      const note = joinWords(ws);
      return { ...m, ...(glyphs?.length ? { glyphs: sortGlyphs(glyphs) } : {}), ...(note ? { note } : {}) };
    }),
    lead: joinWords(lead),
  };
}

/**
 * Read pasted text as a line. `line`: the moves to where you are (from the start). The pasted moves
 * start where their first move number says (1. from the start, 9... after White's 9th move) along
 * `line`, or with no number from where you are — whichever reads the most moves.
 */
export function readPastedLine(text: string, line: readonly string[]): PastedLine {
  const tokens = tokenize(text);
  // The positions along your line.
  const positions: { pos: Chess; key: string }[] = [{ pos: startPos(), key: START_KEY }];
  for (const san of line) {
    const r = playSan(positions[positions.length - 1].pos, san);
    if (!r) break;
    positions.push({ pos: r.pos, key: r.key });
  }
  const here = positions.length - 1;
  const starts = new Set<number>();
  for (const t of tokens) {
    const n = numberOf(t.text);
    if (n && n.ply <= here) starts.add(n.ply);
  }
  starts.add(here);
  let best: PastedLine = { start: here, moves: [] };
  // Latest first: on a tie the start nearer where you are wins.
  for (const s of [...starts].sort((a, b) => b - a)) {
    const r = readFrom(tokens, positions[s].pos, positions[s].key, s, s === here);
    if (r.moves.length > best.moves.length) best = { start: s, moves: r.moves, ...(r.lead ? { lead: r.lead } : {}) };
  }
  return best;
}

/** A note added to one already there: after it (on its own paragraph), unless it's already in it. */
export function mergeNote(existing: string | undefined, add: string | undefined): string | undefined {
  const a = add?.trim();
  const e = existing?.trim();
  if (!a) return e || undefined;
  if (!e) return a;
  return e.includes(a) ? e : `${e}\n\n${a}`;
}

/** Symbols added to those already there: yours stay (a move or position symbol is only added if there's none). */
export function mergeGlyphs(existing: readonly string[] | undefined, add: readonly string[] | undefined): string[] | undefined {
  let out = [...(existing ?? [])];
  const isPos = (g: string) => POSITION_GLYPHS.some((p) => p.symbol === g);
  for (const g of add ?? []) {
    if (out.includes(g)) continue;
    if (moveGlyph({ glyphs: [g] }) && moveGlyph({ glyphs: out })) continue;
    if (isPos(g) && out.some(isPos)) continue;
    out = toggleGlyph(out, g);
  }
  return out.length ? out : undefined;
}
