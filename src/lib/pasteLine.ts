/**
 * Read a line copied out of a course or a book, with its notes: "1.e4 c5 2.Nf3 The most flexible
 * move. 2...d6 3.d4!" gives the moves, the "!" and the note on 2.Nf3. Also takes figurines (♘f3),
 * 0-0 castling, "9. ... Be7", a PGN's {comments}, (side lines) and $n symbols.
 *
 * Once a note starts, the text is the note until a move number that carries the line on (the next
 * move's number) at the start of a line or a sentence: "the move 9.Nd5 is best" stays in the note.
 *
 * Chessable's Learn tab copies a line as rows of moves without their piece letters, each note under its move: the
 * letters are worked out (pasteRows.ts, which also tells the line's moves from the ones a note mentions). Its
 * Explorer tab copies the move numbers and notes but not the moves ("3." on a line of its own, then the note):
 * those notes go on the moves of your line by their numbers (readNumbered).
 * Pure: no DOM, no database.
 */
import { spaceNote } from './noteMoves';
import type { Chess } from 'chessops/chess';
import { glyphsFromNags, sortGlyphs, toggleGlyph } from './annotations';
import { playSan, START_KEY, startPos, type Color } from './chess';
import { onlyMoves, plainText, readRows, type KnownLines, type RowLine, type Unsure } from './pasteRows';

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
  /**
   * Notes by move number without the moves (Chessable's copy): the moves are your line's. `length`:
   * how many moves the course's line has; `missing`: notes for moves past the end of your line.
   */
  byNumber?: { length: number; missing: number };
  /** The moves came without their piece letters (Chessable's Learn tab) and were worked out: those another piece could have made too. */
  unsure?: Unsure[];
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
  /** A line break before it (2: a blank line, a new paragraph). */
  nl: number;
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
  for (const m of clean.matchAll(/(\s*)(\S+)/g)) out.push({ text: m[2], nl: Math.min(2, m[1].split('\n').length - 1) });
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
    else if (p.nl) s += `${p.nl > 1 ? '\n\n' : '\n'}${p.text}`;
    else if (s.endsWith('(') || p.text === ')' || /^[,.;:!?]/.test(p.text)) s += p.text;
    else s += ` ${p.text}`;
  }
  return tidyNote(s);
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

/** The positions along a line (from the start), and the moves to them. */
function positionsOf(line: readonly string[]) {
  const positions: { pos: Chess; key: string; move?: PastedMove }[] = [{ pos: startPos(), key: START_KEY }];
  for (const san of line) {
    const last = positions[positions.length - 1];
    const r = playSan(last.pos, san);
    if (!r) break;
    positions.push({ pos: r.pos, key: r.key, move: { san: r.san, uci: r.uci, fromKey: last.key, key: r.key } });
  }
  return positions;
}

const SAN_AT = /(?:O-O-O|O-O|[NBRQK][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[NBRQ])?)[+#]?(?:!!|!\?|\?!|\?\?|!|\?)?/y;
const NUMBER_AT = /\d{1,3}\.(?:\.\.)?/y;

/** Moves run together, as Chessable copies them ("1.Nf3Nf62.g3g6"): spaced out ("1.Nf3 Nf6 2.g3 g6"). */
function spaceMoves(word: string): string | undefined {
  const [, core, end] = /^(.*?)([.,;:)]*)$/.exec(word)!;
  const parts: string[] = [];
  let num = '';
  for (let i = 0; i < core.length; ) {
    NUMBER_AT.lastIndex = i;
    const n = NUMBER_AT.exec(core);
    if (n && !num) {
      num = n[0];
      i += n[0].length;
      continue;
    }
    SAN_AT.lastIndex = i;
    const m = SAN_AT.exec(core);
    if (!m) return undefined;
    parts.push(num + m[0]);
    num = '';
    i += m[0].length;
  }
  return parts.length && !num ? parts.join(' ') + end : undefined;
}

/**
 * A note as it should read: paragraphs kept, spaces evened out, a move run into the word before it
 * ("with3.Nc3") or into the next move ("1.Nf3Nf62.g3") spaced, sentences too, and a [link](address) written out.
 */
export function tidyNote(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const paragraphs = text
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/…/g, '...')
    .replace(/\u00a0/g, ' ')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => {
          const whole = spaceMoves(w);
          if (whole) return whole;
          // A word, then moves: "with3.Nc3", "here.3...Bf5".
          const glued = /^(.*?[a-z,;:.!?)\]])(\d{1,3}\.(?:\.\.)?(?:[NBRQK][a-h1-8x]|O-O|[a-h][1-8x]).*)$/.exec(w);
          const moves = glued && spaceMoves(glued[2]);
          return glued && moves ? `${glued[1]} ${moves}` : w;
        })
        .join(' '),
    )
    // (And the rest that ran together: a sentence and the next, "e7.One"; two moves that look like one, "Ne1b5".)
    .map(spaceNote)
    .filter(Boolean);
  return paragraphs.join('\n\n') || undefined;
}

/** A side line a note mentions: from the line's position after `start` moves. */
export interface NoteLine {
  start: number;
  sans: string[];
}

/**
 * The side lines a note mentions, by their move numbers ("3...Bf5 is a mistake, and 3...Bg4 is met
 * by 4.Ne5"): each from the position of `line` at its number, carrying on where a later number does
 * ("4.Ne5" after "3...Bg4"). The line's own moves aren't side lines.
 */
export function linesInNote(note: string | undefined, line: readonly string[]): NoteLine[] {
  if (!note) return [];
  const positions = positionsOf(line);
  const tokens = tokenize(note);
  const found: NoteLine[] = [];
  let cur: { start: number; sans: string[]; pos: Chess; ply: number } | undefined;
  let running = false;
  const push = (r: NonNullable<ReturnType<typeof moveOf>>) => {
    cur!.sans.push(r.played.san);
    cur!.pos = r.played.pos;
    cur!.ply++;
    running = true;
  };
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i].text;
    const num = numberOf(w);
    if (num) {
      const word = num.rest || tokens[i + 1]?.text;
      let r = word && cur && cur.ply === num.ply ? moveOf(cur.pos, word) : undefined;
      if (!r && word) {
        if (cur) found.push(cur);
        cur = undefined;
        const at = positions[num.ply];
        r = at && moveOf(at.pos, word);
        if (r) cur = { start: num.ply, sans: [], pos: at.pos, ply: num.ply };
      }
      if (r && cur) {
        push(r);
        if (!num.rest) i++;
      } else running = false;
      continue;
    }
    const r = running && cur ? moveOf(cur.pos, w) : undefined;
    if (r) push(r);
    else running = false;
  }
  if (cur) found.push(cur);
  const seen = new Set<string>();
  const out: NoteLine[] = [];
  for (const f of found) {
    let { start } = f;
    const sans = [...f.sans];
    while (sans.length && sans[0] === line[start]) {
      sans.shift();
      start++;
    }
    const id = `${start}|${sans.join(' ')}`;
    if (!sans.length || seen.has(id)) continue;
    seen.add(id);
    out.push({ start, sans });
  }
  return out;
}

const MARKER = /^\s*(\d{1,3})\s*(\.\.\.|…|\.)\s*$/;

/**
 * Chessable's copy: each move number on a line of its own ("3." White's, "3…" Black's), then the note
 * after that move, but not the moves. White's number covers Black's move too when no "3…" follows (a
 * note there is on Black's move); the last one's note is on the move of the side whose line it is
 * (`color`: a course's lines end on its side's move). Undefined if the text isn't written so.
 */
function readNumbered(text: string, color: Color): { notes: Map<number, string>; lead?: string; length: number; empty: number } | undefined {
  const rows = text.replace(/\r/g, '').split('\n');
  const marks: { row: number; n: number; black: boolean }[] = [];
  rows.forEach((r, row) => {
    const m = MARKER.exec(r);
    if (m) marks.push({ row, n: Number(m[1]), black: m[2] !== '.' });
  });
  if (marks.length < 2) return undefined;
  const plyOf = (m: { n: number; black: boolean }) => 2 * (m.n - 1) + (m.black ? 1 : 0);
  if (marks.some((m, i) => i > 0 && plyOf(m) <= plyOf(marks[i - 1]))) return undefined;
  const notes = new Map<number, string>();
  let length = 0;
  /** Numbers with no move on the line after them. */
  let empty = 0;
  marks.forEach((m, i) => {
    const next = marks[i + 1];
    const ply = m.black ? plyOf(m) : next ? (next.n === m.n && next.black ? plyOf(m) : plyOf(m) + 1) : plyOf(m) + (color === 'black' ? 1 : 0);
    length = Math.max(length, ply + 1);
    if (!onlyMoves(plainText(rows.slice(m.row + 1).find((r) => r.trim()) ?? '').trim())) empty++;
    const note = tidyNote(rows.slice(m.row + 1, next ? next.row : rows.length).join('\n'));
    if (note) notes.set(ply, note);
  });
  return { notes, lead: tidyNote(rows.slice(0, marks[0].row).join('\n')), length, empty };
}

/**
 * Read pasted text as a line. `line`: your line (from the start), and `at` how far along it you are.
 * The pasted moves start where their first move number says (1. from the start, 9... after White's
 * 9th move) along it, or with no number from where you are — whichever reads the most moves. Notes
 * by number without the moves (Chessable's copy) go on `line`'s moves; `color`: whose line it is.
 */
export function readPastedLine(text: string, line: readonly string[], at = line.length, color: Color = 'white', known: KnownLines = {}): PastedLine {
  const numbered = readNumbered(text, color);
  // (A PGN's comments and symbols are the older reader's: moves carry on after a comment with no number.)
  const rows = /\{|^\s*\[[A-Za-z]+ "/m.test(text) ? undefined : readRows(text, line, at, known);
  // (Each number on its own line with its move on the next, as some browsers copy it, does have the moves.)
  if (numbered && (!rows || numbered.empty * 2 > numbered.length / 2)) {
    const along = positionsOf(line.slice(0, numbered.length));
    const moves = along.slice(1).map((p, i) => ({ ...p.move!, ...(numbered.notes.has(i) ? { note: numbered.notes.get(i) } : {}) }));
    const missing = [...numbered.notes.keys()].filter((ply) => ply >= moves.length).length;
    return { start: 0, moves, ...(numbered.lead ? { lead: numbered.lead } : {}), byNumber: { length: numbered.length, missing } };
  }
  if (rows) return fromRows(rows, line);
  const tokens = tokenize(text);
  // The positions along your line, to where you are.
  const positions = positionsOf(line.slice(0, at));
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

/** The line readRows found, as the rest of the app takes it. */
function fromRows(r: RowLine, line: readonly string[]): PastedLine {
  const along = positionsOf([...line.slice(0, r.start), ...r.moves.map((m) => m.san)]).slice(r.start + 1);
  const moves = r.moves.map((m, i) => {
    let glyphs: string[] = [];
    for (const g of m.marks) for (const x of g.startsWith('$') ? glyphsFromNags([Number(g.slice(1))]) : [LOOSE_GLYPHS[g.replace(/[-–]/g, '−')] ?? LOOSE_GLYPHS[g] ?? g]) if (!glyphs.includes(x)) glyphs = toggleGlyph(glyphs, x) ?? [];
    const note = tidyNote(m.note.replace(/^\s*[.,;]+\s+/, ''));
    return { ...along[i].move!, ...(glyphs.length ? { glyphs: sortGlyphs(glyphs) } : {}), ...(note ? { note } : {}) };
  });
  const lead = tidyNote(r.lead);
  return { start: r.start, moves, ...(lead ? { lead } : {}), ...(r.bare ? { unsure: r.unsure } : {}) };
}
