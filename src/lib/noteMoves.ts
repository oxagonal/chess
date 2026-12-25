/**
 * Moves written in a note, found so they can be shown on a board: "Stopped calculating after Nxe3 fxe3
 * Qxe3 Kh1 and I lose the bishop: Qxd3." Nothing special to type: a run of moves (separated by spaces,
 * move numbers allowed) is played from the first position where it's legal, in this order:
 *  1. with a move number ("20.Rad1", "19...Nc6"): where the line before it left off, if it fits, else that
 *     move of the game;
 *  2. where the line before it in the note left off (a note tells a line in pieces: "Nd5 threatens mate.
 *     Nc6 forced. Then Rad1");
 *  3. the note's own positions (after the move it's about, then before it: "better was Qh3").
 * As many moves of a run are taken as are legal; the rest stay words. A comma ends a run (a list of moves
 * is separate ideas: "Nc3, Bd3, Nf3"), and a new line starts again from the note's positions.
 * Brackets after a move are a variation instead of it. Without brackets, as Chessable writes them, a move
 * number that goes back in the line is one too: "3.dxc5 Qa5+ 3...dxc5 4.Qxd8+ Kxd8 4.Nc3" (3...dxc5 instead
 * of 3...Qa5+, 4.Nc3 instead of 4.Qxd8+): the line's moves are numbered from its first numbered move.
 * A reply left out ("Rf8 Rxf8. Then Qxh7": Kxf8 isn't written) is filled in when it's clear: the move written
 * is the same side's again, and only one reply makes it legal, or only one takes back on the square just
 * taken on.
 * Whose move a move on its own is, as books write them: "...c5" is Black's; a bare "c5" starting a run is White's.
 * When that side isn't the one to move after the note's move, it's either instead of the note's move (said with
 * "better", "instead", "compared"…, or a numbered move) or a plan for later ("an eventual c5", "preparing e4"): a
 * later move, shown on the position after the note's move as if the other side passed, and never played on the
 * page's board. Without a word to tell, a bare White move is a plan for later and a "...Black" move is instead.
 */
import type { Position } from 'chessops/chess';
import { keyOf, legalMoves, playSan } from './chess';
import type { ImportedEdge } from './pgn';

export interface NoteMove {
  /** As written ("Qxe3+", "20.Rad1"). */
  text: string;
  san: string;
  uci: string;
  /** The position after it, and before it. */
  pos: Position;
  before: Position;
  /** The moves of its line in the note up to it (SAN), from where the line started. */
  line: string[];
  /** Where the line started. */
  from: Position;
  /** How many brackets deep (0: the note's line, 1: a variation in it…). */
  depth: number;
  /** The whole line in the note this move is part of (its moves after it too), from `from`: to step through. */
  full: string[];
  /**
   * A plan for later, not a move now: the side to move after the note's move passed (`from` is that position with
   * the other side to move). Shown on the small board, never played on the page's.
   */
  later?: boolean;
}

export type NoteSegment = { text: string; move?: undefined } | { text: string; move: NoteMove };

export interface NoteContext {
  /** The note's own positions, in the order to try (e.g. after the move it's about, then before it). */
  bases: Position[];
  /** The plies before each of `bases` (its move number), when known. */
  basePlies?: (number | undefined)[];
  /** The game's positions by ply (positions[i]: before the i-th move), for numbered moves. */
  game?: readonly Position[];
}

const SAN = /^(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?(?:[!?]{1,2})?$/;
const NUMBER = /^(\d{1,3})(\.\.\.|…|\.)$/;
const NUMBERED = /^(\d{1,3})(\.\.\.|…|\.)\s?(.+)$/;

interface Token {
  /** The whole token as written, and the part that may be a move (without brackets and the sentence's punctuation). */
  raw: string;
  lead: string;
  core: string;
  tail: string;
  /** A move number standing alone ("20.", "19...") or in front of the move. */
  number?: { n: number; black: boolean };
  move?: string;
  /** "...c5" without a number: Black's move. */
  side?: 'black';
}

function tokenOf(raw: string): Token {
  const lead = raw.match(/^[([{"'“]*/)![0];
  let body = raw.slice(lead.length);
  const alone = body.match(NUMBER);
  if (alone) return { raw, lead, core: body, tail: '', number: { n: Number(alone[1]), black: alone[2] !== '.' } };
  const tail = body.match(/[)\]}"'”,.;:]*$/)![0];
  // "Qxd3." ends a sentence, but "Qxd3!?" keeps its marks.
  body = body.slice(0, body.length - tail.length);
  const numbered = body.match(NUMBERED);
  if (numbered && SAN.test(numbered[3])) return { raw, lead, core: body, tail, number: { n: Number(numbered[1]), black: numbered[2] !== '.' }, move: numbered[3] };
  const dotted = body.match(/^(?:\.\.\.|…)(.+)$/);
  if (dotted && SAN.test(dotted[1])) return { raw, lead, core: body, tail, move: dotted[1], side: 'black' };
  return { raw, lead, core: body, tail, move: SAN.test(body) ? body : undefined };
}

const san0 = (s: string) => s.replace(/0-0-0/, 'O-O-O').replace(/0-0/, 'O-O');

/** A line in the note so far: where it started, its moves, and the position after each. */
interface Line {
  from: Position;
  line: string[];
  positions: Position[];
  /** The plies played before `from` (so positions[k] is after startPly + k), when known. */
  startPly?: number;
  /** A plan for later (from a position where the side to move passed). */
  later?: boolean;
}
const lineFrom = (p: Position, startPly?: number): Line => ({ from: p, line: [], positions: [p], startPly });
const plyOf = (n: { n: number; black: boolean }) => (n.n - 1) * 2 + (n.black ? 1 : 0);
const posOf = (l: Line) => l.positions[l.positions.length - 1];

/** The position with the other side to move (it passed): for a plan for later. Not when the side to move is in check. */
function passed(p: Position): Position | undefined {
  if (p.isCheck()) return undefined;
  const q = p.clone();
  q.turn = q.turn === 'white' ? 'black' : 'white';
  q.epSquare = undefined;
  return q;
}
/** Words before a move that make it a plan for later, or another try instead of the note's move. */
const LATER = /\b(eventual(ly)?|later|plans?|planning|aims?|aiming|prepar\w*|support\w*|ideas?|follow\w*|intend\w*|next|soon|threat\w*|will|wants?|going)\b/i;
const INSTEAD = /\b(better|best|instead|rather|should|could|alternative\w*|preferable|compared|than|possible|also)\b/i;
/** Words that make a bare move the other side's answer now, convention or not ("the reply Nf6", "forced: Kh8"). */
const REPLY = /\b(repl(y|ies|ied)|answer\w*|respon\w*|defen\w*|forced|meets?|met)\b/i;

/** The note as words and moves. */
export function noteSegments(text: string, ctx: NoteContext): NoteSegment[] {
  const out: NoteSegment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && !last.move) last.text += t;
    else out.push({ text: t });
  };
  for (const [li, lineText] of text.split('\n').entries()) {
    if (li > 0) pushText('\n');
    // Where the note's line left off (a new line of the note starts again), the lines a "(" set aside,
    // whether the last word was a move of a run going on, and a move number waiting for its move.
    let cont: Line | undefined;
    const stack: (Line | undefined)[] = [];
    let running = false;
    let pending: Token['number'];
    /** The words since the sentence began (what a move on its own means: a plan for later, or instead). */
    let words = '';
    /** Brackets around words ("(a quiet move)") open: their ")" isn't a variation's. */
    let plain = 0;
    /** ")" closes a variation: back to the line it branched from. */
    const close = (t: Token | string) => {
      const n = (typeof t === 'string' ? t : t.tail).split(')').length - 1;
      for (let k = 0; k < n; k++) {
        if (plain > 0) plain--;
        else if (stack.length) {
          cont = stack.pop();
          running = false;
        }
      }
    };
    for (const part of lineText.split(/(\s+)/)) {
      if (!part || /^\s+$/.test(part)) {
        pushText(part);
        continue;
      }
      const tok = tokenOf(part);
      if (!tok.move && !tok.number) {
        pushText(part);
        running = false;
        pending = undefined;
        plain += part.split('(').length - 1;
        close(part);
        words = /[.!?;:]$/.test(part) ? '' : `${words} ${part}`;
        continue;
      }
      // "(" in front of a move: a variation, instead of the line's last move.
      if (tok.lead.includes('(')) {
        stack.push(cont);
        if (cont && cont.line.length) cont = { from: cont.from, line: cont.line.slice(0, -1), positions: cont.positions.slice(0, -1), startPly: cont.startPly };
        running = false;
      }
      if (!tok.move) {
        pending = tok.number;
        pushText(part);
        continue;
      }
      const number = tok.number ?? pending;
      pending = undefined;
      const san = san0(tok.move);
      // A move number must match where the line is (when it's known), else at least whose move it is; "...c5" is Black's.
      const fits = (l: Line) =>
        (!number || (l.startPly !== undefined ? l.startPly + l.line.length === plyOf(number) : (posOf(l).turn === 'black') === number.black)) &&
        (!tok.side || posOf(l).turn === tok.side) &&
        !!playSan(posOf(l), san);
      // A numbered move going back in the line: instead of the move there (Chessable's way of writing it).
      const back = (l: Line | undefined): Line | undefined => {
        if (!l || !number || l.startPly === undefined) return undefined;
        const k = plyOf(number) - l.startPly;
        return k >= 0 && k < l.positions.length - 1 ? { from: l.from, line: l.line.slice(0, k), positions: l.positions.slice(0, k + 1), startPly: l.startPly } : undefined;
      };
      // A reply left out (the forced recapture, usually): only when just one reply fits, or one takes back.
      const skipped = (l: Line | undefined): Line | undefined => {
        if (!l || !l.line.length || playSan(posOf(l), san)) return undefined;
        const fitting = legalMoves(posOf(l)).filter((r) => playSan(r.pos, san));
        const takenOn = l.line[l.line.length - 1].match(/x([a-h][1-8])/)?.[1];
        const pick = fitting.length === 1 ? fitting : fitting.filter((r) => takenOn && r.san.includes(`x${takenOn}`));
        if (pick.length !== 1) return undefined;
        const r = pick[0];
        return { from: l.from, line: [...l.line, r.san], positions: [...l.positions, r.pos], startPly: l.startPly };
      };
      const tries: Line[] = [];
      if (cont) tries.push(cont);
      const filled = skipped(cont);
      if (filled) tries.push(filled);
      const earlier = back(cont);
      if (earlier) tries.push(earlier);
      if (!running) {
        if (number && ctx.game) {
          const p = ctx.game[plyOf(number)];
          if (p) tries.push(lineFrom(p, plyOf(number)));
        }
        ctx.bases.forEach((b, k) => tries.push(lineFrom(b, ctx.basePlies?.[k])));
      }
      let start: Line | undefined;
      let later = false;
      // A move on its own starting a run ("...c5" Black's, a bare "c5" White's) for the side that isn't to move after
      // the note's move: instead of the note's move, or a plan for later (see the top).
      const side = tok.side ?? (!number && !running && !REPLY.test(words) ? 'white' : undefined);
      const after = ctx.bases[0];
      if (side && !running && after && after.turn !== side) {
        const instead = ctx.bases
          .map((b, k) => lineFrom(b, ctx.basePlies?.[k]))
          .find((l) => posOf(l).turn === side && !!playSan(posOf(l), san));
        const pass = passed(after);
        const plan = pass && playSan(pass, san) ? lineFrom(pass) : undefined;
        const laterFirst = INSTEAD.test(words) ? false : LATER.test(words) ? true : !tok.side;
        const pick = laterFirst ? (plan ? 'plan' : instead ? 'instead' : undefined) : instead ? 'instead' : plan ? 'plan' : undefined;
        if (pick === 'plan') {
          start = plan;
          later = true;
        } else if (pick === 'instead') start = instead;
      }
      // (A bare move no White move fits: whoever's it is, as before. "...c5" stays Black's.)
      start ??= tries.find(fits);
      // Its number tells where the line is, if nothing did yet.
      if (start && number && start.startPly === undefined) start = { ...start, startPly: plyOf(number) - start.line.length };
      const played = start && playSan(posOf(start), san);
      if (!start || !played) {
        pushText(part);
        running = false;
        close(tok);
        continue;
      }
      const line = [...start.line, played.san];
      pushText(tok.lead);
      // (A move after a plan for later goes on from it, a plan too.)
      later ||= !!cont?.later && start.from === cont.from;
      out.push({ text: tok.core, move: { text: tok.core, san: played.san, uci: played.uci, pos: played.pos, before: posOf(start), line, from: start.from, depth: stack.length, full: line, ...(later ? { later: true } : {}) } });
      pushText(tok.tail);
      cont = { from: start.from, line, positions: [...start.positions, played.pos], startPly: start.startPly, ...(later ? { later: true } : {}) };
      words = '';
      // A comma or the end of a sentence ends the run (the next move may start from elsewhere).
      running = !/[,.;:]/.test(tok.tail);
      close(tok);
    }
  }
  // Each move's whole line: the longest one in the note that goes through it, on its own level (a move of the
  // note's line goes on along the line, not into a variation in brackets).
  const moves = out.filter((s): s is { text: string; move: NoteMove } => !!s.move).map((s) => s.move);
  for (const m of moves)
    for (const n of moves)
      if (n.from === m.from && n.depth === m.depth && n.line.length > m.full.length && m.line.every((san, k) => n.line[k] === san)) m.full = n.line;
  return out;
}

/**
 * A note's moves as lines to add to a chapter (Turn into lines): each move as an edge, with the words after
 * it (up to the next move) as its comment, the way the note wrote them; and the words before the first move,
 * which stay the note of the move it's on.
 */
export function noteLines(segs: readonly NoteSegment[]): { lead: string; edges: ImportedEdge[] } {
  const clean = (t: string) => {
    let c = t
      .replace(/\s+/g, ' ')
      .replace(/^[\s)\],;:]+/, '')
      .replace(/[\s([]+$/, '')
      .trim();
    // A ")" closing the variation the words were in isn't theirs ("(4.d3 is slower)" → "is slower").
    const unmatched = (o: string, x: string) => c.split(x).length > c.split(o).length;
    while ((c.endsWith(')') && unmatched('(', ')')) || (c.endsWith(']') && unmatched('[', ']'))) c = c.slice(0, -1).trimEnd();
    return c;
  };
  const firstMove = segs.findIndex((s) => s.move);
  const lead = clean(segs.slice(0, firstMove < 0 ? segs.length : firstMove).map((s) => s.text).join(''));
  // The words after each move, up to the next one. In a variation they stop at its ")": what follows goes on
  // from the line it branched off, so it's the words of that line's move before it.
  const wordsAfter = new Map<number, string>();
  segs.forEach((s, i) => {
    if (!s.move) return;
    let after = '';
    for (let j = i + 1; j < segs.length && !segs[j].move; j++) after += segs[j].text;
    let rest = '';
    let depth = s.move.depth;
    let open = 0;
    for (let k = 0; k < after.length && depth > 0; k++) {
      if (after[k] === '(') open++;
      else if (after[k] === ')' && open-- === 0) {
        open = 0;
        depth--;
        rest = after.slice(k + 1);
        after = after.slice(0, k);
        break;
      }
    }
    wordsAfter.set(i, (wordsAfter.get(i) ?? '') + after);
    if (rest.trim()) {
      for (let j = i - 1; j >= 0; j--) {
        const m = segs[j].move;
        if (m && m.depth <= depth) {
          // (without the "(" that opened the variation)
          wordsAfter.set(j, `${(wordsAfter.get(j) ?? '').replace(/[\s([]+$/, '')} ${rest}`);
          break;
        }
      }
    }
  });
  const byKey = new Map<string, ImportedEdge>();
  segs.forEach((s, i) => {
    if (!s.move) return;
    const comment = clean(wordsAfter.get(i) ?? '');
    const fromKey = keyOf(s.move.before);
    const k = `${fromKey}|${s.move.san}`;
    const had = byKey.get(k);
    const words = /[A-Za-z]/.test(comment) ? comment : undefined;
    if (had) {
      if (words && !had.comment?.includes(words)) had.comment = had.comment ? `${had.comment} ${words}` : words;
      return;
    }
    byKey.set(k, { fromKey, toKey: keyOf(s.move.pos), san: s.move.san, uci: s.move.uci, ...(words ? { comment: words } : {}) });
  });
  return { lead, edges: [...byKey.values()] };
}

/** A note's line to step through on a board (← →): its positions, and where you are in it (at: moves played). */
export interface NoteLineView {
  from: Position;
  sans: string[];
  ucis: string[];
  positions: Position[];
  at: number;
}

/** The whole line of a move clicked in a note, at that move. */
export function noteLineView(m: NoteMove): NoteLineView {
  const positions = [m.from];
  const ucis: string[] = [];
  const sans: string[] = [];
  for (const san of m.full) {
    const r = playSan(positions[positions.length - 1], san);
    if (!r) break;
    positions.push(r.pos);
    ucis.push(r.uci);
    sans.push(r.san);
  }
  return { from: m.from, sans, ucis, positions, at: Math.min(m.line.length, sans.length) };
}
