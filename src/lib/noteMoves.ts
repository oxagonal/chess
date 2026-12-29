/**
 * Moves written in a note, found so they can be shown on a board: "Stopped calculating after Nxe3 fxe3
 * Qxe3 Kh1 and I lose the bishop: Qxd3." Nothing special to type: a run of moves (separated by spaces,
 * move numbers allowed) is played from the place where the most of it is legal; when that's a tie, the first of:
 *  1. where the line before it in the note left off (a note tells a line in pieces: "Nd5 threatens mate.
 *     Nc6 forced. Then Rad1");
 *  2. with a move number ("20.Rad1", "19...Nc6"): that move of any line already in the note, the latest first
 *     ("5...dxe5 6.Qxd8+ … 5...Nxc6 instead"), then that move of the game. A new paragraph, or a sentence after an idea
 *     only mentioned ("...can break the pin with ...b5. White tries 5.d4"), tries the note's own move first;
 *  3. the note's own positions (after the move it's about, then before it: "better was Qh3").
 * A move number has to match the line's. As many moves of a run are taken as are legal; the rest stay words, up to
 * the next move number that fits: a move after one that couldn't be played would be read from the wrong position.
 * A comma ends a run (a list of moves is separate ideas: "Nc3, Bd3, Nf3"), and a new line starts again from the
 * note's positions.
 * A square isn't a move: "the knight goes to h6 or e7" (squareOrMove.ts tells them apart by the words around).
 * Words and moves run together, as Chessable copies them ("or e7.One game", "18.Ne1b5"), are spaced out first.
 * Brackets after a move are a variation instead of it, and brackets around words an aside: after either, the line goes
 * on from before them. Without brackets, as Chessable writes them, a move number that goes back in the line is a
 * variation too: "3.dxc5 Qa5+ 3...dxc5 4.Qxd8+ Kxd8 4.Nc3" (3...dxc5 instead of 3...Qa5+, 4.Nc3 instead of 4.Qxd8+):
 * the line's moves are numbered from its first numbered move.
 * A reply left out ("Rf8 Rxf8. Then Qxh7": Kxf8 isn't written) is filled in when it's clear: the move written
 * is the same side's again, and only one reply makes it legal, or only one takes back on the square just
 * taken on.
 * Whose move a move on its own is, as books write them: "...c5" is Black's; a bare "c5" starting a run is White's,
 * unless its sentence says whose ("Black can play c5").
 * When that side isn't the one to move after the note's move, it's either instead of the note's move (said with
 * "better", "instead", "compared"…, or a numbered move) or a plan for later ("an eventual c5", "preparing e4", or a
 * number that leaves out the other side's move, "White gets to play 2.e4" after 1.d4): a later move, shown on the position after the note's move as if the other side passed, and never played on the
 * page's board. Without a word to tell, a bare White move is a plan for later and a "...Black" move is instead.
 *
 * A plan's moves are one side's: "follow up with either Bd2/Bc3 or b3/Bb2" is Bd2 or b3 after the note's move, and
 * Bc3 after Bd2 (it can't be played before), the other side passing in between. "or" is instead of the last one,
 * "then" and "followed by" after it.
 *
 * A move made already, named again with no number ("the point of f3"), is where it was played.
 *
 * How well it reads is measured on a free book, and against every case it once got wrong, by
 * scripts/notation/notation.py (check).
 */
import type { Position } from 'chessops/chess';
import { keyOf, legalMoves, PASS, passed, playSan, playTried, playUci, posFromFen } from './chess';
import { clues, squareScore } from './squareOrMove';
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
  /** For a plan for later: the line its side to move passed at the end of. */
  after?: { from: Position; line: string[] };
  /** The plies played before it from the start of the game, when known (for its number). */
  ply?: number;
}

/** Not a move that can be played from the note's place: a plan for later, or a move after a pass ("12.Qh5 -- 13.Qxf7#"). */
export const isPlan = (m: NoteMove) => !!m.later || m.line.includes(PASS);

export type NoteSegment = { text: string; move?: undefined } | { text: string; move: NoteMove };

export interface NoteContext {
  /** The note's own positions, in the order to try (e.g. after the move it's about, then before it). */
  bases: Position[];
  /** The plies before each of `bases` (its move number), when known. */
  basePlies?: (number | undefined)[];
  /** The game's positions by ply (positions[i]: before the i-th move), for numbered moves. */
  game?: readonly Position[];
  /** Kept between readings of a note being typed: a move already looked up from a position isn't worked out again. */
  memo?: NoteMemo;
}
export type NoteMemo = WeakMap<Position, Map<string, unknown>>;

/** Where a saved move's note reads its moves from: after the move, then before it. */
export function moveContext(m: { fromKey: string; toKey: string }): NoteContext | undefined {
  const before = posFromFen(m.fromKey);
  const after = posFromFen(m.toKey);
  return before && after ? { bases: [after, before] } : undefined;
}

/** A line's positions up to a move's own "before", from the start: undefined when the move isn't on it. */
export function keysTo(line: readonly { fromKey: string; toKey: string }[], m: { fromKey: string; toKey: string }): string[] | undefined {
  const i = line.findIndex((x) => x.fromKey === m.fromKey && x.toKey === m.toKey);
  return i >= 0 ? line.slice(0, i + 1).map((x) => x.fromKey) : undefined;
}

/**
 * Where words about a better move than the game's read their moves from (the idea of a move you sealed, "Why is Rc2
 * better?"): after that move instead of the game's, then before it. `ply`: the moves played before it, when known;
 * `game`: the game's positions, up to there (what it went on with isn't this line).
 */
export function insteadContext(pos: Position, uci: string | undefined, ply?: number, game?: readonly Position[]): NoteContext | undefined {
  const after = uci ? playUci(pos, uci)?.pos : undefined;
  if (!after) return undefined;
  return ply === undefined ? { bases: [after, pos], game } : { bases: [after, pos], basePlies: [ply + 1, ply], ...(game ? { game: [...game.slice(0, ply + 1), after] } : {}) };
}

/**
 * The same, worked out once per move and line: with the line to it (`lineKeys`, its positions from the start, the
 * move's own "before" last) a move number in the note ("13.Qe2") is read against it, instead of whatever move of that
 * side comes next.
 */
const lineContexts = new Map<string, NoteContext | null>();
export function lineMoveContext(m: { fromKey: string; toKey: string }, lineKeys?: readonly string[]): NoteContext | undefined {
  const k = `${m.fromKey}|${m.toKey}|${lineKeys?.length ?? ''}|${lineKeys?.[0] ?? ''}`;
  if (!lineContexts.has(k)) {
    const own = moveContext(m);
    const game = lineKeys?.map((key) => posFromFen(key)).filter((p): p is Position => !!p);
    const ply = lineKeys && game?.length === lineKeys.length ? lineKeys.length - 1 : undefined;
    if (lineContexts.size > 2000) lineContexts.clear();
    lineContexts.set(k, own ? { ...own, ...(ply !== undefined ? { basePlies: [ply + 1, ply], game: [...game!, own.bases[0]] } : {}) } : null);
  }
  return lineContexts.get(k) ?? undefined;
}

const SAN = /^(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?(?:[2-7]|[18](?:=?[QRBN])?))[+#]?(?:[!?]{1,2})?$/;
const NUMBER = /^(\d{1,3})(\.\.\.|…|\.)$/;
const NUMBERED = /^(\d{1,3})(\.\.\.|…|\.)\s?(.+)$/;
/** A verdict or a novelty sign stuck to a move ("Nf3±", "12.h4N"). */
const VERDICT = /(?:\+\/?[-−=]|[-−]\/?\+|=\/?\+|[=±∓⩲⩱∞□N])$/;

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
  let tail = body.match(/[)\]}"'”,.;:]*$/)![0];
  // "Qxd3." ends a sentence, but "Qxd3!?" keeps its marks.
  body = body.slice(0, body.length - tail.length);
  const verdict = body.match(VERDICT);
  if (verdict && !SAN.test(body.replace(/^\d{1,3}(?:\.\.\.|…|\.)/, '')) && SAN.test(body.slice(0, verdict.index).replace(/^(?:\d{1,3})?(?:\.\.\.|…|\.)/, ''))) {
    tail = verdict[0] + tail;
    body = body.slice(0, verdict.index);
  }
  const numbered = body.match(NUMBERED);
  if (numbered && (SAN.test(numbered[3]) || numbered[3] === PASS)) return { raw, lead, core: body, tail, number: { n: Number(numbered[1]), black: numbered[2] !== '.' }, move: numbered[3] };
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
  /** For a plan for later: the line the pass was made after. */
  after?: { from: Position; line: string[] };
  /** How many of its moves come before one mentioned without a number ("they can cut it off with ...b5"): an idea, maybe not played. */
  idea?: number;
  /** How many of its moves come before the ones in brackets. */
  aside?: number;
}
const lineFrom = (p: Position, startPly?: number): Line => ({ from: p, line: [], positions: [p], startPly });
const plyOf = (n: { n: number; black: boolean }) => (n.n - 1) * 2 + (n.black ? 1 : 0);
const posOf = (l: Line) => l.positions[l.positions.length - 1];
/** The line up to its first `k` moves. */
const upTo = (l: Line, k: number): Line => ({ from: l.from, line: l.line.slice(0, k), positions: l.positions.slice(0, k + 1), startPly: l.startPly, ...(l.later ? { later: true, after: l.after } : {}), ...(l.idea !== undefined && k > l.idea ? { idea: l.idea } : {}), ...(l.aside !== undefined && k > l.aside ? { aside: l.aside } : {}) });

/** The same side's next move after the last one of a plan ("Bd2/Bc3"): the other side passes again. Not when it's in check. */
function planOn(l: Line): Line | undefined {
  const p = passed(posOf(l));
  return p && { ...l, line: [...l.line, PASS], positions: [...l.positions, p] };
}
/** A plan for later, from the end of `l`: the side to move there passes (so it's a ply on). Not when it's in check. */
function planFrom(l: Line): Line | undefined {
  const p = passed(posOf(l));
  return p && { ...lineFrom(p, l.startPly === undefined ? undefined : l.startPly + l.line.length + 1), later: true, after: { from: l.from, line: l.line } };
}
/** Words before a move that make it a plan for later, or another try instead of the note's move. */
const LATER = /\b(eventual(ly)?|later|plans?|planning|aims?|aiming|prepar\w*|support\w*|ideas?|follow\w*|intend\w*|next|soon|threat\w*|will|wants?|waits?|waiting|hop(e|es|ing)|going)\b/i;
const INSTEAD = /\b(better|best|instead|rather|alternative\w*|preferable|compared|than|possible|miss(ed)?|overlook\w*|forgot|didn['’]t|considered)\b/i;
/** Words that do too, unless a plan comes after them ("White also takes the file, to follow up with Bd2"). */
const INSTEAD_IF_LAST = /\b(?:should|could|also)\b/gi;
const meansInstead = (words: string) => {
  const last = [...words.matchAll(INSTEAD_IF_LAST)].pop();
  return INSTEAD.test(words) || (!!last && !LATER.test(words.slice(last.index)));
};
/** Only words like these between two moves of a plan: the same side's next one ("Bd2 and Bc3", "b3, followed by Bb2"). */
const LISTED = /^(?:\s*(?:and|or|&|then|later|next|finally|eventually|perhaps|maybe|even|followed|by))*$/i;
/** Of those, the ones that say it comes after the move before it. */
const AFTER_IT = /\b(?:then|later|next|finally|eventually|followed)\b/i;
/** Words that make a bare move the other side's answer now, convention or not ("the reply Nf6", "forced: Kh8"). */
const REPLY = /\b(repl(y|ies|ied)|answer\w*|respon\w*|defen\w*|forced|meets?|met)\b/i;
/** Who the sentence says is moving ("Black can play c5"): right about nine times in ten, with these words after it. */
const MOVER = /\b(white|black)\s+(?:can(?:not)?|may|might|must|should|could|would|will|has|needs?|wants?|wishes|tries|plays?|played|responds|replies|answers|continues|chooses|usually|often|then|now|also|waits|hopes|aims|plans|intends|prepares|threatens|thinks)\b/gi;

/** A move from one square to another, both written ("Ne1b5"): could that piece go there at all? If not, it's two moves. */
const oneMove = (san: string) => {
  const m = /^([KQRBN])([a-h])([1-8])x?([a-h])([1-8])/.exec(san);
  if (!m) return true;
  const across = Math.abs(m[2].charCodeAt(0) - m[4].charCodeAt(0));
  const up = Math.abs(Number(m[3]) - Number(m[5]));
  if (m[1] === 'N') return across * up === 2;
  if (m[1] === 'K') return Math.max(across, up) === 1;
  return (m[1] !== 'B' && (!across || !up)) || (m[1] !== 'R' && across === up);
};
const MOVE = '(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)[+#]?[!?]{0,2}';
const GLUED = new RegExp(`(?<![\\w-])((?:\\d{1,3}(?:\\.\\.\\.|\\.))?(?:${MOVE}))(?=((?:\\d{1,3}(?:\\.\\.\\.|\\.))?${MOVE})(?![a-z]))`, 'g');

/** Signs that a note's moves did run together somewhere: "Nf3Nf6", "Nf62.g3", "e7.One". */
const RAN_ON = new RegExp(`(?<![\\w-])${MOVE}(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|O-O|\\d{1,3}\\.|[.,;:][A-Z][a-z]+\\b)`);

/**
 * A note with the words and moves that ran together when it was copied spaced out: "h6 or e7.One game", "1.Nf3Nf62.g3",
 * "18.Ne1b5" (Ne1, then b5: no knight goes from e1 to b5), "with3.Nc3", "Nf3White".
 */
export function spaceNote(text: string): string {
  // ("Nc3d5" is one move, from c3 to d5, unless the note's moves run together elsewhere too.)
  const split = (a: string, b: string) => !/^(?:\d{1,3}\.+)?[KQRBN][a-h][1-8]$/.test(a) || !/^x?[a-h][1-8]/.test(b) || RAN_ON.test(text) || !oneMove(a.replace(/^\d+\.+/, '') + b);
  let t = text
    // A sentence (or a clause) and the next one.
    .replace(/([a-h][1-8][+#]?[!?]{0,2}|O-O|[a-z]{2}|[)\]”"])([.;:!?])(?=(?:[A-Z][a-z]+|[AI])\b)/g, '$1$2 ')
    .replace(/([A-Za-z1-8)\]]),(?=[A-Za-z])/g, '$1, ')
    // A word, then a move number ("with3.Nc3"); a move, then a word ("Nf3White").
    .replace(new RegExp(`([a-z]{2}|[,;:!?)\\]])(?=\\d{1,3}\\.(?:\\.\\.)?${MOVE})`, 'g'), '$1 ')
    .replace(new RegExp(`(?<![\\w-])(${MOVE})(?=[A-Z][a-z]{2,})`, 'g'), '$1 ');
  // A bracket stuck to the move before it ("Nxe2(10.Be2").
  t = t.replace(new RegExp(`(?<![\\w-])(${MOVE})(?=\\()`, 'g'), '$1 ');
  // Square, dot, move ("h6.Nf3") reads as a sentence's end too.
  t = t.replace(new RegExp(`(?<![\\d.])([a-h][1-8]|[a-z]{2})\\.(?=${MOVE}(?![\\w]))`, 'g'), '$1. ');
  // Two moves written from square to square can't be one ("Ne1b5"), and moves run on ("Nf3Nf62.g3").
  t = t.replace(/(?<![\w-])((?:\d{1,3}\.(?:\.\.)?)?)([KQRBN][a-h][1-8])(x?[a-h][1-8])(?![\w-])/g, (all, n: string, a: string, b: string) => (split(a, b) ? `${n}${a} ${b}` : all));
  for (let before = ''; before !== t; ) {
    before = t;
    t = t.replace(GLUED, (all, first: string, next: string) => (split(first, next) ? `${first} ` : all));
  }
  return t;
}

/** The note as words and moves. */
export function noteSegments(note: string, ctx: NoteContext): NoteSegment[] {
  const text = spaceNote(note);
  const once = <T>(p: Position, what: string, work: () => T): T => {
    if (!ctx.memo) return work();
    let had = ctx.memo.get(p);
    if (!had) ctx.memo.set(p, (had = new Map()));
    if (!had.has(what)) had.set(what, work());
    return had.get(what) as T;
  };
  const play = (p: Position, san: string) => once(p, san, () => playTried(p, san));
  const out: NoteSegment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && !last.move) last.text += t;
    else out.push({ text: t });
  };
  const numbersKnown = ctx.basePlies?.[0] !== undefined;
  /** Every line of the note so far, the latest last: a move number finds its place in them. */
  const told: Line[] = [];
  const tell = (l: Line) => {
    // (The line it goes on from is part of it.)
    const i = told.findIndex((x) => x.from === l.from && x.line.length < l.line.length && x.line.every((san, k) => l.line[k] === san));
    if (i >= 0) told.splice(i, 1);
    told.push(l);
    if (told.length > 16) told.shift();
  };
  /** The place a move was made, in the note's lines (the latest first), else in the game up to the note's move. */
  const made = (san: string, side?: 'black'): Line | undefined => {
    const bare = san.replace(/[+#!?]+$/, '');
    for (let k = told.length - 1; k >= 0; k--)
      for (let j = told[k].line.length - 1; j >= 0; j--)
        if (told[k].line[j].replace(/[+#]+$/, '') === bare && (!side || told[k].positions[j].turn === side)) return upTo(told[k], j);
    const to = ctx.basePlies?.[0];
    if (!ctx.game || to === undefined) return undefined;
    for (let j = Math.min(to, ctx.game.length - 1) - 1; j >= 0; j--) {
      const r = !side || ctx.game[j].turn === side ? play(ctx.game[j], san) : undefined;
      if (r && keyOf(r.pos) === keyOf(ctx.game[j + 1])) return lineFrom(ctx.game[j], j);
    }
    return undefined;
  };
  for (const [li, lineText] of text.split('\n').entries()) {
    if (li > 0) pushText('\n');
    // Where the note's line left off (a new line of the note starts again), what a "(" set aside (a variation, or an
    // aside in words), whether the last word was a move of a run going on, one that couldn't be played, and a move
    // number waiting for its move.
    let cont: Line | undefined;
    const stack: { cont: Line | undefined; aside: boolean; running: boolean; broken: boolean }[] = [];
    let running = false;
    let broken = false;
    let pending: Token['number'];
    /** After a move named again: the line it left, to go back to unless a run goes on from it. */
    let again: { cont: Line | undefined } | undefined;
    const ended = () => {
      if (again) cont = again.cont;
      again = undefined;
    };
    /** The words since the sentence began, or its last move (what a move on its own means: a plan for later, or instead). */
    let words = '';
    /** No sentence has ended since the last move. */
    let fresh = false;
    /** Those before its last move: a list's next move has the same ("wants to play d6 and h6"). */
    let wordsBefore = '';
    /** ")" closes a bracket: back to the line before it, its run going on ("13.Nc3 (N) Nxc3") unless a sentence ends there. */
    const close = (t: string) => {
      for (let n = t.split(')').length - 1; n > 0 && stack.length; n--) ({ cont, running, broken } = stack.pop()!);
      if (/\)[^)]*[,.;:]/.test(t)) running = broken = false;
    };
    const depth = () => stack.filter((b) => !b.aside).length;
    // ("c5/e5": two of a list.)
    const parts = lineText.split(new RegExp(`(\\s+|(?<=${MOVE})/(?=(?:\\.\\.\\.)?${MOVE}))`)).filter(Boolean);
    const tokens = parts.map((p) => (/^(?:\s+|\/)$/.test(p) ? undefined : tokenOf(p)));
    const said = clues(lineText);
    let at = 0;

    /** How many moves of the run starting at token `i` play from `l`, one after another. */
    const reach = (l: Line, i: number, first: string): number => {
      let r = play(posOf(l), first);
      let n = 0;
      let ply = l.startPly === undefined ? undefined : l.startPly + l.line.length;
      for (let k = i; r && n < 12; ) {
        n++;
        if (ply !== undefined) ply++;
        const t = tokens[k]!;
        if (/[,.;:)]/.test(t.tail)) break;
        let number: Token['number'];
        for (k++; k < tokens.length && (!tokens[k] || (tokens[k]!.number && !tokens[k]!.move)); k++) number = tokens[k]?.number ?? number;
        const next = tokens[k];
        if (!next?.move || next.lead.includes('(')) break;
        number = next.number ?? number;
        if (number && ply !== undefined && plyOf(number) !== ply) break;
        r = play(r.pos, san0(next.move));
      }
      return n;
    };

    for (const [i, part] of parts.entries()) {
      const start0 = at;
      at += part.length;
      const tok = tokens[i];
      if (!tok) {
        pushText(part);
        if (part === '/') running = false;
        continue;
      }
      // "8. ...Qh4", "8. ... Qh4": Black's 8th.
      if (pending && !pending.black && (tok.side || /^(?:\.\.\.|…)$/.test(part))) {
        pending = { n: pending.n, black: true };
        if (!tok.move) {
          pushText(part);
          continue;
        }
      }
      const inRun = running || broken || !!pending;
      const lone = tok.move && !tok.number && !tok.side && !inRun && /^[a-h][1-8]$/.test(tok.core);
      const where = lone ? said.findIndex((c) => c.at === start0 + tok.lead.length) : -1;
      const square = where >= 0 && squareScore(said, where) > 0;
      // "7 e4": a move number without its dot, where the line is at that move.
      if (!tok.move && cont?.startPly !== undefined && /^\d{1,3}$/.test(part) && !tokens[i + 1] && tokens[i + 2]?.move && !tokens[i + 2]!.number && plyOf({ n: Number(part), black: false }) === cont.startPly + cont.line.length) {
        pending = { n: Number(part), black: false };
        pushText(part);
        continue;
      }
      // "35. --", "12.Qh5 -- 13.Qxf7#": a pass, as ChessBase writes it. (Elsewhere two hyphens are a dash.)
      if (part === PASS && (pending || (running && cont?.startPly !== undefined && tokens.slice(i + 1).find(Boolean)?.number))) {
        const next = tokens.slice(i + 1).find(Boolean)?.number;
        if (pending || plyOf(next!) === cont!.startPly! + cont!.line.length + 1) tok.move = PASS;
      }
      if ((!tok.move && !tok.number) || square) {
        pushText(part);
        ended();
        for (let n = part.split('(').length - 1; n > 0; n--) stack.push({ cont, aside: true, running, broken });
        running = false;
        broken = false;
        pending = undefined;
        close(part);
        if (/[.!?]["”')\]]*$/.test(part)) fresh = false;
        words = /[.!?;:]$/.test(part) ? '' : `${words} ${part}`;
        if (!words) wordsBefore = '';
        continue;
      }
      // "(" in front of a move: a variation, instead of the line's last move.
      if (tok.lead.includes('(')) {
        stack.push({ cont, aside: false, running, broken });
        if (cont?.line.length) cont = upTo(cont, cont.line.length - 1);
        running = false;
        broken = false;
      }
      if (!tok.move) {
        pending = tok.number;
        pushText(part);
        continue;
      }
      const number = tok.number ?? pending;
      if (inRun) again = undefined;
      pending = undefined;
      const san = san0(tok.move);
      const between = words;
      const slash = parts[i - 1] === '/';
      if (/^(?:\s*(?:and|or|&|then))*$/i.test(words)) words = wordsBefore;
      // A move number must match where the line is (when it's known), else at least whose move it is; "...c5" is Black's.
      const fits = (l: Line) =>
        (!number || (l.startPly !== undefined ? l.startPly + l.line.length === plyOf(number) : (posOf(l).turn === 'black') === number.black && !(l.later && numbersKnown))) &&
        (!tok.side || posOf(l).turn === tok.side) &&
        !!play(posOf(l), san);
      // A numbered move going back in a line: instead of the move there (Chessable's way of writing it).
      const back = (l: Line | undefined): Line | undefined => {
        if (!l || !number || l.startPly === undefined) return undefined;
        const k = plyOf(number) - l.startPly;
        return k >= 0 && k < l.positions.length ? upTo(l, k) : undefined;
      };
      // A reply left out (the forced recapture, usually): only when just one reply fits, or one takes back.
      const skipped = (l: Line | undefined): Line | undefined => {
        if (!l || !l.line.length || play(posOf(l), san)) return undefined;
        const fitting = once(posOf(l), `${san} after a reply`, () => legalMoves(posOf(l)).filter((r) => playSan(r.pos, san)));
        const takenOn = l.line[l.line.length - 1].match(/x([a-h][1-8])/)?.[1];
        const pick = fitting.length === 1 ? fitting : fitting.filter((r) => takenOn && r.san.includes(`x${takenOn}`));
        if (pick.length !== 1) return undefined;
        const r = pick[0];
        return { from: l.from, line: [...l.line, r.san], positions: [...l.positions, r.pos], startPly: l.startPly };
      };
      const tries: Line[] = [];
      const consider = (l: Line | undefined) => l && tries.push(l);
      // A new line of the note answers its own move before another line's ("1...g6 is…" after 1.Nf3), and so does a new
      // sentence after an idea only mentioned ("...can cut off the pin with ...b5. White tries 5.d4" isn't after ...b5).
      if (number && (!cont || (!fresh && cont.idea !== undefined))) ctx.bases.forEach((b, k) => ctx.basePlies?.[k] === plyOf(number) && tries.push(lineFrom(b, plyOf(number))));
      // (After a move that couldn't be played, only a move number says where the line is again.)
      if (!broken || number) {
        consider(cont);
        consider(skipped(cont));
        consider(back(cont));
        if (number) for (let k = told.length - 1; k >= 0; k--) consider(back(told[k]));
        if (number && ctx.game) {
          const p = ctx.game[plyOf(number)];
          if (p) tries.push(lineFrom(p, plyOf(number)));
        }
        if (!running) ctx.bases.forEach((b, k) => tries.push(lineFrom(b, ctx.basePlies?.[k])));
      }
      // (A number finds a line really played before a plan, and the note's own line before one in brackets.)
      const unsure = (l: Line) => (l.later ? 2 : 0) + (l.aside !== undefined && !depth() ? 1 : 0);
      if (number) tries.sort((a, b) => unsure(a) - unsure(b));
      let start: Line | undefined;
      let later = false;
      // A move on its own starting a run ("...c5" Black's, a bare "c5" White's, or whose the sentence says) for the
      // side that isn't to move after the note's move: instead of the note's move, or a plan for later (see the top).
      const named = [...words.matchAll(MOVER)].pop()?.[1].toLowerCase() as 'white' | 'black' | undefined;
      // (Unless they can't make it: "Black has a pawn on f5, so f3 comes first" is White's.)
      const can = (c: 'white' | 'black') => [...ctx.bases, ...(cont ? [posOf(cont)] : [])].some((p) => (p.turn === c ? play(p, san) : passed(p) && play(passed(p)!, san)));
      const mover = named && !number && !inRun && !can(named) && can(named === 'white' ? 'black' : 'white') ? (named === 'white' ? 'black' : 'white') : named;
      // A list of one side's moves ("the threat of Bf2+ or Nf2", "either Bd2/Bc3 or b3/Bb2"): the next is from the same
      // place, or after the one before it when it can't be played there (Bc3 only once the bishop is on d2).
      const byOne = !!cont?.later && cont.line.every((m, k) => k % 2 === 0 || m === PASS);
      const oneSide = !number && !inRun && !!cont?.line.length && LISTED.test(between) && (!tok.side || posOf(cont).turn !== tok.side);
      // (Of the side the sentence is about, White's when nothing says so: not "Bxc6 and dxc6".)
      const theirs = oneSide && posOf(cont!).turn !== (tok.side ?? mover ?? 'white');
      if (oneSide && cont && (byOne || slash || (theirs && AFTER_IT.test(between)))) {
        const next = byOne ? planOn(cont) : planFrom(cont);
        // ("d6, and Bg4 or Bf5": Bf5 instead of Bg4, after d6.)
        const other = slash || /\bor\b/i.test(between) ? upTo(cont, cont.line.length - 1) : undefined;
        const places = [...(byOne ? [upTo(cont, 0)] : []), other];
        // ("either Be2/Nf3 or Bc4/Ne2": two pairs, the second move of each after the first.)
        const goesOn = AFTER_IT.test(between) || (slash && /\beither\b/i.test(words));
        // (The note's own move named again isn't one more of the plan.)
        const own = !goesOn && !slash && ctx.bases[1] && play(ctx.bases[1], san);
        const named = !!own && keyOf(own.pos) === keyOf(ctx.bases[0]);
        start = (goesOn ? [next, ...places] : named ? places : [...places, next]).find((l) => l && !!play(posOf(l), san));
        later = !!start?.later;
      }
      const side = tok.side ?? (!number && !inRun && !REPLY.test(words) ? (mover ?? 'white') : undefined);
      const after = ctx.bases[0];
      // ("10.Qf3 (threatens Qxf7#)": a plan from the note's line there, not from the note's move.)
      const ahead = side && cont && !cont.later && posOf(cont).turn !== side && LATER.test(words) ? cont : undefined;
      if (!start && side && !inRun && after && (ahead || after.turn !== side) && !(cont && !cont.later && posOf(cont).turn === side && play(posOf(cont), san))) {
        const instead = after.turn === side ? undefined : ctx.bases
          .map((b, k) => lineFrom(b, ctx.basePlies?.[k]))
          .find((l) => posOf(l).turn === side && !!play(posOf(l), san));
        // (A plan passes the other side's move by, so it's a ply on.)
        const plan = [...(ahead ? [ahead] : []), ...(after.turn !== side ? [lineFrom(after, ctx.basePlies?.[0])] : [])]
          .map(planFrom)
          .find((l) => l && play(l.from, san));
        // (A plan's sentence goes on: "plans like ...b6, or even a timely ...e5".)
        const goingOn = fresh && !!cont?.later && cont.from.turn === side;
        const laterFirst = meansInstead(words) ? false : LATER.test(words) || goingOn ? true : !tok.side;
        const pick = laterFirst ? (plan ? 'plan' : instead ? 'instead' : undefined) : instead ? 'instead' : plan ? 'plan' : undefined;
        if (pick === 'plan') {
          start = plan;
          later = true;
        } else if (pick === 'instead') start = instead;
      }
      // (A bare move no White move fits: whoever's it is, as before. "...c5" stays Black's.)
      if (!start) {
        let best = 0;
        for (const l of tries) {
          if (!fits(l)) continue;
          const n = reach(l, i, san);
          if (n > best) {
            best = n;
            start = l;
          }
        }
        // "After 6...h5, …Ng4 Bxg4 hxg4 opens the h-file": later in the note's line, when more of the run plays there.
        const plan = tok.side && !number && !inRun && cont && !cont.later && posOf(cont).turn !== tok.side ? planFrom(cont) : undefined;
        if (plan && play(plan.from, san) && best && reach(plan, i, san) > best) {
          start = plan;
          later = true;
        }
      }
      // A numbered move with the other side's move before it not given ("White gets to play 2.e4", after 1.d4): a plan.
      if (!start && number && san !== PASS)
        for (const l of [cont, ctx.bases[0] && lineFrom(ctx.bases[0], ctx.basePlies?.[0])]) {
          const plan = l && l.startPly !== undefined && l.startPly + l.line.length + 1 === plyOf(number) ? planFrom(l) : undefined;
          if (!plan || !play(plan.from, san)) continue;
          start = plan;
          later = true;
          break;
        }
      // "g3 and Bg2", with White to move: Bg2 after g3, when nothing else fits.
      if (!start && theirs && !cont!.later) {
        const next = planFrom(cont!);
        if (next && play(posOf(next), san)) {
          start = next;
          later = true;
        }
      }
      if (!start && !number && !inRun) {
        // A move made already, named again ("the point of f3", after it): where it was played.
        start = made(san, tok.side);
        if (start) again = { cont };
        // Or it's for the side that isn't to move, whoever the sentence is about ("Black has f5, so f3 comes first"): a plan.
        const plan = !start && after && !tok.side ? planFrom(lineFrom(after, ctx.basePlies?.[0])) : undefined;
        if (plan && play(plan.from, san)) {
          start = plan;
          later = true;
        }
      }
      // Its number tells where the line is, if nothing did yet.
      if (start && number && start.startPly === undefined) start = { ...start, startPly: plyOf(number) - start.line.length };
      const played = start && play(posOf(start), san);
      if (!start || !played) {
        pushText(part);
        ended();
        running = false;
        broken = !/[,.;:)]/.test(tok.tail);
        close(tok.tail);
        continue;
      }
      const line = [...start.line, played.san];
      pushText(tok.lead);
      // (A move after a plan for later goes on from it, a plan too.)
      later ||= !!start.later;
      out.push({ text: tok.core, move: { text: tok.core, san: played.san, uci: played.uci, pos: played.pos, before: posOf(start), line, from: start.from, depth: depth(), full: line, ...(later ? { later: true, after: start.after } : {}), ...(start.startPly !== undefined ? { ply: start.startPly + start.line.length } : {}) } });
      pushText(tok.tail);
      cont = { from: start.from, line, positions: [...start.positions, played.pos], startPly: start.startPly, ...(later ? { later: true, after: start.after } : {}) };
      const idea = start.idea ?? (number || inRun ? undefined : start.line.length);
      if (idea !== undefined) cont.idea = idea;
      const aside = start.aside ?? (depth() ? start.line.length : undefined);
      if (aside !== undefined) cont.aside = aside;
      fresh = !/\./.test(tok.tail);
      if (!again || !told.some((x) => x.from === start.from && line.every((m, k) => x.line[k] === m))) tell(cont);
      wordsBefore = /[.;:]/.test(tok.tail) ? '' : words;
      words = '';
      broken = false;
      // A comma or the end of a sentence ends the run (the next move may start from elsewhere).
      running = !/[,.;:]/.test(tok.tail);
      if (!running || tok.tail.includes(')')) ended();
      close(tok.tail);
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

/** The note's segments with its text exactly as typed (without the spaces put between words that ran together): to mark its moves in the box. */
export function typedSegments(note: string, ctx: NoteContext): NoteSegment[] {
  let at = 0;
  return noteSegments(note, ctx).map((s) => {
    let text = '';
    for (const ch of s.text.split(''))
      if (note[at] === ch) {
        text += ch;
        at++;
      }
    return { ...s, text };
  });
}

/**
 * A note's moves as lines to add to a chapter (Turn into lines): each move as an edge, with the words after
 * it (up to the next move) as its comment, the way the note wrote them; and the words before the first move,
 * which stay the note of the move it's on. A plan for later ("kick the knight with ...f6", White to move) is words too,
 * and so are moves after a pass unless the line can have one (`passes`: a line tried in a game's review).
 */
export function noteLines(all: readonly NoteSegment[], passes = false): { lead: string; edges: ImportedEdge[] } {
  // (A plan for later isn't a move that can be played there: it stays in the words. Nor is one after a pass, "12.Qh5 --".)
  const segs = all.map((s): NoteSegment => (s.move && (passes ? s.move.later : isPlan(s.move)) ? { text: s.text } : s));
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

/** A line written in a note, to add to a chapter: its moves from `from`, each with the words after it as its comment. */
export interface WrittenLine {
  from: Position;
  sans: string[];
  edges: ImportedEdge[];
  /** Its first and last move, numbered when the note's place in the game is known ("12.Bd3", "19...Nc4"). */
  first: string;
  last: string;
}

/** `text` before a move that makes it part of a line and not a mention: its number. */
const NUMBER_BEFORE = /(?:^|[\s([])\d{1,3}(?:\s?\.{1,3}|\s?…)?\s*(?:\.{3}|…)?\s*$/;
/** Nothing but spaces, a move number or brackets between two moves: they're one run. */
const RUN_ON = /^[\s()[\]]*(?:\d{1,3}\s?(?:\.{1,3}|…)?)?[\s.…]*$/;

/**
 * Which of a note's moves are a line and not only an idea: the numbered ones, and two or more in a row ("Nxe4 Re1").
 * A move the words only mention ("the idea is Nd5", "kick the knight with ...f6") isn't one, nor a plan for later.
 */
function inLines(segs: readonly NoteSegment[]): boolean[] {
  const goesOn = (a: number, b: number) => {
    const m = segs[a]?.move;
    const n = segs[b]?.move;
    return !!m && !!n && !m.later && !n.later && n.from === m.from && n.line.length === m.line.length + 1 && m.line.every((san, k) => n.line[k] === san);
  };
  const next = (i: number, d: 1 | -1) => (segs[i + d]?.move ? i + d : RUN_ON.test(segs[i + d]?.text ?? 'x') ? i + 2 * d : -1);
  return segs.map((s, i) => {
    if (!s.move || isPlan(s.move)) return false;
    return /^\d/.test(s.text) || (!!segs[i - 1] && !segs[i - 1].move && NUMBER_BEFORE.test(segs[i - 1].text)) || goesOn(next(i, -1), i) || goesOn(i, next(i, 1));
  });
}

/** The line to `m` (its moves on the way included), as an add: `keep` are the moves that count as moves for the words between. */
function written(segs: readonly NoteSegment[], m: NoteMove, keep: readonly boolean[]): WrittenLine {
  const own = (n: NoteMove) => n.from === m.from && n.line.length <= m.line.length && n.line.every((san, k) => m.line[k] === san);
  const { edges } = noteLines(segs.map((s, i): NoteSegment => (!s.move || keep[i] || own(s.move) ? s : { text: s.text })));
  const words = new Map(edges.map((e) => [`${e.fromKey}|${e.san}`, e.comment]));
  const out: ImportedEdge[] = [];
  let p = m.from;
  for (const san of m.line) {
    const r = playSan(p, san);
    if (!r) break;
    const comment = words.get(`${keyOf(p)}|${r.san}`);
    out.push({ fromKey: keyOf(p), toKey: keyOf(r.pos), san: r.san, uci: r.uci, ...(comment ? { comment } : {}) });
    p = r.pos;
  }
  const start = m.ply === undefined ? undefined : m.ply - (m.line.length - 1);
  const numbered = (k: number) => (start === undefined ? m.line[k] : `${Math.floor((start + k) / 2) + 1}${(start + k) % 2 ? '...' : '.'}${m.line[k]}`);
  return { from: m.from, sans: [...m.line], edges: out, first: numbered(0), last: numbered(m.line.length - 1) };
}

/**
 * The lines written in a note, each once and as long as the note takes it, its ideas left out: "the priority is to
 * kick the knight with ...f6. One game went 12.Bd3 Nh6 13.Qxb6 axb6" has one, from 12.Bd3.
 */
export function writtenLines(segs: readonly NoteSegment[]): WrittenLine[] {
  const keep = inLines(segs);
  const moves = segs.flatMap((s, i) => (s.move && keep[i] ? [s.move] : []));
  const partOf = (a: NoteMove, b: NoteMove) => a.from === b.from && a.line.length <= b.line.length && a.line.every((san, k) => b.line[k] === san);
  return moves
    .filter((m, i) => !moves.some((n, j) => j !== i && partOf(m, n) && (n.line.length > m.line.length || j < i)))
    .map((m) => written(segs, m, keep));
}

/** The note's line up to a move of it (one pointed at), and the whole line it's on, when that goes on after it. */
export function writtenLineAt(segs: readonly NoteSegment[], m: NoteMove): { upTo: WrittenLine; whole?: WrittenLine } | undefined {
  if (isPlan(m)) return undefined;
  const keep = inLines(segs);
  const upTo = written(segs, m, keep);
  const whole = writtenLines(segs)
    .filter((l) => l.from === m.from && l.sans.length > m.line.length && m.line.every((san, k) => l.sans[k] === san))
    .sort((a, b) => b.sans.length - a.sans.length)[0];
  return { upTo, ...(whole ? { whole } : {}) };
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
    const r = playTried(positions[positions.length - 1], san);
    if (!r) break;
    positions.push(r.pos);
    ucis.push(r.uci);
    sans.push(r.san);
  }
  return { from: m.from, sans, ucis, positions, at: Math.min(m.line.length, sans.length) };
}
