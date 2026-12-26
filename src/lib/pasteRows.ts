/**
 * The moves of a pasted line, told from the moves its notes mention. Chessable's Learn tab copies a line as rows of
 * nothing but moves ("9... d610. e2", the next number stuck to the move before it) with each note on the rows after,
 * and draws the pieces as pictures, so their letters are missing. A book has moves and notes in one paragraph.
 *
 * Every place the line could carry on (a row of moves, or a move number where a sentence starts) is a stretch; the
 * stretches whose numbers follow on make the line. Which ones: a row of nothing but moves before a mention inside a
 * note, words after it with a capital before ones without. Without letters, every piece that could have made each
 * move is tried along the way (bareMoves.ts) and the likeliest line that works to its end wins, the moves of the
 * board's line and of your own lines first. Moves still open between two pieces are listed (`unsure`).
 * Pure: no DOM, no database.
 */
import { makeSanAndPlay, parseSan } from 'chessops/san';
import type { Chess } from 'chessops/chess';
import type { NormalMove, Role, Square } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { moveClues, readings, type Written } from './bareMoves';
import weights from './bareMoveWeights.json';
import { keyOf, startPos } from './chess';

const WEIGHTS = weights as Record<string, number>;

export interface RowMove {
  san: string;
  /** Symbols written after it. */
  marks: string[];
  /** The text after it, up to the next move. */
  note: string;
}

export interface Unsure {
  /** Which move (from the start of the game). */
  ply: number;
  /** What else it could be. */
  or: string[];
}

export interface RowLine {
  start: number;
  moves: RowMove[];
  lead: string;
  /** The moves had no piece letters: they were worked out. */
  bare: boolean;
  unsure: Unsure[];
  /** Rows of nothing but moves: how many the line took, and how many come after its end and don't fit it. */
  rows: number;
  over: number;
}

export interface KnownLines {
  /** A move your lines have from a position (its key). */
  yours?: (fromKey: string, san: string) => boolean;
  /** A position opening books have. */
  book?: (key: string) => boolean;
  /** What a move is, where you've said (by its place in the game). */
  fixed?: ReadonlyMap<number, string>;
}

// ---------------------------------------------------------------- reading the text

const ROLES: Record<string, Role> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen' };
const NUMBER = /(\d{1,3})\s?(?:\.\s*\.\.|\.(?!\d)|\.(?=[1-8]x?[a-h][1-8]|0-0))/y;
const MOVE = /(?:([O0])-\1(-\1)?|([KQRBN])?(?:([a-h])|([1-8]))?(x)?([a-h][1-8])(?:=?([QRBN])(?![a-z])|=(?=[\s+#!?\d]|$))?)([+#])?/y;
const MARK = /[ \t]*(!!|!\?|\?!|\?\?|!|\?|□|∞|⩲|⩱|±|∓|\+\/?=|=\/?\+|\+\/?[-−–]|[-−–]\/?\+|=|→|↑|⇆|∆|Δ|\$\d+)(?=[\s\d.,;:)]|$)/y;

/** A figure's character, or nothing: some fonts keep their pieces where a copy can't be read. */
const FIGURES: Record<string, string> = { '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R', '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': '', '♟': '' };

export const plainText = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[♔♚♕♛♖♜♗♝♘♞♙♟]/g, (c) => FIGURES[c])
    .replace(/[\u200b-\u200f\u2060\ufe0e\ufe0f\ufeff\ue000-\uf8ff]/g, '')
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ')
    .replace(/…/g, '...')
    .replace(/×/g, 'x')
    .replace(/[ \t]+$/gm, '');

interface Tok extends Written {
  text: string;
  marks: string[];
}

interface Stretch {
  from: number;
  to: number;
  ply: number;
  toks: Tok[];
  /** A row (or rows) of nothing but moves. */
  row: boolean;
  /** Starts a row. */
  head: boolean;
  /** Its sentence goes on after it ("3.Nf3 is the main move"): a mention, more likely than the line. */
  mention: boolean;
}

const plyOf = (n: number, black: boolean) => 2 * (n - 1) + (black ? 1 : 0);

function numberAt(s: string, i: number): { ply: number; end: number } | undefined {
  NUMBER.lastIndex = i;
  const m = NUMBER.exec(s);
  if (!m || Number(m[1]) < 1) return undefined;
  return { ply: plyOf(Number(m[1]), m[0].replace(/[^.]/g, '').length > 1), end: i + m[0].length };
}

function moveAt(s: string, i: number): { tok: Tok; end: number } | undefined {
  MOVE.lastIndex = i;
  const m = MOVE.exec(s);
  if (!m) return undefined;
  let end = i + m[0].length;
  const last = m[7]?.[1] === '8' || m[7]?.[1] === '1';
  // ("d4=" is level, not a queen.)
  const promotes = !m[3] && last && (m[8] || m[0].includes('='));
  if (m[0].includes('=') && !promotes) end = i + m[0].indexOf('=');
  if (m[8] && !promotes) return undefined;
  const marks: string[] = [];
  for (;;) {
    MARK.lastIndex = end;
    const g = MARK.exec(s);
    if (!g) break;
    marks.push(g[1]);
    end += g[0].length;
  }
  // The move ends there: not "e4-square", "c4's", "d4x".
  if (!/^(?:$|[\s.,;:)\]]|\d{1,3}\s?\.|[KQRBNO0a-h1-8x])/.test(s.slice(end, end + 6)) || /^[a-z]/.test(s.slice(end)) && !/^[a-h]?x?[a-h][1-8]/.test(s.slice(end))) return undefined;
  const tok: Tok = {
    text: s.slice(i, i + m[0].length).replace(/[+#=]+$/, (e) => (promotes ? e.replace('=', '=Q') : e.replace('=', ''))),
    castle: m[1] ? (m[2] ? 'O-O-O' : 'O-O') : undefined,
    letter: m[3],
    file: m[4] ? m[4].charCodeAt(0) - 97 : undefined,
    rank: m[5] ? Number(m[5]) - 1 : undefined,
    takes: !!m[6],
    to: m[7] ? parseSquare(m[7])! : 0,
    promotion: promotes ? ROLES[m[8] ?? 'Q'] : undefined,
    check: !!m[9] && end >= i + m[0].length,
    marks,
  };
  return { tok, end };
}

const skipSpace = (s: string, i: number) => {
  while (s[i] === ' ' || s[i] === '\t') i++;
  return i;
};
const rowEnd = (s: string, i: number) => {
  const n = s.indexOf('\n', i);
  return n < 0 ? s.length : n;
};

/** Moves with their numbers from `i`, as far as they go: over a line's end only if the next line is all moves too. */
function stretchAt(s: string, i: number): Stretch | undefined {
  const first = numberAt(s, i);
  if (!first) return undefined;
  const back = skipBack(s, i);
  const head = back < 0 || s[back] === '\n';
  let ply = first.ply;
  let at = first.end;
  const toks: Tok[] = [];
  /** The last place it could stop: after a move. */
  let good = -1;
  for (;;) {
    at = skipSpace(s, at);
    if (at >= s.length) break;
    if (s[at] === '\n') {
      // The next row goes on with it when it's only a number (its move on the row after) or only moves with no
      // number: some browsers copy each apart. One with both is a stretch of its own.
      const j = at + /^\s*/.exec(s.slice(at))![0].length;
      const row = s.slice(j, rowEnd(s, j)).trim();
      const number = numberAt(s, j);
      const alone = number?.ply === ply && !s.slice(number.end, rowEnd(s, j)).trim();
      if (!head || (alone ? false : !!number || !onlyMoves(row))) break;
      at = alone ? number.end : j;
      continue;
    }
    const n = numberAt(s, at);
    if (n) {
      if (n.ply !== ply || !toks.length) break;
      at = skipSpace(s, n.end);
      if (s[at] === '\n') continue;
    }
    const m = moveAt(s, at);
    if (!m) break;
    toks.push(m.tok);
    ply++;
    at = m.end;
    good = at;
    // ("5.Bd2, and": the comma ends it.)
    if (/[.,;:)\]]/.test(s[at] ?? '') && !numberAt(s, at)) break;
  }
  if (!toks.length) return undefined;
  const rest = s.slice(good, rowEnd(s, good));
  const words = rest.replace(/^[.\s]+/, '');
  return { from: i, to: good, ply: first.ply, toks, row: head && !words, head, mention: !!words && (/^[,;:)\]]/.test(rest) || /^[a-z]/.test(words)) };
}

function skipBack(s: string, i: number): number {
  let j = i - 1;
  while (s[j] === ' ' || s[j] === '\t') j--;
  return j;
}

/** A row that's only moves, with no number. */
export function onlyMoves(row: string): boolean {
  let i = 0;
  for (;;) {
    i = skipSpace(row, i);
    if (i >= row.length) return i > 0;
    const n = i > 0 ? numberAt(row, i) : undefined;
    if (n) {
      i = n.end;
      continue;
    }
    const m = moveAt(row, i);
    if (!m) return false;
    i = m.end;
  }
}

/** Every place the line could carry on. */
function stretches(s: string): Stretch[] {
  const out: Stretch[] = [];
  let depth = 0;
  let past = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === '\n' && s[i + 1] === '\n') depth = 0;
    else if (c >= '0' && c <= '9' && !/[\dA-Za-z./-]/.test(s[i - 1] ?? ' ') && !depth) {
      const back = skipBack(s, i);
      // Where a line or a sentence starts, or right after moves.
      if (back < 0 || i < past || !/[\n.!?:;)\]"”’*]/.test(s[back])) if (back >= 0 && past !== back + 1) continue;
      const st = stretchAt(s, i);
      if (st) {
        out.push(st);
        past = st.to;
        i = st.to - 1;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- finding the line

interface State {
  pos: Chess;
  /** Where the line starts: after this many moves, and here in the text. */
  start: number;
  textAt: number;
  score: number;
  /** The moves so far, the last one first. */
  last?: Step;
  /** Still on the board's line. */
  along: boolean;
  /** Rows of moves taken. */
  rows: number;
}

interface Step {
  san: string;
  move: NormalMove;
  tok: Tok;
  before?: Step;
  /** Where the text after it starts, and where it stops (once the next stretch is taken). */
  from?: number;
  to?: number;
}

const WIDTH = 60;
/** Each move the line has is worth this, against what its stretches cost. */
const PER_MOVE = 3;

const logSum = (xs: number[]) => {
  const top = Math.max(...xs);
  return top + Math.log(xs.reduce((s, x) => s + Math.exp(x - top), 0));
};

/** The moves a written one could be from a state, each with how likely it is (a log). */
function options(st: State, tok: Tok, bare: boolean): { move: NormalMove; p: number }[] {
  const pos = st.pos;
  if (!bare || tok.castle || tok.letter) {
    const text = tok.castle ?? tok.text;
    const move = parseSan(pos, text.replace(/[+#]+$/, '')) as NormalMove | undefined;
    return move ? [{ move, p: 0 }] : [];
  }
  const all = readings(pos, tok);
  if (all.length < 2) return all.map((r) => ({ move: r.move, p: 0 }));
  const before = st.last && { to: st.last.move.to as Square, mine: st.last.before?.move.to as Square | undefined };
  const s = all.map((r) => moveClues(pos, r.move, r.role, before).reduce((a, c) => a + (WEIGHTS[c] ?? 0), 0));
  const sum = logSum(s);
  return all.map((r, i) => ({ move: r.move, p: s[i] - sum }));
}

/** How much of a move's chance goes to the one the board's line, your lines or an opening book has there. */
const ON_LINE = 0.85;
const YOURS = 0.6;
const BOOK = 0.75;

/** What the notes say about the line's moves. */
interface Said {
  named: Map<number, Set<string>>;
  /** The note after a stretch: what it says of its last move. */
  after: Map<Stretch, string>;
}
const NAMED = 0.75;
const OWN = 0.6;

function play(st: State, tok: Tok, ply: number, bare: boolean, line: readonly string[], known: KnownLines, said?: Said, ends?: Stretch): State[] {
  const opts = options(st, tok, bare).map((o) => {
    const pos = st.pos.clone();
    const san = makeSanAndPlay(pos, o.move);
    return { ...o, san, pos };
  });
  if (!opts.length) return [];
  const fixed = known.fixed?.get(ply);
  if (fixed) {
    const only = opts.filter((o) => o.san === fixed);
    if (only.length) return only.map((o) => next(st, o, tok, 0, line, ply));
  }
  if (opts.length === 1) return check(tok, opts[0].san, bare) === undefined ? [] : [next(st, opts[0], tok, check(tok, opts[0].san, bare)!, line, ply)];
  const share = (at: number, part: number) => {
    // `part` of the chance goes to these, the rest as it was.
    if (at < 0) return;
    opts.forEach((o, i) => (o.p = Math.log((1 - part) * Math.exp(o.p) + (i === at ? part : 0))));
  };
  const single = (is: (o: (typeof opts)[number]) => boolean) => (opts.filter(is).length === 1 ? opts.findIndex(is) : -1);
  if (known.book) share(single((o) => known.book!(keyOf(o.pos))), BOOK);
  if (known.yours) {
    const key = keyOf(st.pos);
    share(single((o) => known.yours!(key, o.san)), YOURS);
  }
  if (said) {
    const named = said.named.get(ply);
    if (named) share(single((o) => named.has(plainSan(o.san))), NAMED);
    const own = ends && said.after.get(ends);
    // (A pawn's move is written like the square, which the note on a piece's move there names too.)
    if (own) share(single((o) => o.san.length > 2 && new RegExp(`(?<![\\w.])${plainSan(o.san)}(?!\\w)`).test(own)), OWN);
  }
  if (st.along && ply < line.length) share(opts.findIndex((o) => o.san === line[ply]), ON_LINE);
  return opts.flatMap((o) => {
    const c = check(tok, o.san, bare);
    return c === undefined ? [] : [next(st, o, tok, o.p + c, line, ply)];
  });
}

/** A "+" has to be a check; a check with no "+" is unlikely, as copies keep it. */
const check = (tok: Tok, san: string, bare: boolean): number | undefined => (!bare ? 0 : tok.check ? (/[+#]$/.test(san) ? 0 : undefined) : /[+#]$/.test(san) ? -4 : 0);

const next = (st: State, o: { san: string; pos: Chess; move: NormalMove }, tok: Tok, p: number, line: readonly string[], ply: number): State => ({
  ...st,
  pos: o.pos,
  score: st.score + PER_MOVE + p,
  last: { san: o.san, move: o.move, tok, before: st.last },
  along: st.along && line[ply] === o.san,
});

/** What taking a stretch as the line's costs. */
const cost = (s: Stretch) => (s.row ? 0 : (s.head ? 0.5 : 1) + (s.mention ? 5 : 0));

/** Each stretch in turn, taken or not, by every line that's got as far as its number: the lines, likeliest first. */
function follow(all: Stretch[], bare: boolean, line: readonly string[], at: number, known: KnownLines, said?: Said): State[] {
  const starts: Chess[] = [startPos()];
  for (const san of line.slice(0, at)) {
    const pos = starts[starts.length - 1].clone();
    const move = parseSan(pos, san);
    if (!move) break;
    pos.play(move);
    starts.push(pos);
  }
  let states: State[] = [];
  let passed = 0;
  for (const s of all) {
    const taken: State[] = [];
    const from = states.filter((st) => plyAt(st) === s.ply);
    if (starts[s.ply]) from.push({ pos: starts[s.ply], start: s.ply, textAt: s.from, score: -passed, along: true, rows: 0 });
    const c = cost(s);
    let now: State[] = from.map((st) => ({ ...st, score: st.score - c, last: st.last && { ...st.last, to: s.from }, rows: st.rows + (s.row ? 1 : 0) }));
    for (let i = 0; i < s.toks.length; i++) {
      const on = now.flatMap((st) => play(st, s.toks[i], s.ply + i, bare, line, known, said, i === s.toks.length - 1 ? s : undefined));
      if (!on.length) {
        // It stops being playable: the moves up to there.
        if (i > 0) taken.push(...now.map((st) => ({ ...st, score: st.score - (s.row ? 12 : 4), last: { ...st.last!, from: s.to } })));
        now = [];
        break;
      }
      now = on.sort((a, b) => b.score - a.score).slice(0, WIDTH);
    }
    taken.push(...now.map((st) => ({ ...st, last: { ...st.last!, from: s.to } })));
    // Not taking it: a row of nothing but moves that would fit is hard to pass over.
    const pass = (ply: number) => (!s.row ? 0 : ply === s.ply ? 8 : 1);
    states = [...states.map((st) => ({ ...st, score: st.score - pass(plyAt(st)) })), ...taken];
    passed += s.row ? 4 : 0;
    states.sort((a, b) => b.score - a.score);
    states.length = Math.min(states.length, 3 * WIDTH);
  }
  return states;
}

/** The moves the notes name by their number ("after 3...Nf6"), by number. */
function namedMoves(s: string): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const m of s.matchAll(/(?<![\d./-])\d{1,3}\s?\.(?:\s*\.\.)?/g)) {
    let i = m.index;
    let ply: number | undefined;
    // ("4.Nf3 Nc6 5.Bb5": each on from the one before.)
    for (;;) {
      const n = numberAt(s, i);
      if (n) [i, ply] = [n.end, n.ply];
      if (ply === undefined) break;
      i = skipSpace(s, i);
      const mv = moveAt(s, i);
      if (!mv) break;
      if (!out.has(ply)) out.set(ply, new Set());
      out.get(ply)!.add(plainSan(mv.tok.text));
      i = skipSpace(s, mv.end);
      ply++;
      if (numberAt(s, i)) break;
    }
  }
  return out;
}
const plainSan = (san: string) => san.replace(/[+#]+$/, '');

function plyAt(st: State): number {
  let n = st.start;
  for (let s = st.last; s; s = s.before) n++;
  return n;
}

const steps = (st: State) => {
  const out: Step[] = [];
  for (let s = st.last; s; s = s.before) out.unshift(s);
  return out;
};

/** Read `text` as a line with notes, along `line` (the board's, `at` moves of it played). */
export function readRows(text: string, line: readonly string[], at: number, known: KnownLines = {}): RowLine | undefined {
  const s = plainText(text);
  const all = stretches(s);
  if (!all.length) return undefined;
  const rows = all.filter((x) => x.row);
  // With no letter on any row of moves, they lost them (a line's first moves are seldom all pawns').
  const lettered = (x: Stretch) => x.toks.some((t) => t.letter);
  const mains = rows.length ? rows : all;
  // (In the notes, not the line's own rows.)
  const named = namedMoves(rows.reduce((t, x) => t.slice(0, x.from) + ' '.repeat(x.to - x.from) + t.slice(x.to), s));
  const pieces = new Map([...named].map(([ply, x]) => [ply, new Set([...x].filter((san) => /^[KQRBN]/.test(san)))]));
  const reads: { bare: boolean; rows: boolean; states: State[] }[] = [];
  const tryAs = (bare: boolean, set: Stretch[], onlyRows: boolean) => {
    if (!set.length) return;
    // (Without rows the line's own moves are among them: only those with a letter say anything.)
    const said = bare ? { named: onlyRows ? named : pieces, after: new Map(set.map((x, i) => [x, s.slice(x.to, Math.min(x.to + 400, set[i + 1]?.from ?? s.length))])) } : undefined;
    reads.push({ bare, rows: onlyRows, states: follow(set, bare, line, at, known, said) });
  };
  tryAs(false, rows, true);
  tryAs(false, all, false);
  if (mains.some((x) => !lettered(x))) {
    tryAs(true, rows.filter((x) => !lettered(x)), true);
    tryAs(true, all.filter((x) => !lettered(x)), false);
  }
  const done = reads.flatMap((r) => {
    if (!r.states.length) return [];
    const best = r.states[0];
    const length = plyAt(best) - best.start;
    return length ? [{ ...r, best, length, over: rows.filter((x) => x.ply >= plyAt(best) && (r.bare ? !lettered(x) : true)).length }] : [];
  });
  if (!done.length) return undefined;
  // The most moves; then rows of moves over mentions, and letters over none.
  // (All pawn moves as they stand? In a course's copy, rows with notes between them or a number stuck to the move
  // before it, they've more likely lost their letters.)
  const course = rows.length > 1 || /[a-h][1-8][+#!?]*\d{1,3}\.|O-O[+#!?]*\d{1,3}\./.test(s);
  const value = (d: (typeof done)[number]) => d.length + (d.rows ? 3 + (d.over ? 0 : d.best.rows > 1 ? 15 : 3) : 0) + (d.bare === course ? 0.5 : 0) - 2 * d.over;
  const pick = done.reduce((a, b) => (value(b) > value(a) ? b : a));
  const path = steps(pick.best);
  const moves = path.map((x, i) => ({ san: x.san, marks: x.tok.marks, note: x.from === undefined ? '' : s.slice(x.from, i + 1 < path.length ? x.to : s.length) }));
  return { start: pick.best.start, moves, lead: s.slice(0, pick.best.textAt), bare: pick.bare, unsure: pick.bare ? open(pick.states, pick.best, path) : [], rows: pick.best.rows, over: pick.over };
}

/** The moves that could still be another piece's: other lines as long as the best one, nearly as likely. */
function open(states: State[], best: State, path: Step[]): Unsure[] {
  const ply = plyAt(best);
  const rivals = states.filter((x) => x.start === best.start && plyAt(x) === ply);
  const all = logSum(rivals.map((x) => x.score));
  const chance = path.map(() => new Map<string, number>());
  for (const r of rivals) {
    const p = Math.exp(r.score - all);
    steps(r).forEach((x, i) => chance[i].set(x.san, (chance[i].get(x.san) ?? 0) + p));
  }
  return path.flatMap((x, i) => {
    if ((chance[i].get(x.san) ?? 0) > SURE) return [];
    const or = [...chance[i]].filter(([san, p]) => san !== x.san && p >= 0.02).sort((a, b) => b[1] - a[1]);
    return or.length ? [{ ply: best.start + i, or: or.map(([san]) => san) }] : [];
  });
}

const SURE = 0.92;
