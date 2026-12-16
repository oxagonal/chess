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
 */
import type { Position } from 'chessops/chess';
import { playSan } from './chess';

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
}

export type NoteSegment = { text: string; move?: undefined } | { text: string; move: NoteMove };

export interface NoteContext {
  /** The note's own positions, in the order to try (e.g. after the move it's about, then before it). */
  bases: Position[];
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
  return { raw, lead, core: body, tail, move: SAN.test(body) ? body : undefined };
}

const san0 = (s: string) => s.replace(/0-0-0/, 'O-O-O').replace(/0-0/, 'O-O');

/** A line in the note so far: where it started, its moves, and the position after each. */
interface Line {
  from: Position;
  line: string[];
  positions: Position[];
}
const lineFrom = (p: Position): Line => ({ from: p, line: [], positions: [p] });
const posOf = (l: Line) => l.positions[l.positions.length - 1];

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
        continue;
      }
      // "(" in front of a move: a variation, instead of the line's last move.
      if (tok.lead.includes('(')) {
        stack.push(cont);
        if (cont && cont.line.length) cont = { from: cont.from, line: cont.line.slice(0, -1), positions: cont.positions.slice(0, -1) };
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
      const fits = (l: Line) => (!number || (posOf(l).turn === 'black') === number.black) && !!playSan(posOf(l), san);
      let start: Line | undefined;
      if (running) start = cont && fits(cont) ? cont : undefined;
      else {
        const tries: Line[] = [];
        if (cont) tries.push(cont);
        if (number && ctx.game) {
          const p = ctx.game[(number.n - 1) * 2 + (number.black ? 1 : 0)];
          if (p) tries.push(lineFrom(p));
        }
        for (const b of ctx.bases) tries.push(lineFrom(b));
        start = tries.find(fits);
      }
      const played = start && playSan(posOf(start), san);
      if (!start || !played) {
        pushText(part);
        running = false;
        close(tok);
        continue;
      }
      const line = [...start.line, played.san];
      pushText(tok.lead);
      out.push({ text: tok.core, move: { text: tok.core, san: played.san, uci: played.uci, pos: played.pos, before: posOf(start), line, from: start.from, depth: stack.length } });
      pushText(tok.tail);
      cont = { from: start.from, line, positions: [...start.positions, played.pos] };
      // A comma or the end of a sentence ends the run (the next move may start from elsewhere).
      running = !/[,.;:]/.test(tok.tail);
      close(tok);
    }
  }
  return out;
}
